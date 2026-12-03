/**
 * Bay 2 runs the trainee's original project BytronicsMc_1 (its default preset),
 * unmodified, on the retuned trainer: long runs over several seeds must sort,
 * assemble and reject correctly without a jam.
 */
import { describe, expect, it } from 'vitest';
import { Bay, PHYSICS_STEP_MS } from '../bay';
import { BAY_LAYOUT, World } from '../world';
import { MACHINES } from '../machines';
import { BYT, BYT_IN, BYT_OUT, BYTRONICS_MC1_PRESET_ID, type BytPartKind, type BytronicMachine } from '../machines/bytronic';
import { BYTRONICS_MC1_RUNGS, bytronicsMc1Project } from '../projects/bytronicsMc1';
import { defaultPreset } from '../presets';

const DT = PHYSICS_STEP_MS / 1000;
const BAY2 = BAY_LAYOUT.find((b) => b.id === 'bay2')!;

/** Bay 2 as the World builds it: the trainer on its default preset, downloaded and running. */
function bay2(seed: number): Bay {
  const bay = new Bay('bay2', MACHINES[BAY2.kind], BAY2.placement, seed);
  const res = bay.loadDefault(true);
  expect(res.ok, JSON.stringify(res.errors)).toBe(true);
  return bay;
}

function ticks(bay: Bay, seconds: number, each?: () => void): void {
  for (let i = 0, n = Math.round(seconds / DT); i < n; i++) {
    bay.tick();
    each?.();
  }
}

/** Operate the panel's START button (N/O) like the player does. STOP is N/C: ON while not pressed. */
function pressStart(bay: Bay): void {
  const stop = bay.machine.controls.find((c) => c.id === 'stop')!;
  expect(stop).toMatchObject({ contact: 'NC', point: BYT_IN.stop, value: 0 });
  bay.machine.setControl('start', 1);
  ticks(bay, 0.1);
  bay.machine.setControl('start', 0);
}

interface RunResult {
  bay: Bay;
  m: BytronicMachine;
  minQueue: number;
  maxQueue: number;
  /** Largest difference between Ring_Queue.ACC and the rings physically in the chute */
  maxDesync: number;
  alarms: Set<string>;
}

function runOriginal(seed: number, seconds: number, magazine?: BytPartKind[]): RunResult {
  const bay = bay2(seed);
  const m = bay.machine as BytronicMachine;
  if (magazine) {
    m.emptyMagazine();
    m.loadMagazine(magazine);
  }
  const c = bay.controller;
  pressStart(bay);
  const r: RunResult = { bay, m, minQueue: Infinity, maxQueue: -Infinity, maxDesync: 0, alarms: new Set() };
  ticks(bay, seconds, () => {
    const q = c.readNumber('Ring_Queue.ACC');
    if (q < r.minQueue) r.minQueue = q;
    if (q > r.maxQueue) r.maxQueue = q;
    // the count leads the chute by one for a moment while a ring is pushed in, and lags while the cam drops one
    r.maxDesync = Math.max(r.maxDesync, Math.abs(q - m.state.chute.length));
    for (const a of m.alarms) r.alarms.add(a);
  });
  return r;
}

