/**
 * Tag paths for the watch tables (no React): scope prefixes, what a path is
 * (data type, members, description, writable / forceable) in the downloaded
 * project and in the editor project, the children of structures and arrays,
 * and the list of every tag path for the add-tag autocomplete.
 *
 * Path form: tags of the project's first program and controller tags are
 * written plain (`Running`, `Sort_Tmr.ACC`), as everywhere else in the
 * workstation. Tags of any other program are written `Program:<name>.<tag>`.
 */
import {
  IOSystem,
  TagDatabase,
  catalogEntry,
  compileRef,
  isRefError,
  parseTagPath,
  type AtomicTypeName,
  type Controller,
  type DataType,
  type ProjectDef,
  type Ref,
  type Runtime,
  type Scope,
  type Tag,
} from '../../plc';
import { describeOperand } from './operandInfo';

const lc = (s: string) => s.toLowerCase();

// ---------------------------------------------------------------------------- scope prefixes

export interface ScopedPath {
  /** Program scope to resolve in (null = controller scope only) */
  program: string | null;
  /** The path inside that scope */
  path: string;
  /** True when the path named its program (`Program:<name>.`) */
  explicit: boolean;
}

const PROGRAM_PREFIX = /^program:([A-Za-z_]\w*)\.(.+)$/i;

/** Split `Program:<name>.<path>`; a plain path resolves in the first program (then controller scope). */
export function splitScope(project: ProjectDef | null | undefined, path: string): ScopedPath {
  const p = path.trim();
  const m = PROGRAM_PREFIX.exec(p);
  if (m) return { program: m[1], path: m[2], explicit: true };
  return { program: firstProgram(project), path: p, explicit: false };
}

function firstProgram(project: ProjectDef | null | undefined): string | null {
  const n = project?.programs?.[0]?.name;
  return typeof n === 'string' && n ? n : null;
}

/** The watch path of `inner` (a tag or member path) in a tag editor scope (null = controller). */
export function scopedPath(project: ProjectDef, scope: string | null, inner: string): string {
  if (!scope) return inner;
  const first = firstProgram(project);
  return first && lc(first) === lc(scope) ? inner : `Program:${scope}.${inner}`;
}

/** True when `text` looks like one tag path (letters, digits, _, :, ., constant subscripts). */
export function looksLikeTagPath(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && t.length <= 200 && /^[A-Za-z_][\w:]*(\[\s*\d+(\s*,\s*\d+){0,2}\s*\])?(\.[A-Za-z_\d]\w*(\[\s*\d+(\s*,\s*\d+){0,2}\s*\])?)*$/.test(t);
}

// ---------------------------------------------------------------------------- resolution

export interface PathInfo {
  ok: boolean;
  /** Why the path does not resolve */
  error?: string;
  /** Program the path resolved in (null = controller scope); use it to read / write / force */
  program: string | null;
  /** Path inside that scope */
  inner: string;
  /** Data type (structure or atomic name) */
  dataType: string;
  dims: number[] | null;
  /** Atomic type when the path is one atomic value (not an array) */
  atomic?: AtomicTypeName;
  /** The structure type when the path is a scalar structure */
  type?: DataType;
  writable: boolean;
  /** An I/O point that can be forced */
  forceable: boolean;
  /** Canonical path (aliases expanded), as forces list it */
  canonical?: string;
  /** Description of the named tag (alias tags: their own) */
  tagDescription?: string;
  /** Description of the last member (e.g. TIMER .ACC: "Accumulated time (ms)") */
  memberDescription?: string;
  /** Target of an alias tag named on its own, e.g. `Local:1:I.Data.6` */
  aliasFor?: string;
}

const ENV = (rt: Runtime) => ({ rt, compileIndex: () => null });
const infoCache = new WeakMap<TagDatabase, Map<string, PathInfo>>();

function bad(program: string | null, inner: string, error: string): PathInfo {
  return { ok: false, error, program, inner, dataType: '', dims: null, writable: false, forceable: false };
}

function scopeOf(db: TagDatabase, sp: ScopedPath): { scope: Scope; program: string | null } | string {
  if (!sp.program) return { scope: db.controller, program: null };
  const s = db.programs.get(lc(sp.program));
  if (s) return { scope: s, program: s.name };
  return sp.explicit ? `Unknown program '${sp.program}'` : { scope: db.controller, program: null };
}

