/**
 * Static geometry of the Bytronic rig in the bay-local frame (see BYT in the
 * simulation). Everything here is merged per material; moving parts live in
 * BytronicView.
 */
import * as THREE from 'three';
import { BYT, CHUTE_TILT, PART, BYT_IN, BYT_OUT, bytronicDef } from '../../../sim/machines/bytronic';
import { ioTags } from '../../../sim/rack';
import { Kit, type V3 } from './kit';
import { MAT } from './materials';

const { chain, belt, bench } = BYT;
const TOP = BYT.benchTop;

/** Pusher body geometry shared by the static build and the view */
export const SORT_BODY = { z0: -1.62, z1: -1.42, y: chain.y + 0.025 };
export const REJECT_BODY = { z0: -1.1, z1: -0.9, y: belt.y + 0.027 };
export const GAUGE_BEAM_Y = 1.33;
export const CHUTE_MID = {
  y: (BYT.chuteMouth.y + BYT.chuteGate.y) / 2,
  z: (BYT.chuteMouth.z + BYT.chuteGate.z) / 2,
  len: Math.hypot(BYT.chuteGate.z - BYT.chuteMouth.z, BYT.chuteMouth.y - BYT.chuteGate.y),
};
export const CAM_AXIS: V3 = [BYT.sortX + 0.05, BYT.chuteGate.y + 0.012, BYT.chuteGate.z + 0.005];
export const SLIDE = {
  a: [BYT.slideX, chain.y, chain.z + 0.05] as V3,
  b: [BYT.slideX, belt.y, belt.z - 0.03] as V3,
};
export const STACK_Y = { green: 1.49, amber: 1.555, red: 1.62 };
/** LVDT amplifier display on the gauge bridge front post (screen face centre) */
export const GAUGE_DISPLAY = { x: BYT.gaugeX, y: 1.2, z: belt.z + 0.2535 };
/** Nameplate on the front rail of the bench */
export const NAMEPLATE = { x: -1.375, y: 0.69, z: bench.z1 - 0.07 + 0.0225, w: 0.56, h: 0.06 };

/** One line of a station sign: a wired I/O point (tag and address), or plain text. */
export interface SignLine {
  text: string;
  /** I/O address printed after the tag, e.g. 'Local:1:I.Data.0' */
  addr?: string;
  /** What is wired to the point, printed when the project has no tag for it, e.g. 'Reject return' */
  device?: string;
  /** The project has no tag for this point: `text` names the device and is printed dimmed */
  noTag?: boolean;
}

export interface StationSign {
  x: number;
  /** Plate width (m) */
  w: number;
  title: string;
  lines: SignLine[];
}

/** Address of each point of the machine's I/O sheet on the bay's rack (by its I/O sheet tag name). */
const ADDRESS = new Map(ioTags(bytronicDef).map((t) => [t.name, t.alias ?? '']));
const io = (tag: string, device: string): SignLine => ({ text: tag, addr: ADDRESS.get(tag), device });
const note = (text: string): SignLine => ({ text });

/**
 * Station signs on the bench front rail, under the station they name: the
 * wired I/O points with their addresses. The tag printed for a point is the
 * one the bay's project uses (see signLines); the names here are the
 * machine's I/O sheet names (BytronicsMc_1's for points it uses).
 */
export const STATION_SIGNS: StationSign[] = [
  { x: -1.9, w: 0.42, title: 'ASSEMBLED', lines: [note('Peg + ring falls off'), note('the belt end into'), note('the green bin')] },
  {
    x: -0.75,
    w: 0.62,
    title: 'REJECT',
    lines: [io('REJECT_AREA_DETECT', 'Reject sensor'), io('REJECT_SOLENOID', 'Reject solenoid'), io('Reject_Sol_Return', 'Reject return'), note('Pusher in line with the sensor')],
  },
  {
    x: 0.25,
    w: 0.62,
    title: 'GAUGE',
    lines: [io('Gauge_Area_Detect', 'Gauge sensor'), io('Gauge_Head_Sol', 'Gauge solenoid'), io('Gauge_Head', 'Gauge head'), note('0-5 V = 30-35 mm')],
  },
  {
    x: 0.98,
    w: 0.6,
    title: 'ASSEMBLY CHECK',
    lines: [io('RING_ASSEMBLED', 'Ring sensor'), note('  OFF = ring on the peg'), io('ASSEMBLY_DETECT', 'Assembly beam'), note('  OFF = beam broken')],
  },
  {
    x: 1.62,
    w: 0.66,
    title: 'SORT / RING CHUTE (6)',
    lines: [
      io('CHAIN_PEG_DETECT', 'Chain peg sensor'),
      io('SORT_AREA_DETECT', 'Sort sensor'),
      io('SORTING_SOLENOID', 'Sort solenoid'),
      io('Sort_Sol_Return', 'Sort return'),
      io('RING_DISPENSING_SOLENOID', 'Ring dispenser'),
      io('ASSEMBLY_HOPPER_FULL', 'Hopper sensor'),
    ],
  },
  {
    x: 2.22,
    w: 0.5,
    title: 'CONVEYORS',
    lines: [io('CHAIN_CONVEYOR', 'Chain motor'), io('BELT_CONVEYOR', 'Belt motor'), io('BELT_PEG_DETECT', 'Belt peg sensor'), note('Unsorted rings: overflow tray')],
  },
];

