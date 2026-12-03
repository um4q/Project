/**
 * Shared 3D parts for the process rigs (batch tank, ink run): materials and
 * geometries created once and reused, simple primitives, pipes, actuated
 * valves, sensor LEDs, stack lights, motors and a layered liquid column.
 * Every animated part updates itself in useFrame from a reader callback
 * (no React state per frame). Animated objects carry `userData.dynamic`;
 * <Merged> bakes everything else into one mesh per material to keep draw
 * calls low.
 */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LiquidLayer, RGB } from '../../../sim/machines/process/liquid';
import { mixColor } from '../../../sim/machines/process/liquid';

export type V3 = [number, number, number];

const std = (color: string, roughness = 0.6, metalness = 0.1, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

/** Shared materials (never mutated). */
export const MAT = {
  steel: std('#c4cad0', 0.32, 0.65),
  darkSteel: std('#5b636b', 0.5, 0.5),
  skid: std('#3c4650', 0.75, 0.25),
  frame: std('#2f5d8c', 0.55, 0.2),
  yellow: std('#f2c200', 0.55, 0.05),
  black: std('#1e2023', 0.7, 0.1),
  rubber: std('#2a2a2a', 0.9, 0),
  pipe: std('#aeb6bd', 0.35, 0.6),
  motor: std('#3b6e9e', 0.45, 0.3),
  white: std('#eceeef', 0.5, 0.05),
  grate: std('#33373b', 0.8, 0.4),
  copper: std('#b86b3a', 0.35, 0.7),
  gaugeFace: std('#f4f4f0', 0.5, 0),
  needle: std('#d01818', 0.5, 0),
  valveBody: std('#7f878e', 0.4, 0.55),
  acrylic: new THREE.MeshStandardMaterial({
    color: '#dcefff',
    roughness: 0.08,
    metalness: 0,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide,
  }),
  poly: new THREE.MeshStandardMaterial({
    color: '#f2f0e6',
    roughness: 0.35,
    metalness: 0,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
  }),
  ledOff: std('#2b302c', 0.4, 0.1),
  ledGreen: std('#3cff6a', 0.3, 0, { emissive: '#22ff55', emissiveIntensity: 2.2 }),
  ledAmber: std('#ffb020', 0.3, 0, { emissive: '#ff9900', emissiveIntensity: 2.2 }),
  ledRed: std('#ff3b30', 0.3, 0, { emissive: '#ff2010', emissiveIntensity: 2.2 }),
  lampRedOff: std('#5a1d1a', 0.35, 0, { transparent: true, opacity: 0.9 }),
  lampAmberOff: std('#5e4413', 0.35, 0, { transparent: true, opacity: 0.9 }),
  lampGreenOff: std('#1c4a26', 0.35, 0, { transparent: true, opacity: 0.9 }),
  indicatorRed: std('#d42a20', 0.5, 0),
  indicatorGreen: std('#20a845', 0.5, 0),
};

/** Shared unit geometries (scaled per mesh). */
export const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 28),
  cylLo: new THREE.CylinderGeometry(1, 1, 1, 12),
  /** Open tube (no caps) for tank shells */
  tube: new THREE.CylinderGeometry(1, 1, 1, 36, 1, true),
  sphere: new THREE.SphereGeometry(1, 16, 12),
  disc: new THREE.CircleGeometry(1, 32),
  cone: new THREE.ConeGeometry(1, 1, 16),
};

/** userData marking an object (and its subtree) as animated: <Merged> leaves it alone. */
export const DYN = { dynamic: true } as const;

/**
 * Static batching: after mount, every opaque, non-animated mesh below this
 * group is baked (in the group's frame) into one merged mesh per material and
 * hidden. Animated subtrees (userData.dynamic), transparent materials and
 * meshes with a renderOrder keep drawing on their own. The group itself must
 * not be transformed.
 */
