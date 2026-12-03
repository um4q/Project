/**
 * 3D view of the flow skid (bay frame, metres, +Z toward the aisle): a pump
 * test loop on a steel skid. Reservoir T-101 -> pump P-101 (motor, coupling
 * under a guard) -> riser -> header with PT-101 and a pressure gauge ->
 * turbine meter FT-101 (pickup LED flashes with every pulse) -> clear sight
 * section where bubbles move with the flow -> TT-101 and a temperature gauge
 * -> throttle valve HV-101 (handwheel follows the Flow slider) -> return line
 * back to the tank top. A stack light shows pump run / machine alarm /
 * process alarm.
 */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bay } from '../../sim/bay';
import type { FlowSkidState } from '../../sim/machines/flowSkid';
import { Box, Cyl, DYN, GEO, LENS, Label, Lamps, MAT, PipeRun, StackLightBody, StaticBatch, stackLightLamps, type LampSpec, type V3 } from './discrete/kit';

const DECK = 0.16;
const SK = { x0: -2.9, x1: 2.9, z0: -2.3, z1: -0.3 };
const LZ = -1.3;
const AX = 0.45;
const HY = 1.15;
const RP = 0.042;
const TANK = { x: -2.25, r: 0.42, y0: 0.36, h: 1.2 };
const TANK_TOP = TANK.y0 + TANK.h;
const PUMP_X = -1.22;
const COUPLING_X = -0.87;
const MOTOR_X0 = -0.8;
const MOTOR_X1 = -0.4;
const FT = { x0: 0.0, x1: 0.36 };
const SG = { x0: 0.58, x1: 1.55 };
const PT_X = -0.75;
const PI_X = -0.45;
const TT_X = 1.8;
const TI_X = 2.05;
const HV_X = 2.27;
const DOWN_X = 2.52;
const RET_Z = -1.95;
const RET_Y = 0.45;
const GAUGE_Y = HY + 0.26;

const X_AXIS: V3 = [0, 0, Math.PI / 2];
const Z_AXIS: V3 = [Math.PI / 2, 0, 0];

// ------------------------------------------------------------------ static parts

function Skid() {
  const w = SK.x1 - SK.x0;
  const d = SK.z1 - SK.z0;
  const zc = (SK.z0 + SK.z1) / 2;
  return (
    <>
      {/* base frame (channels), deck plate, lifting lugs, floor tape */}
      <Box p={[0, 0.07, SK.z1 - 0.05]} s={[w, 0.14, 0.1]} m={MAT.frame} />
      <Box p={[0, 0.07, SK.z0 + 0.05]} s={[w, 0.14, 0.1]} m={MAT.frame} />
      <Box p={[SK.x0 + 0.05, 0.07, zc]} s={[0.1, 0.14, d - 0.2]} m={MAT.frame} />
      <Box p={[SK.x1 - 0.05, 0.07, zc]} s={[0.1, 0.14, d - 0.2]} m={MAT.frame} />
      {[-1.4, 0, 1.4].map((x) => (
        <Box key={x} p={[x, 0.07, zc]} s={[0.08, 0.12, d - 0.2]} m={MAT.frame} />
      ))}
      <Box p={[0, DECK - 0.01, zc]} s={[w - 0.02, 0.02, d - 0.02]} m={MAT.benchTop} />
      {[
        [SK.x0 + 0.12, SK.z1 + 0.02],
        [SK.x1 - 0.12, SK.z1 + 0.02],
        [SK.x0 + 0.12, SK.z0 - 0.02],
        [SK.x1 - 0.12, SK.z0 - 0.02],
      ].map(([x, z], i) => (
        <Box key={i} p={[x, 0.1, z]} s={[0.12, 0.1, 0.03]} m={MAT.yellow} />
      ))}
      <Box p={[0, 0.002, SK.z1 + 0.35]} s={[w + 0.7, 0.004, 0.06]} m={MAT.yellow} shadow={false} />
      <Box p={[0, 0.002, SK.z0 - 0.35]} s={[w + 0.7, 0.004, 0.06]} m={MAT.yellow} shadow={false} />
      <Box p={[SK.x0 - 0.35, 0.002, zc]} s={[0.06, 0.004, d + 0.7]} m={MAT.yellow} shadow={false} />
      <Box p={[SK.x1 + 0.35, 0.002, zc]} s={[0.06, 0.004, d + 0.7]} m={MAT.yellow} shadow={false} />
      {/* drip tray under the pump set */}
      <Box p={[-0.85, DECK + 0.01, LZ]} s={[1.4, 0.02, 0.62]} m={MAT.darkSteel} />
    </>
  );
}

