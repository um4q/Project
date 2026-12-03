import { describe, it, expect } from 'vitest';
import { Bay } from '../bay';
import { World } from '../world';
import { BATCH_TANK, BT_IN, BT_OUT, BatchTankMachine, batchTankDef, BATCH_FEED_RGB } from '../machines/batchTank';
import { mixColor, colorDistance, LayeredLiquid } from '../machines/process/liquid';
import type { FieldIO } from '../types';

/** A fake field I/O rack for driving the machine without a controller. */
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
function run(m: BatchTankMachine, io: FakeIO, seconds: number) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) m.step(DT, io);
}

function newBay(): Bay {
  const bay = new Bay('t', batchTankDef, { x: 0, z: 0, rotationY: 0 });
  const res = bay.loadSample(true);
  expect(res.ok, res.errors.map((e) => e.message).join('\n')).toBe(true);
  return bay;
}

function ticks(bay: Bay, seconds: number, each?: () => void) {
  const n = Math.round(seconds / 0.005);
  for (let i = 0; i < n; i++) {
    bay.tick();
    each?.();
  }
}

describe('batch tank physics', () => {
  it('starts empty and cold, with the empty switch made', () => {
    const m = new BatchTankMachine(1);
    const io = new FakeIO();
    run(m, io, 0.1);
    expect(m.state.volumeL).toBe(0);
    expect(io.getInput(BT_IN.EMPTY)).toBe(true);
    expect(io.getInput(BT_IN.FULL)).toBe(false);
    expect(io.getInput(BT_IN.TEMP_OK)).toBe(false);
    // N/O start released = off, N/C stop released = on
    expect(io.getInput(BT_IN.START)).toBe(false);
    expect(io.getInput(BT_IN.STOP)).toBe(true);
    m.setControl('start', 1);
    m.setControl('stop', 1);
    run(m, io, 0.01);
    expect(io.getInput(BT_IN.START)).toBe(true);
    expect(io.getInput(BT_IN.STOP)).toBe(false);
  });

  it('valves stroke in about 0.25 s and only pass liquid while their output is on', () => {
    const m = new BatchTankMachine(1);
    const io = new FakeIO();
    run(m, io, 1);
    expect(m.state.volumeL).toBe(0);
    io.set(BT_OUT.FILL1, true);
    run(m, io, 0.1);
    expect(m.state.valves[0]).toBeGreaterThan(0.3);
    expect(m.state.valves[0]).toBeLessThan(0.5);
    run(m, io, 0.2);
    expect(m.state.valves[0]).toBe(1);
    run(m, io, 3.7); // 4 s total -> about 25 L/s * (4 - 0.125) s
    expect(m.state.volumeL).toBeGreaterThan(90);
    expect(m.state.volumeL).toBeLessThan(100);
    io.set(BT_OUT.FILL1, false);
    run(m, io, 0.5);
    const v = m.state.volumeL;
    run(m, io, 2);
    expect(m.state.volumeL).toBe(v);
    expect(m.state.valves[0]).toBe(0);
    expect(io.getInput(BT_IN.EMPTY)).toBe(false);
  });

  it('the full switch makes at 95 % and overfilling spills and raises an alarm', () => {
    const m = new BatchTankMachine(1);
    const io = new FakeIO();
    io.set(BT_OUT.FILL1, true);
    io.set(BT_OUT.FILL2, true);
    let fullAt = -1;
    for (let t = 0; t < 30 && fullAt < 0; t += DT) {
      m.step(DT, io);
      if (io.getInput(BT_IN.FULL)) fullAt = m.state.level;
    }
    expect(fullAt).toBeGreaterThan(0.94);
    expect(fullAt).toBeLessThan(0.96);
    expect(m.alarms).toEqual([]);
    run(m, io, 3);
    expect(m.state.volumeL).toBeCloseTo(BATCH_TANK.capacityL, 6);
    expect(m.state.overflowing).toBe(true);
    expect(m.stats.spilled_L).toBeGreaterThan(0);
    expect(m.alarms.some((a) => /overflow/i.test(a))).toBe(true);
    io.set(BT_OUT.FILL1, false);
    io.set(BT_OUT.FILL2, false);
    run(m, io, 1);
    expect(m.alarms.some((a) => /overflow/i.test(a))).toBe(false);
  });

  it('the heater raises the temperature only when the element is covered; Temp_OK at 60 °C', () => {
    const m = new BatchTankMachine(1);
    const io = new FakeIO();
    io.set(BT_OUT.HEATER, true);
    run(m, io, 5);
    expect(m.state.tempC).toBeCloseTo(20, 0);
    expect(m.alarms.some((a) => /dry/i.test(a))).toBe(true);
    io.set(BT_OUT.HEATER, false);
    io.set(BT_OUT.FILL1, true);
    run(m, io, 16); // ~400 L
    io.set(BT_OUT.FILL1, false);
    run(m, io, 1);
    expect(m.alarms).toEqual([]);
    io.set(BT_OUT.HEATER, true);
    let okAt = -1;
    for (let t = 0; t < 60 && okAt < 0; t += DT) {
      m.step(DT, io);
      if (io.getInput(BT_IN.TEMP_OK)) okAt = t;
    }
    expect(okAt).toBeGreaterThan(5);
    expect(okAt).toBeLessThan(30);
    expect(m.state.measuredC).toBeGreaterThanOrEqual(60);
    expect(io.analog.get(0)).toBeGreaterThan(59);
    // switching the heater off: the batch cools slowly and Temp_OK drops below 58.5 °C
    io.set(BT_OUT.HEATER, false);
    run(m, io, 5);
    const t5 = m.state.tempC;
    expect(t5).toBeGreaterThan(58);
    run(m, io, 120);
    expect(m.state.tempC).toBeLessThan(t5 - 5);
    expect(io.getInput(BT_IN.TEMP_OK)).toBe(false);
  });

  it('the two feeds sit in layers until the blender mixes them into one colour', () => {
    const m = new BatchTankMachine(1);
    const io = new FakeIO();
    io.set(BT_OUT.FILL1, true);
    run(m, io, 6);
    io.set(BT_OUT.FILL1, false);
    io.set(BT_OUT.FILL2, true);
    run(m, io, 6);
    io.set(BT_OUT.FILL2, false);
    run(m, io, 1);
    // Feed A below, a thin A+B layer from the valve changeover, Feed B on top
    expect(m.state.liquid.layers.length).toBe(3);
    expect(m.state.liquid.layers[0].c[0]).toBeGreaterThan(0.95);
    expect(m.state.liquid.layers[2].c[1]).toBeGreaterThan(0.95);
    expect(m.state.uniformity).toBeLessThan(0.6);
    // blender only turns while powered
    expect(m.state.blenderSpeed).toBe(0);
    io.set(BT_OUT.BLEND, true);
    run(m, io, 6);
    expect(m.state.blenderSpeed).toBe(1);
    expect(m.state.liquid.layers.length).toBe(1);
    expect(m.state.uniformity).toBe(1);
    const comp = m.state.liquid.composition();
    expect(comp[0]).toBeCloseTo(0.5, 1);
    io.set(BT_OUT.BLEND, false);
    run(m, io, 3);
    expect(m.state.blenderSpeed).toBe(0);
  });

  it('drains from the bottom by gravity and the empty switch makes at 2 %', () => {
    const m = new BatchTankMachine(1);
    const io = new FakeIO();
    io.set(BT_OUT.FILL1, true);
    run(m, io, 10);
    io.set(BT_OUT.FILL1, false);
    io.set(BT_OUT.DRAIN, true);
    let emptyAt = -1;
    for (let t = 0; t < 30 && emptyAt < 0; t += DT) {
      m.step(DT, io);
      if (io.getInput(BT_IN.EMPTY)) emptyAt = m.state.level;
    }
    expect(emptyAt).toBeGreaterThan(0.015);
    expect(emptyAt).toBeLessThanOrEqual(0.02);
    run(m, io, 5);
    expect(m.state.volumeL).toBe(0);
  });

  it('reset empties the tank and clears alarms and counters', () => {
    const m = new BatchTankMachine(1);
    const io = new FakeIO();
    io.set(BT_OUT.FILL1, true);
    io.set(BT_OUT.HEATER, true);
    run(m, io, 1);
    m.reset();
    expect(m.state.volumeL).toBe(0);
    expect(m.alarms).toEqual([]);
    expect(m.stats.batches).toBe(0);
  });

  it('keeps the spilled volume in the state for the puddle on the skid until reset', () => {
    const m = new BatchTankMachine(1);
    const io = new FakeIO();
    io.set(BT_OUT.FILL1, true);
    io.set(BT_OUT.FILL2, true);
    run(m, io, 12); // 50 L/s into a 500 L tank: about 90 L over the brim
    expect(m.state.overflowing).toBe(true);
    expect(m.state.spilledL).toBeGreaterThan(50);
    expect(m.stats.spilled_L).toBe(Math.round(m.state.spilledL));
    io.set(BT_OUT.FILL1, false);
    io.set(BT_OUT.FILL2, false);
    run(m, io, 2);
    const spilled = m.state.spilledL;
    expect(m.state.overflowing).toBe(false);
    expect(spilled).toBeGreaterThan(50); // the puddle stays after the spill stops
    run(m, io, 2);
    expect(m.state.spilledL).toBe(spilled);
    m.reset();
    expect(m.state.spilledL).toBe(0);
    expect(m.stats.spilled_L).toBe(0);
  });

  it('the feed booster pumps turn with sim time only while their fill valve passes liquid', () => {
    const m = new BatchTankMachine(1);
    const io = new FakeIO();
    run(m, io, 1);
    expect(Array.from(m.state.boosterAngle)).toEqual([0, 0]);
    io.set(BT_OUT.FILL2, true);
    run(m, io, 0.1);
    const a = m.state.boosterAngle[1];
    expect(a).toBeGreaterThan(0);
    expect(m.state.boosterAngle[0]).toBe(0);
    io.set(BT_OUT.FILL2, false);
    run(m, io, 1); // valve closed: the pump stops
    const b = m.state.boosterAngle[1];
    run(m, io, 1);
    expect(m.state.boosterAngle[1]).toBe(b);
  });

  it('lists level, temperature, batches and spills first (the HUD shows four stats)', () => {
    expect(Object.keys(new BatchTankMachine(1).stats).slice(0, 4)).toEqual(['level_pct', 'temp_C', 'batches', 'spilled_L']);
  });
});

