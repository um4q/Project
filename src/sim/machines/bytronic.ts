/**
 * Bytronic Industrial Control Trainer - the flagship assembly/sorting rig.
 *
 * Physical flow (bay-local metres, Y up, +Z toward the aisle):
 *  - A gravity magazine drops a seeded random mix of metal pegs and plastic rings
 *    onto the upper CHAIN conveyor (back of the bench, runs +X).
 *  - Chain Peg Detect (inductive, mounted just above peg height so flat rings pass
 *    under it) sees metal pegs only; Sort Area Detect (diffuse IR) sees any part.
 *  - The Sorting Solenoid pusher pushes parts off the chain into the inclined
 *    assembly chute (+Z). The chute holds 5 rings; a 6th ring (or any peg) jams
 *    at the chute mouth: the pusher is stuck until the machine is reset.
 *  - Pegs are deflected at the chain end onto a slide down to the lower BELT
 *    conveyor (front of the bench, runs -X); rings left on the chain drop into a
 *    recirculation tray (counted as ringsMissed).
 *  - The Ring Dispensing Solenoid turns a 45 deg cam escapement at the bottom of
 *    the chute: one ring per cam cycle drops into the hopper above the belt.
 *    A peg passing under the loaded hopper picks the ring up.
 *  - Assembly Detect (fibre thru-beam) and Ring Assembled (capacitive, normally ON,
 *    OFF while a peg with a ring is in front of it) check the assembly.
 *  - The gauging head (Gauge Head Solenoid) lowers onto the part under it and
 *    measures its diameter on Local:5:I.Ch0Data (30.0 mm bare peg, +1.0 mm per
 *    ring, 0-5 V = 30-35 mm; head up reads 35.0 mm). A lowered head holds the part
 *    under it and stops parts behind it.
 *  - The Reject Solenoid pushes parts off the belt into the REJECT bin; everything
 *    else falls off the belt end into the ASSEMBLED bin.
 *
 * Pneumatic actuators take 150 ms per stroke (spring return when the output is
 * off); conveyors only run while their output is on. A hardwired E-stop removes
 * actuator and motor power regardless of the PLC outputs.
 */
import { BaseMachine, rng } from '../machineBase';
import type { FieldIO, MachineDef, PanelControl, SampleProgram } from '../types';
import type { RungDef } from '../../plc';

// ============================================================================ layout

/** Part dimensions (metres, drawn about 1.7x real size for visibility). */
export const PART = {
  pegR: 0.024,
  pegH: 0.07,
  ringRo: 0.035,
  ringRi: 0.025,
  ringH: 0.018,
} as const;

/** Rig layout in the bay-local frame. The 3D view draws from these numbers. */
export const BYT = {
  benchTop: 0.78,
  bench: { x0: -2.2, x1: 2.5, z0: -1.75, z1: -0.25 },
  /** Upper chain conveyor: top surface y, centreline z, runs +X from x0 to x1 */
  chain: { x0: -0.75, x1: 2.05, z: -1.3, y: 1.25, width: 0.09, speed: 0.2 },
  /** Lower belt conveyor: top surface y, centreline z, runs -X from x0 to x1 */
  belt: { x0: 2.15, x1: -1.65, z: -0.75, y: 1.0, width: 0.14, speed: 0.22 },
  /** Magazine (emitter) over the chain */
  emitX: -0.6,
  /** Inductive chain peg sensor */
  indX: 1.48,
  /** Sort area IR sensor (looks down at the chain) */
  sortSensorX: 1.6,
  /** Sort pusher / chute / hopper centre */
  sortX: 1.6,
  /** Pegs are deflected off the chain onto the transfer slide here */
  pegExitX: 1.98,
  /** Transfer slide (x, from chain to belt) */
  slideX: 2.0,
  /** Inclined assembly chute: mouth at the chain, gate (cam) above the belt */
  chuteMouth: { y: 1.24, z: -1.215 },
  chuteGate: { y: 1.115, z: -0.835 },
  chutePitch: 0.075,
  chuteCapacity: 5,
  /** Ring resting in the hopper (centre) */
  hopper: { y: 1.083, z: -0.75 },
  beltPegX: 1.85,
  /** Assembly Detect (thru-beam) and Ring Assembled (capacitive) */
  asmX: 1.05,
  gaugeX: 0.25,
  rejectSensorX: -0.72,
  rejectX: -0.75,
  /** Bins: centre x/z, floor y, inner half sizes */
  binAssembled: { x: -1.9, z: -0.75, floor: 0.795, hx: 0.15, hz: 0.13, h: 0.12 },
  binReject: { x: -0.75, z: -0.43, floor: 0.795, hx: 0.15, hz: 0.11, h: 0.1 },
  trayRecirc: { x: 2.26, z: -1.3, floor: 0.795, hx: 0.12, hz: 0.12, h: 0.06 },
  /** Sort pusher face offset from the chain centreline (+Z) retracted, and stroke */
  sortFace0: -0.065,
  sortStroke: 0.18,
  /** Reject pusher face offset from the belt centreline (+Z) retracted, and stroke */
  rejectFace0: -0.09,
  rejectStroke: 0.2,
  /** Gauging head travel (m) */
  gaugeTravel: 0.06,
  /** Stack light (outputs 6..8) */
  stack: { x: 2.38, z: -1.62 },
} as const;

