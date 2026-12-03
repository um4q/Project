import { describe, it, expect } from 'vitest';
import { Bay, PHYSICS_STEP_MS } from '../bay';
import { World } from '../world';
import { starterProject } from '../rack';
import { bytronicDef, BytronicMachine, BYT, BYT_IN, BYT_OUT, STROKE_S } from '../machines/bytronic';
import type { FieldIO } from '../types';

const DT = PHYSICS_STEP_MS / 1000;

/** Field-side I/O stub: the test plays the PLC by setting outputs directly. */
class FakeIO implements FieldIO {
  out: boolean[] = new Array(16).fill(false);
  inp: boolean[] = new Array(16).fill(false);
  analog: number[] = [0, 0, 0, 0];
  getOutput(p: number): boolean {
    return this.out[p];
  }
  setInput(p: number, on: boolean): void {
    this.inp[p] = on;
  }
  getInput(p: number): boolean {
    return this.inp[p];
  }
  setAnalogIn(ch: number, eng: number): void {
    this.analog[ch] = eng;
  }
  getAnalogOut(): number {
    return 0;
  }
}

function rig(seed = 1): { m: BytronicMachine; io: FakeIO } {
  return { m: new BytronicMachine(seed), io: new FakeIO() };
}

/** Step the machine `seconds`, calling `each` before every step. */
function run(m: BytronicMachine, io: FieldIO, seconds: number, each?: () => void): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    each?.();
    m.step(DT, io);
  }
}

/** Run until `cond` is true (or fail after `max` seconds). Returns the elapsed seconds. */
function runUntil(m: BytronicMachine, io: FieldIO, cond: () => boolean, max: number, each?: () => void): number {
  const n = Math.round(max / DT);
  for (let i = 0; i < n; i++) {
    if (cond()) return i * DT;
    each?.();
    m.step(DT, io);
  }
  throw new Error(`condition not met within ${max} s`);
}

function newBay(seed = 2): Bay {
  return new Bay('test', bytronicDef, { x: 0, z: 0, rotationY: 0 }, seed);
}

function ticks(bay: Bay, seconds: number, each?: () => void): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    each?.();
    bay.tick();
  }
}

function pressStart(bay: Bay): void {
  bay.machine.setControl('start', 1);
  ticks(bay, 0.1);
  bay.machine.setControl('start', 0);
}

describe('Bytronic machine: definition', () => {
  it('keeps the trainer I/O map exactly', () => {
    const ins = Object.fromEntries(bytronicDef.io.inputs.map((p) => [p.point, p.tag]));
    expect(ins).toMatchObject({
      0: 'Chain_Peg_Detect',
      1: 'Sort_Area_Detect',
      2: 'Hopper_Full',
      3: 'Ring_Assembled',
      4: 'Assembly_Detect',
      5: 'Reject_Area_Detect',
      6: 'Start_PB',
      7: 'Stop_PB',
      8: 'Belt_Peg_Detect',
      9: 'Sort_Sol_Return',
      10: 'Reject_Sol_Return',
      11: 'Gauge_Area_Detect',
    });
    const outs = Object.fromEntries(bytronicDef.io.outputs.map((p) => [p.point, p.tag]));
    expect(outs).toMatchObject({ 0: 'Chain_Conveyor', 1: 'Sort_Solenoid', 2: 'Ring_Dispense_Sol', 3: 'Reject_Solenoid', 4: 'Belt_Conveyor', 5: 'Gauge_Head_Sol' });
    expect(bytronicDef.io.analogIn).toEqual([expect.objectContaining({ channel: 0, tag: 'Gauge_Head', range: '0-5V', lowEng: 30, highEng: 35 })]);
  });

  it('panel: Start is N/O on input 6, Stop is N/C on input 7, E-stop N/C on input 12', () => {
    const { m, io } = rig();
    m.step(DT, io);
    expect(io.inp[BYT_IN.start]).toBe(false);
    expect(io.inp[BYT_IN.stop]).toBe(true);
    expect(io.inp[BYT_IN.estop]).toBe(true);
    m.setControl('start', 1);
    m.setControl('stop', 1);
    m.step(DT, io);
    expect(io.inp[BYT_IN.start]).toBe(true);
    expect(io.inp[BYT_IN.stop]).toBe(false);
    m.setControl('estop', 1);
    m.step(DT, io);
    expect(io.inp[BYT_IN.estop]).toBe(false);
    expect(m.alarms.join()).toMatch(/Emergency stop/);
  });
});

