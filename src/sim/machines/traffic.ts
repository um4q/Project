/**
 * Traffic Light Intersection (spec 6.2, coursework Lab 17).
 *
 * A tabletop model town: two roads cross in the middle of a 7.2 x 4.6 m table.
 * Four corner poles each carry two signal heads (a primary head for one
 * approach and a far-side head for another), so every approach sees its own
 * NS or EW aspect. Model cars drive on the left in four lanes. Each lane is a
 * loop: cars leave the table into a tunnel at one end and come back out of the
 * tunnel at the other end.
 *
 * Drivers stop at the stop line on red, on amber when they can still stop
 * comfortably, and on a dark signal (no aspect lit, e.g. the controller in
 * Program mode). Once a driver has passed the stop line, or decided to run an
 * amber, they keep going, and cross traffic waits for them to clear the box.
 * Cars never drive into the car ahead in their lane or into a wreck, but they
 * trust the lights: if NS and EW are released together, cars meet in the box
 * and crash. Crashed cars are towed into the tunnel after a few seconds.
 *
 * Inductive loop detectors in front of the stop lines report waiting traffic
 * (inputs 0 and 1, an addition to the work-order I/O for actuated control).
 */
import { BaseMachine, rng } from '../machineBase';
import type { FieldIO, Indicator, MachineDef } from '../types';

/** Input points (Local:1:I.Data.x) */
export const TL_IN = { NS_DETECT: 0, EW_DETECT: 1, START: 8, STOP: 9 } as const;
/** Output points (Local:2:O.Data.x) */
export const TL_OUT = { NS_RED: 0, NS_AMBER: 1, NS_GREEN: 2, EW_RED: 5, EW_AMBER: 6, EW_GREEN: 7 } as const;

/** Model geometry (bay frame, metres) and driver behaviour. */
export const TRAFFIC = {
  /** Top of the table slab */
  tableY: 0.86,
  /** Top of the road surface */
  roadY: 0.872,
  /** Table playfield (the roads run edge to edge) */
  minX: -3.6,
  maxX: 3.6,
  minZ: -3.3,
  maxZ: 1.3,
  /** Intersection centre */
  cx: 0,
  cz: -1,
  /** Half road width (two lanes) */
  roadHalf: 0.45,
  /** Lane centre offset from the road centre line */
  laneOffset: 0.22,
  /** Distance from the stop line to the edge of the box (a zebra crossing sits in between) */
  stopMargin: 0.22,
  /** Tunnel portal depth at every road end */
  tunnelDepth: 0.45,
  /** Hidden return length through the tunnels (lane loop = road length + this) */
  hidden: 2.4,
  carLength: 0.34,
  carWidth: 0.17,
  carsPerLane: 3,
  /** Bumper gap kept to the car ahead */
  minGap: 0.08,
  /** Cruise speed (each car 85..115 % of it) */
  vMax: 0.55,
  accel: 0.45,
  /** Comfortable braking (stopping profile, amber decision) */
  decel: 0.9,
  /** Hardest braking (red decision, emergency) */
  maxDecel: 2.2,
  /** Loop detector length in front of the stop line */
  detectLength: 0.5,
  /** Conflicting aspects tolerated for this long (one scan) before the alarm */
  conflictDebounce: 0.03,
  /** Crashed cars are towed away after this time */
  towAfter: 6,
  /** A cross-traffic car slower than this in the box counts as standing (drivers wait for it) */
  yieldSpeed: 0.05,
  /** A car standing in the box this long stops waiting for cross traffic (no gridlock) */
  gridlockAfter: 3,
} as const;

export type SignalGroup = 'ns' | 'ew';
export type Aspect = 'red' | 'amber' | 'green' | 'dark';

export interface LaneDef {
  name: string;
  group: SignalGroup;
  /** Front-bumper position at s = 0 (road end, inside the entry tunnel) */
  x0: number;
  z0: number;
  /** Unit travel direction */
  dx: number;
  dz: number;
  /** Visible road length */
  length: number;
  /** Stop line, box entry and box exit along the lane */
  sStop: number;
  sIn: number;
  sOut: number;
}