/**
 * A sign's lines for a project (see aliasesByAddress): each wired point shows
 * the tag the project aliases to its address, or "<device> (no tag)" when the
 * project has none, so the sign never names a tag the program does not have.
 */
export function signLines(sign: StationSign, aliases: ReadonlyMap<string, string>): SignLine[] {
  return sign.lines.map((l) => {
    if (!l.addr) return l;
    const tag = aliases.get(l.addr.toLowerCase());
    return tag ? { ...l, text: tag } : { ...l, text: `${l.device ?? l.text} (no tag)`, noTag: true };
  });
}
/** Sign plate height and placement: hangs under the front edge of the bench top, clear of the trim and in front of the legs */
export const SIGN = { h: 0.25, y: TOP - 0.18, z: bench.z1 - 0.006 };

export interface LedDef {
  pos: V3;
  color: string;
  kind: 'in' | 'out';
  point: number;
}

/** Sensor and valve LEDs: amber for sensors, red for reed switches, yellow-green for valve coils. */
export const LEDS: LedDef[] = [];
const led = (pos: V3, kind: 'in' | 'out', point: number, color = '#ffb000') => LEDS.push({ pos, kind, point, color });

type Facing = 'down' | '-z' | '+z';

/** Rotation that turns a sensor built pointing down (body up +Y) to the given facing. */
function facingRot(f: Facing): [number, number, number] {
  if (f === '-z') return [Math.PI / 2, 0, 0]; // body extends toward +Z, face looks -Z
  if (f === '+z') return [-Math.PI / 2, 0, 0];
  return [0, 0, 0];
}

/** Local offset (body up +Y) rotated to the facing. */
function orient(f: Facing, dx: number, dy: number, dz: number): V3 {
  if (f === '-z') return [dx, -dz, dy];
  if (f === '+z') return [dx, dz, -dy];
  return [dx, dy, dz];
}

/** Barrel proximity sensor (inductive / capacitive): face at `face`, LED at the back end. */
function prox(k: Kit, face: V3, f: Facing, point: number): void {
  const [rx, ry, rz] = facingRot(f);
  const at = (dy: number) => {
    const o = orient(f, 0, dy, 0);
    return [face[0] + o[0], face[1] + o[1], face[2] + o[2]] as const;
  };
  const c1 = at(0.028);
  k.add('sensor', new THREE.CylinderGeometry(0.012, 0.012, 0.056, 14), c1[0], c1[1], c1[2], rx, ry, rz);
  const c2 = at(0.004);
  k.add('pom', new THREE.CylinderGeometry(0.0115, 0.0115, 0.008, 14), c2[0], c2[1], c2[2], rx, ry, rz);
  const n1 = at(0.04);
  k.add('steel', new THREE.CylinderGeometry(0.0145, 0.0145, 0.006, 6), n1[0], n1[1], n1[2], rx, ry, rz);
  const c3 = at(0.065);
  k.add('black', new THREE.CylinderGeometry(0.009, 0.011, 0.018, 10), c3[0], c3[1], c3[2], rx, ry, rz);
  const l = at(0.057);
  // LED on the side that faces the aisle (front) or up
  const side = orient(f, 0, 0, f === '-z' ? -0.011 : 0.011);
  led([l[0] + side[0], l[1] + side[1], l[2] + side[2]], 'in', point);
}

