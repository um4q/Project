/**
 * Three-Motor Panel (spec 6.5, coursework Lab 18).
 *
 * Three induction motors on a test bench, each started by its own contactor
 * on the starter board behind the bench:
 *  - M1 drives an axial cooling fan in a wire guard,
 *  - M2 drives a line shaft through a V-belt (2.7 : 1 reduction),
 *  - M3 drives a heavy flywheel (long run-up and coast-down).
 *
 * The contactor coils are fed through a safety relay in the E-stop circuit, as
 * in a real panel: with the E-stop pressed no contactor can pull in, whatever
 * the PLC outputs do (an alarm reports an output left on with the E-stop
 * pressed). Contactors pull in ~25 ms after their output turns on and drop out
 * ~15 ms after it turns off; motors run up and coast down with their own
 * inertia. Auxiliary contacts report each contactor back on inputs 0..2.
 */
import { BaseMachine } from '../machineBase';
import type { FieldIO, Indicator, MachineDef } from '../types';

/** Input points (Local:1:I.Data.x) */
export const TM_IN = { M1_AUX: 0, M2_AUX: 1, M3_AUX: 2, START_1: 8, START_2: 9, SHUT_DOWN: 12, E_STOP: 13 } as const;
/** Output points (Local:2:O.Data.x) */
export const TM_OUT = { M1: 0, M2: 1, M3: 2 } as const;

export const THREE_MOTOR = {
  /** Contactor pull-in / drop-out delay (s) */
  pullIn: 0.025,
  dropOut: 0.015,
  /** Run-up time constants (s) per motor: fan, belt drive, flywheel */
  tauUp: [0.35, 0.6, 1.4],
  /** Coast-down time constants (s) */
  tauDown: [1.0, 1.6, 3.5],
  /** Bearing friction (speed/s): makes the coast-down end (fan ~3.5 s, belt ~5 s, flywheel ~8 s) */
  friction: 0.03,
  /** Rated motor speed (rpm) */
  ratedRpm: 1450,
  /** Revolutions per second shown by the 3D view at full speed (slowed down so it reads well at 60 fps) */
  visualRps: [3.2, 2.6, 1.6],
  /** M2 belt reduction (driven pulley / motor pulley) */
  beltRatio: 2.7,
} as const;

export interface MotorState {
  /** PLC output (command) */
  cmd: boolean;
  /** Contactor closed (motor energized) */
  contactor: boolean;
  /** Speed 0..1 of rated */
  speed: number;
  /** Motor shaft angle (rad, visual) */
  angle: number;
  /** Time the coil has been in the opposite state of the contacts */
  pending: number;
}

export interface ThreeMotorState {
  motors: MotorState[];
  /** E-stop mushroom pressed (latched) */
  estop: boolean;
  /** Safety relay healthy (E-stop released) */
  safetyOk: boolean;
}

const ALARM_ESTOP = 'Emergency stop pressed - twist to release';
const alarmSafety = (i: number) => `M${i + 1} output still on with the E-stop pressed (safety relay holds the contactor off)`;

export class ThreeMotorMachine extends BaseMachine {
  readonly state: ThreeMotorState;
  private alarmKey = -1;
  private lastEstop = false;

  constructor() {
    super([
      { id: 'start1', label: 'Start 1', kind: 'momentary', contact: 'NO', point: TM_IN.START_1, color: '#2fa84f', value: 0 },
      { id: 'start2', label: 'Start 2', kind: 'momentary', contact: 'NO', point: TM_IN.START_2, color: '#2fa84f', value: 0 },
      { id: 'shutdown', label: 'Shut Down', kind: 'momentary', contact: 'NC', point: TM_IN.SHUT_DOWN, color: '#d23a2a', value: 0 },
      { id: 'estop', label: 'E-Stop', kind: 'estop', contact: 'NC', point: TM_IN.E_STOP, color: '#d40000', value: 0 },
    ]);
    const lamp = (id: string, label: string, color: string, on: (io: FieldIO) => boolean): Indicator => ({ id, label, color, on });
    this.indicators.push(
      lamp('m1', 'M1 Running', '#33d16a', () => this.state.motors[0].contactor),
      lamp('m2', 'M2 Running', '#33d16a', () => this.state.motors[1].contactor),
      lamp('m3', 'M3 Running', '#33d16a', () => this.state.motors[2].contactor),
      lamp('estop', 'E-Stop Active', '#ff3b30', () => this.state.estop),
    );
    this.state = { motors: [0, 1, 2].map(() => ({ cmd: false, contactor: false, speed: 0, angle: 0, pending: 0 })), estop: false, safetyOk: true };
    this.reset();
  }