describe('Bytronic machine: physics', () => {
  it('conveyors only move while their outputs are on; the magazine only feeds a moving chain', () => {
    const { m, io } = rig();
    run(m, io, 2);
    expect(m.state.chainTravel).toBe(0);
    expect(m.stats.pegsEmitted + m.stats.ringsEmitted).toBe(0);
    io.out[BYT_OUT.chain] = true;
    run(m, io, 2);
    expect(m.state.chainTravel).toBeGreaterThan(0.35);
    expect(m.state.chainTravel).toBeLessThanOrEqual(2 * BYT.chain.speed + 1e-9);
    expect(m.state.beltTravel).toBe(0);
    expect(m.state.chain.length).toBeGreaterThan(0);
    io.out[BYT_OUT.chain] = false;
    run(m, io, 0.5);
    const at = m.state.chainTravel;
    const positions = m.state.chain.map((p) => p.s);
    run(m, io, 2);
    expect(m.state.chainTravel).toBe(at);
    expect(m.state.chain.map((p) => p.s)).toEqual(positions);
  });

  it('pneumatic pushers take about 150 ms, only extend while powered, and report home', () => {
    const { m, io } = rig();
    m.step(DT, io);
    expect(io.inp[BYT_IN.sortReturn]).toBe(true);
    expect(io.inp[BYT_IN.rejectReturn]).toBe(true);
    io.out[BYT_OUT.sort] = true;
    io.out[BYT_OUT.reject] = true;
    run(m, io, STROKE_S / 2);
    expect(m.state.sortExt).toBeCloseTo(0.5, 1);
    expect(io.inp[BYT_IN.sortReturn]).toBe(false);
    run(m, io, STROKE_S / 2 + 0.01);
    expect(m.state.sortExt).toBe(1);
    expect(m.state.rejectExt).toBe(1);
    io.out[BYT_OUT.sort] = false;
    io.out[BYT_OUT.reject] = false;
    run(m, io, STROKE_S + 0.01);
    expect(m.state.sortExt).toBe(0);
    expect(io.inp[BYT_IN.sortReturn]).toBe(true);
    expect(io.inp[BYT_IN.rejectReturn]).toBe(true);
    // the E-stop removes actuator power whatever the outputs say
    m.setControl('estop', 1);
    io.out[BYT_OUT.sort] = true;
    io.out[BYT_OUT.chain] = true;
    run(m, io, 0.5);
    expect(m.state.sortExt).toBe(0);
    expect(m.state.chainTravel).toBe(0);
  });

  it('the inductive sensor sees metal pegs only, the sort area IR sees any part', () => {
    const { m, io } = rig();
    m.emptyMagazine();
    m.loadMagazine(['ring', 'peg']);
    io.out[BYT_OUT.chain] = true;
    let ringAtSort = false;
    let indDuringRing = false;
    let indSawPeg = false;
    let sortEdges = 0;
    let last = false;
    run(m, io, 25, () => {
      const ring = m.state.chain.find((p) => p.kind === 'ring');
      const peg = m.state.chain.find((p) => p.kind === 'peg');
      if (ring && Math.abs(ring.x - BYT.indX) < 0.01 && io.inp[BYT_IN.chainPeg]) indDuringRing = true;
      if (peg && Math.abs(peg.x - BYT.indX) < 0.01 && io.inp[BYT_IN.chainPeg]) indSawPeg = true;
      if (ring && Math.abs(ring.x - BYT.sortSensorX) < 0.01 && io.inp[BYT_IN.sortArea]) ringAtSort = true;
      if (io.inp[BYT_IN.sortArea] && !last) sortEdges++;
      last = io.inp[BYT_IN.sortArea];
    });
    expect(indDuringRing).toBe(false);
    expect(indSawPeg).toBe(true);
    expect(ringAtSort).toBe(true);
    expect(sortEdges).toBe(2);
    // unsorted: the ring fell into the recirculation tray, the peg went down the slide to the belt
    expect(m.stats.ringsMissed).toBe(1);
    expect(m.stats.pegsToBelt).toBe(1);
  });

  it('sorts a ring into the chute, dispenses it with the cam, and a peg picks it up under the hopper', () => {
    const { m, io } = rig();
    m.emptyMagazine();
    m.loadMagazine(['ring', 'peg']);
    io.out[BYT_OUT.chain] = true;
    // fire the sort pusher when the ring arrives (the test plays the PLC)
    runUntil(m, io, () => io.inp[BYT_IN.sortArea], 20);
    io.out[BYT_OUT.sort] = true;
    run(m, io, 0.3);
    io.out[BYT_OUT.sort] = false;
    expect(m.state.chute.length).toBe(1);
    expect(m.stats.ringsSorted).toBe(1);
    run(m, io, 1);
    expect(m.state.chute[0].s).toBe(0); // slid down to the gate
    // the cam releases exactly one ring per cycle into the hopper
    expect(io.inp[BYT_IN.hopperFull]).toBe(false);
    io.out[BYT_OUT.dispense] = true;
    run(m, io, 0.4);
    io.out[BYT_OUT.dispense] = false;
    run(m, io, 0.3);
    expect(io.inp[BYT_IN.hopperFull]).toBe(true);
    expect(m.stats.ringsDispensed).toBe(1);
    // the peg drops onto the belt and picks up the ring
    io.out[BYT_OUT.belt] = true;
    runUntil(m, io, () => m.stats.assembled === 1, 20);
    expect(io.inp[BYT_IN.hopperFull]).toBe(false);
    // Ring Assembled (capacitive, normally ON) goes OFF in front of the assembled part
    expect(io.inp[BYT_IN.ringAssembled]).toBe(true);
    runUntil(m, io, () => io.inp[BYT_IN.assemblyDetect], 20);
    expect(io.inp[BYT_IN.ringAssembled]).toBe(false);
    runUntil(m, io, () => m.stats.assembledBin === 1, 30);
    expect(m.stats.badInAssembledBin).toBe(0);
    expect(m.state.bins.assembled[0].rings).toBe(1);
  });

  it('the gauging head measures 30 mm for a bare peg and 31 mm with a ring, and holds the part', () => {
    for (const withRing of [false, true]) {
      const { m, io } = rig();
      m.emptyMagazine();
      m.loadMagazine(withRing ? ['ring', 'peg'] : ['peg']);
      io.out[BYT_OUT.chain] = true;
      io.out[BYT_OUT.belt] = true;
      if (withRing) {
        runUntil(m, io, () => io.inp[BYT_IN.sortArea], 20);
        io.out[BYT_OUT.sort] = true;
        run(m, io, 0.3);
        io.out[BYT_OUT.sort] = false;
        run(m, io, 1);
        io.out[BYT_OUT.dispense] = true;
        run(m, io, 0.4);
        io.out[BYT_OUT.dispense] = false;
      }
      runUntil(m, io, () => io.inp[BYT_IN.gaugeArea], 40);
      expect(io.analog[0]).toBe(35); // head up
      io.out[BYT_OUT.gauge] = true;
      run(m, io, 0.4);
      const part = m.state.belt[0];
      expect(io.analog[0]).toBeCloseTo(withRing ? 31 : 30, 1);
      const held = part.s;
      run(m, io, 0.3);
      expect(part.s).toBe(held); // clamped under the head while the belt runs
      io.out[BYT_OUT.gauge] = false;
      run(m, io, 0.5);
      expect(part.s).toBeGreaterThan(held);
      expect(io.analog[0]).toBe(35);
    }
  });

  it('the reject pusher pushes the part in front of it into the reject bin', () => {
    const { m, io } = rig();
    m.emptyMagazine();
    m.loadMagazine(['peg']);
    io.out[BYT_OUT.chain] = true;
    io.out[BYT_OUT.belt] = true;
    runUntil(m, io, () => io.inp[BYT_IN.rejectArea], 40);
    io.out[BYT_OUT.reject] = true;
    run(m, io, 0.3);
    io.out[BYT_OUT.reject] = false;
    run(m, io, 0.5);
    expect(m.stats.rejectBin).toBe(1);
    expect(m.stats.assembledBin).toBe(0);
    expect(m.state.belt).toHaveLength(0);
  });

  it('a peg pushed into the ring chute jams the sort pusher until the machine is reset', () => {
    const { m, io } = rig();
    m.emptyMagazine();
    m.loadMagazine(['peg']);
    io.out[BYT_OUT.chain] = true;
    runUntil(m, io, () => io.inp[BYT_IN.sortArea], 20);
    io.out[BYT_OUT.sort] = true;
    run(m, io, 0.3);
    expect(m.state.jammed).toBe(true);
    expect(m.alarms.join()).toMatch(/Peg pushed into the ring chute/);
    io.out[BYT_OUT.sort] = false;
    run(m, io, 0.5);
    expect(io.inp[BYT_IN.sortReturn]).toBe(false); // stuck out
    m.reset();
    m.step(DT, io);
    expect(m.state.jammed).toBe(false);
    expect(m.alarms).toEqual([]);
    expect(io.inp[BYT_IN.sortReturn]).toBe(true);
  });

  it('is deterministic for a given seed', () => {
    const a = rig(7);
    const b = rig(7);
    for (const r of [a, b]) {
      r.io.out[BYT_OUT.chain] = true;
      r.io.out[BYT_OUT.belt] = true;
      run(r.m, r.io, 30);
    }
    expect(a.m.stats).toEqual(b.m.stats);
    expect(a.m.state.chain.map((p) => p.kind)).toEqual(b.m.state.chain.map((p) => p.kind));
  });
});

