/**
 * Server-rendered workstation panes (no DOM): the AOI viewer with malformed
 * definitions, the module view's labels and hints and the organizer's LED
 * strips.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AOIDef } from '../../../plc';
import { Bay } from '../../../sim/bay';
import { MACHINES } from '../../../sim/machines';
import { bytronicsMc1Project } from '../../../sim/projects/bytronicsMc1';
import { SaveStore, memoryStorage } from '../../../sim/saves';
import { sampleProject } from '../../../sim/rack';
import { AoiView } from '../AoiView';
import { ModuleView } from '../ModuleView';
import { Organizer } from '../Organizer';
import { aoiDisplay, aoiExternalAccess, aoiTypeText, aoiUsage } from '../aoiInfo';
import { openSaveInBay } from '../saveActions';
import { verifyForBay } from '../hardware';
import type { WsApi } from '../wsTypes';

const place = { x: 0, z: 0, rotationY: 0 };
const noop = () => {};

function apiFor(bay: Bay): WsApi {
  return {
    bay,
    apply: noop,
    toast: noop,
    ask: noop,
    openRoutine: noop,
    openTags: noop,
    openModule: noop,
    openAoi: noop,
    addWatch: noop,
    verify: verifyForBay(bay),
  };
}

/** A bay 2 with `project` opened from a save file, as the Open dialog does. */
function bay2With(project: ReturnType<typeof bytronicsMc1Project>) {
  const bay = new Bay('bay2', MACHINES.bytronic, place);
  bay.loadDefault(true);
  const store = new SaveStore('bay2', MACHINES.bytronic, { storage: memoryStorage() });
  const r = store.importJson(JSON.stringify(project));
  if (!r.ok) throw new Error(r.error);
  openSaveInBay(bay, store, r.save.id);
  return { bay, verifyErrors: r.verifyErrors };
}

describe('AOI viewer', () => {
  it('a non-string external access is a verify error, and the viewer shows it as —', () => {
    const p = bytronicsMc1Project();
    (p.addOnInstructions![0].parameters[2] as { externalAccess?: unknown }).externalAccess = 5;
    const { bay, verifyErrors } = bay2With(p);
    expect(verifyErrors.map((e) => e.message)).toContain(
      "Add-On Instruction 'DT1': parameter 'CO_RAW' has invalid external access '5' ('Read/Write', 'Read Only', 'None')",
    );
    expect(aoiExternalAccess({ externalAccess: 5 })).toBe('—');
    const html = renderToStaticMarkup(<AoiView api={apiFor(bay)} name="DT1" />);
    expect(html).toContain('CO_RAW');
    expect(html).toContain('has invalid external access');
  });

  it('every malformed part the AOI verify reports still renders (left empty or left out)', () => {
    const p = bytronicsMc1Project();
    const a = p.addOnInstructions![0] as unknown as Record<string, unknown>;
    a.description = { x: 1 };
    a.parameters = [null, 5, { name: 7, dataType: { t: 1 }, usage: ['In'], externalAccess: {} }, ...(a.parameters as unknown[])];
    a.localTags = [{ name: 'L', dataType: 'REAL', dims: 'x' }, null];
    a.routines = [{ name: 'Logic', type: 'FBD', blocks: 'not a list', text: 5 }, null];
    const other = p.addOnInstructions![1] as unknown as Record<string, unknown>;
    other.parameters = 5;
    other.localTags = [null, { name: 'X', dataType: 7 }];
    const { bay, verifyErrors } = bay2With(p);
    expect(verifyErrors.length).toBeGreaterThan(0);
    const d = aoiDisplay(p.addOnInstructions![0]);
    expect(d.description).toBe('');
    expect(d.parameters[0]).toEqual({ name: '7', dataType: '', usage: '', required: false, visible: false, externalAccess: '—', description: '' });
    expect(d.parameters.map((x) => x.name)).toContain('CO_RAW');
    expect(d.localTags).toEqual([{ name: 'L', type: 'REAL', externalAccess: '—', description: '' }]);
    expect(d.routines).toEqual([{ name: 'Logic', type: 'FBD', blocks: null, text: '5' }]);
    expect(aoiTypeText({ dataType: 'REAL', dims: [1000] })).toBe('REAL[1000]');
    expect(() => aoiUsage(p, 'DT1')).not.toThrow();
    for (const def of p.addOnInstructions as AOIDef[]) expect(() => renderToStaticMarkup(<AoiView api={apiFor(bay)} name={def.name} />)).not.toThrow();
  });
});

