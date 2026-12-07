/**
 * Server-rendered watch tables (no DOM) and the tag editor's drag sources.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bay } from '../../../sim/bay';
import { MACHINES } from '../../../sim/machines';
import { memoryStorage } from '../../../sim/saves';
import { TagEditor } from '../TagEditor';
import { WatchList } from '../WatchList';
import { verifyForBay } from '../hardware';
import { addRow, addTable, resetWatchCache, setActiveTable, setRowStyle, setWatch } from '../watch';
import type { WsApi } from '../wsTypes';

const place = { x: 0, z: 0, rotationY: 0 };
const noop = () => {};

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  resetWatchCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetWatchCache();
});

/** Bay 2 running BytronicsMc_1 for a moment (live values). */
function runningBay2() {
  const bay = new Bay('bay2', MACHINES.bytronic, place);
  bay.loadDefault(true);
  for (let i = 0; i < 200; i++) bay.tick();
  return bay;
}

/** Text cells of the watch row of `path`. */
function cells(html: string, path: string): string[] {
  const row = html.split('<tr').find((r) => r.includes(`data-key="r:${path.toLowerCase()}"`));
  if (!row) throw new Error(`no row ${path}`);
  return [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) =>
    m[1]
      .replace(/<option[^>]*>[^<]*<\/option>/g, (o) => (o.includes('selected') ? o : ''))
      .replace(/<[^>]+>/g, '')
      .trim(),
  );
}

describe('watch tables view', () => {
  it('tabs, live values in their style, types, descriptions, errors and forces', () => {
    const bay = runningBay2();
    setWatch('bay2', ['Running', 'Ring_Queue', 'Ring_Queue.ACC', 'OUT_VALUE', 'No_Such_Tag', 'Ring_Queue.Bogus']);
    setRowStyle('bay2', 3, 'hex');
    addTable('bay2', 'Motors');
    setActiveTable('bay2', 0);
    bay.controller.io.addForce('Local:1:I.Data.0', 1);
    addRow('bay2', 'Local:1:I.Data.0');

    const html = renderToStaticMarkup(<WatchList bay={bay} toast={noop} />);
    // one tab per table, the active one marked, with row counts
    expect(html).toMatch(/class="wt-tab on"[^>]*>Watch 1<span class="wt-tab-n">7<\/span>/);
    expect(html).toContain('>Motors<span class="wt-tab-n">0</span>');
    for (const h of ['Name', 'Value', 'Force', 'Style', 'Data Type', 'Description']) expect(html).toContain(`>${h}</th>`);

    const running = cells(html, 'Running');
    expect(running[1]).toMatch(/^[01]$/);
    expect(running[4]).toBe('BOOL');
    expect(html).toMatch(/data-key="r:running"[\s\S]*?class="ws-bool/);

    // a structure: no value, expandable, its integer members' style
    const rq = cells(html, 'Ring_Queue');
    expect(rq[1]).toBe('{…}');
    expect(rq[4]).toBe('COUNTER');
    expect(html).toMatch(/data-key="r:ring_queue"[\s\S]*?class="ws-exp"/);
    const acc = cells(html, 'Ring_Queue.ACC');
    expect(acc[1]).toMatch(/^-?\d+$/);
    expect(acc[3]).toBe('Decimal');
    expect(acc[4]).toBe('DINT');
    expect(acc[5]).toContain('Accumulated count');

    const out = cells(html, 'OUT_VALUE');
    expect(out[1]).toMatch(/^16#[0-9a-f]{4}(_[0-9a-f]{4})?$/);
    expect(out[3]).toBe('Hex');

    // unknown paths stay in the table, marked as errors with the reason
    const bad = cells(html, 'No_Such_Tag');
    expect(bad[1]).toBe('??');
    expect(bad[4]).toBe('?');
    expect(bad[5]).toMatch(/No_Such_Tag/);
    expect(html).toMatch(/class="wt-top wt-err"[^>]*data-key="r:no_such_tag"|data-key="r:no_such_tag"[^>]*class="[^"]*wt-err/);
    expect(cells(html, 'Ring_Queue.Bogus')[5]).toMatch(/not a member/);

    // a forced input: badge, highlighted force button, remove button
    const forced = cells(html, 'Local:1:I.Data.0');
    expect(forced[0]).toMatch(/^F/);
    expect(html).toMatch(/data-key="r:local:1:i.data.0"[\s\S]*?class="ws-mini forced" title="Force ON"/);
    expect(forced[2]).toContain('✕');

    // the add row
    expect(html).toContain('Add a tag: type a path');
  });

  it('nothing downloaded: values are dashes, types and descriptions still show', () => {
    const bay = new Bay('bay2', MACHINES.bytronic, place);
    setWatch('bay2', ['Ring_Queue.ACC', 'Nope']);
    const html = renderToStaticMarkup(<WatchList bay={bay} toast={noop} />);
    expect(cells(html, 'Ring_Queue.ACC').slice(1, 5)).toEqual(['—', '', 'Decimal', 'DINT']);
    expect(cells(html, 'Nope')[1]).toBe('??');
  });

  it('an empty table invites drops; compact mode shows the active table with a picker', () => {
    const bay = runningBay2();
    addTable('bay2', 'Empty one');
    expect(renderToStaticMarkup(<WatchList bay={bay} toast={noop} />)).toContain('Empty one is empty: drop tags here');

    setActiveTable('bay2', 0);
    const html = renderToStaticMarkup(<WatchList bay={bay} toast={noop} compact />);
    expect(html).toMatch(/<select[^>]*title="Watch table"/);
    expect(html).toContain('>Watch 1 (11)</option>');
    expect(html).toContain('>Empty one (0)</option>');
    expect(html).not.toContain('>Style</th>');
    expect(cells(html, 'Clear.ACC')[1]).toMatch(/^-?\d+$/);
  });
});

describe('tag editor drag sources', () => {
  it('name cells drag the watch path (Program:<name>. outside the first program)', () => {
    const bay = runningBay2();
    const p = structuredClone(bay.project);
    p.programs.push({ name: 'Aux', mainRoutine: 'Main', tags: [{ name: 'Aux_Tmr', dataType: 'TIMER' }], routines: [{ name: 'Main', type: 'RLL', rungs: [] }] });
    bay.edit(p);
    const api: WsApi = { bay, apply: noop, toast: noop, ask: noop, openRoutine: noop, openTags: noop, openModule: noop, openAoi: noop, addWatch: noop, verify: verifyForBay(bay) };
    const ctl = renderToStaticMarkup(<TagEditor api={api} scope={null} />);
    expect(ctl).toMatch(/<td class="name wt-drag-src" draggable="true" title="Ring_Queue - drag onto the Watch or a rung">/);
    const aux = renderToStaticMarkup(<TagEditor api={api} scope="Aux" />);
    expect(aux).toContain('title="Program:Aux.Aux_Tmr - drag onto the Watch or a rung"');
  });
});