function lane(name: string, group: SignalGroup, x0: number, z0: number, dx: number, dz: number, length: number, sCentre: number): LaneDef {
  const T = TRAFFIC;
  return { name, group, x0, z0, dx, dz, length, sIn: sCentre - T.roadHalf, sOut: sCentre + T.roadHalf, sStop: sCentre - T.roadHalf - T.stopMargin };
}

const T0 = TRAFFIC;
const NS_LEN = T0.maxZ - T0.minZ;
const EW_LEN = T0.maxX - T0.minX;

/** The four lanes (drive on the left). */
export const LANES: LaneDef[] = [
  lane('Northbound', 'ns', T0.cx - T0.laneOffset, T0.maxZ, 0, -1, NS_LEN, T0.maxZ - T0.cz),
  lane('Southbound', 'ns', T0.cx + T0.laneOffset, T0.minZ, 0, 1, NS_LEN, T0.cz - T0.minZ),
  lane('Eastbound', 'ew', T0.minX, T0.cz - T0.laneOffset, 1, 0, EW_LEN, T0.cx - T0.minX),
  lane('Westbound', 'ew', T0.maxX, T0.cz + T0.laneOffset, -1, 0, EW_LEN, T0.maxX - T0.cx),
];

/**
 * Signal heads: [x, z, facing x, facing z, group]. Each corner pole carries a
 * primary head for one approach and a far-side head for another.
 */
export const SIGNAL_HEADS: { x: number; z: number; fx: number; fz: number; group: SignalGroup }[] = (() => {
  const o = 0.62;
  const { cx, cz } = T0;
  return [
    { x: cx - o, z: cz + o, fx: 0, fz: 1, group: 'ns' as const }, // northbound primary
    { x: cx - o, z: cz + o, fx: 1, fz: 0, group: 'ew' as const }, // westbound far side
    { x: cx + o, z: cz - o, fx: 0, fz: -1, group: 'ns' as const }, // southbound primary
    { x: cx + o, z: cz - o, fx: -1, fz: 0, group: 'ew' as const }, // eastbound far side
    { x: cx - o, z: cz - o, fx: -1, fz: 0, group: 'ew' as const }, // eastbound primary
    { x: cx - o, z: cz - o, fx: 0, fz: 1, group: 'ns' as const }, // northbound far side
    { x: cx + o, z: cz + o, fx: 1, fz: 0, group: 'ew' as const }, // westbound primary
    { x: cx + o, z: cz + o, fx: 0, fz: -1, group: 'ns' as const }, // southbound far side
  ];
})();

export interface TrafficCar {
  lane: number;
  /** Front bumper position along the lane loop [0, length + hidden) */
  s: number;
  v: number;
  vMax: number;
  color: string;
  /** Decided to go through an amber/red (too close to stop) */
  committed: boolean;
  /** Counted as passed on this lap */
  counted: boolean;
  crashed: boolean;
  crashT: number;
  braking: boolean;
  /** Pose for the view (bay frame): centre x/z, yaw about Y (car length along local X) */
  x: number;
  z: number;
  yaw: number;
  /** Extra yaw of a crashed car */
  spin: number;
  /** Time spent standing in the box waiting for cross traffic (breaks a gridlock) */
  waitT: number;
  visible: boolean;
}

export interface TrafficState {
  cars: TrafficCar[];
  /** Lamp outputs as last read: [NS red, NS amber, NS green, EW red, EW amber, EW green] */
  lamps: boolean[];
  /** Effective aspect per signal group */
  ns: Aspect;
  ew: Aspect;
  /** Loop detectors (waiting traffic) */
  nsDetect: boolean;
  ewDetect: boolean;
  /** Both directions released together right now */
  conflict: boolean;
}

const CAR_COLOURS = ['#d23a2a', '#2f6fd6', '#f2c418', '#eef0f2', '#2fa84f', '#ff8a1e', '#7a3fb8', '#30363c', '#1fb5c4', '#b8bec4', '#a8322a', '#26408a'];

const ALARM_CONFLICT = 'Conflict: both directions green';
const ALARM_NS_BAD = 'NS signal shows red and green together';
const ALARM_EW_BAD = 'EW signal shows red and green together';
const ALARM_CRASH = 'Collision in the intersection - cars are being towed';