function Tank() {
  const { x, r, y0, h } = TANK;
  const legs = [0, 1, 2].map((k) => (k / 3) * Math.PI * 2 + Math.PI / 6);
  const sightZ = LZ + r + 0.05;
  return (
    <>
      {legs.map((a, i) => (
        <Cyl key={i} p={[x + Math.cos(a) * r * 0.75, (DECK + y0 + 0.05) / 2, LZ + Math.sin(a) * r * 0.75]} rad={0.028} len={y0 + 0.05 - DECK} m={MAT.steel} lo />
      ))}
      <Cyl p={[x, y0 + h / 2, LZ]} rad={r} len={h} m={MAT.steel} />
      <mesh geometry={GEO.hemi} material={MAT.steel} position={[x, y0, LZ]} rotation-x={Math.PI} scale={[r, 0.12, r]} castShadow />
      <mesh geometry={GEO.hemi} material={MAT.steel} position={[x, TANK_TOP, LZ]} scale={[r, 0.1, r]} castShadow />
      {/* girth bands */}
      <Cyl p={[x, y0 + 0.02, LZ]} rad={r + 0.008} len={0.03} m={MAT.darkSteel} />
      <Cyl p={[x, TANK_TOP - 0.02, LZ]} rad={r + 0.008} len={0.03} m={MAT.darkSteel} />
      {/* manway and vent */}
      <Cyl p={[x + 0.18, TANK_TOP + 0.09, LZ + 0.05]} rad={0.11} len={0.06} m={MAT.steel} />
      <Cyl p={[x + 0.18, TANK_TOP + 0.125, LZ + 0.05]} rad={0.12} len={0.015} m={MAT.darkSteel} />
      <PipeRun pts={[[x - 0.2, TANK_TOP + 0.02, LZ - 0.1], [x - 0.2, TANK_TOP + 0.25, LZ - 0.1], [x - 0.08, TANK_TOP + 0.25, LZ - 0.1]]} rad={0.018} />
      {/* sight level tube nozzles */}
      <Box p={[x, 0.52, LZ + r + 0.025]} s={[0.03, 0.03, 0.06]} m={MAT.steel} />
      <Box p={[x, 1.48, LZ + r + 0.025]} s={[0.03, 0.03, 0.06]} m={MAT.steel} />
      <Box p={[x, 1.0, sightZ - 0.015]} s={[0.05, 1.0, 0.01]} m={MAT.white} />
      <Label text="T-101" p={[x - 0.2, 1.25, LZ + r * 0.93]} ry={-0.45} w={0.2} />
      {/* level scale ticks */}
      {Array.from({ length: 10 }, (_, k) => (
        <Box key={k} p={[x - 0.03, 0.55 + k * 0.1, sightZ - 0.008]} s={[0.018, 0.004, 0.004]} m={MAT.black} />
      ))}
    </>
  );
}

