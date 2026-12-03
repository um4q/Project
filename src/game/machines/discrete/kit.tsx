/**
 * Shared 3D kit for the discrete rigs (traffic, three-motor, flow skid):
 * materials and unit geometries created once and reused, a static batcher
 * that bakes non-animated meshes into one mesh per material, instanced lamps
 * (one draw call for all lenses of a rig), pipes and small canvas labels.
 *
 * Animated objects carry userData DYN so the batcher leaves them alone; they
 * update themselves in useFrame from simulation state (no React state per frame).
 */
import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type V3 = [number, number, number];

const std = (color: string, roughness = 0.6, metalness = 0.1, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

/** Shared materials (never mutated). */
export const MAT = {
  steel: std('#c3c9cf', 0.32, 0.65),
  darkSteel: std('#4d555d', 0.5, 0.5),
  frame: std('#2f5d8c', 0.55, 0.25),
  benchTop: std('#7c858d', 0.45, 0.45),
  yellow: std('#f2c200', 0.55, 0.05),
  black: std('#1d1f22', 0.7, 0.1),
  rubber: std('#262626', 0.9, 0),
  motor: std('#3b6e9e', 0.45, 0.3),
  motorGreen: std('#4f7a5a', 0.5, 0.25),
  white: std('#eceeef', 0.5, 0.05),
  grey: std('#9aa0a6', 0.6, 0.2),
  concrete: std('#b9b5ad', 0.9, 0),
  asphalt: std('#3a3d41', 0.95, 0),
  grass: std('#5d8f45', 0.95, 0),
  pavement: std('#c9c6bf', 0.9, 0),
  marking: std('#f4f4f0', 0.7, 0),
  markingYellow: std('#f0c419', 0.7, 0),
  brick: std('#a4553d', 0.85, 0),
  roofDark: std('#4a4f57', 0.8, 0.1),
  roofRed: std('#8c3b2e', 0.8, 0),
  wallCream: std('#e8dfc8', 0.85, 0),
  wallBlue: std('#8fb4cf', 0.7, 0.05),
  glassDark: std('#26323d', 0.15, 0.6),
  leaf: std('#3f7a34', 0.9, 0),
  leafLight: std('#5f9a3c', 0.9, 0),
  trunk: std('#6b4a2e', 0.9, 0),
  stone: std('#8c8a84', 0.9, 0),
  tunnel: std('#0b0c0e', 1, 0),
  copper: std('#b86b3a', 0.35, 0.7),
  red: std('#c8231b', 0.5, 0.05),
  gaugeFace: std('#f4f4f0', 0.5, 0),
  needle: std('#d01818', 0.5, 0),
  pipe: std('#b3bac0', 0.35, 0.6),
  pipeGreen: std('#3f7f5f', 0.5, 0.2),
  valveBody: std('#7f878e', 0.4, 0.55),
  carPaint: std('#ffffff', 0.35, 0.3),
  carGlass: std('#1c2630', 0.15, 0.5),
  signalBody: std('#23272b', 0.6, 0.2),
  acrylic: new THREE.MeshStandardMaterial({
    color: '#d8ecff',
    roughness: 0.08,
    metalness: 0,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
  }),
  water: new THREE.MeshStandardMaterial({ color: '#3f8fd8', roughness: 0.15, metalness: 0, transparent: true, opacity: 0.55, depthWrite: false }),
  bubble: new THREE.MeshStandardMaterial({ color: '#eaf6ff', roughness: 0.1, metalness: 0, emissive: '#9fd0ff', emissiveIntensity: 0.25 }),
};

/** Lamp lenses: unlit so a lit lens reads as glowing; colour per instance. */
export const LAMP_MAT = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });

/** Shared unit geometries (scaled per mesh). Cylinders run along Y. */
export const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 28),
  cylLo: new THREE.CylinderGeometry(1, 1, 1, 12),
  tube: new THREE.CylinderGeometry(1, 1, 1, 24, 1, true),
  sphere: new THREE.SphereGeometry(1, 16, 12),
  hemi: new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2),
  cone: new THREE.ConeGeometry(1, 1, 14),
  plane: new THREE.PlaneGeometry(1, 1),
  torus: new THREE.TorusGeometry(1, 0.06, 8, 40),
};

/** Lit / unlit lens colours. */
export const LENS = {
  red: ['#ff3020', '#3a1210'],
  amber: ['#ffb000', '#3a2a0c'],
  green: ['#30ff60', '#0f3018'],
  white: ['#ffffff', '#3a3c3e'],
  blue: ['#3ca0ff', '#10243a'],
} as const;

