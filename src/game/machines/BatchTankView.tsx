/**
 * 3D view of the batch tank rig (bay-local frame, +Z toward the aisle).
 *
 * A clear acrylic process tank on a steel skid, two feed supply tanks with
 * booster pumps and actuated fill valves, an immersion heater coil that glows,
 * a top-mounted blender, side-mounted float switches with LEDs, a thermowell
 * with a dial thermometer, the drain valve to a sump and a stack light.
 * Everything animates from bay.machine.state in useFrame.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bay } from '../../sim/bay';
import { BATCH_FEED_HEX, BATCH_FEED_RGB, BATCH_TANK, BT_OUT, type BatchTankState } from '../../sim/machines/batchTank';
import { mixColor, type RGB } from '../../sim/machines/process/liquid';
import { Box, Cyl, DYN, GEO, Gauge, Led, LiquidColumn, MAT, Merged, Motor, Overflow, PipeRun, StackLight, Stream, Valve, type V3 } from './process/parts';

/** Main tank: centre x/z, inner radius, bottom and height (m) */
const TX = 0;
const TZ = -0.75;
const R = 0.62;
const Y0 = 0.8;
const H = 1.5;
const Y1 = Y0 + H;
/** Supply tanks */
const SX = [-2.75, 2.75];
const SZ = -2.35;
const SR = 0.42;
const SY0 = 0.58;
const SH = 1.05;
/** Top of the skid deck */
const SKID_TOP = 0.12;

const feedMats = BATCH_FEED_HEX.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.25 }));
const _rgb: RGB = [0, 0, 0];

export function BatchTankView({ bay }: { bay: Bay }) {
  const st = () => bay.machine.state as BatchTankState;
  return (
    <Merged>
      <Skid />
      <MainTank st={st} />
      <Blender st={st} />
      <Heater st={st} />
      <Instruments st={st} />
      {[0, 1].map((i) => (
        <Supply key={i} i={i} st={st} />
      ))}
      <Drain st={st} />
      <StackLight
        p={[-3.35, 0.12, 0.9]}
        pole={1.55}
        read={() => {
          const s = st();
          const o = s.outputs;
          return (bay.machine.alarms.length ? 1 : 0) | (o[BT_OUT.HEATER] ? 2 : 0) | (o.some(Boolean) ? 4 : 0);
        }}
      />
    </Merged>
  );
}

type Reader = () => BatchTankState;

function Skid() {
  return (
    <group>
      <Box p={[0, 0.06, -1.05]} s={[7.4, 0.12, 4.5]} m={MAT.skid} />
      {/* safety-yellow kick edges */}
      <Box p={[0, 0.07, 1.21]} s={[7.44, 0.14, 0.04]} m={MAT.yellow} />
      <Box p={[0, 0.07, -3.31]} s={[7.44, 0.14, 0.04]} m={MAT.yellow} />
      <Box p={[-3.71, 0.07, -1.05]} s={[0.04, 0.14, 4.56]} m={MAT.yellow} />
      <Box p={[3.71, 0.07, -1.05]} s={[0.04, 0.14, 4.56]} m={MAT.yellow} />
      {/* bollards at the front corners */}
      {[-3.55, 3.55].map((x) => (
        <group key={x} position={[x, 0.12, 1.05]}>
          <Cyl p={[0, 0.45, 0]} r={0.06} h={0.9} m={MAT.yellow} cast />
          <Cyl p={[0, 0.7, 0]} r={0.062} h={0.08} m={MAT.black} />
          <Cyl p={[0, 0.5, 0]} r={0.062} h={0.08} m={MAT.black} />
        </group>
      ))}
      {/* back guard rail behind the process tank */}
      {[-1.8, -0.6, 0.6, 1.8].map((x) => (
        <Box key={x} p={[x, 0.62, -3.15]} s={[0.05, 1.0, 0.05]} m={MAT.yellow} />
      ))}
      <Box p={[0, 1.1, -3.15]} s={[3.7, 0.05, 0.05]} m={MAT.yellow} />
      <Box p={[0, 0.65, -3.15]} s={[3.7, 0.04, 0.04]} m={MAT.yellow} />
      {/* cable tray from the rig toward the I/O cabinet */}
      <group position={[2.0, 2.62, -3.05]}>
        <Box p={[0, 0, 0]} s={[3.9, 0.01, 0.3]} m={MAT.darkSteel} />
        <Box p={[0, 0.04, 0.15]} s={[3.9, 0.08, 0.01]} m={MAT.darkSteel} />
        <Box p={[0, 0.04, -0.15]} s={[3.9, 0.08, 0.01]} m={MAT.darkSteel} />
        <Box p={[0, 0.025, 0]} s={[3.8, 0.04, 0.2]} m={MAT.black} />
      </group>
      <Box p={[0.12, 1.9, -3.05]} s={[0.04, 1.5, 0.04]} m={MAT.darkSteel} />
      <Box p={[3.9, 1.9, -3.05]} s={[0.04, 1.5, 0.04]} m={MAT.darkSteel} />
    </group>
  );
}