/** Rectangular photo sensor (diffuse / thru-beam half): face at `face`. */
function photo(k: Kit, face: V3, f: Facing, point: number | null, ledPoint = point): void {
  const [rx, ry, rz] = facingRot(f);
  const c = orient(f, 0, 0.018, 0);
  k.add('pom', new THREE.BoxGeometry(0.022, 0.036, 0.03), face[0] + c[0], face[1] + c[1], face[2] + c[2], rx, ry, rz);
  const lens = orient(f, 0, 0.0005, 0);
  k.add('black', new THREE.BoxGeometry(0.016, 0.002, 0.016), face[0] + lens[0], face[1] + lens[1], face[2] + lens[2], rx, ry, rz);
  if (ledPoint !== null) {
    const l = orient(f, 0, 0.03, f === '-z' ? -0.016 : 0.016);
    led([face[0] + l[0], face[1] + l[1], face[2] + l[2]], 'in', ledPoint);
  }
}

export function buildRig(): { meshes: THREE.Mesh[]; leds: LedDef[] } {
  LEDS.length = 0;
  const k = new Kit();
  buildBench(k);
  buildChain(k);
  buildMagazine(k);
  buildSort(k);
  buildChute(k);
  buildSlide(k);
  buildBelt(k);
  buildStations(k);
  buildPneumatics(k);
  buildBins(k);
  buildStack(k);
  const meshes = k.build(MAT, (key) => key !== 'tube' && key !== 'screen' && key !== 'white');
  return { meshes, leds: LEDS.slice() };
}

// ---------------------------------------------------------------------------- bench

function buildBench(k: Kit): void {
  const cx = (bench.x0 + bench.x1) / 2;
  const cz = (bench.z0 + bench.z1) / 2;
  const w = bench.x1 - bench.x0;
  const d = bench.z1 - bench.z0;
  k.box('top', w, 0.04, d, cx, TOP - 0.02, cz);
  // safety-yellow edge trim
  k.box('yellow', w + 0.03, 0.05, 0.015, cx, TOP - 0.022, bench.z1 + 0.0075);
  k.box('yellow', w + 0.03, 0.05, 0.015, cx, TOP - 0.022, bench.z0 - 0.0075);
  k.box('yellow', 0.015, 0.05, d, bench.x0 - 0.0075, TOP - 0.022, cz);
  k.box('yellow', 0.015, 0.05, d, bench.x1 + 0.0075, TOP - 0.022, cz);
  // frame
  const legH = TOP - 0.04;
  for (const x of [bench.x0 + 0.07, cx, bench.x1 - 0.07])
    for (const z of [bench.z0 + 0.07, bench.z1 - 0.07]) {
      k.box('dark', 0.06, legH, 0.06, x, legH / 2, z);
      k.cyl('black', 0.035, 0.02, x, 0.01, z);
    }
  for (const z of [bench.z0 + 0.07, bench.z1 - 0.07]) {
    k.box('dark', w - 0.1, 0.06, 0.04, cx, TOP - 0.07, z);
    k.box('dark', w - 0.1, 0.04, 0.04, cx, 0.18, z);
  }
  k.box('dark', w - 0.14, 0.025, d - 0.12, cx, 0.2125, cz);
  // cable trunking and junction box along the back edge
  k.box('binGrey', w - 0.4, 0.05, 0.05, cx + 0.1, TOP + 0.025, bench.z0 + 0.04);
  k.box('binGrey', 0.3, 0.22, 0.09, 0.35, TOP + 0.11, bench.z0 + 0.06);
  k.box('white', 0.12, 0.04, 0.002, 0.35, TOP + 0.17, bench.z0 + 0.106);
}

// ---------------------------------------------------------------------------- chain conveyor

