import { describe, it, expect } from 'vitest';
import { Bay } from '../bay';
import { World } from '../world';
import { FLOW_SKID, FS_AI, FS_IN, FS_OUT, FlowSkidMachine, flowSkidDef } from '../machines/flowSkid';
import type { FieldIO } from '../types';

class FakeIO implements FieldIO {
  out = new Set<number>();
  inputs = new Map<number, boolean>();
  analog = new Map<number, number>();
  getOutput(p: number) {
    return this.out.has(p);
  }
  setInput(p: number, on: boolean) {
    this.inputs.set(p, on);
  }
  getInput(p: number) {
    return this.inputs.get(p) ?? false;
  }
  setAnalogIn(ch: number, eng: number) {
    this.analog.set(ch, eng);
  }
  getAnalogOut() {
    return 0;
  }
  set(...points: number[]) {
    this.out = new Set(points);
  }
}

const DT = 0.005;
/** Run and count rising edges and the shortest high/low time of the pulse input. */
function run(m: FlowSkidMachine, io: FakeIO, seconds: number) {
  const n = Math.round(seconds / DT);
  let edges = 0;
  let prev = io.getInput(FS_IN.PULSE);
  let len = 0;
  let minHigh = Infinity;
  let minLow = Infinity;
  /** the first segment started before the measurement: not a whole pulse */
  let whole = false;
  for (let i = 0; i < n; i++) {
    m.step(DT, io);
    const p = io.getInput(FS_IN.PULSE);
    if (p === prev) len++;
    else {
      if (len > 0 && whole) {
        if (prev) minHigh = Math.min(minHigh, len * DT);
        else minLow = Math.min(minLow, len * DT);
      }
      if (p) edges++;
      len = 1;
      whole = true;
    }
    prev = p;
  }
  return { edges, minHigh, minLow };
}

function newBay(): Bay {
  const bay = new Bay('t', flowSkidDef, { x: 0, z: 0, rotationY: 0 });
  const res = bay.loadSample(true);
  expect(res.ok, res.errors.map((e) => e.message).join('\n')).toBe(true);
  return bay;
}

function ticks(bay: Bay, seconds: number) {
  const n = Math.round(seconds / 0.005);
  for (let i = 0; i < n; i++) bay.tick();
}

function press(bay: Bay, id: string) {
  bay.machine.setControl(id, 1);
  ticks(bay, 0.1);
  bay.machine.setControl(id, 0);
}

describe('flow skid physics', () => {
  it('lists flow, temperature, pressure and the total first (the HUD shows four stats)', () => {
    const m = new FlowSkidMachine(1);
    expect(Object.keys(m.stats).slice(0, 4)).toEqual(['flow_Lpm', 'temp_C', 'pressure_kPa', 'total_L']);
    const io = new FakeIO();
    io.set(FS_OUT.PUMP);
    run(m, io, 3);
    expect(Object.keys(m.stats).slice(0, 4)).toEqual(['flow_Lpm', 'temp_C', 'pressure_kPa', 'total_L']);
    expect(m.stats.pressure_kPa).toBeGreaterThan(300);
  });

  it('wires Start N/O and Stop N/C, and the sliders clamp', () => {
    const m = new FlowSkidMachine(1);
    const io = new FakeIO();
    run(m, io, 0.01);
    expect(io.getInput(FS_IN.START)).toBe(false);
    expect(io.getInput(FS_IN.STOP)).toBe(true);
    m.setControl('flow', 500);
    expect(m.control('flow')!.value).toBe(200);
    m.setControl('temp', -99);
    expect(m.control('temp')!.value).toBe(-50);
  });

  it('flow only exists while the pump runs', () => {
    const m = new FlowSkidMachine(1);
    const io = new FakeIO();
    m.setControl('flow', 150);
    const idle = run(m, io, 3);
    expect(m.state.flowLpm).toBe(0);
    expect(idle.edges).toBe(0);
    expect(m.state.pumpSpeed).toBe(0);
    io.set(FS_OUT.PUMP);
    run(m, io, 4);
    expect(m.state.pumpSpeed).toBeGreaterThan(0.99);
    expect(m.state.flowLpm).toBeCloseTo(150, 0);
    io.set();
    run(m, io, 8);
    expect(m.state.pumpSpeed).toBe(0);
    expect(m.state.flowLpm).toBe(0);
    const p = m.state.pulse;
    const r = run(m, io, 2);
    expect(r.edges).toBe(0);
    expect(m.state.pulse).toBe(p);
  });

  it('pulses at K-factor 5 per litre, never shorter than 25 ms, up to 16.7 Hz at 200 L/min', () => {
    for (const flow of [30, 120, 200]) {
      const m = new FlowSkidMachine(1);
      const io = new FakeIO();
      m.setControl('flow', flow);
      io.set(FS_OUT.PUMP);
      run(m, io, 5); // settle
      const r = run(m, io, 10);
      const hz = r.edges / 10;
      expect(hz).toBeCloseTo((flow / 60) * FLOW_SKID.kFactor, 0);
      expect(r.minHigh).toBeGreaterThanOrEqual(0.025 - 1e-9);
      expect(r.minLow).toBeGreaterThanOrEqual(0.025 - 1e-9);
      expect(m.state.pulses / m.state.totalL).toBeCloseTo(FLOW_SKID.kFactor, 0);
    }
  });

  it('transmitters follow the process sliders (pressure needs the pump)', () => {
    const m = new FlowSkidMachine(1);
    const io = new FakeIO();
    m.setControl('temp', 70);
    m.setControl('pressure', 500);
    run(m, io, 10);
    expect(io.analog.get(FS_AI.TT)!).toBeCloseTo(70, 0);
    expect(io.analog.get(FS_AI.PT)!).toBeLessThan(FLOW_SKID.staticKPa + 5);
    io.set(FS_OUT.PUMP);
    run(m, io, 5);
    expect(Math.abs(io.analog.get(FS_AI.PT)! - 500)).toBeLessThan(3);
  });

  it('reports a dead-headed pump and a lifting relief valve', () => {
    const m = new FlowSkidMachine(1);
    const io = new FakeIO();
    m.setControl('flow', 0);
    io.set(FS_OUT.PUMP);
    run(m, io, 8);
    expect(m.alarms).toContain('Pump dead-headed: running against a closed throttle valve');
    m.setControl('flow', 100);
    m.setControl('pressure', 790);
    run(m, io, 3);
    expect(m.alarms).toEqual(['Relief valve lifting: line pressure above 750 kPa']);
  });
});