function MainTank({ st }: { st: Reader }) {
  const legs: V3[] = [
    [-0.46, 0, -0.46],
    [0.46, 0, -0.46],
    [-0.46, 0, 0.46],
    [0.46, 0, 0.46],
  ];
  const rods = [0, 1, 2, 3].map((k) => (k * Math.PI) / 2 + Math.PI / 4);
  return (
    <group position={[TX, 0, TZ]}>
      {/* legs, braces and base ring */}
      {legs.map(([x, , z], i) => (
        <group key={i}>
          <Box p={[x, (0.12 + Y0) / 2, z]} s={[0.07, Y0 - 0.12, 0.07]} m={MAT.frame} cast />
          <Box p={[x, 0.13, z]} s={[0.16, 0.02, 0.16]} m={MAT.darkSteel} />
        </group>
      ))}
      <Box p={[0, 0.4, -0.46]} s={[0.92, 0.05, 0.05]} m={MAT.frame} />
      <Box p={[0, 0.4, 0.46]} s={[0.92, 0.05, 0.05]} m={MAT.frame} />
      <Box p={[-0.46, 0.4, 0]} s={[0.05, 0.05, 0.92]} m={MAT.frame} />
      <Box p={[0.46, 0.4, 0]} s={[0.05, 0.05, 0.92]} m={MAT.frame} />
      {/* steel bottom, flanges and lid */}
      <Cyl p={[0, Y0 - 0.04, 0]} r={R + 0.05} h={0.08} m={MAT.steel} cast />
      <Cyl p={[0, Y1 + 0.02, 0]} r={R + 0.05} h={0.05} m={MAT.steel} />
      <Cyl p={[0, Y1 + 0.06, 0]} r={R + 0.02} h={0.03} m={MAT.steel} cast />
      {/* tie rods */}
      {rods.map((a, i) => (
        <Cyl key={i} p={[Math.sin(a) * (R + 0.035), Y0 + H / 2, Math.cos(a) * (R + 0.035)]} r={0.012} h={H + 0.06} m={MAT.steel} lo />
      ))}
      {/* liquid and acrylic shell (drawn after the liquid) */}
      <LiquidColumn
        p={[0, Y0, 0]}
        radius={R - 0.012}
        maxLayers={4}
        palette={BATCH_FEED_RGB}
        scale={H / BATCH_TANK.capacityL}
        read={() => {
          const s = st();
          return { layers: s.liquid.layers, wave: s.wave, phase: s.wavePhase };
        }}
      />
      <mesh geometry={GEO.tube} material={MAT.acrylic} position={[0, Y0 + H / 2, 0]} scale={[R, H, R]} renderOrder={2} />
      {/* overfilling: liquid runs down the front-right of the shell onto the skid */}
      <Overflow
        x={0}
        z={0}
        radius={R + 0.006}
        angle={Math.PI / 3}
        brimY={Y1}
        shellBottomY={Y0}
        deckY={SKID_TOP}
        palette={BATCH_FEED_RGB}
        read={() => {
          const s = st();
          const top = s.liquid.layers[s.liquid.layers.length - 1];
          return { spilling: s.overflowing, puddle: s.spilledL / 400, comp: s.overflowing && top ? top.c : null };
        }}
      />
      {[0.5, 1.0].map((f) => (
        <mesh key={f} geometry={GEO.tube} material={MAT.steel} position={[0, Y0 + H * f, 0]} scale={[R + 0.008, 0.025, R + 0.008]} />
      ))}
      {/* inlet nozzles on the lid */}
      {[-0.33, 0.33].map((x) => (
        <Cyl key={x} p={[x, Y1 + 0.1, -0.28]} r={0.05} h={0.08} m={MAT.steel} />
      ))}
      {/* feed streams falling from the inlets onto the liquid */}
      {[0, 1].map((i) => (
        <Stream
          key={i}
          top={[i ? 0.33 : -0.33, Y1, -0.28]}
          radius={0.028}
          read={() => {
            const s = st();
            const c = BATCH_FEED_RGB[i];
            return [s.flows[i], Y0 + s.level * H, c[0], c[1], c[2]] as const;
          }}
        />
      ))}
    </group>
  );
}

