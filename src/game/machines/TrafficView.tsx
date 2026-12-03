/**
 * 3D view of the traffic light intersection (bay frame, metres, +Z toward the
 * aisle): a tabletop model town on a steel training table, four corner poles
 * with eight signal heads, a street-corner controller cabinet with detector
 * LEDs, tunnels at the road ends and instanced model cars driven by the
 * simulation. Everything static is baked into a few merged meshes.
 */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bay } from '../../sim/bay';
import { LANES, SIGNAL_HEADS, TRAFFIC, type TrafficState } from '../../sim/machines/traffic';
import { Box, Cyl, DYN, GEO, LAMP_MAT, LENS, Lamps, MAT, StaticBatch, type LampSpec, type V3 } from './discrete/kit';

const T = TRAFFIC;
const Y = T.tableY;
const RY = T.roadY;
const CX = T.cx;
const CZ = T.cz;
const RH = T.roadHalf;

// ------------------------------------------------------------------ signal heads

const HEAD = { y: RY + 0.43, off: 0.085, w: 0.085, h: 0.25, d: 0.07, lens: 0.026, pitch: 0.075 };
const POLE_H = 0.56;

function headYaw(fx: number, fz: number) {
  return Math.atan2(fx, fz);
}

/** Lens positions: 3 per head (red, amber, green from the top), then the cabinet LEDs. */
const CABINET: V3 = [CX + 0.98, RY, CZ + 0.8];
const LAMP_ITEMS: LampSpec[] = (() => {
  const items: LampSpec[] = [];
  for (const h of SIGNAL_HEADS) {
    const cx = h.x + h.fx * HEAD.off;
    const cz = h.z + h.fz * HEAD.off;
    const front = HEAD.d / 2 + 0.004;
    const cols = [LENS.red, LENS.amber, LENS.green];
    for (let k = 0; k < 3; k++)
      items.push({ p: [cx + h.fx * front, HEAD.y + HEAD.pitch * (1 - k), cz + h.fz * front], c: cols[k], r: HEAD.lens });
  }
  // controller cabinet LEDs: NS detector, EW detector, run
  const [x, , z] = CABINET;
  items.push({ p: [x - 0.04, RY + 0.2, z + 0.05], c: LENS.amber, r: 0.009 });
  items.push({ p: [x, RY + 0.2, z + 0.05], c: LENS.amber, r: 0.009 });
  items.push({ p: [x + 0.04, RY + 0.2, z + 0.05], c: LENS.green, r: 0.009 });
  return items;
})();

function SignalPoles() {
  const poles = useMemo(() => {
    const seen = new Map<string, { x: number; z: number }>();
    for (const h of SIGNAL_HEADS) seen.set(`${h.x},${h.z}`, { x: h.x, z: h.z });
    return [...seen.values()];
  }, []);
  return (
    <>
      {poles.map((p, i) => (
        <group key={i}>
          <Cyl p={[p.x, RY + 0.025, p.z]} rad={0.032} len={0.03} m={MAT.darkSteel} />
          <Cyl p={[p.x, RY + POLE_H / 2, p.z]} rad={0.014} len={POLE_H} m={MAT.darkSteel} lo />
          <Cyl p={[p.x, RY + POLE_H + 0.006, p.z]} rad={0.018} len={0.012} m={MAT.darkSteel} lo />
        </group>
      ))}
      {SIGNAL_HEADS.map((h, i) => {
        const yaw = headYaw(h.fx, h.fz);
        const cx = h.x + h.fx * HEAD.off;
        const cz = h.z + h.fz * HEAD.off;
        return (
          <group key={i} position={[cx, HEAD.y, cz]} rotation-y={yaw}>
            {/* bracket to the pole */}
            <Box p={[0, 0.06, -HEAD.off / 2 - 0.01]} s={[0.016, 0.016, HEAD.off]} m={MAT.darkSteel} />
            <Box p={[0, -0.06, -HEAD.off / 2 - 0.01]} s={[0.016, 0.016, HEAD.off]} m={MAT.darkSteel} />
            {/* housing, black backboard with a yellow retro-reflective border, lens hoods */}
            <Box p={[0, HEAD.pitch * 0, 0]} s={[HEAD.w, HEAD.h, HEAD.d]} m={MAT.signalBody} />
            <Box p={[0, 0, -HEAD.d / 2 - 0.004]} s={[0.15, 0.31, 0.006]} m={MAT.black} />
            <Box p={[0, 0, -HEAD.d / 2 - 0.008]} s={[0.166, 0.326, 0.004]} m={MAT.yellow} />
            {[0, 1, 2].map((k) => (
              <Box key={k} p={[0, HEAD.pitch * (1 - k) + 0.03, HEAD.d / 2 + 0.022]} s={[0.064, 0.005, 0.045]} m={MAT.signalBody} />
            ))}
          </group>
        );
      })}
      {/* street-corner controller cabinet */}
      <Box p={[CABINET[0], RY + 0.13, CABINET[2]]} s={[0.16, 0.24, 0.09]} m={MAT.grey} />
      <Box p={[CABINET[0], RY + 0.255, CABINET[2]]} s={[0.17, 0.012, 0.1]} m={MAT.darkSteel} />
      <Box p={[CABINET[0], RY + 0.2, CABINET[2] + 0.046]} s={[0.13, 0.04, 0.004]} m={MAT.black} />
    </>
  );
}