export function aspectOf(red: boolean, amber: boolean, green: boolean): Aspect {
  if (red) return 'red';
  if (amber) return 'amber';
  if (green) return 'green';
  return 'dark';
}

const loopLen = (l: LaneDef) => l.length + TRAFFIC.hidden;
const mod = (a: number, n: number) => ((a % n) + n) % n;

export class TrafficMachine extends BaseMachine {
  readonly state: TrafficState;
  private readonly seed: number;
  private conflictT = 0;
  private alarmKey = 0;
  /** Cars per lane (indices into state.cars) */
  private readonly byLane: number[][] = LANES.map(() => []);
  /** Distance to the nearest (not crashed) cross-traffic car the last boxObstacle() call yielded to */
  private yieldGap = Infinity;
  /** Cars of each signal group */
  private nsCars: number[] = [];
  private ewCars: number[] = [];

  constructor(seed = 1) {
    super([
      { id: 'start', label: 'Start', kind: 'momentary', contact: 'NO', point: TL_IN.START, color: '#2fa84f', value: 0 },
      { id: 'stop', label: 'Stop', kind: 'momentary', contact: 'NC', point: TL_IN.STOP, color: '#d23a2a', value: 0 },
    ]);
    this.seed = seed;
    const lamp = (id: string, label: string, color: string, point: number): Indicator => ({ id, label, color, on: (io: FieldIO) => io.getOutput(point) });
    this.indicators.push(
      lamp('nsRed', 'NS Red', '#ff3b30', TL_OUT.NS_RED),
      lamp('nsAmber', 'NS Amber', '#ffb020', TL_OUT.NS_AMBER),
      lamp('nsGreen', 'NS Green', '#33d16a', TL_OUT.NS_GREEN),
      lamp('ewRed', 'EW Red', '#ff3b30', TL_OUT.EW_RED),
      lamp('ewAmber', 'EW Amber', '#ffb020', TL_OUT.EW_AMBER),
      lamp('ewGreen', 'EW Green', '#33d16a', TL_OUT.EW_GREEN),
    );
    this.state = { cars: [], lamps: [false, false, false, false, false, false], ns: 'dark', ew: 'dark', nsDetect: false, ewDetect: false, conflict: false };
    this.reset();
  }

  /** Put the cars back in their starting places (queued behind the stop lines and in the tunnels). */
  reset(): void {
    const rand = rng(this.seed * 4099 + 11);
    const T = TRAFFIC;
    const cars: TrafficCar[] = [];
    const colours = [...CAR_COLOURS];
    for (let i = colours.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [colours[i], colours[j]] = [colours[j], colours[i]];
    }
    LANES.forEach((l, li) => {
      this.byLane[li] = [];
      const L = loopLen(l);
      const spacing = L / T.carsPerLane;
      for (let k = 0; k < T.carsPerLane; k++) {
        let s = mod(l.sStop - 0.4 - k * spacing - rand() * 0.2, L);
        // never start inside the box or between the stop line and the box exit
        if (s > l.sStop && s - T.carLength < l.sOut) s = l.sOut + T.carLength + 0.05;
        const car: TrafficCar = {
          lane: li,
          s,
          v: 0,
          vMax: T.vMax * (0.85 + 0.3 * rand()),
          color: colours[(li * T.carsPerLane + k) % colours.length],
          committed: false,
          counted: s - T.carLength > l.sOut,
          crashed: false,
          crashT: 0,
          braking: false,
          x: 0,
          z: 0,
          yaw: 0,
          spin: 0,
          waitT: 0,
          visible: false,
        };
        this.byLane[li].push(cars.length);
        cars.push(car);
        this.pose(car);
      }
    });
    this.state.cars = cars;
    this.nsCars = LANES.flatMap((l, li) => (l.group === 'ns' ? this.byLane[li] : []));
    this.ewCars = LANES.flatMap((l, li) => (l.group === 'ew' ? this.byLane[li] : []));
    this.state.conflict = false;
    this.state.nsDetect = false;
    this.state.ewDetect = false;
    this.conflictT = 0;
    this.stats = { ns_passed: 0, ew_passed: 0, conflicts: 0, collisions: 0 };
    this.alarmKey = 0;
    this.alarms = [];
  }