describe('Bytronic machine: with the PLC (end to end)', () => {
  it('the sample program (Lab 10) sorts, assembles, gauges and rejects correctly for 180 s', () => {
    for (const seed of [2, 5, 11]) {
      const bay = newBay(seed);
      const res = bay.loadSample(true);
      expect(res.ok, JSON.stringify(res.errors)).toBe(true);
      const m = bay.machine as BytronicMachine;
      pressStart(bay);
      let ringOnBelt = false;
      let maxChute = 0;
      const gauged = new Set<number>();
      ticks(bay, 180, () => {
        if (m.state.belt.some((p) => p.kind === 'ring')) ringOnBelt = true;
        maxChute = Math.max(maxChute, m.state.chute.length);
        if (bay.io.getOutput(BYT_OUT.gauge)) gauged.add(Math.round(bay.controller.readNumber('Gauge_Rings')));
      });
      const st = m.stats;
      const c = bay.controller;
      const ctx = `seed ${seed} ${JSON.stringify(st)} ${c.majorFault?.message ?? ''}`;
      expect(c.mode, ctx).toBe('RUN');
      expect(c.majorFault, ctx).toBeFalsy();
      // every ring that reached the sort area went into the chute; none reached the belt
      expect(st.ringsAtSort, ctx).toBeGreaterThan(25);
      expect(st.ringsSorted, ctx).toBe(st.ringsAtSort);
      expect(st.ringsMissed, ctx).toBe(0);
      expect(ringOnBelt, ctx).toBe(false);
      // the chute never overfills: no jam
      expect(st.jams, ctx).toBe(0);
      expect(maxChute, ctx).toBeLessThanOrEqual(BYT.chuteCapacity);
      expect(m.alarms, ctx).toEqual([]);
      // every peg reaches the belt (a few are still between the sort area and the belt)
      expect(st.pegsAtSort - st.pegsToBelt, ctx).toBeGreaterThanOrEqual(0);
      expect(st.pegsAtSort - st.pegsToBelt, ctx).toBeLessThanOrEqual(3);
      // assembled parts go to the assembled bin, pegs without a ring to the reject bin
      expect(st.assembledBin, ctx).toBeGreaterThan(20);
      expect(st.rejectBin, ctx).toBeGreaterThan(3);
      expect(st.badInAssembledBin, ctx).toBe(0);
      expect(st.goodInRejectBin, ctx).toBe(0);
      expect(m.state.bins.assembled.every((p) => p.rings >= 1), ctx).toBe(true);
      expect(m.state.bins.reject.every((p) => p.rings === 0), ctx).toBe(true);
      // the PLC's own counters agree with the plant
      const good = c.readNumber('Good_Parts');
      const bad = c.readNumber('Bad_Parts');
      expect(good, ctx).toBeGreaterThanOrEqual(st.assembledBin);
      expect(good - st.assembledBin, ctx).toBeLessThanOrEqual(7);
      expect(bad - st.rejectBin, ctx).toBeGreaterThanOrEqual(0);
      expect(bad - st.rejectBin, ctx).toBeLessThanOrEqual(4);
      // the gauge saw bare pegs (0 rings) and assemblies (1 ring)
      expect([...gauged].sort(), ctx).toEqual([0, 1]);
      // the chute queue count matches the rings physically in the chute (+1 while a dispense cycle runs)
      const count = c.readNumber('Chute_Count.ACC');
      expect(Math.abs(count - m.state.chute.length), ctx).toBeLessThanOrEqual(1);
    }
  });

  it('Stop stops both conveyors; Start resumes', () => {
    const bay = newBay();
    bay.loadSample(true);
    const m = bay.machine as BytronicMachine;
    pressStart(bay);
    ticks(bay, 10);
    expect(m.state.chainSpeed).toBeGreaterThan(0);
    m.setControl('stop', 1);
    ticks(bay, 0.1);
    m.setControl('stop', 0);
    ticks(bay, 0.5);
    const travel = [m.state.chainTravel, m.state.beltTravel];
    ticks(bay, 3);
    expect([m.state.chainTravel, m.state.beltTravel]).toEqual(travel);
    expect(bay.io.getOutput(BYT_OUT.green)).toBe(false);
    expect(bay.io.getOutput(BYT_OUT.amber)).toBe(true);
    pressStart(bay);
    ticks(bay, 1);
    expect(m.state.chainTravel).toBeGreaterThan(travel[0]);
    expect(bay.io.getOutput(BYT_OUT.green)).toBe(true);
  });

  it('Stop and Start at any moment never jam the sort pusher and keep the reject tracking right', () => {
    for (const seed of [1, 4]) {
      const bay = newBay(seed);
      bay.loadSample(true);
      const m = bay.machine as BytronicMachine;
      pressStart(bay);
      for (let k = 0; k < 40; k++) {
        ticks(bay, 3 + ((k * 7919) % 50) / 10);
        m.setControl('stop', 1);
        ticks(bay, 0.1);
        m.setControl('stop', 0);
        ticks(bay, 1);
        pressStart(bay);
      }
      ticks(bay, 30);
      const ctx = `seed ${seed} ${JSON.stringify(m.stats)}`;
      expect(m.stats.jams, ctx).toBe(0);
      expect(bay.controller.readNumber('Sort_Fault'), ctx).toBe(0);
      // a Stop keeps the parts on the belt in order, so the tracking FIFO stays right
      expect(m.stats.goodInRejectBin, ctx).toBe(0);
      expect(m.stats.badInAssembledBin, ctx).toBe(0);
      expect(m.stats.assembledBin, ctx).toBeGreaterThan(40);
    }
  });

  it('a download while running (rings in the chute, a peg on its way to the sort area) does not lead to a jam', () => {
    const bay = newBay(3);
    bay.loadSample(true);
    const m = bay.machine as BytronicMachine;
    const c = bay.controller;
    // four rings in a row fill the chute while the hopper holds the first one
    m.emptyMagazine();
    m.loadMagazine(['ring', 'ring', 'ring', 'ring', 'peg', 'ring', 'ring', 'peg', 'ring', 'peg', 'peg']);
    pressStart(bay);
    let k = 0;
    const until = (cond: () => boolean) => {
      while (!cond()) {
        bay.tick();
        if (++k > 60 / DT) throw new Error('setup not reached');
      }
    };
    // download again (Load Sample) just after the 2nd peg has left the inductive sensor
    until(() => m.state.chute.length >= 2 && m.stats.pegsAtSort === 1 && bay.io.getInput(BYT_IN.chainPeg));
    until(() => !bay.io.getInput(BYT_IN.chainPeg));
    ticks(bay, 0.05);
    expect(m.stats.pegsAtSort).toBe(1); // the peg is between the sensors
    const inChute = m.state.chute.length;
    expect(bay.loadSample(true).ok).toBe(true);
    pressStart(bay);
    let worst = -Infinity;
    ticks(bay, 60, () => {
      worst = Math.max(worst, m.state.chute.length - c.readNumber('Chute_Count.ACC') - (c.readNumber('Disp_Active') ? 1 : 0));
    });
    const ctx = `${inChute} rings in the chute at the download ${JSON.stringify(m.stats)}`;
    expect(worst, ctx).toBeLessThanOrEqual(0);
    expect(m.stats.jams, ctx).toBe(0);
    expect(m.alarms, ctx).toEqual([]);
    // every peg got a ring, and the count is right again for the rings left over
    expect(m.stats.assembled, ctx).toBe(4);
    expect(c.readNumber('Disp_Active'), ctx).toBe(0);
    expect(c.readNumber('Chute_Count.ACC'), ctx).toBe(m.state.chute.length);
  });

  it('E-stop: power off at once, red stack light and E-stop lamp; after the release amber (ready) and Start resumes', () => {
    const bay = newBay();
    bay.loadSample(true);
    const m = bay.machine as BytronicMachine;
    const lamp = (id: string) => m.indicators.find((i) => i.id === id)!.on(bay.io);
    pressStart(bay);
    ticks(bay, 10);
    expect(bay.io.getOutput(BYT_OUT.green)).toBe(true);
    expect(lamp('estop')).toBe(false);
    m.setControl('estop', 1); // latch
    m.setControl('estop', 0);
    ticks(bay, 0.5);
    expect(m.alarms.join()).toMatch(/Emergency stop/);
    expect(lamp('estop')).toBe(true);
    expect(bay.io.getOutput(BYT_OUT.chain) || bay.io.getOutput(BYT_OUT.belt)).toBe(false);
    expect(bay.io.getOutput(BYT_OUT.red)).toBe(true);
    expect(bay.io.getOutput(BYT_OUT.amber) || bay.io.getOutput(BYT_OUT.green)).toBe(false);
    const travel = m.state.chainTravel;
    // Start does nothing while the mushroom is latched
    pressStart(bay);
    ticks(bay, 2);
    expect(m.state.chainTravel).toBe(travel);
    m.setControl('estop', 1); // twist to release
    m.setControl('estop', 0);
    ticks(bay, 0.2);
    expect(m.alarms).toEqual([]);
    expect(lamp('estop')).toBe(false);
    expect(bay.io.getOutput(BYT_OUT.red)).toBe(false);
    expect(bay.io.getOutput(BYT_OUT.amber)).toBe(true);
    expect(bay.io.getOutput(BYT_OUT.chain)).toBe(false); // no restart without a new Start
    pressStart(bay);
    ticks(bay, 1);
    expect(m.state.chainTravel).toBeGreaterThan(travel);
    expect(bay.io.getOutput(BYT_OUT.green)).toBe(true);
  });

  it('with no PLC program (starter project) nothing moves', () => {
    const bay = newBay();
    const res = bay.download(starterProject(bytronicDef), true);
    expect(res.ok).toBe(true);
    expect(bay.controller.mode).toBe('RUN');
    const m = bay.machine as BytronicMachine;
    pressStart(bay);
    ticks(bay, 15);
    expect(m.state.chainTravel).toBe(0);
    expect(m.state.beltTravel).toBe(0);
    expect(m.stats.pegsEmitted + m.stats.ringsEmitted).toBe(0);
    expect(m.state.sortExt + m.state.rejectExt + m.state.gaugeExt + m.state.camAngle).toBe(0);
  });

  it('Program mode de-energizes the outputs: conveyors and actuators stop', () => {
    const bay = newBay();
    bay.loadSample(true);
    const m = bay.machine as BytronicMachine;
    pressStart(bay);
    ticks(bay, 30);
    expect(m.state.beltTravel).toBeGreaterThan(0);
    bay.controller.setMode('PROGRAM');
    ticks(bay, 0.5);
    const travel = [m.state.chainTravel, m.state.beltTravel];
    const parts = m.partsInMachine;
    ticks(bay, 5);
    expect([m.state.chainTravel, m.state.beltTravel]).toEqual(travel);
    expect(m.state.sortExt + m.state.rejectExt + m.state.gaugeExt + m.state.camAngle).toBe(0);
    expect(m.partsInMachine).toBe(parts);
    for (let p = 0; p < 16; p++) expect(bay.io.getOutput(p)).toBe(false);
  });

  it('a 6th ring pushed into a full chute raises the jam alarm (program without queue counting)', () => {
    const bay = newBay();
    // naive sort logic: push every non-peg, never dispense
    const p = starterProject(bytronicDef);
    p.tags = [
      ...(p.tags ?? []),
      ...['Run', 'Peg', 'OS', 'Edge', 'Req'].map((name) => ({ name, dataType: 'BOOL' })),
      { name: 'T', dataType: 'TIMER' },
    ];
    p.programs[0].routines = [
      {
        name: 'MainRoutine',
        type: 'RLL',
        rungs: [
          '[XIC Start_PB ,XIC Run ] XIC Stop_PB OTE Run ;',
          'XIC Run OTE Chain_Conveyor ;',
          'XIC Chain_Peg_Detect OTL Peg ;',
          'XIC Sort_Area_Detect ONS OS OTE Edge ;',
          'XIC Edge XIO Peg OTL Req ;',
          'XIC Edge OTU Peg ;',
          'XIC Req TON T 300 0 ;',
          'XIC Req XIO T.DN OTE Sort_Solenoid ;',
          'XIC T.DN OTU Req ;',
        ].map((text) => ({ text })),
      },
    ];
    expect(bay.download(p, true).ok).toBe(true);
    const m = bay.machine as BytronicMachine;
    m.emptyMagazine();
    m.loadMagazine(['ring', 'ring', 'peg', 'ring', 'ring', 'ring', 'ring', 'ring']);
    pressStart(bay);
    ticks(bay, 40);
    expect(m.stats.ringsSorted).toBe(5);
    expect(m.state.chute).toHaveLength(5);
    expect(m.state.jammed).toBe(true);
    expect(m.stats.jams).toBe(1);
    expect(m.alarms.join()).toMatch(/chute full/i);
    expect(bay.io.getInput(BYT_IN.sortReturn)).toBe(false);
    // the line keeps running, but the stuck pusher cannot sort the 7th ring
    expect(m.stats.ringsMissed).toBe(1);
    expect(m.indicators.find((i) => i.id === 'jam')!.on(bay.io)).toBe(true);
    bay.resetMachine();
    ticks(bay, 0.1);
    expect(m.state.jammed).toBe(false);
    expect(m.alarms).toEqual([]);
  });

  it('the sample queue count never falls behind the chute: 7 rings in a row fill it to 5 and the 7th recirculates (no jam)', () => {
    const bay = newBay(3);
    expect(bay.loadSample(true).ok).toBe(true);
    const m = bay.machine as BytronicMachine;
    const c = bay.controller;
    m.emptyMagazine();
    m.loadMagazine(['ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring']);
    pressStart(bay);
    // a ring is only out of the count while a dispense cycle is moving it from the chute to the hopper
    let worst = -Infinity;
    ticks(bay, 40, () => {
      worst = Math.max(worst, m.state.chute.length - c.readNumber('Chute_Count.ACC') - (c.readNumber('Disp_Active') ? 1 : 0));
    });
    expect(worst).toBeLessThanOrEqual(0);
    // the first ring (sorted into an empty chute) reached the hopper: the cam waited for it
    expect(m.stats.ringsDispensed).toBe(1);
    expect(m.state.hopper).not.toBeNull();
    expect(m.state.chute).toHaveLength(BYT.chuteCapacity);
    expect(c.readNumber('Chute_Count.ACC')).toBe(BYT.chuteCapacity);
    expect(m.stats.jams).toBe(0);
    expect(m.stats.ringsMissed).toBe(1);
    expect(m.alarms).toEqual([]);
    expect(bay.io.getOutput(BYT_OUT.amber)).toBe(true); // chute full
  });

  it('the sample program detects a stuck sort solenoid, stops the line with the red lamp, and Start recovers', () => {
    const bay = newBay();
    bay.loadSample(true);
    const m = bay.machine as BytronicMachine;
    pressStart(bay);
    ticks(bay, 20);
    // troubleshooting scenario: the sort solenoid output is forced on
    expect(bay.controller.io.addForce('Sort_Solenoid', 1)).toBeNull();
    bay.controller.io.forcesEnabled = true;
    ticks(bay, 1.5);
    expect(bay.controller.readNumber('Sort_Fault')).toBe(1);
    expect(bay.io.getOutput(BYT_OUT.red)).toBe(true);
    expect(bay.io.getOutput(BYT_OUT.chain)).toBe(false);
    expect(bay.io.getOutput(BYT_OUT.belt)).toBe(false);
    expect(bay.controller.mode).toBe('RUN');
    // Start does not restart (not even for one scan) while the pusher is still out
    let pulsed = false;
    const watch = () => void (pulsed ||= bay.io.getOutput(BYT_OUT.chain));
    bay.machine.setControl('start', 1);
    ticks(bay, 0.1, watch);
    bay.machine.setControl('start', 0);
    ticks(bay, 0.5, watch);
    expect(pulsed).toBe(false);
    // remove the force: the pusher returns, Start clears the fault and restarts
    bay.controller.io.forcesEnabled = false;
    ticks(bay, 0.5);
    expect(bay.io.getInput(BYT_IN.sortReturn)).toBe(true);
    pressStart(bay);
    ticks(bay, 0.5);
    expect(bay.controller.readNumber('Sort_Fault')).toBe(0);
    expect(bay.io.getOutput(BYT_OUT.chain)).toBe(true);
    expect(bay.io.getOutput(BYT_OUT.red)).toBe(false);
    expect(m.state.jammed).toBe(false);
  });

  it('runs in the plant: bay2 of the world is the trainer running the sample program', () => {
    const w = new World();
    const bay = w.bay('bay2')!;
    expect(bay.def.kind).toBe('bytronic');
    expect(bay.controller.mode).toBe('RUN');
    bay.machine.setControl('start', 1);
    w.runFor(0.1);
    bay.machine.setControl('start', 0);
    w.runFor(45);
    const st = bay.machine.stats;
    expect(bay.controller.mode).toBe('RUN');
    expect(st.ringsSorted).toBeGreaterThan(3);
    expect(st.assembled).toBeGreaterThan(2);
    expect(st.jams).toBe(0);
  });
});
