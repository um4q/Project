/**
 * 3D view of the three-motor panel (bay frame, metres, +Z toward the aisle):
 * a steel test bench with three foot-mounted motors, each station angled
 * toward the player so both the motor and its load show. M1 drives a guarded
 * axial fan, M2 a line shaft through a V-belt and
 * M3 a heavy flywheel. A starter enclosure with a clear door stands at the
 * right end: three contactors (their armatures pull in), overload relays and
 * the safety relay, with a stack light on top. Run lamps on each station
 * follow the contactors.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bay } from '../../sim/bay';
import { THREE_MOTOR, type ThreeMotorState } from '../../sim/machines/threeMotor';
import { Box, Cyl, DYN, GEO, LENS, Label, Lamps, MAT, StackLightBody, StaticBatch, stackLightLamps, type LampSpec, type V3 } from './discrete/kit';

const TOP = 0.82; // bench top
const BZ0 = -1.95;
const BZ1 = -0.45;
const BX = 2.7;
/** Station centres (bay frame) and their yaw toward the player */
const STATIONS = [-1.8, 0, 1.8];
const SZ = -1.2;
const YAW = 0.75;
/** Station-local frame: motor shaft axis height, motor body and load positions along the shaft (local z) */
const AXIS_Y = TOP + 0.03 + 0.28;
const MOTOR_Z = -0.27;
const LOAD_Z = 0.17;

/** Station-local point -> bay frame. */
function stationToBay(i: number, [x, y, z]: V3): V3 {
  const c = Math.cos(YAW);
  const s = Math.sin(YAW);
  return [STATIONS[i] + x * c + z * s, y, SZ - x * s + z * c];
}
const M2_DRIVEN_DY = 0.55;
const M2_R1 = 0.06;
const M2_R2 = 0.16;

/** Starter enclosure (free-standing at the right end of the bench) */
const ENC = { x: 3.3, z: -1.55, w: 0.8, h: 1.0, d: 0.28, y0: 0.6 };

const Z_AXIS: V3 = [Math.PI / 2, 0, 0];

// ------------------------------------------------------------------ static parts

function Bench() {
  const zc = (BZ0 + BZ1) / 2;
  const d = BZ1 - BZ0;
  const legs: V3[] = [];
  for (const x of [-BX + 0.06, 0, BX - 0.06]) for (const z of [BZ0 + 0.06, BZ1 - 0.06]) legs.push([x, (TOP - 0.04) / 2, z]);
  return (
    <>
      <Box p={[0, TOP - 0.02, zc]} s={[BX * 2, 0.04, d]} m={MAT.benchTop} />
      <Box p={[0, TOP - 0.09, BZ1 - 0.03]} s={[BX * 2 - 0.02, 0.1, 0.05]} m={MAT.frame} />
      <Box p={[0, TOP - 0.09, BZ0 + 0.03]} s={[BX * 2 - 0.02, 0.1, 0.05]} m={MAT.frame} />
      {legs.map((p, i) => (
        <group key={i}>
          <Box p={p} s={[0.07, TOP - 0.04, 0.07]} m={MAT.frame} />
          <Cyl p={[p[0], 0.012, p[2]]} rad={0.04} len={0.024} m={MAT.rubber} lo />
        </group>
      ))}
      <Box p={[0, 0.18, zc]} s={[BX * 2 - 0.12, 0.03, d - 0.12]} m={MAT.benchTop} />
      {/* safety-yellow kick plate and floor tape around the bench */}
      <Box p={[0, 0.07, BZ1 - 0.01]} s={[BX * 2 - 0.1, 0.1, 0.012]} m={MAT.yellow} />
      {[
        [0, 0.002, BZ1 + 0.5, BX * 2 + 1.0, 0.06],
        [0, 0.002, BZ0 - 0.4, BX * 2 + 1.0, 0.06],
      ].map(([x, y, z, w, dd], i) => (
        <Box key={i} p={[x, y, z]} s={[w, 0.004, dd]} m={MAT.yellow} shadow={false} />
      ))}
      <Box p={[-BX - 0.5, 0.002, (BZ0 - 0.4 + BZ1 + 0.5) / 2]} s={[0.06, 0.004, BZ1 - BZ0 + 0.9]} m={MAT.yellow} shadow={false} />
    </>
  );
}