describe('BytronicsMc_1 on bay 2', () => {
  it('is the default preset; the World starts bay 2 with it downloaded and running, rungs unmodified', () => {
    const def = MACHINES.bytronic;
    expect(defaultPreset(def).id).toBe(BYTRONICS_MC1_PRESET_ID);
    expect(defaultPreset(def).project()).toEqual(bytronicsMc1Project());
    const w = new World();
    const bay = w.bay('bay2')!;
    expect(bay.controller.mode).toBe('RUN');
    expect(bay.project).toEqual(bytronicsMc1Project());
    const up = bay.controller.upload()!;
    expect(up.controller).toEqual(bytronicsMc1Project().controller);
    expect(up.modules).toEqual(bytronicsMc1Project().modules);
    expect(up.programs[0].routines[0]).toEqual({ name: 'MainRoutine', type: 'RLL', rungs: BYTRONICS_MC1_RUNGS.map((text) => ({ text })) });
    // nothing moves until START
    w.runFor(2);
    expect((bay.machine as BytronicMachine).state.chainTravel).toBe(0);
  });

  for (const seed of [2, 3, 4]) {
    it(`seed ${seed}: 6 minutes of production without a jam; sorted, assembled and rejected correctly`, () => {
      const r = runOriginal(seed, 360);
      const { m, bay } = r;
      const st = m.stats;
      const c = bay.controller;
      const ctx = `seed ${seed} ${JSON.stringify(st)} queue ${r.minQueue}..${r.maxQueue} alarms ${[...r.alarms].join('; ')}`;
      expect(c.mode, ctx).toBe('RUN');
      expect(c.majorFault, ctx).toBeFalsy();
      expect([...r.alarms], ctx).toEqual([]);
      expect(st.jams, ctx).toBe(0);
      expect(st.ringsSorted, ctx).toBeGreaterThan(25);
      expect(st.assembled, ctx).toBeGreaterThan(25);
      expect(st.rejected, ctx).toBeGreaterThan(5);
      expect(st.assembledBin, ctx).toBeGreaterThan(25);
      expect(st.badInAssembledBin, ctx).toBe(0);
      expect(st.goodInRejectBin, ctx).toBe(0);
      expect(m.state.bins.assembled.every((p) => p.kind === 'peg' && p.rings === 1), ctx).toBe(true);
      expect(m.state.bins.reject.every((p) => p.kind === 'peg' && p.rings === 0), ctx).toBe(true);
      // every ring that reached the sort station was sorted; no ring ever rode the belt
      expect(st.ringsSorted, ctx).toBe(st.ringsAtSort);
      expect(st.ringsOverflow, ctx).toBe(0);
      // Ring_Queue stays within what the chute holds and follows the rings in the chute
      expect(r.minQueue, ctx).toBeGreaterThanOrEqual(0);
      expect(r.maxQueue, ctx).toBeLessThanOrEqual(BYT.chuteCapacity);
      expect(r.maxDesync, ctx).toBeLessThanOrEqual(1);
      ticks(bay, 0.6); // let a dispense cycle in progress finish
      if (!bay.io.getOutput(BYT_OUT.dispense) && !bay.io.getOutput(BYT_OUT.sort)) expect(c.readNumber('Ring_Queue.ACC'), ctx).toBe(m.state.chute.length);

      // STOP (N/C) stops both conveyors
      m.setControl('stop', 1);
      ticks(bay, 0.1);
      m.setControl('stop', 0);
      ticks(bay, 0.5);
      expect(c.readBool('Running')).toBe(false);
      expect(bay.io.getOutput(BYT_OUT.chain) || bay.io.getOutput(BYT_OUT.belt)).toBe(false);
      const travel = [m.state.chainTravel, m.state.beltTravel];
      ticks(bay, 2);
      expect([m.state.chainTravel, m.state.beltTravel]).toEqual(travel);
      expect(m.state.chainSpeed + m.state.beltSpeed).toBe(0);
    });
  }

  it('a run of rings fills the chute to 6 (LEQ(Ring_Queue.ACC,5) lets the 6th in); the rest fall into the overflow tray, no jam, the queue stays in step', () => {
    const rings: BytPartKind[] = Array.from({ length: 9 }, () => 'ring');
    const r = runOriginal(3, 80, [...rings, 'peg', 'peg', 'peg', 'peg', 'peg', 'peg', 'peg', 'peg']);
    const { m, bay } = r;
    const st = m.stats;
    const ctx = JSON.stringify(st);
    expect([...r.alarms], ctx).toEqual([]);
    expect(st.jams, ctx).toBe(0);
    expect(r.maxQueue, ctx).toBe(BYT.chuteCapacity);
    expect(st.ringsSorted, ctx).toBe(BYT.chuteCapacity);
    expect(st.ringsOverflow, ctx).toBe(3);
    expect(m.state.belt.some((p) => p.kind === 'ring')).toBe(false);
    // the pegs that follow take the queued rings one each
    ticks(bay, 40);
    expect(st.assembled, ctx).toBe(BYT.chuteCapacity);
    expect(st.rejected, ctx).toBe(2);
    expect(st.badInAssembledBin + st.goodInRejectBin, ctx).toBe(0);
    expect(bay.controller.readNumber('Ring_Queue.ACC')).toBe(0);
    expect(m.state.chute).toHaveLength(0);
  });

  it('a ring sorted after a peg found the queue empty is dispensed at once and caught by the next peg (no jam, no desync)', () => {
    // two pegs find the queue empty (Delay.DN stays on); the ring behind them is dispensed as soon as it
    // is sorted, while it is still sliding down the chute, and the next peg to pass the hopper takes it
    const r = runOriginal(3, 70, ['peg', 'peg', 'ring', 'peg']);
    const st = r.m.stats;
    const ctx = JSON.stringify(st);
    expect(st.jams, ctx).toBe(0);
    expect(st.assembled, ctx).toBe(1);
    expect(st.assembledBin + st.rejectBin, ctx).toBe(3);
    expect(st.badInAssembledBin + st.goodInRejectBin, ctx).toBe(0);
    expect(r.maxDesync, ctx).toBeLessThanOrEqual(1);
    expect(r.bay.controller.readNumber('Ring_Queue.ACC')).toBe(0);
  });
});