export function Merged({ children }: { children: ReactNode }) {
  const root = useRef<THREE.Group>(null);
  const [parts, setParts] = useState<{ geo: THREE.BufferGeometry; mat: THREE.Material; cast: boolean }[]>([]);
  useLayoutEffect(() => {
    const g = root.current;
    if (!g) return;
    g.updateWorldMatrix(true, true);
    const inv = new THREE.Matrix4().copy(g.matrixWorld).invert();
    const rel = new THREE.Matrix4();
    const byMat = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean }>();
    const hidden: THREE.Mesh[] = [];
    const walk = (o: THREE.Object3D) => {
      if (o.userData.dynamic || o.userData.merged || !o.visible) return;
      const m = o as THREE.Mesh;
      if (m.isMesh && !Array.isArray(m.material) && !m.material.transparent && m.renderOrder === 0 && m.geometry.index) {
        const geo = m.geometry.clone();
        for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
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
    const out: { geo: THREE.BufferGeometry; mat: THREE.Material; cast: boolean }[] = [];
    for (const [mat, e] of byMat) {
      const geo = mergeGeometries(e.geos, false);
      for (const x of e.geos) x.dispose();
      if (geo) out.push({ geo, mat, cast: e.cast });
    }
    for (const m of hidden) m.visible = false;
    setParts(out);
    return () => {
      for (const m of hidden) m.visible = true;
      for (const p of out) p.geo.dispose();
    };
  }, []);
  return (
    <group ref={root}>
      {children}
      {parts.map((p, i) => (
        <mesh key={i} geometry={p.geo} material={p.mat} castShadow={p.cast} receiveShadow userData={{ merged: true }} />
      ))}
    </group>
  );
}

// ------------------------------------------------------------------ primitives

export function Box({ p, s, m, r, cast = false }: { p: V3; s: V3; m: THREE.Material; r?: V3; cast?: boolean }) {
  return <mesh geometry={GEO.box} material={m} position={p} scale={s} rotation={r} castShadow={cast} receiveShadow />;
}

/** Vertical cylinder centred at p (radius r, height h); `axis` lays it along X or Z. */
export function Cyl({
  p,
  r,
  h,
  m,
  axis = 'y',
  lo = false,
  cast = false,
}: {
  p: V3;
  r: number;
  h: number;
  m: THREE.Material;
  axis?: 'x' | 'y' | 'z';
  lo?: boolean;
  cast?: boolean;
}) {
  const rot: V3 = axis === 'x' ? [0, 0, Math.PI / 2] : axis === 'z' ? [Math.PI / 2, 0, 0] : [0, 0, 0];
  return <mesh geometry={lo ? GEO.cylLo : GEO.cyl} material={m} position={p} rotation={rot} scale={[r, h, r]} castShadow={cast} receiveShadow />;
}

const UP = new THREE.Vector3(0, 1, 0);

/** Straight pipe between two points. */
export function Pipe({ a, b, r = 0.03, m = MAT.pipe }: { a: V3; b: V3; r?: number; m?: THREE.Material }) {
  const { pos, quat, len } = useMemo(() => {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const dir = vb.clone().sub(va);
    const len = dir.length();
    const quat = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());
    return { pos: va.add(vb).multiplyScalar(0.5), quat, len };
  }, [a[0], a[1], a[2], b[0], b[1], b[2]]);
  return <mesh geometry={GEO.cylLo} material={m} position={pos} quaternion={quat} scale={[r, len, r]} castShadow />;
}

/** Pipe through a list of points with elbow balls at the joints. */
export function PipeRun({ pts, r = 0.03, m = MAT.pipe, flanges = false }: { pts: V3[]; r?: number; m?: THREE.Material; flanges?: boolean }) {
  return (
    <group>
      {pts.slice(1).map((b, i) => (
        <Pipe key={`s${i}`} a={pts[i]} b={b} r={r} m={m} />
      ))}
      {pts.slice(1, -1).map((p, i) => (
        <mesh key={`e${i}`} geometry={GEO.sphere} material={m} position={p} scale={r * (flanges ? 1.6 : 1.15)} />
      ))}
    </group>
  );
}