/** Foot-mounted motor, shaft toward +Z, at station x. */
function Motor({ x }: { x: number }) {
  const len = 0.32;
  const r = 0.12;
  const fins = useMemo(() => Array.from({ length: 12 }, (_, k) => (k / 12) * Math.PI * 2), []);
  return (
    <group position={[x, AXIS_Y, MOTOR_Z]}>
      {/* riser and feet */}
      <Box p={[0, -AXIS_Y + TOP + 0.03 + 0.07, 0]} s={[0.34, 0.14, 0.4]} m={MAT.darkSteel} />
      <Box p={[0.09, -r - 0.02, 0]} s={[0.06, 0.05, 0.3]} m={MAT.motor} />
      <Box p={[-0.09, -r - 0.02, 0]} s={[0.06, 0.05, 0.3]} m={MAT.motor} />
      <Box p={[0, -r - 0.045, 0]} s={[0.28, 0.012, 0.32]} m={MAT.motor} />
      {/* frame, fins, end shields, fan cowl, terminal box */}
      <Cyl p={[0, 0, 0]} rad={r} len={len} r={Z_AXIS} m={MAT.motor} />
      {fins.map((a, k) => (
        <group key={k} rotation-z={a}>
          <Box p={[0, r + 0.008, 0]} s={[0.01, 0.018, len - 0.04]} m={MAT.motor} />
        </group>
      ))}
      <Cyl p={[0, 0, len / 2 + 0.012]} rad={r * 0.97} len={0.024} r={Z_AXIS} m={MAT.darkSteel} />
      <Cyl p={[0, 0, -len / 2 - 0.045]} rad={r * 0.95} len={0.09} r={Z_AXIS} m={MAT.darkSteel} />
      <Cyl p={[0, 0, -len / 2 - 0.092]} rad={r * 0.8} len={0.006} r={Z_AXIS} m={MAT.black} />
      <Box p={[0, r + 0.05, 0.02]} s={[0.12, 0.08, 0.13]} m={MAT.motor} />
      <Box p={[0.065, r + 0.04, 0.02]} s={[0.012, 0.03, 0.04]} m={MAT.black} />
      {/* shaft */}
      <Cyl p={[0, 0, (len / 2 + LOAD_Z - MOTOR_Z) / 2]} rad={0.018} len={LOAD_Z - MOTOR_Z - len / 2} r={Z_AXIS} m={MAT.steel} lo />
      {/* nameplate */}
      <Box p={[r + 0.003, 0.02, 0.02]} s={[0.004, 0.05, 0.09]} m={MAT.steel} />
    </group>
  );
}

function FanGuard({ x }: { x: number }) {
  const R = 0.28;
  return (
    <group position={[x, AXIS_Y, LOAD_Z]}>
      <mesh geometry={GEO.torus} material={MAT.yellow} position={[0, 0, -0.05]} scale={R} castShadow />
      <mesh geometry={GEO.torus} material={MAT.yellow} position={[0, 0, 0.05]} scale={R} castShadow />
      <mesh geometry={GEO.torus} material={MAT.yellow} position={[0, 0, 0.05]} scale={R * 0.55} />
      {[0, 1, 2, 3, 4, 5].map((k) => (
        <group key={k} rotation-z={(k / 6) * Math.PI * 2}>
          <Box p={[0, R / 2, 0.05]} s={[0.008, R, 0.008]} m={MAT.yellow} />
        </group>
      ))}
      {[0, 1, 2, 3].map((k) => (
        <group key={`b${k}`} rotation-z={(k / 4) * Math.PI * 2 + Math.PI / 4}>
          <Box p={[0, R, 0]} s={[0.012, 0.012, 0.1]} m={MAT.yellow} />
        </group>
      ))}
      {/* foot */}
      <Box p={[0, -R - 0.01, 0]} s={[0.22, 0.03, 0.14]} m={MAT.yellow} />
    </group>
  );
}

