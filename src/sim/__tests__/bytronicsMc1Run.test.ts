/**
 * Bay 2 runs the trainee's original project BytronicsMc_1 (its default preset),
 * unmodified, on the retuned trainer: long runs over several seeds must sort,
 * assemble and reject correctly without a jam.
 *
 * The original logic has limits that show on Stop, E-stop, Reset machine and a
 * download while parts are on the machine. The plant reproduces them as the real
 * trainer would; the last describe block pins them (and the way out: Reset machine,
 * then download the project again). See the header of src/sim/machines/bytronic.ts.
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

describe('BytronicsMc_1 on bay 2: Stop, E-stop, Reset machine and download (the original logic as it is)', () => {
  /** Bay 2 with only these parts in the magazine, line started. */
  function started(seed: number, magazine: BytPartKind[]): { bay: Bay; m: BytronicMachine } {
    const bay = bay2(seed);
    const m = bay.machine as BytronicMachine;
    m.emptyMagazine();
    m.loadMagazine(magazine);
    press(bay, 'start');
    return { bay, m };
  }

  it('the 3 s Clear window keeps timing while the chain stands: a Stop or E-stop longer than its slack with a peg past CHAIN_PEG_DETECT, before the end of SORT_AREA_DETECT, lets the sort fire on the peg (jam); shorter stops are harmless', () => {
    // seconds after CHAIN_PEG_DETECT came on: 0.2 still on the inductive sensor (it restarts the window),
    // 0.6 just past it, 1.0 between the sensors, 1.65 under the sort sensor
    for (const how of ['stop', 'estop'] as const) {
      for (const lead of [0.2, 0.6, 1.0, 1.65]) {
        for (const stopped of [1.0, 3]) {
          const { bay, m } = started(3, ['peg', 'peg', 'peg', 'peg']);
          until(bay, () => bay.io.getInput(BYT_IN.chainPeg));
          ticks(bay, lead);
          const peg = m.state.chain[0];
          if (how === 'stop') {
            press(bay, 'stop');
            ticks(bay, stopped - 0.1);
            press(bay, 'start');
          } else {
            operateEstop(bay);
            ticks(bay, stopped);
            operateEstop(bay); // no Start: Running stayed latched (E_Stop is not in the logic)
          }
          ticks(bay, 6);
          const ctx = `${how} ${lead} s after the peg sensor (x ${peg.x.toFixed(3)}) for ${stopped} s: ${JSON.stringify(m.stats)}`;
          // the peg needs about 1.7 s of the window: a stop of 1.3 s or more leaves too little
          const jams = stopped >= 1.3 && lead > 0.53 ? 1 : 0;
          expect(m.stats.jams, ctx).toBe(jams);
          if (jams) {
            expect(m.alarms, ctx).toEqual(['Peg pushed into the ring chute: sort pusher jammed']);
            expect(m.state.jam?.id, ctx).toBe(peg.id);
          } else expect(m.stats.pegsToBelt, ctx).toBeGreaterThanOrEqual(1);
          expect(bay.controller.readBool('Running'), ctx).toBe(true);
        }
      }
    }
  });

  it('a Stop with the peg under SORT_AREA_DETECT jams within the stop: the sort rung does not check Running', () => {
    const { bay, m } = started(3, ['peg', 'peg', 'peg', 'peg']);
    until(bay, () => bay.io.getInput(BYT_IN.sortArea));
    press(bay, 'stop');
    ticks(bay, 4);
    expect(bay.controller.readBool('Running')).toBe(false);
    expect(m.state.chainSpeed).toBe(0);
    expect(m.stats.jams).toBe(1);
    expect(m.state.jammed).toBe(true);
  });

  it('Reset machine with a part between ASSEMBLY_DETECT and REJECT_AREA_DETECT leaves its entry in the FIFO (only a download clears CNTRL): every later part is judged on the one before it, until the project is downloaded again', () => {
    const kit: BytPartKind[] = [];
    for (let i = 0; i < 12; i++) kit.push('ring', 'peg', 'peg');
    const { bay, m } = started(3, kit);
    const c = bay.controller;
    until(bay, () => c.readNumber('CNTRL.POS') === 1 && m.state.belt.some((p) => p.x <= BYT.asmX && p.x > BYT.rejectSensorX));
    bay.resetMachine();
    expect(m.partsInMachine).toBe(0);
    expect(c.readNumber('CNTRL.POS')).toBe(1); // the tracked part is gone, its entry is not
    m.emptyMagazine();
    m.loadMagazine(kit);
    ticks(bay, 180);
    let ctx = JSON.stringify(m.stats);
    expect(m.partsInMachine, ctx).toBe(0);
    expect(m.stats.jams, ctx).toBe(0);
    expect(m.stats.badInAssembledBin, ctx).toBeGreaterThan(5);
    expect(m.stats.goodInRejectBin, ctx).toBeGreaterThan(5);
    expect(c.readNumber('CNTRL.POS'), ctx).toBe(1); // the machine is empty, the stale entry is still there

    // the way out: with the machine empty, download the project again (Load default here)
    bay.resetMachine();
    expect(bay.loadDefault(true).ok).toBe(true);
    expect(c.readNumber('CNTRL.POS')).toBe(0);
    m.emptyMagazine();
    m.loadMagazine(kit);
    press(bay, 'start');
    ticks(bay, 180);
    ctx = JSON.stringify(m.stats);
    expect(m.partsInMachine, ctx).toBe(0);
    expect(m.stats.jams, ctx).toBe(0);
    expect(m.stats.assembledBin, ctx).toBeGreaterThan(10);
    expect(m.stats.rejectBin, ctx).toBeGreaterThan(5);
    expect(m.stats.badInAssembledBin + m.stats.goodInRejectBin, ctx).toBe(0);
    expect(c.readNumber('CNTRL.POS'), ctx).toBe(0);
  });

  it('a download with rings in the chute: the first scan resets Ring_Queue (S:FS) whatever the chute holds, so the count stays low and a later run of rings overfills the chute; Reset machine first keeps them in step', () => {
    const rings: BytPartKind[] = Array.from({ length: 8 }, () => 'ring');
    const { bay, m } = started(3, rings);
    const c = bay.controller;
    until(bay, () => m.state.chute.length === 3);
    expect(c.readNumber('Ring_Queue.ACC')).toBe(3);
    expect(bay.loadDefault(true).ok).toBe(true);
    ticks(bay, 0.05);
    expect(c.readNumber('Ring_Queue.ACC')).toBe(0);
    expect(m.state.chute).toHaveLength(3);
    press(bay, 'start');
    let queueAtJam = -1;
    ticks(bay, 40, () => {
      if (m.state.jammed && queueAtJam < 0) queueAtJam = c.readNumber('Ring_Queue.ACC');
    });
    let ctx = JSON.stringify(m.stats);
    expect(m.stats.jams, ctx).toBe(1);
    expect(m.alarms, ctx).toEqual([`Assembly chute full (${BYT.chuteCapacity} rings): ring jammed the sort pusher`]);
    // the 7th ring was pushed while the count said the chute had room
    expect(m.stats.ringsSorted, ctx).toBe(BYT.chuteCapacity);
    expect(m.state.chute, ctx).toHaveLength(BYT.chuteCapacity);
    expect(m.state.jam?.kind, ctx).toBe('ring');
    expect(queueAtJam, ctx).toBe(4);

    // Reset machine, then download: the empty chute matches the power-up count
    bay.resetMachine();
    expect(bay.loadDefault(true).ok).toBe(true);
    m.emptyMagazine();
    m.loadMagazine(rings);
    press(bay, 'start');
    ticks(bay, 40);
    ctx = JSON.stringify(m.stats);
    expect(m.stats.jams, ctx).toBe(0);
    expect(m.state.chute, ctx).toHaveLength(BYT.chuteCapacity);
    expect(c.readNumber('Ring_Queue.ACC'), ctx).toBe(BYT.chuteCapacity);
  });

  it('E_Stop (input 12) is not in the logic: the hardwired E-stop stops the plant, a reject pulse during it cannot move the unpowered pusher (the bare peg goes on to the ASSEMBLED bin), and the line runs again on release without Start', () => {
    const { bay, m } = started(3, ['peg', 'peg', 'peg']);
    const c = bay.controller;
    until(bay, () => bay.io.getInput(BYT_IN.rejectArea));
    operateEstop(bay);
    let pulsed = false;
    let pushed = 0;
    ticks(bay, 2, () => {
      pulsed ||= bay.io.getOutput(BYT_OUT.reject);
      pushed = Math.max(pushed, m.state.rejectExt);
    });
    expect(m.alarms.join()).toMatch(/Emergency stop/);
    expect(m.state.chainSpeed + m.state.beltSpeed).toBe(0);
    expect(c.readBool('Running')).toBe(true);
    expect(pulsed).toBe(true); // REJECT_SOLENOID came on for 100 ms...
    expect(pushed).toBe(0); // ...with no power on the pusher
    expect(c.readNumber('OUT_VALUE')).toBe(1); // rung 14 counts the part as handled
    operateEstop(bay); // release, no Start
    const travel = m.state.beltTravel;
    ticks(bay, 15);
    const ctx = JSON.stringify(m.stats);
    expect(c.readBool('Running')).toBe(true);
    expect(m.state.beltTravel).toBeGreaterThan(travel);
    expect(m.stats.badInAssembledBin, ctx).toBe(1);
    expect(m.stats.assembledBin, ctx).toBe(1);
    expect(m.stats.rejected, ctx).toBe(2); // the other two pegs are rejected as normal
  });
});