/** Foot-mounted motor along +X (shaft toward -X). */
function PumpSet() {
  const r = 0.15;
  const len = MOTOR_X1 - MOTOR_X0;
  const mx = (MOTOR_X0 + MOTOR_X1) / 2;
  const fins = useMemo(() => Array.from({ length: 14 }, (_, k) => (k / 14) * Math.PI * 2), []);
  return (
    <>
      {/* baseplate and pedestals */}
      <Box p={[-0.81, DECK + 0.04, LZ]} s={[1.16, 0.06, 0.46]} m={MAT.darkSteel} />
      <Box p={[PUMP_X, (DECK + 0.07 + AX - 0.12) / 2, LZ]} s={[0.12, AX - 0.12 - DECK - 0.07, 0.2]} m={MAT.darkSteel} />
      <Box p={[-1.03, (DECK + 0.07 + AX - 0.05) / 2, LZ]} s={[0.08, AX - 0.05 - DECK - 0.07, 0.16]} m={MAT.darkSteel} />
      {/* volute, suction and discharge nozzles, bearing frame */}
      <Cyl p={[PUMP_X, AX, LZ]} rad={0.15} len={0.11} r={X_AXIS} m={MAT.motorGreen} />
      <Cyl p={[PUMP_X - 0.07, AX, LZ]} rad={0.07} len={0.04} r={X_AXIS} m={MAT.motorGreen} />
      <Cyl p={[PUMP_X, AX + 0.17, LZ]} rad={0.055} len={0.1} m={MAT.motorGreen} />
      <Cyl p={[PUMP_X, AX + 0.225, LZ]} rad={0.075} len={0.02} m={MAT.motorGreen} />
      <Cyl p={[-1.03, AX, LZ]} rad={0.06} len={0.26} r={X_AXIS} m={MAT.motorGreen} />
      <Cyl p={[-0.92, AX, LZ]} rad={0.022} len={0.08} r={X_AXIS} m={MAT.steel} lo />
      {/* coupling guard: top and back covers, front open */}
      <Box p={[COUPLING_X, AX + 0.085, LZ]} s={[0.15, 0.008, 0.17]} m={MAT.yellow} />
      <Box p={[COUPLING_X, AX + 0.005, LZ - 0.085]} s={[0.15, 0.17, 0.008]} m={MAT.yellow} />
      {/* motor */}
      <Box p={[mx, AX - r - 0.04, LZ + 0.1]} s={[len - 0.06, 0.07, 0.06]} m={MAT.motor} />
      <Box p={[mx, AX - r - 0.04, LZ - 0.1]} s={[len - 0.06, 0.07, 0.06]} m={MAT.motor} />
      <Cyl p={[mx, AX, LZ]} rad={r} len={len} r={X_AXIS} m={MAT.motor} />
      {fins.map((a, k) => (
        <group key={k} position={[mx, AX, LZ]} rotation-x={a}>
          <Box p={[0, r + 0.008, 0]} s={[len - 0.05, 0.018, 0.01]} m={MAT.motor} />
        </group>
      ))}
      <Cyl p={[MOTOR_X0 - 0.012, AX, LZ]} rad={r * 0.97} len={0.024} r={X_AXIS} m={MAT.darkSteel} />
      <Cyl p={[MOTOR_X1 + 0.05, AX, LZ]} rad={r * 0.95} len={0.1} r={X_AXIS} m={MAT.darkSteel} />
      <Cyl p={[MOTOR_X1 + 0.101, AX, LZ]} rad={r * 0.8} len={0.004} r={X_AXIS} m={MAT.black} />
      <Cyl p={[MOTOR_X0 - 0.05, AX, LZ]} rad={0.022} len={0.08} r={X_AXIS} m={MAT.steel} lo />
      <Box p={[mx + 0.02, AX + r + 0.05, LZ]} s={[0.13, 0.09, 0.13]} m={MAT.motor} />
      <Box p={[mx + 0.02, AX + r + 0.04, LZ + 0.07]} s={[0.04, 0.03, 0.012]} m={MAT.black} />
      <Label text="P-101" p={[-1.0, DECK + 0.04, LZ + 0.235]} w={0.18} />
    </>
  );
}

