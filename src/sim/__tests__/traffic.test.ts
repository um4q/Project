import { describe, it, expect } from 'vitest';
import { Bay } from '../bay';
import { World } from '../world';
import { LANES, TL_IN, TL_OUT, TRAFFIC, TrafficMachine, trafficDef } from '../machines/traffic';
import type { FieldIO } from '../types';

/** A fake field I/O rack for driving the machine without a controller. */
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
function run(m: TrafficMachine, io: FakeIO, seconds: number) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) m.step(DT, io);
}

function newBay(): Bay {
  const bay = new Bay('t', trafficDef, { x: 0, z: 0, rotationY: 0 });
  const res = bay.loadSample(true);
  expect(res.ok, res.errors.map((e) => e.message).join('\n')).toBe(true);
  return bay;
}

function ticks(bay: Bay, seconds: number, each?: (t: number) => void) {
  const n = Math.round(seconds / 0.005);
  for (let i = 0; i < n; i++) {
    bay.tick();
    each?.(bay.controller.time);
  }
}

const NS_RED = TL_OUT.NS_RED;
const EW_RED = TL_OUT.EW_RED;

describe('traffic intersection physics', () => {
  it('wires Start N/O and Stop N/C', () => {
    const m = new TrafficMachine(1);
    const io = new FakeIO();
    run(m, io, 0.01);
    expect(io.getInput(TL_IN.START)).toBe(false);
    expect(io.getInput(TL_IN.STOP)).toBe(true);
    m.setControl('start', 1);
    m.setControl('stop', 1);
    run(m, io, 0.01);
    expect(io.getInput(TL_IN.START)).toBe(true);
    expect(io.getInput(TL_IN.STOP)).toBe(false);
  });

  it('cars stop at a red or dark signal, queue behind each other and trip the loop detectors', () => {
    for (const outs of [[NS_RED, EW_RED], []]) {
      const m = new TrafficMachine(3);
      const io = new FakeIO();
      io.set(...outs);
      run(m, io, 30);
      expect(m.stats.ns_passed + m.stats.ew_passed).toBe(0);
      for (const c of m.state.cars) {
        const l = LANES[c.lane];
        // nobody over a stop line (cars started behind it) and nobody moving
        if (c.s < l.sOut) expect(c.s).toBeLessThanOrEqual(l.sStop + 1e-9);
        expect(c.v).toBeLessThan(1e-6);
      }
      // bumper gaps respected within each lane
      for (let li = 0; li < LANES.length; li++) {
        const s = m.state.cars.filter((c) => c.lane === li && c.s <= LANES[li].length).map((c) => c.s).sort((a, b) => a - b);
        for (let k = 1; k < s.length; k++) expect(s[k] - s[k - 1]).toBeGreaterThanOrEqual(TRAFFIC.carLength + TRAFFIC.minGap - 1e-6);
      }
      expect(io.getInput(TL_IN.NS_DETECT)).toBe(true);
      expect(io.getInput(TL_IN.EW_DETECT)).toBe(true);
      expect(m.alarms).toEqual([]);
    }
  });

  it('green releases only that direction', () => {
    const m = new TrafficMachine(1);
    const io = new FakeIO();
    io.set(TL_OUT.NS_GREEN, EW_RED);
    run(m, io, 20);
    expect(m.stats.ns_passed).toBeGreaterThan(3);
    expect(m.stats.ew_passed).toBe(0);
    expect(m.alarms).toEqual([]);
    io.set(NS_RED, TL_OUT.EW_GREEN);
    run(m, io, 20);
    expect(m.stats.ew_passed).toBeGreaterThan(3);
    expect(m.stats.collisions).toBe(0);
  });

  it('on amber, cars that can stop do, a car right at the line goes through', () => {
    const m = new TrafficMachine(1);
    const io = new FakeIO();
    io.set(TL_OUT.NS_GREEN, EW_RED);
    run(m, io, 6);
    io.set(TL_OUT.NS_AMBER, EW_RED);
    run(m, io, 3);
    const passedAfterAmber = m.stats.ns_passed;
    io.set(NS_RED, EW_RED);
    // long enough for a car that just cleared the box to lap through the tunnel and join the queue
    run(m, io, 25);
    // after the amber nobody new enters: cars already in the box may finish (one per lane at most)
    expect(m.stats.ns_passed - passedAfterAmber).toBeLessThanOrEqual(2);
    for (const c of m.state.cars) {
      const l = LANES[c.lane];
      if (c.s < l.sIn) expect(c.v).toBeLessThan(1e-6);
    }
  });

  it('raises the conflict alarm when both directions are released and cars crash in the box', () => {
    const m = new TrafficMachine(1);
    const io = new FakeIO();
    io.set(TL_OUT.NS_GREEN, TL_OUT.EW_GREEN);
    run(m, io, 0.1);
    expect(m.state.conflict).toBe(true);
    expect(m.alarms).toContain('Conflict: both directions green');
    expect(m.stats.conflicts).toBe(1);
    run(m, io, 20);
    expect(m.stats.collisions).toBeGreaterThan(0);
    expect(m.alarms.some((a) => a.startsWith('Collision'))).toBe(true);
    // a red+green head is reported too
    io.set(NS_RED, TL_OUT.NS_GREEN, EW_RED);
    run(m, io, 0.1);
    expect(m.alarms).toContain('NS signal shows red and green together');
    expect(m.state.conflict).toBe(false);
    // crashed cars are towed after a while, alarms clear
    run(m, io, TRAFFIC.towAfter + 1);
    expect(m.state.cars.some((c) => c.crashed)).toBe(false);
    io.set(NS_RED, EW_RED);
    run(m, io, 0.1);
    expect(m.alarms).toEqual([]);
  });

  it('after conflicting greens are fixed, drivers stop for the wrecks, the box clears and traffic recovers without new crashes', () => {
    for (const [seed, conflictS] of [[1, 31], [2, 31], [4, 31], [6, 31], [2, 3], [4, 15], [6, 7]]) {
      const m = new TrafficMachine(seed);
      const io = new FakeIO();
      io.set(TL_OUT.NS_GREEN, TL_OUT.EW_GREEN);
      // cars do not pile into a wreck: every crash is one NS car meeting one EW car
      let pile = 0;
      for (let i = 0; i < conflictS / DT; i++) {
        m.step(DT, io);
        pile = Math.max(pile, m.state.cars.filter((c) => c.crashed).length);
      }
      if (conflictS > 20) expect(m.stats.collisions, `seed ${seed}`).toBeGreaterThan(1);
      expect(pile, `seed ${seed}`).toBeLessThanOrEqual(4);
      // the player fixes the logic: alternate NS / EW greens with amber and all-red
      const phases = [
        [TL_OUT.NS_GREEN, EW_RED],
        [TL_OUT.NS_AMBER, EW_RED],
        [NS_RED, EW_RED],
        [NS_RED, TL_OUT.EW_GREEN],
        [NS_RED, TL_OUT.EW_AMBER],
        [NS_RED, EW_RED],
      ];
      const secs = [8, 3, 1, 8, 3, 1];
      let settled = -1;
      let p0 = [0, 0];
      for (let k = 0; k < 6 * 6; k++) {
        io.set(...phases[k % 6]);
        run(m, io, secs[k % 6]);
        // cars caught in the box when the lights changed may still touch; 12 s later the box is clear
        // (and never locked up: traffic keeps flowing both ways below)
        if (k === 2) settled = m.stats.collisions;
        if (k === 11) {
          expect(m.state.cars.some((c) => c.crashed), `seed ${seed}: every wreck towed`).toBe(false);
          p0 = [m.stats.ns_passed, m.stats.ew_passed];
        }
      }
      expect(m.stats.collisions, `seed ${seed}: no new crashes once the lights are right`).toBe(settled);
      expect(m.stats.ns_passed - p0[0], `seed ${seed}`).toBeGreaterThan(20);
      expect(m.stats.ew_passed - p0[1], `seed ${seed}`).toBeGreaterThan(20);
      expect(m.alarms).toEqual([]);
    }
  });

  it('reset puts the cars back and clears stats', () => {
    const m = new TrafficMachine(2);
    const io = new FakeIO();
    const start = m.state.cars.map((c) => c.s);
    io.set(TL_OUT.NS_GREEN, EW_RED);
    run(m, io, 10);
    expect(m.stats.ns_passed).toBeGreaterThan(0);
    m.reset();
    expect(m.state.cars.map((c) => c.s)).toEqual(start);
    expect(m.stats.ns_passed).toBe(0);
  });
});

