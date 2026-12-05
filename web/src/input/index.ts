/**
 * Pointer picking for the three click interactions (sign / lamp / water).
 * Owned by the UI agent (T4).
 *
 * A pick only happens on a *click*: pointerdown -> pointerup with less than
 * 6 px of movement and less than 500 ms between them, so dragging the orbit
 * camera never triggers an interaction. Hovering a pickable shows a pointer
 * cursor; the hover raycast is throttled and allocation free.
 */
import { Raycaster, Vector2, type Camera, type Intersection, type Object3D } from 'three';
import type { PickResult, Pickable } from '../contract';

export interface PickerHost {
  canvas: HTMLCanvasElement;
  camera: Camera;
  getPickables(): Pickable[];
  onPick(result: PickResult): void;
}

export interface Picker {
  dispose(): void;
}

/** Movement (px) allowed between press and release for a click. */
const CLICK_SLOP = 6;
/** Maximum press duration (ms) for a click. */
const CLICK_TIME = 500;
/** Minimum gap between two hover raycasts (ms). */
const HOVER_INTERVAL = 90;

export function createPicker(host: PickerHost): Picker {
  const canvas = host.canvas;
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  /** Objects handed to the raycaster; rebuilt lazily, never per move. */
  let objects: Object3D[] = [];
  let objectsStamp = -1;
  /** Maps an intersected object (or its ancestor) back to its pickable. */
  let owners = new Map<Object3D, Pickable>();

  let downX = 0;
  let downY = 0;
  let downTime = 0;
  let downId = -1;
  let pressed = false;
  let lastHover = 0;
  let cursor = '';

  /** Refresh the raycast target list when the scene changed. */
  function syncTargets(): void {
    const pickables = host.getPickables();
    // Cheap-ish change detection: length plus first/last object identity.
    const stamp = pickables.length * 1_000_003 + (pickables.length > 0 ? pickables[0].object.id : 0);
    if (stamp === objectsStamp && objects.length === pickables.length) return;
    objectsStamp = stamp;
    objects = new Array<Object3D>(pickables.length);
    owners = new Map<Object3D, Pickable>();
    for (let i = 0; i < pickables.length; i++) {
      objects[i] = pickables[i].object;
      owners.set(pickables[i].object, pickables[i]);
    }
  }

  /** Convert a CSS pixel position into normalised device coordinates. */
  function toNdc(x: number, y: number): void {
    const rect = canvas.getBoundingClientRect();
    const width = rect.width || canvas.clientWidth || 1;
    const height = rect.height || canvas.clientHeight || 1;
    ndc.set(((x - rect.left) / width) * 2 - 1, -(((y - rect.top) / height) * 2 - 1));
  }

  /** Walk up from an intersected object to the pickable that owns it. */
  function ownerOf(hit: Intersection<Object3D>): Pickable | null {
    let node: Object3D | null = hit.object;
    while (node !== null) {
      const pickable = owners.get(node);
      if (pickable !== undefined) return pickable;
      node = node.parent;
    }
    return null;
  }

  /** Nearest pickable under the given CSS pixel position. */
  function pickAt(x: number, y: number): PickResult | null {
    syncTargets();
    if (objects.length === 0) return null;
    toNdc(x, y);
    raycaster.setFromCamera(ndc, host.camera);
    const hits = raycaster.intersectObjects(objects, true);
    for (const hit of hits) {
      const pickable = ownerOf(hit);
      if (pickable === null) continue;
      return {
        kind: pickable.kind,
        id: pickable.id,
        point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
      };
    }
    return null;
  }

  function setCursor(next: string): void {
    if (next === cursor) return;
    cursor = next;
    canvas.style.cursor = next;
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    pressed = true;
    downX = event.clientX;
    downY = event.clientY;
    downTime = event.timeStamp;
    downId = event.pointerId;
  }

  function onPointerUp(event: PointerEvent): void {
    if (!pressed || event.button !== 0 || event.pointerId !== downId) return;
    pressed = false;
    const dx = event.clientX - downX;
    const dy = event.clientY - downY;
    if (dx * dx + dy * dy > CLICK_SLOP * CLICK_SLOP) return;
    if (event.timeStamp - downTime > CLICK_TIME) return;
    const result = pickAt(event.clientX, event.clientY);
    if (result !== null) host.onPick(result);
  }

  function onPointerCancel(): void {
    pressed = false;
  }

  function onPointerMove(event: PointerEvent): void {
    // Never raycast while orbiting: the camera moves, the cursor does not.
    if (pressed) return;
    const now = event.timeStamp;
    if (now - lastHover < HOVER_INTERVAL) return;
    lastHover = now;
    setCursor(pickAt(event.clientX, event.clientY) === null ? '' : 'pointer');
  }

  function onPointerLeave(): void {
    pressed = false;
    setCursor('');
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerleave', onPointerLeave);

  return {
    dispose(): void {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      if (cursor !== '') canvas.style.cursor = '';
      objects = [];
      owners.clear();
    },
  };
}
