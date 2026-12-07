/**
 * Watch tables per bay: several named tables of tag paths (each row with an
 * optional display style), shared by the workstation's Watch window and the
 * tablet and remembered in localStorage.
 *
 * State is immutable: every change makes a new state object, so a component can
 * read it with useSyncExternalStore(subscribeWatch, () => getWatchState(bayId)).
 *
 * Storage: `logixsim.watchTables.<bayId>` = { v: 1, active, tables: [{ name, rows: [{ path, style? }] }] }.
 * A bay without it starts from the old single list (`logixsim.watch.<bayId>`) as
 * "Watch 1", else from DEFAULT_WATCH. Whatever is loaded is validated.
 *
 * The original single-list functions (getWatch, setWatch, addWatch,
 * removeWatch) keep their signatures and work on the ACTIVE table.
 */
import { BAY_LAYOUT } from '../../sim/world';
import type { MachineKind } from '../../sim/types';

/** How a row's value is shown (and how a typed value is read). */
export type WatchStyle = 'decimal' | 'hex' | 'binary' | 'float' | 'ascii';
export const WATCH_STYLES: readonly WatchStyle[] = ['decimal', 'hex', 'binary', 'float', 'ascii'];

export interface WatchRow {
  readonly path: string;
  /** Display style; omitted = the default for the data type */
  readonly style?: WatchStyle;
}

export interface WatchTable {
  readonly name: string;
  readonly rows: readonly WatchRow[];
}

export interface WatchState {
  /** Index of the active table */
  readonly active: number;
  /** Never empty */
  readonly tables: readonly WatchTable[];
}

export const TABLES_KEY_PREFIX = 'logixsim.watchTables.';
/** The single watch list of earlier versions (migrated into "Watch 1"). */
export const LEGACY_KEY_PREFIX = 'logixsim.watch.';
export const MAX_TABLES = 20;
export const MAX_ROWS = 500;
export const MAX_TABLE_NAME = 40;
const MAX_PATH = 200;

/**
 * Starting watch list per machine: the most telling values of the bay's
 * default project (bytronic: the trainee's BytronicsMc_1).
 */
export const DEFAULT_WATCH: Record<MachineKind, string[]> = {
  threeMotor: ['T_Start_M2.ACC', 'T_Start_M3.ACC', 'Stopping', 'T_Stop_M2.ACC', 'T_Stop_M1.ACC'],
  bytronic: [
    'Running',
    'CHAIN_PEG_DETECT',
    'SORT_AREA_DETECT',
    'Clear.ACC',
    'Ring_Queue.ACC',
    'SORTING_SOLENOID',
    'RING_DISPENSING_SOLENOID',
    'ASSEMBLY_DETECT',
    'REJECT_SOLENOID',
    'OUT_VALUE',
    'CNTRL.POS',
  ],
  traffic: ['Running', 'T_NS_Green.ACC', 'T_EW_Green.ACC', 'Cycle_Count.ACC'],
  batchTank: ['TT1', 'LT1', 'Fill1_Tmr.ACC', 'Blend_Tmr.ACC', 'Batch_Count.ACC'],
  inkRun: ['LT1', 'SP_Level_1', 'SP_Level_3', 'SP_Level_4', 'Blend_Tmr.ACC', 'Batch_Count.ACC'],
  flowSkid: ['Flow_Rate', 'Flow_Avg', 'Total_L', 'TT', 'PT', 'Pulse_Ctr.ACC'],
};

function defaults(bayId: string): string[] {
  const kind = BAY_LAYOUT.find((b) => b.id === bayId)?.kind;
  return kind ? [...DEFAULT_WATCH[kind]] : [];
}

// ---------------------------------------------------------------------------- validation (pure)

const lc = (s: string) => s.toLowerCase();

function cleanPath(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const p = v.trim();
  return p && p.length <= MAX_PATH && !/[\u0000-\u001f]/.test(p) ? p : null;
}