  protected update(dt: number, io: FieldIO): void {
    const S = this.state;
    const T = TRAFFIC;
    const L = S.lamps;
    L[0] = io.getOutput(TL_OUT.NS_RED);
    L[1] = io.getOutput(TL_OUT.NS_AMBER);
    L[2] = io.getOutput(TL_OUT.NS_GREEN);
    L[3] = io.getOutput(TL_OUT.EW_RED);
    L[4] = io.getOutput(TL_OUT.EW_AMBER);
    L[5] = io.getOutput(TL_OUT.EW_GREEN);
    S.ns = aspectOf(L[0], L[1], L[2]);
    S.ew = aspectOf(L[3], L[4], L[5]);

    // ---- conflicting releases (green or amber shown to both directions)
    const nsGo = L[1] || L[2];
    const ewGo = L[4] || L[5];
    this.conflictT = nsGo && ewGo ? this.conflictT + dt : 0;
    const conflict = this.conflictT >= T.conflictDebounce;
    if (conflict && !S.conflict) this.stats.conflicts++;
    S.conflict = conflict;

    // ---- cars, lane by lane
    for (let li = 0; li < LANES.length; li++) {
      const ns = LANES[li].group === 'ns';
      this.driveLane(li, ns ? S.ns : S.ew, ns ? S.ew : S.ns, dt);
    }

    // ---- crossing traffic meeting in the box
    this.checkCollisions();

    // ---- loop detectors
    let ns = false;
    let ew = false;
    for (const c of S.cars) {
      const l = LANES[c.lane];
      const rear = c.s - T.carLength;
      if (c.s >= l.sStop - T.detectLength && rear <= l.sStop + 0.02) {
        if (l.group === 'ns') ns = true;
        else ew = true;
      }
    }
    S.nsDetect = ns;
    S.ewDetect = ew;
    io.setInput(TL_IN.NS_DETECT, ns);
    io.setInput(TL_IN.EW_DETECT, ew);

    // ---- alarms (rebuilt only when the set changes)
    const crashed = S.cars.some((c) => c.crashed);
    const key = (conflict ? 1 : 0) | (L[0] && L[2] ? 2 : 0) | (L[3] && L[5] ? 4 : 0) | (crashed ? 8 : 0);
    if (key !== this.alarmKey) {
      this.alarmKey = key;
      const a: string[] = [];
      if (key & 1) a.push(ALARM_CONFLICT);
      if (key & 2) a.push(ALARM_NS_BAD);
      if (key & 4) a.push(ALARM_EW_BAD);
      if (key & 8) a.push(ALARM_CRASH);
      this.alarms = a;
    }
  }

  private driveLane(li: number, aspect: Aspect, cross: Aspect, dt: number): void {
    const T = TRAFFIC;
    const l = LANES[li];
    const Lt = loopLen(l);
    const idx = this.byLane[li];
    const cars = this.state.cars;
    for (const i of idx) {
      const c = cars[i];
      if (c.crashed) {
        c.v = 0;
        c.braking = true;
        c.crashT += dt;
        if (c.crashT >= T.towAfter) this.tow(c, li);
        continue;
      }
      // bumper gap to the nearest car ahead in this lane (around the loop)
      let ahead = Infinity;
      for (const j of idx) {
        if (j === i) continue;
        const d = mod(cars[j].s - c.s, Lt);
        if (d > 0 && d < ahead) ahead = d;
      }
      let dObs = ahead === Infinity ? Infinity : ahead - T.carLength - T.minGap;
      // the junction: wrecks, standing cross traffic, cross traffic still clearing the box
      dObs = Math.min(dObs, this.boxObstacle(c, l, Lt, aspect, cross));
      const yielding = this.yieldGap <= dObs + 1e-9;
      // the signal: only for cars that have not passed the stop line yet
      if (aspect !== 'green' && !c.committed && c.s <= l.sStop + 1e-9) {
        const dStop = l.sStop - c.s;
        const brake = aspect === 'amber' ? T.decel : T.maxDecel;
        if (dStop >= (c.v * c.v) / (2 * brake) - 1e-9) dObs = Math.min(dObs, dStop);
        else c.committed = true;
      }
      const vAllowed = dObs <= 0.002 ? 0 : Math.sqrt(2 * T.decel * dObs);
      const vT = Math.min(c.vMax, vAllowed);
      const before = c.v;
      c.v = c.v < vT ? Math.min(vT, c.v + T.accel * dt) : Math.max(vT, c.v - T.maxDecel * dt);
      let ds = c.v * dt;
      if (ds > dObs) {
        // never into the car ahead / over the stop line we decided to stop at
        ds = Math.max(0, dObs);
        c.v = ds / dt;
      }
      c.braking = c.v < before - 1e-6 || (c.v < 0.01 && vT < 0.01);
      c.s += ds;
      // standing in the box for cross traffic; once past gridlockAfter it stays set until the car is out of the box
      const inBox = c.s > l.sIn && c.s - T.carLength < l.sOut;
      c.waitT = inBox && ((c.v < 0.01 && yielding) || c.waitT >= T.gridlockAfter) ? c.waitT + dt : 0;
      if (c.s >= Lt) {
        c.s -= Lt;
        c.committed = false;
        c.counted = false;
      }
      if (!c.counted && c.s - T.carLength > l.sOut) {
        c.counted = true;
        if (l.group === 'ns') this.stats.ns_passed++;
        else this.stats.ew_passed++;
      }
      this.pose(c);
    }
  }

