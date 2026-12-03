/**
 * Labels of field I/O points (module view and tablet): the project's alias
 * tag, "<device> (no tag)" for a wired point it does not alias, "spare" only
 * where nothing is wired. Consistent with bay 2's station signs.
 */
import { describe, expect, it } from 'vitest';
import { modulePoints } from '../../../plc';
import { STATION_SIGNS, signLines } from '../../machines/bytronic/rig';
import { MACHINES } from '../../../sim/machines';
import { bytronicDef } from '../../../sim/machines/bytronic';
import { EMBEDDED_AIO, EMBEDDED_DIO, bytronicsMc1Project } from '../../../sim/projects/bytronicsMc1';
import { aliasesByAddress, rackLayout, sampleProject } from '../../../sim/rack';
import { pointLabel, wiredPoints } from '../pointLabels';

const rack = rackLayout(bytronicDef);
const wired = wiredPoints(bytronicDef, rack);

describe('wiredPoints', () => {
  it("bay 2: the machine's points on the embedded I/O (Local:1 digital, Local:2 analog)", () => {
    expect(wired.size).toBe(13 + 9 + 1);
    expect(wired.get('local:1:i.data.9')).toEqual({ address: 'Local:1:I.Data.9', device: 'Sort solenoid returned', ioTag: 'Sort_Sol_Return' });
    expect(wired.get('local:1:o.data.6')).toMatchObject({ address: 'Local:1:O.Data.6', ioTag: 'Stack_Green' });
    expect(wired.get('local:2:i.ch0data')).toMatchObject({ device: 'Gauging head', ioTag: 'Gauge_Head' });
    expect(wired.has('local:1:i.data.13')).toBe(false);
  });

  it('a standard bay: inputs on slot 1, outputs on slot 2, analog on slots 5 and 6', () => {
    const def = MACHINES.batchTank;
    const w = wiredPoints(def, rackLayout(def));
    expect([...w.values()].every((p) => /^Local:(1:I\.Data|2:O\.Data|5:I\.Ch|6:O\.Ch)/.test(p.address))).toBe(true);
    expect(w.size).toBe(def.io.inputs.length + def.io.outputs.length + (def.io.analogIn?.length ?? 0) + (def.io.analogOut?.length ?? 0));
  });
});

describe('pointLabel', () => {
  const mc1 = aliasesByAddress(bytronicsMc1Project());

  it('BytronicsMc_1: its own tags; wired points it has no tag for are "(no tag)"; the rest is spare', () => {
    expect(pointLabel('Local:1:I.Data.0', mc1, wired)).toEqual({ kind: 'tag', text: 'CHAIN_PEG_DETECT', tag: 'CHAIN_PEG_DETECT', device: 'Chain peg detect (inductive, metal pegs only)' });
    expect(pointLabel('local:1:o.data.4', mc1, wired)).toMatchObject({ kind: 'tag', tag: 'BELT_CONVEYOR' });
    expect(pointLabel('Local:1:I.Data.9', mc1, wired)).toEqual({ kind: 'noTag', text: 'Sort solenoid returned (no tag)', device: 'Sort solenoid returned' });
    expect(pointLabel('Local:1:O.Data.6', mc1, wired)).toEqual({ kind: 'noTag', text: 'Stack light green (no tag)', device: 'Stack light green' });
    expect(pointLabel('Local:2:I.Ch0Data', mc1, wired)).toMatchObject({ kind: 'noTag', text: 'Gauging head (no tag)' });
    expect(pointLabel('Local:1:I.Data.15', mc1, wired)).toEqual({ kind: 'spare', text: 'spare' });
    expect(pointLabel('Local:2:O.Ch1Data', mc1, wired)).toEqual({ kind: 'spare', text: 'spare' });
  });

  it("no label names a machine I/O sheet tag that BytronicsMc_1 does not have", () => {
    const p = bytronicsMc1Project();
    const names = new Set(p.tags!.map((t) => t.name));
    const points = [...modulePoints(1, EMBEDDED_DIO), ...modulePoints(2, EMBEDDED_AIO)];
    const labels = points.map((pt) => pointLabel(pt.path, mc1, wired));
    for (const l of labels) if (l.kind === 'tag') expect(names.has(l.tag)).toBe(true);
    const texts = labels.map((l) => l.text);
    for (const name of ['Sort_Sol_Return', 'Reject_Sol_Return', 'Gauge_Area_Detect', 'E_Stop', 'Gauge_Head_Sol', 'Stack_Green', 'Stack_Amber', 'Stack_Red', 'Gauge_Head'])
      expect(texts).not.toContain(name);
    // every wired point is either tagged or "(no tag)"; spare only where nothing is wired
    for (const pt of points) expect(pointLabel(pt.path, mc1, wired).kind === 'spare').toBe(!wired.has(pt.path.toLowerCase()));
    expect(labels.filter((l) => l.kind === 'tag')).toHaveLength(14);
    expect(labels.filter((l) => l.kind === 'noTag')).toHaveLength(23 - 14);
  });

  it('the Lab 10 sample aliases every wired point; a trainee alias is shown', () => {
    const lab = aliasesByAddress(sampleProject(bytronicDef));
    for (const w of wired.values()) expect(pointLabel(w.address, lab, wired)).toMatchObject({ kind: 'tag', tag: w.ioTag });
    const p = bytronicsMc1Project();
    p.tags!.push({ name: 'My_Sort_Home', dataType: 'BOOL', alias: 'Local:1:I.Data.9' });
    expect(pointLabel('Local:1:I.Data.9', aliasesByAddress(p), wired)).toMatchObject({ kind: 'tag', tag: 'My_Sort_Home', device: 'Sort solenoid returned' });
    // a tag on an unwired point is still its tag
    p.tags!.push({ name: 'Spare_In', dataType: 'BOOL', alias: 'Local:1:I.Data.15' });
    expect(pointLabel('Local:1:I.Data.15', aliasesByAddress(p), wired)).toEqual({ kind: 'tag', text: 'Spare_In', tag: 'Spare_In' });
  });

  it('marks the same points "(no tag)" as the 3D station signs', () => {
    const signNoTag = STATION_SIGNS.flatMap((sg) => signLines(sg, mc1))
      .filter((l) => l.noTag)
      .map((l) => l.addr!.toLowerCase());
    expect(signNoTag.length).toBeGreaterThan(0);
    for (const addr of signNoTag) expect(pointLabel(addr, mc1, wired).kind).toBe('noTag');
    const signTagged = STATION_SIGNS.flatMap((sg) => signLines(sg, mc1)).filter((l) => l.addr && !l.noTag);
    for (const l of signTagged) expect(pointLabel(l.addr!, mc1, wired)).toMatchObject({ kind: 'tag', tag: l.text });
  });
});
