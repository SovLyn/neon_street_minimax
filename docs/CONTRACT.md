# 霓虹街区（Neon Street Block）— 跨模块契约

> 这是**唯一权威**的接口说明。Rust/WASM 模拟核心与 TypeScript 渲染层都按本文实现。
> 任何签名、stride、枚举值、JSON 字段的改动都必须先改本文 + `src/consts.rs` +
> `web/src/contract.ts`，并由主模型统一执行。**子代理不得自行修改契约文件。**

## 0. 项目一句话

可静态部署的 3D 霓虹街区网页：Rust/WASM 负责全部模拟与程序化生成，TypeScript + three.js
负责渲染、UI、输入、构建。规模是**一个街区**，目标是氛围与趣味性。

## 1. 坐标系与街区尺寸（权威）

- 右手坐标系，**Y 向上**，单位 = **米**。
- 主街沿 **X 轴**，道路中心线 `z = 0`。
- 摄像机默认在**近岸**（运河对岸）朝 `-Z` 看：默认位置约 `(8, 13, 44)`，看向 `(0, 7, -6)`。
  因此“朝向镜头”= 朝 `+Z`。
- 布局沿 Z（由远到近）：

| Z 区间 | 内容 |
| --- | --- |
| `z < -30` | 远景天际线楼（背景，无招牌） |
| `[-30, -12]` | 远侧临街楼体（正面在 `z = -12`，`rotY = 0`） |
| `[-12, -7]` | 远侧人行道 |
| `[-7, 7]` | 主街车行道（4 车道，每条 3.5 m） |
| `[7, 12]` | 近侧人行道 + 运河栏杆 |
| `[12, 36]` | 运河（水面 `waterY ≈ -1.6`，驳岸 `quayY = 0`） |
| `[36, 46]` | 近岸（摄像机所在一侧） |

- 横向范围：`x ∈ [-130, 130]`。主街两端远在默认视野之外，车辆在 `x = ±130` 生成/消失。
- **横街（cross street）**沿 Z 轴，位置 `X0` 由种子决定（建议 `|X0| ∈ [18, 60]`），
  `z ∈ [-70, 44]`：从远端穿过主街，**经一座桥跨过运河**到达近岸。横街 2 车道。
- **靠右行驶**：沿 `+X` 行驶的车在 `z > 0` 的车道（近镜头侧）；沿 `-X` 行驶在 `z < 0`。
  沿 `+Z` 行驶的车在 `x < X0` 的车道；沿 `-Z` 行驶在 `x > X0`。
- 角度约定：`heading` / `rotY` 单位为弧度，`0` 表示朝 `+X`（heading）或朝 `+Z`（rotY）。
  局部坐标系（楼体、招牌）宽沿局部 X、深沿局部 Z、**正面 = 局部 +Z**，
  `rotY` 绕 Y 轴旋转（`rotY = 0` 时正面朝世界 `+Z`）。

## 2. 仓库结构与文件归属

```
Cargo.toml                 主模型      wasm crate 清单（不要改依赖）
src/lib.rs                 主模型      wasm-bindgen 导出面
src/world.rs               主模型      模块装配与 step 顺序
src/consts.rs              主模型      常量镜像（契约）
src/rng.rs                 R1 布局     确定性 PRNG
src/layout.rs              R1 布局     结构体定义=契约；generate() 待实现
src/traffic.rs             R2 车流
src/peds.rs                R3 行人
src/weather.rs             R4 天气     Env / Rain / Water
src/events.rs              R5 彩蛋     事件调度
src/fx.rs                  R5 彩蛋     招牌/路灯动态状态
tests/*.rs                 各 Rust 代理（每人独立文件）
web/package.json 等        主模型      构建配置
web/src/contract.ts        主模型      TS 侧契约镜像
web/src/wasm.ts            主模型      wasm 包装
web/src/app.ts             主模型      装配与主循环
web/src/scene/world/**     T1 静态场景（入口 index.ts）
web/src/scene/dynamic/**   T2 动态实体（入口 index.ts）
web/src/render/**          T3 渲染管线（入口 index.ts）
web/src/state/**           T4 UI      状态/URL/主题/预设
web/src/ui/**              T4 UI      面板/样式/提示
web/src/input/**           T4 UI      拾取
web/src/photo.ts           T4 UI      摄影模式
web/tests/**               QA
docs/CONTRACT.md           主模型      本文
```