  /**
   * Free distance (front bumper to the stop point) for car `c` because of the
   * other cars in the box:
   *  - a crashed car in its path stops everybody (drivers do not plough into a wreck);
   *  - a car that has not entered the box waits for a cross-traffic car that is
   *    standing in its path, and while it is standing or creeping itself, for any
   *    cross-traffic car in its path (nobody pulls out into a car crossing in front);
   *  - a car outside the box waits at the box entry while a cross-traffic car is
   *    still clearing the junction, unless both directions have a green: cross
   *    traffic past its stop line without a green (it ran an amber) goes first,
   *    and a car that passed its stop line without a green does not enter a busy box.
   *  - unless both directions have a green, a car also waits for a cross-traffic
   *    car in its path ahead (two cars can never both be ahead of each other, and a
   *    car that has stood in the box for `gridlockAfter` stops waiting, so the box
   *    cannot lock up).
   * With conflicting greens, cross traffic moving through the box is not seen by
   * a driver at speed and a car in the box only stops for a wreck: drivers trust
   * the lights, so conflicting greens end in a crash.
   */
  private boxObstacle(c: TrafficCar, l: LaneDef, Lt: number, own: Aspect, crossAspect: Aspect): number {
    const T = TRAFFIC;
    const clearBox = own !== 'green' || crossAspect !== 'green';
    // without a green, cross traffic past its stop line is clearing the junction (it has priority)
    const crossHolds = crossAspect !== 'green';
    const hl = T.carLength / 2;
    const hw = T.carWidth / 2;
    const alongZ = l.dz !== 0;
    const laneLat = alongZ ? l.x0 : l.z0;
    const outside = c.s <= l.sIn;
    let best = Infinity;
    this.yieldGap = Infinity;
    for (const b of this.state.cars) {
      if (b === c || b.lane === c.lane || !b.visible) continue;
      const lb = LANES[b.lane];
      const cross = lb.group !== l.group;
      if (outside && cross && clearBox && b.s > (crossHolds ? lb.sStop + 0.02 : lb.sIn) && b.s - T.carLength < lb.sOut) best = Math.min(best, l.sIn - c.s);
      if (!b.crashed && !(cross && (clearBox ? outside || c.waitT < T.gridlockAfter : outside && (b.v < T.yieldSpeed || c.v < T.yieldSpeed * 3)))) continue;
      // the other car's footprint in world axes (spun when crashed)
      const yaw = b.yaw + b.spin;
      const ca = Math.abs(Math.cos(yaw));
      const sa = Math.abs(Math.sin(yaw));
      const ex = ca * hl + sa * hw;
      const ez = sa * hl + ca * hw;
      const lat = alongZ ? b.x : b.z;
      if (Math.abs(lat - laneLat) >= (alongZ ? ex : ez) + hw) continue;
      // the part of the other car nearest along this lane, as a lane coordinate
      const along = alongZ ? (b.z - l.z0) * l.dz : (b.x - l.x0) * l.dx;
      const near = along - (alongZ ? ez : ex);
      const gap = mod(near - c.s, Lt);
      if (gap >= Lt / 2) continue;
      best = Math.min(best, gap - T.minGap);
      if (!b.crashed) this.yieldGap = Math.min(this.yieldGap, gap - T.minGap);
    }
    return best;
  }

