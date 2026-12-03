/**
 * Flow Skid (spec 6.6, coursework Lab 16).
 *
 * A pump test loop on a skid: reservoir tank T-101 -> centrifugal pump P-101
 * -> pressure transmitter PT-101 and gauge -> turbine flow meter FT-101 ->
 * clear sight section -> temperature transmitter TT-101 and gauge -> throttle
 * valve HV-101 -> back to the tank.
 *
 * The panel sliders play the process: Flow sets the throttle valve (the flow
 * the loop gives with the pump at full speed), Temperature the fluid
 * temperature and Pressure the line pressure with the pump running. Flow only
 * exists while the pump runs (Pump_Run, output 0); the pump runs up in about
 * 1 s and coasts down when its output drops.
 *
 * FT-101 is a turbine meter with a K-factor of 5 pulses per litre and a
 * square-wave pickup (50 % duty): 200 L/min gives 16.7 Hz, so every pulse is
 * 30 ms high and 30 ms low (never under 25 ms on the 5 ms physics grid) and a
 * 10 ms scan never misses one.
 * TT-101 is -50..80 degC and PT-101 0..800 kPa, both 4-20 mA, with a little
 * measurement noise.
 */
import { BaseMachine, rng } from '../machineBase';
import type { FieldIO, Indicator, MachineDef } from '../types';

/** Input points (Local:1:I.Data.x) */
export const FS_IN = { PULSE: 8, START: 9, STOP: 10 } as const;
/** Output points (Local:2:O.Data.x) */
export const FS_OUT = { PUMP: 0, ALARM: 1 } as const;
/** Analog input channels (Local:5:I.ChNData) */
export const FS_AI = { TT: 0, PT: 1 } as const;

export const FLOW_SKID = {
  /** Turbine meter K-factor (pulses per litre) */
  kFactor: 5,
  maxFlowLpm: 200,
  /** Pump run-up / coast-down time constants (s) and friction (speed/s) so it stops in finite time */
  pumpUp: 0.6,
  pumpDown: 0.9,
  pumpFriction: 0.05,
  /** Flow and pressure lag behind the pump (s) */
  flowTau: 0.35,
  pressTau: 0.3,
  /** Fluid temperature lag behind the slider (s) */
  tempTau: 1.5,
  /** Static head in the loop with the pump stopped (kPa) */
  staticKPa: 20,
  /** Measurement noise (peak) */
  ttNoise: 0.15,
  ptNoise: 1.5,
  /** Throttle valve handwheel travel (s for full stroke) */
  valveStroke: 1.5,
  /** Pump shaft revolutions per second shown at full speed (visual) */
  visualRps: 4,
  /** Fluid speed in the sight glass at full flow (m/s, visual) */
  visualVelocity: 0.6,
  /** Dead-head and relief alarm limits */
  deadHeadLpm: 5,
  deadHeadDelay: 5,
  reliefKPa: 750,
} as const;

export interface FlowSkidState {
  pumpRun: boolean;
  alarmLamp: boolean;
  /** Pump speed 0..1 */
  pumpSpeed: number;
  /** Pump / motor shaft angle (rad, visual) */
  pumpAngle: number;
  /** Flow through the loop (L/min) */
  flowLpm: number;
  /** Fluid temperature (degC) */
  tempC: number;
  /** Line pressure (kPa) */
  pressureKPa: number;
  /** Transmitter readings sent to the PLC (with noise) */
  ttC: number;
  ptKPa: number;
  /** Turbine pickup output (input 8) */
  pulse: boolean;
  /** Pickup phase in pulses (fractional part < 0.5 = pulse high) */
  pulsePhase: number;
  /** Pulses emitted since reset (rising edges of the pickup) */
  pulses: number;
  /** Litres pumped since reset (true value) */
  totalL: number;
  /** Fluid travel in the sight glass (m, visual) */
  flowDist: number;
  /** Throttle valve opening 0..1 (handwheel) */
  valveOpen: number;
  deadHead: boolean;
  relief: boolean;
}

const ALARM_DEAD_HEAD = 'Pump dead-headed: running against a closed throttle valve';
const ALARM_RELIEF = 'Relief valve lifting: line pressure above 750 kPa';

export class FlowSkidMachine extends BaseMachine {
  readonly state: FlowSkidState;
  private readonly rand: () => number;
  private deadT = 0;
  private alarmKey = -1;