**规则**：只改自己名下的文件。需要别人文件里的改动 → 写进最终报告，不要动手。
不要 `git push`、不要合并、不要改 `master`。

## 3. WASM 导出面（`src/lib.rs`，已实现，不要改）

```ts
class World {
  constructor(seed: number);
  layout_json(): string;          // 当前街区 JSON
  regenerate(seed: number): string;
  step(dt: number): void;         // dt 被钳制到 [0, 0.1]
  cars(): Float32Array;           // CAR_STRIDE / 辆
  peds(): Float32Array;           // PED_STRIDE / 人
  rain(): Float32Array;           // RAIN_STRIDE / 粒子
  ripples(): Float32Array;        // RIPPLE_STRIDE / 涟漪
  sign_states(): Float32Array;    // SIGN_STATE_STRIDE / 招牌
  lamp_states(): Float32Array;    // LAMP_STATE_STRIDE / 路灯
  signal_states(): Float32Array;  // SIGNAL_STATE_STRIDE / 信号灯
  env(): Float32Array;            // ENV_STRIDE
  poll_events(): Float32Array;    // 事件队列，读取即清空
  counts(): Uint32Array;          // [cars, peds, rain, ripples, signs, lamps, signals, queuedEvents]
  set_time(hours): void;
  set_auto_cycle(on): void;
  set_weather(kind): void;        // WEATHER_*
  set_auto_weather(on): void;
  weather_kind(): number;
  set_traffic_multiplier(m): void;
  set_view_focus(x, y, z, radius): void;  // 雨粒子体积：中心 + 半边长（每帧传相机与目标的中点）
  click_sign(id): void;
  click_lamp(id): void;
  click_water(x, z): void;
  trigger_event(kind): void;      // 调试/测试
  seed(): number;
}
function contract_version(): string;      // "1.0.0"
function contract_fingerprint(): string;  // JSON：所有 stride / 上限
```

### 3.1 typed array 布局（与 `src/consts.rs`、`web/src/contract.ts` 一致）

```
CAR_STRIDE = 10   [x, z, heading, speed, length, width, height, kind, tint, brake]
                  kind: 0 轿车 1 面包车 2 卡车 3 出租车；tint: 0..5；brake: 1=刹车/等灯
PED_STRIDE = 10   [x, z, heading, speed, state, umbrella, scale, phase, tint, 0]
                  state: 0 走 1 等待 2 过马路 3 驻足；umbrella: 0/1；phase: 步态相位(弧度)
RAIN_STRIDE = 5   [x, y, z, len, alpha]      len: 雨丝长度(雪时极小)；alpha: 0..1
RIPPLE_STRIDE = 4 [x, z, age, strength]     age: 秒；strength: 0..1 随时间衰减
SIGN_STATE_STRIDE = 2 [intensity, glitch]   intensity 0..2(1=正常)；glitch 0..1
LAMP_STATE_STRIDE = 2 [on, intensity]       on: 0/1；intensity 0..1
SIGNAL_STATE_STRIDE = 1 [state]             0 绿 1 黄 2 红
ENV_STRIDE = 16   [timeOfDay, dayFactor, neonLevel, windowLit, trafficDensity, rain,
                   wetness, fog, wind, snow, lightning, cloud, waterAmp, streetLight,
                   pedDensity, simTime]
EVENT_STRIDE = 8  [kind, p0..p6]
```

上限：`MAX_CARS=64`、`MAX_PEDS=96`、`MAX_RAIN=12000`、`MAX_RIPPLES=24`、`MAX_EVENTS=8`。

### 3.2 天气与事件枚举

