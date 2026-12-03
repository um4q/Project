/**
 * Ink Colour Run (spec 6.4, coursework Lab 18).
 *
 * Seven pigment day tanks, each with its own dosing pump (PMP_1..PMP_7),
 * discharge into a translucent mixing tank. Each pigment pours in as its own
 * layer; the blender mixes the layers into one ink colour (subtractive mix,
 * volume-weighted). A level transmitter LT1 (0-2 m, 4-20 mA) reads the tank
 * level. The drain valve (added to the work-order I/O on output 8) empties the
 * finished batch by gravity.
 *
 * Physics (fixed step): pumps spin up in 0.3 s and coast down in 0.15 s and
 * only turn while their output is on (each adds 0.08 m/s of level at full
 * speed); the drain is a Torricelli outflow; the blender spins up / coasts
 * down and only mixes once its impeller is covered.
 */
import { BaseMachine, rng } from '../machineBase';
import type { FieldIO, MachineDef } from '../types';
import { LayeredLiquid, TAU, approach, hexToRgb, mixColor, setAlarm, type RGB } from './process/liquid';

/** Input points (Local:1:I.Data.x) */
export const INK_IN = { START: 8, STOP: 9 } as const;
/** Output points (Local:2:O.Data.x): pumps 0..6, blender 7, drain 8 */
export const INK_OUT = { PMP_1: 0, BLENDER: 7, DRAIN: 8 } as const;

export const INK_RUN = {
  /** Tank height to the brim (m) and transmitter span (m) */
  brimM: 2.1,
  spanM: 2,
  /** Level rise per pump at full speed (m/s) */
  pumpRate: 0.08,
  pumpSpinUp: 0.3,
  pumpCoast: 0.15,
  /** Drain: dh/dt = -k * sqrt(h), never below drainMin (m/s) */
  drainK: 0.22,
  drainMin: 0.03,
  valveStroke: 0.25,
  /** Impeller height (m): the blender only mixes when it is covered */
  impellerM: 0.15,
  blendRate: 1.0,
  diffusion: 0.01,
  blenderRps: 3,
  /** Transmitter noise amplitude (m) */
  noiseM: 0.002,
} as const;

export interface Pigment {
  name: string;
  hex: string;
}

/** Pigment of each pump PMP_1..PMP_7 */
export const PIGMENTS: Pigment[] = [
  { name: 'Cyan', hex: '#00a3e0' },
  { name: 'Magenta', hex: '#d6006f' },
  { name: 'Yellow', hex: '#ffd200' },
  { name: 'Black', hex: '#1d1d20' },
  { name: 'White', hex: '#f6f6f2' },
  { name: 'Red', hex: '#d32a1e' },
  { name: 'Blue', hex: '#1f3f9a' },
];
export const PIGMENT_RGB: RGB[] = PIGMENTS.map((p) => hexToRgb(p.hex));

/** Colour of an ink with the given pigment fractions. */
export function inkColor(fractions: ArrayLike<number>, out?: RGB): RGB {
  return mixColor(fractions, PIGMENT_RGB, out);
}

export interface InkBatch {
  /** Level of the batch when the drain opened (m) */
  levelM: number;
  /** Pigment fractions PMP_1..PMP_7 */
  fractions: number[];
  /** Ink colour (0..1 RGB) */
  color: RGB;
  /** 1 = perfectly blended when it was drained */
  uniformity: number;
}

export interface InkRunState {
  /** Level in the mixing tank (m) */
  levelM: number;
  /** Liquid column (layer heights in m, composition over the 7 pigments) */
  liquid: LayeredLiquid;
  /** Pump speeds 0..1 and shaft angles (rad) */
  pumpSpeed: Float64Array;
  pumpAngle: Float64Array;
  /** Pigment day tank levels 0..1 (visual) */
  pigmentLevel: Float64Array;
  blenderSpeed: number;
  blenderAngle: number;
  /** Drain valve opening 0..1 and outflow 0..1 */
  drainValve: number;
  outflow: number;
  /** Surface agitation 0..1 and phase */
  wave: number;
  wavePhase: number;
  /** LT1 reading (m) as sent to the controller */
  lt1: number;
  overflowing: boolean;
  /** Level spilled over the brim since the last reset (m of tank level; the puddle on the skid) */
  spilledM: number;
  /** Output states as last read */
  outputs: boolean[];
  uniformity: number;
  /** The last finished (drained) batch */
  lastBatch: InkBatch | null;
}