const CHAIN_LEN = BYT.chain.x1 - BYT.chain.x0;
const BELT_LEN = BYT.belt.x0 - BYT.belt.x1;
const EMIT_S = BYT.emitX - BYT.chain.x0;
const PEG_EXIT_S = BYT.pegExitX - BYT.chain.x0;
const HOPPER_S = BYT.belt.x0 - BYT.sortX;
const GAUGE_S = BYT.belt.x0 - BYT.gaugeX;
const LAND_S = BYT.belt.x0 - BYT.slideX;
const SLIDE_A = { y: BYT.chain.y, z: BYT.chain.z + 0.05 };
const SLIDE_B = { y: BYT.belt.y, z: BYT.belt.z - 0.03 };
const SLIDE_LEN = Math.hypot(SLIDE_B.z - SLIDE_A.z, SLIDE_A.y - SLIDE_B.y);
/** Pegs on the transfer slide stand square to the slide floor */
const SLIDE_TILT = Math.atan2(SLIDE_A.y - SLIDE_B.y, SLIDE_B.z - SLIDE_A.z);
const SLIDE_MAX = 3;
const SLIDE_SPEED = 0.9;
const CHUTE_LEN = Math.hypot(BYT.chuteGate.z - BYT.chuteMouth.z, BYT.chuteMouth.y - BYT.chuteGate.y);
/** Chute incline (rad): rings in the chute are tilted about X by this angle */
export const CHUTE_TILT = Math.atan2(BYT.chuteMouth.y - BYT.chuteGate.y, BYT.chuteGate.z - BYT.chuteMouth.z);
const CHUTE_SLIDE_SPEED = 0.8;
/** Minimum centre distance between queued parts */
const MIN_PITCH = 0.075;
const FACE_HALF = 0.045;
/** Lateral offset at which a part leaves the chain (into the chute) / the belt (into the reject bin) */
const CHAIN_EXIT_OFF = 0.07;
const BELT_EXIT_OFF = 0.085;
/** Stroke time of the pneumatic actuators (s) */
export const STROKE_S = 0.15;
const CAM_RATE = 45 / STROKE_S;
/** The ring in the hopper hangs with its upstream (+X) lip low so a passing peg catches it */
const HOPPER_ROLL = -0.3;
const CONVEYOR_ACCEL = 2; // m/s^2
const BIN_VISIBLE = 24;
const TRAY_VISIBLE = 18;
/** Emitted part pitch on the chain (m), random in [min, max] */
const PITCH_MIN = 0.22;
const PITCH_MAX = 0.42;
/** Gauge: probe reading with the head up and per-ring growth */
const GAUGE_UP_MM = 35;
const PEG_MM = 30;
const RING_MM = 1;

// ============================================================================ I/O

export const BYT_IN = {
  chainPeg: 0,
  sortArea: 1,
  hopperFull: 2,
  ringAssembled: 3,
  assemblyDetect: 4,
  rejectArea: 5,
  start: 6,
  stop: 7,
  beltPeg: 8,
  sortReturn: 9,
  rejectReturn: 10,
  gaugeArea: 11,
  estop: 12,
} as const;

export const BYT_OUT = {
  chain: 0,
  sort: 1,
  dispense: 2,
  reject: 3,
  belt: 4,
  gauge: 5,
  green: 6,
  amber: 7,
  red: 8,
} as const;

// ============================================================================ state

export type BytPartKind = 'peg' | 'ring';
export type BytPartLoc = 'chain' | 'slide' | 'belt' | 'chute' | 'jam' | 'hopper' | 'fly' | 'bin';
type FlyDest = 'hopper' | 'assembled' | 'reject' | 'recirc';

export interface BytPart {
  id: number;
  kind: BytPartKind;
  /** Rings assembled on a peg (0..3) */
  rings: number;
  loc: BytPartLoc;
  /** Path coordinate on the chain / slide / belt / chute (chute: distance from the gate) */
  s: number;
  /** Lateral (+Z) offset from the conveyor centreline (pushed parts) */
  off: number;
  /** Base centre of the part in the bay-local frame (bottom of a peg / ring) */
  x: number;
  y: number;
  z: number;
  /** Rotation about X (chute incline) and Z (lying in a bin), and about Y */
  tilt: number;
  roll: number;
  yaw: number;
  /** True once the sort area sensor has seen the part */
  seenSort: boolean;
  // flight (gravity drops between stations)
  t: number;
  dur: number;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  aTilt: number;
  aRoll: number;
  bTilt: number;
  bRoll: number;
  dest: FlyDest;
}

export interface BytronicState {
  /** Parts on the chain, most downstream first */
  chain: BytPart[];
  /** Pegs on the transfer slide, lowest first */
  slide: BytPart[];
  /** Parts on the belt, most downstream first */
  belt: BytPart[];
  /** Rings in the assembly chute, index 0 at the gate */
  chute: BytPart[];
  /** Part stuck at the chute mouth (jam) */
  jam: BytPart | null;
  /** Ring sitting in the hopper */
  hopper: BytPart | null;
  /** Parts falling between stations */
  flying: BytPart[];
  /** Parts lying in the bins (only the most recent are kept for display) */
  bins: { assembled: BytPart[]; reject: BytPart[]; recirc: BytPart[] };
  /** Next parts in the magazine (bottom first) */
  magazine: BytPartKind[];
  /** Cumulative conveyor travel (m) for belt/chain texture offsets and sprockets */
  chainTravel: number;
  beltTravel: number;
  chainSpeed: number;
  beltSpeed: number;
  /** Actuator extension 0 (home) .. 1 (extended) */
  sortExt: number;
  rejectExt: number;
  gaugeExt: number;
  /** Visible head drop 0..1 (stops on top of a part) */
  gaugeHead: number;
  /** Dispense cam angle (deg, 0..45) */
  camAngle: number;
  /** Last analog gauge value written (mm) */
  gaugeMm: number;
  jammed: boolean;
  /** Hardwired E-stop pressed (power removed from actuators) */
  estop: boolean;
}

export interface BytronicStats extends Record<string, number> {
  pegsEmitted: number;
  ringsEmitted: number;
  pegsAtSort: number;
  ringsAtSort: number;
  ringsSorted: number;
  ringsInChute: number;
  ringsDispensed: number;
  ringsMissed: number;
  pegsToBelt: number;
  assembled: number;
  rejected: number;
  assembledBin: number;
  rejectBin: number;
  /** Quality: unassembled pegs that reached the assembled bin / assembled parts rejected */
  badInAssembledBin: number;
  goodInRejectBin: number;
  jams: number;
}

/** Fresh counters. The HUD shows the first four, so the production results come first. */
function newStats(): BytronicStats {
  return {
    assembledBin: 0,
    rejectBin: 0,
    ringsInChute: 0,
    jams: 0,
    pegsEmitted: 0,
    ringsEmitted: 0,
    pegsAtSort: 0,
    ringsAtSort: 0,
    ringsSorted: 0,
    ringsDispensed: 0,
    ringsMissed: 0,
    pegsToBelt: 0,
    assembled: 0,
    rejected: 0,
    badInAssembledBin: 0,
    goodInRejectBin: 0,
  };
}

/** Outer radius seen by a diffuse sensor (a ring on a peg sticks out past the peg). */
function silhouetteR(p: BytPart): number {
  return p.kind === 'ring' || p.rings > 0 ? PART.ringRo : PART.pegR;
}

// ============================================================================ machine

