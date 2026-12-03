import { describe, it, expect } from 'vitest';
import { Bay } from '../bay';
import { World } from '../world';
import { THREE_MOTOR, TM_IN, TM_OUT, ThreeMotorMachine, threeMotorDef } from '../machines/threeMotor';
import type { FieldIO } from '../types';

class FakeIO implements FieldIO {
  out = new Set<number>();
  inputs = new Map<number, boolean>();
  getOutput(p: number) {
    return this.out.has(p);
  }
  setInput(p: number, on: boolean) {
    this.inputs.set(p, on);
  }
  getInput(p: number) {
    return this.inputs.get(p) ?? false;
  }
  setAnalogIn() {}
  getAnalogOut() {
    return 0;
  }
  set(...points: number[]) {
    this.out = new Set(points);
  }
}

const DT = 0.005;
function run(m: ThreeMotorMachine, io: FakeIO, seconds: number) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) m.step(DT, io);
}

function newBay(): Bay {
  const bay = new Bay('t', threeMotorDef, { x: 0, z: 0, rotationY: 0 });
  const res = bay.loadSample(true);
  expect(res.ok, res.errors.map((e) => e.message).join('\n')).toBe(true);
  return bay;
}

function ticks(bay: Bay, seconds: number, each?: (tMs: number) => void) {
  const n = Math.round(seconds / 0.005);
  for (let i = 0; i < n; i++) {
    bay.tick();
    each?.(bay.controller.time);
  }
}

/** Press and release a pushbutton (100 ms). */
function press(bay: Bay, id: string) {
  bay.machine.setControl(id, 1);
  ticks(bay, 0.1);
  bay.machine.setControl(id, 0);
}

const motors = (bay: Bay) => [TM_OUT.M1, TM_OUT.M2, TM_OUT.M3].map((p) => bay.io.getOutput(p));

/** Times (ms) at which each motor output changed to `on` (first change after `from`). */
function watch(bay: Bay, seconds: number) {
  const on: (number | null)[] = [null, null, null];
  const off: (number | null)[] = [null, null, null];
  let prev = motors(bay);
  const t0 = bay.controller.time;
  ticks(bay, seconds, (t) => {
    const now = motors(bay);
    for (let i = 0; i < 3; i++) {
      if (now[i] && !prev[i] && on[i] === null) on[i] = t - t0;
      if (!now[i] && prev[i] && off[i] === null) off[i] = t - t0;
    }
    prev = now;
  });
  return { on, off };
}

describe('three-motor panel physics', () => {
  it('wires Start N/O, Shut_Down N/C and the latching E-stop N/C', () => {
    const m = new ThreeMotorMachine();
    const io = new FakeIO();
    run(m, io, 0.01);
    expect(io.getInput(TM_IN.START_1)).toBe(false);
    expect(io.getInput(TM_IN.START_2)).toBe(false);
    expect(io.getInput(TM_IN.SHUT_DOWN)).toBe(true);
    expect(io.getInput(TM_IN.E_STOP)).toBe(true);
    m.setControl('estop', 1);
    m.setControl('estop', 0);
    run(m, io, 0.01);
    expect(io.getInput(TM_IN.E_STOP)).toBe(false);
    expect(m.alarms[0]).toMatch(/Emergency stop pressed/);
    m.setControl('estop', 1); // twist to release
    run(m, io, 0.01);
    expect(io.getInput(TM_IN.E_STOP)).toBe(true);
    expect(m.alarms).toEqual([]);
    expect(m.stats.estops).toBe(1);
  });

  it('a motor only turns while its contactor is energized, runs up and coasts down', () => {
    const m = new ThreeMotorMachine();
    const io = new FakeIO();
    run(m, io, 1);
    expect(m.state.motors.every((x) => x.speed === 0 && !x.contactor)).toBe(true);
    io.set(TM_OUT.M1);
    run(m, io, 0.02);
    expect(m.state.motors[0].contactor).toBe(false); // pull-in delay
    run(m, io, 0.01);
    expect(m.state.motors[0].contactor).toBe(true);
    expect(io.getInput(TM_IN.M1_AUX)).toBe(true);
    run(m, io, 3);
    expect(m.state.motors[0].speed).toBeGreaterThan(0.99);
    expect(m.stats.m1_rpm).toBeGreaterThan(1430);
    expect(m.state.motors[1].speed).toBe(0);
    expect(m.state.motors[2].speed).toBe(0);
    io.set();
    run(m, io, 0.5);
    expect(m.state.motors[0].contactor).toBe(false);
    expect(io.getInput(TM_IN.M1_AUX)).toBe(false);
    const coasting = m.state.motors[0].speed;
    expect(coasting).toBeGreaterThan(0.3); // still coasting
    run(m, io, 10);
    expect(m.state.motors[0].speed).toBe(0);
    const a = m.state.motors[0].angle;
    run(m, io, 1);
    expect(m.state.motors[0].angle).toBe(a);
    expect(m.stats.m1_starts).toBe(1);
  });

  it('the flywheel (M3) has the most inertia', () => {
    const m = new ThreeMotorMachine();
    const io = new FakeIO();
    io.set(TM_OUT.M1, TM_OUT.M2, TM_OUT.M3);
    run(m, io, 0.5);
    const [s1, s2, s3] = m.state.motors.map((x) => x.speed);
    expect(s1).toBeGreaterThan(s2);
    expect(s2).toBeGreaterThan(s3);
    expect(THREE_MOTOR.tauDown[2]).toBeGreaterThan(THREE_MOTOR.tauDown[0]);
  });

  it('the safety relay holds every contactor off while the E-stop is pressed', () => {
    const m = new ThreeMotorMachine();
    const io = new FakeIO();
    io.set(TM_OUT.M1, TM_OUT.M2, TM_OUT.M3);
    run(m, io, 2);
    expect(m.state.motors.every((x) => x.contactor)).toBe(true);
    m.setControl('estop', 1);
    run(m, io, 0.05);
    expect(m.state.motors.every((x) => !x.contactor)).toBe(true);
    expect(m.alarms).toContain('M2 output still on with the E-stop pressed (safety relay holds the contactor off)');
    run(m, io, 20);
    expect(m.state.motors.every((x) => x.speed === 0)).toBe(true);
  });
});

