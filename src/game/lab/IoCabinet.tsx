/**
 * The bay's I/O cabinet: a floor-standing enclosure with a glass door (opens
 * with E) and the standard rack on a DIN rail - controller in slot 0 with
 * RUN / FORCE / OK / FAULT LEDs, then LX-IQ16, LX-OB16, LX-IQ16, LX-OB16,
 * LX-IF4, LX-OF2 with per-point LEDs read live from the controller's I/O.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bay } from '../../sim/bay';
import { SLOT } from '../../sim/rack';
import type { InteractTarget } from '../interaction';
import { Interactable, useOccluder } from './Interactable';
import { GeoBuilder } from './geo';
import { BAY_FURNITURE } from './layout';
import { LAB_MAT } from './materials';
import { LED_GEO } from './ControlPanel';
import { rackFaceTexture, wallSignTexture } from './textures';

const C = BAY_FURNITURE.cabinet;
const W = C.w;
const DEP = C.d;
const H = C.h;
const PLINTH = 0.1;
const PLATE_Z = -DEP / 2 + 0.035;
/** Rack geometry (cabinet-local) */
export const RACK = {
  railY: 1.3,
  modH: 0.25,
  modD: 0.13,
  x0: -0.262,
  slots: [
    { name: 'LX-L32', sub: 'CONTROLLER', w: 0.15, color: '#262b31' },
    { name: 'LX-IQ16', sub: '24V DC IN', w: 0.06, color: '#30363d' },
    { name: 'LX-OB16', sub: '24V DC OUT', w: 0.06, color: '#30363d' },
    { name: 'LX-IQ16', sub: 'SPARE IN', w: 0.06, color: '#30363d' },
    { name: 'LX-OB16', sub: 'SPARE OUT', w: 0.06, color: '#30363d' },
    { name: 'LX-IF4', sub: 'ANALOG IN', w: 0.06, color: '#2f3a44' },
    { name: 'LX-OF2', sub: 'ANALOG OUT', w: 0.06, color: '#2f3a44' },
  ],
} as const;
const FACE_Z = PLATE_Z + 0.005 + RACK.modD;
/** LED pitch scales with the module height */
const K = RACK.modH / 0.2;
/** 24 V power supply on the upper rail */
const PSU = { x: 0.2, y: 1.58 };
const TOTAL_W = RACK.slots.reduce((s, m) => s + m.w, 0);

/** x of the left edge of slot i (cabinet-local). */
function slotX(i: number): number {
  let x = RACK.x0;
  for (let k = 0; k < i; k++) x += RACK.slots[k].w;
  return x;
}

// ---------------------------------------------------------------- shared resources

let rackFaceMat: THREE.MeshStandardMaterial | null = null;
function rackFaceMaterial(): THREE.MeshStandardMaterial {
  return (rackFaceMat ??= new THREE.MeshStandardMaterial({ map: rackFaceTexture(RACK.slots.map((s) => ({ ...s })), RACK.modH), roughness: 0.6, metalness: 0.05 }));
}
let warnMat: THREE.MeshStandardMaterial | null = null;
function warningMaterial(): THREE.MeshStandardMaterial {
  return (warnMat ??= new THREE.MeshStandardMaterial({ map: wallSignTexture(['DANGER', '230 V AC', 'ISOLATE BEFORE WORK'], '#f2c200', '#141414', 256, 192), roughness: 0.6 }));
}
const PLANE = new THREE.PlaneGeometry(1, 1);
/** Invisible pick box over the whole door: the glass is one-sided and the frame is thin, so an open door could not be aimed at */
const DOOR_HIT = new THREE.BoxGeometry(W, H - PLINTH, 0.04);

