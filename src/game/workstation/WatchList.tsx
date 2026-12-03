/**
 * Watch list: live values of chosen tag paths with BOOL toggles, numeric edit
 * and I/O forces. Shared by the workstation's bottom pane and the tablet.
 */
import { useState } from 'react';
import type { Bay } from '../../sim/bay';
import { findTag, formatValue, parseValueInput } from './operandInfo';
import { readLive, writeLive } from './live';
import { addWatch, getWatch, removeWatch } from './watch';
import type { ToastKind } from './wsTypes';

interface Props {
  bay: Bay;
  toast(msg: string, kind?: ToastKind): void;
  compact?: boolean;
}

export function WatchList({ bay, toast, compact }: Props) {
  const [path, setPath] = useState('');
  const [edit, setEdit] = useState<{ path: string; text: string } | null>(null);
  const [, bump] = useState(0);
  const list = getWatch(bay.id);
  const c = bay.controller;
  const program = bay.project.programs[0]?.name ?? null;
  const forces = c.io.listForces();

  const add = () => {
    const p = path.trim();
    if (!p) return;
    if (!addWatch(bay.id, p)) toast(`${p} is already in the watch list`, 'info');
    setPath('');
    bump((x) => x + 1);
  };

  /** Force entry for a watch path (direct I/O path or alias tag). */
  const forceOf = (p: string) => {
    const alias = findTag(bay.project, program, p)?.tag.alias;
    const keys = [p.toLowerCase(), alias?.toLowerCase()].filter(Boolean);
    return forces.find((f) => keys.includes(f.path.toLowerCase()));
  };

  const isIoPoint = (p: string) => /^local:/i.test(p) || !!findTag(bay.project, program, p)?.tag.alias?.match(/^local:\d+:[io]\.data\.\d+$/i);

  return (
    <div className={`ws-watch${compact ? ' compact' : ''}`}>
      <table className="ws-table">
        <thead>
          <tr>
            <th>Tag</th>
            <th style={{ width: compact ? 70 : 90 }}>Value</th>
            {!compact && <th style={{ width: 236 }}>Force</th>}
            <th style={{ width: 28 }} />
          </tr>
        </thead>
        <tbody>
          {list.map((p) => {
            const v = readLive(c, p, program);
            const tag = findTag(bay.project, program, p)?.tag;
            const isBool = (tag && !tag.dims && tag.dataType.toUpperCase() === 'BOOL') || /\.(EN|TT|DN|CU|CD|OV|UN|EU|EM|ER|UL|IN|FD)$/i.test(p) || /\.Data\.\d+$/i.test(p) || /\.\d+$/.test(p);
            const f = forceOf(p);
            return (
              <tr key={p.toLowerCase()} className={f ? 'forced' : ''}>
                <td className="name" title={tag?.description}>
                  {p}
                  {tag?.description && !compact && <span className="ws-dim"> - {tag.description}</span>}
                </td>
                <td className="val">
                  {v === undefined ? (
                    <span className="ws-dim" title={c.project ? 'Not found in the downloaded project' : 'Nothing downloaded'}>
                      ??
                    </span>
                  ) : isBool ? (
                    <button
                      className={`ws-bool${v ? ' on' : ''}`}
                      onClick={() => {
                        const err = writeLive(c, p, v ? 0 : 1, program);
                        if (err) toast(err, 'err');
                      }}
                    >
                      {v ? 1 : 0}
                    </button>
                  ) : edit && edit.path === p ? (
                    <input
                      className="ws-cell-input num"
                      autoFocus
                      value={edit.text}
                      onChange={(e) => setEdit({ path: p, text: e.target.value })}
                      onBlur={() => setEdit(null)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const n = parseValueInput(edit.text);
                          const err = n === null ? `'${edit.text}' is not a number` : writeLive(c, p, n, program);
                          if (err) toast(err, 'err');
                          setEdit(null);
                        } else if (e.key === 'Escape') {
                          e.stopPropagation();
                          setEdit(null);
                        }
                      }}
                    />
                  ) : (
                    <span className="ws-num" onClick={() => setEdit({ path: p, text: formatValue(v, tag?.dataType) })} title="Click to edit">
                      {formatValue(v, tag && !tag.dims ? tag.dataType : undefined)}
                    </span>
                  )}
                </td>
                {!compact && (
                  <td className="force">
                    {isIoPoint(p) && c.project ? (
                      <>
                        <button
                          className={`ws-mini${f && f.value ? ' forced' : ''}`}
                          onClick={() => {
                            const err = c.io.addForce(p, 1, program ?? undefined);
                            if (err) toast(err, 'err');
                            else if (!c.io.forcesEnabled) toast('Force installed - enable forces in the toolbar to apply it', 'info');
                          }}
                        >
                          Force ON
                        </button>
                        <button
                          className={`ws-mini${f && !f.value ? ' forced' : ''}`}
                          onClick={() => {
                            const err = c.io.addForce(p, 0, program ?? undefined);
                            if (err) toast(err, 'err');
                            else if (!c.io.forcesEnabled) toast('Force installed - enable forces in the toolbar to apply it', 'info');
                          }}
                        >
                          Force OFF
                        </button>
                        {f && (
                          <button className="ws-mini" onClick={() => c.io.removeForce(p, program ?? undefined)}>
                            Remove
                          </button>
                        )}
                      </>
                    ) : (
                      <span className="ws-dim">-</span>
                    )}
                  </td>
                )}
                <td className="act">
                  <button
                    className="ws-mini danger"
                    title="Remove from watch"
                    onClick={() => {
                      removeWatch(bay.id, p);
                      bump((x) => x + 1);
                    }}
                  >
                    ✕
                  </button>
                </td>
              </tr>
            );
          })}
          {!list.length && (
            <tr>
              <td colSpan={compact ? 3 : 4} className="ws-dim center">
                No tags watched. Type a tag below{compact ? '' : ', or use +W in the Tag Editor'}.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="ws-watch-add">
        <input placeholder="Tag path, e.g. Running or Sort_Tmr.ACC" value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="ws-btn" onClick={add}>
          Add
        </button>
      </div>
    </div>
  );
}