describe('three-motor panel with the sample program (Lab 18)', () => {
  it('Start_1 starts M1, M2 5 s later and M3 5 s after that', () => {
    const bay = newBay();
    ticks(bay, 0.5);
    expect(motors(bay)).toEqual([false, false, false]);
    bay.machine.setControl('start1', 1);
    const w = watch(bay, 0.1);
    bay.machine.setControl('start1', 0);
    const w2 = watch(bay, 12);
    expect(w.on[0]).not.toBeNull();
    expect(w.on[0]!).toBeLessThanOrEqual(20);
    // M2 / M3 times measured from the Start press (0.1 s window before)
    expect((w2.on[1]! + 100) / 1000).toBeCloseTo(5, 1);
    expect((w2.on[2]! + 100) / 1000).toBeCloseTo(10, 1);
    const m = bay.machine as ThreeMotorMachine;
    ticks(bay, 6);
    expect(m.state.motors.every((x) => x.contactor && x.speed > 0.95)).toBe(true);
    expect([0, 1, 2].map((p) => bay.io.getInput(p))).toEqual([true, true, true]); // aux contacts
    expect(bay.controller.majorFault).toBeNull();
  });

  it('Start_2 starts M3 only', () => {
    const bay = newBay();
    ticks(bay, 0.2);
    press(bay, 'start2');
    ticks(bay, 12);
    expect(motors(bay)).toEqual([false, false, true]);
  });

  it('Shut_Down stops M3 at once, M2 3 s later and M1 3 s after that', () => {
    const bay = newBay();
    ticks(bay, 0.2);
    press(bay, 'start1');
    ticks(bay, 11);
    expect(motors(bay)).toEqual([true, true, true]);
    bay.machine.setControl('shutdown', 1);
    const w = watch(bay, 0.1);
    bay.machine.setControl('shutdown', 0);
    const w2 = watch(bay, 8);
    expect(w.off[2]).not.toBeNull();
    expect(w.off[2]!).toBeLessThanOrEqual(20);
    expect((w2.off[1]! + 100) / 1000).toBeCloseTo(3, 1);
    expect((w2.off[0]! + 100) / 1000).toBeCloseTo(6, 1);
    expect(motors(bay)).toEqual([false, false, false]);
    // no restart by itself, a new Start_1 starts a new sequence
    ticks(bay, 6);
    expect(motors(bay)).toEqual([false, false, false]);
    press(bay, 'start1');
    expect(motors(bay)[0]).toBe(true);
    expect(bay.controller.majorFault).toBeNull();
  });

  it('E-stop drops every motor at once and needs a release plus a new Start', () => {
    const bay = newBay();
    const m = bay.machine as ThreeMotorMachine;
    ticks(bay, 0.2);
    press(bay, 'start1');
    ticks(bay, 11);
    expect(motors(bay)).toEqual([true, true, true]);
    m.setControl('estop', 1);
    m.setControl('estop', 0);
    ticks(bay, 0.02);
    expect(motors(bay)).toEqual([false, false, false]);
    expect(m.state.motors.every((x) => !x.contactor)).toBe(true);
    ticks(bay, 3);
    // Start is ignored while the E-stop is pressed
    press(bay, 'start1');
    press(bay, 'start2');
    ticks(bay, 1);
    expect(motors(bay)).toEqual([false, false, false]);
    // release: still nothing runs
    m.setControl('estop', 1);
    m.setControl('estop', 0);
    ticks(bay, 5);
    expect(motors(bay)).toEqual([false, false, false]);
    expect(m.alarms).toEqual([]);
    press(bay, 'start1');
    expect(motors(bay)).toEqual([true, false, false]);
    ticks(bay, 5.2);
    expect(motors(bay)).toEqual([true, true, false]);
    expect(bay.controller.majorFault).toBeNull();
  });

  it('Program mode de-energizes every motor', () => {
    const bay = newBay();
    const m = bay.machine as ThreeMotorMachine;
    ticks(bay, 0.2);
    press(bay, 'start1');
    ticks(bay, 11);
    bay.controller.setMode('PROGRAM');
    ticks(bay, 0.1);
    expect(m.state.motors.every((x) => !x.contactor)).toBe(true);
    ticks(bay, 20);
    expect(m.state.motors.every((x) => x.speed === 0)).toBe(true);
  });

  it('runs in the world bay 1 without faults', () => {
    const w = new World();
    const bay = w.bay('bay1')!;
    expect(bay.def.kind).toBe('threeMotor');
    bay.machine.setControl('start1', 1);
    w.runFor(0.1);
    bay.machine.setControl('start1', 0);
    w.runFor(12);
    expect(bay.controller.mode).toBe('RUN');
    expect(motors(bay)).toEqual([true, true, true]);
  });
});
