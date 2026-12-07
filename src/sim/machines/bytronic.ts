/**
 * Bytronic Industrial Control Trainer - the flagship assembly/sorting rig, set
 * up as an exact replica of the trainee's project BytronicsMc_1 (controller
 * "Template", compact controller with embedded I/O: see the rack layout and
 * src/sim/projects/bytronicsMc1.ts). The bay starts with that project running;
 * its 15-rung MainRoutine runs the plant unmodified.
 *
 * Physical flow (bay-local metres, Y up, +Z toward the aisle):
 *  - A gravity magazine drops a seeded random mix of metal pegs and plastic rings
 *    onto the upper CHAIN conveyor (back of the bench, runs +X). The chain carries
 *    flight dogs at a fixed pitch (3.6 s of chain travel); the magazine puts at most
 *    one part in front of each flight, and now and then a flight goes by empty.
 *  - CHAIN_PEG_DETECT (inductive, mounted just above peg height so flat rings pass
 *    under it) sees metal pegs only; SORT_AREA_DETECT (diffuse IR) sees any part.
 *    A peg takes about 1.7 s from the peg sensor until it has left the sort sensor,
 *    and the part on the next flight reaches the sort sensor about 4.7 s after it.
 *  - The SORTING_SOLENOID pusher pushes parts off the chain into the inclined
 *    assembly chute (+Z). The chute holds 6 rings; a 7th ring (or any peg) jams
 *    at the chute mouth: the pusher is stuck until the machine is reset.
 *  - Pegs are deflected at the chain end onto a slide down to the lower BELT
 *    conveyor (front of the bench, runs -X); rings left on the chain fall off its
 *    end into the ring overflow tray (counted as ringsOverflow). They never reach
 *    the belt.
 *  - The RING_DISPENSING_SOLENOID turns a 45 deg cam escapement at the bottom of
 *    the chute: one ring per cam cycle drops into the hopper above the belt
 *    (ASSEMBLY_HOPPER_FULL). A ring arriving at the gate while the cam is open drops
 *    straight through. A peg passing under the loaded hopper picks the ring up,
 *    about 6 s after the peg sensor saw it.
 *  - RING_ASSEMBLED (capacitive, normally ON, OFF while a peg with a ring is in front
 *    of it) is upstream of ASSEMBLY_DETECT (fibre thru-beam, ON while the beam is
 *    clear, OFF while a part breaks it), with no overlap: a part has left the ring
 *    sensor before it breaks the beam.
 *  - The gauging head (Gauge_Head_Sol) lowers onto the part under it and measures
 *    its diameter on the analog input (30.0 mm bare peg, +1.0 mm per ring,
 *    0-5 V = 30-35 mm; head up reads 35.0 mm). A lowered head holds the part
 *    under it and stops parts behind it. Never energised, it is out of the way.
 *  - REJECT_AREA_DETECT looks down at the belt in line with the REJECT_SOLENOID
 *    pusher. The reject pusher is a fast short-stroke cylinder: it ejects a peg into
 *    the REJECT bin within 60 ms. Everything else falls off the belt end into the
 *    ASSEMBLED bin.
 *
 * The sort pusher and the gauge head take 150 ms per stroke, the reject pusher
 * 60 ms (spring return when the output is off); conveyors only run while their
 * output is on. A hardwired E-stop removes actuator and motor power regardless
 * of the PLC outputs.
 *
 * BytronicsMc_1 on this plant sorts, assembles and rejects without a jam while
 * the line runs nonstop. Its logic also has limits. The plant shows them as the
 * real trainer would, and nothing here works around them
 * (src/sim/__tests__/bytronicsMc1Run.test.ts tests them):
 *  - A peg holds off the sort for a fixed 3 s (TON Clear, started by
 *    CHAIN_PEG_DETECT), and the timer keeps timing while the chain stands. The peg
 *    needs about 1.7 s of it, so a Stop or E-stop of 1.3 s or more, with a peg past
 *    the peg sensor and not yet clear of the sort sensor, lets the sort fire on that
 *    peg: it jams the chute mouth.
 *  - E_Stop (input 12) is not in the logic. Running stays latched through an E-stop,
 *    so the line starts again on release without Start. A reject pulse during the
 *    E-stop cannot move the unpowered pusher, so that peg goes on to the ASSEMBLED bin.
 *  - Only a download clears the reject tracking FIFO (CNTRL). Emptying the machine
 *    (Reset machine) with a part between ASSEMBLY_DETECT and REJECT_AREA_DETECT
 *    leaves that part's entry behind, and every later part is judged on the result
 *    of the part before it.
 *  - The first scan after a download resets Ring_Queue (S:FS) whatever the chute
 *    holds. Rings left in the chute are not counted, so a later run of rings
 *    overfills the chute.
 * After a jam or with a stale FIFO or count, the way out is Reset machine, then a
 * download (Open or Load default): an empty machine matches the project's power-up state.
 */
