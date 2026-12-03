import { describe, it, expect } from 'vitest';
import { Bay } from '../bay';
import { World } from '../world';
import { INK_IN, INK_OUT, INK_RUN, InkRunMachine, inkColor, inkRunDef, PIGMENTS } from '../machines/inkRun';
import { colorDistance } from '../machines/process/liquid';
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
  set(p: number, on: boolean) {
    if (on) this.out.add(p);
    else this.out.delete(p);
  }
}

const DT = 0.005;
function run(m: InkRunMachine, io: FakeIO, seconds: number) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) m.step(DT, io);
}

function ticks(bay: Bay, seconds: number, each?: () => void) {
  const n = Math.round(seconds / 0.005);
  for (let i = 0; i < n; i++) {
    bay.tick();
    each?.();
  }
}

describe('ink run physics', () => {
  it('has seven differently coloured pigments and a 0-2 m level transmitter', () => {
    expect(PIGMENTS).toHaveLength(7);
    expect(new Set(PIGMENTS.map((p) => p.hex)).size).toBe(7);
    expect(inkRunDef.io.outputs.slice(0, 8).map((o) => [o.point, o.tag])).toEqual([
      [0, 'PMP_1'],
      [1, 'PMP_2'],
      [2, 'PMP_3'],
      [3, 'PMP_4'],
      [4, 'PMP_5'],
      [5, 'PMP_6'],
      [6, 'PMP_7'],
      [7, 'Blender'],
    ]);
    expect(inkRunDef.io.inputs.find((i) => i.point === 8)?.tag).toBe('START');
    expect(inkRunDef.io.analogIn?.[0]).toMatchObject({ channel: 0, tag: 'LT1', lowEng: 0, highEng: 2, range: '4-20mA' });
  });

  it('a pump only adds pigment while its output is on and LT1 follows the level', () => {
    const m = new InkRunMachine(1);
    const io = new FakeIO();
    run(m, io, 1);
    expect(m.state.levelM).toBe(0);
    expect(io.getInput(INK_IN.START)).toBe(false);
    expect(io.getInput(INK_IN.STOP)).toBe(true);
    io.set(2, true); // PMP_3 yellow
    run(m, io, 0.15);
    expect(m.state.pumpSpeed[2]).toBeGreaterThan(0.4);
    expect(m.state.pumpSpeed[2]).toBeLessThan(0.6);
    run(m, io, 4.85); // 5 s: about 0.08 m/s * (5 - 0.15)
    expect(m.state.levelM).toBeGreaterThan(0.37);
    expect(m.state.levelM).toBeLessThan(0.4);
    expect(Math.abs(io.analog.get(0)! - m.state.levelM)).toBeLessThan(0.01);
    io.set(2, false);
    run(m, io, 0.5);
    expect(m.state.pumpSpeed[2]).toBe(0);
    const h = m.state.levelM;
    run(m, io, 2);
    expect(m.state.levelM).toBe(h);
    const comp = m.state.liquid.composition();
    expect(comp[2]).toBeCloseTo(1, 9);
  });

  it('pigments layer until blended; the blender needs its impeller covered', () => {
    const m = new InkRunMachine(1);
    const io = new FakeIO();
    io.set(INK_OUT.BLENDER, true);
    run(m, io, 2);
    expect(m.alarms.some((a) => /impeller/i.test(a))).toBe(true);
    io.set(INK_OUT.BLENDER, false);
    run(m, io, 2);
    expect(m.alarms).toEqual([]);
    io.set(0, true); // cyan
    run(m, io, 4);
    io.set(0, false);
    io.set(4, true); // white
    run(m, io, 4);
    io.set(4, false);
    run(m, io, 0.5);
    expect(m.state.liquid.layers.length).toBeGreaterThanOrEqual(2);
    expect(m.state.uniformity).toBeLessThan(0.6);
    io.set(INK_OUT.BLENDER, true);
    run(m, io, 8);
    expect(m.state.liquid.layers.length).toBe(1);
    expect(m.state.uniformity).toBe(1);
    // cyan + white tint: lighter than pure cyan, still blue-green
    const c = inkColor(m.state.liquid.composition());
    expect(c[2]).toBeGreaterThan(c[0]);
  });

  it('drains by gravity from the bottom, records the batch and overflows at the brim', () => {
    const m = new InkRunMachine(1);
    const io = new FakeIO();
    io.set(5, true);
    io.set(6, true);
    run(m, io, 16); // 2 pumps * 0.08 m/s * 16 s > 2.1 m
    expect(m.state.levelM).toBeCloseTo(INK_RUN.brimM, 6);
    expect(m.state.overflowing).toBe(true);
    expect(m.alarms.some((a) => /overflow/i.test(a))).toBe(true);
    expect(io.analog.get(0)).toBeGreaterThan(2); // transmitter over range
    io.set(5, false);
    io.set(6, false);
    run(m, io, 1);
    expect(m.alarms).toEqual([]);
    io.set(INK_OUT.DRAIN, true);
    run(m, io, 30);
    expect(m.state.levelM).toBe(0);
    expect(m.stats.batches).toBe(1);
    expect(m.state.lastBatch?.levelM).toBeCloseTo(2.1, 2);
    // the spilled ink stays on the skid (puddle) until the machine is reset
    expect(m.state.spilledM).toBeGreaterThan(0.3);
    expect(m.stats.spilled_m).toBeCloseTo(m.state.spilledM, 1);
    m.reset();
    expect(m.state.spilledM).toBe(0);
    expect(m.stats.spilled_m).toBe(0);
  });
});