export class BytronicMachine extends BaseMachine {
  readonly state: BytronicState;
  override stats: BytronicStats = newStats();
  private readonly mix: () => number;
  private readonly noise: () => number;
  private queue: BytPartKind[] = [];
  private nextId = 1;
  private sinceEmit = 0;
  private nextPitch = 0;
  private camArmed = true;
  private manualOnly = false;
  private ringFalling = false;
  private jamReason = '';
  private binSlots = { assembled: 0, reject: 0, recirc: 0 };

  constructor(readonly seed = 1) {
    const controls: PanelControl[] = [
      { id: 'start', label: 'Start', kind: 'momentary', contact: 'NO', point: BYT_IN.start, color: '#2fb84a', value: 0 },
      { id: 'stop', label: 'Stop', kind: 'momentary', contact: 'NC', point: BYT_IN.stop, color: '#d8342c', value: 0 },
      { id: 'estop', label: 'E-Stop', kind: 'estop', contact: 'NC', point: BYT_IN.estop, color: '#e01b1b', value: 0 },
    ];
    super(controls);
    this.mix = rng(seed * 7919 + 17);
    this.noise = rng(seed * 104729 + 3);
    this.state = {
      chain: [],
      slide: [],
      belt: [],
      chute: [],
      jam: null,
      hopper: null,
      flying: [],
      bins: { assembled: [], reject: [], recirc: [] },
      magazine: [],
      chainTravel: 0,
      beltTravel: 0,
      chainSpeed: 0,
      beltSpeed: 0,
      sortExt: 0,
      rejectExt: 0,
      gaugeExt: 0,
      gaugeHead: 0,
      camAngle: 0,
      gaugeMm: GAUGE_UP_MM,
      jammed: false,
      estop: false,
    };
    this.indicators.push(
      { id: 'chain', label: 'Chain running', color: '#36d65a', on: (io) => io.getOutput(BYT_OUT.chain) },
      { id: 'belt', label: 'Belt running', color: '#36d65a', on: (io) => io.getOutput(BYT_OUT.belt) },
      { id: 'jam', label: 'Chute jam', color: '#ff3b30', on: () => this.state.jammed },
      { id: 'estop', label: 'E-Stop Active', color: '#ff3b30', on: () => this.state.estop },
    );
    this.reset();
  }

  // ---------------------------------------------------------------- public helpers

  /** Total parts currently on the machine (not in bins). */
  get partsInMachine(): number {
    const s = this.state;
    return s.chain.length + s.slide.length + s.belt.length + s.chute.length + s.flying.length + (s.jam ? 1 : 0) + (s.hopper ? 1 : 0);
  }

  /**
   * Put these parts at the bottom of the magazine (next to be emitted), ahead of
   * the random kits. For tests, missions and troubleshooting scenarios.
   */
  loadMagazine(kinds: BytPartKind[]): void {
    this.queue.unshift(...kinds);
    this.state.magazine = this.queue;
  }

  /** Remove the random kits: only parts loaded with loadMagazine() are emitted. */
  emptyMagazine(): void {
    this.queue.length = 0;
    this.manualOnly = true;
  }

  reset(): void {
    const s = this.state;
    s.chain.length = 0;
    s.slide.length = 0;
    s.belt.length = 0;
    s.chute.length = 0;
    s.flying.length = 0;
    s.bins.assembled.length = 0;
    s.bins.reject.length = 0;
    s.bins.recirc.length = 0;
    s.jam = null;
    s.hopper = null;
    s.chainSpeed = 0;
    s.beltSpeed = 0;
    s.sortExt = 0;
    s.rejectExt = 0;
    s.gaugeExt = 0;
    s.gaugeHead = 0;
    s.camAngle = 0;
    s.gaugeMm = GAUGE_UP_MM;
    s.jammed = false;
    this.camArmed = true;
    this.ringFalling = false;
    this.jamReason = '';
    this.binSlots = { assembled: 0, reject: 0, recirc: 0 };
    this.stats = newStats();
    this.alarms = [];
    this.alarmKey = '';
    this.sinceEmit = 0;
    this.nextPitch = 0;
    this.manualOnly = false;
    this.queue.length = 0;
    this.refillQueue();
  }

  // ---------------------------------------------------------------- update

  protected update(dt: number, io: FieldIO): void {
    const s = this.state;
    const estop = this.control('estop')?.value === 1;
    s.estop = estop;
    const power = !estop;
    const out = (p: number) => power && io.getOutput(p);

    // ---- motors (short ramp, coast to a stop)
    s.chainSpeed = approach(s.chainSpeed, out(BYT_OUT.chain) ? BYT.chain.speed : 0, CONVEYOR_ACCEL * dt);
    s.beltSpeed = approach(s.beltSpeed, out(BYT_OUT.belt) ? BYT.belt.speed : 0, CONVEYOR_ACCEL * dt);

    // ---- pneumatics: 150 ms stroke, spring return; a jammed sort pusher cannot move
    const k = dt / STROKE_S;
    if (!s.jammed) s.sortExt = approach(s.sortExt, out(BYT_OUT.sort) ? 1 : 0, k);
    s.rejectExt = approach(s.rejectExt, out(BYT_OUT.reject) ? 1 : 0, k);
    s.gaugeExt = approach(s.gaugeExt, out(BYT_OUT.gauge) ? 1 : 0, k);
    s.camAngle = approach(s.camAngle, out(BYT_OUT.dispense) ? 45 : 0, CAM_RATE * dt);

    const dChain = s.chainSpeed * dt;
    const dBelt = s.beltSpeed * dt;
    s.chainTravel += dChain;
    s.beltTravel += dBelt;

    this.emit(dChain);
    this.moveChain(dChain);
    this.sortPush();
    this.moveSlide(dt);
    this.moveBelt(dBelt);
    this.rejectPush();
    this.moveChute(dt);
    this.dispense();
    this.fly(dt);
    this.sense(io);

    s.magazine = this.queue;
    this.stats.ringsInChute = s.chute.length;
    this.updateAlarms();
  }

  // ---------------------------------------------------------------- magazine

  /**
   * The magazine is loaded in kits of 4 pegs + 3 rings in seeded random order: a random
   * mix where a few pegs find no ring (rejects) and the chute never needs more than 5 rings.
   */
  private refillQueue(): void {
    while (!this.manualOnly && this.queue.length < 8) {
      const kit: BytPartKind[] = ['peg', 'peg', 'peg', 'peg', 'ring', 'ring', 'ring'];
      for (let i = kit.length - 1; i > 0; i--) {
        const j = Math.floor(this.mix() * (i + 1));
        const t = kit[i];
        kit[i] = kit[j];
        kit[j] = t;
      }
      this.queue.push(...kit);
    }
    this.state.magazine = this.queue;
  }