/** Dial gauge facing +Z (case, face, ticks); the needle is animated separately. */
function GaugeBody({ x, label }: { x: number; label: string }) {
  const ticks = useMemo(() => Array.from({ length: 11 }, (_, k) => 2.356 - (k / 10) * 4.712), []);
  return (
    <>
      <Cyl p={[x, (HY + RP + GAUGE_Y - 0.07) / 2, LZ]} rad={0.012} len={GAUGE_Y - 0.07 - HY - RP} m={MAT.steel} lo />
      <Cyl p={[x, GAUGE_Y - 0.075, LZ]} rad={0.02} len={0.02} m={MAT.copper} lo />
      <Cyl p={[x, GAUGE_Y, LZ]} rad={0.075} len={0.04} r={Z_AXIS} m={MAT.black} />
      <Cyl p={[x, GAUGE_Y, LZ + 0.02]} rad={0.066} len={0.004} r={Z_AXIS} m={MAT.gaugeFace} />
      {ticks.map((a, k) => (
        <Box key={k} p={[x - Math.sin(a) * 0.054, GAUGE_Y + Math.cos(a) * 0.054, LZ + 0.023]} s={[0.004, 0.012, 0.002]} r={[0, 0, a]} m={k >= 8 ? MAT.red : MAT.black} />
      ))}
      <Label text={label} p={[x, GAUGE_Y - 0.11, LZ + 0.02]} w={0.1} />
    </>
  );
}

/** Transmitter on a stub above the header: body, head with display. */
function Transmitter({ x, label }: { x: number; label: string }) {
  return (
    <>
      <Cyl p={[x, HY + RP + 0.05, LZ]} rad={0.014} len={0.1} m={MAT.steel} lo />
      <Cyl p={[x, HY + 0.17, LZ]} rad={0.032} len={0.07} m={MAT.steel} />
      <Cyl p={[x, HY + 0.25, LZ]} rad={0.05} len={0.07} r={Z_AXIS} m={MAT.grey} />
      <Cyl p={[x, HY + 0.25, LZ + 0.036]} rad={0.034} len={0.004} r={Z_AXIS} m={MAT.glassDark} />
      <Box p={[x + 0.06, HY + 0.25, LZ]} s={[0.04, 0.02, 0.02]} m={MAT.black} />
      <Label text={label} p={[x, HY + 0.14, LZ + 0.045]} w={0.11} />
    </>
  );
}