function compile(db: TagDatabase, scope: Scope, text: string): Ref | string {
  let tp;
  try {
    tp = parseTagPath(text);
  } catch (e) {
    return `'${text}' is not a tag path: ${(e as Error).message}`;
  }
  try {
    const r = compileRef(scope, tp, text, ENV(db.rt));
    return isRefError(r) ? r.error : r;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Resolve a watch path in a tag database (cached per database). */
export function resolveIn(db: TagDatabase, project: ProjectDef | null | undefined, path: string): PathInfo {
  let cache = infoCache.get(db);
  if (!cache) {
    cache = new Map();
    infoCache.set(db, cache);
  }
  const sp = splitScope(project, path);
  const key = `${sp.program ?? ''}|${lc(path.trim())}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const info = resolveUncached(db, sp);
  if (cache.size > 4000) cache.clear();
  cache.set(key, info);
  return info;
}

function resolveUncached(db: TagDatabase, sp: ScopedPath): PathInfo {
  const sc = scopeOf(db, sp);
  if (typeof sc === 'string') return bad(sp.program, sp.path, sc);
  const r = compile(db, sc.scope, sp.path);
  if (typeof r === 'string') return bad(sc.program, sp.path, r);
  const t = r.info.type;
  const scalar = !r.info.dims;
  const info: PathInfo = {
    ok: true,
    program: sc.program,
    inner: sp.path,
    dataType: t.name,
    dims: r.info.dims ? [...r.info.dims] : null,
    atomic: r.kind === 'atomic' ? r.atype : undefined,
    type: scalar && t.kind === 'struct' ? t : undefined,
    writable: r.writable,
    forceable: r.kind === 'atomic' && !!r.tag?.module && r.tag.module.connection !== 'C',
    canonical: r.canonical,
    tagDescription: (r.namedTag ?? r.tag)?.def.description || undefined,
    aliasFor: r.namedTag?.def.alias && lc(r.namedTag.name) === lc(sp.path) ? r.namedTag.def.alias : undefined,
  };
  // description of the last member: the member definition in its parent's structure
  const m = /^(.*)\.([A-Za-z_]\w*)$/.exec(sp.path);
  if (m) {
    const parent = compile(db, sc.scope, m[1]);
    if (typeof parent !== 'string' && parent.kind === 'struct') info.memberDescription = parent.stype.memberIndex.get(lc(m[2]))?.description || undefined;
  }
  return info;
}

// ---------------------------------------------------------------------------- the editor project's tags

const editorDbs = new WeakMap<ProjectDef, TagDatabase>();

/**
 * A tag database of the editor project (data types, module I/O, controller and
 * program tags), built leniently: whatever does not verify is left out.
 * Cached per project object.
 */
export function editorDb(project: ProjectDef): TagDatabase {
  let db = editorDbs.get(project);
  if (db) return db;
  db = new TagDatabase();
  const problems: { scope: string; tag: string; message: string }[] = [];
  try {
    db.types.defineUDTs(Array.isArray(project.dataTypes) ? project.dataTypes : []);
  } catch {
    /* bad data types are left out */
  }
  try {
    IOSystem.createModuleTags(db, Array.isArray(project.modules) ? project.modules : []);
  } catch {
    /* bad modules are left out */
  }
  const create = (scope: Scope, tags: unknown) => {
    if (!Array.isArray(tags)) return;
    for (const t of tags) {
      try {
        if (t && typeof t === 'object' && typeof t.name === 'string') db!.createTag(scope, t, problems);
      } catch {
        /* a broken tag is left out */
      }
    }
  };
  create(db.controller, project.tags);
  for (const p of Array.isArray(project.programs) ? project.programs : []) {
    if (!p || typeof p.name !== 'string' || !p.name) continue;
    try {
      create(db.addProgramScope(p.name), p.tags);
    } catch {
      /* duplicate program */
    }
  }
  editorDbs.set(project, db);
  return db;
}

// ---------------------------------------------------------------------------- a watch row's state

export type WatchStatus =
  /** Resolves in the downloaded project: live value */
  | 'live'
  /** Nothing is downloaded; the path is fine in the editor project */
  | 'offline'
  /** The editor project has it but the downloaded project does not (download to see it) */
  | 'pending'
  /** Unknown / invalid path */
  | 'error';

export interface WatchPath {
  status: WatchStatus;
  /** Resolution used for type, value access and members (downloaded project when it resolves there) */
  info: PathInfo;
  /** Description to show: tag description, plus the member's for member paths */
  description: string;
}

/** Everything the watch shows about a path, from the controller (downloaded) and the editor project. */
export function watchPath(c: Controller, project: ProjectDef, path: string): WatchPath {
  const cp = c.compiledProject;
  const edit = resolveIn(editorDb(project), project, path);
  const live = cp ? resolveIn(cp.db, project, path) : null;
  let status: WatchStatus;
  let info: PathInfo;
  if (live?.ok) {
    status = 'live';
    info = live;
  } else if (!cp) {
    status = edit.ok ? 'offline' : 'error';
    info = edit;
  } else if (edit.ok) {
    status = 'pending';
    info = edit;
  } else {
    status = 'error';
    info = live ?? edit;
  }
  const src = edit.ok ? edit : info;
  let tagDesc = src.tagDescription;
  // a raw I/O address: the alias tag that points at it, else the module
  if (src.ok && /^local:/i.test(src.inner)) tagDesc = describeOperand(project, src.program, src.inner).description ?? tagDesc;
  const description = [tagDesc, src.memberDescription].filter(Boolean).join(' · ');
  return { status, info, description };
}

// ---------------------------------------------------------------------------- members

export interface ChildPath {
  path: string;
  /** Short label: `.ACC`, `[3]` */
  label: string;
}

export const CHILD_LIMIT = 64;

/** True when a resolved path has members or elements to expand. */
export function expandable(info: PathInfo): boolean {
  return info.ok && (!!(info.dims && info.dims.length) || info.type?.kind === 'struct');
}

/** Members / elements of a resolved structure or array path (`path` is the full watch path). */
export function childrenOf(info: PathInfo, path: string, limit = CHILD_LIMIT): { children: ChildPath[]; more: number } {
  const base = path.trim();
  if (!info.ok) return { children: [], more: 0 };
  if (info.dims && info.dims.length) {
    const dims = info.dims;
    const total = dims.reduce((a, b) => a * b, 1);
    const idx = dims.map(() => 0);
    const children: ChildPath[] = [];
    for (let n = 0; n < Math.min(total, limit); n++) {
      const sub = `[${idx.join(',')}]`;
      children.push({ path: base + sub, label: sub });
      for (let d = dims.length - 1; d >= 0; d--) {
        idx[d]++;
        if (idx[d] < dims[d]) break;
        idx[d] = 0;
      }
    }
    return { children, more: Math.max(0, total - limit) };
  }
  if (info.type?.kind === 'struct') {
    const members = info.type.members.filter((m) => !m.hidden);
    return { children: members.slice(0, limit).map((m) => ({ path: `${base}.${m.name}`, label: `.${m.name}` })), more: Math.max(0, members.length - limit) };
  }
  return { children: [], more: 0 };
}

// ---------------------------------------------------------------------------- autocomplete

export interface TagSuggestion {
  path: string;
  dataType: string;
  description?: string;
  /** Member depth (0 = a tag) */
  depth: number;
}

export const SUGGEST_MAX = 5000;
const ARRAY_EXPAND = 32;
const ARRAY_STRUCT_EXPAND = 8;
const MAX_DEPTH = 4;
const suggestCache = new WeakMap<ProjectDef, TagSuggestion[]>();

const typeText = (t: DataType, dims: number[] | null) => (dims && dims.length ? `${t.name}[${dims.join(',')}]` : t.name);

/**
 * Every tag path of the editor project: controller and program tags (first
 * program plain, others `Program:<name>.`), structure members (TIMER .ACC .DN,
 * UDT members), the first array elements and the points of digital I/O modules.
 * Cached per project object.
 */
export function allTagPaths(project: ProjectDef): TagSuggestion[] {
  const hit = suggestCache.get(project);
  if (hit) return hit;
  const db = editorDb(project);
  const out: TagSuggestion[] = [];
  const add = (s: TagSuggestion) => out.length < SUGGEST_MAX && out.push(s);

  const expand = (path: string, type: DataType, dims: number[] | null, depth: number, desc: string | undefined, tag: Tag) => {
    if (out.length >= SUGGEST_MAX || depth > MAX_DEPTH) return;
    if (dims && dims.length) {
      const total = dims.reduce((a, b) => a * b, 1);
      const n = Math.min(total, type.kind === 'struct' ? ARRAY_STRUCT_EXPAND : ARRAY_EXPAND);
      const idx = dims.map(() => 0);
      for (let i = 0; i < n; i++) {
        const p = `${path}[${idx.join(',')}]`;
        add({ path: p, dataType: type.name, description: desc, depth });
        if (type.kind === 'struct') expand(p, type, null, depth + 1, desc, tag);
        for (let d = dims.length - 1; d >= 0; d--) {
          idx[d]++;
          if (idx[d] < dims[d]) break;
          idx[d] = 0;
        }
      }
      return;
    }
    if (type.kind !== 'struct') return;
    for (const m of type.members) {
      if (m.hidden) continue;
      const mt = db.types.get(m.dataType);
      if (!mt) continue;
      const mdims = m.dims && m.dims.length ? m.dims : null;
      const p = `${path}.${m.name}`;
      add({ path: p, dataType: typeText(mt, mdims), description: m.description || desc, depth });
      // the points of a digital I/O module: Local:1:I.Data.0 ...
      if (tag.module && mt.kind === 'atomic' && lc(m.name) === 'data') {
        const e = catalogEntry(tag.module.catalog);
        const n = e && ['DI', 'DO', 'DIO'].includes(e.kind) ? (tag.module.connection === 'I' ? e.inputCount : tag.module.connection === 'O' ? e.outputCount : 0) : 0;
        for (let b = 0; b < n; b++) add({ path: `${p}.${b}`, dataType: 'BOOL', description: describeOperand(project, null, `${p}.${b}`).description, depth: depth + 1 });
      }
      expand(p, mt, mdims, depth + 1, desc, tag);
    }
  };

  const fromScope = (scope: Scope, prefix: string, skip?: Scope) => {
    for (const tag of scope.tags.values()) {
      if (skip?.own(tag.name)) continue;
      const path = prefix + tag.name;
      let type = tag.type;
      let dims = tag.dims;
      if (!type) {
        const r = compile(db, scope, tag.name);
        if (typeof r === 'string') {
          add({ path, dataType: tag.def.dataType ?? '', description: tag.description, depth: 0 });
          continue;
        }
        type = r.info.type;
        dims = r.info.dims;
      }
      add({ path, dataType: typeText(type, dims), description: tag.description, depth: 0 });
      // aliases to a single point have nothing below them worth listing
      if (!tag.isAlias) expand(path, type, dims, 1, tag.description, tag);
    }
  };

  const first = firstProgram(project);
  const firstScope = first ? db.programs.get(lc(first)) : undefined;
  if (firstScope) fromScope(firstScope, '');
  fromScope(db.controller, '', firstScope);
  for (const s of db.programs.values()) if (s !== firstScope) fromScope(s, `Program:${s.name}.`);
  suggestCache.set(project, out);
  return out;
}

/**
 * Autocomplete matches for `query`: paths starting with it first, then paths
 * with a part (after `.`, `_`, `:`, `[`) starting with it, then any other
 * paths containing it; tags before members. An empty query lists the tags.
 */
export function suggestTags(all: readonly TagSuggestion[], query: string, limit = 60): TagSuggestion[] {
  const q = lc(query.trim());
  if (!q) return all.filter((s) => s.depth === 0).slice(0, limit);
  const ranked: { s: TagSuggestion; rank: number; i: number }[] = [];
  all.forEach((s, i) => {
    const p = lc(s.path);
    const at = p.indexOf(q);
    if (at < 0) return;
    let rank = 3;
    if (p === q) rank = 0;
    else if (at === 0) rank = 1;
    else if (/[._:[]/.test(p[at - 1])) rank = 2;
    ranked.push({ s, rank, i });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.s.depth - b.s.depth || a.i - b.i);
  return ranked.slice(0, limit).map((x) => x.s);
}
