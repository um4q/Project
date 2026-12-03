/**
 * 3D view of the ink colour run (bay-local frame, +Z toward the aisle).
 *
 * Seven pigment day tanks on a rack along the back, each with its dosing pump
 * (motor turns and its LED lights while the PMP output is on) discharging into
 * a common header that drops into a translucent mixing tank. Pigments pour in
 * as coloured layers; the disperser blade blends them into one ink colour.
 * A radar level transmitter (LT1) with a local bar graph, the actuated drain
 * valve to the sump and a stack light complete the rig.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bay } from '../../sim/bay';
import { INK_OUT, INK_RUN, PIGMENTS, PIGMENT_RGB, inkColor, type InkRunState } from '../../sim/machines/inkRun';
import type { RGB } from '../../sim/machines/process/liquid';
import { Box, Cyl, DYN, GEO, LiquidColumn, MAT, Merged, Overflow, PipeRun, StackLight, Stream, Valve, type V3 } from './process/parts';

/** Mixing tank: centre, inner radius, bottom, height (brim) */
const TX = 2.3;
const TZ = -0.85;
const R = 0.7;
const Y0 = 0.42;
const H = INK_RUN.brimM;
const Y1 = Y0 + H;
/** Pigment rack */
const PX = (i: number) => -3.2 + i * 0.7;
const PZ = -2.6;
const PR = 0.25;
const PY0 = 0.62;
const PH = 0.8;
/** Pump row and header */
const PUMP_Z = -1.95;
const PUMP_Y = 0.28;
const HEADER_Y = 1.1;
const HEADER_Z = -1.95;
const RISER_X = 1.3;
const INLET: V3 = [TX - 0.36, Y1, TZ - 0.22];

const pigmentMats = PIGMENTS.map((p) => new THREE.MeshStandardMaterial({ color: p.hex, roughness: 0.3, metalness: 0.05 }));
const _rgb: RGB = [0, 0, 0];
const _frac = new Float64Array(7);

type Reader = () => InkRunState;

export function InkRunView({ bay }: { bay: Bay }) {
  const st: Reader = () => bay.machine.state as InkRunState;
  return (
    <Merged>
      <Skid />
      <PigmentRack st={st} />
      <MixingTank st={st} />
      <Disperser st={st} />
      <LevelTransmitter st={st} />
      <DrainLine st={st} />
      <StackLight
        p={[-3.35, 0.12, 0.9]}
        pole={1.55}
        read={() => {
          const o = st().outputs;
          let pumps = false;
          for (let i = 0; i < 7; i++) pumps ||= o[i];
          return (bay.machine.alarms.length ? 1 : 0) | (pumps ? 2 : 0) | (o.some(Boolean) ? 4 : 0);
        }}
      />
    </Merged>
  );
}

function Skid() {
  return (
    <group>
      <Box p={[0, 0.06, -1.05]} s={[7.4, 0.12, 4.5]} m={MAT.skid} />
      <Box p={[0, 0.07, 1.21]} s={[7.44, 0.14, 0.04]} m={MAT.yellow} />
      <Box p={[0, 0.07, -3.31]} s={[7.44, 0.14, 0.04]} m={MAT.yellow} />
      <Box p={[-3.71, 0.07, -1.05]} s={[0.04, 0.14, 4.56]} m={MAT.yellow} />
      <Box p={[3.71, 0.07, -1.05]} s={[0.04, 0.14, 4.56]} m={MAT.yellow} />
      {[-3.55, 3.55].map((x) => (
        <group key={x} position={[x, 0.12, 1.05]}>
          <Cyl p={[0, 0.45, 0]} r={0.06} h={0.9} m={MAT.yellow} cast />
          <Cyl p={[0, 0.7, 0]} r={0.062} h={0.08} m={MAT.black} />
          <Cyl p={[0, 0.5, 0]} r={0.062} h={0.08} m={MAT.black} />
        </group>
      ))}
      {/* guard rail in front of the pump row */}
      {[-3.45, -2.05, -0.65, 0.75].map((x) => (
        <Box key={x} p={[x, 0.6, -1.45]} s={[0.05, 0.96, 0.05]} m={MAT.yellow} />
      ))}
      <Box p={[-1.35, 1.06, -1.45]} s={[4.25, 0.05, 0.05]} m={MAT.yellow} />
      <Box p={[-1.35, 0.62, -1.45]} s={[4.25, 0.04, 0.04]} m={MAT.yellow} />
      <Box p={[-1.35, 0.17, -1.45]} s={[4.25, 0.1, 0.012]} m={MAT.yellow} />
    </group>
  );
}

