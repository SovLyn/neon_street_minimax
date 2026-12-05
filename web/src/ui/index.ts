/**
 * UI panel: time, weather, themes, presets, seed, quality, sign text, photo
 * mode, live readout and easter-egg toasts. Owned by the UI agent (T4).
 *
 * The panel is mounted into `#ui-root`, takes its accent from the active theme
 * through CSS custom properties on `<html>` and never covers the centre of the
 * canvas: it is a fixed-width column on the right that can be collapsed.
 */
import {
  EVENT_BLACKOUT,
  EVENT_CAT,
  EVENT_LIGHTNING,
  EVENT_NEON_FLASH,
  EVENT_UFO,
  type EnvState,
  type QualitySettings,
  type Theme,
  type WeatherKind,
} from '../contract';
import {
  PRESETS,
  THEMES,
  WEATHER_OPTIONS,
  getTheme,
  type AppState,
  type StateStore,
} from '../state';

export interface UIHost {
  store: StateStore;
  /** Live environment (the time slider follows `env.timeOfDay`). */
  getEnv(): EnvState;
  getCounts(): { cars: number; peds: number };
  /** Ids of every neon sign, for the custom sign text input. */
  getSignIds(): number[];
  setSignText(id: number, text: string): void;
  togglePhotoMode(): void;
  exportPng(): void;
  isPhotoMode(): boolean;
}

export interface UIFrameInfo {
  env: EnvState;
  fps: number;
  cars: number;
  peds: number;
}

export interface UI {
  /** Called every frame with live values. */
  update(info: UIFrameInfo): void;
  /** Show a transient message; `eggKind` is an `EVENT_*` constant when the
   *  message announces an easter egg (used for the local collection counter). */
  toast(message: string, eggKind?: number): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------
// tiny DOM helpers (no framework, no `any`)
// ---------------------------------------------------------------------------

interface ElProps {
  class?: string;
  text?: string;
  html?: string;
  testId?: string;
  attrs?: Record<string, string>;
  on?: Record<string, (event: Event) => void>;
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  children: (Node | null)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class !== undefined) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.html !== undefined) node.innerHTML = props.html;
  if (props.testId !== undefined) node.dataset['testid'] = props.testId;
  for (const [name, value] of Object.entries(props.attrs ?? {})) node.setAttribute(name, value);
  for (const [name, handler] of Object.entries(props.on ?? {})) {
    node.addEventListener(name, handler as EventListener);
  }
  for (const child of children) if (child !== null) node.append(child);
  return node;
}