  private checkCollisions(): void {
    const T = TRAFFIC;
    const cars = this.state.cars;
    const hl = T.carLength / 2;
    const hw = T.carWidth / 2;
    for (const i of this.nsCars) {
      const a = cars[i];
      if (!a.visible) continue;
      const la = LANES[a.lane];
      if (a.s < la.sIn || a.s - T.carLength > la.sOut) continue;
      for (const j of this.ewCars) {
        const b = cars[j];
        if (!b.visible) continue;
        const lb = LANES[b.lane];
        if (b.s < lb.sIn || b.s - T.carLength > lb.sOut) continue;
        // NS cars are long in z, EW cars long in x
        if (Math.abs(a.x - b.x) < hw + hl && Math.abs(a.z - b.z) < hl + hw) {
          if (!a.crashed || !b.crashed) this.stats.collisions++;
          for (const c of [a, b]) {
            if (!c.crashed) {
              c.crashed = true;
              c.crashT = 0;
              c.v = 0;
              c.spin = (c.lane % 2 ? 1 : -1) * (0.25 + 0.1 * (c.s % 1));
            }
          }
        }
      }
    }
  }

  /** Move a crashed car into the exit tunnel (a free spot on the hidden part of the loop). */
  private tow(c: TrafficCar, li: number): void {
    const T = TRAFFIC;
    const l = LANES[li];
    const Lt = loopLen(l);
    c.crashed = false;
    c.crashT = 0;
    c.spin = 0;
    c.waitT = 0;
    c.v = 0;
    c.committed = false;
    c.counted = true;
    const others = this.byLane[li].map((j) => this.state.cars[j]).filter((o) => o !== c);
    for (let s = l.length + T.carLength; s < Lt + T.carLength; s += T.carLength + T.minGap) {
      const free = others.every((o) => Math.abs(mod(o.s - s + Lt / 2, Lt) - Lt / 2) > T.carLength + T.minGap);
      if (free) {
        c.s = mod(s, Lt);
        break;
      }
    }
    this.pose(c);
  }

  private pose(c: TrafficCar): void {
    const T = TRAFFIC;
    const l = LANES[c.lane];
    const mid = c.s - T.carLength / 2;
    c.x = l.x0 + l.dx * mid;
    c.z = l.z0 + l.dz * mid;
    c.yaw = Math.atan2(-l.dz, l.dx);
    // visible while the whole car is on the table (tunnel portals hide the ends)
    c.visible = c.s >= T.carLength && c.s <= l.length;
  }
}

// ------------------------------------------------------------------ sample program (Lab 17)

const rung = (text: string, comment?: string) => (comment ? { text, comment } : { text });