function cleanRows(v: unknown): WatchRow[] {
  if (!Array.isArray(v)) return [];
  const out: WatchRow[] = [];
  const seen = new Set<string>();
  for (const r of v) {
    if (out.length >= MAX_ROWS) break;
    const obj = r && typeof r === 'object' ? (r as { path?: unknown; style?: unknown }) : null;
    const path = cleanPath(obj ? obj.path : r);
    if (!path || seen.has(lc(path))) continue;
    seen.add(lc(path));
    const style = obj && WATCH_STYLES.includes(obj.style as WatchStyle) ? (obj.style as WatchStyle) : undefined;
    out.push(style ? { path, style } : { path });
  }
  return out;
}

/** Error message for a table name, or null. `others` are the names it must differ from. */
export function validateTableName(name: string, others: readonly string[]): string | null {
  const n = name.trim();
  if (!n) return 'The table name is empty';
  if (n.length > MAX_TABLE_NAME) return `The table name is longer than ${MAX_TABLE_NAME} characters`;
  if (/[\u0000-\u001f]/.test(n)) return 'The table name contains control characters';
  if (others.some((o) => lc(o) === lc(n))) return `There is already a table named '${n}'`;
  return null;
}

/** `base`, else `base 2`, `base 3`... (or `${base}${sep}N` when `numbered`): the first name not in `names`. */
export function uniqueTableName(names: readonly string[], base: string, numbered = false): string {
  const taken = new Set(names.map(lc));
  const b = base.trim().slice(0, MAX_TABLE_NAME - 4) || 'Watch';
  if (!numbered && !taken.has(lc(b))) return b;
  for (let i = numbered ? 1 : 2; ; i++) {
    const n = `${b} ${i}`;
    if (!taken.has(lc(n))) return n;
  }
}

function table(name: string, paths: readonly string[]): WatchTable {
  return { name, rows: cleanRows(paths) };
}

/** A validated state from anything (null when nothing usable is in it). */
export function sanitizeWatchState(v: unknown): WatchState | null {
  // an array is a single list (the old format)
  if (Array.isArray(v))
    return {
      active: 0,
      tables: [
        table(
          'Watch 1',
          v.filter((x) => typeof x === 'string'),
        ),
      ],
    };
  if (!v || typeof v !== 'object') return null;
  const o = v as { active?: unknown; tables?: unknown };
  if (!Array.isArray(o.tables)) return null;
  const tables: WatchTable[] = [];
  const srcIndex: number[] = [];
  o.tables.forEach((t, i) => {
    if (tables.length >= MAX_TABLES || !t || typeof t !== 'object' || Array.isArray(t)) return;
    const tt = t as { name?: unknown; rows?: unknown };
    const names = tables.map((x) => x.name);
    let name = typeof tt.name === 'string' ? tt.name.trim().slice(0, MAX_TABLE_NAME) : '';
    if (validateTableName(name, []) !== null) name = uniqueTableName(names, 'Watch', true);
    else if (names.some((n) => lc(n) === lc(name))) name = uniqueTableName(names, name);
    tables.push({ name, rows: cleanRows(tt.rows) });
    srcIndex.push(i);
  });
  if (!tables.length) return null;
  let active = 0;
  if (typeof o.active === 'number' && Number.isInteger(o.active)) active = Math.max(0, srcIndex.indexOf(o.active));
  else if (typeof o.active === 'string')
    active = Math.max(
      0,
      tables.findIndex((t) => lc(t.name) === lc(o.active as string)),
    );
  return { active, tables };
}

/**
 * The state of a bay from its stored texts: the tables (`raw`), else the old
 * single list (`legacyRaw`) as "Watch 1", else `fallback` as "Watch 1".
 * Bad JSON or shapes never throw.
 */