  private emit(dChain: number): void {
    const s = this.state;
    if (s.chainSpeed <= 0.01) return;
    this.sinceEmit += dChain;
    if (this.sinceEmit < this.nextPitch) return;
    const last = s.chain[s.chain.length - 1];
    if (last && last.s < EMIT_S + MIN_PITCH) return;
    const kind = this.queue.shift();
    if (!kind) return;
    this.refillQueue();
    const p = this.newPart(kind);
    p.loc = 'chain';
    p.s = EMIT_S;
    this.placeChain(p);
    s.chain.push(p);
    if (kind === 'peg') this.stats.pegsEmitted++;
    else this.stats.ringsEmitted++;
    this.sinceEmit = 0;
    this.nextPitch = PITCH_MIN + (PITCH_MAX - PITCH_MIN) * this.mix();
  }

  private newPart(kind: BytPartKind): BytPart {
    return {
      id: this.nextId++,
      kind,
      rings: 0,
      loc: 'chain',
      s: 0,
      off: 0,
      x: 0,
      y: 0,
      z: 0,
      tilt: 0,
      roll: 0,
      yaw: 0,
      seenSort: false,
      t: 0,
      dur: 0,
      ax: 0,
      ay: 0,
      az: 0,
      bx: 0,
      by: 0,
      bz: 0,
      aTilt: 0,
      aRoll: 0,
      bTilt: 0,
      bRoll: 0,
      dest: 'recirc',
    };
  }

  // ---------------------------------------------------------------- chain + sorting

  private placeChain(p: BytPart): void {
    p.x = BYT.chain.x0 + p.s;
    p.y = BYT.chain.y;
    p.z = BYT.chain.z + p.off;
    p.tilt = 0;
    p.roll = 0;
  }

  private moveChain(d: number): void {
    const s = this.state;
    let limit = Infinity;
    for (let i = 0; i < s.chain.length; i++) {
      const p = s.chain[i];
      let ns = Math.min(p.s + d, limit);
      if (ns < p.s) ns = p.s;
      if (p.kind === 'peg' && ns >= PEG_EXIT_S) {
        if (s.slide.length < SLIDE_MAX) {
          s.chain.splice(i--, 1);
          p.loc = 'slide';
          p.s = 0;
          p.off = 0;
          this.placeSlide(p);
          s.slide.push(p);
          continue;
        }
        ns = Math.max(p.s, PEG_EXIT_S);
      } else if (p.kind === 'ring' && ns >= CHAIN_LEN) {
        s.chain.splice(i--, 1);
        this.launch(p, 'recirc');
        continue;
      }
      p.s = ns;
      this.placeChain(p);
      limit = p.s - MIN_PITCH;
    }
  }

  private sortPush(): void {
    const s = this.state;
    if (s.jammed) return;
    const face = BYT.sortFace0 + s.sortExt * BYT.sortStroke;
    for (let i = 0; i < s.chain.length; i++) {
      const p = s.chain[i];
      const r = silhouetteR(p);
      if (Math.abs(p.x - BYT.sortX) >= FACE_HALF + r * 0.7) continue;
      if (face + r <= p.off) continue;
      p.off = face + r;
      if (p.off < CHAIN_EXIT_OFF) {
        this.placeChain(p);
        continue;
      }
      // pushed off the chain into the chute mouth
      s.chain.splice(i--, 1);
      if (p.kind === 'ring' && s.chute.length < BYT.chuteCapacity) {
        p.loc = 'chute';
        p.s = CHUTE_LEN;
        p.x = BYT.sortX;
        this.placeChute(p);
        s.chute.push(p);
        this.stats.ringsSorted++;
      } else {
        this.jamAt(p, p.kind === 'ring' ? 'Assembly chute full: 6th ring jammed the sort pusher' : 'Peg pushed into the ring chute: sort pusher jammed');
      }
      if (s.jammed) return;
    }
  }

  private jamAt(p: BytPart, reason: string): void {
    const s = this.state;
    p.loc = 'jam';
    p.x = BYT.sortX;
    // half in the chute mouth, half on the chain, tipped up against the pusher
    p.s = CHUTE_LEN + 0.03;
    this.placeChute(p);
    p.tilt = CHUTE_TILT + 0.35;
    s.jam = p;
    s.jammed = true;
    this.jamReason = reason;
    this.stats.jams++;
  }

  // ---------------------------------------------------------------- chute + dispense

  private placeChute(p: BytPart): void {
    const f = p.s / CHUTE_LEN;
    p.x = BYT.sortX;
    p.y = BYT.chuteGate.y + (BYT.chuteMouth.y - BYT.chuteGate.y) * f;
    p.z = BYT.chuteGate.z + (BYT.chuteMouth.z - BYT.chuteGate.z) * f;
    p.tilt = CHUTE_TILT;
    p.roll = 0;
  }

  private moveChute(dt: number): void {
    const chute = this.state.chute;
    for (let i = 0; i < chute.length; i++) {
      const p = chute[i];
      const target = i * BYT.chutePitch;
      if (p.s > target) {
        p.s = Math.max(target, p.s - CHUTE_SLIDE_SPEED * dt);
        this.placeChute(p);
      }
    }
  }

  /** 45 deg cam escapement: one ring per cam cycle drops from the gate into the hopper. */
  private dispense(): void {
    const s = this.state;
    if (s.camAngle <= 5) this.camArmed = true;
    if (s.camAngle < 40 || !this.camArmed) return;
    if (s.hopper || this.ringFalling) return;
    const p = s.chute[0];
    if (!p || p.s > 0.004) return;
    s.chute.shift();
    this.camArmed = false;
    this.ringFalling = true;
    this.stats.ringsDispensed++;
    this.launchTo(p, 'hopper', BYT.sortX, BYT.hopper.y - PART.ringH / 2, BYT.hopper.z, 0.15, 0, HOPPER_ROLL);
  }

  // ---------------------------------------------------------------- slide + belt