function BeltStand({ x }: { x: number }) {
  const yTop = AXIS_Y + M2_DRIVEN_DY;
  const h = yTop - TOP;
  return (
    <group position={[x, 0, 0]}>
      {/* two posts and a cross beam carrying the driven shaft's bearing */}
      <Box p={[-0.24, TOP + h / 2, LOAD_Z - 0.1]} s={[0.05, h + 0.06, 0.05]} m={MAT.frame} />
      <Box p={[0.24, TOP + h / 2, LOAD_Z - 0.1]} s={[0.05, h + 0.06, 0.05]} m={MAT.frame} />
      <Box p={[0, yTop + 0.03, LOAD_Z - 0.1]} s={[0.53, 0.05, 0.06]} m={MAT.frame} />
      <Box p={[0, yTop, LOAD_Z - 0.1]} s={[0.09, 0.07, 0.07]} m={MAT.darkSteel} />
      <Cyl p={[0, yTop, LOAD_Z - 0.06]} rad={0.022} len={0.16} r={Z_AXIS} m={MAT.steel} lo />
      {/* yellow belt guard back plate */}
      <Box p={[0, AXIS_Y + M2_DRIVEN_DY / 2, LOAD_Z - 0.055]} s={[0.42, M2_DRIVEN_DY + 0.36, 0.01]} m={MAT.yellow} />
      {/* belt: straight runs between the pulleys */}
      {[-1, 1].map((s) => {
        const a: V3 = [s * (M2_R1 + 0.004), AXIS_Y, LOAD_Z];
        const b: V3 = [s * (M2_R2 + 0.004), AXIS_Y + M2_DRIVEN_DY, LOAD_Z];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        return <Box key={s} p={[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, LOAD_Z]} s={[0.012, Math.hypot(dx, dy), 0.03]} r={[0, 0, -Math.atan2(dx, dy)]} m={MAT.rubber} />;
      })}
      <mesh geometry={GEO.torus} material={MAT.rubber} position={[0, AXIS_Y, LOAD_Z]} scale={[M2_R1 + 0.006, M2_R1 + 0.006, 0.25]} />
      <mesh geometry={GEO.torus} material={MAT.rubber} position={[0, AXIS_Y + M2_DRIVEN_DY, LOAD_Z]} scale={[M2_R2 + 0.006, M2_R2 + 0.006, 0.25]} />
    </group>
  );
}

function FlywheelGuard({ x }: { x: number }) {
  const R = 0.29;
  return (
    <group position={[x, AXIS_Y, LOAD_Z]}>
      <mesh geometry={GEO.torus} material={MAT.yellow} position={[0, 0, -0.06]} scale={R} />
      <mesh geometry={GEO.torus} material={MAT.yellow} position={[0, 0, 0.06]} scale={R} />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((k) => (
        <group key={k} rotation-z={(k / 8) * Math.PI * 2}>
          <Box p={[0, R, 0]} s={[0.012, 0.012, 0.13]} m={MAT.yellow} />
        </group>
      ))}
      {/* pedestal bearing in front of the flywheel */}
      <Box p={[0, -(AXIS_Y - TOP) / 2 - 0.02, 0.1]} s={[0.07, AXIS_Y - TOP - 0.04, 0.05]} m={MAT.darkSteel} />
      <Cyl p={[0, 0, 0.1]} rad={0.04} len={0.05} r={Z_AXIS} m={MAT.darkSteel} />
      <Box p={[0, -(AXIS_Y - TOP) + 0.02, 0.1]} s={[0.18, 0.02, 0.1]} m={MAT.darkSteel} />
    </group>
  );
}