import { BaseMachine, rng } from '../machineBase';
import { bytronicsMc2Project } from '../projects/bytronicsMc2';
import type { FieldIO, MachineDef, PanelControl, SampleProgram } from '../types';
import type { RungDef } from '../../plc';
import { sampleProject } from '../rack';
import { bytronicsMc1Project, COMPACT_EMBEDDED_CONTROLLER, EMBEDDED_AIO, EMBEDDED_DIO } from '../projects/bytronicsMc1';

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
  chain: { x0: -0.75, x1: 2.05, z: -1.3, y: 1.25, width: 0.09, speed: 0.12 },
  /** Flight dogs on the chain: pitch (3.6 s of chain travel), dog thickness and height */
  flightPitch: 0.432,
  dogT: 0.01,
  dogH: 0.022,
  /** Lower belt conveyor: top surface y, centreline z, runs -X from x0 to x1 */
  belt: { x0: 2.15, x1: -1.65, z: -0.75, y: 1.0, width: 0.14, speed: 0.2 },
  /** Magazine (emitter) over the chain: a part reaches the peg sensor about 10 s after it drops */
  emitX: 0.35,
  /** Inductive chain peg sensor */
  indX: 1.55,
  /** Sort area IR sensor (looks down at the chain) */
  sortSensorX: 1.7,
  /** Sort pusher / chute / hopper centre */
  sortX: 1.7,
  /** Pegs are deflected off the chain onto the transfer slide here */
  pegExitX: 1.98,
  /** Transfer slide (x, from chain to belt) */
  slideX: 2.0,
  /** Inclined assembly chute: mouth at the chain, gate (cam) above the belt */
  chuteMouth: { y: 1.24, z: -1.215 },
  chuteGate: { y: 1.115, z: -0.835 },
  chutePitch: 0.072,
  chuteCapacity: 6,
  /** Ring resting in the hopper (centre) */
  hopper: { y: 1.083, z: -0.75 },
  beltPegX: 1.88,
  /** Ring Assembled (capacitive) sensor, upstream of the Assembly Detect thru-beam */
  capX: 1.2,
  /** Assembly Detect (fibre thru-beam) */
  asmX: 1.05,
  gaugeX: 0.25,
  /** Reject area sensor and reject pusher, in line */
  rejectSensorX: -0.75,
  rejectX: -0.75,
  /** Bins: centre x/z, floor y, inner half sizes */
  binAssembled: { x: -1.9, z: -0.75, floor: 0.795, hx: 0.15, hz: 0.13, h: 0.12 },
  binReject: { x: -0.75, z: -0.43, floor: 0.795, hx: 0.15, hz: 0.11, h: 0.1 },
  /** Ring overflow tray under the chain end */
  trayOverflow: { x: 2.26, z: -1.3, floor: 0.795, hx: 0.12, hz: 0.12, h: 0.06 },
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
/** A flight picks up the next part from the magazine as its dog passes this point */
const FEED_S = EMIT_S - 0.03;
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
export const CHUTE_LEN = Math.hypot(BYT.chuteGate.z - BYT.chuteMouth.z, BYT.chuteMouth.y - BYT.chuteGate.y);
/** Chute incline (rad): rings in the chute are tilted about X by this angle */
export const CHUTE_TILT = Math.atan2(BYT.chuteMouth.y - BYT.chuteGate.y, BYT.chuteGate.z - BYT.chuteMouth.z);
/** Rings slide down the steep chute quickly: from the mouth to the gate in about 0.22 s */
const CHUTE_SLIDE_SPEED = 1.8;
/** Minimum centre distance between queued parts */
const MIN_PITCH = 0.075;
const FACE_HALF = 0.045;
/** Lateral offset at which a part leaves the chain (into the chute) / the belt (into the reject bin) */
const CHAIN_EXIT_OFF = 0.07;
const BELT_EXIT_OFF = 0.085;
/** Stroke time of the sort pusher and the gauge head (s) */
export const STROKE_S = 0.15;
/** Stroke time of the short-stroke reject pusher (s): a reject pulse of 100 ms ejects the part */
export const REJECT_STROKE_S = 0.06;
const CAM_RATE = 45 / STROKE_S;
/** The ring in the hopper hangs with its upstream (+X) lip low so a passing peg catches it */
const HOPPER_ROLL = -0.3;
const CONVEYOR_ACCEL = 2; // m/s^2
const BIN_VISIBLE = 24;
const TRAY_VISIBLE = 18;
/** Chance that the magazine leaves a flight empty (random kits only) */
const FEED_GAP = 0.12;
/** Gauge: probe reading with the head up and per-ring growth */
const GAUGE_UP_MM = 35;
const PEG_MM = 30;
const RING_MM = 1;