  private placeSlide(p: BytPart): void {
    const f = p.s / SLIDE_LEN;
    p.x = BYT.slideX;
    p.y = SLIDE_A.y + (SLIDE_B.y - SLIDE_A.y) * f;
    p.z = SLIDE_A.z + (SLIDE_B.z - SLIDE_A.z) * f;
    p.tilt = SLIDE_TILT;
    p.roll = 0;
  }

  private moveSlide(dt: number): void {
    const s = this.state;
    for (let i = 0; i < s.slide.length; i++) {
      const p = s.slide[i];
      const stop = SLIDE_LEN - i * 0.065;
      if (p.s < stop) {
        p.s = Math.min(stop, p.s + SLIDE_SPEED * dt);
        this.placeSlide(p);
      }
    }
    const first = s.slide[0];
    if (first && first.s >= SLIDE_LEN - 1e-9) {
      const last = s.belt[s.belt.length - 1];
      if (!last || last.s >= LAND_S + MIN_PITCH) {
        s.slide.shift();
        first.loc = 'belt';
        first.s = LAND_S;
        first.off = 0;
        this.placeBelt(first);
        s.belt.push(first);
        this.stats.pegsToBelt++;
      }
    }
  }

  private placeBelt(p: BytPart): void {
    p.x = BYT.belt.x0 - p.s;
    p.y = BYT.belt.y;
    p.z = BYT.belt.z + p.off;
    p.tilt = 0;
    p.roll = 0;
  }

  private moveBelt(d: number): void {
    const s = this.state;
    const gaugeDown = s.gaugeExt >= 0.5;
    let limit = Infinity;
    for (let i = 0; i < s.belt.length; i++) {
      const p = s.belt[i];
      let ns = p.s + d;
      // a lowered gauging head holds the part under it and stops the ones behind it
      if (gaugeDown && p.s <= GAUGE_S + 0.045) ns = Math.min(ns, p.s >= GAUGE_S - 0.06 ? p.s : GAUGE_S - 0.06);
      ns = Math.min(ns, limit);
      if (ns < p.s) ns = p.s;
      // a peg passing under the loaded hopper picks the ring up
      if (p.kind === 'peg' && s.hopper && p.rings < 3 && p.s < HOPPER_S && ns >= HOPPER_S) this.pickUp(p);
      p.s = ns;
      if (p.s >= BELT_LEN) {
        s.belt.splice(i--, 1);
        this.launch(p, 'assembled');
        continue;
      }
      this.placeBelt(p);
      limit = p.s - MIN_PITCH;
    }
  }

  private pickUp(peg: BytPart): void {
    const s = this.state;
    if (!s.hopper) return;
    s.hopper = null;
    peg.rings++;
    this.stats.assembled++;
  }

  private rejectPush(): void {
    const s = this.state;
    const face = BYT.rejectFace0 + s.rejectExt * BYT.rejectStroke;
    for (let i = 0; i < s.belt.length; i++) {
      const p = s.belt[i];
      const r = silhouetteR(p);
      if (Math.abs(p.x - BYT.rejectX) >= FACE_HALF + r * 0.7) continue;
      if (face + r <= p.off) continue;
      p.off = face + r;
      if (p.off < BELT_EXIT_OFF) {
        this.placeBelt(p);
        continue;
      }
      s.belt.splice(i--, 1);
      this.stats.rejected++;
      this.launch(p, 'reject');
    }
  }

  // ---------------------------------------------------------------- flights and bins

  private launch(p: BytPart, dest: Exclude<FlyDest, 'hopper'>): void {
    const bin = dest === 'assembled' ? BYT.binAssembled : dest === 'reject' ? BYT.binReject : BYT.trayRecirc;
    const cap = dest === 'recirc' ? TRAY_VISIBLE : BIN_VISIBLE;
    const slot = this.binSlots[dest]++ % cap;
    const h = hash(slot + (dest === 'reject' ? 101 : dest === 'recirc' ? 211 : 7));
    let x: number, y: number, z: number, tilt: number, roll: number;
    if (dest === 'recirc') {
      // rings lie flat, stacked in a 3 x 3 grid
      const layer = Math.floor(slot / 9);
      const i = slot % 9;
      x = bin.x + ((i % 3) - 1) * 0.074 + (h - 0.5) * 0.012;
      z = bin.z + (Math.floor(i / 3) - 1) * 0.074 + (hash(slot + 5) - 0.5) * 0.012;
      y = bin.floor + layer * PART.ringH;
      tilt = 0;
      roll = (h - 0.5) * 0.2;
      p.yaw = 0;
    } else {
      // pegs lie on their side (along Z), 4 x 2 per layer
      const layer = Math.floor(slot / 8);
      const i = slot % 8;
      x = bin.x + ((i % 4) - 1.5) * 0.072 + (h - 0.5) * 0.012;
      z = bin.z - PART.pegH / 2 + (Math.floor(i / 4) - 0.5) * 0.1 + (hash(slot + 9) - 0.5) * 0.012;
      y = bin.floor + PART.ringRo + layer * 0.06;
      tilt = Math.PI / 2;
      roll = 0;
      p.yaw = (h - 0.5) * 0.25;
    }
    this.launchTo(p, dest, x, y, z, dest === 'recirc' ? 0.28 : 0.3, tilt, roll);
  }

  private launchTo(p: BytPart, dest: FlyDest, bx: number, by: number, bz: number, dur: number, bTilt: number, bRoll: number): void {
    p.loc = 'fly';
    p.dest = dest;
    p.t = 0;
    p.dur = dur;
    p.ax = p.x;
    p.ay = p.y;
    p.az = p.z;
    p.bx = bx;
    p.by = by;
    p.bz = bz;
    p.aTilt = p.tilt;
    p.aRoll = p.roll;
    p.bTilt = bTilt;
    p.bRoll = bRoll;
    p.off = 0;
    this.state.flying.push(p);
  }

  private fly(dt: number): void {
    const s = this.state;
    for (let i = 0; i < s.flying.length; i++) {
      const p = s.flying[i];
      p.t = Math.min(1, p.t + dt / p.dur);
      const u = p.t;
      p.x = p.ax + (p.bx - p.ax) * u;
      p.z = p.az + (p.bz - p.az) * u;
      // gravity: slow start, accelerating fall
      p.y = p.ay + (p.by - p.ay) * u * u;
      p.tilt = p.aTilt + (p.bTilt - p.aTilt) * u;
      p.roll = p.aRoll + (p.bRoll - p.aRoll) * u;
      if (p.t < 1) continue;
      s.flying.splice(i--, 1);
      p.tilt = p.bTilt;
      p.roll = p.bRoll;
      this.land(p);
    }
  }

