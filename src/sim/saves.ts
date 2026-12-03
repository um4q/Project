/**
 * Save files per bay (headless, no React).
 *
 * - Built-in saves are the machine's presets (src/sim/presets.ts): read-only,
 *   every get() returns a fresh copy of the preset project.
 * - User saves live in storage (localStorage by default) as one JSON array per
 *   bay under `logixsim.saves.<bayId>`.
 * - The "current" pointer (`logixsim.saves.current.<bayId>`) names the save the
 *   editor project was opened from / last saved to. Without a stored pointer it
 *   is the machine's default preset; an empty stored value means "Untitled"
 *   (a new project that is not in any save file).
 * - An Untitled project imported from a file keeps that file's name (and
 *   description) as a hint under `logixsim.saves.untitled.<bayId>`: the editor
 *   shows it and Save As suggests it. Any other current pointer clears it.
 *
 * User mistakes (bad names, read-only built-ins, malformed files, full storage)
 * come back as `{ ok: false, error }` results, never as exceptions.
 */
import { Controller, type ProjectDef, type VerifyError } from '../plc';
import type { MachineDef, MachineKind, ProjectPreset } from './types';
import { MACHINES } from './machines';
import { defaultPreset, machinePresets } from './presets';
import { rackLayout, rackMismatches } from './rack';

// ---------------------------------------------------------------------------- storage

/** The part of the Web Storage API the store uses (injectable for tests). */
export interface SaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** localStorage, looked up on every call (absent in Node: reads give null, writes throw). */
export const browserStorage: SaveStorage = {
  getItem: (k) => globalThis.localStorage.getItem(k),
  setItem: (k, v) => globalThis.localStorage.setItem(k, v),
  removeItem: (k) => globalThis.localStorage.removeItem(k),
};

/** In-memory storage (tests, or a browser without storage). */
export function memoryStorage(init: Record<string, string> = {}): SaveStorage & { data: Record<string, string> } {
  const data: Record<string, string> = { ...init };
  return {
    data,
    getItem: (k) => (Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null),
    setItem: (k, v) => void (data[k] = String(v)),
    removeItem: (k) => void delete data[k],
  };
}

export const SAVES_KEY_PREFIX = 'logixsim.saves.';
export const CURRENT_KEY_PREFIX = 'logixsim.saves.current.';
export const UNTITLED_KEY_PREFIX = 'logixsim.saves.untitled.';
export const savesKey = (bayId: string) => SAVES_KEY_PREFIX + bayId;
export const currentKey = (bayId: string) => CURRENT_KEY_PREFIX + bayId;
export const untitledKey = (bayId: string) => UNTITLED_KEY_PREFIX + bayId;

// ---------------------------------------------------------------------------- formats

/** `format` of an exported save file. */
export const SAVE_FORMAT = 'logixsim-save';
export const SAVE_FORMAT_VERSION = 1;
export const SAVE_NAME_MAX = 64;
/** File name suffix of exported projects and save files. */
export const SAVE_FILE_EXT = '.lsim.json';

/** A user save file as stored. Times are ms since the epoch. */
export interface StoredSave {
  id: string;
  name: string;
  created: number;
  modified: number;
  description?: string;
  project: ProjectDef;
}

/** Exported save file (`<name>.lsim.json`). */
export interface SaveFileDoc {
  format: typeof SAVE_FORMAT;
  version: typeof SAVE_FORMAT_VERSION;
  /** Machine kind of the bay the save belongs to */
  machine: string;
  name: string;
  description?: string;
  project: ProjectDef;
}

/** Name (and description) an Untitled editor project goes by, e.g. the save file it was imported from. */
export interface UntitledHint {
  name: string;
  description?: string;
}

/** Size of a project, for the Open dialog. */
export interface ProjectStats {
  programs: number;
  routines: number;
  rungs: number;
  tags: number;
  addOnInstructions: number;
}

/** One save file as listed (no project). */
export interface SaveInfo extends ProjectStats {
  id: string;
  name: string;
  /** Built-in (preset) save: read-only */
  builtIn: boolean;
  /** The machine's default built-in (what the bay starts with) */
  isDefault: boolean;
  description?: string;
  /** User saves only */
  created?: number;
  modified?: number;
}