```
WEATHER_CLEAR=0  WEATHER_RAIN=1  WEATHER_FOG=2  WEATHER_SNOW=3  WEATHER_STORM=4
AXIS_X=0  AXIS_Z=1
SIGN_HORIZONTAL=0  SIGN_VERTICAL=1  SIGN_ROOFTOP=2
PROP_BENCH=0 PROP_VENDING=1 PROP_BIN=2 PROP_HYDRANT=3 PROP_TREE=4 PROP_RAILING=5
PROP_BOLLARD=6 PROP_KIOSK=7 PROP_MANHOLE=8 PROP_CRATE=9
ROOF_FLAT=0 ROOF_TANK=1 ROOF_ANTENNA=2 ROOF_BILLBOARD_FRAME=3

EVENT_UFO        = 0  p0 startX, p1 startY, p2 startZ, p3 endX, p4 endZ, p5 duration(s), p6 seed
EVENT_CAT        = 1  p0 startX, p1 startZ, p2 endX, p3 endZ, p4 duration(s), p5 seed
EVENT_NEON_FLASH = 2  p0 duration, p1 intensity
EVENT_LIGHTNING  = 3  p0 intensity, p1 x, p2 z, p3 duration
EVENT_BLACKOUT   = 4  p0 duration
```

## 4. Layout JSON（Rust → TS，camelCase）

```ts
interface Layout {
  seed: number;
  bounds: { minX, maxX, minZ, maxZ };
  road: {
    main: Rect;            // {x0,x1,z0,z1} 主街车行道
    cross: Rect;           // 横街车行道（含桥面）
    intersection: Rect;
    lanes: Lane[];         // {id, axis, coord, start, end, dir, width}
    crosswalks: Crosswalk[]; // {id, x0,x1,z0,z1, axis}  axis = 行人行走方向所在轴
    stopLines: StopLine[]; // {id, laneId, axis, pos, coord, width}
  };
  canal: { x0, x1, z0, z1, waterY, quayY };
  bridges: { x0, x1, z0, z1, deckY }[];
  sidewalks: Rect[];
  buildings: Building[];   // {id,x,z,w,d,h,rotY,style,tint,windowCols,windowRows,seed,roofKind,roofX,roofZ}
  signs: Sign[];           // {id,kind,x,y,z,w,h,rotY,colorIndex,text,style,buildingId,flicker}
  lamps: Lamp[];           // {id,x,z,height,armDirX,armDirZ,armLen}
  trafficLights: TrafficLight[]; // {id,x,y,z,rotY,axis}
  props: Prop[];           // {id,kind,x,y,z,rotY,scale,len}
}
```

**不变量**（R1 必须保证，TS 可以依赖）：

- `lane.axis = AXIS_X` 时 `coord` 是车道中心 Z；`AXIS_Z` 时是车道中心 X。
  `start`/`end` 是沿轴可行驶范围，`dir` = ±1。主街 4 车道（`z = ±1.75, ±5.25`），
  横街 2 车道（`x = X0 ∓ 2`）。
- 每个 `lane` 在进入路口前有且仅有一条 `stopLine`（`stopLines[i].laneId` 指向它）。
- `crosswalks` 至少 2 条横跨主街（`axis = AXIS_Z`，位于路口两侧），至少 1 条横跨横街（`axis = AXIS_X`）。
- `trafficLights` 至少 2 个 `axis = AXIS_X`（主街）+ 2 个 `axis = AXIS_Z`（横街），
  `y ≈ 5.2` 是灯头高度，`rotY` 是**灯头朝向**（朝向迎面来车）：
  朝 `-X` = `-π/2`，朝 `+X` = `+π/2`，朝 `-Z` = `π`，朝 `+Z` = `0`。
  主街 `+X` 向车流（`z > 0` 车道）的灯在 `(X0-9.5, 5.2, 7.6)`、朝 `-X`；
  主街 `-X` 向车流（`z < 0` 车道）的灯在 `(X0+9.5, 5.2, -7.6)`、朝 `+X`；
  横街 `+Z` 向车流的灯在 `(X0-4.6, 5.2, -12.5)`、朝 `-Z`；
  横街 `-Z` 向车流的灯在 `(X0+4.6, 5.2, 12.5)`、朝 `+Z`。
- `buildings` 互不重叠；临街楼正面在 `z = -12`（`rotY = 0`）；`windowCols/rows ≥ 1`。
- `signs` 的 `rotY` **等于所属楼的 `rotY`**（保证从默认机位可读）；招牌之间不重叠；
  `y` 是招牌中心高度；招牌必须落在所属楼正面或屋顶上。
- `lamps` 沿两侧人行道分布，`armDir` 指向车行道。
- `props` 里 `PROP_RAILING` 沿运河驳岸连续排布（`len` 为段长，沿局部 X）。
- 同一种子 → 完全相同的 JSON（逐字节）。不同种子 → 明显不同的街。

