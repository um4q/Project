/**
 * Watch tables: live values of chosen tag paths, several named tables per bay.
 * Shared by the workstation's Watch window and (compact) the tablet.
 *
 * Full view: a tab per table (+ add, double-click to rename, duplicate, delete),
 * columns Name / Value / Force / Style / Data Type / Description; BOOLs toggle,
 * numbers edit in place (Enter commits, Esc cancels) in the row's style;
 * structures and arrays expand to their members; rows reorder by dragging and
 * are tag drag sources; tags dropped anywhere on the table are inserted at the
 * marker; an input at the bottom adds paths with autocomplete. Keyboard: ↑/↓
 * select, Alt+↑/↓ move, ←/→ collapse / expand, Enter / F2 edit, Delete removes.
 *
 * Compact view (tablet): the active table with a table picker, values and an
 * add input.
 *
 * The component re-renders itself at 10 Hz for live values and follows table
 * changes made anywhere else (subscribeWatch).
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ProjectDef } from '../../plc';
import type { Bay } from '../../sim/bay';
import { useTick } from '../useTick';
import { dragHas } from './dnd';
import { readLive, writeLive } from './live';
import { droppedTagPaths, mayCarryTags, startTagDrag } from './tagDrag';
import {
  addRow,
  addTable,
  deleteTable,
  duplicateTable,
  findRow,
  getWatchState,
  moveRow,
  removeRow,
  renameTable,
  setActiveTable,
  setRowStyle,
  subscribeWatch,
  type WatchState,
  type WatchStyle,
} from './watch';
import { STYLE_LABEL, defaultStyle, effectiveStyle, formatStyled, intWidth, parseStyled, stylesFor } from './watchFormat';
import { allTagPaths, childrenOf, expandable, suggestTags, watchPath, type PathInfo, type WatchPath } from './watchInfo';
import type { ToastKind } from './wsTypes';
import './watch.css';

interface Props {
  bay: Bay;
  toast(msg: string, kind?: ToastKind): void;
  compact?: boolean;
}

/** Drag type of a watch row being reordered (data: its index); the row is also a DND_TAG source. */
const ROW_TYPE = 'application/x-lsim-watchrow';
/** The watch row being dragged (drag data cannot be read during dragover). */
let dragging: { bayId: string; table: number; index: number } | null = null;

const lc = (s: string) => s.toLowerCase();

interface DisplayRow {
  key: string;
  /** Full watch path */
  path: string;
  /** Text in the Name column */
  label: string;
  depth: number;
  /** Index of the table row this display row belongs to */
  top: number;
  isTop: boolean;
  /** Row style (table rows) or the style inherited from the table row */
  style?: WatchStyle;
  wp: WatchPath;
  open: boolean;
  /** "N more" filler row */
  more?: number;
}

const typeText = (i: PathInfo) => (!i.ok ? '?' : i.dims && i.dims.length ? `${i.dataType}[${i.dims.join(',')}]` : i.dataType);
/** The type name styles apply to (atomic type, else the element / structure type). */
const styleType = (i: PathInfo) => (i.ok ? (i.atomic ?? i.dataType) : undefined);

/** Characters a value of this type takes in this style (sizes the Value column). */
function valueChars(i: PathInfo, style: WatchStyle | undefined): number {
  if (!i.atomic) return 6;
  const w = intWidth(i.atomic);
  switch (effectiveStyle(style, i.atomic)) {
    case 'hex':
      return 3 + w / 4 + (w / 16 - 1);
    case 'binary':
      return 2 + w + (w / 4 - 1);
    case 'ascii':
      return 2 + (w / 8) * 3;
    case 'float':
      return 13;
    default:
      return i.atomic === 'BOOL' ? 4 : 11;
  }
}

/** Width of the Value column: room for the widest value shown, at most `share` of the window. */
function valueColumn(rows: DisplayRow[], width: number, min: number, share: number): number {
  const want = 14 + 7 * Math.max(0, ...rows.map((d) => valueChars(d.wp.info, d.style)));
  const cap = width > 0 ? Math.max(min, Math.floor(width * share)) : 330;
  return Math.max(min, Math.min(want, cap, 330));
}

