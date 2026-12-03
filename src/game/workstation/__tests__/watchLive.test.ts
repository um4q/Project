import { describe, expect, it } from 'vitest';
import { Controller, countElements, ladderProject, parseRung } from '../../../plc';
import { MACHINES } from '../../../sim/machines';
import { sampleProject } from '../../../sim/rack';
import { layoutRung } from '../ladderLayout';
import { readLive, writeLive, existsLive } from '../live';
import { describeOperand } from '../operandInfo';
import { addWatch, getWatch, removeWatch, setWatch, DEFAULT_WATCH } from '../watch';
import { BAY_LAYOUT } from '../../../sim/world';
import { defaultPreset } from '../../../sim/presets';
import { bytronicsMc1Project } from '../../../sim/projects/bytronicsMc1';

describe('watch lists', () => {
  it('adds without duplicates (case-insensitive) and removes', () => {
    setWatch('t1', []);
    expect(addWatch('t1', ' Running ')).toBe(true);
    expect(addWatch('t1', 'running')).toBe(false);
    expect(addWatch('t1', '')).toBe(false);
    expect(addWatch('t1', 'Sort_Tmr.ACC')).toBe(true);
    expect(getWatch('t1')).toEqual(['Running', 'Sort_Tmr.ACC']);
    removeWatch('t1', 'RUNNING');
    expect(getWatch('t1')).toEqual(['Sort_Tmr.ACC']);
    // lists are per bay
    expect(getWatch('t2')).toEqual([]);
  });
});

describe('default watch lists', () => {
  it("every bay starts with a watch list whose paths all read from the bay's running default project", () => {
    for (const b of BAY_LAYOUT) {
      const list = getWatch(b.id);
      expect(list, b.id).toEqual(DEFAULT_WATCH[b.kind]);
      expect(list.length).toBeGreaterThan(0);
      const c = new Controller();
      const res = c.download(defaultPreset(MACHINES[b.kind]).project());
      expect(res.errors.map((e) => e.message), b.id).toEqual([]);
      for (const path of list) expect(readLive(c, path), `${b.id} ${path}`).not.toBeUndefined();
    }
  });

  it('the bytronic watch list reads the BytronicsMc_1 tags', () => {
    const c = new Controller();
    expect(c.download(bytronicsMc1Project()).ok).toBe(true);
    for (const path of DEFAULT_WATCH.bytronic) expect(readLive(c, path), path).not.toBeUndefined();
  });
});

describe('live reads', () => {
  it('reads, writes and tolerates bad paths', () => {
    const c = new Controller();
    expect(readLive(c, 'A')).toBeUndefined();
    expect(writeLive(c, 'A', 1)).toMatch(/Download/);
    const res = c.download(
      ladderProject({
        tags: [
          { name: 'A', dataType: 'BOOL' },
          { name: 'N', dataType: 'DINT' },
          { name: 'T', dataType: 'TIMER' },
        ],
        rungs: ['XIC A TON T 500 0 ;'],
      }),
    );
    expect(res.ok).toBe(true);
    expect(readLive(c, 'N')).toBe(0);
    expect(writeLive(c, 'N', 42)).toBeNull();
    expect(readLive(c, 'n')).toBe(42);
    expect(readLive(c, 'T.PRE')).toBe(500);
    // structures are not atomic, unknown tags fail quietly (and stay cached as failed)
    expect(readLive(c, 'T')).toBeUndefined();
    expect(readLive(c, 'Nope')).toBeUndefined();
    expect(readLive(c, 'Nope')).toBeUndefined();
    expect(existsLive(c, 'T')).toBe(true);
    expect(existsLive(c, 'Nope')).toBe(false);
    expect(writeLive(c, 'Nope', 1)).not.toBeNull();
  });
});

describe('machine sample programs', () => {
  for (const def of Object.values(MACHINES)) {
    it(`${def.title}: every rung lays out with the controller's element ids and described operands`, () => {
      const p = sampleProject(def);
      let rungs = 0;
      let described = 0;
      for (const prog of p.programs) {
        for (const r of prog.routines) {
          if (r.type !== 'RLL') continue;
          for (const rd of r.rungs) {
            const rung = parseRung(rd.text);
            const l = layoutRung(rung, (op) => describeOperand(p, prog.name, op), 600);
            expect(l.count).toBe(countElements(rung.elements));
            expect(l.width).toBeGreaterThanOrEqual(600);
            expect(l.height).toBeGreaterThan(0);
            for (const it of l.items) {
              expect(Number.isFinite(it.x) && Number.isFinite(it.y)).toBe(true);
              if (it.descLines.length) described++;
            }
            rungs++;
          }
        }
      }
      expect(rungs).toBeGreaterThan(0);
      // the I/O aliases and sample tags carry descriptions
      expect(described).toBeGreaterThan(0);
      // and the sample verifies
      expect(new Controller().verify(p).errors).toEqual([]);
    });
  }
});
