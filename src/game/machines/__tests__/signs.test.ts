/**
 * Bay 2's station signs print the tag the bay's project uses for each wired
 * point, so a trainee never reads a tag name the program does not have.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectDef } from '../../../plc';
import { bytronicDef } from '../../../sim/machines/bytronic';
import { bytronicsMc1Project } from '../../../sim/projects/bytronicsMc1';
import { aliasesByAddress, sampleProject } from '../../../sim/rack';
import { STATION_SIGNS, signLines, type SignLine } from '../bytronic/rig';

const linesFor = (p: ProjectDef): SignLine[] => STATION_SIGNS.flatMap((sg) => signLines(sg, aliasesByAddress(p)));
const ioLines = (p: ProjectDef) => linesFor(p).filter((l) => l.addr);

/** Every tag printed on a sign exists in the project and is the alias of the address printed next to it. */
function expectTagsExist(p: ProjectDef): void {
  for (const l of ioLines(p).filter((x) => !x.noTag)) {
    const tag = p.tags!.find((t) => t.name === l.text);
    expect(tag, l.text).toBeDefined();
    expect(tag!.alias!.toLowerCase()).toBe(l.addr!.toLowerCase());
  }
}

describe('Bytronic station signs', () => {
  it('BytronicsMc_1: its own tag names; points it has no tag for are marked (no tag)', () => {
    const p = bytronicsMc1Project();
    expectTagsExist(p);
    const named = ioLines(p).filter((l) => !l.noTag).map((l) => `${l.text} ${l.addr}`);
    expect(named.sort()).toEqual(
      [
        'CHAIN_PEG_DETECT Local:1:I.Data.0',
        'SORT_AREA_DETECT Local:1:I.Data.1',
        'ASSEMBLY_HOPPER_FULL Local:1:I.Data.2',
        'RING_ASSEMBLED Local:1:I.Data.3',
        'ASSEMBLY_DETECT Local:1:I.Data.4',
        'REJECT_AREA_DETECT Local:1:I.Data.5',
        'BELT_PEG_DETECT Local:1:I.Data.8',
        'CHAIN_CONVEYOR Local:1:O.Data.0',
        'SORTING_SOLENOID Local:1:O.Data.1',
        'RING_DISPENSING_SOLENOID Local:1:O.Data.2',
        'REJECT_SOLENOID Local:1:O.Data.3',
        'BELT_CONVEYOR Local:1:O.Data.4',
      ].sort(),
    );
    const unnamed = ioLines(p).filter((l) => l.noTag).map((l) => `${l.text} ${l.addr}`);
    expect(unnamed.sort()).toEqual(
      [
        'Sort return (no tag) Local:1:I.Data.9',
        'Reject return (no tag) Local:1:I.Data.10',
        'Gauge sensor (no tag) Local:1:I.Data.11',
        'Gauge solenoid (no tag) Local:1:O.Data.5',
        'Gauge head (no tag) Local:2:I.Ch0Data',
      ].sort(),
    );
    // nothing on a sign names a tag BytronicsMc_1 does not have
    for (const l of ioLines(p)) if (!l.noTag) expect(p.tags!.some((t) => t.name === l.text)).toBe(true);
    for (const name of ['Sort_Sol_Return', 'Reject_Sol_Return', 'Gauge_Area_Detect', 'Gauge_Head_Sol', 'Gauge_Head'])
      expect(linesFor(p).some((l) => l.text === name)).toBe(false);
  });

  it('the Lab 10 sample (all I/O aliased): every wired point shows its tag', () => {
    const p = sampleProject(bytronicDef);
    expectTagsExist(p);
    expect(ioLines(p).filter((l) => l.noTag)).toEqual([]);
    expect(ioLines(p).map((l) => l.text)).toContain('Reject_Sol_Return');
  });

  it("a trainee's own alias name is printed", () => {
    const p = bytronicsMc1Project();
    p.tags!.push({ name: 'My_Reject_Return', dataType: 'BOOL', alias: 'local:1:i.data.10' });
    expect(ioLines(p).find((l) => l.addr === 'Local:1:I.Data.10')).toMatchObject({ text: 'My_Reject_Return' });
    expectTagsExist(p);
  });

  it('notes are printed as they are', () => {
    const notes = linesFor(bytronicsMc1Project()).filter((l) => !l.addr);
    expect(notes.map((l) => l.text)).toContain('0-5 V = 30-35 mm');
    expect(notes.every((l) => !l.noTag)).toBe(true);
  });
});
