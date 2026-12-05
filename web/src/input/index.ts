/**
 * Pointer picking for the three click interactions (sign / lamp / water).
 * Owned by the UI agent.
 *
 * This file is a stub: it registers nothing, so nothing is pickable.
 */
import type * as THREE from 'three';
import type { PickResult, Pickable } from '../contract';

export interface PickerHost {
  canvas: HTMLCanvasElement;
  camera: THREE.Camera;
  getPickables(): Pickable[];
  onPick(result: PickResult): void;
}

export interface Picker {
  dispose(): void;
}

export function createPicker(_host: PickerHost): Picker {
  return {
    dispose(): void {
      /* stub */
    },
  };
}