function Loop() {
  const sgLen = SG.x1 - SG.x0;
  return (
    <>
      {/* suction with a ball valve */}
      <PipeRun pts={[[TANK.x + TANK.r - 0.02, AX, LZ], [PUMP_X - 0.09, AX, LZ]]} rad={RP} />
      <mesh geometry={GEO.sphere} material={MAT.valveBody} position={[-1.6, AX, LZ]} scale={0.062} castShadow />
      <Box p={[-1.6, AX + 0.08, LZ]} s={[0.02, 0.06, 0.02]} m={MAT.steel} />
      <Box p={[-1.6, AX + 0.11, LZ + 0.06]} s={[0.025, 0.012, 0.14]} m={MAT.red} />
      {/* discharge riser and header up to the sight glass */}
      <PipeRun pts={[[PUMP_X, AX + 0.2, LZ], [PUMP_X, HY, LZ], [SG.x0 - 0.015, HY, LZ]]} rad={RP} />
      {/* header after the sight glass, down and back along the rear to the tank top */}
      <PipeRun
        pts={[
          [SG.x1 + 0.015, HY, LZ],
          [DOWN_X, HY, LZ],
          [DOWN_X, RET_Y, LZ],
          [DOWN_X, RET_Y, RET_Z],
          [TANK.x, RET_Y, RET_Z],
          [TANK.x, TANK_TOP + 0.24, RET_Z],
          [TANK.x, TANK_TOP + 0.24, LZ - 0.12],
          [TANK.x, TANK_TOP + 0.06, LZ - 0.12],
        ]}
        rad={RP}
      />
      {/* turbine meter FT-101 */}
      <Cyl p={[(FT.x0 + FT.x1) / 2, HY, LZ]} rad={0.06} len={FT.x1 - FT.x0} r={X_AXIS} m={MAT.steel} />
      {[FT.x0, FT.x1].map((x) => (
        <Cyl key={x} p={[x, HY, LZ]} rad={0.09} len={0.03} r={X_AXIS} m={MAT.darkSteel} />
      ))}
      <Cyl p={[(FT.x0 + FT.x1) / 2, HY + 0.095, LZ]} rad={0.016} len={0.07} m={MAT.steel} lo />
      <Box p={[(FT.x0 + FT.x1) / 2, HY + 0.16, LZ]} s={[0.09, 0.07, 0.07]} m={MAT.grey} />
      <Label text="FT-101" p={[(FT.x0 + FT.x1) / 2, HY - 0.12, LZ + 0.06]} w={0.13} />
      {/* sight glass: flanges and tie rods (the clear tube and water are transparent, drawn separately) */}
      {[SG.x0, SG.x1].map((x) => (
        <Cyl key={x} p={[x, HY, LZ]} rad={0.085} len={0.03} r={X_AXIS} m={MAT.darkSteel} />
      ))}
      {[0, 1, 2, 3].map((k) => {
        const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
        return <Cyl key={k} p={[(SG.x0 + SG.x1) / 2, HY + Math.sin(a) * 0.07, LZ + Math.cos(a) * 0.07]} rad={0.006} len={sgLen} r={X_AXIS} m={MAT.steel} lo />;
      })}
      {/* instruments */}
      <Transmitter x={PT_X} label="PT-101" />
      <GaugeBody x={PI_X} label="PI-101" />
      <Transmitter x={TT_X} label="TT-101" />
      <GaugeBody x={TI_X} label="TI-101" />
      {/* throttle valve HV-101: globe body, bonnet, yoke */}
      <mesh geometry={GEO.sphere} material={MAT.valveBody} position={[HV_X, HY, LZ]} scale={[0.09, 0.075, 0.075]} castShadow />
      {[HV_X - 0.085, HV_X + 0.085].map((x) => (
        <Cyl key={x} p={[x, HY, LZ]} rad={0.075} len={0.02} r={X_AXIS} m={MAT.valveBody} />
      ))}
      <Cyl p={[HV_X, HY + 0.1, LZ]} rad={0.035} len={0.06} m={MAT.valveBody} />
      <Box p={[HV_X - 0.035, HY + 0.18, LZ]} s={[0.012, 0.12, 0.02]} m={MAT.valveBody} />
      <Box p={[HV_X + 0.035, HY + 0.18, LZ]} s={[0.012, 0.12, 0.02]} m={MAT.valveBody} />
      <Box p={[HV_X, HY + 0.245, LZ]} s={[0.085, 0.012, 0.03]} m={MAT.valveBody} />
      <Label text="HV-101" p={[HV_X, HY - 0.12, LZ + 0.08]} w={0.11} />
      {/* pipe supports */}
      {[-0.2, 1.95].map((x) => (
        <group key={x}>
          <Box p={[x, (DECK + HY - RP) / 2, LZ]} s={[0.05, HY - RP - DECK, 0.05]} m={MAT.frame} />
          <Box p={[x, HY - RP - 0.01, LZ]} s={[0.1, 0.02, 0.1]} m={MAT.frame} />
        </group>
      ))}
      {[-0.6, 1.2].map((x) => (
        <group key={x}>
          <Box p={[x, (DECK + RET_Y - RP) / 2, RET_Z]} s={[0.05, RET_Y - RP - DECK, 0.05]} m={MAT.frame} />
          <Box p={[x, RET_Y - RP - 0.01, RET_Z]} s={[0.1, 0.02, 0.1]} m={MAT.frame} />
        </group>
      ))}
      {/* flow direction arrows */}
      {[-0.35, 2.1].map((x) => (
        <mesh key={x} geometry={GEO.cone} material={MAT.pipeGreen} position={[x, HY + RP + 0.004, LZ + 0.02]} rotation-z={-Math.PI / 2} scale={[0.018, 0.06, 0.018]} />
      ))}
      <mesh geometry={GEO.cone} material={MAT.pipeGreen} position={[0.5, RET_Y + RP + 0.004, RET_Z + 0.02]} rotation-z={Math.PI / 2} scale={[0.018, 0.06, 0.018]} />
    </>
  );
}