function PigmentRack({ st }: { st: Reader }) {
  const x0 = PX(0) - 0.35;
  const x1 = PX(6) + 0.35;
  return (
    <group>
      {/* rack: platform on legs */}
      <Box p={[(x0 + x1) / 2, PY0 - 0.025, PZ]} s={[x1 - x0, 0.05, 0.62]} m={MAT.frame} cast />
      {[x0 + 0.04, (x0 + x1) / 2, x1 - 0.04].flatMap((x) =>
        [-0.27, 0.27].map((dz) => <Box key={`${x}${dz}`} p={[x, (0.12 + PY0) / 2, PZ + dz]} s={[0.06, PY0 - 0.12, 0.06]} m={MAT.frame} />),
      )}
      {/* header along the pump row, riser and run to the mixing tank lid */}
      <PipeRun
        pts={[
          [PX(0), HEADER_Y, HEADER_Z],
          [RISER_X, HEADER_Y, HEADER_Z],
          [RISER_X, Y1 + 0.24, HEADER_Z],
          [INLET[0], Y1 + 0.24, HEADER_Z],
          [INLET[0], Y1 + 0.24, INLET[2]],
          [INLET[0], Y1 + 0.08, INLET[2]],
        ]}
        r={0.035}
      />
      <Box p={[RISER_X, 0.7, HEADER_Z - 0.1]} s={[0.05, 1.2, 0.05]} m={MAT.darkSteel} />
      <Box p={[RISER_X, Y1 + 0.24, HEADER_Z - 0.06]} s={[0.05, 0.05, 0.12]} m={MAT.darkSteel} />
      <Box p={[RISER_X, (1.3 + Y1 + 0.2) / 2, HEADER_Z - 0.1]} s={[0.05, Y1 + 0.2 - 1.3, 0.05]} m={MAT.darkSteel} />
      {PIGMENTS.map((_, i) => (
        <PigmentUnit key={i} i={i} st={st} />
      ))}
    </group>
  );
}

function PigmentUnit({ i, st }: { i: number; st: Reader }) {
  const x = PX(i);
  const liquid = useRef<THREE.Mesh>(null);
  const shaft = useRef<THREE.Group>(null);
  const led = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const s = st();
    const h = s.pigmentLevel[i] * (PH - 0.04);
    if (liquid.current) {
      liquid.current.scale.set(PR - 0.012, h, PR - 0.012);
      liquid.current.position.y = PY0 + 0.02 + h / 2;
    }
    if (shaft.current) shaft.current.rotation.z = s.pumpAngle[i];
    if (led.current) led.current.material = s.outputs[i] ? MAT.ledGreen : MAT.ledOff;
  });
  return (
    <group>
      {/* day tank */}
      <mesh ref={liquid} geometry={GEO.cyl} material={pigmentMats[i]} position={[x, PY0 + 0.3, PZ]} scale={[PR - 0.012, 0.5, PR - 0.012]} userData={DYN} />
      <mesh geometry={GEO.cyl} material={MAT.poly} position={[x, PY0 + PH / 2, PZ]} scale={[PR, PH, PR]} renderOrder={2} />
      <mesh geometry={GEO.tube} material={pigmentMats[i]} position={[x, PY0 + PH - 0.1, PZ]} scale={[PR + 0.006, 0.07, PR + 0.006]} />
      <mesh geometry={GEO.cyl} material={pigmentMats[i]} position={[x, PY0 + PH + 0.03, PZ]} scale={[0.09, 0.06, 0.09]} />
      {/* suction line and pump head */}
      <PipeRun
        pts={[
          [x, PY0 + 0.04, PZ + PR - 0.02],
          [x, PY0 + 0.04, PZ + 0.38],
          [x, PUMP_Y, PZ + 0.38],
          [x, PUMP_Y, PUMP_Z - 0.08],
        ]}
        r={0.022}
      />
      <Cyl p={[x, PUMP_Y, PUMP_Z]} r={0.075} h={0.09} m={MAT.darkSteel} axis="z" cast />
      {/* motor (axis along +Z toward the aisle) with a coupling that turns */}
      <Box p={[x, 0.15, PUMP_Z + 0.25]} s={[0.18, 0.06, 0.42]} m={MAT.skid} />
      <Cyl p={[x, PUMP_Y, PUMP_Z + 0.31]} r={0.075} h={0.24} m={MAT.motor} axis="z" cast />
      <Cyl p={[x, PUMP_Y, PUMP_Z + 0.45]} r={0.07} h={0.04} m={MAT.darkSteel} axis="z" />
      <Box p={[x, PUMP_Y + 0.095, PUMP_Z + 0.3]} s={[0.07, 0.05, 0.07]} m={pigmentMats[i]} />
      <mesh ref={led} geometry={GEO.sphere} material={MAT.ledOff} position={[x, PUMP_Y + 0.125, PUMP_Z + 0.3]} scale={0.013} userData={DYN} />
      <group ref={shaft} position={[x, PUMP_Y, PUMP_Z + 0.1]} userData={DYN}>
        <Cyl p={[0, 0, 0]} r={0.03} h={0.08} m={MAT.steel} axis="z" />
        <Box p={[0, 0.025, 0]} s={[0.02, 0.02, 0.08]} m={MAT.yellow} />
      </group>
      {/* discharge riser into the header */}
      <PipeRun
        pts={[
          [x, PUMP_Y + 0.07, PUMP_Z],
          [x, HEADER_Y, HEADER_Z],
        ]}
        r={0.02}
      />
      <Cyl p={[x, 0.75, PUMP_Z]} r={0.032} h={0.07} m={MAT.valveBody} />
    </group>
  );
}