  constructor(seed = 1) {
    super([
      { id: 'start', label: 'Pump Start', kind: 'momentary', contact: 'NO', point: FS_IN.START, color: '#2fa84f', value: 0 },
      { id: 'stop', label: 'Pump Stop', kind: 'momentary', contact: 'NC', point: FS_IN.STOP, color: '#d23a2a', value: 0 },
      { id: 'flow', label: 'Flow', kind: 'slider', min: 0, max: FLOW_SKID.maxFlowLpm, step: 1, units: 'L/min', value: 120 },
      { id: 'temp', label: 'Temperature', kind: 'slider', min: -50, max: 80, step: 0.5, units: '°C', value: 25 },
      { id: 'pressure', label: 'Pressure', kind: 'slider', min: 0, max: 800, step: 5, units: 'kPa', value: 350 },
    ]);
    this.rand = rng(seed * 2654435761 + 7);
    const lamp = (id: string, label: string, color: string, on: (io: FieldIO) => boolean): Indicator => ({ id, label, color, on });
    this.indicators.push(
      lamp('pump', 'Pump Running', '#33d16a', (io) => io.getOutput(FS_OUT.PUMP)),
      lamp('alarm', 'Process Alarm', '#ff3b30', (io) => io.getOutput(FS_OUT.ALARM)),
      lamp('pulse', 'FT Pulse', '#ffb020', (io) => io.getInput(FS_IN.PULSE)),
    );
    const t = this.slider('temp');
    this.state = {
      pumpRun: false,
      alarmLamp: false,
      pumpSpeed: 0,
      pumpAngle: 0,
      flowLpm: 0,
      tempC: t,
      pressureKPa: FLOW_SKID.staticKPa,
      ttC: t,
      ptKPa: FLOW_SKID.staticKPa,
      pulse: false,
      pulsePhase: 0,
      pulses: 0,
      totalL: 0,
      flowDist: 0,
      valveOpen: this.slider('flow') / FLOW_SKID.maxFlowLpm,
      deadHead: false,
      relief: false,
    };
    this.reset();
  }

  private slider(id: string): number {
    return this.control(id)?.value ?? 0;
  }

  /** Stop the pump, settle the process at the slider values and zero the totals. Sliders keep their positions. */
  reset(): void {
    const S = this.state;
    S.pumpSpeed = 0;
    S.pumpAngle = 0;
    S.flowLpm = 0;
    S.tempC = this.slider('temp');
    S.ttC = S.tempC;
    S.pressureKPa = FLOW_SKID.staticKPa;
    S.ptKPa = S.pressureKPa;
    S.pulse = false;
    S.pulsePhase = 0;
    S.pulses = 0;
    S.totalL = 0;
    S.flowDist = 0;
    S.valveOpen = this.slider('flow') / FLOW_SKID.maxFlowLpm;
    S.deadHead = false;
    S.relief = false;
    this.deadT = 0;
    // the HUD shows the first four: the three process values (the alarm lamp follows TT and PT) and the total
    this.stats = { flow_Lpm: 0, temp_C: Math.round(S.tempC * 10) / 10, pressure_kPa: Math.round(S.pressureKPa), total_L: 0, pulses: 0 };
    this.alarmKey = -1;
    this.alarms = [];
  }