/** Static parts of one station, in the station-local frame. */
function Station({ i }: { i: number }) {
  return (
    <>
      <Box p={[0, TOP + 0.015, 0]} s={[0.95, 0.03, 0.9]} m={MAT.darkSteel} />
      <Motor x={0} />
      {i === 0 && <FanGuard x={0} />}
      {i === 1 && <BeltStand x={0} />}
      {i === 2 && <FlywheelGuard x={0} />}
      {/* run lamp on its post, junction box */}
      <Box p={[RUN_LAMP[0], TOP + 0.03 + 0.17, RUN_LAMP[2]]} s={[0.03, 0.34, 0.03]} m={MAT.darkSteel} />
      <Box p={[RUN_LAMP[0], TOP + 0.03 + 0.36, RUN_LAMP[2]]} s={[0.09, 0.07, 0.07]} m={MAT.grey} />
      <Cyl p={[RUN_LAMP[0], TOP + 0.03 + 0.41, RUN_LAMP[2]]} rad={0.035} len={0.02} m={MAT.black} />
      <Label text={`M${i + 1}`} p={[-0.3, TOP + 0.075, 0.43]} w={0.2} bg="#f2c200" />
    </>
  );
}

/** Run lamp position in the station frame. */
const RUN_LAMP: V3 = [0.4, TOP + 0.03 + 0.44, 0.33];

function Enclosure() {
  const { x, z, w, h, d, y0 } = ENC;
  const yc = y0 + h / 2;
  return (
    <>
      {/* legs */}
      {[-1, 1].map((s) => (
        <Box key={s} p={[x + s * (w / 2 - 0.04), y0 / 2, z - d / 2 + 0.04]} s={[0.05, y0, 0.05]} m={MAT.darkSteel} />
      ))}
      {/* cabinet shell (open front), back plate, DIN rails */}
      <Box p={[x, yc, z - d / 2]} s={[w, h, 0.02]} m={MAT.grey} />
      <Box p={[x - w / 2, yc, z]} s={[0.02, h, d]} m={MAT.grey} />
      <Box p={[x + w / 2, yc, z]} s={[0.02, h, d]} m={MAT.grey} />
      <Box p={[x, y0 + h, z]} s={[w + 0.02, 0.02, d]} m={MAT.grey} />
      <Box p={[x, y0, z]} s={[w + 0.02, 0.02, d]} m={MAT.grey} />
      <Box p={[x, yc, z - d / 2 + 0.02]} s={[w - 0.06, h - 0.06, 0.012]} m={MAT.white} />
      {[0.72, 0.42].map((f) => (
        <Box key={f} p={[x, y0 + h * f, z - d / 2 + 0.035]} s={[w - 0.1, 0.03, 0.012]} m={MAT.steel} />
      ))}
      {/* wiring duct */}
      <Box p={[x, y0 + h * 0.88, z - d / 2 + 0.05]} s={[w - 0.1, 0.05, 0.05]} m={MAT.grey} />
      <Box p={[x, y0 + h * 0.15, z - d / 2 + 0.05]} s={[w - 0.1, 0.05, 0.05]} m={MAT.grey} />
      {/* contactor bodies (armature flags are animated), overload relays below */}
      {[0, 1, 2].map((k) => {
        const cx = x - 0.24 + k * 0.17;
        return (
          <group key={k}>
            <Box p={[cx, y0 + h * 0.72, z - d / 2 + 0.085]} s={[0.1, 0.13, 0.1]} m={MAT.darkSteel} />
            <Box p={[cx, y0 + h * 0.72 + 0.05, z - d / 2 + 0.137]} s={[0.08, 0.02, 0.004]} m={MAT.white} />
            <Box p={[cx, y0 + h * 0.42, z - d / 2 + 0.075]} s={[0.1, 0.1, 0.08]} m={MAT.grey} />
            <Box p={[cx, y0 + h * 0.42, z - d / 2 + 0.117]} s={[0.03, 0.03, 0.006]} m={MAT.red} />
          </group>
        );
      })}
      {/* safety relay (yellow housing) */}
      <Box p={[x + 0.27, y0 + h * 0.72, z - d / 2 + 0.085]} s={[0.07, 0.13, 0.1]} m={MAT.yellow} />
      {/* main isolator on the side */}
      <Box p={[x + w / 2 + 0.03, yc, z]} s={[0.04, 0.12, 0.12]} m={MAT.yellow} />
      <Box p={[x + w / 2 + 0.06, yc, z]} s={[0.03, 0.03, 0.1]} m={MAT.red} />
      <Label text="MCC-1" p={[x, y0 + h + 0.045, z + d / 2 - 0.02]} w={0.22} />
    </>
  );
}