function MixingTank({ st }: { st: Reader }) {
  return (
    <group position={[TX, 0, TZ]}>
      {/* skirt and steel bottom */}
      <mesh geometry={GEO.tube} material={MAT.darkSteel} position={[0, (0.12 + Y0) / 2, 0]} scale={[R - 0.05, Y0 - 0.12, R - 0.05]} castShadow />
      <Cyl p={[0, Y0 - 0.03, 0]} r={R + 0.05} h={0.06} m={MAT.steel} cast />
      <Cyl p={[0, Y1 + 0.02, 0]} r={R + 0.05} h={0.05} m={MAT.steel} />
      <Cyl p={[0, Y1 + 0.055, 0]} r={R + 0.02} h={0.025} m={MAT.steel} cast />
      {[0, 1, 2, 3, 4, 5].map((k) => {
        const a = (k * Math.PI) / 3 + Math.PI / 6;
        return <Cyl key={k} p={[Math.sin(a) * (R + 0.035), Y0 + H / 2, Math.cos(a) * (R + 0.035)]} r={0.012} h={H + 0.06} m={MAT.steel} lo />;
      })}
      {/* graduation bands every 0.5 m */}
      {[0.5, 1.0, 1.5, 2.0].map((h) => (
        <mesh key={h} geometry={GEO.tube} material={MAT.steel} position={[0, Y0 + h, 0]} scale={[R + 0.006, 0.012, R + 0.006]} />
      ))}
      <LiquidColumn
        p={[0, Y0, 0]}
        radius={R - 0.012}
        maxLayers={6}
        palette={PIGMENT_RGB}
        scale={1}
        read={() => {
          const s = st();
          return { layers: s.liquid.layers, wave: s.wave, phase: s.wavePhase };
        }}
      />
      <mesh geometry={GEO.tube} material={MAT.acrylic} position={[0, Y0 + H / 2, 0]} scale={[R, H, R]} renderOrder={2} />
      {/* overfilling: ink runs down the front-left of the shell onto the skid */}
      <Overflow
        x={0}
        z={0}
        radius={R + 0.006}
        angle={-0.9}
        brimY={Y1}
        shellBottomY={Y0}
        deckY={0.12}
        palette={PIGMENT_RGB}
        read={() => {
          const s = st();
          const top = s.liquid.layers[s.liquid.layers.length - 1];
          return { spilling: s.overflowing, puddle: s.spilledM / 0.25, comp: s.overflowing && top ? top.c : null };
        }}
      />
      <Cyl p={[INLET[0] - TX, Y1 + 0.09, INLET[2] - TZ]} r={0.05} h={0.08} m={MAT.steel} />
      <Stream
        top={[INLET[0] - TX, Y1, INLET[2] - TZ]}
        radius={0.03}
        read={() => {
          const s = st();
          let flow = 0;
          for (let i = 0; i < 7; i++) {
            _frac[i] = s.pumpSpeed[i];
            flow += s.pumpSpeed[i];
          }
          if (flow > 0) inkColor(_frac, _rgb);
          return [Math.min(1, flow), Y0 + s.levelM, _rgb[0], _rgb[1], _rgb[2]] as const;
        }}
      />
    </group>
  );
}