function buildChain(k: Kit): void {
  const len = chain.x1 - chain.x0;
  const cx = (chain.x0 + chain.x1) / 2;
  const z = chain.z;
  // side profiles
  for (const s of [-1, 1]) k.box('alu', len + 0.1, 0.07, 0.018, cx, chain.y - 0.04, z + s * 0.057);
  // end plates
  for (const x of [chain.x0 - 0.05, chain.x1 + 0.05]) k.box('alu', 0.012, 0.07, 0.132, x, chain.y - 0.04, z);
  // low guide rails (gaps at the sort pusher and the chute mouth)
  const guide = (x0: number, x1: number, zz: number) => k.box('alu', x1 - x0, 0.012, 0.004, (x0 + x1) / 2, chain.y + 0.026, zz);
  guide(chain.x0 - 0.02, BYT.sortX - 0.065, z - 0.052);
  guide(BYT.sortX + 0.065, chain.x1 - 0.02, z - 0.052);
  guide(chain.x0 - 0.02, BYT.sortX - 0.065, z + 0.052);
  guide(BYT.sortX + 0.065, BYT.pegExitX - 0.06, z + 0.052);
  for (const x of [chain.x0 + 0.2, 0.6, 1.25, 1.85]) {
    k.box('alu', 0.012, 0.03, 0.006, x, chain.y + 0.01, z - 0.058);
    k.box('alu', 0.012, 0.03, 0.006, x, chain.y + 0.01, z + 0.058);
  }
  // peg deflector at the chain end (rings pass under it)
  k.box('alu', 0.004, 0.03, 0.14, BYT.pegExitX, chain.y + 0.037, z, 0, Math.PI / 4, 0);
  k.box('alu', 0.03, 0.012, 0.012, BYT.pegExitX - 0.04, chain.y + 0.046, z - 0.06);
  // stands
  for (const x of [chain.x0 + 0.15, 0.65, 1.85]) {
    const h = chain.y - 0.075 - TOP;
    k.box('dark', 0.04, h, 0.04, x, TOP + h / 2, z);
    k.box('dark', 0.12, 0.01, 0.1, x, TOP + 0.005, z);
    k.box('dark', 0.03, 0.03, 0.14, x, chain.y - 0.075 - 0.015, z);
  }
  // gear motor at the drive end (behind the chain)
  const mx = chain.x1;
  k.box('motor', 0.1, 0.1, 0.07, mx, chain.y - 0.045, z - 0.11);
  k.cyl('motor', 0.045, 0.15, mx, chain.y - 0.045, z - 0.22, 'z', 18);
  k.cyl('black', 0.046, 0.03, mx, chain.y - 0.045, z - 0.31, 'z', 18);
  k.box('motor', 0.05, 0.035, 0.06, mx, chain.y + 0.02, z - 0.22);
  k.box('dark', 0.14, 0.012, 0.18, mx, chain.y - 0.1, z - 0.2);
}

// ---------------------------------------------------------------------------- magazine

function buildMagazine(k: Kit): void {
  const x = BYT.emitX;
  const z = chain.z;
  k.cyl('alu', 0.056, 0.025, x, chain.y + 0.085, z, 'y', 20);
  k.cyl('alu', 0.054, 0.014, x, 1.665, z, 'y', 20);
  const pz = z - 0.17;
  k.bar('dark', [x, TOP, pz], [x, 1.62, pz], 0.035);
  k.box('dark', 0.1, 0.01, 0.1, x, TOP + 0.005, pz);
  for (const y of [chain.y + 0.09, 1.56]) {
    k.bar('dark', [x, y, pz], [x, y, z - 0.055], 0.025);
    k.cyl('dark', 0.06, 0.02, x, y, z, 'y', 20);
  }
  // escapement block under the tube
  k.box('pom', 0.03, 0.03, 0.05, x + 0.07, chain.y + 0.085, z - 0.05);
}

// ---------------------------------------------------------------------------- sort station