// ------------------------------------------------------------------ animated parts

/** Status LED on a sensor body. */
export function Led({ p, read, on = MAT.ledGreen, size = 0.018 }: { p: V3; read: () => boolean; on?: THREE.Material; size?: number }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    if (ref.current) ref.current.material = read() ? on : MAT.ledOff;
  });
  return <mesh ref={ref} geometry={GEO.sphere} material={MAT.ledOff} position={p} scale={size} userData={DYN} />;
}

/**
 * Three-tier stack light on a pole. `read` returns a bit mask:
 * 1 = red, 2 = amber, 4 = green.
 */
export function StackLight({ p, read, pole = 1.2 }: { p: V3; read: () => number; pole?: number }) {
  const r = useRef<THREE.Mesh>(null);
  const a = useRef<THREE.Mesh>(null);
  const g = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const v = read();
    if (r.current) r.current.material = v & 1 ? MAT.ledRed : MAT.lampRedOff;
    if (a.current) a.current.material = v & 2 ? MAT.ledAmber : MAT.lampAmberOff;
    if (g.current) g.current.material = v & 4 ? MAT.ledGreen : MAT.lampGreenOff;
  });
  const top = pole;
  return (
    <group position={p}>
      <Cyl p={[0, 0.02, 0]} r={0.09} h={0.04} m={MAT.black} />
      <Cyl p={[0, pole / 2, 0]} r={0.022} h={pole} m={MAT.steel} lo />
      <Cyl p={[0, top + 0.03, 0]} r={0.055} h={0.06} m={MAT.black} />
      <mesh ref={g} geometry={GEO.cyl} material={MAT.lampGreenOff} position={[0, top + 0.12, 0]} scale={[0.05, 0.11, 0.05]} userData={DYN} />
      <mesh ref={a} geometry={GEO.cyl} material={MAT.lampAmberOff} position={[0, top + 0.235, 0]} scale={[0.05, 0.11, 0.05]} userData={DYN} />
      <mesh ref={r} geometry={GEO.cyl} material={MAT.lampRedOff} position={[0, top + 0.35, 0]} scale={[0.05, 0.11, 0.05]} userData={DYN} />
      <Cyl p={[0, top + 0.42, 0]} r={0.052} h={0.03} m={MAT.black} />
    </group>
  );
}

/**
 * Actuated quarter-turn valve in a pipe running along `axis` (body at the
 * origin of the group). The actuator sits on +Y of the body; its position
 * indicator turns 90 degrees as the valve opens and the solenoid LED lights
 * while the output is on.
 */
