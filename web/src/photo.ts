/**
 * Photo mode: hide the UI, pause the simulation, export a PNG.
 * Owned by the UI agent.
 *
 * This file is a stub implementing the contract without DOM side effects
 * beyond pausing.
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

export function createPhotoMode(host: PhotoHost): PhotoMode {
  let active = false;
  const set = (next: boolean): void => {
    active = next;
    host.setPaused(next);
    host.setUiVisible(!next);
    host.onChange?.(next);
  };
  return {
    enter: () => set(true),
    exit: () => set(false),
    toggle: () => set(!active),
    isActive: () => active,
    exportPng(): void {
      host.renderOnce();
      host.canvas.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'neon-street.png';
        a.click();
        URL.revokeObjectURL(a.href);
      }, 'image/png');
    },
    dispose(): void {
      set(false);
    },
  };
}