function Blender({ st }: { st: Reader }) {
  const rotor = useRef<THREE.Group>(null);
  useFrame(() => {
    if (rotor.current) rotor.current.rotation.y = st().blenderAngle;
  });
  const shaftTop = Y1 + 0.16;
  // impeller blades (at shaftBot + 0.02) sit just below the level where the simulation counts them covered
  const shaftBot = Y0 + BATCH_TANK.impellerLevel * H - 0.05;
  return (
    <group position={[TX, 0, TZ]}>
      {/* bridge across the lid */}
      <Box p={[0, Y1 + 0.13, 0]} s={[2 * R + 0.12, 0.08, 0.16]} m={MAT.frame} cast />
      <Box p={[-R, Y1 + 0.09, 0]} s={[0.1, 0.06, 0.18]} m={MAT.frame} />
      <Box p={[R, Y1 + 0.09, 0]} s={[0.1, 0.06, 0.18]} m={MAT.frame} />
      {/* gearbox and motor */}
      <Box p={[0, Y1 + 0.24, 0]} s={[0.24, 0.14, 0.2]} m={MAT.motor} cast />
      <Cyl p={[0, Y1 + 0.45, 0]} r={0.11} h={0.28} m={MAT.motor} cast />
      <Cyl p={[0, Y1 + 0.61, 0]} r={0.1} h={0.05} m={MAT.darkSteel} />
      <Box p={[0.13, Y1 + 0.45, 0]} s={[0.06, 0.1, 0.1]} m={MAT.motor} />
      <group ref={rotor} userData={DYN}>
        <Cyl p={[0, (shaftTop + shaftBot) / 2, 0]} r={0.02} h={shaftTop - shaftBot} m={MAT.steel} lo />
        {/* visible coupling with a yellow mark between the lid and the gearbox */}
        <Cyl p={[0, Y1 + 0.13, 0]} r={0.035} h={0.05} m={MAT.steel} />
        <Box p={[0.035, Y1 + 0.13, 0]} s={[0.02, 0.05, 0.03]} m={MAT.yellow} />
        <Cyl p={[0, shaftBot + 0.02, 0]} r={0.05} h={0.06} m={MAT.steel} />
        {[0, 1, 2, 3].map((k) => (
          <Box key={k} p={[Math.cos((k * Math.PI) / 2) * 0.16, shaftBot + 0.02, Math.sin((k * Math.PI) / 2) * 0.16]} s={[0.22, 0.015, 0.07]} r={[0.5, -(k * Math.PI) / 2, 0]} m={MAT.steel} />
        ))}
      </group>
    </group>
  );
}

function Heater({ st }: { st: Reader }) {
  const glow = useMemo(() => new THREE.MeshStandardMaterial({ color: '#9a5a32', roughness: 0.4, metalness: 0.6, emissive: '#ff5a10', emissiveIntensity: 0 }), []);
  const lamp = useRef<THREE.Mesh>(null);
  const coil = useMemo(() => new THREE.TorusGeometry(0.4, 0.016, 8, 40), []);
  useFrame(() => {
    const s = st();
    glow.emissiveIntensity = s.heaterGlow * 1.8;
    if (lamp.current) lamp.current.material = s.outputs[BT_OUT.HEATER] ? MAT.ledAmber : MAT.ledOff;
  });
  return (
    <group position={[TX, 0, TZ]}>
      {[0.035, 0.07].map((y, i) => (
        <mesh key={i} geometry={coil} material={glow} position={[0, Y0 + y, 0]} rotation={[Math.PI / 2, 0, 0]} scale={1 - i * 0.18} />
      ))}
      {/* element legs to the side flange and the terminal head outside the tank */}
      <Box p={[-0.5, Y0 + 0.05, 0]} s={[0.24, 0.025, 0.03]} m={glow} />
      <Cyl p={[-R - 0.04, Y0 + 0.08, 0]} r={0.07} h={0.08} m={MAT.steel} axis="x" />
      <Box p={[-R - 0.15, Y0 + 0.08, 0]} s={[0.16, 0.16, 0.16]} m={MAT.darkSteel} cast />
      <mesh ref={lamp} geometry={GEO.sphere} material={MAT.ledOff} position={[-R - 0.15, Y0 + 0.12, 0.085]} scale={0.014} userData={DYN} />
      {/* conduit down to the skid */}
      <PipeRun
        pts={[
          [-R - 0.15, Y0, 0],
          [-R - 0.15, 0.2, 0],
          [-R - 0.15, 0.2, -1.6],
        ]}
        r={0.016}
        m={MAT.black}
      />
    </group>
  );
}