describe('layered liquid helper', () => {
  it('keeps exact volume-weighted composition through layering, blending and draining', () => {
    const l = new LayeredLiquid(3, 4);
    l.add(0, 2);
    l.add(1, 1);
    l.add(2, 1);
    l.add(0, 1);
    l.add(1, 1); // fifth layer merges the bottom two
    expect(l.layers.length).toBe(4);
    expect(l.total).toBeCloseTo(6, 9);
    const c = l.composition();
    expect(Array.from(c).map((x) => +x.toFixed(6))).toEqual([0.5, 0.333333, 0.166667]);
    for (let i = 0; i < 2000; i++) l.blend(1, 0.005);
    expect(l.layers.length).toBe(1);
    l.removeBottom(3);
    expect(l.total).toBeCloseTo(3, 9);
    expect(l.composition()[0]).toBeCloseTo(0.5, 3);
  });

  it('mixes colours subtractively (blue + yellow = green)', () => {
    const g = mixColor([0.5, 0.5], BATCH_FEED_RGB);
    expect(g[1]).toBeGreaterThan(g[0]);
    expect(g[1]).toBeGreaterThan(g[2]);
    expect(colorDistance(mixColor([1, 0], BATCH_FEED_RGB), BATCH_FEED_RGB[0])).toBeLessThan(1e-9);
  });
});