  /** Stop the motors and clear the counters. The E-stop button keeps its position (it is a physical latch). */
  reset(): void {
    for (const m of this.state.motors) {
      m.cmd = false;
      m.contactor = false;
      m.speed = 0;
      m.angle = 0;
      m.pending = 0;
    }
    // the HUD shows the first four counters: live motor speeds first
    this.stats = { m1_rpm: 0, m2_rpm: 0, m3_rpm: 0, estops: 0, m1_starts: 0, m2_starts: 0, m3_starts: 0 };
    this.alarmKey = -1;
    this.alarms = [];
  }

  protected update(dt: number, io: FieldIO): void {
    const S = this.state;
    const K = THREE_MOTOR;
    S.estop = (this.control('estop')?.value ?? 0) !== 0;
    S.safetyOk = !S.estop;
    if (S.estop && !this.lastEstop) this.stats.estops++;
    this.lastEstop = S.estop;

    let key = S.estop ? 1 : 0;
    for (let i = 0; i < 3; i++) {
      const m = S.motors[i];
      m.cmd = io.getOutput(i);
      // coil fed by the PLC output through the safety relay contacts
      const coil = m.cmd && S.safetyOk;
      if (coil !== m.contactor) {
        m.pending += dt;
        if (m.pending >= (coil ? K.pullIn : K.dropOut) - 1e-9) {
          m.contactor = coil;
          m.pending = 0;
          if (coil) this.stats[`m${i + 1}_starts`]++;
        }
      } else m.pending = 0;
      if (m.contactor) m.speed += (1 - m.speed) * Math.min(1, dt / K.tauUp[i]);
      else {
        m.speed = Math.max(0, m.speed - (m.speed / K.tauDown[i] + K.friction) * dt);
      }
      m.angle = (m.angle + m.speed * K.visualRps[i] * 2 * Math.PI * dt) % (2 * Math.PI);
      this.stats[`m${i + 1}_rpm`] = Math.round(m.speed * K.ratedRpm);
      io.setInput(i, m.contactor);
      if (m.cmd && S.estop) key |= 2 << i;
    }

    if (key !== this.alarmKey) {
      this.alarmKey = key;
      const a: string[] = [];
      if (key & 1) a.push(ALARM_ESTOP);
      for (let i = 0; i < 3; i++) if (key & (2 << i)) a.push(alarmSafety(i));
      this.alarms = a;
    }
  }
}

// ------------------------------------------------------------------ sample program (Lab 18)

const rung = (text: string, comment?: string) => (comment ? { text, comment } : { text });

