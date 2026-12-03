/**
 * Batch Tank (spec 6.3, coursework Lab 17).
 *
 * A clear acrylic process tank fed by gravity from two supply tanks (Feed A,
 * blue, through Fill_Valve_1 and Feed B, yellow, through Fill_Valve_2). An
 * immersion heater warms the batch, a top-mounted blender mixes it (the two
 * feeds sit in layers until blended, then show one mixed colour), and the
 * drain valve empties it by gravity. Float switches report full (95 %) and
 * empty (2 %); a thermostat reports Temp_OK at 60 degC.
 *
 * Physics (fixed step): valves stroke in 0.25 s and only open while their
 * output is on; fill 25 L/s per valve; Torricelli drain (60 L/s at full head);
 * heater rate scales with the liquid volume, the tank slowly loses heat to
 * the room; the blender spins up / coasts down and blends the layers.
 */
import { BaseMachine, rng } from '../machineBase';
import type { FieldIO, Indicator, MachineDef } from '../types';
import { LayeredLiquid, TAU, approach, hexToRgb, setAlarm, type RGB } from './process/liquid';

/** Input points (Local:1:I.Data.x) */
export const BT_IN = { FULL: 0, TEMP_OK: 1, EMPTY: 2, START: 8, STOP: 9 } as const;
/** Output points (Local:2:O.Data.x) */
export const BT_OUT = { FILL1: 0, FILL2: 1, DRAIN: 2, HEATER: 3, BLEND: 4 } as const;

export const BATCH_TANK = {
  /** Volume to the brim (L) */
  capacityL: 500,
  /** Fill rate per fully open fill valve (L/s) */
  fillLps: 25,
  /** Drain rate at full head (L/s); flow falls with sqrt(level), never below drainMinLps */
  drainLps: 60,
  drainMinLps: 4,
  /** Valve stroke time (s) */
  valveStroke: 0.25,
  /** Level switch trip points (fraction of capacity) */
  fullAt: 0.95,
  emptyAt: 0.02,
  /** Thermostat: Temp_OK on at the setpoint, off below setpoint - hysteresis */
  setpointC: 60,
  hysteresisC: 1.5,
  ambientC: 20,
  feedC: 20,
  /** Heater: degC per second for 1 L of liquid (so ~2.6 degC/s with a full tank) */
  heatGain: 1250,
  /** Heat loss coefficient to the room (1/s) */
  coolK: 0.004,
  /** Element top / impeller height as a fraction of capacity */
  elementLevel: 0.05,
  impellerLevel: 0.12,
  /** Blend rate at full blender speed (1/s) and natural diffusion when still */
  blendRate: 1.2,
  diffusion: 0.01,
  /** Blender revolutions per second at full speed (visual) */
  blenderRps: 2.5,
} as const;

/** Feed colours: Feed A (valve 1) blue, Feed B (valve 2) yellow. */
export const BATCH_FEED_HEX = ['#2f6fd6', '#f2c418'] as const;
export const BATCH_FEED_RGB: RGB[] = BATCH_FEED_HEX.map(hexToRgb);

export interface BatchTankState {
  /** Liquid in the tank (L) */
  volumeL: number;
  /** Fill level 0..1 of the brim capacity */
  level: number;
  /** Liquid temperature (degC) */
  tempC: number;
  /** Thermowell reading (lags the liquid) */
  measuredC: number;
  /** The liquid column (layers in litres, composition over [Feed A, Feed B]) */
  liquid: LayeredLiquid;
  /** Valve openings 0..1: [fill 1, fill 2, drain] */
  valves: Float64Array;
  /** Flow through each valve, 0..1 of its maximum: [fill 1, fill 2, drain] */
  flows: Float64Array;
  /** Supply tank levels 0..1 [Feed A, Feed B] */
  supply: Float64Array;
  /** Feed booster pump shaft angles (rad, visual): they turn while their fill valve passes liquid */
  boosterAngle: Float64Array;
  /** Heater element heat 0..1 (glow) */
  heaterGlow: number;
  /** Blender speed 0..1 and impeller angle (rad) */
  blenderSpeed: number;
  blenderAngle: number;
  /** Surface agitation 0..1 and its phase (rad) */
  wave: number;
  wavePhase: number;
  /** Sensor states (LEDs) */
  full: boolean;
  tempOk: boolean;
  empty: boolean;
  /** Liquid spilling over the brim right now */
  overflowing: boolean;
  /** Litres spilled over the brim since the last reset (the puddle on the skid) */
  spilledL: number;
  /** Output states as last read (stack light / lamps) */
  outputs: boolean[];
  /** Liquid colour mixed from feed fractions is computed by the view; uniformity 0..1 */
  uniformity: number;
}