/** A save file with a private copy of its project. */
export interface SaveFile extends SaveInfo {
  project: ProjectDef;
}

export type OpResult = { ok: true } | { ok: false; error: string };
export type SaveResult = { ok: true; save: SaveInfo } | { ok: false; error: string };
export type ExportResult = { ok: true; json: string; fileName: string } | { ok: false; error: string };
export type ImportResult =
  | {
      ok: true;
      save: SaveInfo;
      /** Verify errors of the imported project (the import is kept; it cannot be downloaded until they are fixed) */
      verifyErrors: VerifyError[];
      /** Notes for the user, e.g. a save made for another machine */
      warnings: string[];
    }
  | { ok: false; error: string };

/** A project file read from JSON: an exported save file or a bare project. */
export type ParsedProjectFile =
  | { ok: true; kind: 'save'; project: ProjectDef; name?: string; description?: string; machine?: string }
  | { ok: true; kind: 'project'; project: ProjectDef }
  | { ok: false; error: string };

/** undefined or a string (an optional text field). */
const optText = (v: unknown) => v === undefined || typeof v === 'string';
/** undefined or an array of numbers (array dimensions). */
const optDims = (v: unknown) => v === undefined || (Array.isArray(v) && v.every((n) => typeof n === 'number'));
/** `'<name>'` of an entry, for messages ('' when it has no text name). */
const quoted = (v: unknown) => (isObj(v) && typeof v.name === 'string' && v.name ? ` '${v.name}'` : '');

/** Why a tag entry (controller or program scope) is malformed, or null. */
function tagShapeError(t: unknown, where: string): string | null {
  if (!isObj(t) || typeof t.name !== 'string') return `A tag in ${where} is malformed`;
  if (typeof t.dataType !== 'string') return `Tag '${t.name}' in ${where} has no data type`;
  if (!optText(t.alias) || !optText(t.description) || !optDims(t.dims)) return `Tag '${t.name}' in ${where} is malformed`;
  return null;
}

function tagListError(tags: unknown, where: string): string | null {
  if (tags === undefined) return null;
  if (!Array.isArray(tags)) return `The tag list of ${where} is malformed`;
  for (const t of tags) {
    const e = tagShapeError(t, where);
    if (e) return e;
  }
  return null;
}

/**
 * Shape check of a project read from JSON (not a verify): the controller,
 * tasks, programs, routines, rungs, tags, data types, modules and Add-On
 * Instructions are there, and every field the controller and the workstation
 * read as text or as a list has that type (a number where a catalog number or
 * a tag name belongs would crash them). Whether the values make sense is the
 * verify's job. Returns an error message or null.
 */
