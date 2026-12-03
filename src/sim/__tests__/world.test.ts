import { describe, it, expect } from 'vitest';
import { World, BAY_LAYOUT, bayToWorld } from '../world';
import { MACHINES } from '../machines';
import { sampleProject, starterProject } from '../rack';
import { Controller } from '../../plc';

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

  it('every layout kind is registered and bays face the aisle', () => {
    for (const b of BAY_LAYOUT) {
      expect(MACHINES[b.kind]).toBeDefined();
      const front = bayToWorld(b.placement, 0, 4.5);
      expect(Math.abs(front.z)).toBeLessThan(Math.abs(b.placement.z));
    }
  });
});