/** Clear polycarbonate door of the starter enclosure (transparent: drawn on its own). */
function EnclosureDoor() {
  const { x, z, w, h, d, y0 } = ENC;
  return (
    <>
      <Box p={[x, y0 + h / 2, z + d / 2]} s={[w - 0.02, h - 0.02, 0.008]} m={MAT.acrylic} shadow={false} />
      <Box p={[x + w / 2 - 0.05, y0 + h / 2, z + d / 2 + 0.02]} s={[0.025, 0.12, 0.03]} m={MAT.black} />
    </>
  );
}

// ------------------------------------------------------------------ lamps

const LAMP_ITEMS: LampSpec[] = [
  // run lamps per station
  ...STATIONS.map((_, i): LampSpec => ({ p: stationToBay(i, RUN_LAMP), c: LENS.green, r: 0.03 })),
  // contactor coil LEDs
  ...[0, 1, 2].map((k): LampSpec => ({ p: [ENC.x - 0.24 + k * 0.17 + 0.03, ENC.y0 + ENC.h * 0.72 - 0.045, ENC.z - ENC.d / 2 + 0.137], c: LENS.green, r: 0.008 })),
  // safety relay: healthy (green), E-stop (red)
  { p: [ENC.x + 0.27, ENC.y0 + ENC.h * 0.72 + 0.03, ENC.z - ENC.d / 2 + 0.137], c: LENS.green, r: 0.008 },
  { p: [ENC.x + 0.27, ENC.y0 + ENC.h * 0.72, ENC.z - ENC.d / 2 + 0.137], c: LENS.red, r: 0.008 },
];

const STACK_BASE: V3 = [ENC.x - 0.28, ENC.y0 + ENC.h + 0.04, ENC.z];
const STACK_ITEMS = stackLightLamps(STACK_BASE, [LENS.green, LENS.amber, LENS.red]);

// ------------------------------------------------------------------ view