function buildSort(k: Kit): void {
  const x = BYT.sortX;
  const { z0, z1, y } = SORT_BODY;
  k.box('alu', 0.05, 0.05, z1 - z0, x, y, (z0 + z1) / 2);
  k.box('dark', 0.056, 0.056, 0.016, x, y, z0 + 0.008);
  k.box('dark', 0.056, 0.056, 0.016, x, y, z1 - 0.008);
  k.box('black', 0.012, 0.008, 0.03, x + 0.026, y + 0.01, z0 + 0.04);
  led([x + 0.033, y + 0.01, z0 + 0.04], 'in', BYT_IN.sortReturn, '#ff3b30');
  // yellow mounting bracket and post
  k.box('yellow', 0.12, 0.012, 0.24, x, y - 0.031, (z0 + z1) / 2);
  const ph = y - 0.037 - TOP;
  k.box('yellow', 0.04, ph, 0.04, x, TOP + ph / 2, z0 + 0.06);
  k.box('yellow', 0.12, 0.01, 0.12, x, TOP + 0.005, z0 + 0.06);
  // sensor gantry: post behind the chain, arm over the chain, bar along X
  const px = BYT.indX;
  const pz = chain.z - 0.17;
  const gy = 1.41;
  k.bar('dark', [px, TOP, pz], [px, gy + 0.015, pz], 0.03);
  k.box('dark', 0.1, 0.01, 0.1, px, TOP + 0.005, pz);
  k.bar('dark', [px, gy, pz], [px, gy, chain.z], 0.025);
  k.bar('dark', [px, gy, chain.z], [BYT.sortSensorX + 0.012, gy, chain.z], 0.025);
  // inductive chain peg detect, looking down just above peg height
  const faceY = chain.y + PART.pegH + 0.008;
  prox(k, [BYT.indX, faceY, chain.z], 'down', BYT_IN.chainPeg);
  k.bar('steel', [BYT.indX, faceY + 0.074, chain.z], [BYT.indX, gy, chain.z], 0.008);
  // diffuse IR sort area sensor
  photo(k, [BYT.sortSensorX, chain.y + PART.pegH + 0.04, chain.z], 'down', BYT_IN.sortArea);
  k.bar('steel', [BYT.sortSensorX, chain.y + PART.pegH + 0.076, chain.z], [BYT.sortSensorX, gy, chain.z], 0.008);
}

// ---------------------------------------------------------------------------- chute + hopper

function buildChute(k: Kit): void {
  const x = BYT.sortX;
  const len = CHUTE_MID.len + 0.05;
  const t = CHUTE_TILT;
  // local frame: Z along the chute (down toward the belt), Y the floor normal
  const loc = (lx: number, ly: number, lz: number): V3 => [x + lx, CHUTE_MID.y + ly * Math.cos(t) - lz * Math.sin(t), CHUTE_MID.z + ly * Math.sin(t) + lz * Math.cos(t)];
  const p0 = loc(0, -0.003, 0.0);
  k.box('alu', 0.09, 0.006, len, p0[0], p0[1], p0[2], t, 0, 0);
  for (const s of [-1, 1]) {
    const p = loc(s * 0.0475, 0.016, 0);
    k.box('alu', 0.005, 0.038, len, p[0], p[1], p[2], t, 0, 0);
  }
  // legs to the bench
  for (const lz of [-0.12, 0.13]) {
    const p = loc(0, -0.006, lz);
    k.bar('dark', [x + 0.06, TOP, p[2]], [x + 0.06, p[1], p[2]], 0.02);
    k.bar('dark', [x + 0.06, p[1] - 0.01, p[2]], [x + 0.045, p[1] - 0.01, p[2]], 0.015);
  }
  // cam escapement: rotary solenoid body beside the gate + disc
  const [cxx, cyy, czz] = CAM_AXIS;
  k.box('black', 0.045, 0.05, 0.05, cxx + 0.035, cyy, czz);
  k.cyl('alu', 0.022, 0.01, cxx + 0.007, cyy, czz, 'x', 18);
  led([cxx + 0.035, cyy + 0.03, czz + 0.012], 'out', BYT_OUT.dispense, '#ffd000');
  // hopper cheeks over the belt
  const hy = BYT.hopper.y;
  for (const s of [-1, 1]) k.box('alu', 0.1, 0.045, 0.006, x, hy + 0.01, belt.z + s * 0.044);
  k.box('alu', 0.006, 0.02, 0.094, x - 0.05, hy + 0.025, belt.z);
  k.bar('dark', [x + 0.06, hy + 0.035, belt.z - 0.044], [x + 0.06, hy + 0.035, -0.9], 0.012);
  // hopper full sensor (front)
  photo(k, [x, hy + 0.008, belt.z + 0.06], '-z', BYT_IN.hopperFull);
  k.bar('dark', [x, hy - 0.025, belt.z + 0.075], [x, belt.y - 0.005, belt.z + 0.075], 0.012);
}

// ---------------------------------------------------------------------------- transfer slide + recirculation tray