export function validateProjectShape(obj: unknown): string | null {
  if (!isObj(obj)) return 'The file is not a LogixSim project (not a JSON object)';
  const o = obj as Partial<ProjectDef>;
  const ctrl: unknown = o.controller;
  if (!isObj(ctrl) || typeof ctrl.name !== 'string') return 'The file has no controller';
  if (!optText(ctrl.catalog)) return 'The controller catalog number in the file is malformed (not text)';
  if (!optText(ctrl.description)) return 'The controller description in the file is malformed (not text)';
  if (!Array.isArray(o.tasks)) return 'The file has no task list';
  for (const t of o.tasks as unknown[]) {
    if (!isObj(t) || typeof t.name !== 'string') return 'A task in the file is malformed';
    if (!Array.isArray(t.programs) || !t.programs.every((p) => typeof p === 'string')) return `Task '${t.name}' has no list of program names`;
  }
  if (!Array.isArray(o.programs) || !o.programs.length) return 'The file has no programs';
  for (const prog of o.programs as unknown[]) {
    if (!isObj(prog) || typeof prog.name !== 'string' || !Array.isArray(prog.routines)) return 'A program in the file is malformed';
    if (!optText(prog.mainRoutine) || !optText(prog.faultRoutine) || !optText(prog.description)) return `Program ${prog.name} is malformed`;
    for (const r of prog.routines as unknown[]) {
      if (!isObj(r) || typeof r.name !== 'string' || typeof r.type !== 'string' || !optText(r.description)) return `A routine in program ${prog.name} is malformed`;
      if (r.type === 'RLL') {
        if (!Array.isArray(r.rungs)) return `Routine ${r.name} has no rungs list`;
        for (let i = 0; i < r.rungs.length; i++) {
          const g: unknown = r.rungs[i];
          if (!isObj(g) || typeof g.text !== 'string' || !optText(g.comment)) return `Rung ${i} of routine ${r.name} is malformed`;
        }
      } else if (r.type === 'ST' && !optText(r.code)) return `Routine ${r.name} is malformed (its code is not text)`;
    }
    const e = tagListError(prog.tags, `program ${prog.name}`);
    if (e) return e;
  }
  if (o.tags !== undefined && !Array.isArray(o.tags)) return 'The controller tag list is malformed';
  const te = tagListError(o.tags, 'the controller tags');
  if (te) return te;
  if (o.modules !== undefined) {
    if (!Array.isArray(o.modules)) return 'The I/O configuration (modules) is malformed';
    for (const m of o.modules as unknown[]) {
      if (!isObj(m) || typeof m.slot !== 'number' || typeof m.catalog !== 'string')
        return `A module${quoted(m)} in the I/O configuration is malformed (it needs a slot number and a catalog number)`;
      if (!optText(m.name) || !optText(m.description)) return `The module in slot ${m.slot} is malformed (its name or description is not text)`;
      if ((m.channels !== undefined && !Array.isArray(m.channels)) || (m.outputChannels !== undefined && !Array.isArray(m.outputChannels)))
        return `The module in slot ${m.slot} is malformed (its channel configuration is not a list)`;
    }
  }
  if (o.dataTypes !== undefined) {
    if (!Array.isArray(o.dataTypes)) return 'The data type list is malformed';
    for (const u of o.dataTypes as unknown[]) {
      if (!isObj(u) || typeof u.name !== 'string' || !Array.isArray(u.members) || !optText(u.description)) return `A data type${quoted(u)} in the file is malformed`;
      for (const mb of u.members as unknown[])
        if (!isObj(mb) || typeof mb.name !== 'string' || typeof mb.dataType !== 'string' || !optText(mb.description) || !optDims(mb.dims))
          return `A member${quoted(mb)} of data type '${u.name}' is malformed`;
    }
  }
  if (!optText(o.faultHandler)) return 'The controller fault handler in the file is malformed (not text)';
  if (o.addOnInstructions !== undefined) {
    if (!Array.isArray(o.addOnInstructions)) return 'The Add-On Instruction list is malformed';
    for (const a of o.addOnInstructions as unknown[]) if (!isObj(a) || typeof a.name !== 'string') return 'An Add-On Instruction in the file is malformed';
  }
  return null;
}

/** Read a `.lsim.json` file: an exported save file ({format:'logixsim-save'}) or a bare ProjectDef. */
export function parseProjectFile(text: string): ParsedProjectFile {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `The file is not valid JSON (${(e as Error).message})` };
  }
  if (obj && typeof obj === 'object' && !Array.isArray(obj) && 'format' in obj) {
    const o = obj as Record<string, unknown>;
    if (o.format !== SAVE_FORMAT) return { ok: false, error: `Unknown file format '${String(o.format)}' (expected a LogixSim save file or project)` };
    if (o.version !== SAVE_FORMAT_VERSION)
      return {
        ok: false,
        error:
          typeof o.version === 'number' && o.version > SAVE_FORMAT_VERSION
            ? `The save file was made by a newer LogixSim (format version ${o.version}); this version reads version ${SAVE_FORMAT_VERSION}`
            : `Unsupported save file version '${String(o.version)}'`,
      };
    const err = validateProjectShape(o.project);
    if (err) return { ok: false, error: err };
    return {
      ok: true,
      kind: 'save',
      project: o.project as ProjectDef,
      name: typeof o.name === 'string' ? o.name : undefined,
      description: typeof o.description === 'string' ? o.description : undefined,
      machine: typeof o.machine === 'string' ? o.machine : undefined,
    };
  }
  const err = validateProjectShape(obj);
  if (err) return { ok: false, error: err };
  return { ok: true, kind: 'project', project: obj as ProjectDef };
}