export function ThreeMotorView({ bay }: { bay: Bay }) {
  const fan = useRef<THREE.Group>(null);
  const p1 = useRef<THREE.Group>(null);
  const p2 = useRef<THREE.Group>(null);
  const fly = useRef<THREE.Group>(null);
  const flags = useRef<(THREE.Mesh | null)[]>([]);
  const st = () => bay.machine.state as ThreeMotorState;

  useFrame(() => {
    const m = st().motors;
    if (fan.current) fan.current.rotation.z = -m[0].angle;
    if (p1.current) p1.current.rotation.z = -m[1].angle;
    if (p2.current) p2.current.rotation.z = -m[1].angle / THREE_MOTOR.beltRatio;
    if (fly.current) fly.current.rotation.z = -m[2].angle;
    for (let k = 0; k < 3; k++) {
      const f = flags.current[k];
      if (f) f.position.z = ENC.z - ENC.d / 2 + (m[k].contactor ? 0.13 : 0.142);
    }
  });

  const readLamp = (i: number) => {
    const s = st();
    if (i < 3) return s.motors[i].contactor;
    if (i < 6) return s.motors[i - 3].cmd && s.safetyOk;
    if (i === 6) return s.safetyOk;
    return s.estop;
  };
  const readStack = (i: number) => {
    const s = st();
    if (i === 0) return s.motors.some((m) => m.contactor);
    if (i === 1) return s.motors.some((m) => (m.contactor && m.speed < 0.95) || (!m.contactor && m.speed > 0.02));
    return s.estop;
  };

  const frame = (i: number) => ({ position: [STATIONS[i], 0, SZ] as V3, 'rotation-y': YAW });
  return (
    <group>
      <StaticBatch>
        <Bench />
        {STATIONS.map((_, i) => (
          <group key={i} {...frame(i)}>
            <Station i={i} />
          </group>
        ))}
        <Enclosure />
        <EnclosureDoor />
        <StackLightBody base={STACK_BASE} n={3} pole={0.04} />
      </StaticBatch>

      {/* M1 fan: hub + 5 pitched blades */}
      <group {...frame(0)}>
        <group ref={fan} position={[0, AXIS_Y, LOAD_Z]} userData={DYN}>
          <Cyl p={[0, 0, 0]} rad={0.05} len={0.07} r={Z_AXIS} m={MAT.darkSteel} />
          <Cyl p={[0, 0, 0.04]} rad={0.03} len={0.02} r={Z_AXIS} m={MAT.white} />
          {[0, 1, 2, 3, 4].map((k) => (
            <group key={k} rotation-z={(k / 5) * Math.PI * 2}>
              <Box p={[0, 0.15, 0]} s={[0.09, 0.2, 0.008]} r={[0, 0.45, 0]} m={k === 0 ? MAT.red : MAT.grey} />
            </group>
          ))}
        </group>
      </group>

      {/* M2: motor pulley and driven pulley with spokes and a white mark */}
      <group {...frame(1)}>
        <group ref={p1} position={[0, AXIS_Y, LOAD_Z]} userData={DYN}>
          <Cyl p={[0, 0, 0]} rad={M2_R1} len={0.04} r={Z_AXIS} m={MAT.darkSteel} />
          <Box p={[0, M2_R1 * 0.6, 0.022]} s={[0.012, 0.03, 0.004]} m={MAT.white} />
        </group>
        <group ref={p2} position={[0, AXIS_Y + M2_DRIVEN_DY, LOAD_Z]} userData={DYN}>
          <mesh geometry={GEO.torus} material={MAT.darkSteel} scale={[M2_R2 - 0.012, M2_R2 - 0.012, 0.35]} />
          <Cyl p={[0, 0, 0]} rad={0.035} len={0.05} r={Z_AXIS} m={MAT.darkSteel} />
          {[0, 1, 2, 3, 4].map((k) => (
            <group key={k} rotation-z={(k / 5) * Math.PI * 2}>
              <Box p={[0, M2_R2 / 2, 0]} s={[0.018, M2_R2 - 0.02, 0.014]} m={k === 0 ? MAT.white : MAT.darkSteel} />
            </group>
          ))}
        </group>
      </group>

      {/* M3 flywheel: rim, web, hub, painted stripe */}
      <group {...frame(2)}>
        <group ref={fly} position={[0, AXIS_Y, LOAD_Z]} userData={DYN}>
          <Cyl p={[0, 0, 0]} rad={0.24} len={0.06} r={Z_AXIS} m={MAT.darkSteel} />
          <Cyl p={[0, 0, 0.004]} rad={0.2} len={0.06} r={Z_AXIS} m={MAT.steel} />
          <Cyl p={[0, 0, 0.01]} rad={0.05} len={0.07} r={Z_AXIS} m={MAT.darkSteel} />
          <Box p={[0, 0.12, 0.035]} s={[0.03, 0.15, 0.004]} m={MAT.white} />
          <Box p={[0, -0.12, 0.035]} s={[0.03, 0.15, 0.004]} m={MAT.red} />
        </group>
      </group>

      {/* contactor armature flags */}
      {[0, 1, 2].map((k) => (
        <mesh
          key={k}
          ref={(el) => {
            flags.current[k] = el;
          }}
          geometry={GEO.box}
          material={MAT.black}
          position={[ENC.x - 0.24 + k * 0.17, ENC.y0 + ENC.h * 0.72, ENC.z - ENC.d / 2 + 0.142]}
          scale={[0.05, 0.04, 0.02]}
          userData={DYN}
        />
      ))}

      <Lamps items={LAMP_ITEMS} read={readLamp} />
      <Lamps items={STACK_ITEMS} read={readStack} geometry={GEO.cyl} />
    </group>
  );
}
