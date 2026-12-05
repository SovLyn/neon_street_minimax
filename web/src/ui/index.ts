/**
 * UI panel (time slider, weather, themes, presets, quality toggles, custom
 * sign text, photo mode button, easter-egg toasts). Owned by the UI agent.
 *
 * This file is a stub: no DOM is created, the contract methods are no-ops.
 */
import type { EnvState } from '../contract';
import type { StateStore } from '../state';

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

export function createUI(_host: UIHost): UI {
  return {
    update(_info: UIFrameInfo): void {
      /* stub */
    },
    toast(_message: string, _eggKind?: number): void {
      /* stub */
    },
    setVisible(_visible: boolean): void {
      /* stub */
    },
    dispose(): void {
      /* stub */
    },
  };
}