  private land(p: BytPart): void {
    const s = this.state;
    const st = this.stats;
    switch (p.dest) {
      case 'hopper': {
        this.ringFalling = false;
        p.loc = 'hopper';
        // a peg waiting right under the hopper takes the ring straight away
        const under = s.belt.find((b) => b.kind === 'peg' && b.rings < 3 && Math.abs(b.s - HOPPER_S) < 0.012);
        if (under) {
          under.rings++;
          st.assembled++;
        } else s.hopper = p;
        return;
      }
      case 'assembled':
        p.loc = 'bin';
        st.assembledBin++;
        if (p.kind !== 'peg' || p.rings === 0) st.badInAssembledBin++;
        keep(s.bins.assembled, p, BIN_VISIBLE);
        return;
      case 'reject':
        p.loc = 'bin';
        st.rejectBin++;
        if (p.kind === 'peg' && p.rings > 0) st.goodInRejectBin++;
        keep(s.bins.reject, p, BIN_VISIBLE);
        return;
      case 'recirc':
        p.loc = 'bin';
        if (p.kind === 'ring') st.ringsMissed++;
        keep(s.bins.recirc, p, TRAY_VISIBLE);
        return;
    }
  }

  // ---------------------------------------------------------------- sensors

  private sense(io: FieldIO): void {
    const s = this.state;
    const st = this.stats;
    let chainPeg = false;
    let sortArea = false;
    for (const p of s.chain) {
      const r = silhouetteR(p);
      if (p.kind === 'peg' && Math.abs(p.off) < 0.03 && Math.abs(p.x - BYT.indX) < PART.pegR + 0.008) chainPeg = true;
      if (p.off < 0.04 && Math.abs(p.x - BYT.sortSensorX) < r) {
        sortArea = true;
        if (!p.seenSort) {
          p.seenSort = true;
          if (p.kind === 'peg') st.pegsAtSort++;
          else st.ringsAtSort++;
        }
      }
    }
    let beltPeg = false;
    let asmBeam = false;
    let capOff = false;
    let rejectArea = false;
    let gaugeArea = false;
    let probe = GAUGE_UP_MM - (GAUGE_UP_MM - PEG_MM) * s.gaugeExt;
    let contact = false;
    for (const p of s.belt) {
      const r = silhouetteR(p);
      const x = p.x;
      if (p.kind === 'peg' && Math.abs(x - BYT.beltPegX) < r) beltPeg = true;
      if (Math.abs(x - BYT.asmX) < PART.pegR) asmBeam = true;
      if (p.rings > 0 && Math.abs(x - BYT.asmX) < PART.ringRo + 0.015) capOff = true;
      if (Math.abs(x - BYT.rejectSensorX) < r) rejectArea = true;
      if (Math.abs(x - BYT.gaugeX) < r) gaugeArea = true;
      if (Math.abs(p.s - GAUGE_S) <= 0.045) {
        const dia = p.kind === 'peg' ? PEG_MM + RING_MM * p.rings : PEG_MM;
        if (dia >= probe) {
          probe = dia;
          contact = true;
        }
      }
    }
    s.gaugeHead = (GAUGE_UP_MM - probe) / (GAUGE_UP_MM - PEG_MM);
    const mm = probe + (contact ? (this.noise() - 0.5) * 0.04 : 0);
    s.gaugeMm = mm;

    io.setInput(BYT_IN.chainPeg, chainPeg);
    io.setInput(BYT_IN.sortArea, sortArea);
    io.setInput(BYT_IN.hopperFull, !!s.hopper);
    io.setInput(BYT_IN.ringAssembled, !capOff);
    io.setInput(BYT_IN.assemblyDetect, asmBeam);
    io.setInput(BYT_IN.rejectArea, rejectArea);
    io.setInput(BYT_IN.beltPeg, beltPeg);
    io.setInput(BYT_IN.sortReturn, s.sortExt <= 0.02);
    io.setInput(BYT_IN.rejectReturn, s.rejectExt <= 0.02);
    io.setInput(BYT_IN.gaugeArea, gaugeArea);
    io.setAnalogIn(0, mm);
  }

  private alarmKey = '';

  private updateAlarms(): void {
    const s = this.state;
    const key = (s.jammed ? this.jamReason : '') + (s.estop ? '|E' : '');
    if (key === this.alarmKey) return;
    this.alarmKey = key;
    const a: string[] = [];
    if (s.jammed) a.push(this.jamReason);
    if (s.estop) a.push('Emergency stop pressed: actuator power removed');
    this.alarms = a;
  }
}

function approach(v: number, target: number, step: number): number {
  if (v < target) return Math.min(target, v + step);
  if (v > target) return Math.max(target, v - step);
  return v;
}

function keep(list: BytPart[], p: BytPart, max: number): void {
  list.push(p);
  if (list.length > max) list.shift();
}