let cabinetGeo: THREE.BufferGeometry | null = null;
/** Static cabinet + interior (identical for every bay, built once). */
function cabinetStatic(): THREE.BufferGeometry {
  if (cabinetGeo) return cabinetGeo;
  const g = new GeoBuilder();
  const body = '#cfd2cc';
  const t = 0.02;
  // plinth and shell (open front)
  g.box(0, PLINTH / 2, 0, W, PLINTH, DEP, '#26292d');
  g.box(0, PLINTH + (H - PLINTH) / 2, -DEP / 2 + t / 2, W, H - PLINTH, t, body);
  for (const sx of [-1, 1]) g.box(sx * (W / 2 - t / 2), PLINTH + (H - PLINTH) / 2, 0, t, H - PLINTH, DEP, body);
  g.box(0, H - t / 2, 0, W, t, DEP, body);
  g.box(0, PLINTH + t / 2, 0, W, t, DEP, body);
  // roof vent hood
  g.box(0, H + 0.02, -0.02, W * 0.6, 0.04, DEP * 0.6, '#b9bdb7');
  // mounting plate
  g.box(0, PLINTH + (H - PLINTH) / 2, PLATE_Z - 0.005, W - 0.07, H - PLINTH - 0.1, 0.01, '#eceee9');
  // wiring ducts (grey slotted trunking)
  const duct = '#8c9296';
  for (const y of [1.74, 1.06, 0.52]) {
    g.box(0, y, PLATE_Z + 0.03, W - 0.1, 0.05, 0.06, duct);
    for (let x = -W / 2 + 0.07; x < W / 2 - 0.06; x += 0.025) g.box(x, y + 0.026, PLATE_Z + 0.03, 0.004, 0.004, 0.06, '#6f7579');
  }
  for (const sx of [-1, 1]) g.box(sx * (W / 2 - 0.075), 1.09, PLATE_Z + 0.03, 0.05, 1.18, 0.06, duct);
  // DIN rails
  for (const y of [RACK.railY, PSU.y, 0.82]) g.box(0, y, PLATE_Z + 0.004, W - 0.2, 0.035, 0.008, '#b5bcc2');
  // 24 V power supply on the upper rail
  g.box(PSU.x, PSU.y, PLATE_Z + 0.005 + 0.055, 0.12, 0.12, 0.11, '#9aa2a8');
  g.box(PSU.x, PSU.y + 0.03, PLATE_Z + 0.005 + 0.111, 0.08, 0.03, 0.002, '#3a4046');
  // modules (bodies; fronts are a textured plane)
  RACK.slots.forEach((s, i) => {
    const x = slotX(i) + s.w / 2;
    g.box(x, RACK.railY, PLATE_Z + 0.005 + RACK.modD / 2, s.w - 0.002, RACK.modH, RACK.modD, s.color);
  });
  // end cap
  g.box(slotX(RACK.slots.length) + 0.006, RACK.railY, PLATE_Z + 0.005 + RACK.modD / 2, 0.012, RACK.modH * 0.96, RACK.modD * 0.96, '#1d2024');
  // circuit breakers on the upper rail
  for (let i = 0; i < 8; i++) {
    const x = -0.24 + i * 0.022;
    g.box(x, PSU.y, PLATE_Z + 0.04, 0.02, 0.085, 0.07, '#f1f1ee');
    g.box(x, PSU.y + 0.005, PLATE_Z + 0.078, 0.008, 0.02, 0.01, i < 6 ? '#1d1d1d' : '#c22');
  }
  g.box(0.03, PSU.y, PLATE_Z + 0.045, 0.09, 0.09, 0.08, '#e9e7df'); // contactor
  // terminal blocks on the lower rail
  for (let i = 0; i < 40; i++) {
    const x = -0.27 + i * 0.0136;
    const c = i % 10 === 9 ? '#d9b02a' : i % 5 === 4 ? '#2f6fd8' : '#9aa1a6';
    g.box(x, 0.82, PLATE_Z + 0.03, 0.012, 0.07, 0.05, c);
  }
  // a few field cables dropping into the bottom duct
  for (let i = 0; i < 6; i++) g.box(-0.2 + i * 0.08, 0.3, PLATE_Z + 0.03, 0.018, 0.4, 0.018, '#3a3f45');
  // conduit up to the cable tray
  g.cyl(-0.18, H + 0.9, -0.05, 0.03, 1.8, '#8e959b', 'y', 10);
  g.cyl(0.18, H + 0.9, -0.05, 0.022, 1.8, '#8e959b', 'y', 10);
  cabinetGeo = g.build();
  return cabinetGeo;
}