function buildSlide(k: Kit): void {
  const [ax, ay, az] = SLIDE.a;
  const [, by, bz] = SLIDE.b;
  const t = Math.atan2(ay - by, bz - az);
  const len = Math.hypot(bz - az, ay - by) + 0.04;
  const my = (ay + by) / 2;
  const mz = (az + bz) / 2;
  const loc = (lx: number, ly: number, lz: number): V3 => [ax + lx, my + ly * Math.cos(t) - lz * Math.sin(t), mz + ly * Math.sin(t) + lz * Math.cos(t)];
  const f = loc(0, -0.003, 0);
  k.box('alu', 0.075, 0.005, len, f[0], f[1], f[2], t, 0, 0);
  for (const s of [-1, 1]) {
    const p = loc(s * 0.04, 0.025, 0);
    k.box('alu', 0.004, 0.05, len, p[0], p[1], p[2], t, 0, 0);
  }
  const leg = loc(0, -0.006, -0.05);
  k.bar('dark', [ax + 0.05, TOP, leg[2]], [ax + 0.05, leg[1], leg[2]], 0.02);
  k.bar('dark', [ax + 0.05, leg[1] - 0.01, leg[2]], [ax + 0.035, leg[1] - 0.01, leg[2]], 0.015);
}

// ---------------------------------------------------------------------------- belt conveyor

function buildBelt(k: Kit): void {
  const len = belt.x0 - belt.x1;
  const cx = (belt.x0 + belt.x1) / 2;
  const z = belt.z;
  for (const s of [-1, 1]) k.box('alu', len + 0.1, 0.08, 0.02, cx, belt.y - 0.045, z + s * 0.081);
  for (const x of [belt.x0 + 0.05, belt.x1 - 0.05]) k.box('alu', 0.012, 0.08, 0.182, x, belt.y - 0.045, z);
  // under-belt slider bed
  k.box('dark', len, 0.01, 0.14, cx, belt.y - 0.016, z);
  // legs and feet
  for (const x of [2.0, 0.85, -0.3, -1.5]) {
    const h = belt.y - 0.085 - TOP;
    k.box('dark', 0.04, h, 0.16, x, TOP + h / 2, z);
    k.box('dark', 0.1, 0.01, 0.2, x, TOP + 0.005, z);
  }
  // guide rails (gaps at the hopper and the reject station)
  const guide = (x0: number, x1: number, zz: number) => k.box('alu', x1 - x0, 0.014, 0.004, (x0 + x1) / 2, belt.y + 0.035, zz);
  const gz = 0.068;
  guide(belt.x1 + 0.02, BYT.rejectX - 0.08, z - gz);
  guide(BYT.rejectX + 0.08, BYT.sortX - 0.07, z - gz);
  guide(BYT.sortX + 0.07, BYT.slideX - 0.05, z - gz);
  guide(belt.x1 + 0.02, BYT.rejectX - 0.08, z + gz);
  guide(BYT.rejectX + 0.08, BYT.sortX - 0.07, z + gz);
  guide(BYT.sortX + 0.07, belt.x0 - 0.02, z + gz);
  for (const x of [-1.3, -0.3, 0.6, 1.3, 1.95])
    for (const s of [-1, 1]) k.box('alu', 0.01, 0.04, 0.012, x, belt.y + 0.02, z + s * (gz + 0.008));
  // gear motor at the discharge end (behind the belt)
  const mx = belt.x1 + 0.02;
  k.box('motor', 0.1, 0.1, 0.07, mx, belt.y - 0.04, z - 0.13);
  k.cyl('motor', 0.045, 0.15, mx, belt.y - 0.04, z - 0.24, 'z', 18);
  k.cyl('black', 0.046, 0.03, mx, belt.y - 0.04, z - 0.33, 'z', 18);
  k.box('motor', 0.05, 0.035, 0.06, mx, belt.y + 0.025, z - 0.24);
}

// ---------------------------------------------------------------------------- belt stations