describe('ink colour run with the sample program (Lab 18)', () => {
  it('a START makes one batch with the recipe colour (cyan 40 %, yellow 40 %, black 20 %) and empties the tank', () => {
    const bay = new Bay('t', inkRunDef, { x: 0, z: 0, rotationY: 0 });
    const res = bay.loadSample(true);
    expect(res.ok, res.errors.map((e) => e.message).join('\n')).toBe(true);
    const m = bay.machine as InkRunMachine;
    const c = bay.controller;
    ticks(bay, 1);
    expect(c.readBool('Step_Idle')).toBe(true);
    for (let p = 0; p < 9; p++) expect(bay.io.getOutput(p)).toBe(false);

    m.setControl('start', 1);
    ticks(bay, 0.2);
    m.setControl('start', 0);

    let maxLevel = 0;
    let pumpsUsed = 0;
    let blendSeconds = 0;
    ticks(bay, 60, () => {
      maxLevel = Math.max(maxLevel, m.state.levelM);
      for (let p = 0; p < 7; p++) if (bay.io.getOutput(p)) pumpsUsed |= 1 << p;
      if (bay.io.getOutput(INK_OUT.BLENDER)) blendSeconds += 0.005;
    });

    expect(c.mode).toBe('RUN');
    expect(c.majorFault).toBeFalsy();
    expect(pumpsUsed).toBe(0b1101); // PMP_1, PMP_3, PMP_4 only
    expect(blendSeconds).toBeGreaterThan(9.9);
    expect(blendSeconds).toBeLessThan(10.2);
    expect(maxLevel).toBeGreaterThan(1.0);
    expect(maxLevel).toBeLessThan(1.06);

    const b = m.state.lastBatch!;
    expect(b).toBeTruthy();
    expect(m.stats.batches).toBe(1);
    expect(c.readNumber('Batch_Count.ACC')).toBe(1);
    expect(b.uniformity).toBeGreaterThan(0.99);
    const expected = [0.4, 0, 0.4, 0.2, 0, 0, 0];
    b.fractions.forEach((f, i) => expect(Math.abs(f - expected[i]), `pigment ${i + 1}: ${f}`).toBeLessThan(0.02));
    expect(colorDistance(b.color, inkColor(expected))).toBeLessThan(0.03);
    // the ink is a dark green
    expect(b.color[1]).toBeGreaterThan(b.color[0]);
    expect(b.color[1]).toBeGreaterThan(b.color[2]);

    expect(m.state.levelM).toBe(0);
    expect(c.readBool('Step_Idle')).toBe(true);
    for (let p = 0; p < 9; p++) expect(bay.io.getOutput(p), `output ${p}`).toBe(false);
    expect(m.alarms).toEqual([]);
  });

  it('STOP aborts the run and Program mode stops every pump', () => {
    const bay = new Bay('t', inkRunDef, { x: 0, z: 0, rotationY: 0 });
    bay.loadSample(true);
    const m = bay.machine as InkRunMachine;
    m.setControl('start', 1);
    ticks(bay, 0.1);
    m.setControl('start', 0);
    ticks(bay, 2);
    expect(bay.io.getOutput(0)).toBe(true);
    bay.controller.setMode('PROGRAM');
    ticks(bay, 0.5);
    for (let p = 0; p < 9; p++) expect(bay.io.getOutput(p)).toBe(false);
    expect(m.state.pumpSpeed[0]).toBe(0);
    const h = m.state.levelM;
    ticks(bay, 2);
    expect(m.state.levelM).toBe(h);

    bay.controller.setMode('RUN');
    ticks(bay, 0.5);
    expect(bay.io.getOutput(0)).toBe(false); // first scan resets the sequence to Idle
    m.setControl('start', 1);
    ticks(bay, 0.1);
    m.setControl('start', 0);
    ticks(bay, 0.5);
    expect(bay.io.getOutput(0)).toBe(true);
    m.setControl('stop', 1);
    ticks(bay, 0.1);
    m.setControl('stop', 0);
    ticks(bay, 0.5);
    for (let p = 0; p < 9; p++) expect(bay.io.getOutput(p)).toBe(false);
    expect(bay.controller.readBool('Step_Idle')).toBe(true);
  });

  it('runs in the six-bay world without faulting', () => {
    const w = new World();
    const bay = w.bays.find((b) => b.def.kind === 'inkRun')!;
    bay.machine.setControl('start', 1);
    w.runFor(0.2);
    bay.machine.setControl('start', 0);
    w.runFor(8);
    expect(bay.controller.mode).toBe('RUN');
    expect((bay.machine as InkRunMachine).state.levelM).toBeGreaterThan(0.4);
  });
});