export function Valve({
  p,
  axis = 'x',
  r = 0.035,
  read,
  rotY = 0,
}: {
  p: V3;
  axis?: 'x' | 'y' | 'z';
  r?: number;
  /** [opening 0..1, coil energised] */
  read: () => [number, boolean] | readonly [number, boolean];
  rotY?: number;
}) {
  const ind = useRef<THREE.Group>(null);
  const led = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const [open, coil] = read();
    if (ind.current) ind.current.rotation.y = open * (Math.PI / 2);
    if (led.current) led.current.material = coil ? MAT.ledAmber : MAT.ledOff;
  });
  // the body is a ball-valve block; the actuator always points up (+Y) unless the pipe is vertical, then +Z
  const actRot: V3 = axis === 'y' ? [Math.PI / 2, 0, 0] : [0, 0, 0];
  return (
    <group position={p} rotation={[0, rotY, 0]}>
      <Cyl p={[0, 0, 0]} r={r * 1.9} h={r * 3.2} m={MAT.valveBody} axis={axis} />
      <Cyl p={axis === 'x' ? [-r * 1.75, 0, 0] : axis === 'z' ? [0, 0, -r * 1.75] : [0, -r * 1.75, 0]} r={r * 2.4} h={r * 0.5} m={MAT.valveBody} axis={axis} />
      <Cyl p={axis === 'x' ? [r * 1.75, 0, 0] : axis === 'z' ? [0, 0, r * 1.75] : [0, r * 1.75, 0]} r={r * 2.4} h={r * 0.5} m={MAT.valveBody} axis={axis} />
      <group rotation={actRot}>
        <Cyl p={[0, r * 2.2, 0]} r={r * 0.6} h={r * 1.4} m={MAT.steel} />
        <Box p={[0, r * 3.6, 0]} s={[r * 5.2, r * 2.2, r * 2.6]} m={MAT.yellow} cast />
        <Box p={[r * 3.4, r * 3.6, 0]} s={[r * 1.6, r * 1.8, r * 1.8]} m={MAT.black} />
        <mesh ref={led} geometry={GEO.sphere} material={MAT.ledOff} position={[r * 4.25, r * 3.6, 0]} scale={r * 0.35} userData={DYN} />
        <group ref={ind} position={[0, r * 4.8, 0]} userData={DYN}>
          <Cyl p={[0, 0, 0]} r={r * 0.9} h={r * 0.4} m={MAT.black} />
          <Box p={[0, r * 0.35, 0]} s={[r * 2.2, r * 0.4, r * 0.6]} m={MAT.indicatorGreen} />
        </group>
      </group>
    </group>
  );
}

/** Small electric motor (axis along X) with fan cover, feet and terminal box; the coupling spins. */
export function Motor({ p, len = 0.32, rad = 0.1, rotY = 0, read }: { p: V3; len?: number; rad?: number; rotY?: number; read: () => number }) {
  const shaft = useRef<THREE.Group>(null);
  useFrame(() => {
    if (shaft.current) shaft.current.rotation.x = read();
  });
  return (
    <group position={p} rotation={[0, rotY, 0]}>
      <Cyl p={[0, 0, 0]} r={rad} h={len} m={MAT.motor} axis="x" cast />
      <Cyl p={[-len / 2 - 0.03, 0, 0]} r={rad * 0.92} h={0.06} m={MAT.darkSteel} axis="x" />
      <Box p={[0, rad + 0.03, 0]} s={[0.1, 0.06, 0.09]} m={MAT.motor} />
      <Box p={[0, -rad + 0.01, 0]} s={[len * 0.8, 0.03, rad * 2.2]} m={MAT.darkSteel} />
      <group ref={shaft} position={[len / 2 + 0.03, 0, 0]} userData={DYN}>
        <Cyl p={[0, 0, 0]} r={rad * 0.5} h={0.06} m={MAT.steel} axis="x" />
        <Box p={[0, rad * 0.35, 0]} s={[0.065, rad * 0.25, rad * 0.25]} m={MAT.yellow} />
      </group>
    </group>
  );
}

/** Round dial gauge facing +Z; the needle sweeps 270 degrees for read() 0..1. */
export function Gauge({ p, read, size = 0.08 }: { p: V3; read: () => number; size?: number }) {
  const needle = useRef<THREE.Group>(null);
  useFrame(() => {
    const v = Math.min(1, Math.max(0, read()));
    if (needle.current) needle.current.rotation.z = Math.PI * 0.75 - v * Math.PI * 1.5;
  });
  return (
    <group position={p}>
      <Cyl p={[0, 0, 0]} r={size} h={0.03} m={MAT.steel} axis="z" />
      <mesh geometry={GEO.disc} material={MAT.gaugeFace} position={[0, 0, 0.016]} scale={size * 0.86} />
      <group ref={needle} position={[0, 0, 0.02]} userData={DYN}>
        <Box p={[0, size * 0.35, 0]} s={[size * 0.06, size * 0.7, 0.004]} m={MAT.needle} />
      </group>
      <mesh geometry={GEO.sphere} material={MAT.black} position={[0, 0, 0.022]} scale={size * 0.1} />
    </group>
  );
}