  protected update(dt: number, io: FieldIO): void {
    const S = this.state;
    const K = FLOW_SKID;
    S.pumpRun = io.getOutput(FS_OUT.PUMP);
    S.alarmLamp = io.getOutput(FS_OUT.ALARM);

    // ---- throttle valve follows the Flow slider (handwheel)
    const valveTarget = this.slider('flow') / K.maxFlowLpm;
    const dv = valveTarget - S.valveOpen;
    const maxStep = dt / K.valveStroke;
    S.valveOpen += Math.abs(dv) <= maxStep ? dv : Math.sign(dv) * maxStep;

    // ---- pump runs up / coasts down (only turns while its output is on)
    if (S.pumpRun) S.pumpSpeed += (1 - S.pumpSpeed) * Math.min(1, dt / K.pumpUp);
    else {
      S.pumpSpeed = Math.max(0, S.pumpSpeed - (S.pumpSpeed / K.pumpDown + K.pumpFriction) * dt);
    }
    S.pumpAngle = (S.pumpAngle + S.pumpSpeed * K.visualRps * 2 * Math.PI * dt) % (2 * Math.PI);

    // ---- flow, pressure, temperature
    const flowTarget = K.maxFlowLpm * S.valveOpen * S.pumpSpeed;
    S.flowLpm += (flowTarget - S.flowLpm) * Math.min(1, dt / K.flowTau);
    if (S.flowLpm < 0.01 && flowTarget === 0) S.flowLpm = 0;
    const pSet = this.slider('pressure');
    const pTarget = K.staticKPa + (pSet - K.staticKPa) * S.pumpSpeed * S.pumpSpeed;
    S.pressureKPa += (pTarget - S.pressureKPa) * Math.min(1, dt / K.pressTau);
    S.tempC += (this.slider('temp') - S.tempC) * Math.min(1, dt / K.tempTau);

    // ---- turbine meter: square wave, K pulses per litre
    const litres = (S.flowLpm / 60) * dt;
    S.totalL += litres;
    S.pulsePhase += litres * K.kFactor;
    if (S.pulsePhase > 1e6) S.pulsePhase -= 1e6;
    const wasHigh = S.pulse;
    S.pulse = S.pulsePhase - Math.floor(S.pulsePhase) < 0.5 && S.pulsePhase > 0;
    // count rising edges, exactly what a counter on input 8 sees (the first pulse rises at phase 0+)
    if (S.pulse && !wasHigh) S.pulses++;
    io.setInput(FS_IN.PULSE, S.pulse);
    S.flowDist = (S.flowDist + (S.flowLpm / K.maxFlowLpm) * K.visualVelocity * dt) % 1000;

    // ---- transmitters (4-20 mA, scaled by the analog module)
    S.ttC = S.tempC + (this.rand() * 2 - 1) * K.ttNoise;
    S.ptKPa = Math.max(0, S.pressureKPa + (this.rand() * 2 - 1) * K.ptNoise);
    io.setAnalogIn(FS_AI.TT, S.ttC);
    io.setAnalogIn(FS_AI.PT, S.ptKPa);

    // ---- machine alarms
    this.deadT = S.pumpSpeed > 0.5 && flowTarget < K.deadHeadLpm ? this.deadT + dt : 0;
    S.deadHead = this.deadT >= K.deadHeadDelay;
    S.relief = S.pressureKPa > K.reliefKPa;
    const key = (S.deadHead ? 1 : 0) | (S.relief ? 2 : 0);
    if (key !== this.alarmKey) {
      this.alarmKey = key;
      const a: string[] = [];
      if (key & 1) a.push(ALARM_DEAD_HEAD);
      if (key & 2) a.push(ALARM_RELIEF);
      this.alarms = a;
    }

    const st = this.stats;
    st.flow_Lpm = Math.round(S.flowLpm * 10) / 10;
    st.total_L = Math.round(S.totalL * 10) / 10;
    st.pulses = S.pulses;
    st.temp_C = Math.round(S.tempC * 10) / 10;
    st.pressure_kPa = Math.round(S.pressureKPa);
  }
}

// ------------------------------------------------------------------ sample program (Lab 16)

const rung = (text: string, comment?: string) => (comment ? { text, comment } : { text });