/** `#rrggbb` / `#rgb` -> `rgba(r, g, b, alpha)`; falls back to the input. */
function tint(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (match === null) return hex;
  let digits = match[1];
  if (digits.length === 3) digits = digits.replace(/./g, (c) => c + c);
  const value = Number.parseInt(digits, 16);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Hours (0..24) -> `HH:MM`. */
function clockLabel(hours: number): string {
  const safe = Number.isFinite(hours) ? Math.min(23.999, Math.max(0, hours)) : 0;
  const hh = Math.floor(safe);
  const mm = Math.floor((safe - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** Snap a free-form hour value onto the 0.25 h slider grid. */
function snapTime(hours: number): number {
  return Math.min(24, Math.max(0, Math.round(hours * 4) / 4));
}

/** The theme palette is published as CSS custom properties on `<html>`. */
const THEME_VARS = [
  '--ns-bg',
  '--ns-panel',
  '--ns-text',
  '--ns-muted',
  '--ns-accent',
  '--ns-border',
  '--ns-accent-soft',
  '--ns-accent-glow',
] as const;

function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  const style = root.style;
  style.setProperty('--ns-bg', theme.ui.bg);
  style.setProperty('--ns-panel', theme.ui.panel);
  style.setProperty('--ns-text', theme.ui.text);
  style.setProperty('--ns-muted', theme.ui.muted);
  style.setProperty('--ns-accent', theme.ui.accent);
  style.setProperty('--ns-border', theme.ui.border);
  style.setProperty('--ns-accent-soft', tint(theme.ui.accent, 0.16));
  style.setProperty('--ns-accent-glow', tint(theme.ui.accent, 0.45));
}

// ---------------------------------------------------------------------------
// easter-egg collection (persisted locally)
// ---------------------------------------------------------------------------

const EGG_STORAGE_KEY = 'neon-street.eggs.v1';
const EGG_KINDS = [EVENT_UFO, EVENT_CAT, EVENT_NEON_FLASH, EVENT_LIGHTNING, EVENT_BLACKOUT];

function loadEggs(): number[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(EGG_STORAGE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (value): value is number => typeof value === 'number' && EGG_KINDS.includes(value),
    );
  } catch {
    return [];
  }
}

function saveEggs(kinds: number[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(EGG_STORAGE_KEY, JSON.stringify(kinds));
    }
  } catch {
    // Private mode / quota: the counter simply does not persist.
  }
}

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

/** How long a toast stays fully visible before it fades out (ms). */
const TOAST_LIFE = 2600;
const TOAST_FADE = 380;
/** Ignore live time updates for this long after a user edit (ms). */
const SLIDER_HOLD_MS = 700;

export function createUI(host: UIHost): UI {
  if (typeof document === 'undefined') {
    return {
      update: (): void => undefined,
      toast: (): void => undefined,
      setVisible: (): void => undefined,
      dispose: (): void => undefined,
    };
  }

  const mount = document.getElementById('ui-root') ?? document.body;
  let state: AppState = host.store.get();
  let uiVisible = true;
  let photoActive = host.isPhotoMode();
  let eggs = loadEggs();

  // ---- panel scaffold -----------------------------------------------------
  const clock = h('span', { class: 'ns-clock', testId: 'clock', text: clockLabel(state.time) });
  const autoCycleBtn = h('button', {
    class: 'ns-chip ns-chip--toggle',
    testId: 'auto-cycle',
    text: '自动循环',
    attrs: { type: 'button', 'aria-pressed': String(state.autoCycle) },
    on: { click: () => host.store.set({ autoCycle: !host.store.get().autoCycle }) },
  });
  const timeSlider = h('input', {
    class: 'ns-range',
    testId: 'time-slider',
    attrs: {
      type: 'range',
      min: '0',
      max: '24',
      step: '0.25',
      value: String(state.time),
      'aria-label': '时间（小时）',
    },
  });

  const weatherRow = h('div', { class: 'ns-seg' });
  const weatherButtons = new Map<WeatherKind, HTMLButtonElement>();
  for (const option of WEATHER_OPTIONS) {
    const button = h('button', {
      class: 'ns-seg__btn',
      testId: `weather-${option.kind}`,
      text: option.name,
      attrs: { type: 'button', 'aria-pressed': 'false' },
      on: { click: () => host.store.set({ weather: option.kind }) },
    });
    weatherButtons.set(option.kind, button);
    weatherRow.append(button);
  }
  const autoWeatherBtn = h('button', {
    class: 'ns-chip ns-chip--toggle',
    testId: 'auto-weather',
    text: '自动天气',
    attrs: { type: 'button', 'aria-pressed': String(state.autoWeather) },
    on: { click: () => host.store.set({ autoWeather: !host.store.get().autoWeather }) },
  });

  const themeGrid = h('div', { class: 'ns-themes' });
  const themeButtons = new Map<string, HTMLButtonElement>();
  for (const theme of THEMES) {
    const swatch = h('span', { class: 'ns-swatch', attrs: { 'aria-hidden': 'true' } });
    for (const colour of theme.neon) {
      const dot = h('i', { class: 'ns-swatch__dot' });
      dot.style.background = colour;
      dot.style.boxShadow = `0 0 6px ${tint(colour, 0.75)}`;
      swatch.append(dot);
    }
    const button = h(
      'button',
      {
        class: 'ns-theme',
        testId: `theme-${theme.id}`,
        attrs: { type: 'button', 'aria-pressed': 'false', title: theme.name },
        on: { click: () => host.store.set({ themeId: theme.id }) },
      },
      [swatch, h('span', { class: 'ns-theme__name', text: theme.name })],
    );
    themeButtons.set(theme.id, button);
    themeGrid.append(button);
  }

  const presetGrid = h('div', { class: 'ns-presets' });
  for (const preset of PRESETS) {
    presetGrid.append(
      h('button', {
        class: 'ns-chip ns-preset',
        testId: `preset-${preset.id}`,
        text: preset.name,
        attrs: { type: 'button', title: `${preset.name} · ${clockLabel(preset.time)}` },
        on: {
          click: () =>
            host.store.set({ time: preset.time, weather: preset.weather, themeId: preset.themeId }),
        },
      }),
    );
  }

  const seedValue = h('span', { class: 'ns-seed', testId: 'seed-value', text: `#${state.seed}` });
  const seedRow = h('div', { class: 'ns-row ns-row--tight' }, [
    h('button', {
      class: 'ns-btn ns-btn--primary',
      testId: 'seed-random',
      text: '换一条街',
      attrs: { type: 'button', title: '随机生成一条新的街区' },
      on: {
        click: () => {
          const seed = Math.floor(Math.random() * 9_000_000) + 1000;
          host.store.set({ seed });
        },
      },
    }),
    seedValue,
    h('button', {
      class: 'ns-btn',
      testId: 'copy-link',
      text: '复制链接',
      attrs: { type: 'button', title: '复制当前状态的分享链接' },
      on: { click: () => void copyLink() },
    }),
  ]);

  const qualityRow = h('div', { class: 'ns-seg ns-seg--wrap' });
  type QualityToggleKey = Extract<
    keyof QualitySettings,
    'bloom' | 'chromatic' | 'grain' | 'reflections'
  >;
  const qualityButtons = new Map<QualityToggleKey, HTMLButtonElement>();
  const QUALITY_TOGGLES: { key: QualityToggleKey; label: string }[] = [
    { key: 'bloom', label: 'Bloom' },
    { key: 'chromatic', label: '色差' },
    { key: 'grain', label: '噪点' },
    { key: 'reflections', label: '反射' },
  ];
  for (const toggle of QUALITY_TOGGLES) {
    const button = h('button', {
      class: 'ns-seg__btn',
      testId: `quality-${toggle.key}`,
      text: toggle.label,
      attrs: { type: 'button', 'aria-pressed': 'false' },
      on: {
        click: () => {
          const quality = host.store.get().quality;
          host.store.set({ quality: { ...quality, [toggle.key]: !quality[toggle.key] } });
        },
      },
    });
    qualityButtons.set(toggle.key, button);
    qualityRow.append(button);
  }
  const bloomStrength = h('input', {
    class: 'ns-range ns-range--slim',
    testId: 'bloom-strength',
    attrs: {
      type: 'range',
      min: '0',
      max: '2',
      step: '0.05',
      value: String(state.quality.bloomStrength),
      'aria-label': 'Bloom 强度',
    },
    on: {
      input: (event) => {
        const value = Number((event.target as HTMLInputElement).value);
        const quality = host.store.get().quality;
        host.store.set({ quality: { ...quality, bloomStrength: value } });
      },
    },
  });
  const bloomValue = h('span', {
    class: 'ns-value',
    testId: 'bloom-value',
    text: state.quality.bloomStrength.toFixed(2),
  });

  const signSelect = h('select', {
    class: 'ns-select',
    testId: 'sign-select',
    attrs: { 'aria-label': '选择招牌' },
  });
  const signInput = h('input', {
    class: 'ns-input',
    testId: 'sign-text',
    attrs: {
      type: 'text',
      maxlength: '18',
      placeholder: '新的招牌文字',
      'aria-label': '招牌文字',
    },
  });
  const signApply = h('button', {
    class: 'ns-btn ns-btn--primary',
    testId: 'sign-text-apply',
    text: '应用',
    attrs: { type: 'button' },
    on: {
      click: () => {
        const id = Number(signSelect.value);
        const text = signInput.value.trim();
        if (!Number.isFinite(id)) {
          toast('请先选择一块招牌');
          return;
        }
        if (text === '') {
          toast('招牌文字不能为空');
          return;
        }
        host.setSignText(id, text);
        toast(`招牌 #${id} 已改为「${text}」`);
      },
    },
  });

  const photoBtn = h('button', {
    class: 'ns-btn ns-btn--primary ns-btn--wide',
    testId: 'photo-toggle',
    text: '摄影模式',
    attrs: { type: 'button', title: '隐藏界面并暂停模拟（Esc 退出）' },
    on: {
      click: () => {
        host.togglePhotoMode();
        syncPhoto();
      },
    },
  });
  const photoHint = h('span', {
    class: 'ns-hint ns-hint--inline',
    text: 'Esc 退出',
    attrs: { title: '摄影模式会暂停模拟并隐藏界面，按 Esc 或再次点击按钮退出' },
  });

  const fpsValue = h('b', { testId: 'stats-fps', text: '--' });
  const carsValue = h('b', { testId: 'stats-cars', text: '0' });
  const pedsValue = h('b', { testId: 'stats-peds', text: '0' });
  const eggValue = h('b', { testId: 'egg-count', text: `${eggs.length}/${EGG_KINDS.length}` });

  const body = h('div', { class: 'ns-body' }, [
    section('时间', h('div', { class: 'ns-title-row' }, [clock, autoCycleBtn]), [timeSlider]),
    section('天气', autoWeatherBtn, [weatherRow]),
    section('主题', null, [themeGrid]),
    section('预设', null, [presetGrid]),
    section('街道', null, [seedRow]),
    section(
      '画质',
      null,
      [
        qualityRow,
        h('div', { class: 'ns-slider-row' }, [
          h('span', { class: 'ns-sub', text: '泛光强度' }),
          bloomStrength,
          bloomValue,
        ]),
      ],
    ),
    section('招牌文字', null, [
      h('div', { class: 'ns-field' }, [signSelect, signInput, signApply]),
    ]),
    h('div', { class: 'ns-photo-sec' }, [photoBtn, photoHint]),
  ]);

  const stats = h('div', { class: 'ns-stats' }, [
    h('span', { class: 'ns-stat' }, [h('em', { text: 'FPS' }), fpsValue]),
    h('span', { class: 'ns-stat' }, [h('em', { text: '车' }), carsValue]),
    h('span', { class: 'ns-stat' }, [h('em', { text: '人' }), pedsValue]),
    h('span', { class: 'ns-stat ns-stat--egg', attrs: { title: '找到的彩蛋' } }, [
      h('em', { text: '彩蛋' }),
      eggValue,
    ]),
  ]);

  const collapseBtn = h('button', {
    class: 'ns-icon',
    testId: 'panel-toggle',
    text: '−',
    attrs: { type: 'button', 'aria-expanded': 'true', 'aria-label': '收起面板', title: '收起 / 展开' },
    on: {
      click: () => {
        const collapsed = panel.classList.toggle('ns-panel--collapsed');
        collapseBtn.textContent = collapsed ? '+' : '−';
        collapseBtn.setAttribute('aria-expanded', String(!collapsed));
        collapseBtn.setAttribute('aria-label', collapsed ? '展开面板' : '收起面板');
      },
    },
  });

  const panel = h('aside', { class: 'ns-panel', testId: 'panel' }, [
    h('div', { class: 'ns-head' }, [
      h('span', { class: 'ns-brand' }, [
        h('b', { text: '霓虹街区' }),
        h('em', { text: 'NEON STREET BLOCK' }),
      ]),
      collapseBtn,
    ]),
    body,
    stats,
  ]);

  // Minimal bar that is only mounted while photo mode is active: the panel
  // itself is hidden in photo mode, this keeps "导出 PNG" reachable.
  const photoBar = h('div', { class: 'ns-photo', testId: 'photo-bar' }, [
    h('span', { class: 'ns-photo__tag', text: '摄影模式' }),
    h('button', {
      class: 'ns-btn ns-btn--primary',
      testId: 'photo-export',
      text: '导出 PNG',
      attrs: { type: 'button', title: '渲染一帧并下载 PNG' },
      on: { click: () => host.exportPng() },
    }),
    h('button', {
      class: 'ns-btn',
      testId: 'photo-exit',
      text: '退出',
      attrs: { type: 'button', title: 'Esc' },
      on: {
        click: () => {
          host.togglePhotoMode();
          syncPhoto();
        },
      },
    }),
    h('span', { class: 'ns-photo__hint', text: 'Esc 退出' }),
  ]);

  const toasts = h('div', {
    class: 'ns-toasts',
    testId: 'toasts',
    attrs: { 'aria-live': 'polite', 'aria-atomic': 'false' },
  });

  const root = h('div', { class: 'ns-root', testId: 'ui-root' }, [panel, photoBar, toasts]);

  function section(title: string, extra: HTMLElement | null, content: HTMLElement[]): HTMLElement {
    const head = h('div', { class: 'ns-sec__head' }, [
      h('span', { class: 'ns-sec__title', text: title }),
      extra,
    ]);
    return h('section', { class: 'ns-sec' }, [head, ...content]);
  }

  // ---- link + clipboard ---------------------------------------------------
  async function copyLink(): Promise<void> {
    const url = typeof location === 'undefined' ? '' : location.href;
    if (url === '') {
      toast('当前环境不支持复制链接');
      return;
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
      } else {
        throw new Error('no clipboard');
      }
      toast('链接已复制到剪贴板');
    } catch {
      // Fallback for insecure origins: hidden textarea + execCommand.
      try {
        const area = h('textarea', { class: 'ns-hidden', attrs: { readonly: 'readonly' } });
        area.value = url;
        document.body.append(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        toast(ok ? '链接已复制到剪贴板' : '复制失败，请手动复制地址栏');
      } catch {
        toast('复制失败，请手动复制地址栏');
      }
    }
  }

  // ---- toasts -------------------------------------------------------------
  function toast(message: string, eggKind?: number): void {
    if (eggKind !== undefined && EGG_KINDS.includes(eggKind) && !eggs.includes(eggKind)) {
      eggs = [...eggs, eggKind];
      saveEggs(eggs);
      eggValue.textContent = `${eggs.length}/${EGG_KINDS.length}`;
      eggValue.parentElement?.classList.add('ns-stat--pop');
      window.setTimeout(() => eggValue.parentElement?.classList.remove('ns-stat--pop'), 900);
    }
    const node = h('div', { class: 'ns-toast' }, [
      h('span', { class: 'ns-toast__mark', attrs: { 'aria-hidden': 'true' } }),
      h('span', { class: 'ns-toast__text', text: message }),
    ]);
    toasts.append(node);
    while (toasts.childElementCount > 5) toasts.firstElementChild?.remove();
    // Show, then fade: two timers so the CSS transition has time to run.
    window.requestAnimationFrame(() => node.classList.add('ns-toast--in'));
    window.setTimeout(() => node.classList.add('ns-toast--out'), TOAST_LIFE);
    window.setTimeout(() => node.remove(), TOAST_LIFE + TOAST_FADE);
  }

  // ---- state -> DOM -------------------------------------------------------
  function refreshSignOptions(): void {
    const ids = host.getSignIds();
    const previous = signSelect.value;
    signSelect.replaceChildren();
    if (ids.length === 0) {
      signSelect.append(
        h('option', { text: '（暂无招牌）', attrs: { value: '', disabled: 'disabled' } }),
      );
      return;
    }
    for (const id of ids) {
      signSelect.append(h('option', { text: `招牌 #${id}`, attrs: { value: String(id) } }));
    }
    signSelect.value = ids.some((id) => String(id) === previous) ? previous : String(ids[0]);
  }

  function syncControls(): void {
    autoCycleBtn.setAttribute('aria-pressed', String(state.autoCycle));
    autoCycleBtn.classList.toggle('is-on', state.autoCycle);
    autoWeatherBtn.setAttribute('aria-pressed', String(state.autoWeather));
    autoWeatherBtn.classList.toggle('is-on', state.autoWeather);
    for (const [kind, button] of weatherButtons) {
      const on = state.weather === kind && !state.autoWeather;
      button.setAttribute('aria-pressed', String(state.weather === kind));
      button.classList.toggle('is-on', on);
    }
    for (const [id, button] of themeButtons) {
      const on = state.themeId === id;
      button.setAttribute('aria-pressed', String(on));
      button.classList.toggle('is-on', on);
    }
    for (const [key, button] of qualityButtons) {
      const on = state.quality[key] === true;
      button.setAttribute('aria-pressed', String(on));
      button.classList.toggle('is-on', on);
    }
    bloomStrength.value = String(state.quality.bloomStrength);
    bloomValue.textContent = state.quality.bloomStrength.toFixed(2);
    seedValue.textContent = `#${state.seed}`;
    applyTheme(getTheme(state.themeId));
  }

  /** Photo mode swaps the panel for the minimal export bar. */
  function syncPhoto(): void {
    photoActive = host.isPhotoMode();
    photoBar.classList.toggle('is-active', photoActive);
    photoBtn.textContent = photoActive ? '退出摄影模式' : '摄影模式';
  }

  // ---- live time slider ---------------------------------------------------
  let dragging = false;
  let lastEdit = 0;
  const markEdit = (): void => {
    lastEdit = typeof performance === 'undefined' ? Date.now() : performance.now();
  };
  timeSlider.addEventListener('pointerdown', () => {
    dragging = true;
    markEdit();
  });
  const releaseSlider = (): void => {
    dragging = false;
    markEdit();
  };
  timeSlider.addEventListener('pointerup', releaseSlider);
  timeSlider.addEventListener('pointercancel', releaseSlider);
  timeSlider.addEventListener('blur', releaseSlider);
  timeSlider.addEventListener('keydown', markEdit);
  timeSlider.addEventListener('input', () => {
    markEdit();
    const value = Number(timeSlider.value);
    if (Number.isFinite(value)) {
      clock.textContent = clockLabel(value);
      host.store.set({ time: value });
    }
  });

  // ---- wiring -------------------------------------------------------------
  const unsubscribe = host.store.subscribe((next: AppState, changed: (keyof AppState)[]) => {
    const previousSeed = state.seed;
    state = next;
    if (changed.includes('seed') && next.seed !== previousSeed) refreshSignOptions();
    if (!dragging) timeSlider.value = String(snapTime(next.time));
    clock.textContent = clockLabel(next.time);
    syncControls();
  });

  applyTheme(getTheme(state.themeId));
  refreshSignOptions();
  syncControls();
  syncPhoto();
  mount.append(root);

  // ---- per-frame ----------------------------------------------------------
  let lastFps = -1;
  let lastCars = -1;
  let lastPeds = -1;

  function update(info: UIFrameInfo): void {
    if (photoActive !== host.isPhotoMode()) syncPhoto();
    // Nothing below is visible while the UI is hidden (photo mode), so skip it.
    if (!uiVisible) return;
    const env = info.env;
    const now = typeof performance === 'undefined' ? Date.now() : performance.now();
    if (!dragging && now - lastEdit > SLIDER_HOLD_MS) {
      const live = snapTime(env.timeOfDay);
      if (Math.abs(Number(timeSlider.value) - live) > 0.05) timeSlider.value = String(live);
    }
    clock.textContent = clockLabel(env.timeOfDay);

    const fps = Math.round(info.fps);
    if (fps !== lastFps) {
      lastFps = fps;
      fpsValue.textContent = String(fps);
      fpsValue.classList.toggle('is-low', fps > 0 && fps < 30);
    }
    if (info.cars !== lastCars) {
      lastCars = info.cars;
      carsValue.textContent = String(info.cars);
    }
    if (info.peds !== lastPeds) {
      lastPeds = info.peds;
      pedsValue.textContent = String(info.peds);
    }
  }

  function setVisible(visible: boolean): void {
    uiVisible = visible;
    panel.classList.toggle('is-hidden', !visible);
    toasts.classList.toggle('is-hidden', !visible);
  }

  function dispose(): void {
    unsubscribe();
    root.remove();
    for (const name of THEME_VARS) document.documentElement.style.removeProperty(name);
  }

  return { update, toast, setVisible, dispose };
}
