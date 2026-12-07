/**
 * Tag Editor: Name / Alias For / Data Type / Description / Value with live
 * values (BOOLs toggle on click, numbers edit inline), expandable structures
 * and arrays, add and delete tags. Edits go to the editor project (dirty).
 * Name cells are tag drag sources (DND_TAG, e.g. onto the watch or a rung).
 */
import { useState } from 'react';
import type { TagDef } from '../../plc';
import { childPaths, formatValue, isAtomicType, parseValueInput, typeText } from './operandInfo';
import { addTag, deleteTag, parseDims, scopeTags, updateTag } from './projectEdit';
import { readLive, writeLive } from './live';
import { startTagDrag } from './tagDrag';
import { scopedPath } from './watchInfo';
import type { WsApi } from './wsTypes';
import './watch.css';

const BASE_TYPES = ['BOOL', 'SINT', 'INT', 'DINT', 'REAL', 'TIMER', 'COUNTER', 'CONTROL', 'FBD_TIMER', 'FBD_COUNTER'];

interface Props {
  api: WsApi;
  scope: string | null;
}

export function TagEditor({ api, scope }: Props) {
  const { bay } = api;
  const project = bay.project;
  const tags = scopeTags(project, scope);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [editCell, setEditCell] = useState<{ key: string; text: string } | null>(null);
  const [draft, setDraft] = useState({ name: '', alias: '', dataType: 'BOOL', dims: '', description: '' });
  const [draftErr, setDraftErr] = useState<string | null>(null);
  const types = [...BASE_TYPES, ...(project.dataTypes ?? []).map((d) => d.name)];
  const c = bay.controller;
  const program = scope ?? project.programs[0]?.name ?? null;
  const downloaded = !!c.project;

  /** Watch / drag path of a tag or member path of this scope (`Program:<name>.` outside the first program). */
  const watchPathOf = (inner: string) => scopedPath(project, scope, inner);
  const dragProps = (inner: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => startTagDrag(e.dataTransfer, watchPathOf(inner)),
    title: `${watchPathOf(inner)} - drag onto the Watch or a rung`,
  });

  const toggleOpen = (k: string) => {
    const n = new Set(open);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    setOpen(n);
  };

  const applyPatch = (name: string, patch: Partial<TagDef>) => {
    const r = updateTag(project, scope, name, patch);
    if (r.error) api.toast(r.error, 'err');
    else api.apply(r.project!);
  };

  const submitDraft = () => {
    const d = parseDims(draft.dims);
    if (d.error) {
      setDraftErr(d.error);
      return;
    }
    const r = addTag(project, scope, { name: draft.name, dataType: draft.dataType, alias: draft.alias || undefined, dims: d.dims, description: draft.description });
    if (r.error) {
      setDraftErr(r.error);
      return;
    }
    api.apply(r.project!);
    api.toast(`Tag ${draft.name.trim()} added - download to use it online`, 'ok');
    setDraft({ ...draft, name: '', alias: '', dims: '', description: '' });
    setDraftErr(null);
  };

  /** Editable value cell for an atomic path. */
  const valueCell = (path: string, dataType: string, key: string) => {
    if (!downloaded) return <span className="ws-dim">-</span>;
    const v = readLive(c, path, program);
    if (v === undefined) return <span className="ws-dim" title="Not in the downloaded project">-</span>;
    if (dataType.toUpperCase() === 'BOOL') {
      return (
        <button
          className={`ws-bool${v ? ' on' : ''}`}
          title="Click to toggle"
          onClick={() => {
            const err = writeLive(c, path, v ? 0 : 1, program);
            if (err) api.toast(err, 'err');
          }}
        >
          {v ? 1 : 0}
        </button>
      );
    }
    if (editCell && editCell.key === `v:${key}`) {
      return (
        <input
          className="ws-cell-input num"
          autoFocus
          value={editCell.text}
          onChange={(e) => setEditCell({ key: `v:${key}`, text: e.target.value })}
          onBlur={() => setEditCell(null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const n = parseValueInput(editCell.text);
              if (n === null) api.toast(`'${editCell.text}' is not a number`, 'err');
              else {
                const err = writeLive(c, path, n, program);
                if (err) api.toast(err, 'err');
              }
              setEditCell(null);
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              setEditCell(null);
            }
          }}
        />
      );
    }
    return (
      <span className="ws-num" title="Click to edit the live value" onClick={() => setEditCell({ key: `v:${key}`, text: formatValue(v, dataType) })}>
        {formatValue(v, dataType)}
      </span>
    );
  };

  const childRows = (path: string, dataType: string, dims: number[] | undefined, depth: number): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    for (const ch of childPaths(project, path, dataType, dims)) {
      const atomic = isAtomicType(ch.dataType) && !(ch.dims && ch.dims.length);
      const k = ch.path.toLowerCase();
      out.push(
        <tr key={k} className="child">
          <td className="name wt-drag-src" style={{ paddingLeft: 8 + depth * 14 }} {...dragProps(ch.path)}>
            {!atomic ? (
              <button className="ws-exp" onClick={() => toggleOpen(k)}>
                {open.has(k) ? '▾' : '▸'}
              </button>
            ) : (
              <span className="ws-exp-sp" />
            )}
            {ch.label}
          </td>
          <td />
          <td className="type">{typeText(ch)}</td>
          <td />
          <td className="val">{atomic ? valueCell(ch.path, ch.dataType, k) : <span className="ws-dim">{'{...}'}</span>}</td>
          <td className="act">
            <button className="ws-mini" title="Add to Watch" onClick={() => api.addWatch(watchPathOf(ch.path))}>
              +W
            </button>
          </td>
        </tr>,
      );
      if (!atomic && open.has(k)) out.push(...childRows(ch.path, ch.dataType, ch.dims, depth + 1));
    }
    return out;
  };

  const f = filter.trim().toLowerCase();
  const shown = f ? tags.filter((t) => t.name.toLowerCase().includes(f) || (t.description ?? '').toLowerCase().includes(f)) : tags;

  const textCell = (t: TagDef, field: 'description' | 'alias') => {
    const k = `${field}:${t.name.toLowerCase()}`;
    if (editCell && editCell.key === k) {
      return (
        <input
          className="ws-cell-input"
          autoFocus
          value={editCell.text}
          onChange={(e) => setEditCell({ key: k, text: e.target.value })}
          onBlur={() => {
            applyPatch(t.name, { [field]: editCell.text });
            setEditCell(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            else if (e.key === 'Escape') {
              e.stopPropagation();
              setEditCell(null);
            }
          }}
        />
      );
    }
    const v = t[field] ?? '';
    return (
      <span className={`ws-editable${v ? '' : ' empty'}`} title="Click to edit" onClick={() => setEditCell({ key: k, text: v })}>
        {v || (field === 'alias' ? '' : 'add description')}
      </span>
    );
  };

  return (
    <div className="ws-tags">
      <div className="ws-ladder-bar">
        <span className="ws-bar-title">{scope ? `Program Tags - ${scope}` : `Controller Tags - ${project.controller.name}`}</span>
        <input
          className="ws-search"
          placeholder="Filter tags"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            // Esc clears the filter first; on an empty filter it closes the workstation as usual
            if (e.key === 'Escape' && filter) {
              e.preventDefault();
              e.stopPropagation();
              setFilter('');
            }
          }}
        />
        <span className="ws-flex" />
        <span className="ws-hint">{downloaded ? 'Values are live: click a BOOL to toggle, a number to edit.' : 'Download to see live values.'}</span>
      </div>
      <div className="ws-tag-scroll">
        <table className="ws-table">
          <thead>
            <tr>
              <th style={{ width: '23%' }}>Name</th>
              <th style={{ width: '15%' }}>Alias For</th>
              <th style={{ width: 104 }}>Data Type</th>
              <th>Description</th>
              <th style={{ width: 76 }}>Value</th>
              <th style={{ width: 80 }} />
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => {
              const k = t.name.toLowerCase();
              const atomic = (isAtomicType(t.dataType) || !!t.alias) && !(t.dims && t.dims.length);
              return [
                <tr key={k}>
                  <td className="name wt-drag-src" {...dragProps(t.name)}>
                    {!atomic ? (
                      <button className="ws-exp" onClick={() => toggleOpen(k)}>
                        {open.has(k) ? '▾' : '▸'}
                      </button>
                    ) : (
                      <span className="ws-exp-sp" />
                    )}
                    {t.name}
                  </td>
                  <td className="alias">{t.alias ? textCell(t, 'alias') : null}</td>
                  <td className="type">
                    {t.alias ? (
                      <span className="ws-dim">{t.dataType}</span>
                    ) : (
                      <select
                        className="ws-cell-select"
                        value={types.includes(t.dataType.toUpperCase()) ? t.dataType.toUpperCase() : t.dataType}
                        onChange={(e) => applyPatch(t.name, { dataType: e.target.value })}
                        title={typeText(t)}
                      >
                        {!types.includes(t.dataType.toUpperCase()) && <option value={t.dataType}>{t.dataType}</option>}
                        {types.map((ty) => (
                          <option key={ty} value={ty}>
                            {ty}
                          </option>
                        ))}
                      </select>
                    )}
                    {t.dims && t.dims.length ? <span className="ws-dims">[{t.dims.join(',')}]</span> : null}
                  </td>
                  <td className="desc">{textCell(t, 'description')}</td>
                  <td className="val">{atomic ? valueCell(t.name, t.dataType, k) : <span className="ws-dim">{'{...}'}</span>}</td>
                  <td className="act">
                    <button className="ws-mini" title="Add to Watch" onClick={() => api.addWatch(watchPathOf(t.name))}>
                      +W
                    </button>
                    <button className="ws-mini danger" title="Delete tag" onClick={() => api.ask(`Delete tag '${t.name}'? Rungs that use it will fail Verify.`, () => api.apply(deleteTag(project, scope, t.name)), 'Delete')}>
                      ✕
                    </button>
                  </td>
                </tr>,
                ...(!atomic && open.has(k) ? childRows(t.name, t.dataType, t.dims, 1) : []),
              ];
            })}
            {!shown.length && (
              <tr>
                <td colSpan={6} className="ws-dim center">
                  {tags.length ? 'No tags match the filter' : 'No tags in this scope yet'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="ws-newtag">
        <span className="ws-bar-title">New tag</span>
        <input placeholder="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && submitDraft()} />
        <select value={draft.dataType} onChange={(e) => setDraft({ ...draft, dataType: e.target.value })} disabled={!!draft.alias}>
          {types.map((ty) => (
            <option key={ty}>{ty}</option>
          ))}
        </select>
        <input className="dims" placeholder="Dims e.g. 16" value={draft.dims} onChange={(e) => setDraft({ ...draft, dims: e.target.value })} disabled={!!draft.alias} />
        <input className="alias" placeholder="Alias for (optional)" value={draft.alias} onChange={(e) => setDraft({ ...draft, alias: e.target.value })} />
        <input className="desc" placeholder="Description" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && submitDraft()} />
        <button className="ws-btn primary" onClick={submitDraft}>
          Add Tag
        </button>
        {draftErr && <span className="ws-inline-err small">{draftErr}</span>}
      </div>
    </div>
  );
}