/** userData marking an animated subtree: the static batcher skips it. */
export const DYN = { dynamic: true } as const;

// ------------------------------------------------------------------ primitives

interface PartProps {
  p: V3;
  s: V3;
  r?: V3;
  m: THREE.Material;
  shadow?: boolean;
}

/** Box of size s centred at p. */
export function Box({ p, s, r, m, shadow = true }: PartProps) {
  return <mesh geometry={GEO.box} material={m} position={p} scale={s} rotation={r} castShadow={shadow} receiveShadow />;
}

/** Cylinder: radius rad, length len along Y (rotate with r), centred at p. */
export function Cyl({ p, rad, len, r, m, lo = false, shadow = true }: { p: V3; rad: number; len: number; r?: V3; m: THREE.Material; lo?: boolean; shadow?: boolean }) {
  return <mesh geometry={lo ? GEO.cylLo : GEO.cyl} material={m} position={p} scale={[rad, len, rad]} rotation={r} castShadow={shadow} receiveShadow />;
}

const UP = new THREE.Vector3(0, 1, 0);

/** Straight pipe (cylinder) from a to b. */
export function Pipe({ a, b, rad, m = MAT.pipe, lo = false }: { a: V3; b: V3; rad: number; m?: THREE.Material; lo?: boolean }) {
  const key = `${a.join(',')}|${b.join(',')}`;
  const { pos, quat, len } = useMemo(() => {
    const [va, vb] = key.split('|').map((t) => new THREE.Vector3(...(t.split(',').map(Number) as V3)));
    const d = vb.clone().sub(va);
    const len = d.length();
    const quat = new THREE.Quaternion().setFromUnitVectors(UP, d.normalize());
    return { pos: va.add(vb).multiplyScalar(0.5), quat, len };
  }, [key]);
  return <mesh geometry={lo ? GEO.cylLo : GEO.cyl} material={m} position={pos} quaternion={quat} scale={[rad, len, rad]} castShadow receiveShadow />;
}

/** A pipe run through points, with a sphere at every bend and optional flanges at the ends. */
export function PipeRun({ pts, rad, m = MAT.pipe }: { pts: V3[]; rad: number; m?: THREE.Material }) {
  return (
    <>
      {pts.slice(1).map((b, i) => (
        <Pipe key={i} a={pts[i]} b={b} rad={rad} m={m} />
      ))}
      {pts.slice(1, -1).map((p, i) => (
        <mesh key={`e${i}`} geometry={GEO.sphere} material={m} position={p} scale={rad * 1.12} castShadow />
      ))}
    </>
  );
}

// ------------------------------------------------------------------ static batching

/**
 * After mount, bakes every opaque, non-animated mesh below this group into one
 * merged mesh per material (in the group's frame) and hides the originals.
 * Subtrees with userData.dynamic, transparent materials and instanced meshes
 * keep drawing on their own. Do not transform this group after mount.
 */
export function StaticBatch({ children }: { children: ReactNode }) {
  const root = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    const g = root.current;
    if (!g) return;
    g.updateWorldMatrix(true, true);
    const inv = new THREE.Matrix4().copy(g.matrixWorld).invert();
    const rel = new THREE.Matrix4();
    const byMat = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean }>();
    const hidden: THREE.Object3D[] = [];
    const walk = (o: THREE.Object3D) => {
      if (o.userData.dynamic || o.userData.merged || !o.visible) return;
      const m = o as THREE.Mesh;
      if (m.isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && !Array.isArray(m.material) && !m.material.transparent && m.geometry.index) {
        const geo = m.geometry.clone();
        for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
        geo.clearGroups();
        geo.applyMatrix4(rel.multiplyMatrices(inv, m.matrixWorld));
        let e = byMat.get(m.material);
        if (!e) byMat.set(m.material, (e = { geos: [], cast: false }));
        e.geos.push(geo);
        e.cast ||= m.castShadow;
        hidden.push(m);
      }
      for (const c of o.children) walk(c);
    };
    walk(g);
    const added: THREE.Mesh[] = [];
    for (const [mat, e] of byMat) {
      const geo = mergeGeometries(e.geos, false);
      for (const x of e.geos) x.dispose();
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = e.cast;
      mesh.receiveShadow = true;
      mesh.userData.merged = true;
      g.add(mesh);
      added.push(mesh);
    }
    if (added.length) for (const h of hidden) h.visible = false;
    return () => {
      for (const m of added) {
        g.remove(m);
        m.geometry.dispose();
      }
      for (const h of hidden) h.visible = true;
    };
  }, []);
  return <group ref={root}>{children}</group>;
}