## 5. Rust 模块 API（签名固定，实现由各代理完成）

```rust
// src/rng.rs —— R1
pub struct Rng { .. }
impl Rng {
    pub fn new(seed: u32) -> Self;
    pub fn next_u32(&mut self) -> u32;
    pub fn next_u64(&mut self) -> u64;
    pub fn next_f32(&mut self) -> f32;              // [0,1)
    pub fn range_f32(&mut self, lo: f32, hi: f32) -> f32;   // [lo,hi)
    pub fn range_u32(&mut self, lo: u32, hi: u32) -> u32;   // [lo,hi)
    pub fn chance(&mut self, p: f32) -> bool;
    pub fn pick<T: Copy>(&mut self, items: &[T]) -> T;
    pub fn fork(&mut self) -> Rng;
}

// src/layout.rs —— R1（结构体已定义，只实现 generate）
pub fn generate(seed: u32) -> Layout;
impl Layout { pub fn to_json(&self) -> String; pub fn crosswalk_count(&self) -> usize; }

// src/traffic.rs —— R2
pub struct Traffic { .. }
impl Traffic {
    pub fn new(layout: &Layout, seed: u32) -> Self;
    pub fn reset(&mut self, layout: &Layout, seed: u32);
    pub fn update(&mut self, dt: f32, env: &EnvState, peds: &Peds);
    pub fn write_cars(&self, out: &mut Vec<f32>);
    pub fn write_signals(&self, out: &mut Vec<f32>);   // 顺序 = layout.traffic_lights
    pub fn car_count(&self) -> usize;
    pub fn signal_state(&self, axis: u8) -> u8;        // AXIS_X=主街, AXIS_Z=横街
    pub fn time_to_green(&self, axis: u8) -> f32;      // 该轴还要多久变绿（秒）
    pub fn crosswalk_occupied_by_car(&self, id: usize) -> bool;  // 是否有车正压在斑马线上
}

// src/peds.rs —— R3
pub struct Peds { .. }
impl Peds {
    pub fn new(layout: &Layout, seed: u32) -> Self;
    pub fn reset(&mut self, layout: &Layout, seed: u32);
    pub fn update(&mut self, dt: f32, env: &EnvState, traffic: &Traffic);
    pub fn write(&self, out: &mut Vec<f32>);
    pub fn count(&self) -> usize;
    pub fn crosswalk_counts(&self) -> &[u16];           // 下标 = crosswalk id
}

// src/weather.rs —— R4
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct EnvState { /* 16 个 pub f32 字段，顺序同 ENV_* 常量 */ }
pub struct Env { .. }
impl Env {
    pub fn new(seed: u32) -> Self;
    pub fn reset(&mut self, seed: u32);
    pub fn update(&mut self, dt: f32);
    pub fn state(&self) -> EnvState;
    pub fn write(&self, out: &mut Vec<f32>);            // ENV_STRIDE
    pub fn set_time(&mut self, hours: f32);
    pub fn set_auto_cycle(&mut self, on: bool);
    pub fn set_weather(&mut self, kind: u32);
    pub fn set_auto_weather(&mut self, on: bool);
    pub fn weather_kind(&self) -> u32;
}
pub struct Rain { .. }
impl Rain {
    pub fn new(seed: u32) -> Self;
    pub fn reset(&mut self, seed: u32);
    pub fn set_focus(&mut self, x: f32, y: f32, z: f32);
    pub fn set_radius(&mut self, radius: f32);   // 半边长，钳制到 45..=140
    pub fn update(&mut self, dt: f32, env: &EnvState);
    pub fn write(&self, out: &mut Vec<f32>);
    pub fn count(&self) -> usize;
}
pub struct Water { .. }
impl Water {
    pub fn new(seed: u32) -> Self;
    pub fn reset(&mut self, seed: u32);
    pub fn add_ripple(&mut self, x: f32, z: f32, strength: f32);
    pub fn update(&mut self, dt: f32, env: &EnvState);
    pub fn write(&self, out: &mut Vec<f32>);
    pub fn count(&self) -> usize;
}

// src/events.rs —— R5
pub struct Events { .. }
impl Events {
    pub fn new(seed: u32) -> Self;
    pub fn reset(&mut self, seed: u32);
    pub fn update(&mut self, dt: f32, env: &EnvState, layout: &Layout);
    pub fn trigger(&mut self, kind: u32);
    pub fn queued(&self) -> usize;
    pub fn drain(&mut self, out: &mut Vec<f32>);
    pub fn neon_multiplier(&self) -> f32;   // >1 同步闪烁, <1 停电, 1 常态
    pub fn lightning_flash(&self) -> f32;   // 0..1 衰减
}

// src/fx.rs —— R5
pub struct Fx { .. }
impl Fx {
    pub fn new(layout: &Layout, seed: u32) -> Self;
    pub fn reset(&mut self, layout: &Layout, seed: u32);
    pub fn update(&mut self, dt: f32, env: &EnvState, events: &Events);
    pub fn click_sign(&mut self, id: u32);
    pub fn click_lamp(&mut self, id: u32);
    pub fn write_signs(&self, out: &mut Vec<f32>);
    pub fn write_lamps(&self, out: &mut Vec<f32>);
}
```

