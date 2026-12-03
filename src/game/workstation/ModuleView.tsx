/**
 * Module Properties (read-only configuration): catalog, slot, description and
 * the module's field points with their alias tags and live values. A point
 * the machine is wired to but the project has no alias for shows "(no tag)"
 * with the device in the Description column; only a point nothing is wired to
 * is "spare". Live values show only while the controller runs a module of the
 * same catalog in the slot. Digital
 * points show their LED state and I/O forces; analog channels show the signal,
 * the channel configuration and the engineering value. Combination modules
 * (LX-E16DIO, LX-E4AI2AO) show their inputs and outputs in one view.
 */
import {
  ANALOG_RANGES,
  analogOutputFlagMember,
  catalogEntry,
  hasAnalogOutputs,
  isComboModule,
  modulePoints,
  scaleToEngineering,
  type AnalogChannelConfig,
  type CatalogEntry,
  type ModuleDef,
  type ModulePoint,
  type ProjectDef,
} from '../../plc';
import { aliasesByAddress } from '../../sim/rack';
import { liveSlot, readLive } from './live';
import { formatValue } from './operandInfo';
import { pointLabel, wiredPoints, type PointLabel, type WiredPoint } from './pointLabels';
import type { WsApi } from './wsTypes';

interface Section {
  dir: 'in' | 'out';
  signal: 'digital' | 'analog';
  points: ModulePoint[];
}

/** Module points grouped by direction and signal type, inputs first. */
function sections(slot: number, entry: CatalogEntry): Section[] {
  const out: Section[] = [];
  for (const p of modulePoints(slot, entry)) {
    let s = out.find((x) => x.dir === p.dir && x.signal === p.signal);
    if (!s) out.push((s = { dir: p.dir, signal: p.signal, points: [] }));
    s.points.push(p);
  }
  return out;
}

function sectionTitle(s: Section, slot: number): string {
  const n = s.points.length;
  const what = s.signal === 'digital' ? `${n} DC ${s.dir === 'in' ? 'input' : 'output'} point${n === 1 ? '' : 's'}` : `${n} analog ${s.dir === 'in' ? 'input' : 'output'} channel${n === 1 ? '' : 's'}`;
  return `${s.dir === 'in' ? 'Inputs' : 'Outputs'} - ${what} (Local:${slot}:${s.dir === 'in' ? 'I' : 'O'})`;
}

/** Configured channel of the editor project's module (when the controller has not bound it). */
function projectChannel(m: ModuleDef, entry: CatalogEntry, dir: 'in' | 'out', ch: number): AnalogChannelConfig | undefined {
  if (dir === 'in') return m.channels?.[ch];
  return entry.kind === 'AO' ? m.channels?.[ch] : m.outputChannels?.[ch];
}

/** Description of a tag (controller scope first, then program scope). */
function tagDescription(p: ProjectDef, name: string): string | undefined {
  const k = name.toLowerCase();
  const all = [...(p.tags ?? []), ...(p.programs ?? []).flatMap((pr) => pr.tags ?? [])];
  return all.find((t) => t.name.toLowerCase() === k)?.description;
}

/** Alias tag cell: the tag, "(no tag)" for a wired point the project does not alias, or "spare". */
function LabelCell({ label, path }: { label: PointLabel; path: string }) {
  if (label.kind === 'tag') return <>{label.tag}</>;
  if (label.kind === 'noTag')
    return (
      <span className="ws-notag" title={`${label.text}: ${label.device} is wired to ${path}, but the project has no alias tag for it`}>
        (no tag)
      </span>
    );
  return (
    <span className="ws-dim" title={`Nothing is wired to ${path}`}>
      spare
    </span>
  );
}

const fmtCfg = (cfg: AnalogChannelConfig | undefined) => (cfg ? `${cfg.range}, ${cfg.lowEng}..${cfg.highEng}${cfg.units ? ` ${cfg.units}` : ''}` : 'default (0-10V, 0..10)');