const ALARM_OVERFLOW = 'Batch tank overflowing - fill valve open with the tank full';
const ALARM_DRY_HEAT = 'Heater on with the element uncovered (dry firing)';
const ALARM_OVERTEMP = 'Batch over-temperature (above 90 °C)';
const ALARM_DRY_BLEND = 'Blender running with the impeller uncovered';

export class BatchTankMachine extends BaseMachine {
  readonly state: BatchTankState;
  private readonly rand: () => number;
  /** Seconds since liquid last spilled */
  private sinceSpill = 99;
  /** Tank has been charged (over half full) since the last empty */
  private charged = false;
  private drainedL = 0;
  private spilledL = 0;
  private readonly feed = new Float64Array(2);

  constructor(seed = 1) {
    super([
      { id: 'start', label: 'Start', kind: 'momentary', contact: 'NO', point: BT_IN.START, color: '#2fa84f', value: 0 },
      { id: 'stop', label: 'Stop', kind: 'momentary', contact: 'NC', point: BT_IN.STOP, color: '#d23a2a', value: 0 },
    ]);
    this.rand = rng(seed * 7919 + 17);
    const lamp = (id: string, label: string, color: string, on: (io: FieldIO) => boolean): Indicator => ({ id, label, color, on });
    this.indicators.push(
      lamp('fill1', 'Fill Valve 1', '#3a8dff', (io) => io.getOutput(BT_OUT.FILL1)),
      lamp('fill2', 'Fill Valve 2', '#ffcc22', (io) => io.getOutput(BT_OUT.FILL2)),
      lamp('heater', 'Heater', '#ff8a1e', (io) => io.getOutput(BT_OUT.HEATER)),
      lamp('blend', 'Blender', '#33d16a', (io) => io.getOutput(BT_OUT.BLEND)),
      lamp('drain', 'Drain', '#f2f2f2', (io) => io.getOutput(BT_OUT.DRAIN)),
      lamp('tempok', 'Temp OK', '#33d16a', (io) => io.getInput(BT_IN.TEMP_OK)),
    );
    this.state = {
      volumeL: 0,
      level: 0,
      tempC: BATCH_TANK.ambientC,
      measuredC: BATCH_TANK.ambientC,
      liquid: new LayeredLiquid(2, 4),
      valves: new Float64Array(3),
      flows: new Float64Array(3),
      supply: new Float64Array([0.85, 0.85]),
      boosterAngle: new Float64Array(2),
      heaterGlow: 0,
      blenderSpeed: 0,
      blenderAngle: 0,
      wave: 0,
      wavePhase: this.rand() * TAU,
      full: false,
      tempOk: false,
      empty: true,
      overflowing: false,
      spilledL: 0,
      outputs: [false, false, false, false, false],
      uniformity: 1,
    };
    // the HUD shows the first four: level, temperature, finished batches and spills (an overfill mistake)
    this.stats = { level_pct: 0, temp_C: BATCH_TANK.ambientC, batches: 0, spilled_L: 0, drained_L: 0 };
  }