/** Distance from a flight dog to the centre of the part it carries. */
export function flightOffset(kind: 'peg' | 'ring'): number {
  return BYT.dogT / 2 + (kind === 'peg' ? PART.pegR : PART.ringRo);
}

// ============================================================================ I/O

/** Input points (embedded discrete I/O, Local:1:I.Data.x). 0..8 as in BytronicsMc_1. */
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

/** Output points (embedded discrete I/O, Local:1:O.Data.x). 0..4 as in BytronicsMc_1. */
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
type FlyDest = 'hopper' | 'assembled' | 'reject' | 'overflow';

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
  bins: { assembled: BytPart[]; reject: BytPart[]; overflow: BytPart[] };
  /** Next parts in the magazine (bottom first) */
  magazine: BytPartKind[];
  /** Chain path coordinate of the first flight dog, 0 .. BYT.flightPitch (the others follow at the pitch) */
  flightPhase: number;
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
  /** Rings that were not sorted and fell off the chain end into the ring overflow tray */
  ringsOverflow: number;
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
    ringsOverflow: 0,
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

/**
 * Chain path coordinates of the flight dogs on the top run for a flight phase
 * (BytronicState.flightPhase), upstream first, up to the dog turning round the
 * head sprocket. The 3D view draws the dogs from this.
 */
export function flightDogs(phase: number): number[] {
  const pitch = BYT.flightPitch;
  const dogs: number[] = [];
  let sp = phase % pitch;
  if (sp < 0) sp += pitch;
  for (; sp <= CHAIN_LEN + 0.01; sp += pitch) dogs.push(sp);
  return dogs;
}

// ============================================================================ machine