// ------------------------------------------------------------------ table, roads, town

function Table() {
  const x0 = T.minX - 0.1;
  const x1 = T.maxX + 0.1;
  const z0 = T.minZ - 0.1;
  const z1 = T.maxZ + 0.1;
  const w = x1 - x0;
  const d = z1 - z0;
  const zc = (z0 + z1) / 2;
  const legs: V3[] = [];
  for (const x of [x0 + 0.08, 0, x1 - 0.08]) for (const z of [z0 + 0.08, z1 - 0.08]) legs.push([x, (Y - 0.05) / 2, z]);
  return (
    <>
      <Box p={[0, Y - 0.025, zc]} s={[w, 0.05, d]} m={MAT.white} />
      {/* aprons */}
      <Box p={[0, Y - 0.11, z1 - 0.03]} s={[w - 0.04, 0.12, 0.05]} m={MAT.frame} />
      <Box p={[0, Y - 0.11, z0 + 0.03]} s={[w - 0.04, 0.12, 0.05]} m={MAT.frame} />
      <Box p={[x0 + 0.03, Y - 0.11, zc]} s={[0.05, 0.12, d - 0.04]} m={MAT.frame} />
      <Box p={[x1 - 0.03, Y - 0.11, zc]} s={[0.05, 0.12, d - 0.04]} m={MAT.frame} />
      {legs.map((p, i) => (
        <group key={i}>
          <Box p={p} s={[0.08, Y - 0.05, 0.08]} m={MAT.frame} />
          <Cyl p={[p[0], 0.015, p[2]]} rad={0.045} len={0.03} m={MAT.rubber} lo />
        </group>
      ))}
      {/* lower shelf and its rails */}
      <Box p={[0, 0.2, zc]} s={[w - 0.2, 0.03, d - 0.2]} m={MAT.benchTop} />
      {/* safety-yellow edge trim */}
      <Box p={[0, Y + 0.012, z1 - 0.02]} s={[w, 0.024, 0.04]} m={MAT.yellow} />
      <Box p={[0, Y + 0.012, z0 + 0.02]} s={[w, 0.024, 0.04]} m={MAT.yellow} />
      <Box p={[x0 + 0.02, Y + 0.012, zc]} s={[0.04, 0.024, d - 0.08]} m={MAT.yellow} />
      <Box p={[x1 - 0.02, Y + 0.012, zc]} s={[0.04, 0.024, d - 0.08]} m={MAT.yellow} />
    </>
  );
}

/** Dashed line along a road axis from a to b (a < b) at fixed cross position. */
function dashes(axis: 'x' | 'z', a: number, b: number, cross: number, out: { p: V3; s: V3 }[]) {
  const len = 0.16;
  const gap = 0.12;
  for (let t = a; t + len <= b; t += len + gap) {
    const c = t + len / 2;
    out.push(axis === 'x' ? { p: [c, RY, cross], s: [len, 0.003, 0.016] } : { p: [cross, RY, c], s: [0.016, 0.003, len] });
  }
}

