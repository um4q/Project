/** BytronicsMc_2: the fixed logic passes the scenarios that break the original. */
import { describe, expect, it } from 'vitest';
import { Bay, PHYSICS_STEP_MS } from '../bay';
import { BAY_LAYOUT } from '../world';
import { MACHINES } from '../machines';
import { BYT, BYT_IN, BYTRONICS_MC2_PRESET_ID, type BytPartKind, type BytronicMachine } from '../machines/bytronic';

const DT = PHYSICS_STEP_MS / 1000;
const BAY2 = BAY_LAYOUT.find((b) => b.id === 'bay2')!;

/** Bay 2 as the World builds it: the trainer on its default preset, downloaded and running. */
function bay2(seed: number): Bay {
  const bay = new Bay('bay2', MACHINES[BAY2.kind], BAY2.placement, seed);
  const res = bay.loadPreset(BYTRONICS_MC2_PRESET_ID, true);
  expect(res.ok, JSON.stringify(res.errors)).toBe(true);
  return bay;
}

function ticks(bay: Bay, seconds: number, each?: () => void): void {
  for (let i = 0, n = Math.round(seconds / DT); i < n; i++) {
    bay.tick();
    each?.();
  }
}

/** Tick until `cond` holds (fails after `max` seconds). */
function until(bay: Bay, cond: () => boolean, max = 120): void {
  for (let i = 0; !cond(); i++) {
    if (i > max / DT) throw new Error(`condition not met within ${max} s`);
    bay.tick();
  }
}

/** Press and release a panel push button (0.1 s). */
function press(bay: Bay, id: 'start' | 'stop'): void {
  bay.machine.setControl(id, 1);
  ticks(bay, 0.1);
  bay.machine.setControl(id, 0);
}

/** The E-stop mushroom: a press latches it, the next press (twist) releases it. */
function operateEstop(bay: Bay): void {
  bay.machine.setControl('estop', 1);
  bay.machine.setControl('estop', 0);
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


function started(seed: number, magazine: BytPartKind[]): { bay: Bay; m: BytronicMachine } {
  const bay = bay2(seed); const m = bay.machine as BytronicMachine;
  m.emptyMagazine(); m.loadMagazine(magazine); press(bay, 'start'); return { bay, m };
}
const clean = (m: BytronicMachine) => m.stats.jams === 0 && m.stats.badInAssembledBin === 0 && m.stats.goodInRejectBin === 0;

describe('BytronicsMc_2 (fixed) on bay 2', () => {
  for (const seed of [2, 3, 4]) {
    it(`seed ${seed}: 6 minutes of production, no jams, sorted correctly`, () => {
      const r = runOriginal(seed, 360);
      const ctx = JSON.stringify(r.m.stats);
      expect(clean(r.m), ctx).toBe(true);
      expect(r.alarms.size, ctx).toBe(0);
      expect(r.m.stats.assembled, ctx).toBeGreaterThan(20);
      expect(r.m.stats.rejected, ctx).toBeGreaterThan(5);
      expect(r.maxQueue, ctx).toBeLessThanOrEqual(6);
    });
  }

  it('Stop or E-stop of any length with a peg anywhere near the sort station: no jam', () => {
    for (const how of ['stop', 'estop'] as const)
      for (const lead of [0.2, 0.6, 1.0, 1.65])
        for (const stopped of [1.0, 3, 8]) {
          const { bay, m } = started(3, ['peg', 'peg', 'peg', 'peg']);
          until(bay, () => bay.io.getInput(BYT_IN.chainPeg));
          ticks(bay, lead);
          if (how === 'stop') press(bay, 'stop'); else operateEstop(bay);
          ticks(bay, stopped);
          if (how === 'estop') { operateEstop(bay); ticks(bay, 1); expect(bay.controller.readBool('Running')).toBe(false); }
          press(bay, 'start');
          ticks(bay, 40);
          const ctx = `${how} ${lead} ${stopped}: ${JSON.stringify(m.stats)}`;
          expect(m.stats.jams, ctx).toBe(0);
          expect(m.stats.rejected, ctx).toBe(4);
        }
  });

  it('E-stop at the reject station: line stays stopped until Start, the bare peg is still rejected', () => {
    const { bay, m } = started(3, ['peg', 'peg', 'peg']);
    until(bay, () => bay.io.getInput(BYT_IN.rejectArea));
    operateEstop(bay); ticks(bay, 2); operateEstop(bay); ticks(bay, 3);
    expect(bay.controller.readBool('Running')).toBe(false);
    press(bay, 'start'); ticks(bay, 30);
    const ctx = JSON.stringify(m.stats);
    expect(m.stats.badInAssembledBin, ctx).toBe(0);
    expect(m.stats.rejected, ctx).toBe(3);
  });

  it('Reset machine mid-run: stale tracking clears itself, later parts judged correctly', () => {
    const kit: BytPartKind[] = [];
    for (let i = 0; i < 12; i++) kit.push('ring', 'peg', 'peg');
    const { bay, m } = started(3, kit);
    const c = bay.controller;
    until(bay, () => c.readNumber('CNTRL.POS') === 1 && m.state.belt.some((p) => p.x <= BYT.asmX && p.x > BYT.rejectSensorX));
    bay.resetMachine();
    m.emptyMagazine(); m.loadMagazine(kit);
    ticks(bay, 180);
    const ctx = JSON.stringify(m.stats);
    expect(clean(m), ctx).toBe(true);
    expect(m.stats.assembledBin, ctx).toBeGreaterThan(5);
  });

  it('download with rings left in the chute: no overfill jam', () => {
    const rings: BytPartKind[] = ['peg', ...Array.from({ length: 8 }, (): BytPartKind => 'ring')];
    const { bay, m } = started(3, rings);
    until(bay, () => m.state.chute.length === 3);
    expect(bay.loadPreset(BYTRONICS_MC2_PRESET_ID, true).ok).toBe(true);
    press(bay, 'start');
    ticks(bay, 40);
    expect(m.stats.jams, JSON.stringify(m.stats)).toBe(0);
    m.loadMagazine(['peg', 'peg', 'peg', 'peg', 'peg', 'peg', 'peg', 'peg', 'ring', 'ring', 'ring']);
    ticks(bay, 90);
    const ctx = JSON.stringify(m.stats);
    expect(clean(m), ctx).toBe(true);
    expect(m.stats.assembled, ctx).toBeGreaterThan(3);
  });
});