/** The table row of `address` in a module view, as text cells. */
function rowCells(html: string, address: string): string[] {
  const row = html.split('<tr').find((r) => r.includes(`>${address}<`));
  if (!row) throw new Error(`no row ${address}`);
  return [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
}

/** Bay 2 running BytronicsMc_1 for a moment (live inputs). */
function runningBay2() {
  const bay = new Bay('bay2', MACHINES.bytronic, place);
  bay.loadDefault(true);
  for (let i = 0; i < 200; i++) bay.tick();
  return bay;
}

describe('module view', () => {
  it('an analog channel without a tag shows the wired device in its Description column', () => {
    const bay = runningBay2();
    const html = renderToStaticMarkup(<ModuleView api={apiFor(bay)} slot={2} />);
    expect(html).toContain('<th>Description</th>');
    const ch0 = rowCells(html, 'Local:2:I.Ch0Data');
    expect(ch0[3]).toBe('(no tag)');
    expect(ch0[4]).toBe('Gauging head');
    // nothing is wired to the analog outputs: spare, no device
    expect(rowCells(html, 'Local:2:O.Ch0Data').slice(3, 5)).toEqual(['spare', '']);
    // the digital rows keep their Description column
    const in9 = rowCells(renderToStaticMarkup(<ModuleView api={apiFor(bay)} slot={1} />), 'Local:1:I.Data.9');
    expect(in9[3]).toBe('(no tag)');
    expect(in9[4]).not.toBe('');
  });

  it('a project for other hardware: the hint says the module is not in this rack (download is refused), not "download"', () => {
    const bay = runningBay2();
    bay.edit(sampleProject(MACHINES.threeMotor));
    expect(bay.hardwareErrors().length).toBeGreaterThan(0);
    const installed = bay.rack.modules.find((m) => m.slot === 1)!;
    const html = renderToStaticMarkup(<ModuleView api={apiFor(bay)} slot={1} />);
    expect(html).toContain(
      `This bay&#x27;s rack has a ${installed.catalog} in slot 1, not this LX-IQ16: the project was made for other hardware and cannot be downloaded to this bay, so this module has no live values.`,
    );
    expect(html).not.toContain('download to see live values');
    // no live LEDs from the module that is really in the slot
    expect(html).not.toContain('ws-led on');
    // a slot this rack does not have at all
    const empty = Math.max(...bay.rack.modules.map((m) => m.slot)) + 1;
    const p = sampleProject(MACHINES.threeMotor);
    p.modules = [...(p.modules ?? []), { slot: empty, catalog: 'LX-IQ16' }];
    bay.edit(p);
    expect(renderToStaticMarkup(<ModuleView api={apiFor(bay)} slot={empty} />)).toContain(`This bay&#x27;s rack has no module in slot ${empty}, not this LX-IQ16`);
  });

  it('a module of this rack: live values, or "nothing downloaded" before a download', () => {
    const bay = runningBay2();
    const live = renderToStaticMarkup(<ModuleView api={apiFor(bay)} slot={1} />);
    expect(live).not.toContain('data-testid="module-no-live"');
    expect(live).toContain('ws-led on');
    const fresh = new Bay('bay2', MACHINES.bytronic, place);
    expect(renderToStaticMarkup(<ModuleView api={apiFor(fresh)} slot={1} />)).toContain('Nothing downloaded: download the project to see live values.');
  });
});

describe('organizer LED strips', () => {
  const strip = (html: string, id: string) => {
    const m = html.match(new RegExp(`<div class="([^"]*)" title="([^"]*)" data-testid="${id}">([\\s\\S]*?)</div>`));
    if (!m) throw new Error(`no strip ${id}`);
    return { cls: m[1], title: m[2], bits: [...m[3].matchAll(/<span class="(on)?"/g)].map((x) => (x[1] ? '1' : '0')).join('') };
  };

  it('live while the controller runs that module; dimmed and off for a module of other hardware in the slot', () => {
    const bay = runningBay2();
    const live = strip(renderToStaticMarkup(<Organizer api={apiFor(bay)} active={null} />), 'leds-1-in');
    expect(live.cls).not.toContain('nolive');
    expect(live.bits).toContain('1');

    bay.edit(sampleProject(MACHINES.threeMotor));
    const html = renderToStaticMarkup(<Organizer api={apiFor(bay)} active={null} />);
    const s1 = strip(html, 'leds-1-in');
    expect(s1.cls).toContain('nolive');
    expect(s1.bits).toBe('0'.repeat(16));
    expect(s1.title).toBe('No live values: the controller does not run a LX-IQ16 in slot 1');
    expect(strip(html, 'leds-2-out').cls).toContain('nolive');
  });
});