  protected update(dt: number, io: FieldIO): void {
    const S = this.state;
    const K = BATCH_TANK;
    const out = S.outputs;
    for (let i = 0; i < 5; i++) out[i] = io.getOutput(i);

    // ---- valves: spring-return actuators, open only while their output is on
    S.valves[0] = approach(S.valves[0], out[BT_OUT.FILL1] ? 1 : 0, 1 / K.valveStroke, dt);
    S.valves[1] = approach(S.valves[1], out[BT_OUT.FILL2] ? 1 : 0, 1 / K.valveStroke, dt);
    S.valves[2] = approach(S.valves[2], out[BT_OUT.DRAIN] ? 1 : 0, 1 / K.valveStroke, dt);

    const liq = S.liquid;
    let V = liq.total;

    // ---- filling (feeds arrive at feed temperature; both valves may pass liquid together)
    const inA = K.fillLps * S.valves[0] * dt;
    const inB = K.fillLps * S.valves[1] * dt;
    const dv = inA + inB;
    if (dv > 0) {
      this.feed[0] = inA;
      this.feed[1] = inB;
      liq.addMany(this.feed);
      S.tempC = (S.tempC * V + K.feedC * dv) / (V + dv);
      V += dv;
    }
    for (let i = 0; i < 2; i++) {
      const open = S.valves[i];
      S.flows[i] = open;
      S.boosterAngle[i] = (S.boosterAngle[i] + open * TAU * 3 * dt) % TAU;
      // supply tanks draw down while feeding and are topped up by the make-up line
      S.supply[i] = open > 0 ? Math.max(0.3, S.supply[i] - 0.02 * open * dt) : Math.min(0.85, S.supply[i] + 0.01 * dt);
    }

    // ---- overflow over the brim
    if (V > K.capacityL) {
      const spill = V - K.capacityL;
      liq.removeTop(spill);
      this.spilledL += spill;
      S.spilledL = this.spilledL;
      V = K.capacityL;
      this.sinceSpill = 0;
    } else this.sinceSpill += dt;
    S.overflowing = this.sinceSpill < 0.5;

    // ---- draining by gravity from the bottom
    const drainOpen = S.valves[2];
    if (drainOpen > 0 && V > 0) {
      const q = drainOpen * Math.max(K.drainMinLps, K.drainLps * Math.sqrt(V / K.capacityL));
      const dv = Math.min(V, q * dt);
      liq.removeBottom(dv);
      this.drainedL += dv;
      V -= dv;
      S.flows[2] = q / K.drainLps;
    } else S.flows[2] = 0;
    if (V < 1e-6) {
      liq.clear();
      V = 0;
    }
    S.volumeL = V;
    S.level = V / K.capacityL;

    // ---- heater and temperature
    const heaterOn = out[BT_OUT.HEATER];
    S.heaterGlow = approach(S.heaterGlow, heaterOn ? 1 : 0, heaterOn ? 0.6 : 0.8, dt);
    const submerged = S.level >= K.elementLevel;
    if (submerged && S.heaterGlow > 0) S.tempC += ((K.heatGain * S.heaterGlow) / Math.max(V, 20)) * dt;
    if (V > 1) S.tempC -= K.coolK * (S.tempC - K.ambientC) * dt;
    else S.tempC += (K.ambientC - S.tempC) * Math.min(1, 0.5 * dt); // empty tank: no liquid to hold heat
    S.tempC = Math.min(100, S.tempC);
    S.measuredC += (S.tempC - S.measuredC) * (1 - Math.exp(-dt / 1.2));

    // ---- blender
    const blendOn = out[BT_OUT.BLEND];
    S.blenderSpeed = approach(S.blenderSpeed, blendOn ? 1 : 0, blendOn ? 1 / 0.8 : 1 / 1.5, dt);
    S.blenderAngle = (S.blenderAngle + S.blenderSpeed * TAU * K.blenderRps * dt) % TAU;
    const covered = S.level >= K.impellerLevel;
    liq.blend(covered ? K.blendRate * S.blenderSpeed + K.diffusion : K.diffusion, dt);
    S.uniformity = liq.uniformity();
    const agitation = (covered ? S.blenderSpeed : 0) + Math.min(1, (S.flows[0] + S.flows[1]) * 0.4);
    S.wave = approach(S.wave, Math.min(1, agitation), 1.5, dt);
    S.wavePhase = (S.wavePhase + dt * (3 + 5 * S.blenderSpeed)) % (TAU * 100);

    // ---- sensors (float switches see the sloshing surface)
    const slosh = 0.006 * S.wave * Math.sin(S.wavePhase * 1.7);
    S.full = S.level + slosh >= K.fullAt;
    S.empty = S.level <= K.emptyAt;
    if (S.measuredC >= K.setpointC) S.tempOk = true;
    else if (S.measuredC < K.setpointC - K.hysteresisC) S.tempOk = false;
    io.setInput(BT_IN.FULL, S.full);
    io.setInput(BT_IN.TEMP_OK, S.tempOk);
    io.setInput(BT_IN.EMPTY, S.empty);
    const noise = (this.rand() - 0.5) * 0.1;
    io.setAnalogIn(0, S.measuredC + noise);
    io.setAnalogIn(1, Math.min(100, S.level * 100 + slosh * 100));

    // ---- batch accounting: a charged tank drained back to empty is one batch
    if (S.level >= 0.5) this.charged = true;
    if (this.charged && S.empty && drainOpen > 0) {
      this.charged = false;
      this.stats.batches++;
    }
    this.stats.level_pct = Math.round(S.level * 1000) / 10;
    this.stats.temp_C = Math.round(S.tempC * 10) / 10;
    this.stats.drained_L = Math.round(this.drainedL);
    this.stats.spilled_L = Math.round(this.spilledL);

    // ---- alarms
    setAlarm(this.alarms, ALARM_OVERFLOW, S.overflowing);
    setAlarm(this.alarms, ALARM_DRY_HEAT, heaterOn && !submerged);
    setAlarm(this.alarms, ALARM_OVERTEMP, S.tempC > 90);
    setAlarm(this.alarms, ALARM_DRY_BLEND, blendOn && !covered);
  }