export const trafficDef: MachineDef = {
  kind: 'traffic',
  title: 'Traffic Light Intersection',
  description:
    'Tabletop model intersection: a north-south and an east-west road cross in the middle of a model town. Each corner pole carries two signal heads, ' +
    'model cars drive on the left in four lanes and loop through tunnels at the road ends. Drivers stop on red, on amber when they can, and at dark signals; ' +
    'if both directions are released together they crash in the box. NS red/amber/green on outputs 0-2, EW red/amber/green on outputs 5-7, ' +
    'Start (N/O) on input 8 and Stop (N/C) on input 9. Additions to the work-order I/O: NS and EW vehicle loop detectors on inputs 0 and 1.',
  io: {
    inputs: [
      { point: 0, tag: 'NS_Car_Waiting', description: 'North-south loop detector (car at the stop line) - added' },
      { point: 1, tag: 'EW_Car_Waiting', description: 'East-west loop detector (car at the stop line) - added' },
      { point: 8, tag: 'Start_PB', description: 'Start pushbutton (N/O)' },
      { point: 9, tag: 'Stop_PB', description: 'Stop pushbutton (N/C)' },
    ],
    outputs: [
      { point: 0, tag: 'NS_Red', description: 'North-south red' },
      { point: 1, tag: 'NS_Amber', description: 'North-south amber' },
      { point: 2, tag: 'NS_Green', description: 'North-south green' },
      { point: 5, tag: 'EW_Red', description: 'East-west red' },
      { point: 6, tag: 'EW_Amber', description: 'East-west amber' },
      { point: 7, tag: 'EW_Green', description: 'East-west green' },
    ],
  },
  create: (seed = 1) => new TrafficMachine(seed),
  sample: {
    tags: [
      { name: 'Running', dataType: 'BOOL', description: 'Signal sequence running' },
      { name: 'Auto_Start', dataType: 'BOOL', description: 'Power-up start request (set on the first scan)' },
      { name: 'T_NS_Green', dataType: 'TIMER', description: 'NS green time (8 s)' },
      { name: 'T_NS_Amber', dataType: 'TIMER', description: 'NS amber time (3 s)' },
      { name: 'T_All_Red_1', dataType: 'TIMER', description: 'All-red clearance after NS (1 s)' },
      { name: 'T_EW_Green', dataType: 'TIMER', description: 'EW green time (8 s)' },
      { name: 'T_EW_Amber', dataType: 'TIMER', description: 'EW amber time (3 s)' },
      { name: 'T_All_Red_2', dataType: 'TIMER', description: 'All-red clearance after EW (1 s)' },
      { name: 'Cycle_Count', dataType: 'COUNTER', description: 'Completed signal cycles' },
    ],
    rungs: [
      rung('XIC S:FS OTL Auto_Start ;', 'Power-up. A real intersection runs as soon as it is powered, so the first scan requests an automatic start.'),
      rung(
        '[XIC Start_PB ,XIC Auto_Start ,XIC Running ] XIC Stop_PB OTE Running ;',
        'Run latch. Start (N/O) or the power-up request starts the sequence; Stop (N/C, so XIC = not pressed) drops it.',
      ),
      rung('XIC Running OTU Auto_Start ;', 'Clear the power-up request once the sequence runs.'),
      rung(
        'XIC Running XIO T_All_Red_2.DN TON T_NS_Green 8000 0 ;',
        'Timer chain, one TON per phase. NS green for 8 s. When the last timer (all red 2) is done this rung goes false for one scan, which resets the whole chain and starts the next cycle.',
      ),
      rung('XIC T_NS_Green.DN TON T_NS_Amber 3000 0 ;', 'NS amber for 3 s after NS green.'),
      rung('XIC T_NS_Amber.DN TON T_All_Red_1 1000 0 ;', 'All red for 1 s so the box clears before EW goes.'),
      rung('XIC T_All_Red_1.DN TON T_EW_Green 8000 0 ;', 'EW green for 8 s.'),
      rung('XIC T_EW_Green.DN TON T_EW_Amber 3000 0 ;', 'EW amber for 3 s.'),
      rung('XIC T_EW_Amber.DN TON T_All_Red_2 1000 0 ;', 'All red for 1 s before NS goes again.'),
      rung('XIC T_All_Red_2.DN CTU Cycle_Count 999999 0 ;', 'Count completed cycles.'),
      rung('XIC Running XIO T_NS_Green.DN OTE NS_Green ;', 'NS green: running and the NS green time is not over yet.'),
      rung('XIC T_NS_Green.DN XIO T_NS_Amber.DN OTE NS_Amber ;', 'NS amber: between the end of NS green and the end of NS amber.'),
      rung('[XIO Running ,XIC T_NS_Amber.DN ] OTE NS_Red ;', 'NS red: when stopped, and from the end of NS amber to the end of the cycle (all red, EW green, EW amber, all red).'),
      rung('XIC T_All_Red_1.DN XIO T_EW_Green.DN OTE EW_Green ;', 'EW green: after the first all-red until the EW green time is over.'),
      rung('XIC T_EW_Green.DN XIO T_EW_Amber.DN OTE EW_Amber ;', 'EW amber: between the end of EW green and the end of EW amber.'),
      rung('[XIO T_All_Red_1.DN ,XIC T_EW_Amber.DN ] OTE EW_Red ;', 'EW red: while NS has the road (and when stopped), and during the final all-red.'),
    ],
  },
};
