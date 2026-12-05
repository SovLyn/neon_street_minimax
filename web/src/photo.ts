/**
 * Photo mode: hide the UI, pause the simulation and export a PNG.
 * Owned by the UI agent (T4).
 *
 * The exported file is named `neon-street-<seed>-<HHMM>.png`. Seed and time are
 * read from the address bar (the state store keeps it in sync), with a safe
 * fallback when no URL is available.
 */
export interface PhotoHost {
  canvas: HTMLCanvasElement;
  setPaused(paused: boolean): void;
  isPaused(): boolean;
  /** Render one fresh frame synchronously (needed before `toBlob`). */
  renderOnce(): void;
  setUiVisible(visible: boolean): void;
  /** Called whenever photo mode is entered or left. */
  onChange?(active: boolean): void;
}

export interface PhotoMode {
  enter(): void;
  exit(): void;
  toggle(): void;
  isActive(): boolean;
  /** Render + download `neon-street-<seed>-<time>.png`. */
  exportPng(): void;
  dispose(): void;
}

/** Read a query parameter without throwing outside the browser. */
function urlParam(name: string): string | null {
  try {
    if (typeof location === 'undefined') return null;
    return new URLSearchParams(location.search).get(name);
  } catch {
    return null;
  }
}

/** `1234567` -> `1234567`, falling back to `0`. */
function seedTag(): string {
  const raw = urlParam('seed');
  if (raw !== null && /^\d{1,10}$/.test(raw.trim())) return raw.trim();
  return '0';
}

/** Hours (0..24) -> `HHMM`; falls back to the wall clock. */
function timeTag(): string {
  const hours = Number(urlParam('t'));
  let value = Number.isFinite(hours) ? Math.min(23.999, Math.max(0, hours)) : Number.NaN;
  if (!Number.isFinite(value)) {
    const now = new Date();
    value = now.getHours() + now.getMinutes() / 60;
  }
  const hh = Math.floor(value);
  const mm = Math.floor((value - hh) * 60);
  return `${String(hh).padStart(2, '0')}${String(mm).padStart(2, '0')}`;
}

export function createPhotoMode(host: PhotoHost): PhotoMode {
  let active = false;

  function apply(next: boolean): void {
    if (next === active) return;
    active = next;
    host.setPaused(next);
    host.setUiVisible(!next);
    host.onChange?.(next);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      apply(false);
    }
  }

  if (typeof window !== 'undefined') window.addEventListener('keydown', onKeyDown);

  return {
    enter(): void {
      apply(true);
    },
    exit(): void {
      apply(false);
    },
    toggle(): void {
      apply(!active);
    },
    isActive: (): boolean => active,
    exportPng(): void {
      host.renderOnce();
      const name = `neon-street-${seedTag()}-${timeTag()}.png`;
      host.canvas.toBlob((blob) => {
        if (blob === null) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.rel = 'noopener';
        link.style.display = 'none';
        document.body.append(link);
        link.click();
        link.remove();
        // Give the browser a moment to start the download before revoking.
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      }, 'image/png');
    },
    dispose(): void {
      if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeyDown);
      apply(false);
    },
  };
}