/** Transparent parts: clear sight tube with water, tank level tube. */
function ClearParts() {
  const len = SG.x1 - SG.x0 - 0.03;
  const sightZ = LZ + TANK.r + 0.05;
  return (
    <group userData={DYN}>
      <mesh geometry={GEO.cylLo} material={MAT.water} position={[(SG.x0 + SG.x1) / 2, HY, LZ]} rotation={X_AXIS} scale={[0.043, len, 0.043]} renderOrder={1} />
      <mesh geometry={GEO.tube} material={MAT.acrylic} position={[(SG.x0 + SG.x1) / 2, HY, LZ]} rotation={X_AXIS} scale={[0.05, len, 0.05]} renderOrder={2} />
      <mesh geometry={GEO.cylLo} material={MAT.water} position={[TANK.x, 0.86, sightZ]} scale={[0.011, 0.66, 0.011]} renderOrder={1} />
      <mesh geometry={GEO.tube} material={MAT.acrylic} position={[TANK.x, 1.0, sightZ]} scale={[0.016, 0.94, 0.016]} renderOrder={2} />
    </group>
  );
}

// ------------------------------------------------------------------ animated parts

const N_BUBBLES = 46;
const BUBBLES = (() => {
  let seed = 12345;
  const r = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  return Array.from({ length: N_BUBBLES }, (_, i) => ({ u: (i + r() * 0.8) / N_BUBBLES, rr: Math.sqrt(r()) * 0.03, a: r() * Math.PI * 2, s: 0.004 + r() * 0.005 }));
})();