export class BytronicMachine extends BaseMachine {
  readonly state: BytronicState;
  override stats: BytronicStats = newStats();
  private readonly mix: () => number;
  private readonly noise: () => number;
  private queue: BytPartKind[] = [];
  private nextId = 1;
  private camArmed = true;
  private manualOnly = false;
  private ringFalling = false;
  private jamReason = '';
  private binSlots = { assembled: 0, reject: 0, overflow: 0 };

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
      bins: { assembled: [], reject: [], overflow: [] },
      magazine: [],
      // the first flight reaches the magazine about 0.4 s after the chain starts; the phase is the
      // first dog's position (0 .. pitch), so every dog on the top run is in place before the chain moves
      flightPhase: (FEED_S - 0.05) % BYT.flightPitch,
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
    s.bins.overflow.length = 0;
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
    this.binSlots = { assembled: 0, reject: 0, overflow: 0 };
    this.stats = newStats();
    this.alarms = [];
    this.alarmKey = '';
    this.manualOnly = false;
    this.queue.length = 0;
    this.refillQueue();
  }

  /** Drive the panel and sensor inputs from the plant as it stands (no time passes). */
  prime(io: FieldIO): void {
    this.writeControls(io);
    this.sense(io);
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

    // ---- pneumatics: 150 ms stroke (reject: 60 ms), spring return; a jammed sort pusher cannot move
    const k = dt / STROKE_S;
    if (!s.jammed) s.sortExt = approach(s.sortExt, out(BYT_OUT.sort) ? 1 : 0, k);
    s.rejectExt = approach(s.rejectExt, out(BYT_OUT.reject) ? 1 : 0, dt / REJECT_STROKE_S);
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
   * mix where a few pegs find no ring (rejects) and the chute never fills up.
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

  /**
   * The chain's flight dogs move with the chain. As a dog passes the magazine it
   * takes the next part (at most one per flight); the random kits now and then
   * leave a flight empty.
   */
  private emit(dChain: number): void {
    const s = this.state;
    const pitch = BYT.flightPitch;
    const before = s.flightPhase;
    s.flightPhase = (before + dChain) % pitch;
    if (dChain <= 0) return;
    // distance the nearest dog upstream of the feed point still had to go
    const gap = (((FEED_S - before) % pitch) + pitch) % pitch;
    if (gap <= 0 || gap > dChain) return;
    if (!this.manualOnly && this.mix() < FEED_GAP) return;
    const kind = this.queue.shift();
    if (!kind) return;
    this.refillQueue();
    const p = this.newPart(kind);
    p.loc = 'chain';
    // the part sits in front of the dog (moveChain moves both by this step's travel)
    p.s = FEED_S - gap + flightOffset(kind);
    this.placeChain(p);
    s.chain.push(p);
    if (kind === 'peg') this.stats.pegsEmitted++;
    else this.stats.ringsEmitted++;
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
      dest: 'overflow',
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
        // an unsorted ring falls off the chain end into the ring overflow tray
        s.chain.splice(i--, 1);
        this.launch(p, 'overflow');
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
        this.jamAt(
          p,
          p.kind === 'ring' ? `Assembly chute full (${BYT.chuteCapacity} rings): ring jammed the sort pusher` : 'Peg pushed into the ring chute: sort pusher jammed',
        );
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
    const bin = dest === 'assembled' ? BYT.binAssembled : dest === 'reject' ? BYT.binReject : BYT.trayOverflow;
    const cap = dest === 'overflow' ? TRAY_VISIBLE : BIN_VISIBLE;
    const slot = this.binSlots[dest]++ % cap;
    const h = hash(slot + (dest === 'reject' ? 101 : dest === 'overflow' ? 211 : 7));
    let x: number, y: number, z: number, tilt: number, roll: number;
    if (dest === 'overflow') {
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
    this.launchTo(p, dest, x, y, z, dest === 'overflow' ? 0.28 : 0.3, tilt, roll);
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
      case 'overflow':
        p.loc = 'bin';
        if (p.kind === 'ring') st.ringsOverflow++;
        keep(s.bins.overflow, p, TRAY_VISIBLE);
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
      if (p.rings > 0 && Math.abs(x - BYT.capX) < PART.ringRo + 0.015) capOff = true;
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
    // thru-beam receiver: ON while it sees the light, OFF while a part breaks the beam
    io.setInput(BYT_IN.assemblyDetect, !asmBeam);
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

/** LogixSim's own sample solution (not the trainee's project), on the renamed I/O. */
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
    { name: 'Ring_Seen', dataType: 'BOOL', description: 'The ring sensor saw a ring on the part heading for the thru-beam' },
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
      'XIC S:FS [MOV 6 Chute_Count.ACC ,OTL Chute_Count.DN ,OTL Peg_Coming ] ;',
      'POWER-UP. After a download or a change to Run the PLC cannot see what is on the machine, so it assumes the worst: the chute is full (the dispense cycles count it down; a cam stroke with no ring drops nothing) and the next part at the sort area is a peg (it is not pushed; a ring just goes on to the overflow tray). Guessing the other way could push a 7th ring or a peg into the chute and jam it.',
    ),
    R(
      'XIC START XIO Running XIC Sort_Fault [RES Track_Ctl ,OTU Sort_Fault ] ;',
      'Restarting after a sort fault: the jam was cleared by emptying the machine, so forget the tracked parts and clear the fault. A normal Stop keeps the tracking: the parts stay on the belt in order.',
    ),
    R('XIO Sort_Sol_Return TON Sort_Ret_Tmr 1000 0 ;', 'SORT PUSHER WATCHDOG. The sort pusher must be back home within 1 s.'),
    R(
      'XIC Sort_Ret_Tmr.DN OTL Sort_Fault ;',
      'Sort pusher stuck (chute jam or stuck solenoid): stop the line and light the red lamp. START clears it once the pusher is home.',
    ),
    R(
      '[XIC START ,XIC Running ] XIC STOP XIC E_Stop XIO Sort_Fault OTE Running ;',
      'Start/stop seal-in. STOP and E_Stop are normally closed contacts (ON when healthy).',
    ),
    R('XIC Running [OTE CHAIN_CONVEYOR ,OTE BELT_CONVEYOR ,OTE Stack_Green ] ;', 'Run both conveyors while the line is running.'),
    R(
      'XIC CHAIN_PEG_DETECT OTL Peg_Coming ;',
      'SORTING. The inductive sensor only sees metal pegs. Remember that the next part to reach the sort area is a peg.',
    ),
    R(
      'XIC Peg_Coming XIO CHAIN_PEG_DETECT XIC CHAIN_CONVEYOR TON Peg_Tmr 1500 0 ;',
      'A peg that has left the inductive sensor reaches the sort area within 0.8 s of chain travel. If no part arrives within 1.5 s, the memory is stale (the power-up guess, or a part taken off the chain).',
    ),
    R('XIC Peg_Tmr.DN OTU Peg_Coming ;', 'Forget a stale peg memory.'),
    R('XIC SORT_AREA_DETECT ONS Sort_OS OTE Sort_Edge ;', 'One-shot when a part arrives at the sort area.'),
    R(
      'XIC Sort_Edge XIO Peg_Coming XIC Running XIC Sort_Sol_Return XIO Chute_Count.DN OTL Sort_Req ;',
      'No peg memory: the part is a ring. Sort it when the pusher is home and the chute holds fewer than 6 rings (a 7th would jam).',
    ),
    R('XIC Sort_Edge OTU Peg_Coming ;', 'The part has reached the sort area: clear the peg memory.'),
    R('XIC Sort_Req TON Sort_Tmr 300 0 ;', 'Sort pulse length.'),
    R('XIC Sort_Req XIO Sort_Tmr.DN OTE SORTING_SOLENOID ;', 'Fire the sorting solenoid for 300 ms.'),
    R('XIC Sort_Req CTU Chute_Count 6 0 ;', 'Count every ring pushed into the chute (queue count up).'),
    R('XIC Sort_Tmr.DN OTU Sort_Req ;', 'End of the sort pulse.'),
    R(
      '[XIO ASSEMBLY_HOPPER_FULL XIC Running GRT Chute_Count.ACC 0 ,XIC Disp_Active ] XIO Disp_Tmr.DN OTE Disp_Active ;',
      'DISPENSING. Start a dispense cycle when the hopper is empty and rings are queued in the chute.',
    ),
    R('XIC Disp_Active TON Disp_Tmr 1200 0 ;', 'Dispense cycle time (gives the ring time to drop into the hopper).'),
    R(
      'XIC Disp_Active LES Disp_Tmr.ACC 800 OTE RING_DISPENSING_SOLENOID ;',
      'Turn the 45 degree cam and hold it open for 800 ms: one ring drops into the hopper. A ring sorted into an empty chute needs about 0.3 s to reach the cam, so it is caught by the same cam stroke and the queue count stays right.',
    ),
    R('XIC Disp_Active CTD Chute_Count 6 0 ;', 'One ring less in the chute (queue count down).'),
    R(
      'XIO RING_ASSEMBLED OTL Ring_Seen ;',
      'ASSEMBLY CHECK. RING_ASSEMBLED (capacitive) is normally ON and goes OFF while a peg with a ring passes it, just before the thru-beam: remember it.',
    ),
    R('XIO ASSEMBLY_DETECT ONS Asm_OS OTE Asm_Edge ;', 'One-shot when a part breaks the thru-beam (ASSEMBLY_DETECT is ON while the beam is clear).'),
    R('XIC Asm_Edge [XIC Ring_Seen MOV 1 Part_Code ,XIO Ring_Seen MOV 0 Part_Code ] ;', '1 = assembled (the ring sensor saw a ring on this part), 0 = reject.'),
    R('XIC Asm_Edge FFL Part_Code Track[0] Track_Ctl 16 0 ;', 'Load the result into the tracking FIFO (parts stay in order on the belt).'),
    R('XIC Asm_Edge [EQU Part_Code 1 ADD Good_Parts 1 Good_Parts ,EQU Part_Code 0 ADD Bad_Parts 1 Bad_Parts ] ;', 'Production counters.'),
    R('XIC Asm_Edge OTU Ring_Seen ;', 'Ready for the next part.'),
    R('XIC Gauge_Area_Detect ONS Gauge_OS OTL Gauge_Req ;', 'GAUGING. A part arrives under the gauging head.'),
    R('XIC Gauge_Req TON Gauge_Tmr 500 0 ;', 'Gauging cycle time.'),
    R('XIC Gauge_Req XIO Gauge_Tmr.DN OTE Gauge_Head_Sol ;', 'Lower the head onto the part (it holds the part while measuring).'),
    R('XIC Gauge_Req GEQ Gauge_Tmr.ACC 350 MOV Gauge_Head Gauge_mm ;', 'Read the diameter once the head has settled (0-5 V = 30-35 mm).'),
    R('XIC Gauge_Tmr.DN [SUB Gauge_mm 30.0 Gauge_Rings ,OTU Gauge_Req ] ;', 'Rings on the part = diameter - 30 mm (1 mm per ring). Raise the head.'),
    R('XIC REJECT_AREA_DETECT ONS Rej_OS OTE Rej_Edge ;', 'REJECT. One-shot when a part arrives at the reject station.'),
    R('XIC Rej_Edge FFU Track[0] Part_Out Track_Ctl 16 0 ;', 'Unload the oldest tracked part (an empty FIFO returns 0: reject).'),
    R('XIC Rej_Edge EQU Part_Out 0 OTL Reject_Req ;', 'Unassembled part: reject it.'),
    R('XIC Reject_Req TON Reject_Tmr 300 0 ;', 'Reject pulse length.'),
    R('XIC Reject_Req XIO Reject_Tmr.DN OTE REJECT_SOLENOID ;', 'Fire the reject solenoid for 300 ms.'),
    R('XIC Reject_Tmr.DN OTU Reject_Req ;', 'End of the reject pulse.'),
    R('[XIC Chute_Count.DN ,XIO Running XIO Sort_Fault XIC E_Stop ] OTE Stack_Amber ;', 'STACK LIGHT. Amber: chute full, or line stopped and ready to start.'),
    R('[XIC Sort_Fault ,XIO E_Stop ] OTE Stack_Red ;', 'Red: sort pusher fault, or the E-stop is pressed (E_Stop is N/C: OFF when pressed).'),
  ],
};