/** Level switches, thermostat and thermometer on the front of the tank. */
function Instruments({ st }: { st: Reader }) {
  const at = (deg: number, y: number, out = 0): V3 => {
    const a = (deg * Math.PI) / 180;
    return [Math.sin(a) * (R + out), y, Math.cos(a) * (R + out)];
  };
  const hiY = Y0 + BATCH_TANK.fullAt * H;
  const loY = Y0 + 0.035;
  return (
    <group position={[TX, 0, TZ]}>
      <FloatSwitch p={at(-28, hiY)} rotY={(-28 * Math.PI) / 180} read={() => st().full} level={() => Y0 + st().level * H - hiY} />
      <FloatSwitch p={at(-40, loY + 0.02)} rotY={(-40 * Math.PI) / 180} read={() => st().empty} level={() => Y0 + st().level * H - loY - 0.02} lowSwitch />
      {/* thermowell + thermostat (Temp_OK) */}
      <group position={at(32, Y0 + 0.32)} rotation={[0, (32 * Math.PI) / 180, 0]}>
        <Cyl p={[0, 0, -0.12]} r={0.012} h={0.3} m={MAT.steel} axis="z" lo />
        <Cyl p={[0, 0, 0.04]} r={0.03} h={0.05} m={MAT.steel} axis="z" />
        <Box p={[0, 0, 0.11]} s={[0.1, 0.12, 0.08]} m={MAT.darkSteel} cast />
        <Led p={[0.025, 0.035, 0.152]} read={() => st().tempOk} />
        <Gauge p={[0, 0.17, 0.08]} size={0.075} read={() => st().measuredC / 100} />
      </group>
    </group>
  );
}

function FloatSwitch({ p, rotY, read, level, lowSwitch = false }: { p: V3; rotY: number; read: () => boolean; level: () => number; lowSwitch?: boolean }) {
  const arm = useRef<THREE.Group>(null);
  useFrame(() => {
    // the float hangs down when dry and lifts as the surface reaches it
    const d = level();
    const lift = Math.min(1, Math.max(0, (d + 0.03) / 0.06));
    if (arm.current) arm.current.rotation.x = -0.6 + lift * 0.6;
  });
  return (
    <group position={p} rotation={[0, rotY, 0]}>
      <Cyl p={[0, 0, 0.03]} r={0.03} h={0.05} m={MAT.steel} axis="z" />
      <Box p={[0, 0, 0.085]} s={[0.06, 0.07, 0.06]} m={lowSwitch ? MAT.darkSteel : MAT.black} cast />
      <Led p={[0, 0.02, 0.117]} read={read} />
      <group ref={arm} position={[0, 0, -0.01]} userData={DYN}>
        <Cyl p={[0, 0, -0.06]} r={0.006} h={0.12} m={MAT.steel} axis="z" lo />
        <Cyl p={[0, 0, -0.13]} r={0.022} h={0.05} m={MAT.white} axis="z" />
      </group>
    </group>
  );
}

