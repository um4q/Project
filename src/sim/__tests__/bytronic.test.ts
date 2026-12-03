import { describe, it, expect } from 'vitest';
import { Bay, PHYSICS_STEP_MS } from '../bay';
import { World } from '../world';
import { ioTags, starterProject } from '../rack';
import { bytronicDef, BytronicMachine, BYT, BYT_IN, BYT_OUT, flightDogs, flightOffset, REJECT_STROKE_S, STROKE_S } from '../machines/bytronic';
import { BYTRONICS_MC1_IO } from '../projects/bytronicsMc1';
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
  it('the I/O map carries the original BytronicsMc_1 alias names; the extra points keep theirs', () => {
    const ins = Object.fromEntries(bytronicDef.io.inputs.map((p) => [p.point, p.tag]));
    expect(ins).toEqual({
      0: 'CHAIN_PEG_DETECT',
      1: 'SORT_AREA_DETECT',
      2: 'ASSEMBLY_HOPPER_FULL',
      3: 'RING_ASSEMBLED',
      4: 'ASSEMBLY_DETECT',
      5: 'REJECT_AREA_DETECT',
      6: 'START',
      7: 'STOP',
      8: 'BELT_PEG_DETECT',
      9: 'Sort_Sol_Return',
      10: 'Reject_Sol_Return',
      11: 'Gauge_Area_Detect',
      12: 'E_Stop',
    });
    const outs = Object.fromEntries(bytronicDef.io.outputs.map((p) => [p.point, p.tag]));
    expect(outs).toEqual({
      0: 'CHAIN_CONVEYOR',
      1: 'SORTING_SOLENOID',
      2: 'RING_DISPENSING_SOLENOID',
      3: 'REJECT_SOLENOID',
      4: 'BELT_CONVEYOR',
      5: 'Gauge_Head_Sol',
      6: 'Stack_Green',
      7: 'Stack_Amber',
      8: 'Stack_Red',
    });
    expect(bytronicDef.io.analogIn).toEqual([expect.objectContaining({ channel: 0, tag: 'Gauge_Head', range: '0-5V', lowEng: 30, highEng: 35 })]);
    // the alias of every original point is the one in the trainee's project, on the embedded I/O
    const tags = new Map(ioTags(bytronicDef).map((t) => [t.name, t.alias]));
    for (const { tag, alias } of BYTRONICS_MC1_IO) expect(tags.get(tag), tag).toBe(alias);
    // the point constants line up with the original aliases
    const point = (tag: string) => Number(BYTRONICS_MC1_IO.find((p) => p.tag === tag)!.alias.split('.').pop());
    expect([BYT_IN.chainPeg, BYT_IN.sortArea, BYT_IN.hopperFull, BYT_IN.ringAssembled, BYT_IN.assemblyDetect, BYT_IN.rejectArea, BYT_IN.start, BYT_IN.stop, BYT_IN.beltPeg]).toEqual(
      ['CHAIN_PEG_DETECT', 'SORT_AREA_DETECT', 'ASSEMBLY_HOPPER_FULL', 'RING_ASSEMBLED', 'ASSEMBLY_DETECT', 'REJECT_AREA_DETECT', 'START', 'STOP', 'BELT_PEG_DETECT'].map(point),
    );
    expect([BYT_OUT.chain, BYT_OUT.sort, BYT_OUT.dispense, BYT_OUT.reject, BYT_OUT.belt]).toEqual(
      ['CHAIN_CONVEYOR', 'SORTING_SOLENOID', 'RING_DISPENSING_SOLENOID', 'REJECT_SOLENOID', 'BELT_CONVEYOR'].map(point),
    );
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
    run(m, io, 5);
    expect(m.state.chainTravel).toBeGreaterThan(0.5);
    expect(m.state.chainTravel).toBeLessThanOrEqual(5 * BYT.chain.speed + 1e-9);
    expect(m.state.beltTravel).toBe(0);
    expect(m.state.chain.length).toBeGreaterThan(0);
    io.out[BYT_OUT.chain] = false;
    run(m, io, 0.5);
    const at = m.state.chainTravel;
    const positions = m.state.chain.map((p) => p.s);
    const phase = m.state.flightPhase;
    run(m, io, 2);
    expect(m.state.chainTravel).toBe(at);
    expect(m.state.chain.map((p) => p.s)).toEqual(positions);
    expect(m.state.flightPhase).toBe(phase);
  });

  it('chain flights: the whole top run has its dogs at the pitch before the chain first moves; the first flight still reaches the magazine about 0.45 s after the start', () => {
    const { m, io } = rig();
    const chainLen = BYT.chain.x1 - BYT.chain.x0;
    const full = Math.floor((chainLen + 0.01) / BYT.flightPitch);
    const check = () => {
      expect(m.state.flightPhase).toBeGreaterThanOrEqual(0);
      expect(m.state.flightPhase).toBeLessThan(BYT.flightPitch);
      const dogs = flightDogs(m.state.flightPhase);
      expect(dogs[0]).toBe(m.state.flightPhase);
      expect(dogs.length).toBeGreaterThanOrEqual(full);
      for (let i = 1; i < dogs.length; i++) expect(dogs[i] - dogs[i - 1]).toBeCloseTo(BYT.flightPitch, 9);
      expect(dogs[dogs.length - 1]).toBeLessThanOrEqual(chainLen + 0.01);
      expect(dogs[dogs.length - 1] + BYT.flightPitch).toBeGreaterThan(chainLen + 0.01);
    };
    check();
    const idle = flightDogs(m.state.flightPhase).length;
    expect(idle).toBe(7);
    m.emptyMagazine();
    m.loadMagazine(['peg']);
    io.out[BYT_OUT.chain] = true;
    const t = runUntil(m, io, () => m.stats.pegsEmitted === 1, 2, check);
    expect(t).toBeGreaterThan(0.4);
    expect(t).toBeLessThan(0.5);
    // the part rides in front of a dog
    const p = m.state.chain[0];
    expect(flightDogs(m.state.flightPhase).some((d) => Math.abs(p.s - flightOffset('peg') - d) < 1e-9)).toBe(true);
    run(m, io, 10, check);
    // a phase out of range still gives the dogs from the upstream end of the top run
    for (const phase of [m.state.flightPhase + 5 * BYT.flightPitch, m.state.flightPhase - BYT.flightPitch]) {
      const dogs = flightDogs(phase);
      expect(dogs).toHaveLength(flightDogs(m.state.flightPhase).length);
      expect(dogs[0]).toBeCloseTo(m.state.flightPhase, 9);
    }
  });

  it('chain flights: at most one part per flight dog, parts 3.6 s apart (flights may go by empty)', () => {
    const { m, io } = rig(4);
    io.out[BYT_OUT.chain] = true;
    io.out[BYT_OUT.belt] = true;
    const pitchS = BYT.flightPitch / BYT.chain.speed;
    expect(pitchS).toBeCloseTo(3.6, 6);
    let empties = 0;
    let emitted = 0;
    run(m, io, 120, () => {
      const n = m.stats.pegsEmitted + m.stats.ringsEmitted;
      // every part rides in front of a dog: (s - offset - phase) is a whole number of pitches
      for (const p of m.state.chain) {
        if (p.off !== 0) continue;
        const k = (p.s - (p.kind === 'peg' ? BYT.dogT / 2 + 0.024 : BYT.dogT / 2 + 0.035) - m.state.flightPhase) / BYT.flightPitch;
        expect(Math.abs(k - Math.round(k)), `part ${p.id}`).toBeLessThan(1e-6);
      }
      for (let i = 1; i < m.state.chain.length; i++) expect(m.state.chain[i - 1].s - m.state.chain[i].s).toBeGreaterThan(BYT.flightPitch - 0.02);
      emitted = n;
    });
    const flights = Math.floor((120 * BYT.chain.speed) / BYT.flightPitch);
    empties = flights - emitted;
    expect(emitted).toBeGreaterThan(20);
    expect(empties).toBeGreaterThan(0);
    expect(empties).toBeLessThan(flights / 3);
  });

  it('pneumatic pushers: the sort pusher takes about 150 ms, the reject pusher 60 ms; they only extend while powered and report home', () => {
    const { m, io } = rig();
    m.step(DT, io);
    expect(io.inp[BYT_IN.sortReturn]).toBe(true);
    expect(io.inp[BYT_IN.rejectReturn]).toBe(true);
    io.out[BYT_OUT.sort] = true;
    io.out[BYT_OUT.reject] = true;
    run(m, io, REJECT_STROKE_S / 2);
    expect(m.state.rejectExt).toBeCloseTo(0.5, 1);
    expect(io.inp[BYT_IN.rejectReturn]).toBe(false);
    run(m, io, REJECT_STROKE_S / 2 + 0.005);
    expect(m.state.rejectExt).toBe(1);
    run(m, io, STROKE_S / 2 - REJECT_STROKE_S - 0.005);
    expect(m.state.sortExt).toBeCloseTo(0.5, 1);
    expect(io.inp[BYT_IN.sortReturn]).toBe(false);
    run(m, io, STROKE_S / 2 + 0.01);
    expect(m.state.sortExt).toBe(1);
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

  it('the inductive sensor sees metal pegs only, the sort area IR sees any part; an unsorted ring falls into the overflow tray', () => {
    const { m, io } = rig();
    m.emptyMagazine();
    m.loadMagazine(['ring', 'peg']);
    io.out[BYT_OUT.chain] = true;
    let ringAtSort = false;
    let indDuringRing = false;
    let indSawPeg = false;
    let sortEdges = 0;
    let last = false;
    let ringOnBelt = false;
    run(m, io, 25, () => {
      const ring = m.state.chain.find((p) => p.kind === 'ring');
      const peg = m.state.chain.find((p) => p.kind === 'peg');
      if (ring && Math.abs(ring.x - BYT.indX) < 0.01 && io.inp[BYT_IN.chainPeg]) indDuringRing = true;
      if (peg && Math.abs(peg.x - BYT.indX) < 0.01 && io.inp[BYT_IN.chainPeg]) indSawPeg = true;
      if (ring && Math.abs(ring.x - BYT.sortSensorX) < 0.01 && io.inp[BYT_IN.sortArea]) ringAtSort = true;
      if (io.inp[BYT_IN.sortArea] && !last) sortEdges++;
      last = io.inp[BYT_IN.sortArea];
      if (m.state.belt.some((p) => p.kind === 'ring')) ringOnBelt = true;
    });
    expect(indDuringRing).toBe(false);
    expect(indSawPeg).toBe(true);
    expect(ringAtSort).toBe(true);
    expect(sortEdges).toBe(2);
    // unsorted: the ring fell off the chain end into the overflow tray, the peg went down the slide to the belt
    expect(m.stats.ringsOverflow).toBe(1);
    expect(m.state.bins.overflow).toHaveLength(1);
    expect(ringOnBelt).toBe(false);
    expect(m.stats.pegsToBelt).toBe(1);
  });

  it('timing: a peg has left the sort sensor 1.7 s after the peg sensor saw it and reaches the hopper about 6 s after; the next part arrives 4.7 s after', () => {
    const { m, io } = rig();
    m.emptyMagazine();
    m.loadMagazine(['peg', 'ring']);
    io.out[BYT_OUT.chain] = true;
    io.out[BYT_OUT.belt] = true;
    let t = 0;
    let detect = -1;
    let sortOff = -1;
    let ringAtSort = -1;
    let atHopper = -1;
    const hopperS = BYT.belt.x0 - BYT.sortX;
    let prevS = -1;
    run(m, io, 40, () => {
      t += DT;
      if (detect < 0 && io.inp[BYT_IN.chainPeg]) detect = t;
      const peg = m.state.chain.find((p) => p.kind === 'peg');
      if (peg && peg.seenSort && !io.inp[BYT_IN.sortArea] && sortOff < 0) sortOff = t;
      const ring = m.state.chain.find((p) => p.kind === 'ring');
      if (ring && io.inp[BYT_IN.sortArea] && Math.abs(ring.x - BYT.sortSensorX) < 0.05 && ringAtSort < 0) ringAtSort = t;
      const onBelt = m.state.belt.find((p) => p.kind === 'peg');
      if (onBelt && prevS < hopperS && onBelt.s >= hopperS && atHopper < 0) atHopper = t;
      prevS = onBelt?.s ?? -1;
    });
    expect(sortOff - detect).toBeGreaterThan(1.5);
    expect(sortOff - detect).toBeLessThan(2.0); // well inside the 3.0 s Clear timer
    expect(ringAtSort - detect).toBeGreaterThan(4.5); // well after the Clear timer
    expect(atHopper - detect).toBeGreaterThan(5.8); // the ring released at 5.0 to 5.5 s is waiting
    expect(atHopper - detect).toBeLessThan(6.2); // and the hopper is empty again before the next peg's Clear.DN (3.6 + 3.0 s)
  });

  it('sorts a ring into the chute, dispenses it with the cam, and a peg picks it up under the hopper; the ring sensor goes OFF before the beam breaks', () => {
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
    // RING_ASSEMBLED (capacitive, normally ON) goes OFF in front of the assembled part and back ON
    // before the part breaks the ASSEMBLY_DETECT beam (ON while clear)
    expect(io.inp[BYT_IN.ringAssembled]).toBe(true);
    expect(io.inp[BYT_IN.assemblyDetect]).toBe(true);
    runUntil(m, io, () => !io.inp[BYT_IN.ringAssembled], 20);
    expect(io.inp[BYT_IN.assemblyDetect]).toBe(true);
    runUntil(m, io, () => io.inp[BYT_IN.ringAssembled], 2);
    expect(io.inp[BYT_IN.assemblyDetect]).toBe(true);
    runUntil(m, io, () => !io.inp[BYT_IN.assemblyDetect], 2);
    let capOffAtBeam = false;
    runUntil(m, io, () => io.inp[BYT_IN.assemblyDetect], 2, () => void (capOffAtBeam ||= !io.inp[BYT_IN.ringAssembled]));
    expect(capOffAtBeam).toBe(false);
    runUntil(m, io, () => m.stats.assembledBin === 1, 30);
    expect(m.stats.badInAssembledBin).toBe(0);
    expect(m.state.bins.assembled[0].rings).toBe(1);
  });

  it('a bare peg breaks the beam but never turns RING_ASSEMBLED off', () => {
    const { m, io } = rig();
    m.emptyMagazine();
    m.loadMagazine(['peg']);
    io.out[BYT_OUT.chain] = true;
    io.out[BYT_OUT.belt] = true;
    m.step(DT, io);
    let capOff = false;
    let broken = false;
    runUntil(m, io, () => m.stats.assembledBin === 1, 60, () => {
      capOff ||= !io.inp[BYT_IN.ringAssembled];
      broken ||= !io.inp[BYT_IN.assemblyDetect];
    });
    expect(broken).toBe(true);
    expect(capOff).toBe(false);
    expect(m.stats.badInAssembledBin).toBe(1);
  });

  it('a ring that reaches the gate while the cam is open drops straight through', () => {
    const { m, io } = rig();
    m.emptyMagazine();
    m.loadMagazine(['ring']);
    io.out[BYT_OUT.chain] = true;
    runUntil(m, io, () => io.inp[BYT_IN.sortArea], 20);
    // sort and open the cam in the same scan (the chute is empty): 500 ms pulses
    io.out[BYT_OUT.sort] = true;
    io.out[BYT_OUT.dispense] = true;
    let t = 0;
    const landed = runUntil(m, io, () => io.inp[BYT_IN.hopperFull], 2, () => {
      t += DT;
      if (t >= 0.5) {
        io.out[BYT_OUT.sort] = false;
        io.out[BYT_OUT.dispense] = false;
      }
    });
    expect(landed).toBeLessThan(0.5);
    expect(m.stats.ringsDispensed).toBe(1);
    expect(m.state.chute).toHaveLength(0);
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

  it('the reject pusher is in line with REJECT_AREA_DETECT and ejects a bare peg within a 100 ms pulse', () => {
    expect(BYT.rejectX).toBe(BYT.rejectSensorX);
    const { m, io } = rig();
    m.emptyMagazine();
    m.loadMagazine(['peg']);
    io.out[BYT_OUT.chain] = true;
    io.out[BYT_OUT.belt] = true;
    runUntil(m, io, () => io.inp[BYT_IN.rejectArea], 40);
    // one scan (10 ms) later the solenoid fires for 100 ms
    run(m, io, 0.01);
    io.out[BYT_OUT.reject] = true;
    const ejected = runUntil(m, io, () => m.stats.rejected === 1, 0.1);
    expect(ejected).toBeLessThan(REJECT_STROKE_S);
    io.out[BYT_OUT.reject] = false;
    run(m, io, 0.5);
    expect(m.stats.rejectBin).toBe(1);
    expect(m.stats.assembledBin).toBe(0);
    expect(m.state.belt).toHaveLength(0);
    expect(m.state.rejectExt).toBe(0);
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
      run(r.m, r.io, 60);
    }
    expect(a.m.stats).toEqual(b.m.stats);
    expect(a.m.state.chain.map((p) => p.kind)).toEqual(b.m.state.chain.map((p) => p.kind));
  });
});

describe('Bytronic machine: the Lab 10 sample with the PLC (end to end)', () => {
  it('the sample program (Lab 10) sorts, assembles, gauges and rejects correctly for 300 s', () => {
    for (const seed of [2, 5, 11]) {
      const bay = newBay(seed);
      const res = bay.loadSample(true);
      expect(res.ok, JSON.stringify(res.errors)).toBe(true);
      const m = bay.machine as BytronicMachine;
      pressStart(bay);
      let ringOnBelt = false;
      let maxChute = 0;
      const gauged = new Set<number>();
      ticks(bay, 300, () => {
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
      expect(st.ringsOverflow, ctx).toBe(0);
      expect(ringOnBelt, ctx).toBe(false);
      // the chute never overfills: no jam
      expect(st.jams, ctx).toBe(0);
      expect(maxChute, ctx).toBeLessThanOrEqual(BYT.chuteCapacity);
      expect(m.alarms, ctx).toEqual([]);
      // every peg reaches the belt (a few are still between the sort area and the belt)
      expect(st.pegsAtSort - st.pegsToBelt, ctx).toBeGreaterThanOrEqual(0);
      expect(st.pegsAtSort - st.pegsToBelt, ctx).toBeLessThanOrEqual(2);
      // assembled parts go to the assembled bin, pegs without a ring to the reject bin
      expect(st.assembledBin, ctx).toBeGreaterThan(25);
      expect(st.rejectBin, ctx).toBeGreaterThan(2);
      expect(st.badInAssembledBin, ctx).toBe(0);
      expect(st.goodInRejectBin, ctx).toBe(0);
      expect(m.state.bins.assembled.every((p) => p.rings >= 1), ctx).toBe(true);
      expect(m.state.bins.reject.every((p) => p.rings === 0), ctx).toBe(true);
      // the PLC's own counters agree with the plant (a few parts are between the assembly check and the bins)
      const good = c.readNumber('Good_Parts');
      const bad = c.readNumber('Bad_Parts');
      expect(good, ctx).toBeGreaterThanOrEqual(st.assembledBin);
      expect(good - st.assembledBin, ctx).toBeLessThanOrEqual(4);
      expect(bad - st.rejectBin, ctx).toBeGreaterThanOrEqual(0);
      expect(bad - st.rejectBin, ctx).toBeLessThanOrEqual(3);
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
      expect(m.stats.assembledBin, ctx).toBeGreaterThan(20);
    }
  });

  it('a download while running (rings in the chute, a peg on its way to the sort area) does not lead to a jam', () => {
    const bay = newBay(3);
    bay.loadSample(true);
    const m = bay.machine as BytronicMachine;
    const c = bay.controller;
    // four rings in a row fill the chute while the hopper holds the first one
    m.emptyMagazine();
    m.loadMagazine(['ring', 'ring', 'ring', 'ring', 'peg', 'ring', 'ring', 'peg', 'ring', 'peg', 'peg', 'peg', 'peg', 'peg']);
    pressStart(bay);
    let k = 0;
    const until = (cond: () => boolean) => {
      while (!cond()) {
        bay.tick();
        if (++k > 90 / DT) throw new Error('setup not reached');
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
    ticks(bay, 90, () => {
      worst = Math.max(worst, m.state.chute.length - c.readNumber('Chute_Count.ACC') - (c.readNumber('Disp_Active') ? 1 : 0));
    });
    const ctx = `${inChute} rings in the chute at the download ${JSON.stringify(m.stats)}`;
    expect(inChute, ctx).toBeGreaterThanOrEqual(2);
    expect(worst, ctx).toBeLessThanOrEqual(0);
    expect(m.stats.jams, ctx).toBe(0);
    expect(m.alarms, ctx).toEqual([]);
    // every sorted ring ended up on a peg, and once the chute has run empty the count is right again
    expect(m.stats.assembled, ctx).toBe(m.stats.ringsSorted);
    expect(m.state.chute, ctx).toHaveLength(0);
    expect(c.readNumber('Disp_Active'), ctx).toBe(0);
    expect(c.readNumber('Chute_Count.ACC'), ctx).toBe(0);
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

  it('with no PLC program (starter project: Template controller, embedded rack) nothing moves', () => {
    const bay = newBay();
    const p = starterProject(bytronicDef);
    expect(p.controller).toMatchObject({ name: 'Template', catalog: 'LX-C24E Compact Controller' });
    expect(p.modules!.map((x) => [x.slot, x.catalog, x.name])).toEqual([
      [1, 'LX-E16DIO', 'Discrete_IO'],
      [2, 'LX-E4AI2AO', 'AI_AO_Module'],
    ]);
    const res = bay.download(p, true);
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

  it('a 7th ring pushed into a full chute raises the jam alarm (program without queue counting)', () => {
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
          '[XIC START ,XIC Run ] XIC STOP OTE Run ;',
          'XIC Run OTE CHAIN_CONVEYOR ;',
          'XIC CHAIN_PEG_DETECT OTL Peg ;',
          'XIC SORT_AREA_DETECT ONS OS OTE Edge ;',
          'XIC Edge XIO Peg OTL Req ;',
          'XIC Edge OTU Peg ;',
          'XIC Req TON T 300 0 ;',
          'XIC Req XIO T.DN OTE SORTING_SOLENOID ;',
          'XIC T.DN OTU Req ;',
        ].map((text) => ({ text })),
      },
    ];
    expect(bay.download(p, true).ok).toBe(true);
    const m = bay.machine as BytronicMachine;
    m.emptyMagazine();
    m.loadMagazine(['ring', 'ring', 'peg', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring']);
    pressStart(bay);
    ticks(bay, 50);
    expect(m.stats.ringsSorted).toBe(6);
    expect(m.state.chute).toHaveLength(6);
    expect(m.state.jammed).toBe(true);
    expect(m.stats.jams).toBe(1);
    expect(m.alarms.join()).toMatch(/chute full/i);
    expect(bay.io.getInput(BYT_IN.sortReturn)).toBe(false);
    // the line keeps running, but the stuck pusher cannot sort the 8th ring
    expect(m.stats.ringsOverflow).toBe(1);
    expect(m.indicators.find((i) => i.id === 'jam')!.on(bay.io)).toBe(true);
    bay.resetMachine();
    ticks(bay, 0.1);
    expect(m.state.jammed).toBe(false);
    expect(m.alarms).toEqual([]);
  });

  it('the sample queue count never falls behind the chute: 8 rings in a row fill it to 6 and the 8th goes to the overflow tray (no jam)', () => {
    const bay = newBay(3);
    expect(bay.loadSample(true).ok).toBe(true);
    const m = bay.machine as BytronicMachine;
    const c = bay.controller;
    m.emptyMagazine();
    m.loadMagazine(['ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring']);
    pressStart(bay);
    // a ring is only out of the count while a dispense cycle is moving it from the chute to the hopper
    let worst = -Infinity;
    ticks(bay, 50, () => {
      worst = Math.max(worst, m.state.chute.length - c.readNumber('Chute_Count.ACC') - (c.readNumber('Disp_Active') ? 1 : 0));
    });
    expect(worst).toBeLessThanOrEqual(0);
    // the first ring (sorted into an empty chute) reached the hopper: the cam caught it
    expect(m.stats.ringsDispensed).toBe(1);
    expect(m.state.hopper).not.toBeNull();
    expect(m.state.chute).toHaveLength(BYT.chuteCapacity);
    expect(c.readNumber('Chute_Count.ACC')).toBe(BYT.chuteCapacity);
    expect(m.stats.jams).toBe(0);
    expect(m.stats.ringsOverflow).toBe(1);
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
    expect(bay.controller.io.addForce('SORTING_SOLENOID', 1)).toBeNull();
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

  it('the gauge reads millimetres on the sample (channel configured 0-5 V = 30-35 mm) and volts on the unconfigured original', () => {
    const bay = newBay();
    expect(bay.loadSample(true).ok).toBe(true);
    ticks(bay, 0.1);
    expect(bay.controller.readNumber('Gauge_Head')).toBeCloseTo(35, 3);
    expect(bay.loadDefault(true).ok).toBe(true);
    ticks(bay, 0.1);
    // the gauge amplifier puts out 5 V with the head up; the default channel scaling is 0-10 V = 0-10
    expect(bay.controller.readNumber('Local:2:I.Ch0Data')).toBeCloseTo(5, 3);
    expect(bay.controller.readNumber('Local:2:I.Ch0Overrange')).toBe(0);
  });
});

describe('Bytronic machine: in the plant', () => {
  it('bay2 of the world is the trainer running BytronicsMc_1; Load Sample switches to the Lab 10 sample', () => {
    const w = new World();
    const bay = w.bay('bay2')!;
    expect(bay.def.kind).toBe('bytronic');
    expect(bay.controller.mode).toBe('RUN');
    expect(bay.controller.project!.controller.name).toBe('Template');
    expect(bay.controller.project!.programs[0].routines[0]).toMatchObject({ type: 'RLL', rungs: expect.any(Array) });
    expect(bay.controller.ladderState('MainProgram', 'MainRoutine')!.rungs).toHaveLength(15);
    bay.machine.setControl('start', 1);
    w.runFor(0.1);
    bay.machine.setControl('start', 0);
    w.runFor(45);
    const st = bay.machine.stats;
    expect(bay.controller.mode).toBe('RUN');
    expect(st.ringsSorted).toBeGreaterThan(1);
    expect(st.assembled).toBeGreaterThan(1);
    expect(st.jams).toBe(0);
    // the sample is the Lab 10 program on the same controller and rack
    expect(bay.loadSample(true).ok).toBe(true);
    expect(bay.controller.project!.controller.name).toBe('Template');
    expect(bay.controller.readNumber('Chute_Count.PRE')).toBe(6);
  });
});