describe('traffic intersection with the sample program (Lab 17)', () => {
  it('runs NS green 8 s, amber 3 s, all red 1 s, EW green 8 s, amber 3 s, all red 1 s; never both green; cars pass both ways', () => {
    const bay = newBay();
    const io = bay.io;
    // phase change log: [time ms, lamp word]
    const word = () =>
      [TL_OUT.NS_RED, TL_OUT.NS_AMBER, TL_OUT.NS_GREEN, TL_OUT.EW_RED, TL_OUT.EW_AMBER, TL_OUT.EW_GREEN].map((p) => (io.getOutput(p) ? '1' : '0')).join('');
    const changes: [number, string][] = [];
    let last = '';
    let unsafe = 0;
    ticks(bay, 60, (t) => {
      const w = word();
      if (w !== last) {
        changes.push([t, w]);
        last = w;
      }
      const nsGo = io.getOutput(TL_OUT.NS_GREEN) || io.getOutput(TL_OUT.NS_AMBER);
      const ewGo = io.getOutput(TL_OUT.EW_GREEN) || io.getOutput(TL_OUT.EW_AMBER);
      if (nsGo && ewGo) unsafe++;
      // every direction always shows exactly one aspect once running
      if (t > 50) {
        expect(Number(io.getOutput(TL_OUT.NS_RED)) + Number(io.getOutput(TL_OUT.NS_AMBER)) + Number(io.getOutput(TL_OUT.NS_GREEN))).toBe(1);
        expect(Number(io.getOutput(TL_OUT.EW_RED)) + Number(io.getOutput(TL_OUT.EW_AMBER)) + Number(io.getOutput(TL_OUT.EW_GREEN))).toBe(1);
      }
    });
    expect(bay.controller.mode).toBe('RUN');
    expect(bay.controller.majorFault).toBeNull();
    expect(unsafe).toBe(0);
    // the sequence (auto start on power-up): NS green -> NS amber -> all red -> EW green -> EW amber -> all red -> NS green ...
    const seq = changes.map((c) => c[1]);
    const NSG = '001100';
    const NSA = '010100';
    const AR = '100100';
    const EWG = '100001';
    const EWA = '100010';
    const start = seq.indexOf(NSG);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(seq.slice(start, start + 7)).toEqual([NSG, NSA, AR, EWG, EWA, AR, NSG]);
    const dur = (k: number) => (changes[start + k + 1][0] - changes[start + k][0]) / 1000;
    expect(dur(0)).toBeCloseTo(8, 1);
    expect(dur(1)).toBeCloseTo(3, 1);
    expect(dur(2)).toBeCloseTo(1, 1);
    expect(dur(3)).toBeCloseTo(8, 1);
    expect(dur(4)).toBeCloseTo(3, 1);
    expect(dur(5)).toBeCloseTo(1, 1);
    const m = bay.machine as TrafficMachine;
    expect(m.stats.ns_passed).toBeGreaterThan(3);
    expect(m.stats.ew_passed).toBeGreaterThan(3);
    expect(m.stats.conflicts).toBe(0);
    expect(m.stats.collisions).toBe(0);
    expect(m.alarms).toEqual([]);
    expect(bay.controller.readNumber('Cycle_Count.ACC')).toBeGreaterThanOrEqual(2);
  });

  it('never crashes with the sample sequence, whatever the car mix: amber runners clear the box before cross traffic enters', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const bay = new Bay('t', trafficDef, { x: 0, z: 0, rotationY: 0 }, seed);
      expect(bay.loadSample(true).ok).toBe(true);
      const m = bay.machine as TrafficMachine;
      ticks(bay, 100);
      expect(m.stats.collisions, `seed ${seed}`).toBe(0);
      expect(m.stats.ns_passed, `seed ${seed}`).toBeGreaterThan(10);
      expect(m.stats.ew_passed, `seed ${seed}`).toBeGreaterThan(10);
      expect(m.alarms, `seed ${seed}`).toEqual([]);
    }
  });

  it('Stop shows red both ways and holds the traffic; Start resumes with NS green', () => {
    const bay = newBay();
    const m = bay.machine as TrafficMachine;
    ticks(bay, 5);
    m.setControl('stop', 1);
    ticks(bay, 0.1);
    m.setControl('stop', 0);
    ticks(bay, 0.1);
    const io = bay.io;
    expect(io.getOutput(TL_OUT.NS_RED)).toBe(true);
    expect(io.getOutput(TL_OUT.EW_RED)).toBe(true);
    expect(io.getOutput(TL_OUT.NS_GREEN) || io.getOutput(TL_OUT.EW_GREEN) || io.getOutput(TL_OUT.NS_AMBER) || io.getOutput(TL_OUT.EW_AMBER)).toBe(false);
    ticks(bay, 5);
    const passed = m.stats.ns_passed + m.stats.ew_passed;
    ticks(bay, 15);
    expect(m.stats.ns_passed + m.stats.ew_passed).toBe(passed);
    expect(io.getOutput(TL_OUT.NS_RED) && io.getOutput(TL_OUT.EW_RED)).toBe(true);
    m.setControl('start', 1);
    ticks(bay, 0.1);
    m.setControl('start', 0);
    ticks(bay, 0.1);
    expect(io.getOutput(TL_OUT.NS_GREEN)).toBe(true);
    expect(io.getOutput(TL_OUT.EW_RED)).toBe(true);
    ticks(bay, 10);
    expect(m.stats.ns_passed + m.stats.ew_passed).toBeGreaterThan(passed);
    expect(bay.controller.majorFault).toBeNull();
  });

  it('Program mode darkens the signals and every car stops at its line', () => {
    const bay = newBay();
    const m = bay.machine as TrafficMachine;
    ticks(bay, 3);
    bay.controller.setMode('PROGRAM');
    ticks(bay, 25);
    expect(m.state.ns).toBe('dark');
    expect(m.state.ew).toBe('dark');
    for (const c of m.state.cars) expect(c.v).toBeLessThan(1e-6);
    expect(m.stats.collisions).toBe(0);
  });

  it('runs in the world bay 3 without faults', () => {
    const w = new World();
    const bay = w.bay('bay3')!;
    expect(bay.def.kind).toBe('traffic');
    w.runFor(30);
    expect(bay.controller.mode).toBe('RUN');
    expect((bay.machine as TrafficMachine).stats.ns_passed).toBeGreaterThan(0);
  });
});