// ------------------------------------------------------------------ liquid

const _rgb: RGB = [0, 0, 0];

/**
 * A layered liquid column inside a vertical tank: one cylinder per layer
 * (bottom first), coloured by its composition with `palette`, plus a
 * sloshing surface disc. Heights are converted with `scale` (layer units ->
 * metres).
 */
export function LiquidColumn({
  p,
  radius,
  maxLayers,
  palette,
  read,
  scale,
}: {
  /** Bottom centre of the liquid */
  p: V3;
  radius: number;
  maxLayers: number;
  palette: RGB[];
  /** Layers bottom..top, surface agitation 0..1 and phase */
  read: () => { layers: readonly LiquidLayer[]; wave: number; phase: number };
  /** Metres per layer unit */
  scale: number;
}) {
  const mats = useMemo(
    () =>
      Array.from(
        { length: maxLayers },
        () => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.22, metalness: 0.05, transparent: true, opacity: 0.88, depthWrite: true }),
      ),
    [maxLayers],
  );
  const surfMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.92 }), []);
  const meshes = useRef<(THREE.Mesh | null)[]>([]);
  const surf = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const { layers, wave, phase } = read();
    let y = 0;
    const n = Math.min(layers.length, maxLayers);
    for (let i = 0; i < maxLayers; i++) {
      const m = meshes.current[i];
      if (!m) continue;
      // when there are more layers than meshes, the last mesh shows the rest
      const last = i === n - 1;
      let h = 0;
      if (i < n) {
        h = layers[i].h;
        if (last) for (let k = n; k < layers.length; k++) h += layers[k].h;
      }
      const hm = h * scale;
      m.visible = hm > 0.0005;
      if (m.visible) {
        m.position.y = y + hm / 2;
        m.scale.set(radius, hm, radius);
        mixColor(layers[i].c, palette, _rgb);
        mats[i].color.setRGB(_rgb[0], _rgb[1], _rgb[2], THREE.SRGBColorSpace);
      }
      y += hm;
    }
    const s = surf.current;
    if (s) {
      s.visible = y > 0.002;
      if (s.visible) {
        const top = layers[n - 1];
        mixColor(top.c, palette, _rgb);
        surfMat.color.setRGB(Math.min(1, _rgb[0] * 1.15 + 0.03), Math.min(1, _rgb[1] * 1.15 + 0.03), Math.min(1, _rgb[2] * 1.15 + 0.03), THREE.SRGBColorSpace);
        const tilt = 0.06 * wave;
        s.position.y = y + 0.002;
        s.rotation.set(-Math.PI / 2 + Math.sin(phase) * tilt, Math.cos(phase * 0.9) * tilt, 0);
        const sc = radius * (1 - 0.02 * wave);
        s.scale.set(sc, sc, 1);
      }
    }
  });
  return (
    <group position={p} userData={DYN}>
      {mats.map((m, i) => (
        <mesh
          key={i}
          ref={(el) => {
            meshes.current[i] = el;
          }}
          geometry={GEO.cyl}
          material={m}
          visible={false}
          renderOrder={1}
        />
      ))}
      <mesh ref={surf} geometry={GEO.disc} material={surfMat} visible={false} renderOrder={1} />
    </group>
  );
}

/**
 * Liquid spilling over a tank brim: a thin sheet running down the outside of
 * the shell at one spot (angle 0 = +Z), a stream falling from the bottom of the
 * shell to the deck and a puddle on the deck that grows with the spilled
 * amount and stays until the machine is reset.
 */