export const flowSkidDef: MachineDef = {
  kind: 'flowSkid',
  title: 'Flow Skid',
  description:
    'Pump test loop on a skid: reservoir T-101, centrifugal pump P-101, pressure transmitter PT-101, turbine flow meter FT-101 (5 pulses per litre), ' +
    'a clear sight section, temperature transmitter TT-101 and throttle valve HV-101. Panel sliders set the flow (0-200 L/min with the pump running), ' +
    'the fluid temperature and the line pressure. FT pulses on input 8, TT (-50..80 °C, 4-20 mA) on analog channel 0, PT (0..800 kPa, 4-20 mA) on analog channel 1. ' +
    'Additions to the work-order I/O: Pump Start (N/O) on input 9, Pump Stop (N/C) on input 10, Pump_Run on output 0 and Alarm_Lamp on output 1.',
  io: {
    inputs: [
      { point: 8, tag: 'FT_Pulse', description: 'Turbine flow meter pulse (5 pulses per litre)' },
      { point: 9, tag: 'Start_PB', description: 'Pump start pushbutton (N/O) - added' },
      { point: 10, tag: 'Stop_PB', description: 'Pump stop pushbutton (N/C) - added' },
    ],
    outputs: [
      { point: 0, tag: 'Pump_Run', description: 'Pump P-101 motor starter - added' },
      { point: 1, tag: 'Alarm_Lamp', description: 'Process alarm lamp (stack light red) - added' },
    ],
    analogIn: [
      { channel: 0, tag: 'TT', description: 'Temperature transmitter', range: '4-20mA', lowEng: -50, highEng: 80, units: 'degC' },
      { channel: 1, tag: 'PT', description: 'Pressure transmitter', range: '4-20mA', lowEng: 0, highEng: 800, units: 'kPa' },
    ],
  },
  create: (seed = 1) => new FlowSkidMachine(seed),
  sample: {
    tags: [
      { name: 'K_Factor', dataType: 'REAL', value: 5, description: 'Turbine meter K-factor (pulses per litre)' },
      { name: 'Pulse_Ctr', dataType: 'COUNTER', description: 'Flow meter pulses (free-running count)' },
      { name: 'Win_Tmr', dataType: 'TIMER', description: '1 s measuring window' },
      { name: 'Last_Count', dataType: 'DINT', description: 'Pulse count at the end of the previous window' },
      { name: 'Win_Pulses', dataType: 'DINT', description: 'Pulses counted in the last window' },
      { name: 'Flow_Rate', dataType: 'REAL', description: 'Flow rate over the last 1 s window (L/min)' },
      { name: 'Flow_Avg', dataType: 'REAL', description: 'Smoothed flow rate (L/min)' },
      { name: 'Total_L', dataType: 'REAL', description: 'Totalizer (litres)' },
      { name: 'High_Temp', dataType: 'BOOL', description: 'Temperature above 60 °C' },
      { name: 'High_Press', dataType: 'BOOL', description: 'Pressure above 600 kPa' },
    ],
    rungs: [
      rung('[XIC Start_PB ,XIC Pump_Run ] XIC Stop_PB OTE Pump_Run ;', 'Pump start/stop: Start (N/O) starts P-101 and it seals itself in; Stop (N/C, so XIC = not pressed) stops it.'),
      rung('JSR FlowCalc 0 ;', 'Flow calculation subroutine, called every scan (it must see every meter pulse).'),
      rung('GRT TT 60.0 OTE High_Temp ;', 'High temperature: TT-101 above 60 °C.'),
      rung('GRT PT 600.0 OTE High_Press ;', 'High pressure: PT-101 above 600 kPa.'),
      rung('[XIC High_Temp ,XIC High_Press ] OTE Alarm_Lamp ;', 'Process alarm lamp on either alarm.'),
    ],
    routines: [
      {
        name: 'FlowCalc',
        type: 'RLL',
        description: 'Turbine meter: pulse counting, flow rate per 1 s window and totalizer',
        rungs: [
          rung(
            'XIC FT_Pulse CTU Pulse_Ctr 1000000000 0 ;',
            'Count every meter pulse (CTU counts false-to-true transitions). The counter runs free; each window takes the difference, because a RES while the pulse is high would count that pulse twice.',
          ),
          rung('TON Win_Tmr 1000 0 ;', '1 s measuring window (restarted by the RES at the end of this routine).'),
          rung('XIC Win_Tmr.DN SUB Pulse_Ctr.ACC Last_Count Win_Pulses ;', 'End of window: pulses in this window = count now - count at the end of the previous window.'),
          rung('XIC Win_Tmr.DN MOV Pulse_Ctr.ACC Last_Count ;', 'Remember the count for the next window.'),
          rung('XIC Win_Tmr.DN CPT Flow_Rate Win_Pulses*60.0/K_Factor ;', 'Flow rate in L/min = pulses per second x 60 / K-factor (5 pulses per litre, so 12 L/min per pulse in a 1 s window).'),
          rung('XIC Win_Tmr.DN CPT Flow_Avg Flow_Avg+(Flow_Rate-Flow_Avg)*0.3 ;', 'Smoothed flow rate (first-order filter over a few windows) for a steadier display.'),
          rung('XIC Win_Tmr.DN CPT Total_L Total_L+Win_Pulses/K_Factor ;', 'Totalizer: add the litres of this window.'),
          rung('XIC Win_Tmr.DN RES Win_Tmr ;', 'Restart the window.'),
        ],
      },
    ],
  },
};