function Supply({ i, st }: { i: number; st: Reader }) {
  const x = SX[i];
  const liquid = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const s = st();
    const h = s.supply[i] * (SH - 0.04);
    if (liquid.current) {
      liquid.current.scale.set(SR - 0.015, h, SR - 0.015);
      liquid.current.position.y = SY0 + 0.02 + h / 2;
    }
  });
  const sign = i ? -1 : 1; // pump points toward the main tank
  const px = x + sign * 0.32; // pump volute x
  const riserTop = 2.62;
  const inletX = TX + (i ? 0.33 : -0.33);
  return (
    <group>
      {/* stand */}
      {[-1, 1].flatMap((a) =>
        [-1, 1].map((b) => <Box key={`${a}${b}`} p={[x + a * 0.33, (0.12 + SY0) / 2, SZ + b * 0.33]} s={[0.06, SY0 - 0.12, 0.06]} m={MAT.frame} />),
      )}
      <Box p={[x, SY0 - 0.02, SZ]} s={[0.78, 0.04, 0.78]} m={MAT.frame} cast />
      {/* translucent poly tank with the feed liquid inside */}
      <mesh ref={liquid} geometry={GEO.cyl} material={feedMats[i]} position={[x, SY0 + 0.3, SZ]} scale={[SR - 0.015, 0.5, SR - 0.015]} userData={DYN} />
      <mesh geometry={GEO.cyl} material={MAT.poly} position={[x, SY0 + SH / 2, SZ]} scale={[SR, SH, SR]} renderOrder={2} />
      <mesh geometry={GEO.tube} material={feedMats[i]} position={[x, SY0 + SH - 0.12, SZ]} scale={[SR + 0.006, 0.08, SR + 0.006]} />
      <Cyl p={[x, SY0 + SH + 0.04, SZ]} r={0.12} h={0.08} m={MAT.white} />
      <Cyl p={[x, SY0 + SH + 0.13, SZ]} r={0.03} h={0.12} m={MAT.pipe} lo />
      {/* suction line, booster pump and motor */}
      <PipeRun
        pts={[
          [x + sign * 0.2, SY0 + 0.06, SZ + 0.34],
          [px, SY0 + 0.06, SZ + 0.34],
          [px, 0.34, SZ + 0.34],
          [px, 0.34, SZ + 0.68],
        ]}
        r={0.03}
      />
      <Cyl p={[px, 0.34, SZ + 0.76]} r={0.11} h={0.09} m={MAT.darkSteel} axis="z" cast />
      <Box p={[px, 0.18, SZ + 0.88]} s={[0.24, 0.1, 0.5]} m={MAT.skid} />
      <Motor p={[px, 0.34, SZ + 1.0]} rotY={-Math.PI / 2} len={0.28} rad={0.09} read={() => st().boosterAngle[i]} />
      <Box p={[px, 0.34, SZ + 0.85]} s={[0.12, 0.12, 0.07]} m={MAT.yellow} />
      {/* discharge riser with the actuated fill valve at eye level, then over to the lid inlet */}
      <PipeRun
        pts={[
          [px, 0.44, SZ + 0.76],
          [px, riserTop, SZ + 0.76],
          [inletX, riserTop, SZ + 0.76],
          [inletX, riserTop, TZ - 0.28],
          [inletX, Y1 + 0.14, TZ - 0.28],
        ]}
        r={0.03}
      />
      <Valve p={[px, 1.35, SZ + 0.76]} axis="y" r={0.034} read={() => [st().valves[i], st().outputs[i === 0 ? BT_OUT.FILL1 : BT_OUT.FILL2]] as const} />
      {/* pipe supports */}
      <Box p={[px, 1.37, SZ + 0.62]} s={[0.04, 2.5, 0.04]} m={MAT.darkSteel} />
      <Box p={[px, riserTop - 0.05, SZ + 0.69]} s={[0.04, 0.04, 0.14]} m={MAT.darkSteel} />
    </group>
  );
}

function Drain({ st }: { st: Reader }) {
  const zEnd = 0.62;
  return (
    <group>
      <PipeRun
        pts={[
          [TX, Y0 - 0.08, TZ],
          [TX, 0.55, TZ],
          [TX, 0.55, zEnd],
          [TX, 0.42, zEnd],
        ]}
        r={0.04}
      />
      <Valve p={[TX, 0.55, -0.05]} axis="z" r={0.04} read={() => [st().valves[2], st().outputs[BT_OUT.DRAIN]] as const} />
      {/* sump with grate */}
      <Box p={[TX, 0.16, zEnd]} s={[0.7, 0.08, 0.5]} m={MAT.steel} />
      <Box p={[TX, 0.205, zEnd]} s={[0.62, 0.012, 0.42]} m={MAT.grate} />
      <Stream
        top={[TX, 0.42, zEnd]}
        radius={0.035}
        read={() => {
          const s = st();
          const bottom = s.liquid.layers[0];
          if (bottom) mixColor(bottom.c, BATCH_FEED_RGB, _rgb);
          return [s.flows[2] > 0 && s.volumeL > 0 ? Math.min(1, s.flows[2] + 0.3) : 0, 0.21, _rgb[0], _rgb[1], _rgb[2]] as const;
        }}
      />
    </group>
  );
}