  reset(): void {
    const S = this.state;
    S.liquid.clear();
    S.volumeL = 0;
    S.level = 0;
    S.tempC = S.measuredC = BATCH_TANK.ambientC;
    S.valves.fill(0);
    S.flows.fill(0);
    S.supply.fill(0.85);
    S.heaterGlow = 0;
    S.blenderSpeed = 0;
    S.wave = 0;
    S.full = S.tempOk = S.overflowing = false;
    S.spilledL = 0;
    S.empty = true;
    S.uniformity = 1;
    this.sinceSpill = 99;
    this.charged = false;
    this.drainedL = this.spilledL = 0;
    this.alarms.length = 0;
    this.stats.batches = 0;
    this.stats.level_pct = 0;
    this.stats.temp_C = BATCH_TANK.ambientC;
    this.stats.drained_L = 0;
    this.stats.spilled_L = 0;
  }
}

// ------------------------------------------------------------------ sample program (Lab 17)

const rung = (text: string, comment?: string) => (comment ? { text, comment } : { text });

export const batchTankDef: MachineDef = {
  kind: 'batchTank',
  title: 'Batch Tank',
  description:
    'Clear acrylic batch tank fed by gravity from two supply tanks: Feed A (blue) through Fill_Valve_1 and Feed B (yellow) through Fill_Valve_2. ' +
    'An immersion heater warms the batch, a top-mounted blender mixes the two feeds into one colour and the drain valve empties the tank. ' +
    'Float switches report Tank_Full (95 %) and Tank_Empty (2 %); a thermostat sets Temp_OK at 60 °C. ' +
    'Additions to the work-order I/O: Stop pushbutton (N/C) on input 9, temperature transmitter TT1 (0–100 °C) on analog channel 0 and level transmitter LT1 (0–100 %) on analog channel 1.',
  io: {
    inputs: [
      { point: 0, tag: 'Tank_Full', description: 'Tank full level switch (on at 95 %)' },
      { point: 1, tag: 'Temp_OK', description: 'Thermostat: batch at temperature (60 °C)' },
      { point: 2, tag: 'Tank_Empty', description: 'Tank empty level switch (on at 2 % or less)' },
      { point: 8, tag: 'Start_PB', description: 'Start pushbutton (N/O)' },
      { point: 9, tag: 'Stop_PB', description: 'Stop pushbutton (N/C) - added' },
    ],
    outputs: [
      { point: 0, tag: 'Fill_Valve_1', description: 'Fill valve 1 (Feed A, blue)' },
      { point: 1, tag: 'Fill_Valve_2', description: 'Fill valve 2 (Feed B, yellow)' },
      { point: 2, tag: 'Drain_Valve', description: 'Drain valve' },
      { point: 3, tag: 'Heater', description: 'Immersion heater contactor' },
      { point: 4, tag: 'Blend_Motor', description: 'Blender motor starter' },
    ],
    analogIn: [
      { channel: 0, tag: 'TT1', description: 'Batch temperature transmitter - added', range: '4-20mA', lowEng: 0, highEng: 100, units: '°C' },
      { channel: 1, tag: 'LT1', description: 'Batch tank level transmitter - added', range: '4-20mA', lowEng: 0, highEng: 100, units: '%' },
    ],
  },
  create: (seed = 1) => new BatchTankMachine(seed),
  sample: {
    tags: [
      { name: 'Step_Idle', dataType: 'BOOL', description: 'Step 0: idle, waiting for Start' },
      { name: 'Step_Fill1', dataType: 'BOOL', description: 'Step 1: fill with Feed A for a timed portion' },
      { name: 'Step_Fill2', dataType: 'BOOL', description: 'Step 2: fill with Feed B until Tank_Full' },
      { name: 'Step_Heat', dataType: 'BOOL', description: 'Step 3: heat and blend until Temp_OK' },
      { name: 'Step_Blend', dataType: 'BOOL', description: 'Step 4: blend for a few more seconds' },
      { name: 'Step_Drain', dataType: 'BOOL', description: 'Step 5: drain until Tank_Empty (+ run-out)' },
      { name: 'Start_Ons', dataType: 'BOOL', description: 'One-shot storage for the Start pushbutton' },
      { name: 'Fill1_Tmr', dataType: 'TIMER', description: 'Feed A portion time' },
      { name: 'Blend_Tmr', dataType: 'TIMER', description: 'Extra blend time after temperature is reached' },
      { name: 'Drain_Tmr', dataType: 'TIMER', description: 'Drain run-out after the empty switch' },
      { name: 'Batch_Count', dataType: 'COUNTER', description: 'Completed batches' },
    ],
    rungs: [
      rung(
        '[XIC S:FS ,XIO Stop_PB ] OTU Step_Fill1 OTU Step_Fill2 OTU Step_Heat OTU Step_Blend OTU Step_Drain OTL Step_Idle ;',
        'Initial step / abort. On the first scan, or when Stop (N/C, so XIO = pressed) is pressed, reset every step and make Idle the active step.',
      ),
      rung(
        'XIC Start_PB ONS Start_Ons XIC Step_Idle XIC Stop_PB OTU Step_Idle OTL Step_Fill1 ;',
        'Transition Idle -> Fill 1: a press of Start (one-shot) while idle and Stop not pressed.',
      ),
      rung(
        'XIC Step_Fill1 [XIC Fill1_Tmr.DN ,XIC Tank_Full ] OTU Step_Fill1 OTL Step_Fill2 ;',
        'Transition Fill 1 -> Fill 2: the Feed A portion time is done (or the tank is already full).',
      ),
      rung('XIC Step_Fill2 XIC Tank_Full OTU Step_Fill2 OTL Step_Heat ;', 'Transition Fill 2 -> Heat: the full level switch is made.'),
      rung('XIC Step_Heat XIC Temp_OK OTU Step_Heat OTL Step_Blend ;', 'Transition Heat -> Blend: the thermostat reports the batch at temperature.'),
      rung('XIC Step_Blend XIC Blend_Tmr.DN OTU Step_Blend OTL Step_Drain ;', 'Transition Blend -> Drain: the extra blend time is done.'),
      rung(
        'XIC Step_Drain XIC Drain_Tmr.DN OTU Step_Drain OTL Step_Idle CTU Batch_Count 9999 0 ;',
        'Transition Drain -> Idle: the tank is empty and the run-out time is done. Count the finished batch.',
      ),
      rung('XIC Step_Fill1 TON Fill1_Tmr 8000 0 ;', 'Step timers. Feed A runs for 8 s (about 40 % of the batch).'),
      rung('XIC Step_Blend TON Blend_Tmr 5000 0 ;', 'Blend 5 s more once the batch is at temperature.'),
      rung('XIC Step_Drain XIC Tank_Empty TON Drain_Tmr 3000 0 ;', 'Keep the drain open 3 s after the empty switch so the residue runs out.'),
      rung('XIC Step_Fill1 XIO Tank_Full OTE Fill_Valve_1 ;', 'Step actions. Fill valve 1 in step Fill 1 (never while full).'),
      rung('XIC Step_Fill2 XIO Tank_Full OTE Fill_Valve_2 ;', 'Fill valve 2 in step Fill 2 until the full switch makes.'),
      rung('XIC Step_Heat XIO Tank_Empty OTE Heater ;', 'Heater in step Heat, interlocked so it never fires with an empty tank.'),
      rung('[XIC Step_Heat ,XIC Step_Blend ] OTE Blend_Motor ;', 'Blender runs while heating and during the extra blend time.'),
      rung('XIC Step_Drain OTE Drain_Valve ;', 'Drain valve in step Drain.'),
    ],
  },
};