`World::step` 的顺序（`src/world.rs`，主模型维护）：
`env.update → events.update → 刷新 env_state（含 lightning、traffic multiplier）→
peds.update → traffic.update → rain.update → water.update → fx.update`。

**行人先于车流更新**：这样车流看到的是**本帧**的斑马线占用情况。
行人只有在「冲突方向信号为红 + 剩余时间足够走完 + 斑马线上没有车」时才会踏上斑马线，
并且过街时**加快脚步**（记录里的 `speed` 在 `state == 2` 时可达 2.0–2.6 m/s，
其余状态为 1.1–1.6 m/s 的正常步速）；等灯与驻足时 `phase` 归零。

**Rust 侧通用要求**

- 纯 `f32`/`u32` 运算，不引入新依赖（现有：`wasm-bindgen`、`js-sys`、`serde`、`serde_json`）。
- 不得 panic：所有下标访问用 `get`/`chunks_exact` 或先做边界判断；除数为 0 要保护。
- 不使用 `SystemTime`/`Instant`/随机源；随机性全部来自 `Rng`。
- 固定步长安全：`dt` 可能是 0（摄影模式暂停）或 0.1。
- 单元测试放 `tests/<模块>.rs`，只用公开 API，覆盖正常路径 + 边界（空布局、dt=0、极端密度）。

## 6. TypeScript 模块入口（签名固定）

