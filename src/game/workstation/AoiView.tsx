/**
 * Add-On Instruction Definition (read-only): description and revision, the
 * parameters and local tags, the routines with their stored block chain, and
 * where the project uses the instruction. LogixSim keeps AOI definitions with
 * the project but does not execute them.
 */
import { useMemo } from 'react';
import { aoiDisplay, aoiUsage, findAoi } from './aoiInfo';
import type { WsApi } from './wsTypes';

const yesNo = (v: boolean) => (v ? 'Yes' : '');

export function AoiView({ api, name }: { api: WsApi; name: string }) {
  const p = api.bay.project;
  const def = findAoi(p, name);
  const usage = useMemo(() => aoiUsage(p, name), [p, name]);
  // the definition as text: a malformed part (a verify error) shows empty instead of breaking the view
  const aoi = useMemo(() => (def ? aoiDisplay(def) : null), [def]);
  const errors = api.verify.errors.filter((e) => e.aoi && e.aoi.toLowerCase() === name.toLowerCase());
  if (!aoi) return <div className="ws-empty-pane">There is no Add-On Instruction '{name}' in this project.</div>;
  const params = aoi.parameters;
  const locals = aoi.localTags;
  const routines = aoi.routines;

  return (
    <div className="ws-tags ws-aoi">
      <div className="ws-ladder-bar">
        <span className="ws-bar-title">Add-On Instruction Definition - {aoi.name}</span>
        <span className="ws-online-chip" title="Add-On Instruction definitions are shown, not edited, in this version">
          read-only
        </span>
        <span className="ws-flex" />
        <span className="ws-hint">
          {params.length} parameter(s), {locals.length} local tag(s), {routines.length} routine(s)
        </span>
      </div>
      <div className="ws-tag-scroll">
        <div className="ws-module-props">
          <div>
            <b>Name:</b> <code>{aoi.name}</code>
          </div>
          <div>
            <b>Description:</b> {aoi.description || <span className="ws-dim">none</span>}
          </div>
          <div>
            <b>Revision:</b> {aoi.revision || <span className="ws-dim">not set</span>}
          </div>
        </div>

        <div className="ws-aoi-note">
          <b>Not executed in LogixSim.</b> The function block logic of this instruction is kept with the project (save files, export, download and
          upload) exactly as it was, but LogixSim does not run it. Calling {aoi.name} in a rung, or using it as a tag data type, is a verify error.
        </div>

        <div className={`ws-aoi-usage ${usage.calls.length || usage.typeUses.length ? 'used' : 'unused'}`} data-testid="aoi-usage">
          {usage.calls.length === 0 ? (
            <div>✓ No rung in this project calls {aoi.name}.</div>
          ) : (
            <>
              <div>
                ✖ {usage.calls.length} {usage.calls.length === 1 ? 'place calls' : 'places call'} {aoi.name} - the project cannot be downloaded until they are removed:
              </div>
              <ul>
                {usage.calls.map((c, i) => (
                  <li key={i}>
                    <button className="ws-link" onClick={() => api.openRoutine(c.program, c.routine, c.rung)}>
                      {c.program} / {c.routine} / {c.rung !== undefined ? `Rung ${c.rung}` : `Line ${c.line}`}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {usage.typeUses.length > 0 && (
            <>
              <div>Used as a data type by:</div>
              <ul>
                {usage.typeUses.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </>
          )}
        </div>

        {errors.length > 0 && (
          <div className="ws-aoi-errors">
            {errors.map((e, i) => (
              <div key={i} className="ws-inline-err">
                {e.message}
              </div>
            ))}
          </div>
        )}

        <div className="ws-aoi-h">Parameters ({params.length})</div>
        <table className="ws-table">
          <thead>
            <tr>
              <th style={{ width: 130 }}>Name</th>
              <th style={{ width: 110 }}>Data Type</th>
              <th style={{ width: 70 }}>Usage</th>
              <th style={{ width: 64 }}>Required</th>
              <th style={{ width: 56 }}>Visible</th>
              <th style={{ width: 96 }}>External Access</th>
              <th>Description</th>
            </tr>
          </thead>
          <tbody>
            {params.map((prm, i) => (
              <tr key={i}>
                <td className="name">{prm.name}</td>
                <td className="type">{prm.dataType}</td>
                <td>{prm.usage}</td>
                <td className="center">{yesNo(prm.required)}</td>
                <td className="center">{yesNo(prm.visible)}</td>
                <td className={prm.externalAccess === '—' ? 'ws-dim center' : ''}>{prm.externalAccess}</td>
                <td className="ws-dim" title={prm.description}>
                  {prm.description}
                </td>
              </tr>
            ))}
            {!params.length && (
              <tr>
                <td colSpan={7} className="ws-dim center">
                  No parameters
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <div className="ws-aoi-h">Local Tags ({locals.length})</div>
        <table className="ws-table">
          <thead>
            <tr>
              <th style={{ width: 130 }}>Name</th>
              <th style={{ width: 150 }}>Data Type</th>
              <th style={{ width: 96 }}>External Access</th>
              <th>Description</th>
            </tr>
          </thead>
          <tbody>
            {locals.map((l, i) => (
              <tr key={i}>
                <td className="name">{l.name}</td>
                <td className="type">{l.type}</td>
                <td className={l.externalAccess === '—' ? 'ws-dim center' : ''}>{l.externalAccess}</td>
                <td className="ws-dim" title={l.description}>
                  {l.description}
                </td>
              </tr>
            ))}
            {!locals.length && (
              <tr>
                <td colSpan={4} className="ws-dim center">
                  No local tags
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <div className="ws-aoi-h">Routines ({routines.length})</div>
        {routines.map((r, i) => (
          <div key={i} className="ws-aoi-routine">
            <div className="ws-aoi-routine-head">
              <b>{r.name}</b> <span className="ws-badge">{r.type}</span>
              {r.blocks && <span className="ws-dim"> {r.blocks.length} block(s), in execution order</span>}
            </div>
            {r.blocks && r.blocks.length > 0 && (
              <ol className="ws-aoi-blocks">
                {r.blocks.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ol>
            )}
            {r.text && <pre className="ws-aoi-text">{r.text}</pre>}
            {!r.blocks?.length && !r.text && <div className="ws-dim ws-aoi-empty">No logic stored</div>}
          </div>
        ))}
        {!routines.length && <div className="ws-dim ws-aoi-empty">No routines</div>}
      </div>
    </div>
  );
}