describe('batch tank with the sample program (Lab 17)', () => {
  it('one Start completes one full cycle: fill A, fill B to full, heat to 60 °C, blend, drain to empty', () => {
    const bay = newBay();
    const m = bay.machine as BatchTankMachine;
    const c = bay.controller;
    ticks(bay, 1);
    expect(c.mode).toBe('RUN');
    expect(c.readBool('Step_Idle')).toBe(true);
    for (let p = 0; p < 5; p++) expect(bay.io.getOutput(p)).toBe(false);

    m.setControl('start', 1);
    ticks(bay, 0.2);
    m.setControl('start', 0);

    let maxLevel = 0;
    let maxTemp = 0;
    let sawFill1Only = false;
    let sawFill2Only = false;
    let heatedWhileFull = false;
    let uniformAtDrain = -1;
    let compAtDrain = 0;
    const order: string[] = [];
    const steps = ['Step_Idle', 'Step_Fill1', 'Step_Fill2', 'Step_Heat', 'Step_Blend', 'Step_Drain'];
    let n = 0;
    ticks(bay, 90, () => {
      const s = m.state;
      maxLevel = Math.max(maxLevel, s.level);
      maxTemp = Math.max(maxTemp, s.tempC);
      const o = (p: number) => bay.io.getOutput(p);
      if (o(BT_OUT.FILL1) && !o(BT_OUT.FILL2)) sawFill1Only = true;
      if (o(BT_OUT.FILL2) && !o(BT_OUT.FILL1)) sawFill2Only = true;
      if (o(BT_OUT.HEATER) && s.level > 0.9) heatedWhileFull = true;
      if (o(BT_OUT.DRAIN) && uniformAtDrain < 0) {
        uniformAtDrain = s.uniformity;
        compAtDrain = s.liquid.composition()[0];
      }
      if (++n % 20 === 0) {
        const active = steps.filter((st) => c.readBool(st));
        expect(active.length, `one active step at t=${n * 0.005}`).toBe(1);
        if (order[order.length - 1] !== active[0]) order.push(active[0]);
      }
    });

    expect(c.mode, c.majorFault?.message).toBe('RUN');
    expect(c.majorFault).toBeFalsy();
    expect(order).toEqual(['Step_Fill1', 'Step_Fill2', 'Step_Heat', 'Step_Blend', 'Step_Drain', 'Step_Idle']);
    expect(sawFill1Only && sawFill2Only).toBe(true);
    expect(heatedWhileFull).toBe(true);
    expect(maxLevel).toBeGreaterThanOrEqual(0.95);
    expect(maxLevel).toBeLessThan(0.99);
    expect(maxTemp).toBeGreaterThanOrEqual(60);
    expect(uniformAtDrain).toBeGreaterThan(0.99); // fully blended before draining
    expect(compAtDrain).toBeGreaterThan(0.35); // Feed A about 40 %
    expect(compAtDrain).toBeLessThan(0.5);
    expect(m.state.volumeL).toBe(0);
    expect(m.stats.batches).toBe(1);
    expect(m.stats.spilled_L).toBe(0);
    expect(c.readNumber('Batch_Count.ACC')).toBe(1);
    for (let p = 0; p < 5; p++) expect(bay.io.getOutput(p), `output ${p}`).toBe(false);
    expect(m.alarms).toEqual([]);
  });

  it('Stop aborts the sequence and Program mode closes every valve', () => {
    const bay = newBay();
    const m = bay.machine as BatchTankMachine;
    m.setControl('start', 1);
    ticks(bay, 0.1);
    m.setControl('start', 0);
    ticks(bay, 3);
    expect(bay.io.getOutput(BT_OUT.FILL1)).toBe(true);
    m.setControl('stop', 1);
    ticks(bay, 0.1);
    m.setControl('stop', 0);
    ticks(bay, 1);
    expect(bay.controller.readBool('Step_Idle')).toBe(true);
    const v = m.state.volumeL;
    expect(v).toBeGreaterThan(50);
    ticks(bay, 2);
    expect(m.state.volumeL).toBe(v);

    // restart, then go to Program mode mid-fill: valves close, level holds
    m.setControl('start', 1);
    ticks(bay, 0.1);
    m.setControl('start', 0);
    ticks(bay, 1);
    expect(m.state.valves[0]).toBe(1);
    bay.controller.setMode('PROGRAM');
    ticks(bay, 0.5);
    for (let p = 0; p < 5; p++) expect(bay.io.getOutput(p)).toBe(false);
    expect(m.state.valves[0]).toBe(0);
    const held = m.state.volumeL;
    ticks(bay, 2);
    expect(m.state.volumeL).toBe(held);
  });

  it('runs in the six-bay world without faulting', () => {
    const w = new World();
    const bay = w.bays.find((b) => b.def.kind === 'batchTank')!;
    bay.machine.setControl('start', 1);
    w.runFor(0.2);
    bay.machine.setControl('start', 0);
    w.runFor(10);
    expect(bay.controller.mode).toBe('RUN');
    expect((bay.machine as BatchTankMachine).state.volumeL).toBeGreaterThan(100);
  });
});