function Roads() {
  const { white, dark } = useMemo(() => {
    const white: { p: V3; s: V3 }[] = [];
    const dark: { p: V3; s: V3 }[] = [];
    const inner = RH + T.stopMargin + 0.04;
    // centre lines
    dashes('x', T.minX + T.tunnelDepth, CX - inner, CZ, white);
    dashes('x', CX + inner, T.maxX - T.tunnelDepth, CZ, white);
    dashes('z', T.minZ + T.tunnelDepth, CZ - inner, CX, white);
    dashes('z', CZ + inner, T.maxZ - T.tunnelDepth, CX, white);
    // edge lines
    for (const sz of [-1, 1]) {
      const z = CZ + sz * (RH - 0.03);
      white.push({ p: [(T.minX + CX - RH) / 2, RY, z], s: [CX - RH - T.minX, 0.003, 0.012] });
      white.push({ p: [(T.maxX + CX + RH) / 2, RY, z], s: [T.maxX - CX - RH, 0.003, 0.012] });
    }
    for (const sx of [-1, 1]) {
      const x = CX + sx * (RH - 0.03);
      white.push({ p: [x, RY, (T.minZ + CZ - RH) / 2], s: [0.012, 0.003, CZ - RH - T.minZ] });
      white.push({ p: [x, RY, (T.maxZ + CZ + RH) / 2], s: [0.012, 0.003, T.maxZ - CZ - RH] });
    }
    for (const l of LANES) {
      // stop line across the approach lane, loop detector outline before it
      const at = (s: number, across: number): V3 => {
        // left of travel (drive on the left): lanes sit at laneOffset; across measured from the road centre line
        const px = l.x0 + l.dx * s;
        const pz = l.z0 + l.dz * s;
        return l.dx !== 0 ? [px, RY, CZ + across] : [CX + across, RY, pz];
      };
      const laneSide = l.dx !== 0 ? Math.sign(l.z0 - CZ) : Math.sign(l.x0 - CX);
      const mid = laneSide * (RH / 2);
      const p = at(l.sStop + 0.015, mid);
      white.push({ p, s: l.dx !== 0 ? [0.03, 0.003, RH - 0.04] : [RH - 0.04, 0.003, 0.03] });
      const s0 = l.sStop - T.detectLength;
      const s1 = l.sStop - 0.04;
      const lc = l.dx !== 0 ? l.z0 : l.x0;
      const along = (s: number) => (l.dx !== 0 ? l.x0 + l.dx * s : l.z0 + l.dz * s);
      const a0 = along(s0);
      const a1 = along(s1);
      const amid = (a0 + a1) / 2;
      const alen = Math.abs(a1 - a0);
      const hw = 0.09;
      if (l.dx !== 0) {
        dark.push({ p: [amid, RY, lc - hw], s: [alen, 0.003, 0.008] }, { p: [amid, RY, lc + hw], s: [alen, 0.003, 0.008] });
        dark.push({ p: [a0, RY, lc], s: [0.008, 0.003, hw * 2] }, { p: [a1, RY, lc], s: [0.008, 0.003, hw * 2] });
      } else {
        dark.push({ p: [lc - hw, RY, amid], s: [0.008, 0.003, alen] }, { p: [lc + hw, RY, amid], s: [0.008, 0.003, alen] });
        dark.push({ p: [lc, RY, a0], s: [hw * 2, 0.003, 0.008] }, { p: [lc, RY, a1], s: [hw * 2, 0.003, 0.008] });
      }
    }
    // zebra crossings on all four sides of the box
    const zc = RH + T.stopMargin / 2;
    for (let k = -4; k <= 4; k++) {
      const o = k * 0.095;
      for (const sgn of [-1, 1]) {
        white.push({ p: [CX + o, RY, CZ + sgn * zc], s: [0.05, 0.003, 0.13] });
        white.push({ p: [CX + sgn * zc, RY, CZ + o], s: [0.13, 0.003, 0.05] });
      }
    }
    return { white, dark };
  }, []);
  const nsLen = T.maxZ - T.minZ;
  const ewLen = T.maxX - T.minX;
  return (
    <>
      {/* grass over the whole playfield, then the two roads */}
      <Box p={[0, Y + 0.003, (T.minZ + T.maxZ) / 2]} s={[ewLen, 0.006, nsLen]} m={MAT.grass} shadow={false} />
      <Box p={[0, RY - 0.004, CZ]} s={[ewLen, 0.008, RH * 2]} m={MAT.asphalt} shadow={false} />
      <Box p={[CX, RY - 0.004, (T.minZ + T.maxZ) / 2]} s={[RH * 2, 0.008, nsLen]} m={MAT.asphalt} shadow={false} />
      {white.map((m, i) => (
        <Box key={i} p={m.p} s={m.s} m={MAT.marking} shadow={false} />
      ))}
      {dark.map((m, i) => (
        <Box key={`d${i}`} p={m.p} s={m.s} m={MAT.black} shadow={false} />
      ))}
      {/* pavements with kerbs along all four corners */}
      {[-1, 1].map((sx) =>
        [-1, 1].map((sz) => {
          const xa = CX + sx * RH;
          const xb = sx > 0 ? T.maxX : T.minX;
          const za = CZ + sz * RH;
          const zb = sz > 0 ? T.maxZ : T.minZ;
          const pw = 0.24;
          return (
            <group key={`${sx}${sz}`}>
              <Box p={[(xa + xb) / 2, Y + 0.012, za + (sz * pw) / 2]} s={[Math.abs(xb - xa), 0.024, pw]} m={MAT.pavement} />
              <Box p={[xa + (sx * pw) / 2, Y + 0.012, (za + zb) / 2]} s={[pw, 0.024, Math.abs(zb - za)]} m={MAT.pavement} />
            </group>
          );
        }),
      )}
    </>
  );
}