export function ModuleView({ api, slot }: { api: WsApi; slot: number }) {
  const { bay } = api;
  const p = bay.project;
  const m = p.modules?.find((x) => x.slot === slot);
  if (!m) return <div className="ws-empty-pane">No module in slot {slot}.</div>;
  const entry = catalogEntry(m.catalog);
  const c = bay.controller;
  const io = c.io;
  /** The controller runs a module of this catalog in this slot (live values and forces apply) */
  const f = liveSlot(c, m);
  const bound = !!f && !!entry;
  const program = p.programs[0]?.name ?? null;
  const forces = io.listForces();
  const forceOf = (path: string) => forces.find((x) => x.path.toLowerCase() === path.toLowerCase());
  // the editor project's alias tags; the bay's wiring applies when this slot holds the installed module
  const aliases = aliasesByAddress(p);
  const installed = bay.rack.modules.find((x) => x.slot === slot);
  /** This bay's rack has this module in this slot (else the project was made for other hardware) */
  const inRack = !!installed && installed.catalog.trim().toLowerCase() === m.catalog.trim().toLowerCase();
  const wired: ReadonlyMap<string, WiredPoint> = inRack ? wiredPoints(bay.def, bay.rack) : new Map();
  const desc = (path: string) => {
    const label = pointLabel(path, aliases, wired);
    const description = label.kind === 'spare' ? undefined : ((label.kind === 'tag' ? tagDescription(p, label.tag) : undefined) ?? label.device);
    return { label, description };
  };

  /** Why the module shows no live values: not in this bay's rack, a project the bay refuses, or not downloaded. */
  const noLiveHint = () => {
    if (!inRack)
      return `This bay's rack has ${installed ? `a ${installed.catalog}` : 'no module'} in slot ${slot}, not this ${m.catalog}: the project was made for other hardware and cannot be downloaded to this bay, so this module has no live values.`;
    if (bay.hardwareErrors(p).length)
      return 'The project was made for other hardware and cannot be downloaded to this bay (see the Errors pane), so this module shows no live values.';
    return c.project ? 'The downloaded project has no such module in this slot: download to see live values.' : 'Nothing downloaded: download the project to see live values.';
  };

  const force = (path: string, value: number | null) => {
    if (value === null) {
      io.removeForce(path);
      return;
    }
    const err = io.addForce(path, value, program ?? undefined);
    if (err) api.toast(err, 'err');
    else if (!io.forcesEnabled) api.toast('Force installed - enable forces in the toolbar to apply it', 'info');
  };

  const digitalRows = (s: Section) =>
    s.points.map((pt) => {
      const word = !bound ? 0 : s.dir === 'in' ? f!.inputs : f!.outputs;
      const on = ((word >>> pt.index) & 1) === 1;
      const d = desc(pt.path);
      const fc = forceOf(pt.path);
      return (
        <tr key={pt.path} className={fc ? 'forced' : ''}>
          <td className="center">{pt.index}</td>
          <td className="center">
            <span className={`ws-led ${on ? 'on' : ''} ${s.dir}`} title={on ? 'On (field)' : 'Off (field)'} />
          </td>
          <td className="mono">{pt.path}</td>
          <td className="name">
            <LabelCell label={d.label} path={pt.path} />
          </td>
          <td className="ws-dim" title={d.description}>
            {d.description}
          </td>
          <td className="force">
            {bound && c.project ? (
              <>
                <button className={`ws-mini${fc && fc.value ? ' forced' : ''}`} onClick={() => force(pt.path, 1)} title={`Force ${pt.path} on`}>
                  ON
                </button>
                <button className={`ws-mini${fc && !fc.value ? ' forced' : ''}`} onClick={() => force(pt.path, 0)} title={`Force ${pt.path} off`}>
                  OFF
                </button>
                {fc && (
                  <button className="ws-mini" onClick={() => force(pt.path, null)} title="Remove the force">
                    ✕
                  </button>
                )}
              </>
            ) : (
              <span className="ws-dim">-</span>
            )}
          </td>
        </tr>
      );
    });

  const analogRows = (s: Section) =>
    s.points.map((pt) => {
      const ch = pt.index;
      const cfg = (bound ? (s.dir === 'in' ? io.inputChannelConfig(slot, ch) : io.outputChannelConfig(slot, ch)) : undefined) ?? projectChannel(m, entry!, s.dir, ch);
      const sig = !bound ? undefined : s.dir === 'in' ? f!.analogIn[ch] : f!.analogOut[ch];
      const sc = cfg && sig !== undefined ? scaleToEngineering(cfg, sig) : undefined;
      // input: under / over range from the signal; output: the clamp flags the controller reports in the input tag
      let flag = '';
      if (s.dir === 'in' && sc) flag = sc.under ? 'under range' : sc.over ? 'over range' : '';
      else if (s.dir === 'out' && bound && entry && hasAnalogOutputs(entry.kind)) {
        const under = readLive(c, `Local:${slot}:I.${analogOutputFlagMember(entry.kind, ch, 'Underrange')}`);
        const over = readLive(c, `Local:${slot}:I.${analogOutputFlagMember(entry.kind, ch, 'Overrange')}`);
        flag = under ? 'clamped low' : over ? 'clamped high' : '';
      }
      const d = desc(pt.path);
      const unit = cfg ? ANALOG_RANGES[cfg.range]?.unit ?? '' : 'V';
      return (
        <tr key={pt.path}>
          <td className="center">{ch}</td>
          <td className="mono">{sig === undefined ? <span className="ws-dim">-</span> : `${sig.toFixed(2)} ${unit}`}</td>
          <td className="mono">{pt.path}</td>
          <td className="name">
            <LabelCell label={d.label} path={pt.path} />
          </td>
          <td className="ws-dim" title={d.description}>
            {d.description}
          </td>
          <td className="ws-dim" title={fmtCfg(cfg)}>
            {fmtCfg(cfg)}
          </td>
          <td className="val">
            {sc ? <b className="ws-val">{formatValue(Math.round(sc.value * 1000) / 1000)}</b> : <span className="ws-dim">-</span>}
            {flag && <span className="ws-range-flag"> {flag}</span>}
          </td>
        </tr>
      );
    });

  const secs = entry ? sections(slot, entry) : [];

  return (
    <div className="ws-tags">
      <div className="ws-ladder-bar">
        <span className="ws-bar-title">
          Module Properties - Slot {slot}: {m.catalog}
        </span>
        {entry?.embedded && <span className="ws-online-chip">embedded</span>}
        <span className="ws-hint">{entry?.description ?? 'Unknown catalog number'}</span>
      </div>
      <div className="ws-tag-scroll">
        <div className="ws-module-props">
          <div>
            <b>Name / description:</b> {m.name ?? ''} {m.description}
          </div>
          {entry && (
            <div>
              <b>Type:</b> {entry.description}
              {isComboModule(entry.kind) && (
                <span className="ws-dim">
                  {' '}
                  - combination module: {entry.inputCount} inputs and {entry.outputCount} outputs on one slot
                </span>
              )}
              {entry.embedded && <span className="ws-dim"> - built into the {p.controller.catalog ?? 'controller'}</span>}
            </div>
          )}
          <div>
            <b>Tags:</b> {entry?.inputType && <code>Local:{slot}:I</code>}
            {entry?.inputType && entry?.outputType && ', '}
            {entry?.outputType && <code>Local:{slot}:O</code>} <span className="ws-dim">(alias tags in Controller Tags point at these points)</span>
          </div>
          {!bound && (
            <div className="ws-dim" data-testid="module-no-live">
              {noLiveHint()}
            </div>
          )}
        </div>
        {!entry && <div className="ws-empty-pane">Unknown module catalog number '{m.catalog}'.</div>}
        {secs.map((s) => (
          <div key={`${s.dir}-${s.signal}`} className="ws-module-sec">
            <div className="ws-aoi-h">{sectionTitle(s, slot)}</div>
            <table className="ws-table">
              <thead>
                {s.signal === 'digital' ? (
                  <tr>
                    <th style={{ width: 44 }}>Point</th>
                    <th style={{ width: 50 }}>State</th>
                    <th style={{ width: 150 }}>Address</th>
                    <th style={{ width: 190 }}>Alias tag</th>
                    <th>Description</th>
                    <th style={{ width: 112 }}>Force</th>
                  </tr>
                ) : (
                  <tr>
                    <th style={{ width: 44 }}>Ch</th>
                    <th style={{ width: 80 }}>Signal</th>
                    <th style={{ width: 150 }}>Address</th>
                    <th style={{ width: 160 }}>Alias tag</th>
                    <th>Description</th>
                    <th style={{ width: 170 }}>Range / scaling</th>
                    <th style={{ width: 150 }}>Value</th>
                  </tr>
                )}
              </thead>
              <tbody>{s.signal === 'digital' ? digitalRows(s) : analogRows(s)}</tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}