```ts
// web/src/scene/world/index.ts —— T1
export interface StaticWorldHost { scene: THREE.Scene; layout: Layout }
export interface StaticWorld extends RebuildableSceneModule {
  setSignText(id: number, text: string): void;
}
export function createStaticWorld(host: StaticWorldHost): StaticWorld;
// 负责：楼体+窗户、招牌（文字用 CanvasTexture）、路面/人行道/标线/斑马线/停止线、
//       运河驳岸与桥、路灯几何、道具、天空/星星/月亮/雾/环境光与少量点光。
//       每帧按 ctx.env / ctx.theme / ctx.sim.signs / ctx.sim.lamps 更新。
//       pickables 里给出每块招牌（kind:'sign'）与每盏路灯（kind:'lamp'）。

// web/src/scene/dynamic/index.ts —— T2
export interface DynamicSceneHost { scene: THREE.Scene; layout: Layout }
export type DynamicScene = RebuildableSceneModule;
export function createDynamicScene(host: DynamicSceneHost): DynamicScene;
// 负责：车辆（含头灯/尾灯与拖尾）、行人剪影（撑伞）、雨/雪粒子、信号灯灯头、
//       彩蛋演员（UFO、猫）。每帧从 ctx.sim.* 读取，不缓存 wasm 引用。

// web/src/render/index.ts —— T3
export interface RenderHost {
  renderer: THREE.WebGLRenderer; canvas: HTMLCanvasElement;
  scene: THREE.Scene; camera: THREE.PerspectiveCamera;
  layout: Layout; getTheme(): Theme;
}
export interface RenderPipeline {
  render(ctx: FrameContext): void;      // 反射 → 主场景 → 后处理
  resize(width: number, height: number): void;
  setQuality(q: QualitySettings): void;
  rebuild(layout: Layout): void;
  dispose(): void;
}
export interface ReflectiveSurfaces extends RebuildableSceneModule {}
export function createRenderPipeline(host: RenderHost): RenderPipeline;
export function createReflectiveSurfaces(host: RenderHost, pipeline: RenderPipeline): ReflectiveSurfaces;
// 负责：运河水面（平面反射 + 波动 + 涟漪，pickable kind:'water'）、湿路面覆盖层
//       （积水/反射，强度随 env.wetness）、Bloom、色差、噪点、ACES 输出。
export interface CameraRig {
  camera: THREE.PerspectiveCamera;
  readonly target: THREE.Vector3;
  update(dt: number, time: number): void;
  setAutoOrbit(on: boolean): void;
  resize(aspect: number): void;
  rebuild(layout: Layout): void;
  reset(): void;
  dispose(): void;
}
export function createCameraRig(canvas: HTMLCanvasElement, layout: Layout): CameraRig;
// 负责：OrbitControls（拖拽旋转/滚轮缩放，限制不穿地、不穿楼）、默认机位、
//       autoOrbit 自动运镜。

// web/src/state/index.ts —— T4
export interface AppState {
  seed: number; time: number; autoCycle: boolean;
  weather: WeatherKind; autoWeather: boolean;
  themeId: string; quality: QualitySettings; autoOrbit: boolean;
}
export interface StateStore {
  get(): AppState;
  set(patch: Partial<AppState>): void;
  subscribe(listener: (state: AppState, changed: (keyof AppState)[]) => void): () => void;
}
export const DEFAULT_QUALITY: QualitySettings;
export const WEATHER_OPTIONS: { kind: WeatherKind; name: string }[];
export const THEMES: Theme[];          // ≥ 5 套
export const PRESETS: Preset[];        // ≥ 4 套
export function getTheme(id: string): Theme;
export function readUrlState(search?: string): Partial<AppState>;
export function writeUrlState(state: AppState, replace?: boolean): void;
export function createStateStore(): StateStore;   // 初始值 = 默认值 + URL

// web/src/ui/index.ts —— T4
export interface UIHost { store; getEnv(); getCounts(); getSignIds(); setSignText(id,text);
                           togglePhotoMode(); exportPng(); isPhotoMode(); }
export interface UIFrameInfo { env: EnvState; fps: number; cars: number; peds: number }
export interface UI {
  update(info: UIFrameInfo): void;
  toast(message: string, eggKind?: number): void;  // 彩蛋提示 + 本地收集计数
  setVisible(visible: boolean): void;
  dispose(): void;
}
export function createUI(host: UIHost): UI;

// web/src/input/index.ts —— T4
export interface PickerHost { canvas; camera: THREE.Camera; getPickables(): Pickable[]; onPick(r: PickResult): void }
export interface Picker { dispose(): void }
export function createPicker(host: PickerHost): Picker;
// 规则：只有“按下到抬起位移 < 6px 且时长 < 500ms”才算点击（避免与拖拽旋转冲突）；
//       悬停在可拾取对象上时把 canvas 光标设为 pointer。

// web/src/photo.ts —— T4
export interface PhotoHost { canvas; setPaused(p); isPaused(); renderOnce(); setUiVisible(v); onChange?(active) }
export interface PhotoMode { enter(); exit(); toggle(); isActive(); exportPng(); dispose() }
export function createPhotoMode(host: PhotoHost): PhotoMode;
```

### 6.1 每帧数据流（`web/src/app.ts`，主模型维护）

```
rAF → dt（暂停时为 0）
  → sim.step(dt) + sim.setViewFocus(cameraRig.target)
  → sim.snapshot()（读取全部 typed array，并 drain 事件）
  → cameraRig.update(dt, time)
  → staticWorld.update(ctx) / dynamicScene.update(ctx) / surfaces.update(ctx)
  → pipeline.render(ctx)
  → ui.update({ env, fps, cars, peds })
```

`ctx.sim.events` 只在**本帧**有效（下一帧已被 drain），模块必须在 `update` 里消费。

### 6.2 主题与画质

```ts
interface Theme { id; name; neon: string[6]; building: string[6];
  sky: { night; dusk; day; horizon }; fog; road; sidewalk; water; waterGlow;
  ambient; moon; ui: { bg; panel; text; muted; accent; border } }
interface Preset { id; name; time; weather: WeatherKind; themeId }
interface QualitySettings { bloom: boolean; bloomStrength: number; chromatic: boolean;
                            grain: boolean; reflections: boolean; pixelRatioCap: number }
```