function House({ x, z, w, d, h, wall = MAT.wallCream, roof = MAT.roofRed, ry = 0 }: { x: number; z: number; w: number; d: number; h: number; wall?: THREE.Material; roof?: THREE.Material; ry?: number }) {
  const a = d / Math.SQRT2;
  return (
    <group position={[x, Y, z]} rotation-y={ry}>
      <Box p={[0, h / 2, 0]} s={[w, h, d]} m={wall} />
      <Box p={[0, h, 0]} s={[w + 0.03, a, a]} r={[Math.PI / 4, 0, 0]} m={roof} />
      <Box p={[0, h * 0.35, d / 2 + 0.002]} s={[0.05, h * 0.7, 0.004]} m={MAT.trunk} />
      <Box p={[w * 0.3, h * 0.6, d / 2 + 0.002]} s={[0.06, 0.05, 0.004]} m={MAT.glassDark} />
      <Box p={[-w * 0.3, h * 0.6, d / 2 + 0.002]} s={[0.06, 0.05, 0.004]} m={MAT.glassDark} />
    </group>
  );
}

function Block({ x, z, w, d, h, wall, floors }: { x: number; z: number; w: number; d: number; h: number; wall: THREE.Material; floors: number }) {
  const bands = Array.from({ length: floors }, (_, i) => (h * (i + 0.6)) / floors);
  return (
    <group position={[x, Y, z]}>
      <Box p={[0, h / 2, 0]} s={[w, h, d]} m={wall} />
      <Box p={[0, h + 0.01, 0]} s={[w + 0.02, 0.02, d + 0.02]} m={MAT.roofDark} />
      {bands.map((y, i) => (
        <group key={i}>
          <Box p={[0, y, d / 2 + 0.002]} s={[w * 0.86, 0.045, 0.004]} m={MAT.glassDark} />
          <Box p={[w / 2 + 0.002, y, 0]} s={[0.004, 0.045, d * 0.86]} m={MAT.glassDark} />
        </group>
      ))}
    </group>
  );
}