// ============================================================================ definition

/** The trainee's original project: its controller and embedded I/O are the bay's hardware. */
const REPLICA = bytronicsMc1Project();
const slotOf = (catalog: string): number => REPLICA.modules!.find((m) => m.catalog === catalog)!.slot;

export const BYTRONICS_MC1_PRESET_ID = 'bytronicsMc1';
export const LAB10_PRESET_ID = 'lab10Sample';
export const BYTRONICS_MC2_PRESET_ID = 'bytronicsMc2';

export const bytronicDef: MachineDef = {
  kind: 'bytronic',
  title: 'Bytronic Industrial Control Trainer',
  description:
    "Replicates BytronicsMc_1, the trainee's original project. The bay has its controller Template (compact controller with embedded I/O, " +
    '16 in / 16 out on Local:1 and 4 analog in / 2 analog out on Local:2), and its 15-rung MainRoutine runs the trainer unmodified. ' +
    'Peg and ring assembly line. A chain conveyor with flight dogs carries a random mix of metal pegs and plastic rings past an inductive sensor to the sort area, ' +
    'where rings are pushed into an inclined assembly chute (6 rings max; a 7th jams the sort pusher; unsorted rings fall into the overflow tray). Pegs transfer to the ' +
    'belt conveyor and pick up a ring released into the hopper by the 45 deg cam. The assembly is checked (capacitive ring sensor, then a thru-beam), gauged ' +
    '(0-5 V = 30-35 mm) and unassembled pegs are rejected. Extra points on the embedded I/O: pusher home switches (inputs 9, 10), gauge area (11), ' +
    'E-stop (input 12, N/C, also hardwired), gauge head (output 5) and a stack light on outputs 6-8 (green/amber/red).',
  io: {
    inputs: [
      { point: 0, tag: 'CHAIN_PEG_DETECT', description: 'Chain peg detect (inductive, metal pegs only)' },
      { point: 1, tag: 'SORT_AREA_DETECT', description: 'Sort area detect (diffuse IR, ON when a part is at the sort station)' },
      { point: 2, tag: 'ASSEMBLY_HOPPER_FULL', description: 'Assembly hopper full (a ring is waiting in the hopper)' },
      { point: 3, tag: 'RING_ASSEMBLED', description: 'Ring assembled (capacitive, normally ON, OFF while a peg with a ring passes)' },
      { point: 4, tag: 'ASSEMBLY_DETECT', description: 'Assembly detect (fibre-optic thru-beam, ON while clear, OFF when a part breaks the beam)' },
      { point: 5, tag: 'REJECT_AREA_DETECT', description: 'Reject area detect (ON when a part is at the reject pusher)' },
      { point: 6, tag: 'START', description: 'Start pushbutton (N/O)' },
      { point: 7, tag: 'STOP', description: 'Stop pushbutton (N/C)' },
      { point: 8, tag: 'BELT_PEG_DETECT', description: 'Belt peg detect' },
      { point: 9, tag: 'Sort_Sol_Return', description: 'Sort solenoid returned' },
      { point: 10, tag: 'Reject_Sol_Return', description: 'Reject solenoid returned' },
      { point: 11, tag: 'Gauge_Area_Detect', description: 'Gauging head area detect' },
      { point: 12, tag: 'E_Stop', description: 'Emergency stop (N/C, ON when healthy; also hardwired to actuator power)' },
    ],
    outputs: [
      { point: 0, tag: 'CHAIN_CONVEYOR', description: 'Chain conveyor motor' },
      { point: 1, tag: 'SORTING_SOLENOID', description: 'Sorting solenoid' },
      { point: 2, tag: 'RING_DISPENSING_SOLENOID', description: 'Ring dispensing solenoid (45 deg cam)' },
      { point: 3, tag: 'REJECT_SOLENOID', description: 'Reject solenoid' },
      { point: 4, tag: 'BELT_CONVEYOR', description: 'Belt conveyor motor' },
      { point: 5, tag: 'Gauge_Head_Sol', description: 'Gauging head solenoid' },
      { point: 6, tag: 'Stack_Green', description: 'Stack light green' },
      { point: 7, tag: 'Stack_Amber', description: 'Stack light amber' },
      { point: 8, tag: 'Stack_Red', description: 'Stack light red' },
    ],
    analogIn: [{ channel: 0, tag: 'Gauge_Head', description: 'Gauging head', range: '0-5V', lowEng: 30, highEng: 35, units: 'mm' }],
  },
  create: (seed = 1) => new BytronicMachine(seed),
  sample,
  rack: {
    controller: { name: REPLICA.controller.name, catalog: REPLICA.controller.catalog ?? COMPACT_EMBEDDED_CONTROLLER },
    modules: REPLICA.modules!,
    slots: { di: slotOf(EMBEDDED_DIO), do: slotOf(EMBEDDED_DIO), ai: slotOf(EMBEDDED_AIO), ao: slotOf(EMBEDDED_AIO) },
    // the gauge amplifier puts out 0-5 V for 30-35 mm whatever the project configures
    deviceScaling: true,
  },
  presets: [
    {
      id: BYTRONICS_MC1_PRESET_ID,
      name: 'BytronicsMc_1',
      description: "The trainee's original project (controller Template), imported unchanged from their project archive.",
      project: bytronicsMc1Project,
      default: true,
    },
    {
      id: LAB10_PRESET_ID,
      name: 'Lab 10 sample',
      description: 'LogixSim sample solution: sorts, assembles, gauges and rejects',
      project: () => sampleProject(bytronicDef),
    },
    {
      id: BYTRONICS_MC2_PRESET_ID,
      name: 'BytronicsMc_2',
      description: 'BytronicsMc_1 with its Stop/E-stop, reset and ring-count weak spots fixed (see the comparison).',
      project: bytronicsMc2Project,
    },
  ],
};