function buildStations(k: Kit): void {
  const z = belt.z;
  const sy = belt.y + 0.04;
  // belt peg detect (front, diffuse)
  photo(k, [BYT.beltPegX, sy, z + 0.09], '-z', BYT_IN.beltPeg);
  k.bar('dark', [BYT.beltPegX, belt.y - 0.005, z + 0.105], [BYT.beltPegX, sy - 0.012, z + 0.105], 0.012);

  // assembly check: capacitive ring sensor (low, sees the ring round the peg's foot), then the fibre thru-beam pair
  const cx = BYT.capX;
  prox(k, [cx, belt.y + 0.009, z + 0.09], '-z', BYT_IN.ringAssembled);
  k.bar('dark', [cx, belt.y - 0.005, z + 0.155], [cx, belt.y + 0.009, z + 0.155], 0.014);
  const ax = BYT.asmX;
  const by = belt.y + 0.045;
  photo(k, [ax, by, z - 0.105], '+z', null);
  photo(k, [ax, by, z + 0.105], '-z', BYT_IN.assemblyDetect);
  k.bar('dark', [ax, belt.y - 0.005, z - 0.12], [ax, by - 0.015, z - 0.12], 0.012);
  k.bar('dark', [ax, belt.y - 0.005, z + 0.12], [ax, by - 0.015, z + 0.12], 0.012);

  // gauging station: bridge, slide body, display
  const gx = BYT.gaugeX;
  for (const s of [-1, 1]) {
    k.bar('alu', [gx, TOP, z + s * 0.2], [gx, GAUGE_BEAM_Y + 0.02, z + s * 0.2], 0.035);
    k.box('alu', 0.1, 0.01, 0.1, gx, TOP + 0.005, z + s * 0.2);
  }
  k.bar('alu', [gx, GAUGE_BEAM_Y, z - 0.22], [gx, GAUGE_BEAM_Y, z + 0.22], 0.045);
  k.box('dark', 0.055, 0.11, 0.055, gx, GAUGE_BEAM_Y - 0.075, z);
  k.box('black', 0.06, 0.02, 0.06, gx, GAUGE_BEAM_Y - 0.135, z);
  led([gx + 0.03, GAUGE_BEAM_Y - 0.05, z + 0.018], 'out', BYT_OUT.gauge, '#ffd000');
  // LVDT amplifier / display on the front post
  k.box('pom', 0.11, 0.06, 0.035, gx, GAUGE_DISPLAY.y, z + 0.235);
  // gauge area detect (front)
  photo(k, [gx + 0.0, sy, z + 0.09], '-z', BYT_IN.gaugeArea);
  k.bar('dark', [gx, belt.y - 0.005, z + 0.105], [gx, sy - 0.012, z + 0.105], 0.012);

  // reject station: pusher behind the belt, sensor above
  const rx = BYT.rejectX;
  const { z0, z1, y } = REJECT_BODY;
  k.box('alu', 0.05, 0.05, z1 - z0, rx, y, (z0 + z1) / 2);
  k.box('dark', 0.056, 0.056, 0.016, rx, y, z0 + 0.008);
  k.box('dark', 0.056, 0.056, 0.016, rx, y, z1 - 0.008);
  k.box('black', 0.012, 0.008, 0.03, rx + 0.026, y + 0.01, z0 + 0.04);
  led([rx + 0.033, y + 0.01, z0 + 0.04], 'in', BYT_IN.rejectReturn, '#ff3b30');
  k.box('yellow', 0.12, 0.012, 0.24, rx, y - 0.031, (z0 + z1) / 2);
  const ph = y - 0.037 - TOP;
  k.box('yellow', 0.04, ph, 0.04, rx, TOP + ph / 2, z0 + 0.06);
  k.box('yellow', 0.12, 0.01, 0.12, rx, TOP + 0.005, z0 + 0.06);
  // reject area detect looking down, on an arm from the front
  const sx = BYT.rejectSensorX;
  const ay = 1.2;
  const pz = z + 0.17;
  const px = sx + 0.2;
  k.bar('dark', [px, TOP, pz], [px, ay + 0.012, pz], 0.025);
  k.box('dark', 0.08, 0.01, 0.08, px, TOP + 0.005, pz);
  k.bar('dark', [px, ay, pz], [sx, ay, pz], 0.02);
  k.bar('dark', [sx, ay, pz], [sx, ay, z], 0.02);
  photo(k, [sx, belt.y + PART.pegH + 0.04, z], 'down', BYT_IN.rejectArea);
  k.bar('steel', [sx, belt.y + PART.pegH + 0.076, z], [sx, ay, z], 0.008);
}

// ---------------------------------------------------------------------------- pneumatics