function Tree({ x, z, s = 1, cone = false }: { x: number; z: number; s?: number; cone?: boolean }) {
  return (
    <>
      <Cyl p={[x, Y + 0.05 * s, z]} rad={0.014 * s} len={0.1 * s} m={MAT.trunk} lo />
      {cone ? (
        <mesh geometry={GEO.cone} material={MAT.leaf} position={[x, Y + 0.2 * s, z]} scale={[0.08 * s, 0.24 * s, 0.08 * s]} castShadow />
      ) : (
        <mesh geometry={GEO.sphere} material={MAT.leafLight} position={[x, Y + 0.16 * s, z]} scale={0.085 * s} castShadow />
      )}
    </>
  );
}

function Town() {
  return (
    <>
      {/* north-west: offices */}
      <Block x={-2.5} z={-2.55} w={0.9} d={0.7} h={0.78} wall={MAT.wallBlue} floors={5} />
      <Block x={-1.35} z={-2.35} w={0.55} d={0.55} h={0.42} wall={MAT.wallCream} floors={3} />
      <Tree x={-3.3} z={-1.95} s={1.2} />
      <Tree x={-0.95} z={-2.95} cone />
      <Tree x={-1.6} z={-3.05} cone s={0.9} />
      {/* north-east: factory with a chimney */}
      <group>
        <Box p={[2.15, Y + 0.18, -2.5]} s={[1.6, 0.36, 0.8]} m={MAT.brick} />
        {[0, 1, 2, 3].map((k) => (
          <Box key={k} p={[1.55 + k * 0.4, Y + 0.4, -2.5]} s={[0.36, 0.1, 0.82]} r={[0, 0, 0.5]} m={MAT.roofDark} />
        ))}
        <Cyl p={[3.1, Y + 0.45, -2.85]} rad={0.06} len={0.9} m={MAT.brick} />
        <Cyl p={[3.1, Y + 0.88, -2.85]} rad={0.068} len={0.05} m={MAT.white} />
        <Box p={[1.4, Y + 0.08, -2.08]} s={[0.24, 0.16, 0.02]} m={MAT.darkSteel} />
      </group>
      <Tree x={0.95} z={-3.0} s={1.1} />
      <Tree x={3.35} z={-1.95} cone />
      {/* south-west: houses (kept low so the player sees over them) */}
      <House x={-1.15} z={0.25} w={0.36} d={0.26} h={0.2} />
      <House x={-1.75} z={0.3} w={0.36} d={0.26} h={0.18} roof={MAT.roofDark} />
      <House x={-2.4} z={0.25} w={0.4} d={0.28} h={0.21} />
      <House x={-3.1} z={0.3} w={0.36} d={0.26} h={0.18} roof={MAT.roofDark} />
      <Tree x={-1.45} z={0.95} />
      <Tree x={-2.75} z={0.95} s={0.9} />
      <Tree x={-3.3} z={-0.15} cone s={0.8} />
      {/* south-east: corner shop, car park, trees */}
      <Block x={2.35} z={0.25} w={0.8} d={0.45} h={0.22} wall={MAT.wallCream} floors={1} />
      <Box p={[2.35, Y + 0.24, 0.49]} s={[0.8, 0.02, 0.06]} m={MAT.red} />
      <Box p={[1.55, Y + 0.008, 0.85]} s={[0.9, 0.006, 0.5]} m={MAT.asphalt} shadow={false} />
      {[0, 1, 2, 3].map((k) => (
        <Box key={k} p={[1.15 + k * 0.25, Y + 0.012, 0.85]} s={[0.01, 0.003, 0.4]} m={MAT.marking} shadow={false} />
      ))}
      <Box p={[1.27, Y + 0.045, 0.85]} s={[0.16, 0.06, 0.3]} m={MAT.red} />
      <Box p={[1.27, Y + 0.09, 0.82]} s={[0.14, 0.04, 0.15]} m={MAT.carGlass} />
      <Box p={[1.77, Y + 0.045, 0.85]} s={[0.16, 0.06, 0.3]} m={MAT.wallBlue} />
      <Box p={[1.77, Y + 0.09, 0.82]} s={[0.14, 0.04, 0.15]} m={MAT.carGlass} />
      <Tree x={3.3} z={0.95} s={1.1} />
      <Tree x={3.3} z={-0.05} cone s={0.8} />
    </>
  );
}