export function projectStats(p: ProjectDef): ProjectStats {
  let routines = 0;
  let rungs = 0;
  let tags = p.tags?.length ?? 0;
  for (const prog of p.programs ?? []) {
    tags += prog.tags?.length ?? 0;
    for (const r of prog.routines ?? []) {
      routines++;
      if (r.type === 'RLL' && Array.isArray(r.rungs)) rungs += r.rungs.length;
    }
  }
  return { programs: p.programs?.length ?? 0, routines, rungs, tags, addOnInstructions: p.addOnInstructions?.length ?? 0 };
}

/** JSON with sorted object keys and no undefined members: equal for equal projects whatever the key order. */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_k, val) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(val).sort()) if (val[k] !== undefined) out[k] = val[k];
      return out;
    }
    return val;
  });
}

const canonCache = new WeakMap<object, string>();
/** Canonical JSON of a project, cached per object (editor projects are replaced, never mutated). */
function canonOf(p: ProjectDef): string {
  let s = canonCache.get(p);
  if (s === undefined) {
    s = canonicalJson(p);
    canonCache.set(p, s);
  }
  return s;
}

/** Deep equality of two projects, ignoring key order and undefined members. */
export function projectsEqual(a: ProjectDef, b: ProjectDef): boolean {
  return a === b || canonOf(a) === canonOf(b);
}

/** A name usable as a file name (keeps letters, digits, '-', '_', '.'). */
export function saveFileName(name: string): string {
  const base = name.trim().replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[_.]+|_+$/g, '');
  return (base || 'project') + SAVE_FILE_EXT;
}