const ALARM_OVERFLOW = 'Mixing tank overflowing - pumps running with the tank full';
const ALARM_DRY_BLEND = 'Blender running with the impeller uncovered';

export class InkRunMachine extends BaseMachine {
  readonly state: InkRunState;
  private readonly rand: () => number;
  private readonly dose = new Float64Array(7);
  private sinceSpill = 99;
  private pending: InkBatch | null = null;
  private spilledM = 0;

  constructor(seed = 1) {
    super([
      { id: 'start', label: 'START', kind: 'momentary', contact: 'NO', point: INK_IN.START, color: '#2fa84f', value: 0 },
      { id: 'stop', label: 'STOP', kind: 'momentary', contact: 'NC', point: INK_IN.STOP, color: '#d23a2a', value: 0 },
    ]);
    this.rand = rng(seed * 104729 + 3);
    this.indicators.push(
      {
        id: 'pumps',
        label: 'Pumps',
        color: '#ffb020',
        on: (io) => {
          for (let i = 0; i < 7; i++) if (io.getOutput(i)) return true;
          return false;
        },
      },
      { id: 'blender', label: 'Blender', color: '#33d16a', on: (io) => io.getOutput(INK_OUT.BLENDER) },
      { id: 'drain', label: 'Drain', color: '#f2f2f2', on: (io) => io.getOutput(INK_OUT.DRAIN) },
    );
    this.state = {
      levelM: 0,
      liquid: new LayeredLiquid(7, 6),
      pumpSpeed: new Float64Array(7),
      pumpAngle: new Float64Array(7),
      pigmentLevel: new Float64Array(7).fill(0.8),
      blenderSpeed: 0,
      blenderAngle: 0,
      drainValve: 0,
      outflow: 0,
      wave: 0,
      wavePhase: this.rand() * TAU,
      lt1: 0,
      overflowing: false,
      spilledM: 0,
      outputs: new Array(9).fill(false),
      uniformity: 1,
      lastBatch: null,
    };
    this.stats = { batches: 0, level_m: 0, last_batch_m: 0, spilled_m: 0 };
  }

  protected update(dt: number, io: FieldIO): void {
    const S = this.state;
    const K = INK_RUN;
    for (let i = 0; i < 9; i++) S.outputs[i] = io.getOutput(i);
    const liq = S.liquid;

    // ---- pigment pumps: only turn while their output is on
    let pumping = 0;
    for (let i = 0; i < 7; i++) {
      const on = S.outputs[i];
      S.pumpSpeed[i] = approach(S.pumpSpeed[i], on ? 1 : 0, on ? 1 / K.pumpSpinUp : 1 / K.pumpCoast, dt);
      S.pumpAngle[i] = (S.pumpAngle[i] + S.pumpSpeed[i] * TAU * 8 * dt) % TAU;
      this.dose[i] = K.pumpRate * S.pumpSpeed[i] * dt;
      pumping += this.dose[i];
      // day tanks draw down while pumping and are topped up between runs
      S.pigmentLevel[i] = on ? Math.max(0.35, S.pigmentLevel[i] - 0.01 * dt) : Math.min(0.8, S.pigmentLevel[i] + 0.004 * dt);
    }
    if (pumping > 0) liq.addMany(this.dose);

    // ---- overflow over the brim
    let h = liq.total;
    if (h > K.brimM) {
      this.spilledM += h - K.brimM;
      S.spilledM = this.spilledM;
      liq.removeTop(h - K.brimM);
      h = K.brimM;
      this.sinceSpill = 0;
    } else this.sinceSpill += dt;
    S.overflowing = this.sinceSpill < 0.5;

    // ---- drain valve (spring return) and gravity outflow
    const drainOn = S.outputs[INK_OUT.DRAIN];
    const wasClosed = S.drainValve === 0;
    S.drainValve = approach(S.drainValve, drainOn ? 1 : 0, 1 / K.valveStroke, dt);
    if (wasClosed && S.drainValve > 0 && h > 0.05) {
      // a batch is being discharged: remember what it was
      const comp = liq.composition();
      this.pending = { levelM: h, fractions: Array.from(comp), color: inkColor(comp), uniformity: liq.uniformity() };
    }
    if (S.drainValve > 0 && h > 0) {
      const rate = S.drainValve * Math.max(K.drainMin, K.drainK * Math.sqrt(h));
      const dh = Math.min(h, rate * dt);
      liq.removeBottom(dh);
      h -= dh;
      S.outflow = rate / (K.drainK * Math.sqrt(K.spanM));
    } else S.outflow = 0;
    if (h < 1e-6) {
      liq.clear();
      h = 0;
      if (this.pending) {
        S.lastBatch = this.pending;
        this.pending = null;
        this.stats.batches++;
        this.stats.last_batch_m = Math.round(S.lastBatch.levelM * 100) / 100;
      }
    }
    S.levelM = h;

    // ---- blender
    const blendOn = S.outputs[INK_OUT.BLENDER];
    S.blenderSpeed = approach(S.blenderSpeed, blendOn ? 1 : 0, blendOn ? 1 / 0.8 : 1 / 1.5, dt);
    S.blenderAngle = (S.blenderAngle + S.blenderSpeed * TAU * K.blenderRps * dt) % TAU;
    const covered = h >= K.impellerM;
    liq.blend(covered ? K.blendRate * S.blenderSpeed + K.diffusion : K.diffusion, dt);
    S.uniformity = liq.uniformity();
    const agitation = (covered ? S.blenderSpeed : 0) + Math.min(0.6, pumping / dt / K.pumpRate) * 0.5;
    S.wave = approach(S.wave, Math.min(1, agitation), 1.5, dt);
    S.wavePhase = (S.wavePhase + dt * (3 + 6 * S.blenderSpeed)) % (TAU * 100);

    // ---- level transmitter (surface ripple + a little noise)
    const ripple = h > 0 ? 0.008 * S.wave * Math.sin(S.wavePhase * 1.3) : 0;
    S.lt1 = Math.max(-0.05, h + ripple + (this.rand() - 0.5) * 2 * K.noiseM);
    io.setAnalogIn(0, S.lt1);

    this.stats.level_m = Math.round(h * 100) / 100;
    this.stats.spilled_m = Math.round(this.spilledM * 100) / 100;
    setAlarm(this.alarms, ALARM_OVERFLOW, S.overflowing);
    setAlarm(this.alarms, ALARM_DRY_BLEND, blendOn && !covered);
  }