export function Overflow({
  x,
  z,
  radius,
  angle,
  brimY,
  shellBottomY,
  deckY,
  palette,
  maxPuddle = 1.1,
  read,
}: {
  /** Tank centre (group frame) */
  x: number;
  z: number;
  /** Outer radius of the shell the sheet runs down */
  radius: number;
  angle: number;
  brimY: number;
  /** Where the sheet leaves the shell and falls freely */
  shellBottomY: number;
  deckY: number;
  palette: RGB[];
  /** Largest puddle radius (m) */
  maxPuddle?: number;
  /** spilling now; puddle 0..1 (fraction of the largest puddle area); composition of the spilled liquid (null = keep the last colour) */
  read: () => { spilling: boolean; puddle: number; comp: ArrayLike<number> | null };
}) {
  const arc = 0.32;
  const sheetGeo = useMemo(() => new THREE.CylinderGeometry(1, 1, 1, 6, 1, true, angle - arc / 2, arc), [angle]);
  const sheetMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.15, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }), []);
  const puddleMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.1, metalness: 0.05, transparent: true, opacity: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    [],
  );
  useLayoutEffect(
    () => () => {
      sheetGeo.dispose();
      sheetMat.dispose();
      puddleMat.dispose();
    },
    [sheetGeo, sheetMat, puddleMat],
  );
  const sheet = useRef<THREE.Mesh>(null);
  const fall = useRef<THREE.Mesh>(null);
  const puddle = useRef<THREE.Mesh>(null);
  const rgb = useMemo<RGB>(() => [0, 0, 0], []);
  const sx = Math.sin(angle);
  const cz = Math.cos(angle);
  // the stream leaves the shell clear of the bottom flange
  const fallR = radius + 0.07;
  const puddleR = radius + 0.2;
  useFrame(() => {
    const { spilling, puddle: p, comp } = read();
    if (comp) {
      mixColor(comp, palette, rgb);
      sheetMat.color.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
      puddleMat.color.setRGB(rgb[0] * 0.85, rgb[1] * 0.85, rgb[2] * 0.85, THREE.SRGBColorSpace);
    }
    if (sheet.current) sheet.current.visible = spilling;
    if (fall.current) fall.current.visible = spilling;
    const m = puddle.current;
    if (m) {
      const r = maxPuddle * Math.sqrt(Math.min(1, Math.max(0, p)));
      m.visible = r > 0.02;
      if (m.visible) m.scale.set(r, r, 1);
    }
  });
  const h = brimY - shellBottomY;
  const fh = shellBottomY - deckY;
  return (
    <group userData={DYN}>
      <mesh ref={sheet} geometry={sheetGeo} material={sheetMat} position={[x, shellBottomY + h / 2, z]} scale={[radius + 0.004, h, radius + 0.004]} visible={false} renderOrder={3} />
      <mesh ref={fall} geometry={GEO.cylLo} material={sheetMat} position={[x + sx * fallR, deckY + fh / 2, z + cz * fallR]} scale={[0.018, fh, 0.018]} visible={false} renderOrder={3} />
      <mesh ref={puddle} geometry={GEO.disc} material={puddleMat} position={[x + sx * puddleR, deckY + 0.003, z + cz * puddleR]} rotation={[-Math.PI / 2, 0, 0]} visible={false} renderOrder={1} />
    </group>
  );
}

/**
 * A falling liquid stream from `top` down to a height read each frame;
 * thickness follows the flow (0..1), colour from `color`.
 */
export function Stream({
  top,
  radius = 0.025,
  read,
}: {
  top: V3;
  radius?: number;
  /** [flow 0..1, bottom y (local), r, g, b (sRGB 0..1)] */
  read: () => readonly [number, number, number, number, number];
}) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.2, transparent: true, opacity: 0.85 }), []);
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const [flow, bottom, r, g, b] = read();
    const len = top[1] - bottom;
    m.visible = flow > 0.02 && len > 0.01;
    if (!m.visible) return;
    const rr = radius * Math.sqrt(Math.min(1, flow));
    m.scale.set(rr, len, rr);
    m.position.set(top[0], bottom + len / 2, top[2]);
    mat.color.setRGB(r, g, b, THREE.SRGBColorSpace);
  });
  return <mesh ref={ref} geometry={GEO.cylLo} material={mat} visible={false} userData={DYN} />;
}