/** A file's name without its folder and `.lsim.json` / `.json` extension ('' when nothing is left). */
export function fileBaseName(fileName: string): string {
  const base = (fileName ?? '').split(/[\\/]/).pop() ?? '';
  return base.replace(/(\.lsim)?\.json$/i, '').trim();
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

// ---------------------------------------------------------------------------- store

export interface SaveStoreOptions {
  storage?: SaveStorage;
  /** Clock (ms since the epoch) */
  now?: () => number;
}

export class SaveStore {
  private readonly storage: SaveStorage;
  private readonly now: () => number;
  private cacheRaw: string | null | undefined = undefined;
  private cache: StoredSave[] = [];
  private builtInInfo = new Map<string, SaveInfo>();
  private idSeq = 0;
  /** Bumped by every write made through this store (UI memo key) */
  revision = 0;

  constructor(
    readonly bayId: string,
    readonly def: MachineDef,
    opts: SaveStoreOptions = {},
  ) {
    this.storage = opts.storage ?? browserStorage;
    this.now = opts.now ?? (() => Date.now());
  }

  // ------------------------------------------------------------------ storage access (never throws)

  private read(key: string): string | null {
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }

  private write(key: string, value: string): string | null {
    try {
      this.storage.setItem(key, value);
      return null;
    } catch (e) {
      return `Could not write to this browser's storage (${(e as Error)?.message ?? 'unavailable'})`;
    }
  }

  private del(key: string): void {
    try {
      this.storage.removeItem(key);
    } catch {
      /* nothing to keep */
    }
  }

  /** Control characters out, trimmed, at most SAVE_NAME_MAX characters ('' when nothing is left). */
  private cleanName(name: string | undefined): string {
    return (name ?? '').replace(new RegExp(CONTROL_CHARS.source, 'g'), ' ').trim().slice(0, SAVE_NAME_MAX).trimEnd();
  }

  private presets(): ProjectPreset[] {
    return machinePresets(this.def);
  }

  private preset(id: string): ProjectPreset | undefined {
    return this.presets().find((p) => p.id === id);
  }

  private isStoredSave(v: unknown): v is StoredSave {
    if (!isObj(v)) return false;
    if (typeof v.id !== 'string' || !v.id || this.preset(v.id)) return false;
    if (typeof v.name !== 'string' || !v.name.trim()) return false;
    if (typeof v.created !== 'number' || typeof v.modified !== 'number') return false;
    if (v.description !== undefined && typeof v.description !== 'string') return false;
    return validateProjectShape(v.project) === null;
  }

  /** User saves as stored (cached while the stored text is unchanged). Callers must not mutate them. */
  private userSaves(): StoredSave[] {
    const raw = this.read(savesKey(this.bayId));
    if (raw === this.cacheRaw) return this.cache;
    let list: StoredSave[] = [];
    if (raw) {
      try {
        const v = JSON.parse(raw);
        if (Array.isArray(v)) {
          // drop malformed entries and repeated ids (first one wins)
          const seen = new Set<string>();
          for (const s of v) {
            if (!this.isStoredSave(s) || seen.has(s.id)) continue;
            seen.add(s.id);
            list.push(s);
          }
        }
      } catch {
        list = [];
      }
    }
    this.cacheRaw = raw;
    this.cache = list;
    return list;
  }

  private writeUserSaves(list: StoredSave[]): string | null {
    const key = savesKey(this.bayId);
    const before = this.read(key);
    // keep unreadable data instead of silently replacing it
    if (before) {
      let readable = false;
      try {
        readable = Array.isArray(JSON.parse(before));
      } catch {
        readable = false;
      }
      if (!readable) this.write(key + '.unreadable', before);
    }
    const raw = JSON.stringify(list);
    const err = this.write(key, raw);
    if (err) return err;
    this.cacheRaw = raw;
    this.cache = list;
    this.revision++;
    return null;
  }

  private newId(): string {
    const taken = new Set(this.userSaves().map((s) => s.id));
    let id: string;
    do id = `user-${this.now().toString(36)}-${(this.idSeq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    while (taken.has(id) || this.preset(id));
    return id;
  }

  private builtIn(p: ProjectPreset): SaveInfo {
    let info = this.builtInInfo.get(p.id);
    if (!info) {
      info = { id: p.id, name: p.name, builtIn: true, isDefault: p.id === defaultPreset(this.def).id, description: p.description, ...projectStats(p.project()) };
      this.builtInInfo.set(p.id, info);
    }
    return { ...info };
  }

  private userInfo(s: StoredSave): SaveInfo {
    const info: SaveInfo = { id: s.id, name: s.name, builtIn: false, isDefault: false, created: s.created, modified: s.modified, ...projectStats(s.project) };
    if (s.description) info.description = s.description;
    return info;
  }

  // ------------------------------------------------------------------ queries

  /** Built-in saves (preset order), then user saves, newest first. */
  list(): SaveInfo[] {
    const users = [...this.userSaves()].sort((a, b) => b.modified - a.modified || b.created - a.created);
    return [...this.presets().map((p) => this.builtIn(p)), ...users.map((s) => this.userInfo(s))];
  }

  info(id: string): SaveInfo | undefined {
    const p = this.preset(id);
    if (p) return this.builtIn(p);
    const s = this.userSaves().find((x) => x.id === id);
    return s ? this.userInfo(s) : undefined;
  }

  /** A save with its own copy of the project (built-ins: a fresh preset project). */
  get(id: string): SaveFile | undefined {
    const p = this.preset(id);
    if (p) return { ...this.builtIn(p), project: p.project() };
    const s = this.userSaves().find((x) => x.id === id);
    return s ? { ...this.userInfo(s), project: structuredClone(s.project) } : undefined;
  }

  isBuiltIn(id: string): boolean {
    return !!this.preset(id);
  }

  /** Find a save by name (case-insensitive, trimmed). */
  findByName(name: string): SaveInfo | undefined {
    const k = name.trim().toLowerCase();
    return this.list().find((s) => s.name.toLowerCase() === k);
  }

  /**
   * Check a save name: trimmed, 1..64 characters, no control characters, unique
   * (case-insensitive) among built-in and user saves except `exceptId`.
   */
  checkName(name: string, exceptId?: string): { ok: true; name: string } | { ok: false; error: string } {
    const n = (name ?? '').trim();
    if (!n) return { ok: false, error: 'Enter a name for the save file' };
    if (n.length > SAVE_NAME_MAX) return { ok: false, error: `Save file names are at most ${SAVE_NAME_MAX} characters (this one has ${n.length})` };
    if (CONTROL_CHARS.test(n)) return { ok: false, error: 'Save file names cannot contain control characters' };
    const clash = this.list().find((s) => s.id !== exceptId && s.name.toLowerCase() === n.toLowerCase());
    if (clash) return { ok: false, error: `A save file named '${clash.name}' already exists${clash.builtIn ? ' (built-in)' : ''}` };
    return { ok: true, name: n };
  }

  /** `base` if it is free, else `base 2`, `base 3`... (trimmed to the name limit). */
  uniqueName(base: string): string {
    const clean = (base ?? '').replace(new RegExp(CONTROL_CHARS.source, 'g'), ' ').trim() || 'Project';
    const fit = (s: string, suffix: string) => s.slice(0, SAVE_NAME_MAX - suffix.length).trimEnd() + suffix;
    const taken = new Set(this.list().map((s) => s.name.toLowerCase()));
    let n = fit(clean, '');
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = fit(clean, ` ${i}`);
    return n;
  }

  // ------------------------------------------------------------------ current pointer

  /** Id of the save the editor project belongs to; null = Untitled. Defaults to the machine's default preset. */
  currentId(): string | null {
    const raw = this.read(currentKey(this.bayId));
    if (raw === null) return defaultPreset(this.def).id;
    if (raw === '') return null;
    return this.info(raw) ? raw : defaultPreset(this.def).id;
  }

  current(): SaveInfo | null {
    const id = this.currentId();
    return id ? (this.info(id) ?? null) : null;
  }

  /** Make `id` the current save (null: Untitled, without a name hint). */
  setCurrent(id: string | null): OpResult {
    if (id === null) return this.setUntitled();
    if (!this.info(id)) return { ok: false, error: `No save file '${id}'` };
    const err = this.write(currentKey(this.bayId), id);
    if (err) return { ok: false, error: err };
    this.del(untitledKey(this.bayId));
    this.revision++;
    return { ok: true };
  }

  /**
   * Make the editor project Untitled. `hint` (e.g. the name and description of
   * an imported save file) is what the editor calls it and what Save As
   * suggests until it is saved; without one it is just "Untitled".
   */
  setUntitled(hint?: { name?: string; description?: string }): OpResult {
    const err = this.write(currentKey(this.bayId), '');
    if (err) return { ok: false, error: err };
    const name = this.cleanName(hint?.name);
    if (name) {
      const h: UntitledHint = { name };
      const d = hint?.description?.trim();
      if (d) h.description = d;
      this.write(untitledKey(this.bayId), JSON.stringify(h));
    } else this.del(untitledKey(this.bayId));
    this.revision++;
    return { ok: true };
  }

  /** Name hint of the Untitled editor project (null when a save is current or there is no hint). */
  untitledHint(): UntitledHint | null {
    if (this.currentId() !== null) return null;
    const raw = this.read(untitledKey(this.bayId));
    if (!raw) return null;
    try {
      const v = JSON.parse(raw);
      if (!isObj(v)) return null;
      const name = typeof v.name === 'string' ? this.cleanName(v.name) : '';
      if (!name) return null;
      const h: UntitledHint = { name };
      if (typeof v.description === 'string' && v.description.trim()) h.description = v.description.trim();
      return h;
    } catch {
      return null;
    }
  }

  /** Name the editor project goes by: the current save's, else the Untitled hint's, else null. */
  editorName(): { name: string; description?: string } | null {
    const c = this.current();
    if (c) return c.description ? { name: c.name, description: c.description } : { name: c.name };
    return this.untitledHint();
  }

  /**
   * Display name of the current save, e.g. "BytronicsMc_1 (built-in)"; for an
   * Untitled project its name hint (e.g. an imported file's name) or "Untitled".
   */
  currentLabel(): string {
    const c = this.current();
    return c ? `${c.name}${c.builtIn ? ' (built-in)' : ''}` : (this.untitledHint()?.name ?? 'Untitled');
  }

  /** True when `project` differs from the current save (always true for Untitled). */
  isModified(project: ProjectDef): boolean {
    const id = this.currentId();
    if (!id) return true;
    const cur = this.projectFor(id);
    return !cur || !projectsEqual(project, cur);
  }

  /**
   * The stored project of a save without copying it (cached), e.g. to check
   * whether it fits a bay's rack in the Open dialog. Shared: callers must not
   * mutate it (get() returns a private copy).
   */
  storedProject(id: string): Readonly<ProjectDef> | undefined {
    return this.projectFor(id);
  }

  private projectCache = new Map<string, { key: string | null; project: ProjectDef }>();
  /** The stored project of a save (shared, read-only use). */
  private projectFor(id: string): ProjectDef | undefined {
    const p = this.preset(id);
    const raw = p ? null : this.read(savesKey(this.bayId));
    const hit = this.projectCache.get(id);
    if (hit && hit.key === raw) return hit.project;
    const project = p ? p.project() : this.userSaves().find((s) => s.id === id)?.project;
    if (project) this.projectCache.set(id, { key: raw, project });
    return project;
  }

  // ------------------------------------------------------------------ changes

  /** New user save from `project`. Does not change the current pointer. */
  saveAs(name: string, project: ProjectDef, description?: string): SaveResult {
    const n = this.checkName(name);
    if (!n.ok) return n;
    const shape = validateProjectShape(project);
    if (shape) return { ok: false, error: shape };
    const t = this.now();
    const s: StoredSave = { id: this.newId(), name: n.name, created: t, modified: t, project: JSON.parse(JSON.stringify(project)) };
    const d = description?.trim();
    if (d) s.description = d;
    const err = this.writeUserSaves([...this.userSaves(), s]);
    return err ? { ok: false, error: err } : { ok: true, save: this.userInfo(s) };
  }

  private readOnly(id: string, what: string): string | null {
    const p = this.preset(id);
    if (p) return `'${p.name}' is a built-in save file and cannot be ${what}. Use Save As or Duplicate to make your own copy.`;
    if (!this.userSaves().some((s) => s.id === id)) return `No save file '${id}'`;
    return null;
  }

  private update(id: string, fn: (s: StoredSave) => StoredSave): SaveResult {
    let out: StoredSave | undefined;
    const list = this.userSaves().map((s) => (s.id === id ? (out = fn(s)) : s));
    if (!out) return { ok: false, error: `No save file '${id}'` };
    const err = this.writeUserSaves(list);
    return err ? { ok: false, error: err } : { ok: true, save: this.userInfo(out) };
  }

  /** Replace the project of a user save (built-ins are read-only). */
  overwrite(id: string, project: ProjectDef): SaveResult {
    const ro = this.readOnly(id, 'overwritten');
    if (ro) return { ok: false, error: ro };
    const shape = validateProjectShape(project);
    if (shape) return { ok: false, error: shape };
    const copy = JSON.parse(JSON.stringify(project)) as ProjectDef;
    return this.update(id, (s) => ({ ...s, modified: Math.max(this.now(), s.created), project: copy }));
  }

  rename(id: string, name: string): SaveResult {
    const ro = this.readOnly(id, 'renamed');
    if (ro) return { ok: false, error: ro };
    const n = this.checkName(name, id);
    if (!n.ok) return n;
    return this.update(id, (s) => ({ ...s, name: n.name, modified: Math.max(this.now(), s.modified) }));
  }

  /** Change (or clear, with '') the description of a user save. */
  describe(id: string, description: string): SaveResult {
    const ro = this.readOnly(id, 'changed');
    if (ro) return { ok: false, error: ro };
    const d = description.trim();
    return this.update(id, (s) => {
      const n: StoredSave = { ...s, modified: Math.max(this.now(), s.modified) };
      if (d) n.description = d;
      else delete n.description;
      return n;
    });
  }

  /** Delete a user save. Deleting the current save makes the editor project Untitled. */
  remove(id: string): OpResult {
    const ro = this.readOnly(id, 'deleted');
    if (ro) return { ok: false, error: ro };
    const wasCurrent = this.read(currentKey(this.bayId)) === id;
    const err = this.writeUserSaves(this.userSaves().filter((s) => s.id !== id));
    if (err) return { ok: false, error: err };
    this.projectCache.delete(id);
    if (wasCurrent) this.setCurrent(null);
    return { ok: true };
  }

  /** Copy any save (built-ins too) into a new user save; default name '<name> copy', made unique. */
  duplicate(id: string, name?: string): SaveResult {
    const src = this.get(id);
    if (!src) return { ok: false, error: `No save file '${id}'` };
    const n = name !== undefined ? name : this.uniqueName(`${src.name} copy`);
    return this.saveAs(n, src.project, src.description);
  }

  /** Save file JSON ({format:'logixsim-save', version:1, machine, name, project}) and a file name for it. */
  exportJson(id: string): ExportResult {
    const s = this.get(id);
    if (!s) return { ok: false, error: `No save file '${id}'` };
    return this.exportProjectJson(s.project, s.name, s.description);
  }

  /**
   * The same save file JSON for a project that is not stored as it is, e.g. the
   * editor project with unsaved changes. `name` falls back to the controller name.
   */
  exportProjectJson(project: ProjectDef, name?: string, description?: string): ExportResult {
    const shape = validateProjectShape(project);
    if (shape) return { ok: false, error: shape };
    const n = this.cleanName(name) || this.cleanName(project.controller.name) || 'Project';
    const doc: SaveFileDoc = { format: SAVE_FORMAT, version: SAVE_FORMAT_VERSION, machine: this.def.kind, name: n, project };
    const d = description?.trim();
    if (d) doc.description = d;
    return { ok: true, json: JSON.stringify(doc, null, 2), fileName: saveFileName(n) };
  }

  /**
   * Notes about a parsed project file for this bay, e.g. a save file made for
   * another machine (named by its title). When the project does not fit this
   * bay's controller and rack, the caller's hardware note says so; otherwise
   * the note warns that the I/O may still differ.
   */
  fileWarnings(parsed: ParsedProjectFile): string[] {
    const warnings: string[] = [];
    if (parsed.ok && parsed.kind === 'save' && parsed.machine && parsed.machine !== this.def.kind) {
      const other = Object.prototype.hasOwnProperty.call(MACHINES, parsed.machine) ? MACHINES[parsed.machine as MachineKind] : undefined;
      const fits = rackMismatches(parsed.project, rackLayout(this.def)).length === 0;
      warnings.push(
        `The file was saved for another machine, ${other ? `the ${other.title}` : `'${parsed.machine}'`}; this bay runs the ${this.def.title}.${fits ? ' Its I/O may not match.' : ''}`,
      );
    }
    return warnings;
  }

  /**
   * Create a user save from a save file or a bare project JSON (an older
   * export). The shape must be valid; verify errors are reported, not refused.
   * Without `name` the file's name (or controller name) is used, made unique.
   */
  importJson(text: string, name?: string): ImportResult {
    const parsed = parseProjectFile(text);
    if (!parsed.ok) return parsed;
    const warnings = this.fileWarnings(parsed);
    let finalName: string;
    if (name !== undefined) {
      const n = this.checkName(name);
      if (!n.ok) return n;
      finalName = n.name;
    } else {
      const base = (parsed.kind === 'save' ? parsed.name : undefined)?.trim() || parsed.project.controller.name?.trim() || 'Imported project';
      finalName = this.uniqueName(base);
    }
    const project = parsed.project;
    let verifyErrors: VerifyError[] = [];
    try {
      verifyErrors = new Controller().verify(structuredClone(project)).errors;
    } catch (e) {
      verifyErrors = [{ severity: 'error', message: `Verify failed: ${(e as Error).message}` }];
    }
    const r = this.saveAs(finalName, project, parsed.kind === 'save' ? parsed.description : undefined);
    if (!r.ok) return r;
    return { ok: true, save: r.save, verifyErrors, warnings };
  }
}

// ---------------------------------------------------------------------------- per-bay instances

const stores = new Map<string, SaveStore>();

/** The save store of a bay (one per bay id, backed by localStorage). */
export function baySaves(bay: { id: string; def: MachineDef }): SaveStore {
  let s = stores.get(bay.id);
  if (!s || s.def !== bay.def) {
    s = new SaveStore(bay.id, bay.def);
    stores.set(bay.id, s);
  }
  return s;
}