describe('flow skid with the sample program (Lab 16)', () => {
  it('computes the flow rate for several slider settings and totalizes', () => {
    const bay = newBay();
    const m = bay.machine as FlowSkidMachine;
    const c = bay.controller;
    ticks(bay, 0.5);
    expect(bay.io.getOutput(FS_OUT.PUMP)).toBe(false);
    press(bay, 'start');
    expect(bay.io.getOutput(FS_OUT.PUMP)).toBe(true);
    let lastTotal = 0;
    for (const flow of [60, 150, 190]) {
      m.setControl('flow', flow);
      ticks(bay, 12);
      const rate = c.readNumber('Flow_Rate');
      const avg = c.readNumber('Flow_Avg');
      // one pulse per window = 12 L/min resolution; the window is 1 s + one scan
      expect(Math.abs(rate - flow), `Flow_Rate ${rate} at ${flow}`).toBeLessThanOrEqual(12 + flow * 0.015);
      expect(Math.abs(avg - flow), `Flow_Avg ${avg} at ${flow}`).toBeLessThanOrEqual(flow * 0.05);
      const total = c.readNumber('Total_L');
      expect(total).toBeGreaterThan(lastTotal);
      lastTotal = total;
    }
    // the totalizer agrees with the litres actually pumped (within one window)
    expect(Math.abs(c.readNumber('Total_L') - m.state.totalL)).toBeLessThan(4);
    expect(c.majorFault).toBeNull();
    expect(c.mode).toBe('RUN');
    // stop the pump: the rate falls to zero and the total stops growing
    press(bay, 'stop');
    expect(bay.io.getOutput(FS_OUT.PUMP)).toBe(false);
    ticks(bay, 8);
    expect(c.readNumber('Flow_Rate')).toBe(0);
    const t = c.readNumber('Total_L');
    ticks(bay, 3);
    expect(c.readNumber('Total_L')).toBe(t);
  });

  it('the machine pulse count agrees exactly with the PLC counter on input 8', () => {
    const bay = newBay();
    const m = bay.machine as FlowSkidMachine;
    const c = bay.controller;
    ticks(bay, 0.2);
    press(bay, 'start');
    for (const flow of [200, 37, 120]) {
      m.setControl('flow', flow);
      ticks(bay, 7);
      expect(c.readNumber('Pulse_Ctr.ACC')).toBe(m.state.pulses);
      expect(m.stats.pulses).toBe(m.state.pulses);
    }
    expect(m.state.pulses).toBeGreaterThan(100);
    press(bay, 'stop');
    ticks(bay, 6);
    expect(c.readNumber('Pulse_Ctr.ACC')).toBe(m.state.pulses);
  });

  it('lights the alarm lamp above 60 °C or 600 kPa', () => {
    const bay = newBay();
    const m = bay.machine as FlowSkidMachine;
    const c = bay.controller;
    ticks(bay, 2);
    expect(bay.io.getOutput(FS_OUT.ALARM)).toBe(false);
    expect(c.readNumber('TT')).toBeCloseTo(25, 0);
    m.setControl('temp', 70);
    ticks(bay, 6);
    expect(c.readNumber('TT')).toBeGreaterThan(60);
    expect(bay.io.getOutput(FS_OUT.ALARM)).toBe(true);
    m.setControl('temp', 25);
    ticks(bay, 8);
    expect(bay.io.getOutput(FS_OUT.ALARM)).toBe(false);
    // pressure: only with the pump running
    m.setControl('pressure', 700);
    ticks(bay, 3);
    expect(bay.io.getOutput(FS_OUT.ALARM)).toBe(false);
    press(bay, 'start');
    ticks(bay, 3);
    expect(c.readNumber('PT')).toBeGreaterThan(600);
    expect(bay.io.getOutput(FS_OUT.ALARM)).toBe(true);
    expect(c.majorFault).toBeNull();
  });

  it('Program mode stops the pump', () => {
    const bay = newBay();
    const m = bay.machine as FlowSkidMachine;
    ticks(bay, 0.2);
    press(bay, 'start');
    ticks(bay, 3);
    expect(m.state.flowLpm).toBeGreaterThan(100);
    bay.controller.setMode('PROGRAM');
    ticks(bay, 8);
    expect(m.state.pumpSpeed).toBe(0);
    expect(m.state.flowLpm).toBe(0);
  });

  it('runs in the world bay 6 without faults', () => {
    const w = new World();
    const bay = w.bay('bay6')!;
    expect(bay.def.kind).toBe('flowSkid');
    bay.machine.setControl('start', 1);
    w.runFor(0.1);
    bay.machine.setControl('start', 0);
    w.runFor(5);
    expect(bay.controller.mode).toBe('RUN');
    expect(bay.controller.readNumber('Flow_Rate')).toBeGreaterThan(100);
  });
});
