import { describe, it, expect, afterEach, vi } from 'vitest';
import { World, BAY_LAYOUT, bayToWorld } from '../world';
import { MACHINES } from '../machines';
import { sampleProject, starterProject } from '../rack';
import { Controller, type RLLRoutineDef } from '../../plc';

describe('world', () => {
  it('creates six bays with downloaded sample programs running', () => {
    const w = new World();
    expect(w.bays).toHaveLength(6);
    for (const b of w.bays) {
      expect(b.controller.mode, `${b.id} ${b.title}`).toBe('RUN');
      expect(b.dirty).toBe(false);
    }
    w.runFor(1);
    for (const b of w.bays) expect(b.controller.mode, `${b.id} ${b.title} ${b.controller.majorFault?.message ?? ''}`).toBe('RUN');
    expect(w.time).toBeCloseTo(1, 6);
  });

  it('every machine has a valid starter and sample project', () => {
    for (const def of Object.values(MACHINES)) {
      for (const p of [starterProject(def), sampleProject(def)]) {
        const res = new Controller().verify(p);
        expect(res.errors.map((e) => e.message), def.title).toEqual([]);
      }
    }
  });

  describe('restoring saved projects', () => {
    afterEach(() => vi.unstubAllGlobals());
    const stubStorage = (data: Record<string, string>) =>
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => data[k] ?? null,
        setItem: (k: string, v: string) => void (data[k] = v),
      });

    it('downloads and runs a saved project that verifies', () => {
      const p = sampleProject(MACHINES.traffic);
      const r = (p.programs[0].routines[0] as RLLRoutineDef).rungs;
      r.push({ ...r[r.length - 1], text: 'XIC Running OTE Saved_Flag ;' });
      p.tags = [...(p.tags ?? []), { name: 'Saved_Flag', dataType: 'BOOL' }];
      stubStorage({ 'logixsim.bay.bay3': JSON.stringify(p) });
      const b = new World({ restore: true }).bay('bay3')!;
      expect(b.dirty).toBe(false);
      expect(b.controller.mode).toBe('RUN');
      expect(b.controller.project?.tags?.some((t) => t.name === 'Saved_Flag')).toBe(true);
    });

    it('keeps a saved project that does not verify in the editor and runs the sample', () => {
      const p = sampleProject(MACHINES.traffic);
      const rungs = (p.programs[0].routines[0] as RLLRoutineDef).rungs;
      rungs[0] = { ...rungs[0], text: 'XIC Running TON T_Undefined_Tag 3500 0 ;' };
      stubStorage({ 'logixsim.bay.bay3': JSON.stringify(p) });
      const b = new World({ restore: true }).bay('bay3')!;
      expect(b.controller.mode).toBe('RUN');
      expect(b.dirty).toBe(true);
      expect((b.project.programs[0].routines[0] as RLLRoutineDef).rungs[0].text).toContain('T_Undefined_Tag');
      expect(JSON.stringify(b.controller.project)).not.toContain('T_Undefined_Tag');
    });
  });

  it('every layout kind is registered and bays face the aisle', () => {
    for (const b of BAY_LAYOUT) {
      expect(MACHINES[b.kind]).toBeDefined();
      const front = bayToWorld(b.placement, 0, 4.5);
      expect(Math.abs(front.z)).toBeLessThan(Math.abs(b.placement.z));
    }
  });
});