export function parseWatchState(raw: string | null, legacyRaw: string | null, fallback: readonly string[]): WatchState {
  const parse = (s: string | null): unknown => {
    if (s === null) return undefined;
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  const tables = sanitizeWatchState(parse(raw));
  if (tables) return tables;
  const legacy = parse(legacyRaw);
  if (Array.isArray(legacy))
    return {
      active: 0,
      tables: [
        table(
          'Watch 1',
          legacy.filter((x) => typeof x === 'string'),
        ),
      ],
    };
  return { active: 0, tables: [table('Watch 1', fallback)] };
}

// ---------------------------------------------------------------------------- module state

const states = new Map<string, WatchState>();
const listeners = new Set<(bayId: string) => void>();

function storage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function load(bayId: string): WatchState {
  const s = storage();
  let raw: string | null = null;
  let legacy: string | null = null;
  try {
    raw = s?.getItem(TABLES_KEY_PREFIX + bayId) ?? null;
    legacy = raw === null ? (s?.getItem(LEGACY_KEY_PREFIX + bayId) ?? null) : null;
  } catch {
    /* storage unavailable */
  }
  return parseWatchState(raw, legacy, defaults(bayId));
}

function commit(bayId: string, next: WatchState): void {
  states.set(bayId, next);
  try {
    storage()?.setItem(TABLES_KEY_PREFIX + bayId, JSON.stringify({ v: 1, active: next.active, tables: next.tables }));
  } catch {
    /* storage unavailable or full */
  }
  for (const f of [...listeners]) f(bayId);
}

/** The bay's watch tables (immutable; a new object after every change). */
export function getWatchState(bayId: string): WatchState {
  let s = states.get(bayId);
  if (!s) {
    s = load(bayId);
    states.set(bayId, s);
  }
  return s;
}

/** Be told when any bay's watch tables change. Returns the unsubscribe function. */
export function subscribeWatch(fn: (bayId: string) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Forget the in-memory copies so the next read loads from storage again (tests). */
export function resetWatchCache(): void {
  states.clear();
}

const tableAt = (s: WatchState, index: number | undefined): number => (index === undefined ? s.active : index);
const validIndex = (s: WatchState, i: number) => Number.isInteger(i) && i >= 0 && i < s.tables.length;

function updateTable(bayId: string, index: number | undefined, fn: (rows: readonly WatchRow[]) => readonly WatchRow[]): void {
  const s = getWatchState(bayId);
  const i = tableAt(s, index);
  if (!validIndex(s, i)) return;
  const rows = fn(s.tables[i].rows);
  if (rows === s.tables[i].rows) return;
  commit(bayId, { ...s, tables: s.tables.map((t, k) => (k === i ? { ...t, rows } : t)) });
}

// ---------------------------------------------------------------------------- tables

export function listTables(bayId: string): string[] {
  return getWatchState(bayId).tables.map((t) => t.name);
}

export function activeTableIndex(bayId: string): number {
  return getWatchState(bayId).active;
}

/** A table (default: the active one). */
export function getTable(bayId: string, index?: number): WatchTable | undefined {
  const s = getWatchState(bayId);
  return s.tables[tableAt(s, index)];
}

export function setActiveTable(bayId: string, index: number): void {
  const s = getWatchState(bayId);
  if (validIndex(s, index) && index !== s.active) commit(bayId, { ...s, active: index });
}

/** Add an empty table at the end and make it active. Returns an error message or null. */
export function addTable(bayId: string, name?: string): string | null {
  const s = getWatchState(bayId);
  if (s.tables.length >= MAX_TABLES) return `At most ${MAX_TABLES} watch tables`;
  const names = s.tables.map((t) => t.name);
  const n = name === undefined ? uniqueTableName(names, 'Watch', true) : name.trim();
  const err = validateTableName(n, names);
  if (err) return err;
  commit(bayId, { active: s.tables.length, tables: [...s.tables, { name: n, rows: [] }] });
  return null;
}

/** Rename a table. Returns an error message or null. */
export function renameTable(bayId: string, index: number, name: string): string | null {
  const s = getWatchState(bayId);
  if (!validIndex(s, index)) return 'No such table';
  const n = name.trim();
  const err = validateTableName(
    n,
    s.tables.filter((_, i) => i !== index).map((t) => t.name),
  );
  if (err) return err;
  if (n !== s.tables[index].name) commit(bayId, { ...s, tables: s.tables.map((t, i) => (i === index ? { ...t, name: n } : t)) });
  return null;
}

/** Delete a table. Deleting the only table leaves one empty "Watch 1". */
export function deleteTable(bayId: string, index: number): void {
  const s = getWatchState(bayId);
  if (!validIndex(s, index)) return;
  if (s.tables.length === 1) {
    commit(bayId, { active: 0, tables: [{ name: 'Watch 1', rows: [] }] });
    return;
  }
  const tables = s.tables.filter((_, i) => i !== index);
  const active = index < s.active ? s.active - 1 : Math.min(s.active, tables.length - 1);
  commit(bayId, { active, tables });
}

/** Copy a table (rows and styles) right after it, named "<name> copy", and make the copy active. Returns an error message or null. */
export function duplicateTable(bayId: string, index: number): string | null {
  const s = getWatchState(bayId);
  if (!validIndex(s, index)) return 'No such table';
  if (s.tables.length >= MAX_TABLES) return `At most ${MAX_TABLES} watch tables`;
  const src = s.tables[index];
  const name = uniqueTableName(
    s.tables.map((t) => t.name),
    `${src.name.slice(0, MAX_TABLE_NAME - 9)} copy`,
  );
  const tables = [...s.tables];
  tables.splice(index + 1, 0, { name, rows: src.rows.map((r) => ({ ...r })) });
  commit(bayId, { active: index + 1, tables });
  return null;
}

// ---------------------------------------------------------------------------- rows

/** Index of a path in a table (case-insensitive; default: the active table), or -1. */
export function findRow(bayId: string, path: string, table?: number): number {
  const k = lc(path.trim());
  return getTable(bayId, table)?.rows.findIndex((r) => lc(r.path) === k) ?? -1;
}

export interface AddRowOptions {
  /** Table index (default: the active table) */
  table?: number;
  /** Insert position (default: at the end) */
  at?: number;
  style?: WatchStyle;
}

/** Add a path (no duplicates, case-insensitive). Returns false when it was empty, already there or the table is full. */
export function addRow(bayId: string, path: string, opts: AddRowOptions = {}): boolean {
  const p = cleanPath(path);
  if (!p) return false;
  let added = false;
  updateTable(bayId, opts.table, (rows) => {
    if (rows.length >= MAX_ROWS || rows.some((r) => lc(r.path) === lc(p))) return rows;
    const at = opts.at === undefined ? rows.length : Math.max(0, Math.min(rows.length, Math.trunc(opts.at)));
    const next = [...rows];
    next.splice(at, 0, opts.style && WATCH_STYLES.includes(opts.style) ? { path: p, style: opts.style } : { path: p });
    added = true;
    return next;
  });
  return added;
}

export function removeRow(bayId: string, index: number, table?: number): void {
  updateTable(bayId, table, (rows) => (index >= 0 && index < rows.length ? rows.filter((_, i) => i !== index) : rows));
}

/** Move row `from` so that it ends up at index `to`. */
export function moveRow(bayId: string, from: number, to: number, table?: number): void {
  updateTable(bayId, table, (rows) => {
    if (from < 0 || from >= rows.length) return rows;
    const t = Math.max(0, Math.min(rows.length - 1, Math.trunc(to)));
    if (t === from) return rows;
    const next = [...rows];
    const [r] = next.splice(from, 1);
    next.splice(t, 0, r);
    return next;
  });
}

/** Set (or with undefined, clear) a row's display style. */
export function setRowStyle(bayId: string, index: number, style: WatchStyle | undefined, table?: number): void {
  updateTable(bayId, table, (rows) => {
    const r = rows[index];
    if (!r || r.style === style || (style !== undefined && !WATCH_STYLES.includes(style))) return rows;
    return rows.map((x, i) => (i === index ? (style ? { path: x.path, style } : { path: x.path }) : x));
  });
}

// ---------------------------------------------------------------------------- the original single-list API (active table)

/** Paths of the active table. */
export function getWatch(bayId: string): string[] {
  return (getTable(bayId)?.rows ?? []).map((r) => r.path);
}

/** Replace the active table's paths (trimmed, no blanks or duplicates); rows that stay keep their style. */
export function setWatch(bayId: string, list: string[]): void {
  updateTable(bayId, undefined, (rows) => {
    const styles = new Map(rows.map((r) => [lc(r.path), r.style]));
    return cleanRows(list).map((r) => {
      const style = styles.get(lc(r.path));
      return style ? { path: r.path, style } : r;
    });
  });
}

/** Add a path to the active table (no duplicates, case-insensitive). Returns false when it was already there. */
export function addWatch(bayId: string, path: string): boolean {
  return addRow(bayId, path);
}

export function removeWatch(bayId: string, path: string): void {
  const k = lc(path.trim());
  updateTable(bayId, undefined, (rows) => (rows.some((r) => lc(r.path) === k) ? rows.filter((r) => lc(r.path) !== k) : rows));
}