export const threeMotorDef: MachineDef = {
  kind: 'threeMotor',
  title: 'Three-Motor Panel',
  description:
    'Three motors on a test bench: M1 drives a cooling fan, M2 a line shaft through a V-belt and M3 a heavy flywheel. ' +
    'Each motor has a contactor on the starter board; the contactor coils are fed through a safety relay, so the E-stop cuts every motor in hardware too. ' +
    'Start_1 (N/O) on input 8, Start_2 (N/O) on input 9, Shut_Down (N/C) on input 12, E_Stop (N/C latching mushroom) on input 13; M1..M3 on outputs 0..2. ' +
    'Additions to the work-order I/O: contactor auxiliary contacts M1_Aux..M3_Aux on inputs 0..2.',
  io: {
    inputs: [
      { point: 0, tag: 'M1_Aux', description: 'M1 contactor auxiliary contact (closed = energized) - added' },
      { point: 1, tag: 'M2_Aux', description: 'M2 contactor auxiliary contact (closed = energized) - added' },
      { point: 2, tag: 'M3_Aux', description: 'M3 contactor auxiliary contact (closed = energized) - added' },
      { point: 8, tag: 'Start_1', description: 'Start 1 pushbutton (N/O)' },
      { point: 9, tag: 'Start_2', description: 'Start 2 pushbutton (N/O)' },
      { point: 12, tag: 'Shut_Down', description: 'Shut down pushbutton (N/C)' },
      { point: 13, tag: 'E_Stop', description: 'Emergency stop (N/C, latching mushroom)' },
    ],
    outputs: [
      { point: 0, tag: 'M1', description: 'Motor 1 contactor (cooling fan)' },
      { point: 1, tag: 'M2', description: 'Motor 2 contactor (belt drive)' },
      { point: 2, tag: 'M3', description: 'Motor 3 contactor (flywheel)' },
    ],
  },
  create: () => new ThreeMotorMachine(),
  sample: {
    tags: [
      { name: 'Stopping', dataType: 'BOOL', description: 'Reverse-order shutdown in progress' },
      { name: 'T_Start_M2', dataType: 'TIMER', description: 'Sequenced start: M2 5 s after M1' },
      { name: 'T_Start_M3', dataType: 'TIMER', description: 'Sequenced start: M3 5 s after M2' },
      { name: 'T_Stop_M2', dataType: 'TIMER', description: 'Shutdown: M2 stops 3 s after M3' },
      { name: 'T_Stop_M1', dataType: 'TIMER', description: 'Shutdown: M1 stops 3 s after M2 (6 s after Shut_Down)' },
    ],
    rungs: [
      rung(
        'XIC E_Stop [XIO Shut_Down ,XIC Stopping ] [XIC M1 ,XIC M2 ,XIC M3 ] OTE Stopping ;',
        'Shutdown latch. Shut_Down is N/C, so XIO Shut_Down is true while it is pressed. A press while any motor runs starts the reverse-order shutdown, which holds until every motor is off. The E-stop (N/C) cancels it: everything is off already.',
      ),
      rung(
        '[XIC Start_1 XIC Shut_Down XIO Stopping ,XIC M1 ] XIC E_Stop XIO T_Stop_M1.DN OTE M1 ;',
        'M1: Start_1 starts the sequence (not while Shut_Down is held or a shutdown is running) and M1 seals itself in. The E-stop drops it at once; the shutdown drops it last.',
      ),
      rung('XIC M1 XIO Stopping TON T_Start_M2 5000 0 ;', 'Sequenced start: 5 s after M1 is running, start M2. A shutdown resets the timer so M2 cannot start any more.'),
      rung(
        '[XIC T_Start_M2.DN ,XIC M2 ] XIC E_Stop XIO T_Stop_M2.DN OTE M2 ;',
        'M2: started by the sequence timer and sealed in. The E-stop drops it at once; the shutdown drops it 3 s after M3.',
      ),
      rung('XIC M2 XIO Stopping TON T_Start_M3 5000 0 ;', 'Sequenced start: 5 s after M2 is running, start M3.'),
      rung(
        '[XIC T_Start_M3.DN ,XIC Start_2 XIC Shut_Down ,XIC M3 ] XIC E_Stop XIO Stopping OTE M3 ;',
        'M3: started by the sequence, or on its own by Start_2. It is the first motor to stop on a shutdown (reverse order) and drops at once on the E-stop.',
      ),
      rung('XIC Stopping TON T_Stop_M2 3000 0 ;', 'Shutdown gap 1: M2 stops 3 s after M3.'),
      rung('XIC Stopping TON T_Stop_M1 6000 0 ;', 'Shutdown gap 2: M1 stops 3 s after M2. After the E-stop a new Start press is needed: every seal-in has dropped.'),
    ],
  },
};
