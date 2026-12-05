# 霓虹街区 · Neon Street Block

一个可静态部署的 3D 霓虹街区网页场景：程序化生成的一个街区，有霓虹招牌、街道、运河与倒影、
车流、行人剪影、昼夜与天气变化、配色主题切换、点击交互、随机彩蛋和摄影模式。

- **Rust → WebAssembly** 负责全部模拟与程序化生成（街区生成、车流、行人、时间/天气状态机、
  雨雪粒子、水面涟漪、彩蛋调度、招牌与路灯状态）。
- **TypeScript + three.js** 负责渲染（几何、后处理、反射）、UI、输入拾取、URL 状态与构建。

线上地址与验证结果见本文末尾「交付信息」。

## 功能

| 功能 | 说明 |
| --- | --- |
| 3D 低多边形街区 | 楼宇、霓虹招牌（横向 / 竖向 / 天台）、街道、人行道、路灯、运河 + 桥、道具 |
| 昼夜 | 时间滑块 + 自动循环；光照、霓虹亮度、窗户亮灯率、车流与行人密度联动 |
| 天气 | 晴 / 雨 / 雾 / 雪 / 雷暴；湿地面反射、水面倒影波动、涟漪；雾随天气变化 |
| 车流 | 主街 4 车道 + 横街 2 车道、红绿灯、跟车模型、车灯与尾灯拖尾、斑马线让行 |
| 行人 | 撑伞剪影、步态、过马路状态机（等灯 → 过街） |
| 点击交互 | 点招牌 → 闪烁 glitch；点路灯 → 开关；点水面 → 涟漪 |
| 配色主题 | 5 套主题一键切换，UI 与霓虹色板联动 |
| 预设场景 | 4 套以上「时间 + 天气 + 配色」组合 |
| 换一条街 | 种子化程序生成；URL 编码时间 / 天气 / 配色 / 种子，可分享 |
| 随机彩蛋 | UFO 掠过、猫窜过街、整街霓虹同步闪一下、闪电、短暂停电（本地收集计数） |
| 摄影模式 | 隐藏 UI、暂停模拟、导出 PNG |
| 后处理 | Bloom（必备）+ 可开关的色差、噪点、反射 |

## 目录结构

```
Cargo.toml              wasm crate 清单
src/
  lib.rs                wasm-bindgen 导出面（契约）
  world.rs              模块装配与 step 顺序
  consts.rs             常量镜像（stride / 上限 / 枚举）
  rng.rs                确定性 PRNG
  layout.rs             程序化街区生成（Layout JSON）
  traffic.rs            车道、跟车模型、信号灯
  peds.rs               行人状态机
  weather.rs            昼夜/天气状态机、雨雪粒子、水面涟漪
  events.rs             彩蛋调度
  fx.rs                 招牌 / 路灯动态状态
tests/                  Rust 集成测试（每个模块一个文件）
web/
  src/contract.ts       TS 侧契约镜像（类型 + 常量）
  src/wasm.ts           wasm 包装（loadSim / loadSimFromBytes / 契约校验）
  src/app.ts            装配与主循环
  src/scene/world/      静态场景（楼、招牌、路面、路灯、道具、天空与灯光）
  src/scene/dynamic/    车辆、行人、雨雪、信号灯、彩蛋演员
  src/render/           反射水面、湿路面、后处理、相机
  src/state/            状态仓库、URL 状态、主题、预设
  src/ui/               控制面板、样式、提示
  src/input/            点击拾取
  src/photo.ts          摄影模式
  tests/unit/           vitest 单元测试
  tests/e2e/            Playwright 端到端测试
  scripts/              wasm 构建、无头截图
scripts/build.mjs       一键构建（wasm → 类型检查 → 单测 → 打包）
docs/CONTRACT.md        跨模块契约（权威接口说明）
.github/workflows/      CI 与 GitHub Pages 部署
```

## 构建

依赖：