function Tunnels() {
  const h = 0.2;
  const ends: { p: V3; s: V3; face: V3; fs: V3 }[] = [];
  const td = T.tunnelDepth;
  const span = RH * 2 + 0.2;
  // NS road ends (portal opening faces the intersection)
  ends.push({ p: [CX, Y + h / 2, T.maxZ - td / 2], s: [span, h, td], face: [CX, Y + 0.012 + 0.075, T.maxZ - td - 0.002], fs: [RH * 2 - 0.06, 0.15, 0.004] });
  ends.push({ p: [CX, Y + h / 2, T.minZ + td / 2], s: [span, h, td], face: [CX, Y + 0.012 + 0.075, T.minZ + td + 0.002], fs: [RH * 2 - 0.06, 0.15, 0.004] });
  ends.push({ p: [T.minX + td / 2, Y + h / 2, CZ], s: [td, h, span], face: [T.minX + td + 0.002, Y + 0.012 + 0.075, CZ], fs: [0.004, 0.15, RH * 2 - 0.06] });
  ends.push({ p: [T.maxX - td / 2, Y + h / 2, CZ], s: [td, h, span], face: [T.maxX - td - 0.002, Y + 0.012 + 0.075, CZ], fs: [0.004, 0.15, RH * 2 - 0.06] });
  return (
    <>
      {ends.map((e, i) => (
        <group key={i}>
          <Box p={e.p} s={e.s} m={MAT.stone} />
          <Box p={[e.p[0], Y + h + 0.015, e.p[2]]} s={[e.s[0] + 0.04, 0.03, e.s[2] + 0.04]} m={MAT.grass} />
          <Box p={e.face} s={e.fs} m={MAT.tunnel} shadow={false} />
        </group>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ cars (instanced)

const N_CARS = T.carsPerLane * LANES.length;
const CAR_PARTS = (() => {
  const L = T.carLength;
  const W = T.carWidth;
  const m = (p: V3, s: V3, rx = 0) => new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)), new THREE.Vector3(...s));
  return {
    body: m([0, 0.045, 0], [L, 0.052, W]),
    cabin: m([-0.025, 0.088, 0], [L * 0.5, 0.042, W * 0.86]),
    wheels: [
      m([L * 0.3, 0.024, W / 2 - 0.012], [0.024, 0.022, 0.024], Math.PI / 2),
      m([L * 0.3, 0.024, -W / 2 + 0.012], [0.024, 0.022, 0.024], Math.PI / 2),
      m([-L * 0.3, 0.024, W / 2 - 0.012], [0.024, 0.022, 0.024], Math.PI / 2),
      m([-L * 0.3, 0.024, -W / 2 + 0.012], [0.024, 0.022, 0.024], Math.PI / 2),
    ],
    lights: [m([-L / 2 - 0.002, 0.052, W / 2 - 0.03], [0.006, 0.016, 0.032]), m([-L / 2 - 0.002, 0.052, -W / 2 + 0.03], [0.006, 0.016, 0.032])],
  };
})();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const BRAKE_ON = new THREE.Color('#ff2a1a');
const BRAKE_OFF = new THREE.Color('#5a1612');
const HAZARD = new THREE.Color('#ffa600');

function Cars({ bay }: { bay: Bay }) {
  const body = useRef<THREE.InstancedMesh>(null);
  const cabin = useRef<THREE.InstancedMesh>(null);
  const wheels = useRef<THREE.InstancedMesh>(null);
  const lights = useRef<THREE.InstancedMesh>(null);
  const tmp = useMemo(() => ({ base: new THREE.Matrix4(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), one: new THREE.Vector3(1, 1, 1), e: new THREE.Euler(), c: new THREE.Color() }), []);

  useLayoutEffect(() => {
    const st = bay.machine.state as TrafficState;
    const b = body.current;
    if (!b) return;
    for (let i = 0; i < N_CARS; i++) b.setColorAt(i, tmp.c.set(st.cars[i]?.color ?? '#cccccc'));
    if (b.instanceColor) b.instanceColor.needsUpdate = true;
    const l = lights.current;
    if (l) {
      for (let i = 0; i < N_CARS * 2; i++) l.setColorAt(i, BRAKE_OFF);
      if (l.instanceColor) l.instanceColor.needsUpdate = true;
    }
  }, [bay, tmp]);

  useFrame(({ clock }) => {
    const st = bay.machine.state as TrafficState;
    const b = body.current;
    const c = cabin.current;
    const w = wheels.current;
    const l = lights.current;
    if (!b || !c || !w || !l) return;
    const blink = clock.elapsedTime % 0.7 < 0.35;
    for (let i = 0; i < N_CARS; i++) {
      const car = st.cars[i];
      if (!car || !car.visible) {
        b.setMatrixAt(i, ZERO);
        c.setMatrixAt(i, ZERO);
        for (let k = 0; k < 4; k++) w.setMatrixAt(i * 4 + k, ZERO);
        l.setMatrixAt(i * 2, ZERO);
        l.setMatrixAt(i * 2 + 1, ZERO);
        continue;
      }
      tmp.e.set(car.crashed ? 0.04 : 0, car.yaw + car.spin, 0);
      tmp.q.setFromEuler(tmp.e);
      tmp.base.compose(tmp.p.set(car.x, RY, car.z), tmp.q, tmp.one);
      b.setMatrixAt(i, tmp.m.multiplyMatrices(tmp.base, CAR_PARTS.body));
      c.setMatrixAt(i, tmp.m.multiplyMatrices(tmp.base, CAR_PARTS.cabin));
      for (let k = 0; k < 4; k++) w.setMatrixAt(i * 4 + k, tmp.m.multiplyMatrices(tmp.base, CAR_PARTS.wheels[k]));
      const col = car.crashed ? (blink ? HAZARD : BRAKE_OFF) : car.braking ? BRAKE_ON : BRAKE_OFF;
      for (let k = 0; k < 2; k++) {
        l.setMatrixAt(i * 2 + k, tmp.m.multiplyMatrices(tmp.base, CAR_PARTS.lights[k]));
        l.setColorAt(i * 2 + k, col);
      }
    }
    b.instanceMatrix.needsUpdate = true;
    c.instanceMatrix.needsUpdate = true;
    w.instanceMatrix.needsUpdate = true;
    l.instanceMatrix.needsUpdate = true;
    if (l.instanceColor) l.instanceColor.needsUpdate = true;
  });

  return (
    <group userData={DYN}>
      <instancedMesh ref={body} args={[GEO.box, MAT.carPaint, N_CARS]} castShadow frustumCulled={false} />
      <instancedMesh ref={cabin} args={[GEO.box, MAT.carGlass, N_CARS]} castShadow frustumCulled={false} />
      <instancedMesh ref={wheels} args={[GEO.cylLo, MAT.rubber, N_CARS * 4]} frustumCulled={false} />
      <instancedMesh ref={lights} args={[GEO.box, LAMP_MAT, N_CARS * 2]} frustumCulled={false} />
    </group>
  );
}

// ------------------------------------------------------------------ view

export function TrafficView({ bay }: { bay: Bay }) {
  const read = (i: number) => {
    const st = bay.machine.state as TrafficState;
    if (i < SIGNAL_HEADS.length * 3) {
      const h = SIGNAL_HEADS[Math.floor(i / 3)];
      return st.lamps[(h.group === 'ns' ? 0 : 3) + (i % 3)];
    }
    const k = i - SIGNAL_HEADS.length * 3;
    if (k === 0) return st.nsDetect;
    if (k === 1) return st.ewDetect;
    return st.lamps.some(Boolean);
  };
  return (
    <group>
      <StaticBatch>
        <Table />
        <Roads />
        <Town />
        <Tunnels />
        <SignalPoles />
      </StaticBatch>
      <Lamps items={LAMP_ITEMS} read={read} />
      <Cars bay={bay} />
    </group>
  );
}