function buildPneumatics(k: Kit): void {
  const z = bench.z0 + 0.2;
  const y = TOP;
  // FRL unit
  const fx = bench.x0 + 0.18;
  k.box('dark', 0.06, 0.06, 0.06, fx, y + 0.17, z);
  k.cyl('alu', 0.025, 0.1, fx, y + 0.09, z, 'y', 14);
  k.cyl('white', 0.024, 0.008, fx, y + 0.17, z + 0.034, 'z', 18);
  k.bar('dark', [fx, y, z - 0.06], [fx, y + 0.22, z - 0.06], 0.03);
  k.bar('dark', [fx, y + 0.17, z - 0.06], [fx, y + 0.17, z - 0.03], 0.02);
  // valve manifold
  const mx0 = bench.x0 + 0.33;
  k.box('alu', 0.32, 0.03, 0.09, mx0 + 0.14, y + 0.015, z);
  const valves: [number, number][] = [
    [BYT_OUT.sort, 0],
    [BYT_OUT.dispense, 1],
    [BYT_OUT.reject, 2],
    [BYT_OUT.gauge, 3],
  ];
  for (const [out, i] of valves) {
    const vx = mx0 + 0.035 + i * 0.07;
    k.box('dark', 0.055, 0.06, 0.12, vx, y + 0.06, z);
    k.box('black', 0.045, 0.045, 0.04, vx, y + 0.11, z + 0.03);
    led([vx, y + 0.135, z + 0.04], 'out', out, '#ffd000');
  }
  k.tube('tube', [
    [fx, y + 0.17, z + 0.03],
    [fx + 0.06, y + 0.08, z + 0.05],
    [mx0, y + 0.02, z + 0.05],
  ], 0.004);
  // air lines from the valves to the actuators, along the back of the bench
  const back = bench.z0 + 0.1;
  const vy = y + 0.06;
  const line = (i: number, pts: V3[]) => {
    const vx = mx0 + 0.035 + i * 0.07;
    k.tube('tube', [[vx, vy, z - 0.06], [vx, y + 0.03, back], [vx + 0.25, y + 0.03 + i * 0.012, back], ...pts], 0.004);
  };
  line(0, [
    [BYT.sortX - 0.3, y + 0.03, back],
    [BYT.sortX - 0.06, y + 0.2, SORT_BODY.z0 + 0.02],
    [BYT.sortX - 0.03, SORT_BODY.y, SORT_BODY.z0 + 0.03],
  ]);
  line(1, [
    [BYT.sortX - 0.2, y + 0.04, back],
    [BYT.sortX + 0.2, y + 0.06, -1.05],
    [CAM_AXIS[0] + 0.06, CAM_AXIS[1] - 0.02, CAM_AXIS[2] - 0.01],
  ]);
  line(2, [
    [BYT.rejectX - 0.2, y + 0.05, back],
    [BYT.rejectX - 0.05, REJECT_BODY.y, REJECT_BODY.z0 - 0.05],
    [BYT.rejectX - 0.03, REJECT_BODY.y, REJECT_BODY.z0 + 0.03],
  ]);
  line(3, [
    [BYT.gaugeX - 0.2, y + 0.06, back],
    [BYT.gaugeX - 0.03, y + 0.3, belt.z - 0.25],
    [BYT.gaugeX - 0.03, GAUGE_BEAM_Y + 0.05, belt.z - 0.15],
    [BYT.gaugeX - 0.03, GAUGE_BEAM_Y - 0.06, belt.z - 0.03],
  ]);
}

// ---------------------------------------------------------------------------- bins

function buildBins(k: Kit): void {
  const a = BYT.binAssembled;
  k.tote('binGreen', a.x, a.floor, a.z, a.hx, a.hz, a.h);
  const r = BYT.binReject;
  k.tote('binRed', r.x, r.floor, r.z, r.hx, r.hz, r.h);
  const t = BYT.trayOverflow;
  k.tote('binGrey', t.x, t.floor, t.z, t.hx, t.hz, t.h);
  // discharge chute from the belt end into the assembled bin
  const x0 = belt.x1 - 0.02;
  k.box('alu', 0.16, 0.004, 0.13, x0 - 0.07, belt.y - 0.05, belt.z, 0, 0, 0.5);
}

// ---------------------------------------------------------------------------- stack light

function buildStack(k: Kit): void {
  const { x, z } = BYT.stack;
  k.cyl('dark', 0.045, 0.025, x, TOP + 0.0125, z, 'y', 18);
  k.cyl('alu', 0.012, STACK_Y.green - 0.03 - TOP, x, (TOP + STACK_Y.green - 0.03) / 2, z, 'y', 10);
  k.cyl('dark', 0.036, 0.012, x, STACK_Y.green - 0.036, z, 'y', 18);
  k.cyl('dark', 0.034, 0.02, x, STACK_Y.red + 0.04, z, 'y', 18);
  k.cyl('dark', 0.006, 0.03, x, STACK_Y.red + 0.065, z, 'y', 8);
}