/** Deterministic hash of an integer to [0, 1). */
function hash(n: number): number {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

// ============================================================================ sample program (Lab 10)

const R = (text: string, comment?: string): RungDef => (comment ? { text, comment } : { text });

const sample: SampleProgram = {
  tags: [
    { name: 'Running', dataType: 'BOOL', description: 'Line running (start/stop seal-in)' },
    { name: 'Peg_Coming', dataType: 'BOOL', description: 'The inductive sensor saw a peg: the next part at the sort area is a peg' },
    { name: 'Peg_Tmr', dataType: 'TIMER', description: 'Peg memory timeout (chain running, no part at the sort area)' },
    { name: 'Sort_OS', dataType: 'BOOL', description: 'One-shot storage' },
    { name: 'Sort_Edge', dataType: 'BOOL', description: 'Part arrived at the sort area (one scan)' },
    { name: 'Sort_Req', dataType: 'BOOL', description: 'Sort pulse in progress' },
    { name: 'Sort_Tmr', dataType: 'TIMER', description: 'Sort solenoid pulse' },
    { name: 'Sort_Ret_Tmr', dataType: 'TIMER', description: 'Sort pusher return watchdog' },
    { name: 'Sort_Fault', dataType: 'BOOL', description: 'Sort pusher did not return (chute jam)' },
    { name: 'Chute_Count', dataType: 'COUNTER', description: 'Rings queued in the assembly chute (CTU on sort, CTD on dispense)' },
    { name: 'Disp_Active', dataType: 'BOOL', description: 'Ring dispense cycle active' },
    { name: 'Disp_Tmr', dataType: 'TIMER', description: 'Ring dispense cycle time' },
    { name: 'Asm_OS', dataType: 'BOOL', description: 'One-shot storage' },
    { name: 'Asm_Edge', dataType: 'BOOL', description: 'Part arrived at the assembly check (one scan)' },
    { name: 'Part_Code', dataType: 'DINT', description: '1 = assembled (good), 0 = reject' },
    { name: 'Track', dataType: 'DINT', dims: [16], description: 'Part tracking FIFO between the assembly check and the reject station' },
    { name: 'Track_Ctl', dataType: 'CONTROL', description: 'Tracking FIFO control' },
    { name: 'Part_Out', dataType: 'DINT', description: 'Code of the part arriving at the reject station' },
    { name: 'Rej_OS', dataType: 'BOOL', description: 'One-shot storage' },
    { name: 'Rej_Edge', dataType: 'BOOL', description: 'Part arrived at the reject station (one scan)' },
    { name: 'Reject_Req', dataType: 'BOOL', description: 'Reject pulse in progress' },
    { name: 'Reject_Tmr', dataType: 'TIMER', description: 'Reject solenoid pulse' },
    { name: 'Gauge_OS', dataType: 'BOOL', description: 'One-shot storage' },
    { name: 'Gauge_Req', dataType: 'BOOL', description: 'Gauging cycle in progress' },
    { name: 'Gauge_Tmr', dataType: 'TIMER', description: 'Gauging cycle time' },
    { name: 'Gauge_mm', dataType: 'REAL', description: 'Last measured diameter (mm)' },
    { name: 'Gauge_Rings', dataType: 'DINT', description: 'Rings on the last gauged part' },
    { name: 'Good_Parts', dataType: 'DINT', description: 'Assembled parts counted at the assembly check' },
    { name: 'Bad_Parts', dataType: 'DINT', description: 'Unassembled parts counted at the assembly check' },
  ],
  rungs: [
    R(
      'XIC S:FS [MOV 5 Chute_Count.ACC ,OTL Chute_Count.DN ,OTL Peg_Coming ] ;',
      'POWER-UP. After a download or a change to Run the PLC cannot see what is on the machine, so it assumes the worst: the chute is full (the dispense cycles count it down; a cam stroke with no ring drops nothing) and the next part at the sort area is a peg (it is not pushed; a ring just goes round to the tray). Guessing the other way could push a 6th ring or a peg into the chute and jam it.',
    ),
    R(
      'XIC Start_PB XIO Running XIC Sort_Fault [RES Track_Ctl ,OTU Sort_Fault ] ;',
      'Restarting after a sort fault: the jam was cleared by emptying the machine, so forget the tracked parts and clear the fault. A normal Stop keeps the tracking: the parts stay on the belt in order.',
    ),
    R('XIO Sort_Sol_Return TON Sort_Ret_Tmr 1000 0 ;', 'SORT PUSHER WATCHDOG. The sort pusher must be back home within 1 s.'),
    R(
      'XIC Sort_Ret_Tmr.DN OTL Sort_Fault ;',
      'Sort pusher stuck (chute jam or stuck solenoid): stop the line and light the red lamp. Start clears it once the pusher is home.',
    ),
    R(
      '[XIC Start_PB ,XIC Running ] XIC Stop_PB XIC E_Stop XIO Sort_Fault OTE Running ;',
      'Start/stop seal-in. Stop_PB and E_Stop are normally closed contacts (ON when healthy).',
    ),
    R('XIC Running [OTE Chain_Conveyor ,OTE Belt_Conveyor ,OTE Stack_Green ] ;', 'Run both conveyors while the line is running.'),
    R(
      'XIC Chain_Peg_Detect OTL Peg_Coming ;',
      'SORTING. The inductive sensor only sees metal pegs. Remember that the next part to reach the sort area is a peg.',
    ),
    R(
      'XIC Peg_Coming XIO Chain_Peg_Detect XIC Chain_Conveyor TON Peg_Tmr 800 0 ;',
      'A peg that has left the inductive sensor reaches the sort area within 0.4 s of chain travel. If no part arrives within 0.8 s, the memory is stale (the power-up guess, or a part taken off the chain).',
    ),
    R('XIC Peg_Tmr.DN OTU Peg_Coming ;', 'Forget a stale peg memory.'),
    R('XIC Sort_Area_Detect ONS Sort_OS OTE Sort_Edge ;', 'One-shot when a part arrives at the sort area.'),
    R(
      'XIC Sort_Edge XIO Peg_Coming XIC Running XIC Sort_Sol_Return XIO Chute_Count.DN OTL Sort_Req ;',
      'No peg memory: the part is a ring. Sort it when the pusher is home and the chute holds fewer than 5 rings (a 6th would jam).',
    ),
    R('XIC Sort_Edge OTU Peg_Coming ;', 'The part has reached the sort area: clear the peg memory.'),
    R('XIC Sort_Req TON Sort_Tmr 300 0 ;', 'Sort pulse length.'),
    R('XIC Sort_Req XIO Sort_Tmr.DN OTE Sort_Solenoid ;', 'Fire the sorting solenoid for 300 ms.'),
    R('XIC Sort_Req CTU Chute_Count 5 0 ;', 'Count every ring pushed into the chute (queue count up).'),
    R('XIC Sort_Tmr.DN OTU Sort_Req ;', 'End of the sort pulse.'),
    R(
      '[XIO Hopper_Full XIC Running GRT Chute_Count.ACC 0 ,XIC Disp_Active ] XIO Disp_Tmr.DN OTE Disp_Active ;',
      'DISPENSING. Start a dispense cycle when the hopper is empty and rings are queued in the chute.',
    ),
    R('XIC Disp_Active TON Disp_Tmr 1200 0 ;', 'Dispense cycle time (gives the ring time to drop into the hopper).'),
    R(
      'XIC Disp_Active LES Disp_Tmr.ACC 800 OTE Ring_Dispense_Sol ;',
      'Turn the 45 degree cam and hold it open for 800 ms: one ring drops into the hopper. A ring sorted into an empty chute needs about 0.6 s to slide down to the cam, so a shorter pulse would miss it and the queue count would fall behind the rings in the chute.',
    ),
    R('XIC Disp_Active CTD Chute_Count 5 0 ;', 'One ring less in the chute (queue count down).'),
    R('XIC Assembly_Detect ONS Asm_OS OTE Asm_Edge ;', 'ASSEMBLY CHECK. One-shot when a part breaks the thru-beam.'),
    R(
      'XIC Asm_Edge [XIO Ring_Assembled MOV 1 Part_Code ,XIC Ring_Assembled MOV 0 Part_Code ] ;',
      'Ring_Assembled is normally ON and goes OFF for a peg with a ring: 1 = assembled, 0 = reject.',
    ),
    R('XIC Asm_Edge FFL Part_Code Track[0] Track_Ctl 16 0 ;', 'Load the result into the tracking FIFO (parts stay in order on the belt).'),
    R('XIC Asm_Edge [EQU Part_Code 1 ADD Good_Parts 1 Good_Parts ,EQU Part_Code 0 ADD Bad_Parts 1 Bad_Parts ] ;', 'Production counters.'),
    R('XIC Gauge_Area_Detect ONS Gauge_OS OTL Gauge_Req ;', 'GAUGING. A part arrives under the gauging head.'),
    R('XIC Gauge_Req TON Gauge_Tmr 500 0 ;', 'Gauging cycle time.'),
    R('XIC Gauge_Req XIO Gauge_Tmr.DN OTE Gauge_Head_Sol ;', 'Lower the head onto the part (it holds the part while measuring).'),
    R('XIC Gauge_Req GEQ Gauge_Tmr.ACC 350 MOV Gauge_Head Gauge_mm ;', 'Read the diameter once the head has settled (0-5 V = 30-35 mm).'),
    R('XIC Gauge_Tmr.DN [SUB Gauge_mm 30.0 Gauge_Rings ,OTU Gauge_Req ] ;', 'Rings on the part = diameter - 30 mm (1 mm per ring). Raise the head.'),
    R('XIC Reject_Area_Detect ONS Rej_OS OTE Rej_Edge ;', 'REJECT. One-shot when a part arrives at the reject station.'),
    R('XIC Rej_Edge FFU Track[0] Part_Out Track_Ctl 16 0 ;', 'Unload the oldest tracked part (an empty FIFO returns 0: reject).'),
    R('XIC Rej_Edge EQU Part_Out 0 OTL Reject_Req ;', 'Unassembled part: reject it.'),
    R('XIC Reject_Req TON Reject_Tmr 300 0 ;', 'Reject pulse length.'),
    R('XIC Reject_Req XIO Reject_Tmr.DN OTE Reject_Solenoid ;', 'Fire the reject solenoid for 300 ms.'),
    R('XIC Reject_Tmr.DN OTU Reject_Req ;', 'End of the reject pulse.'),
    R('[XIC Chute_Count.DN ,XIO Running XIO Sort_Fault XIC E_Stop ] OTE Stack_Amber ;', 'STACK LIGHT. Amber: chute full, or line stopped and ready to start.'),
    R('[XIC Sort_Fault ,XIO E_Stop ] OTE Stack_Red ;', 'Red: sort pusher fault, or the E-stop is pressed (E_Stop is N/C: OFF when pressed).'),
  ],
};

// ============================================================================ definition

export const bytronicDef: MachineDef = {
  kind: 'bytronic',
  title: 'Bytronic Industrial Control Trainer',
  description:
    'Peg and ring assembly line. A chain conveyor carries a random mix of metal pegs and plastic rings past an inductive sensor to the sort area, ' +
    'where rings are pushed into an inclined assembly chute (5 rings max; a 6th jams the sort pusher). Pegs transfer to the belt conveyor and pick up a ring ' +
    'released into the hopper by the 45 deg cam. The assembly is checked (thru-beam + capacitive), gauged (0-5 V = 30-35 mm) and unassembled parts are rejected. ' +
    'Additions to the standard I/O: E-stop (input 12, N/C, also hardwired) and a stack light on outputs 6-8 (green/amber/red).',
  io: {
    inputs: [
      { point: 0, tag: 'Chain_Peg_Detect', description: 'Chain peg detect (inductive, metal pegs only)' },
      { point: 1, tag: 'Sort_Area_Detect', description: 'Sort area detect (diffuse IR)' },
      { point: 2, tag: 'Hopper_Full', description: 'Assembly hopper full' },
      { point: 3, tag: 'Ring_Assembled', description: 'Ring assembled (capacitive, normally ON, OFF for an assembled part)' },
      { point: 4, tag: 'Assembly_Detect', description: 'Assembly detect (fibre-optic thru-beam)' },
      { point: 5, tag: 'Reject_Area_Detect', description: 'Reject area detect' },
      { point: 6, tag: 'Start_PB', description: 'Start pushbutton (N/O)' },
      { point: 7, tag: 'Stop_PB', description: 'Stop pushbutton (N/C)' },
      { point: 8, tag: 'Belt_Peg_Detect', description: 'Belt peg detect' },
      { point: 9, tag: 'Sort_Sol_Return', description: 'Sort solenoid returned' },
      { point: 10, tag: 'Reject_Sol_Return', description: 'Reject solenoid returned' },
      { point: 11, tag: 'Gauge_Area_Detect', description: 'Gauging head area detect' },
      { point: 12, tag: 'E_Stop', description: 'Emergency stop (N/C, ON when healthy; also hardwired to actuator power)' },
    ],
    outputs: [
      { point: 0, tag: 'Chain_Conveyor', description: 'Chain conveyor motor' },
      { point: 1, tag: 'Sort_Solenoid', description: 'Sorting solenoid' },
      { point: 2, tag: 'Ring_Dispense_Sol', description: 'Ring dispensing solenoid (45 deg cam)' },
      { point: 3, tag: 'Reject_Solenoid', description: 'Reject solenoid' },
      { point: 4, tag: 'Belt_Conveyor', description: 'Belt conveyor motor' },
      { point: 5, tag: 'Gauge_Head_Sol', description: 'Gauging head solenoid' },
      { point: 6, tag: 'Stack_Green', description: 'Stack light green' },
      { point: 7, tag: 'Stack_Amber', description: 'Stack light amber' },
      { point: 8, tag: 'Stack_Red', description: 'Stack light red' },
    ],
    analogIn: [{ channel: 0, tag: 'Gauge_Head', description: 'Gauging head', range: '0-5V', lowEng: 30, highEng: 35, units: 'mm' }],
  },
  create: (seed = 1) => new BytronicMachine(seed),
  sample,
};