/** A drop effect the drag source allows, preferring `prefer`. */
function pickEffect(dt: DataTransfer, prefer: 'copy' | 'move'): DataTransfer['dropEffect'] {
  const a = dt.effectAllowed;
  const allows = (x: string) => a === 'all' || a === 'uninitialized' || a === x || a.toLowerCase().includes(x);
  if (allows(prefer)) return prefer;
  if (allows('copy')) return 'copy';
  if (allows('move')) return 'move';
  return 'link';
}

const isField = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;

export function WatchList({ bay, toast, compact }: Props) {
  useTick(10);
  const snapshot = () => getWatchState(bay.id);
  const state: WatchState = useSyncExternalStore(subscribeWatch, snapshot, snapshot);
  const tableIndex = state.active;
  const table = state.tables[tableIndex];
  const c = bay.controller;
  const project = bay.project;

  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ key: string; text: string } | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [dropTab, setDropTab] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<{ index: number; text: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const reveal = useRef<string | null>(null);
  const [width, setWidth] = useState(0);

  // a different table (or bay): selection and pending confirmations do not carry over
  useEffect(() => {
    setSel(null);
    setEdit(null);
    setConfirmDel(null);
  }, [bay.id, tableIndex]);

  useEffect(() => {
    const k = reveal.current;
    if (!k || !rootRef.current) return;
    reveal.current = null;
    for (const tr of rootRef.current.querySelectorAll<HTMLElement>('tr[data-key]')) if (tr.dataset.key === k) tr.scrollIntoView({ block: 'nearest' });
  });

  // the window's width: the Value column never takes more than its share
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [compact]);

  const forces = c.io.listForces();
  const forcedOf = (wp: WatchPath) => (wp.status === 'live' && wp.info.canonical ? forces.find((f) => lc(f.path) === lc(wp.info.canonical!)) : undefined);

  // ------------------------------------------------------------------ display rows
  const rows: DisplayRow[] = [];
  const pushChildren = (d: DisplayRow) => {
    if (d.depth > 8) return;
    const { children, more } = childrenOf(d.wp.info, d.path);
    for (const ch of children) {
      const key = `${d.key}/${lc(ch.label)}`;
      const wp = watchPath(c, project, ch.path);
      const row: DisplayRow = { key, path: ch.path, label: ch.label, depth: d.depth + 1, top: d.top, isTop: false, style: d.style, wp, open: open.has(key) && expandable(wp.info) };
      rows.push(row);
      if (row.open) pushChildren(row);
    }
    if (more) rows.push({ key: `${d.key}/+`, path: d.path, label: `… ${more} more`, depth: d.depth + 1, top: d.top, isTop: false, wp: d.wp, open: false, more });
  };
  table.rows.forEach((r, i) => {
    const key = `r:${lc(r.path)}`;
    const wp = watchPath(c, project, r.path);
    const row: DisplayRow = { key, path: r.path, label: r.path, depth: 0, top: i, isTop: true, style: r.style, wp, open: !compact && open.has(key) && expandable(wp.info) };
    rows.push(row);
    if (row.open) pushChildren(row);
  });

  // ------------------------------------------------------------------ actions
  const toggleOpen = (key: string, to?: boolean) => {
    const n = new Set(open);
    if (to ?? !n.has(key)) n.add(key);
    else n.delete(key);
    setOpen(n);
  };

  /** Add paths to a table, at `at` (else the end). A path already there moves to `at`. Returns true when something was added or moved. */
  const addPaths = (paths: string[], ti: number, at?: number, style?: WatchStyle): boolean => {
    const name = getWatchState(bay.id).tables[ti]?.name ?? 'the table';
    let pos = at;
    let any = false;
    for (const p of paths) {
      const existing = findRow(bay.id, p, ti);
      if (existing >= 0) {
        if (pos !== undefined) {
          const to = pos > existing ? pos - 1 : pos;
          moveRow(bay.id, existing, to, ti);
          pos = to + 1;
          any = true;
        }
        toast(`${p} is already in ${name}`, 'info');
      } else if (addRow(bay.id, p, { table: ti, at: pos, style })) {
        if (pos !== undefined) pos++;
        any = true;
      } else toast(`${p} could not be added to ${name}`, 'err');
      if (ti === tableIndex) reveal.current = `r:${lc(p.trim())}`;
    }
    return any;
  };

  /** Drop tags (or a watch row) into table `ti` at `at` (else the end). */
  const dropInto = (dt: DataTransfer, ti: number, at?: number) => {
    const d = dragging;
    if (d && d.bayId === bay.id && Array.from(dt.types).includes(ROW_TYPE)) {
      if (d.table === ti) {
        // dropped on its own table's tab: nothing to do
        if (at === undefined) return;
        moveRow(bay.id, d.index, at > d.index ? at - 1 : at, ti);
        const r = state.tables[ti].rows[d.index];
        if (r) setSel(`r:${lc(r.path)}`);
      } else {
        const src = state.tables[d.table]?.rows[d.index];
        if (src && addPaths([src.path], ti, at, src.style) && at === undefined) toast(`${src.path} copied to ${state.tables[ti].name}`, 'ok');
      }
      return;
    }
    const rejected: string[] = [];
    const paths = droppedTagPaths(dt, rejected);
    if (rejected.length) toast(`'${rejected[0]}' is not a tag path`, 'err');
    if (paths.length && addPaths(paths, ti, at) && ti !== tableIndex) toast(`${paths.join(', ')} added to ${state.tables[ti].name}`, 'ok');
  };

  const write = (d: DisplayRow, n: number) => {
    const i = d.wp.info;
    const forced = forcedOf(d.wp);
    const err = forced && c.io.forcesEnabled ? c.io.addForce(i.inner, n, i.program ?? undefined) : writeLive(c, i.inner, n, i.program);
    if (err) toast(err, 'err');
  };

  const force = (d: DisplayRow, value: number | undefined) => {
    if (value === undefined) return;
    const i = d.wp.info;
    const err = c.io.addForce(i.inner, value, i.program ?? undefined);
    if (err) toast(err, 'err');
    else if (!c.io.forcesEnabled) toast('Force installed - enable forces in the toolbar to apply it', 'info');
  };

  const startEdit = (d: DisplayRow) => {
    const i = d.wp.info;
    if (d.wp.status !== 'live' || !i.atomic || i.atomic === 'BOOL') return;
    const v = readLive(c, i.inner, i.program);
    setSel(d.key);
    setEdit({ key: d.key, text: v === undefined ? '' : formatStyled(v, i.atomic, d.style) });
  };

  const commitEdit = (d: DisplayRow) => {
    if (!edit) return;
    const n = parseStyled(edit.text, d.wp.info.atomic);
    if (n === null) toast(`'${edit.text}' is not a valid ${d.wp.info.atomic ?? ''} value`, 'err');
    else write(d, n);
    setEdit(null);
    scrollRef.current?.focus({ preventScroll: true });
  };

  const remove = (top: number) => {
    const r = table.rows[top];
    removeRow(bay.id, top, tableIndex);
    if (r && edit?.key.startsWith(`r:${lc(r.path)}`)) setEdit(null);
  };

  // ------------------------------------------------------------------ drag and drop on the table
  /** Insertion index (0..rows) for a pointer position over the table. */
  const insertionAt = (e: React.DragEvent): number => {
    const n = table.rows.length;
    const el = e.target instanceof Element ? e.target : null;
    if (el?.closest('thead')) return 0;
    const tr = el?.closest<HTMLElement>('tr[data-top]');
    if (!tr) return n;
    const top = Number(tr.dataset.top);
    if (tr.dataset.istop !== '1') return top + 1;
    const r = tr.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? top : top + 1;
  };

  const internalDrag = (e: React.DragEvent) => dragHas(e, ROW_TYPE) && dragging?.bayId === bay.id;

  const onTableDragOver = (e: React.DragEvent) => {
    const internal = internalDrag(e);
    if (!internal && !mayCarryTags(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = pickEffect(e.dataTransfer, internal && dragging!.table === tableIndex ? 'move' : 'copy');
    const at = insertionAt(e);
    if (at !== dropAt) setDropAt(at);
  };
  const onTableDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const at = insertionAt(e);
    setDropAt(null);
    dropInto(e.dataTransfer, tableIndex, at);
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) {
      setDropAt(null);
      setDropTab(null);
    }
  };
  const onDragEnd = () => {
    dragging = null;
    setDropAt(null);
    setDropTab(null);
  };
  const onRowDragStart = (e: React.DragEvent, d: DisplayRow) => {
    if (d.more) {
      e.preventDefault();
      return;
    }
    startTagDrag(e.dataTransfer, d.path);
    if (d.isTop) {
      e.dataTransfer.setData(ROW_TYPE, String(d.top));
      dragging = { bayId: bay.id, table: tableIndex, index: d.top };
    } else dragging = null;
  };

  // ------------------------------------------------------------------ keyboard
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (isField(e.target) || e.ctrlKey || e.metaKey) return;
    const at = rows.findIndex((d) => d.key === sel);
    const d = at >= 0 ? rows[at] : undefined;
    const pick = (i: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
      if (!r) return;
      setSel(r.key);
      reveal.current = r.key;
    };
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        if (e.altKey) {
          if (!d?.isTop) return;
          moveRow(bay.id, d.top, d.top + dir, tableIndex);
          reveal.current = d.key;
        } else pick(at < 0 ? (dir > 0 ? 0 : rows.length - 1) : at + dir);
        break;
      }
      case 'Home':
      case 'End':
        pick(e.key === 'Home' ? 0 : rows.length - 1);
        break;
      case 'ArrowRight':
        if (!d || !expandable(d.wp.info) || d.more) return;
        if (!d.open) toggleOpen(d.key, true);
        else pick(at + 1);
        break;
      case 'ArrowLeft':
        if (!d) return;
        if (d.open) toggleOpen(d.key, false);
        else if (!d.isTop) pick(rows.findIndex((r) => r.key === d.key.slice(0, d.key.lastIndexOf('/'))));
        else return;
        break;
      case 'Delete':
      case 'Backspace':
        if (!d?.isTop) return;
        remove(d.top);
        {
          const next = rows.filter((r) => r.isTop && r.top !== d.top);
          const after = next.find((r) => r.top > d.top) ?? next[next.length - 1];
          setSel(after ? after.key : null);
        }
        break;
      case 'Enter':
      case 'F2':
        if (!d) return;
        if (d.wp.info.atomic === 'BOOL' && d.wp.status === 'live') {
          const v = readLive(c, d.wp.info.inner, d.wp.info.program);
          if (v !== undefined) write(d, v ? 0 : 1);
        } else if (d.wp.info.atomic) startEdit(d);
        else if (expandable(d.wp.info)) toggleOpen(d.key);
        else return;
        break;
      case 'Escape':
        if (!sel) return;
        setSel(null);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  // ------------------------------------------------------------------ cells
  const valueCell = (d: DisplayRow) => {
    const { wp } = d;
    const i = wp.info;
    if (d.more) return null;
    if (wp.status === 'error')
      return (
        <span className="wt-bad" title={i.error}>
          ??
        </span>
      );
    if (!i.atomic) return <span className="ws-dim">{'{…}'}</span>;
    if (wp.status === 'offline')
      return (
        <span className="ws-dim" title="Nothing downloaded: download the project to see live values">
          —
        </span>
      );
    if (wp.status === 'pending')
      return (
        <span className="wt-pending" title="Not in the downloaded project: download to see it">
          —
        </span>
      );
    const v = readLive(c, i.inner, i.program);
    const forced = forcedOf(wp);
    const canWrite = i.writable || !!forced;
    if (i.atomic === 'BOOL')
      return (
        <button
          className={`ws-bool${v ? ' on' : ''}`}
          disabled={!canWrite || v === undefined}
          title={canWrite ? 'Click to toggle' : 'Read only'}
          onClick={() => v !== undefined && write(d, v ? 0 : 1)}
        >
          {v === undefined ? '?' : v ? 1 : 0}
        </button>
      );
    if (edit && edit.key === d.key)
      return (
        <input
          className="ws-cell-input num"
          autoFocus
          value={edit.text}
          spellCheck={false}
          onChange={(e) => setEdit({ key: d.key, text: e.target.value })}
          onBlur={() => setEdit(null)}
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              commitEdit(d);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setEdit(null);
              scrollRef.current?.focus({ preventScroll: true });
            }
          }}
        />
      );
    const text = formatStyled(v, i.atomic, d.style);
    return (
      <span className={`ws-num wt-num${canWrite ? '' : ' ro'}`} title={canWrite ? `${text} - click to edit` : `${text} (read only)`} onClick={() => canWrite && startEdit(d)}>
        <span dir="ltr">{text}</span>
      </span>
    );
  };

  const forceCell = (d: DisplayRow) => {
    const { wp } = d;
    if (d.more || wp.status !== 'live' || !wp.info.forceable) return null;
    const f = forcedOf(wp);
    const unforce = f && (
      <button className="ws-mini" title="Remove the force" onClick={() => c.io.removeForce(wp.info.inner, wp.info.program ?? undefined)}>
        ✕
      </button>
    );
    if (wp.info.atomic === 'BOOL')
      return (
        <>
          <button className={`ws-mini${f && f.value ? ' forced' : ''}`} title="Force ON" onClick={() => force(d, 1)}>
            1
          </button>
          <button className={`ws-mini${f && !f.value ? ' forced' : ''}`} title="Force OFF" onClick={() => force(d, 0)}>
            0
          </button>
          {unforce}
        </>
      );
    return (
      <>
        <button
          className={`ws-mini${f ? ' forced' : ''}`}
          title={f ? `Forced to ${f.value}: click to force the current value` : 'Force the current value'}
          onClick={() => force(d, readLive(c, wp.info.inner, wp.info.program))}
        >
          F
        </button>
        {unforce}
      </>
    );
  };

  const styleCell = (d: DisplayRow) => {
    const i = d.wp.info;
    if (d.more || !i.ok) return null;
    const st = styleType(i);
    const options = stylesFor(st);
    const eff = effectiveStyle(d.style, st);
    if (!d.isTop || options.length < 2) return i.atomic ? <span className="ws-dim">{STYLE_LABEL[eff]}</span> : null;
    return (
      <select
        className="ws-cell-select"
        value={eff}
        title={i.atomic ? 'Display style' : 'Display style of the integer members'}
        onChange={(e) => {
          const s = e.target.value as WatchStyle;
          setRowStyle(bay.id, d.top, s === defaultStyle(st) ? undefined : s, tableIndex);
        }}
      >
        {options.map((s) => (
          <option key={s} value={s}>
            {STYLE_LABEL[s]}
          </option>
        ))}
      </select>
    );
  };

  const nameCell = (d: DisplayRow) => {
    const { wp } = d;
    const f = forcedOf(wp);
    const canOpen = !d.more && expandable(wp.info) && !compact;
    const bad = wp.status === 'error';
    return (
      <>
        {canOpen ? (
          <button
            className="ws-exp"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              toggleOpen(d.key);
            }}
          >
            {d.open ? '▾' : '▸'}
          </button>
        ) : (
          !compact && <span className="ws-exp-sp" />
        )}
        {f && (
          <span className={`wt-fbadge${c.io.forcesEnabled ? ' on' : ''}`} title={`Forced to ${f.value}${c.io.forcesEnabled ? '' : ' (forces are disabled)'}`}>
            F
          </span>
        )}
        {bad && <span className="wt-bad-ic">!</span>}
        <span className={`wt-path${bad ? ' bad' : ''}${d.more ? ' ws-dim' : ''}`}>{d.label}</span>
      </>
    );
  };

  const rowTitle = (d: DisplayRow) => (d.wp.status === 'error' ? `${d.path}\n${d.wp.info.error ?? 'Unknown tag'}` : d.path);

  /** Add a typed path to the active table (true clears the input). */
  const submitTyped = (text: string): boolean => {
    const p = text.trim();
    if (!p) return false;
    if (findRow(bay.id, p) >= 0) {
      toast(`${p} is already in ${table.name}`, 'info');
      reveal.current = `r:${lc(p)}`;
      setSel(`r:${lc(p)}`);
      return true;
    }
    if (!addRow(bay.id, p, { table: tableIndex })) {
      toast(`${p} could not be added to ${table.name}`, 'err');
      return false;
    }
    reveal.current = `r:${lc(p)}`;
    setSel(`r:${lc(p)}`);
    return true;
  };

  // ------------------------------------------------------------------ compact (tablet)
  if (compact) {
    return (
      <div className="ws-watch compact wt-root" ref={rootRef} onDragEnd={onDragEnd}>
        <div className="wt-chead">
          <select value={tableIndex} onChange={(e) => setActiveTable(bay.id, Number(e.target.value))} title="Watch table">
            {state.tables.map((t, i) => (
              <option key={i} value={i}>
                {t.name} ({t.rows.length})
              </option>
            ))}
          </select>
        </div>
        <table className="ws-table wt-table">
          <thead>
            <tr>
              <th>Tag</th>
              <th style={{ width: valueColumn(rows, width, 74, 0.42) }}>Value</th>
              <th style={{ width: 28 }} />
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.key} data-key={d.key} className={`${forcedOf(d.wp) ? 'forced' : ''}${d.wp.status === 'error' ? ' wt-err' : ''}`}>
                <td className="wt-name" title={rowTitle(d)}>
                  {nameCell(d)}
                </td>
                <td className="val">{valueCell(d)}</td>
                <td className="act">
                  <button className="ws-mini danger" title="Remove from the watch table" onClick={() => remove(d.top)}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={3} className="ws-dim center">
                  No tags in {table.name}. Type a tag below.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="wt-foot">
          <TagInput project={project} has={(p) => findRow(bay.id, p) >= 0} onSubmit={(p) => submitTyped(p)} />
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------ full view
  const commitRename = (keepOnError: boolean) => {
    if (!renaming) return;
    const err = renameTable(bay.id, renaming.index, renaming.text);
    if (err && keepOnError) {
      toast(err, 'err');
      return;
    }
    if (err) toast(`${err} - name not changed`, 'err');
    setRenaming(null);
  };

  const valueWidth = valueColumn(rows, width, 84, 0.34);
  const last = rows[rows.length - 1];

  return (
    <div className="ws-watch wt-root" ref={rootRef} onDragEnd={onDragEnd}>
      <div className="wt-head">
        <div className="wt-tabs" role="tablist">
          {state.tables.map((t, i) =>
            renaming?.index === i ? (
              <input
                key={i}
                className="wt-tab-edit"
                autoFocus
                value={renaming.text}
                maxLength={60}
                onChange={(e) => setRenaming({ index: i, text: e.target.value })}
                onFocus={(e) => e.target.select()}
                onBlur={() => commitRename(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitRename(true);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setRenaming(null);
                  }
                }}
              />
            ) : (
              <button
                key={i}
                role="tab"
                aria-selected={i === tableIndex}
                className={`wt-tab${i === tableIndex ? ' on' : ''}${dropTab === i ? ' drop' : ''}`}
                title={`${t.name}: ${t.rows.length} tag(s). Double-click to rename; drop tags here to add them.`}
                onClick={() => setActiveTable(bay.id, i)}
                onDoubleClick={() => setRenaming({ index: i, text: t.name })}
                onDragOver={(e) => {
                  const internal = internalDrag(e);
                  if (!internal && !mayCarryTags(e)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = pickEffect(e.dataTransfer, 'copy');
                  if (dropTab !== i) setDropTab(i);
                }}
                onDragLeave={() => setDropTab(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropTab(null);
                  dropInto(e.dataTransfer, i);
                }}
              >
                {t.name}
                <span className="wt-tab-n">{t.rows.length}</span>
              </button>
            ),
          )}
          <button
            className="wt-tab-add"
            title="New watch table"
            onClick={() => {
              const err = addTable(bay.id);
              if (err) toast(err, 'err');
            }}
          >
            +
          </button>
        </div>
        {confirmDel !== null && state.tables[confirmDel] ? (
          <div className="wt-confirm">
            <span>
              Delete <b>{state.tables[confirmDel].name}</b> ({state.tables[confirmDel].rows.length} tags)?
            </span>
            <button
              className="ws-mini danger"
              autoFocus
              onClick={() => {
                deleteTable(bay.id, confirmDel);
                setConfirmDel(null);
              }}
            >
              Delete
            </button>
            <button className="ws-mini" onClick={() => setConfirmDel(null)}>
              Cancel
            </button>
          </div>
        ) : (
          <div className="wt-tools">
            <button className="ws-mini" title="Rename this table (or double-click its tab)" onClick={() => setRenaming({ index: tableIndex, text: table.name })}>
              Rename
            </button>
            <button
              className="ws-mini"
              title="Duplicate this table"
              onClick={() => {
                const err = duplicateTable(bay.id, tableIndex);
                if (err) toast(err, 'err');
              }}
            >
              Duplicate
            </button>
            <button
              className="ws-mini danger"
              title="Delete this table"
              onClick={() => {
                if (table.rows.length) setConfirmDel(tableIndex);
                else deleteTable(bay.id, tableIndex);
              }}
            >
              Delete
            </button>
          </div>
        )}
      </div>

      <div className="wt-scroll" ref={scrollRef} tabIndex={0} onKeyDown={onKeyDown} onDragOver={onTableDragOver} onDrop={onTableDrop} onDragLeave={onDragLeave}>
        <table className="ws-table wt-table">
          <thead>
            <tr>
              <th className="wt-c-name">Name</th>
              <th className="wt-c-val" style={{ width: valueWidth }}>
                Value
              </th>
              <th className="wt-c-force">Force</th>
              <th className="wt-c-style">Style</th>
              <th className="wt-c-type">Data Type</th>
              <th className="wt-c-desc">Description</th>
              <th className="wt-c-act" />
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => {
              const f = forcedOf(d.wp);
              const cls = [
                d.isTop ? 'wt-top' : 'child',
                d.key === sel ? 'sel' : '',
                f ? 'forced' : '',
                d.wp.status === 'error' ? 'wt-err' : '',
                dropAt !== null && d.isTop && d.top === dropAt ? 'wt-ins-before' : '',
                dropAt !== null && d === last && dropAt === table.rows.length ? 'wt-ins-after' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <tr
                  key={d.key}
                  data-key={d.key}
                  data-top={d.top}
                  data-istop={d.isTop ? 1 : 0}
                  className={cls}
                  draggable={!(edit && edit.key === d.key) && !d.more}
                  onDragStart={(e) => onRowDragStart(e, d)}
                  onMouseDown={(e) => {
                    setSel(d.key);
                    if (!isField(e.target) && !(e.target instanceof HTMLButtonElement)) scrollRef.current?.focus({ preventScroll: true });
                  }}
                  onDoubleClick={(e) => {
                    if (e.target instanceof Element && e.target.closest('.wt-name') && expandable(d.wp.info) && !d.more) toggleOpen(d.key);
                  }}
                >
                  <td className="wt-name wt-c-name" style={{ paddingLeft: 4 + d.depth * 14 }} title={rowTitle(d)}>
                    {nameCell(d)}
                  </td>
                  <td className="val wt-c-val">{valueCell(d)}</td>
                  <td className="wt-c-force">{forceCell(d)}</td>
                  <td className="wt-c-style">{styleCell(d)}</td>
                  <td className="type wt-c-type">{d.more ? null : typeText(d.wp.info)}</td>
                  <td
                    className="wt-c-desc"
                    title={d.wp.status === 'error' ? d.wp.info.error : [d.wp.description, d.wp.info.aliasFor && `Alias for ${d.wp.info.aliasFor}`].filter(Boolean).join('\n') || undefined}
                  >
                    {d.more ? null : d.wp.status === 'error' ? (
                      <span className="wt-bad">{d.wp.info.error ?? 'Unknown tag'}</span>
                    ) : d.isTop ? (
                      <>
                        {d.wp.description}
                        {d.wp.info.aliasFor && <span className="wt-alias">{d.wp.info.aliasFor}</span>}
                      </>
                    ) : (
                      (d.wp.info.memberDescription ?? '')
                    )}
                  </td>
                  <td className="act wt-c-act">
                    {d.isTop && (
                      <button className="ws-mini danger" tabIndex={-1} title="Remove from the watch table (Delete)" onClick={() => remove(d.top)}>
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr className={dropAt !== null ? 'wt-ins-empty' : ''}>
                <td colSpan={7} className="wt-empty">
                  {table.name} is empty: drop tags here (from the Tag Editor or the ladder), or type a tag path below.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div
        className={`wt-foot${dropAt === table.rows.length && dropAt !== null ? ' drop' : ''}`}
        onDragOver={(e) => {
          const internal = internalDrag(e);
          if (!internal && !mayCarryTags(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = pickEffect(e.dataTransfer, internal && dragging!.table === tableIndex ? 'move' : 'copy');
          if (dropAt !== table.rows.length) setDropAt(table.rows.length);
        }}
        onDragLeave={onDragLeave}
        onDrop={(e) => {
          e.preventDefault();
          setDropAt(null);
          dropInto(e.dataTransfer, tableIndex, table.rows.length);
        }}
      >
        <TagInput project={project} has={(p) => findRow(bay.id, p) >= 0} onSubmit={submitTyped} />
        <span className="wt-hint">or drop tags here</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- add input with autocomplete

interface TagInputProps {
  project: ProjectDef;
  /** Add the path; true when the input should clear */
  onSubmit(path: string): boolean;
  /** True when the path is already in the table */
  has(path: string): boolean;
}

function TagInput({ project, onSubmit, has }: TagInputProps) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [place, setPlace] = useState({ up: true, max: 220 });
  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const all = useMemo(() => allTagPaths(project), [project]);
  const matches = useMemo(() => (open ? suggestTags(all, text) : []), [all, text, open]);

  useEffect(() => {
    listRef.current?.children[hi]?.scrollIntoView({ block: 'nearest' });
  }, [hi, open]);

  /** Open upward or downward, whichever has more room inside the nearest clipping box. */
  const show = () => {
    const el = wrapRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      let top = 0;
      let bottom = window.innerHeight;
      for (let p = el.parentElement; p; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (/(auto|scroll|hidden|clip)/.test(cs.overflowY)) {
          const pr = p.getBoundingClientRect();
          top = Math.max(top, pr.top);
          bottom = Math.min(bottom, pr.bottom);
          break;
        }
      }
      const above = r.top - top - 4;
      const below = bottom - r.bottom - 4;
      const up = above >= below;
      setPlace({ up, max: Math.max(70, Math.min(280, up ? above : below)) });
    }
    setOpen(true);
  };

  const submit = (p: string) => {
    if (onSubmit(p)) {
      setText('');
      setOpen(false);
      setHi(0);
    }
  };

  const pick = matches[hi];
  return (
    <div className="wt-input" ref={wrapRef}>
      <input
        placeholder="Add a tag: type a path, e.g. Running or Sort_Tmr.ACC"
        value={text}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          setHi(0);
          show();
        }}
        onMouseDown={() => !open && show()}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            if (!open) show();
            else setHi(Math.max(0, Math.min(matches.length - 1, hi + (e.key === 'ArrowDown' ? 1 : -1))));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            submit(open && pick ? pick.path : text);
          } else if (e.key === 'Tab' && open && pick && pick.path !== text) {
            e.preventDefault();
            setText(pick.path);
            setHi(0);
          } else if (e.key === 'Escape' && (open || text)) {
            e.preventDefault();
            e.stopPropagation();
            if (open) setOpen(false);
            else setText('');
          }
        }}
      />
      <button className="ws-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => submit(text)} disabled={!text.trim()}>
        Add
      </button>
      {open && matches.length > 0 && (
        <div className={`wt-ac ${place.up ? 'up' : 'down'}`} style={{ maxHeight: place.max }} ref={listRef} role="listbox">
          {matches.map((s, i) => (
            <div
              key={s.path}
              role="option"
              aria-selected={i === hi}
              className={`wt-ac-item${i === hi ? ' on' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                submit(s.path);
              }}
              onMouseEnter={() => setHi(i)}
            >
              <span className="p">{s.path}</span>
              <span className="t">{s.dataType}</span>
              {has(s.path) ? <span className="in">watched</span> : s.description ? <span className="d">{s.description}</span> : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