- Rust stable + `wasm32-unknown-unknown` target
- [`wasm-pack`](https://rustwasm.github.io/wasm-pack/installer/)
- Node.js 22 + npm

```bash
# 仓库根目录：一键构建（wasm → tsc → vitest → vite build）
node scripts/build.mjs

# 或者分步
cargo test                      # Rust 单元 / 集成测试
cd web
npm ci
npm run wasm                    # wasm-pack → web/src/wasm/
npm run typecheck               # tsc --noEmit
npm run test                    # vitest
npm run build                   # 产物在 web/dist
npm run preview                 # 本地预览
```

开发模式：`cd web && npm run dev`（会先构建 wasm，再启动 Vite）。

调试：页面暴露 `window.__NEON__`（`getState()`、`getEnv()`、`setTime()`、`setWeather()`、
`setTheme()`、`setSeed()`、`triggerEvent()`、`capture()` 等），端到端测试与截图脚本都依赖它。

## 部署

`.github/workflows/deploy.yml` 在推送到 `master` 时构建并发布到 GitHub Pages
（`actions/configure-pages` + `upload-pages-artifact` + `deploy-pages`）。
仓库的 Pages 来源需设置为 **GitHub Actions**。构建产物是纯静态文件（`web/dist`），
`base: './'` 保证可以部署在任意子路径下。

## 测试

| 层 | 命令 | 覆盖 |
| --- | --- | --- |
| Rust | `cargo test` | PRNG、布局不变量、车流、行人、天气、彩蛋/招牌状态 |
| TS 单元 | `cd web && npm run test` | wasm 初始化与契约校验、布局不变量、时间/天气/点击交互、URL 状态 |
| 端到端 | `cd web && npm run test:e2e` | 页面加载、canvas 有渲染输出、时间滑块、主题切换、点击交互、URL 恢复、摄影模式 |

端到端测试用本机 Chrome + 软件 WebGL（SwiftShader），不需要下载浏览器。

## 资产与许可

- **没有任何外部美术或音频资产**。楼体、招牌、路面、桥、车辆、行人、雨雪、道具全部由代码
  程序化生成（three.js 几何 + 自写着色器 + Canvas 文字贴图）。
- 招牌文字使用**系统字体栈**渲染，不打包字体文件；因此在缺少 CJK 字体的环境里中文招牌会
  显示为方框（CI 截图需要 `fonts-noto-cjk`）。
- 依赖库：`three`（MIT）、`vite`（MIT）、`typescript`（Apache-2.0）、`vitest`（MIT）、
  `@playwright/test`（Apache-2.0）、`wasm-bindgen` / `js-sys` / `serde` / `serde_json`
  （MIT / Apache-2.0）。许可证文件随各自 npm 包 / crate 分发。
- 本仓库代码以 MIT 许可发布（见 `LICENSE`）。

## 已知限制

见 `TODO.md` 的「已知限制」一节（桌面浏览器为准、无实时阴影、平面反射而非屏幕空间反射、
招牌文字依赖系统字体、换种子会整体重建几何）。

## 交付信息

- **线上地址**：https://sovlyn.github.io/neon_street_minimax/
- **仓库**：https://github.com/SovLyn/neon_street_minimax
- **关键 commit**：
  - `9f356a1` 项目骨架与跨模块契约（Rust/WASM 核心 + three.js 渲染层）
  - `e8d74a8` 行人重写与车流/行人集成修复（红灯越线、斑马线让行顺序、测试助手方向错误）
  - `18613e9` 彩蛋调度与招牌/路灯动态状态
  - `a1bc1d0` 修复水面/湿路面反射采样（着色器丢弃反射 UV）
- **部署**：`Deploy to GitHub Pages` 与 `CI` 工作流在 `a1bc1d0` 上均 **success**；线上页面已用无头 Chrome 实测：
  wasm 初始化成功、canvas 有渲染输出、`window.__NEON__.getState()` 返回
  `cars 12 / peds 26 / rain 3893 / signs 38 / lamps 22 / ripples 6`。

### 验证命令与结果（本地实测）

| 命令 | 结果 |
| --- | --- |
| `cargo test` | 89 passed（rng 2 / events+fx 15 / layout 10 / peds 17 / traffic 16 / weather 29） |
| `cargo clippy --all-targets` | 0 warnings |
| `cd web && npm run typecheck` | 通过（先构建 wasm，再 `tsc --noEmit`） |
| `cd web && npm run test` | 24 passed（wasm 初始化 8 + 状态/主题/URL 16） |
| `cd web && npm run build` | 通过 |
| `cd web && npm run test:e2e` | **12 passed**（页面启动、canvas 非纯色且昼夜不同、时间滑块、主题切换、雨、三种点击交互、URL 往返、摄影模式暂停+PNG 下载、彩蛋、换种子） |
| 线上 URL | HTTP 200，无头浏览器实测可运行 |

> e2e 需要清空代理环境变量并确保没有残留预览服务：
> `HTTP_PROXY= HTTPS_PROXY= NO_PROXY=127.0.0.1,localhost npm run test:e2e`

### 子代理分工与模型使用

| 模块 | 实现者 | 模型 |
| --- | --- | --- |
| 契约/骨架/装配/集成/审查/部署 | 主模型 | MiniMax-M4（会话模型） |
| 首个 wasm 初始化单测 | 子代理 | MiniMax-M3.1-Flash |
| 布局生成 R1、车流 R2、天气 R4 | 子代理 | MiniMax-M3 |
| 行人 R3 | 子代理起草 → 主模型重写 | MiniMax-M3（中断）→ MiniMax-M4 |
| 彩蛋与招牌状态 R5 | 主模型 | MiniMax-M4 |
| 静态场景 T1、动态实体 T2、渲染管线 T3、UI T4、QA、反射修复 | 子代理 | **deepseek-flash** |

过程中的额度与限流事件（如实记录）：
- 首次同时下发 9 个子代理 → MiniMax 429（RPM/TPM）全部被杀，无产出；之后改为最多 2 个并发。
- 两次 `402 insufficient_balance`，其中一次导致 T1/T2 中断（工作已通过增量提交保留）。
- `deepseek-v4-pro` 试用于 T1 收尾：只做了侦察、无代码产出，且用量/表现不如 flash，随即按用户指示全部改用 `deepseek-flash`。
- **偏离任务书 §6.1**：任务书要求子代理只用 MiniMax 系列模型；因 MiniMax 额度耗尽，经用户明确指示改为使用 DeepSeek（flash）。

### 已知限制

- 桌面浏览器为准，未在 Firefox / Safari 上验证；无头 SwiftShader 下约 6–32 fps（软件渲染，非真实 GPU 表现）。
- 色差与噪点默认开启（已调低到不遮蔽窗户细节的强度），可在「画质」面板单独关闭。
- 湿路面反射需要 `wetness` 累积（下雨约 30 秒后才明显），刚切到雨天时路面反射较淡。
- 无实时阴影；招牌文字依赖系统字体（无线上 CJK 字体的环境会显示方框）。
- 车辆与行人不做真实碰撞检测；换种子会整体重建几何（一次性卡顿）。
- 详见 `TODO.md`。
- **CI 偶发失败**：`wasm-opt`（binaryen）在 GitHub Actions 上偶发 `Fatal: error in parsing input`
  （同一 commit 的 CI 通过而 Deploy 失败过一次）。这不是代码问题：重新运行失败的 job 即可
  （`gh run rerun --job` 或 Actions 页面 Re-run failed jobs）。本地 `wasm-pack` 构建正常。