// ------------------------------------------------------------------ instanced lamps

export interface LampSpec {
  p: V3;
  /** [lit, unlit] colours */
  c: readonly [string, string];
  /** Uniform scale (sphere radius), default 0.02 */
  r?: number;
  /** Non-uniform scale (overrides r) */
  s?: V3;
}

/**
 * All lamp lenses of a rig in one instanced mesh. `read(i)` is evaluated every
 * frame; instance colours only change when a lamp changes state.
 */
export function Lamps({ items, read, geometry = GEO.sphere }: { items: LampSpec[]; read: (i: number) => boolean; geometry?: THREE.BufferGeometry }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const shown = useMemo(() => new Int8Array(items.length).fill(-1), [items]);
  const colours = useMemo(() => items.map((it) => [new THREE.Color(it.c[0]), new THREE.Color(it.c[1])] as const), [items]);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    items.forEach((it, i) => {
      const r = it.r ?? 0.02;
      const [sx, sy, sz] = it.s ?? [r, r, r];
      mesh.setMatrixAt(i, m.makeScale(sx, sy, sz).setPosition(it.p[0], it.p[1], it.p[2]));
      mesh.setColorAt(i, colours[i][1]);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    shown.fill(-1);
  }, [items, colours, shown]);
  useFrame(() => {
    const mesh = ref.current;
    if (!mesh) return;
    let dirty = false;
    for (let i = 0; i < items.length; i++) {
      const on = read(i) ? 1 : 0;
      if (shown[i] !== on) {
        shown[i] = on;
        mesh.setColorAt(i, colours[i][on ? 0 : 1]);
        dirty = true;
      }
    }
    if (dirty && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[geometry, LAMP_MAT, items.length]} userData={DYN} />;
}

// ------------------------------------------------------------------ labels

const labelCache = new Map<string, THREE.MeshStandardMaterial>();

/** A material showing a short text label (tag plate), cached per text/colours. */
export function labelMaterial(text: string, bg = '#f4f4f0', fg = '#15181b'): THREE.MeshStandardMaterial {
  const key = `${text}|${bg}|${fg}`;
  let m = labelCache.get(key);
  if (m) return m;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = fg;
  g.lineWidth = 6;
  g.strokeRect(5, 5, c.width - 10, c.height - 10);
  g.fillStyle = fg;
  g.font = 'bold 56px system-ui, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height / 2 + 3);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0 });
  labelCache.set(key, m);
  return m;
}

/** Tag plate (0.16 x 0.06 m by default) facing +Z at p (rotate with ry): a white backing plus a printed face (one draw call each, batchable). */
export function Label({ text, p, ry = 0, w = 0.16, bg, fg }: { text: string; p: V3; ry?: number; w?: number; bg?: string; fg?: string }) {
  const mat = useMemo(() => labelMaterial(text, bg, fg), [text, bg, fg]);
  return (
    <group position={p} rotation-y={ry}>
      <mesh geometry={GEO.box} material={MAT.white} scale={[w, w * 0.375, 0.006]} />
      <mesh geometry={GEO.plane} material={mat} position={[0, 0, 0.0032]} scale={[w, w * 0.375, 1]} />
    </group>
  );
}

// ------------------------------------------------------------------ stack light

/** Stack light tower segments bottom to top (use with a Lamps set whose geometry is GEO.cyl). */
export function stackLightLamps(base: V3, colours: (readonly [string, string])[], seg = 0.075, r = 0.045): LampSpec[] {
  return colours.map((c, i) => ({ p: [base[0], base[1] + seg * (i + 0.5), base[2]] as V3, c, s: [r, seg * 0.92, r] as V3 }));
}

/** The static parts of a stack light (pole, base, cap) for a tower with n segments. */
export function StackLightBody({ base, n, seg = 0.075, r = 0.045, pole = 0 }: { base: V3; n: number; seg?: number; r?: number; pole?: number }) {
  const [x, y, z] = base;
  return (
    <>
      {pole > 0 && <Cyl p={[x, y - pole / 2, z]} rad={0.018} len={pole} m={MAT.darkSteel} lo />}
      <Cyl p={[x, y - 0.02, z]} rad={r * 1.05} len={0.04} m={MAT.black} />
      {Array.from({ length: n - 1 }, (_, i) => (
        <Cyl key={i} p={[x, y + seg * (i + 1), z]} rad={r * 1.04} len={0.008} m={MAT.black} lo />
      ))}
      <Cyl p={[x, y + seg * n + 0.012, z]} rad={r * 1.05} len={0.024} m={MAT.black} />
    </>
  );
}