- 主题切换必须**立即**反映到：霓虹色板、楼体色调、天空/雾、水面、UI 配色（CSS 变量）。
- 画质开关：`bloom` 必备；`chromatic`（色差）、`grain`（噪点）、`reflections`（反射通道）可开关。

### 6.3 调试 API（`window.__NEON__`，主模型提供，QA 依赖）

```ts
ready: boolean; version: string;
getState(): { seed, time, weather, themeId, autoCycle, autoWeather, autoOrbit,
              paused, photoMode, fps, counts: {cars, peds, rain, ripples, signs, lamps} }
getEnv(): EnvState
getSignScreenPos(id): {x, y, visible}     // 屏幕坐标（CSS 像素）
getLampScreenPos(id): {x, y, visible}
getWaterScreenPos(x, z): {x, y, visible}
getSignIntensity(id): number; getSignGlitch(id): number; getLampOn(id): boolean
rippleCount(): number
capture(): string                        // 立即渲染一帧并返回 canvas.toDataURL()
setTime(h); setWeather(k); setTheme(id); setSeed(s); triggerEvent(kind)
```

## 7. 交互与彩蛋

| 交互 | 触发 | 反馈 |
| --- | --- | --- |
| 点霓虹招牌 | `sim.clickSign(id)` | 该招牌 1~2 秒闪烁/glitch（`sign_states` 的 intensity 抖动 + glitch>0） |
| 点路灯 | `sim.clickLamp(id)` | 该路灯开关切换（`lamp_states` 的 on 翻转），手动状态优先于自动 |
| 点水面 | `sim.clickWater(x, z)` | 产生一圈涟漪（`ripples` 新增一条，TS 水面着色器可见） |

彩蛋（Rust 调度，低频、无害）：UFO 掠过、猫窜过街、整街霓虹同步闪一下、闪电（雷暴时）、
短暂停电。TS 侧：T2 负责 UFO / 猫的可视化，T4 负责 toast 与本地收集计数。

## 8. 质量与性能基线

- 桌面浏览器流畅：目标 60 fps（1080p）。总 draw call 尽量 < 250，三角面 < 400k。
- 窗户、车辆、行人、雨、道具等重复几何**必须**用 `InstancedMesh` 或合并几何。
- `update()` 热路径不要每帧 `new` 大对象；复用 buffer / typed array。
- 反射 RT 分辨率 ≤ 主画布的 0.5 倍；Bloom 在半分辨率上做。
- 任何模块在 `count === 0`、空布局、`dt === 0` 时不得报错。
- 不得引用外部 CDN / 外部资源；几何全部程序化生成；文字用系统字体栈。
- 代码注释用英文，文档/UI 文案用中文。

## 9. 验证命令

```bash
# Rust（仓库根目录）
cargo test                      # 全量
cargo test --test <你的测试文件>  # 单文件

# TypeScript（web/ 目录）
npm ci                          # 首次（worktree 里没有 node_modules）
npm run typecheck               # 会先跑 wasm-pack 构建 wasm，再 tsc --noEmit
npm run build                   # vite 生产构建
npm run test                    # vitest（web/tests/unit）
npm run test:e2e                # playwright（web/tests/e2e，需要先 npm run build）

# 看效果（需要先 npm run build && npm run preview，或 npm run dev）
node scripts/shot.mjs --out /tmp/a.png --wait 1500 \
  --eval "window.__NEON__.setTime(22); window.__NEON__.setWeather(1)"
```

`scripts/shot.mjs` 会等 `window.__NEON__.ready`，打印 state 与控制台日志，并截图到 `--out`。
**每次改完都要自己截图看一眼**，不要只靠类型检查。

## 10. 协作规则

1. 只改自己名下的文件（见 §2）。需要契约改动 → 写进最终报告。
2. 不要 `git push`、不要 `git merge`、不要改 `master`；在 worktree 分支上提交即可。
3. 提交信息用 Conventional Commits（`feat(layout): ...`），英文或中文均可。
4. 最终报告必须包含：做了什么、**验证命令与真实输出**、已知问题/未完成项、
   需要主模型或其他人配合的事项。不得虚报通过。
5. 遇到无法自行解决的问题（接口不够用、契约矛盾、依赖缺失）→ 停下并报告，不要绕过。