function Bubbles({ bay }: { bay: Bay }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const m = useMemo(() => new THREE.Matrix4(), []);
  const len = SG.x1 - SG.x0 - 0.05;
  const place = (dist: number) => {
    const mesh = ref.current;
    if (!mesh) return;
    for (let i = 0; i < N_BUBBLES; i++) {
      const b = BUBBLES[i];
      const x = SG.x0 + 0.025 + ((((b.u * len + dist) % len) + len) % len);
      mesh.setMatrixAt(i, m.makeScale(b.s, b.s, b.s).setPosition(x, HY + Math.sin(b.a) * b.rr, LZ + Math.cos(b.a) * b.rr));
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  useLayoutEffect(() => {
    place(0);
    ref.current?.computeBoundingSphere();
  });
  useFrame(() => place((bay.machine.state as FlowSkidState).flowDist));
  return <instancedMesh ref={ref} args={[GEO.sphere, MAT.bubble, N_BUBBLES]} userData={DYN} />;
}

const LAMP_ITEMS: LampSpec[] = [
  // FT-101 pickup LED (pulse)
  { p: [(FT.x0 + FT.x1) / 2, HY + 0.17, LZ + 0.037], c: LENS.amber, r: 0.01 },
  // pump run lamp on the motor terminal box
  { p: [(MOTOR_X0 + MOTOR_X1) / 2 + 0.02, AX + 0.15 + 0.1, LZ], c: LENS.green, r: 0.018 },
  // transmitter "healthy" LEDs on the heads
  { p: [PT_X, HY + 0.25 + 0.035, LZ + 0.04], c: LENS.green, r: 0.006 },
  { p: [TT_X, HY + 0.25 + 0.035, LZ + 0.04], c: LENS.green, r: 0.006 },
];

const STACK_BASE: V3 = [2.72, 1.55, -0.45];
const STACK_ITEMS = stackLightLamps(STACK_BASE, [LENS.green, LENS.amber, LENS.red]);

export function FlowSkidView({ bay }: { bay: Bay }) {
  const coupling = useRef<THREE.Group>(null);
  const pNeedle = useRef<THREE.Group>(null);
  const tNeedle = useRef<THREE.Group>(null);
  const wheel = useRef<THREE.Group>(null);
  const st = () => bay.machine.state as FlowSkidState;

  useFrame(() => {
    const s = st();
    if (coupling.current) coupling.current.rotation.x = s.pumpAngle;
    if (pNeedle.current) pNeedle.current.rotation.z = 2.356 - Math.min(1, Math.max(0, s.pressureKPa / 1000)) * 4.712;
    if (tNeedle.current) tNeedle.current.rotation.z = 2.356 - Math.min(1, Math.max(0, (s.tempC + 50) / 150)) * 4.712;
    if (wheel.current) {
      wheel.current.rotation.y = s.valveOpen * Math.PI * 6;
      wheel.current.position.y = HY + 0.3 + s.valveOpen * 0.05;
    }
  });

  const readLamp = (i: number) => {
    const s = st();
    if (i === 0) return s.pulse;
    if (i === 1) return s.pumpRun;
    return true;
  };
  const readStack = (i: number) => {
    const s = st();
    if (i === 0) return s.pumpRun;
    if (i === 1) return s.deadHead || s.relief;
    return s.alarmLamp;
  };

  return (
    <group>
      <StaticBatch>
        <Skid />
        <Tank />
        <PumpSet />
        <Loop />
        <Cyl p={[STACK_BASE[0], (DECK + STACK_BASE[1]) / 2, STACK_BASE[2]]} rad={0.02} len={STACK_BASE[1] - DECK} m={MAT.darkSteel} lo />
        <Box p={[STACK_BASE[0], DECK + 0.01, STACK_BASE[2]]} s={[0.14, 0.02, 0.14]} m={MAT.darkSteel} />
        <StackLightBody base={STACK_BASE} n={3} />
      </StaticBatch>
      <ClearParts />
      <Bubbles bay={bay} />

      {/* pump coupling (two hubs and a painted stripe) */}
      <group ref={coupling} position={[COUPLING_X, AX, LZ]} userData={DYN}>
        <Cyl p={[-0.022, 0, 0]} rad={0.055} len={0.035} r={X_AXIS} m={MAT.darkSteel} />
        <Cyl p={[0.022, 0, 0]} rad={0.055} len={0.035} r={X_AXIS} m={MAT.copper} />
        <Box p={[0, 0.054, 0]} s={[0.075, 0.006, 0.018]} m={MAT.white} />
      </group>

      {/* gauge needles */}
      <group ref={pNeedle} position={[PI_X, GAUGE_Y, LZ + 0.025]} userData={DYN}>
        <Box p={[0, 0.025, 0]} s={[0.005, 0.055, 0.002]} m={MAT.needle} shadow={false} />
        <Cyl p={[0, 0, 0]} rad={0.007} len={0.004} r={Z_AXIS} m={MAT.black} shadow={false} />
      </group>
      <group ref={tNeedle} position={[TI_X, GAUGE_Y, LZ + 0.025]} userData={DYN}>
        <Box p={[0, 0.025, 0]} s={[0.005, 0.055, 0.002]} m={MAT.needle} shadow={false} />
        <Cyl p={[0, 0, 0]} rad={0.007} len={0.004} r={Z_AXIS} m={MAT.black} shadow={false} />
      </group>

      {/* HV-101 handwheel and stem (rise and turn with the valve opening) */}
      <group ref={wheel} position={[HV_X, HY + 0.3, LZ]} userData={DYN}>
        <mesh geometry={GEO.torus} material={MAT.red} rotation-x={Math.PI / 2} scale={[0.085, 0.085, 0.5]} castShadow />
        {[0, 1, 2].map((k) => (
          <group key={k} rotation-y={(k / 3) * Math.PI * 2}>
            <Box p={[0.04, 0, 0]} s={[0.08, 0.01, 0.01]} m={MAT.red} />
          </group>
        ))}
        <Cyl p={[0, -0.06, 0]} rad={0.008} len={0.13} m={MAT.steel} lo />
        <Cyl p={[0, 0, 0]} rad={0.016} len={0.02} m={MAT.darkSteel} lo />
      </group>

      <Lamps items={LAMP_ITEMS} read={readLamp} />
      <Lamps items={STACK_ITEMS} read={readStack} geometry={GEO.cyl} />
    </group>
  );
}