let doorGeo: THREE.BufferGeometry | null = null;
/** Door frame in door-local coordinates (hinge on the left edge at x = 0). */
function doorStatic(): THREE.BufferGeometry {
  if (doorGeo) return doorGeo;
  const g = new GeoBuilder();
  const c = '#c6c9c3';
  const h = H - PLINTH;
  const f = 0.05;
  g.box(W / 2, h - f / 2, 0, W, f, 0.025, c);
  g.box(W / 2, f / 2, 0, W, f, 0.025, c);
  g.box(f / 2, h / 2, 0, f, h, 0.025, c);
  g.box(W - f / 2, h / 2, 0, f, h, 0.025, c);
  // handle and hinges
  g.box(W - 0.03, h * 0.55, 0.025, 0.02, 0.16, 0.03, '#2a2d31');
  for (const y of [0.15, h - 0.15]) g.cyl(0, y, 0, 0.012, 0.08, '#8b9197', 'y', 8);
  doorGeo = g.build();
  return doorGeo;
}

// ---------------------------------------------------------------- LEDs

interface LedSpec {
  x: number;
  y: number;
  z: number;
  r: number;
  color: string;
  read: (bay: Bay, blink: boolean) => boolean;
}

function ledSpecs(): LedSpec[] {
  const out: LedSpec[] = [];
  const top = RACK.railY + RACK.modH / 2;
  const z = FACE_Z + 0.0015;
  // controller
  const cx = slotX(0);
  const cw = RACK.slots[0].w;
  const ctl: [string, string, LedSpec['read']][] = [
    ['RUN', '#33e06a', (b) => b.controller.mode === 'RUN'],
    ['FORCE', '#ffb020', (b, k) => b.controller.forcesActive || (b.controller.io.hasForces && k)],
    ['OK', '#33e06a', (b, k) => (b.controller.mode === 'FAULTED' ? k : b.controller.project !== null)],
    ['FAULT', '#ff3b30', (b, k) => b.controller.mode === 'FAULTED' && k],
  ];
  ctl.forEach(([, color, read], i) => out.push({ x: cx + cw * 0.22 + (i % 2) * cw * 0.12, y: top - 0.024 * K - Math.floor(i / 2) * 0.014 * K, z, r: 0.0038, color, read }));
  // digital modules: 2 columns x 8 rows
  const digital: { slot: number; kind: 'in' | 'out'; color: string }[] = [
    { slot: SLOT.DI, kind: 'in', color: '#ffc21a' },
    { slot: SLOT.DO, kind: 'out', color: '#ffc21a' },
    { slot: SLOT.DI_SPARE, kind: 'in', color: '#ffc21a' },
    { slot: SLOT.DO_SPARE, kind: 'out', color: '#ffc21a' },
  ];
  for (const d of digital) {
    const mx = slotX(d.slot) + RACK.slots[d.slot].w / 2;
    for (let p = 0; p < 16; p++) {
      const col = p < 8 ? -1 : 1;
      const row = p % 8;
      const bit = p;
      const slot = d.slot;
      out.push({
        x: mx + col * 0.012,
        y: top - 0.022 * K - row * 0.0092 * K,
        z,
        r: 0.0032,
        color: d.color,
        read:
          d.kind === 'in'
            ? (b) => (((b.controller.io.slot(slot)?.inputs ?? 0) >>> bit) & 1) === 1
            : (b) => (((b.controller.io.slot(slot)?.outputs ?? 0) >>> bit) & 1) === 1,
      });
    }
  }
  // analog modules: one LED per channel (signal present)
  for (const [slot, n, kind] of [
    [SLOT.AI, 4, 'in'],
    [SLOT.AO, 2, 'out'],
  ] as const) {
    const mx = slotX(slot) + RACK.slots[slot].w / 2;
    for (let ch = 0; ch < n; ch++) {
      out.push({
        x: mx - 0.012,
        y: top - 0.024 * K - ch * 0.014 * K,
        z,
        r: 0.003,
        color: '#33e06a',
        read: (b) => {
          const f = b.controller.io.slot(slot);
          const v = kind === 'in' ? f?.analogIn[ch] : f?.analogOut[ch];
          return (v ?? 0) > 0.05;
        },
      });
    }
  }
  // module OK LEDs (green while a project is bound)
  for (let s = 1; s < RACK.slots.length; s++) {
    const mx = slotX(s) + RACK.slots[s].w / 2;
    out.push({ x: mx, y: top - 0.009 * K, z, r: 0.0028, color: '#33e06a', read: (b) => b.controller.project !== null });
  }
  // power supply DC OK
  out.push({ x: PSU.x + 0.03, y: PSU.y + 0.03, z: PLATE_Z + 0.005 + 0.113, r: 0.0035, color: '#33e06a', read: () => true });
  // cabinet light strip (always on)
  out.push({ x: 0, y: H - 0.045, z: -0.02, r: 0.012, color: '#fff4dc', read: () => true });
  return out;
}