/** High-speed disperser: motor on a bridge, shaft and a toothed disc near the bottom. */
function Disperser({ st }: { st: Reader }) {
  const rotor = useRef<THREE.Group>(null);
  useFrame(() => {
    if (rotor.current) rotor.current.rotation.y = st().blenderAngle;
  });
  const top = Y1 + 0.12;
  const disc = Y0 + INK_RUN.impellerM - 0.04;
  const teeth = useMemo(() => Array.from({ length: 12 }, (_, k) => (k * Math.PI * 2) / 12), []);
  return (
    <group position={[TX, 0, TZ]}>
      <Box p={[0, Y1 + 0.1, 0]} s={[2 * R + 0.12, 0.06, 0.16]} m={MAT.frame} cast />
      <Box p={[-R, Y1 + 0.07, 0]} s={[0.1, 0.04, 0.18]} m={MAT.frame} />
      <Box p={[R, Y1 + 0.07, 0]} s={[0.1, 0.04, 0.18]} m={MAT.frame} />
      <Box p={[0, Y1 + 0.18, 0]} s={[0.22, 0.1, 0.2]} m={MAT.motor} cast />
      <Cyl p={[0, Y1 + 0.32, 0]} r={0.1} h={0.18} m={MAT.motor} cast />
      <Cyl p={[0, Y1 + 0.425, 0]} r={0.09} h={0.03} m={MAT.darkSteel} />
      <group ref={rotor} userData={DYN}>
        <Cyl p={[0, (top + disc) / 2, 0]} r={0.022} h={top - disc} m={MAT.steel} lo />
        <Cyl p={[0, Y1 + 0.1, 0]} r={0.034} h={0.04} m={MAT.steel} />
        <Cyl p={[0, disc, 0]} r={0.2} h={0.012} m={MAT.steel} />
        {teeth.map((a, k) => (
          <Box key={k} p={[Math.cos(a) * 0.2, disc + (k % 2 ? 0.012 : -0.012), Math.sin(a) * 0.2]} s={[0.03, 0.022, 0.03]} r={[0, -a, 0]} m={MAT.steel} />
        ))}
      </group>
    </group>
  );
}

/** Radar LT1 on the lid plus a local bar-graph indicator on a post at the front of the tank. */
function LevelTransmitter({ st }: { st: Reader }) {
  const bar = useRef<THREE.Mesh>(null);
  const BAR_H = 1.0;
  useFrame(() => {
    const v = Math.min(1, Math.max(0, st().lt1 / INK_RUN.spanM));
    const b = bar.current;
    if (b) {
      b.visible = v > 0.002;
      b.scale.set(0.035, BAR_H * v, 0.01);
      b.position.y = 0.75 + (BAR_H * v) / 2;
    }
  });
  const lx = TX + 0.36;
  const lz = TZ + 0.3;
  const px = TX + R + 0.32;
  const pz = TZ - 0.3;
  return (
    <group>
      {/* radar transmitter on the lid */}
      <Cyl p={[lx, Y1 + 0.1, lz]} r={0.05} h={0.06} m={MAT.steel} />
      <Cyl p={[lx, Y1 + 0.19, lz]} r={0.065} h={0.12} m={MAT.white} cast />
      <Box p={[lx, Y1 + 0.19, lz + 0.07]} s={[0.06, 0.05, 0.01]} m={MAT.black} />
      {/* local indicator: 0..2 m bar graph */}
      <group position={[px, 0, pz]}>
        <Box p={[0, 0.7, -0.03]} s={[0.05, 1.16, 0.05]} m={MAT.darkSteel} />
        <Box p={[0, 1.25, 0]} s={[0.1, 1.14, 0.04]} m={MAT.black} />
        <group position={[0, 0, 0.021]} userData={DYN}>
          <mesh ref={bar} geometry={GEO.box} material={MAT.ledGreen} position={[0, 0.75, 0]} scale={[0.035, 0.001, 0.01]} visible={false} />
        </group>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <Box key={f} p={[0.032, 0.75 + f * BAR_H, 0.022]} s={[0.025, 0.006, 0.004]} m={MAT.white} />
        ))}
      </group>
    </group>
  );
}

function DrainLine({ st }: { st: Reader }) {
  const y = Y0 + 0.06;
  const zEnd = 0.62;
  return (
    <group>
      <PipeRun
        pts={[
          [TX, y, TZ + R - 0.05],
          [TX, y, zEnd],
          [TX, 0.32, zEnd],
        ]}
        r={0.04}
      />
      <Valve p={[TX, y, TZ + R + 0.32]} axis="z" r={0.04} read={() => [st().drainValve, st().outputs[INK_OUT.DRAIN]] as const} />
      <Box p={[TX, 0.16, zEnd]} s={[0.7, 0.08, 0.5]} m={MAT.steel} />
      <Box p={[TX, 0.205, zEnd]} s={[0.62, 0.012, 0.42]} m={MAT.grate} />
      <Stream
        top={[TX, 0.32, zEnd]}
        radius={0.035}
        read={() => {
          const s = st();
          const bottom = s.liquid.layers[0];
          if (bottom) inkColor(bottom.c, _rgb);
          return [s.outflow > 0 && s.levelM > 0 ? Math.min(1, s.outflow + 0.3) : 0, 0.21, _rgb[0], _rgb[1], _rgb[2]] as const;
        }}
      />
    </group>
  );
}