  reset(): void {
    const S = this.state;
    S.liquid.clear();
    S.levelM = 0;
    S.pumpSpeed.fill(0);
    S.pigmentLevel.fill(0.8);
    S.blenderSpeed = 0;
    S.drainValve = 0;
    S.outflow = 0;
    S.wave = 0;
    S.lt1 = 0;
    S.overflowing = false;
    S.spilledM = 0;
    S.uniformity = 1;
    S.lastBatch = null;
    this.pending = null;
    this.sinceSpill = 99;
    this.spilledM = 0;
    this.alarms.length = 0;
    this.stats.batches = 0;
    this.stats.level_m = 0;
    this.stats.last_batch_m = 0;
    this.stats.spilled_m = 0;
  }
}

// ------------------------------------------------------------------ sample program (Lab 18)

const rung = (text: string, comment?: string) => (comment ? { text, comment } : { text });
const pumpOutputs = PIGMENTS.map((p, i) => ({ point: i, tag: `PMP_${i + 1}`, description: `Pigment pump ${i + 1} (${p.name})` }));

export const inkRunDef: MachineDef = {
  kind: 'inkRun',
  title: 'Ink Colour Run',
  description:
    'Seven pigment day tanks (cyan, magenta, yellow, black, white, red, blue), each with a dosing pump PMP_1..PMP_7, feed a translucent mixing tank. ' +
    'Pigments pour in as layers; the blender mixes them into the finished ink colour. LT1 (0–2 m, 4–20 mA) measures the tank level. ' +
    'Addition to the work-order I/O: Drain_Valve on output 8 (empty the finished batch; use LT1 to detect empty) and a STOP pushbutton (N/C) on input 9.',
  io: {
    inputs: [
      { point: 8, tag: 'START', description: 'Start pushbutton (N/O)' },
      { point: 9, tag: 'STOP', description: 'Stop pushbutton (N/C) - added' },
    ],
    outputs: [
      ...pumpOutputs,
      { point: 7, tag: 'Blender', description: 'Blender motor' },
      { point: 8, tag: 'Drain_Valve', description: 'Mixing tank drain valve - added' },
    ],
    analogIn: [{ channel: 0, tag: 'LT1', description: 'Mixing tank level transmitter', range: '4-20mA', lowEng: 0, highEng: 2, units: 'm' }],
  },
  create: (seed = 1) => new InkRunMachine(seed),
  sample: {
    tags: [
      { name: 'Step_Idle', dataType: 'BOOL', description: 'Step 0: idle, waiting for START' },
      { name: 'Step_Pump1', dataType: 'BOOL', description: 'Step 1: dose pigment 1 (cyan) to SP_Level_1' },
      { name: 'Step_Pump3', dataType: 'BOOL', description: 'Step 2: dose pigment 3 (yellow) to SP_Level_3' },
      { name: 'Step_Pump4', dataType: 'BOOL', description: 'Step 3: dose pigment 4 (black) to SP_Level_4' },
      { name: 'Step_Blend', dataType: 'BOOL', description: 'Step 4: blend' },
      { name: 'Step_Drain', dataType: 'BOOL', description: 'Step 5: drain to empty' },
      { name: 'Start_Ons', dataType: 'BOOL', description: 'One-shot storage for START' },
      { name: 'SP_Level_1', dataType: 'REAL', value: 0.4, description: 'Recipe: level after pigment 1 (m)' },
      { name: 'SP_Level_3', dataType: 'REAL', value: 0.8, description: 'Recipe: level after pigment 3 (m)' },
      { name: 'SP_Level_4', dataType: 'REAL', value: 1.0, description: 'Recipe: level after pigment 4 (m)' },
      { name: 'SP_Empty', dataType: 'REAL', value: 0.02, description: 'Tank counted as empty at or below this level (m)' },
      { name: 'Blend_Tmr', dataType: 'TIMER', description: 'Blend time' },
      { name: 'Drain_Tmr', dataType: 'TIMER', description: 'Drain run-out after empty' },
      { name: 'Batch_Count', dataType: 'COUNTER', description: 'Finished batches' },
    ],
    rungs: [
      rung(
        '[XIC S:FS ,XIO STOP ] OTU Step_Pump1 OTU Step_Pump3 OTU Step_Pump4 OTU Step_Blend OTU Step_Drain OTL Step_Idle ;',
        'Initial step / abort. On the first scan, or when STOP (N/C, so XIO = pressed) is pressed, reset every step and make Idle the active step.',
      ),
      rung(
        'XIC START ONS Start_Ons XIC Step_Idle XIC STOP OTU Step_Idle OTL Step_Pump1 ;',
        'Transition Idle -> Pump 1: a press of START (one-shot) while idle.',
      ),
      rung('XIC Step_Pump1 GEQ LT1 SP_Level_1 OTU Step_Pump1 OTL Step_Pump3 ;', 'Transition Pump 1 -> Pump 3: LT1 has reached the pigment 1 level.'),
      rung('XIC Step_Pump3 GEQ LT1 SP_Level_3 OTU Step_Pump3 OTL Step_Pump4 ;', 'Transition Pump 3 -> Pump 4: LT1 has reached the pigment 3 level.'),
      rung('XIC Step_Pump4 GEQ LT1 SP_Level_4 OTU Step_Pump4 OTL Step_Blend ;', 'Transition Pump 4 -> Blend: LT1 has reached the batch level.'),
      rung('XIC Step_Blend XIC Blend_Tmr.DN OTU Step_Blend OTL Step_Drain ;', 'Transition Blend -> Drain: the blend time is done.'),
      rung(
        'XIC Step_Drain XIC Drain_Tmr.DN OTU Step_Drain OTL Step_Idle CTU Batch_Count 9999 0 ;',
        'Transition Drain -> Idle: the tank is empty and the run-out time is done. Count the finished batch.',
      ),
      rung('XIC Step_Blend TON Blend_Tmr 10000 0 ;', 'Step timers. Blend for 10 s.'),
      rung('XIC Step_Drain LEQ LT1 SP_Empty TON Drain_Tmr 2000 0 ;', 'Keep draining 2 s after LT1 reads empty so the residue runs out.'),
      rung('XIC Step_Pump1 OTE PMP_1 ;', 'Step actions. Pigment 1 (cyan) pump.'),
      rung('XIC Step_Pump3 OTE PMP_3 ;', 'Pigment 3 (yellow) pump.'),
      rung('XIC Step_Pump4 OTE PMP_4 ;', 'Pigment 4 (black) pump.'),
      rung('XIC Step_Blend OTE Blender ;', 'Blender motor.'),
      rung('XIC Step_Drain OTE Drain_Valve ;', 'Drain valve.'),
    ],
  },
};