function RackLeds({ bay }: { bay: Bay }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const specs = useMemo(() => ledSpecs(), []);
  const colors = useMemo(() => specs.map((s) => ({ on: new THREE.Color(s.color), off: new THREE.Color(s.color).multiplyScalar(0.09) })), [specs]);
  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    specs.forEach((s, i) => {
      o.position.set(s.x, s.y, s.z);
      // the cabinet light is a long flat strip
      if (i === specs.length - 1) o.scale.set(W * 0.38, 0.006, 0.006);
      else o.scale.set(s.r, s.r, s.r * 0.5);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, colors[i].off);
    });
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
  }, [specs, colors]);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const blink = Math.floor(clock.elapsedTime * 2.5) % 2 === 0;
    for (let i = 0; i < specs.length; i++) m.setColorAt(i, specs[i].read(bay, blink) ? colors[i].on : colors[i].off);
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[LED_GEO, LAB_MAT.led(), specs.length]} frustumCulled={false} />;
}

// ---------------------------------------------------------------- component

export function IoCabinet({ bay }: { bay: Bay }) {
  const door = useRef<THREE.Group>(null);
  const shell = useRef<THREE.Mesh>(null);
  useOccluder(shell);
  const state = useRef({ open: false, angle: 0 });
  const target = useMemo<InteractTarget>(
    () => ({
      get label() {
        return state.current.open ? 'Close I/O cabinet door' : `Open I/O cabinet door (${bay.id.replace('bay', 'Bay ')} rack)`;
      },
      onPress() {
        state.current.open = !state.current.open;
      },
    }),
    [bay],
  );
  useFrame((_, dt) => {
    const s = state.current;
    const goal = s.open ? -1.75 : 0;
    s.angle += (goal - s.angle) * Math.min(1, dt * 6);
    if (door.current) door.current.rotation.y = s.angle;
  });
  return (
    <group position={[C.x, 0, C.z]}>
      <mesh ref={shell} geometry={cabinetStatic()} material={LAB_MAT.painted()} castShadow receiveShadow />
      <mesh geometry={PLANE} material={rackFaceMaterial()} position={[RACK.x0 + TOTAL_W / 2, RACK.railY, FACE_Z]} scale={[TOTAL_W, RACK.modH, 1]} />
      <RackLeds bay={bay} />
      <Interactable target={target}>
        <group ref={door} position={[-W / 2, PLINTH, DEP / 2 + 0.013]}>
          <mesh geometry={doorStatic()} material={LAB_MAT.painted()} />
          <mesh geometry={PLANE} material={LAB_MAT.glass()} position={[W / 2, (H - PLINTH) / 2, 0.002]} scale={[W - 0.1, H - PLINTH - 0.1, 1]} />
          <mesh geometry={PLANE} material={warningMaterial()} position={[W / 2, H - PLINTH - 0.14, 0.014]} scale={[0.16, 0.12, 1]} />
          <mesh geometry={DOOR_HIT} visible={false} userData={{ hitBox: true }} position={[W / 2, (H - PLINTH) / 2, 0]} />
        </group>
      </Interactable>
    </group>
  );
}
