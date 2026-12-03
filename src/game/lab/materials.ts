/** Shared lab materials (created once on first use, reused by every bay). */
import * as THREE from 'three';
import { concreteTexture, glyphTexture, hatchTexture, laptopScreenTexture, meshTexture, wallTexture } from './textures';

const once = <T>(make: () => T): (() => T) => {
  let v: T | undefined;
  return () => (v ??= make());
};

export const LAB_MAT = {
  /** Vertex-coloured painted / plastic surfaces (merged static props) */
  painted: once(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.08 })),
  /** Vertex-coloured steel (structure, trays, rails) */
  steel: once(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 })),
  /** Vertex-coloured light sources (fixture diffusers, windows, exit signs) - unlit and bright */
  glow: once(() => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide })),
  /** Instanced indicator lamps and LEDs (per-instance colour) */
  led: once(() => new THREE.MeshBasicMaterial({ toneMapped: false })),
  concrete: once(() => {
    const t = concreteTexture();
    t.repeat.set(42 / 4, 28 / 4);
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.82, metalness: 0.0 });
  }),
  aislePaint: once(() => {
    // epoxy-coated walkway: the concrete speckle shows through a blue-grey tint
    const t = concreteTexture().clone();
    t.repeat.set(35 / 4, 7 / 4);
    t.offset.set(0.37, 0.21);
    return new THREE.MeshStandardMaterial({ map: t, color: '#b9c6d1', roughness: 0.45, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  }),
  // smooth epoxy floor in the classroom (a little sheen, no aggregate)
  classroomFloor: once(() => new THREE.MeshStandardMaterial({ color: '#8f9ca5', roughness: 0.36, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })),
  wall: once(() => new THREE.MeshStandardMaterial({ map: wallTexture(), roughness: 0.75, metalness: 0.05 })),
  roof: once(() => new THREE.MeshStandardMaterial({ color: '#b9c0c6', emissive: '#30363c', roughness: 0.9, metalness: 0.05, side: THREE.DoubleSide })),
  lines: once(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })),
  hatch: once(
    () =>
      new THREE.MeshStandardMaterial({
        map: hatchTexture(),
        transparent: true,
        depthWrite: false,
        roughness: 0.6,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
  ),
  fenceMesh: once(() => new THREE.MeshStandardMaterial({ map: meshTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.4 })),
  glass: once(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#bcd6e6',
        transparent: true,
        opacity: 0.16,
        roughness: 0.08,
        metalness: 0.1,
        depthWrite: false,
      }),
  ),
  laptopScreen: once(() => new THREE.MeshBasicMaterial({ map: laptopScreenTexture(), toneMapped: false })),
  keyMinus: once(() => new THREE.MeshStandardMaterial({ map: glyphTexture('-'), roughness: 0.5 })),
  keyPlus: once(() => new THREE.MeshStandardMaterial({ map: glyphTexture('+'), roughness: 0.5 })),
  knob: once(() => new THREE.MeshStandardMaterial({ color: '#1c1e21', roughness: 0.45, metalness: 0.1 })),
  knobMark: once(() => new THREE.MeshStandardMaterial({ color: '#f2f2f2', roughness: 0.5 })),
};

/** Button cap material per colour (shared). */
const capCache = new Map<string, THREE.MeshStandardMaterial>();
export function capMaterial(color: string): THREE.MeshStandardMaterial {
  let m = capCache.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.05 });
    capCache.set(color, m);
  }
  return m;
}
