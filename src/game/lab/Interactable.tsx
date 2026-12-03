/**
 * <Interactable target={...}>: marks its children as something the player can
 * use. The InteractTarget is stored in the group's userData[INTERACT_KEY] and
 * the group is registered so the player only raycasts against interactables.
 */
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import * as THREE from 'three';
import type { ThreeElements } from '@react-three/fiber';
import { INTERACT_KEY, REACH, type InteractTarget } from '../interaction';

/** Every mounted interactable root (raycast candidates). */
export const interactables = new Set<THREE.Object3D>();
/**
 * Solid props that hide the interactables behind them from the crosshair (panel
 * enclosures, desks, cabinets): you cannot press a button through the back of a panel.
 */
export const occluders = new Set<THREE.Object3D>();

/** Register the object behind `ref` as an occluder while it is mounted. */
export function useOccluder(ref: RefObject<THREE.Object3D | null>): void {
  useLayoutEffect(() => {
    const o = ref.current;
    if (!o) return;
    occluders.add(o);
    return () => {
      occluders.delete(o);
    };
  }, [ref]);
}

type GroupProps = Omit<ThreeElements['group'], 'ref' | 'children'>;

export function Interactable({ target, children, ...props }: { target: InteractTarget; children?: ReactNode } & GroupProps) {
  const ref = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    const g = ref.current;
    if (!g) return;
    g.userData[INTERACT_KEY] = target;
    interactables.add(g);
    return () => {
      interactables.delete(g);
      if (g.userData[INTERACT_KEY] === target) delete g.userData[INTERACT_KEY];
    };
  }, [target]);
  return (
    <group ref={ref} {...props}>
      {children}
    </group>
  );
}

/** The InteractTarget of `obj` or its nearest ancestor that has one. */
export function targetOf(obj: THREE.Object3D | null): InteractTarget | null {
  for (let o = obj; o; o = o.parent) {
    const t = o.userData?.[INTERACT_KEY] as InteractTarget | undefined;
    if (t) return t;
  }
  return null;
}

const hits: THREE.Intersection[] = [];
const roots: THREE.Object3D[] = [];

/**
 * Nearest interactable hit by `raycaster` within `reach`. Objects that are
 * hidden (or under a hidden parent) are skipped unless they are explicit hit
 * boxes (userData.hitBox). An occluder hit first blocks the pick.
 */
export function pickTarget(
  raycaster: THREE.Raycaster,
  candidates: Iterable<THREE.Object3D> = interactables,
  reach = REACH,
  blockers: Iterable<THREE.Object3D> = occluders,
): { target: InteractTarget; object: THREE.Object3D; distance: number } | null {
  roots.length = 0;
  for (const o of candidates) if (visibleChain(o)) roots.push(o);
  if (!roots.length) return null;
  for (const o of blockers) if (visibleChain(o)) roots.push(o);
  hits.length = 0;
  const far = raycaster.far;
  raycaster.far = reach;
  raycaster.intersectObjects(roots, true, hits);
  raycaster.far = far;
  for (const h of hits) {
    if (h.distance > reach) break;
    if (!h.object.visible && !h.object.userData.hitBox) continue;
    const t = targetOf(h.object);
    if (t) return { target: t, object: h.object, distance: h.distance };
    // not part of an interactable: a solid occluder in front of everything else
    return null;
  }
  return null;
}

function visibleChain(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}
