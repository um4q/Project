/**
 * Immutable edits of the editor project (pure, no React). Every function
 * returns a new ProjectDef (structuredClone + change) and never mutates its
 * input, so the bay's downloaded snapshot and undo-free React state stay safe.
 */
import {
  getInstruction,
  parseRung,
  serializeRung,
  walkRung,
  MAX_ARRAY_DIMS,
  type LadderInstr,
  type VerifyError,
  type ProgramDef,
  type ProjectDef,
  type RLLRoutineDef,
  type RungDef,
  type TagDef,
} from '../../plc';
import { outputGroupStart } from './ladderLayout';

const lc = (s: string) => s.toLowerCase();

export function getProgram(p: ProjectDef, program: string): ProgramDef | undefined {
  return p.programs.find((x) => lc(x.name) === lc(program));
}

export function getRoutine(p: ProjectDef, program: string, routine: string): RLLRoutineDef | undefined {
  const r = getProgram(p, program)?.routines.find((x) => lc(x.name) === lc(routine));
  return r && r.type === 'RLL' ? r : undefined;
}

/** Clone the project and change one ladder routine in place. Throws if the routine does not exist. */
export function updateRoutine(p: ProjectDef, program: string, routine: string, fn: (r: RLLRoutineDef) => void): ProjectDef {
  const next = structuredClone(p);
  const r = getRoutine(next, program, routine);
  if (!r) throw new Error(`Routine ${program}/${routine} not found`);
  fn(r);
  return next;
}

export function setRungText(p: ProjectDef, program: string, routine: string, index: number, text: string): ProjectDef {
  return updateRoutine(p, program, routine, (r) => {
    if (r.rungs[index]) r.rungs[index] = { ...r.rungs[index], text };
  });
}

export function setRungComment(p: ProjectDef, program: string, routine: string, index: number, comment: string): ProjectDef {
  return updateRoutine(p, program, routine, (r) => {
    const rung = r.rungs[index];
    if (!rung) return;
    const c = comment.replace(/\s+$/, '');
    const next: RungDef = { text: rung.text };
    if (c) next.comment = c;
    r.rungs[index] = next;
  });
}

/** Insert a rung at `at` (clamped). Returns the project and the new rung index. */
export function insertRung(p: ProjectDef, program: string, routine: string, at: number, rung: RungDef = { text: '' }): { project: ProjectDef; index: number } {
  let index = 0;
  const project = updateRoutine(p, program, routine, (r) => {
    index = Math.max(0, Math.min(at, r.rungs.length));
    r.rungs.splice(index, 0, { ...rung });
  });
  return { project, index };
}

export function deleteRung(p: ProjectDef, program: string, routine: string, index: number): ProjectDef {
  return updateRoutine(p, program, routine, (r) => {
    if (index >= 0 && index < r.rungs.length) r.rungs.splice(index, 1);
  });
}

/** Move a rung up (-1) or down (+1). Returns the project and the rung's new index. */
export function moveRung(p: ProjectDef, program: string, routine: string, index: number, dir: -1 | 1): { project: ProjectDef; index: number } {
  let to = index;
  const project = updateRoutine(p, program, routine, (r) => {
    const j = index + dir;
    if (index < 0 || index >= r.rungs.length || j < 0 || j >= r.rungs.length) return;
    [r.rungs[index], r.rungs[j]] = [r.rungs[j], r.rungs[index]];
    to = j;
  });
  return { project, index: to };
}

export function setRoutineRungs(p: ProjectDef, program: string, routine: string, rungs: RungDef[]): ProjectDef {
  return updateRoutine(p, program, routine, (r) => {
    r.rungs = rungs.map((x) => ({ ...x }));
  });
}

// ---------------------------------------------------------------------------- names

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Logix-style name check: letters, digits and underscores, starting with a letter or underscore, max 40 chars, no double/trailing underscore. */
export function validateName(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Enter a name';
  if (n.length > 40) return 'Names are at most 40 characters';
  if (!NAME_RE.test(n)) return 'Use letters, digits and _ only, starting with a letter or _';
  if (/__/.test(n) || /_$/.test(n)) return 'Names cannot contain __ or end with _';
  return null;
}

// ---------------------------------------------------------------------------- routines

export function addRoutine(p: ProjectDef, program: string, name: string): { project?: ProjectDef; error?: string } {
  const err = validateName(name);
  if (err) return { error: err };
  const prog = getProgram(p, program);
  if (!prog) return { error: `Program ${program} not found` };
  if (prog.routines.some((r) => lc(r.name) === lc(name.trim()))) return { error: `A routine named '${name.trim()}' already exists` };
  const next = structuredClone(p);
  getProgram(next, program)!.routines.push({ name: name.trim(), type: 'RLL', rungs: [] });
  return { project: next };
}

export function deleteRoutine(p: ProjectDef, program: string, name: string): { project?: ProjectDef; error?: string } {
  const prog = getProgram(p, program);
  if (!prog) return { error: `Program ${program} not found` };
  if (lc(prog.mainRoutine) === lc(name)) return { error: 'The main routine cannot be deleted' };
  if (!prog.routines.some((r) => lc(r.name) === lc(name))) return { error: `Routine ${name} not found` };
  const next = structuredClone(p);
  const np = getProgram(next, program)!;
  np.routines = np.routines.filter((r) => lc(r.name) !== lc(name));
  return { project: next };
}

// ---------------------------------------------------------------------------- tags

/** Tag list of a scope: null = controller tags, else the program's tags. */
export function scopeTags(p: ProjectDef, scope: string | null): TagDef[] {
  return scope ? getProgram(p, scope)?.tags ?? [] : p.tags ?? [];
}

function mutateScope(p: ProjectDef, scope: string | null, fn: (tags: TagDef[]) => TagDef[]): ProjectDef {
  const next = structuredClone(p);
  if (scope) {
    const prog = getProgram(next, scope);
    if (!prog) throw new Error(`Program ${scope} not found`);
    prog.tags = fn(prog.tags ?? []);
  } else {
    next.tags = fn(next.tags ?? []);
  }
  return next;
}

/** Parse array dimensions typed as `16`, `4,4` or `[2,3,4]`. Empty -> undefined. */
export function parseDims(text: string): { dims?: number[]; error?: string } {
  const t = text.trim().replace(/^\[|\]$/g, '').trim();
  if (!t) return {};
  const parts = t.split(/[\s,]+/).filter(Boolean);
  if (parts.length > MAX_ARRAY_DIMS) return { error: `At most ${MAX_ARRAY_DIMS} dimensions` };
  const dims: number[] = [];
  for (const s of parts) {
    if (!/^\d+$/.test(s)) return { error: `'${s}' is not a whole number` };
    const n = Number(s);
    if (n < 1 || n > 100000) return { error: 'Each dimension must be 1..100000' };
    dims.push(n);
  }
  return { dims };
}

export function addTag(p: ProjectDef, scope: string | null, tag: TagDef): { project?: ProjectDef; error?: string } {
  const err = validateName(tag.name);
  if (err) return { error: err };
  const name = tag.name.trim();
  if (scopeTags(p, scope).some((t) => lc(t.name) === lc(name))) return { error: `Tag '${name}' already exists in this scope` };
  if (!tag.alias && !tag.dataType.trim()) return { error: 'Choose a data type' };
  const clean: TagDef = { name, dataType: tag.dataType.trim() || 'BOOL' };
  if (tag.alias && tag.alias.trim()) clean.alias = tag.alias.trim();
  if (tag.dims && tag.dims.length && !clean.alias) clean.dims = [...tag.dims];
  if (tag.description && tag.description.trim()) clean.description = tag.description.trim();
  return { project: mutateScope(p, scope, (tags) => [...tags, clean]) };
}

export function deleteTag(p: ProjectDef, scope: string | null, name: string): ProjectDef {
  return mutateScope(p, scope, (tags) => tags.filter((t) => lc(t.name) !== lc(name)));
}

/** Change fields of a tag. Empty strings clear description / alias. */
export function updateTag(p: ProjectDef, scope: string | null, name: string, patch: Partial<TagDef>): { project?: ProjectDef; error?: string } {
  const tags = scopeTags(p, scope);
  const cur = tags.find((t) => lc(t.name) === lc(name));
  if (!cur) return { error: `Tag '${name}' not found` };
  if (patch.name !== undefined && lc(patch.name.trim()) !== lc(name)) {
    const err = validateName(patch.name);
    if (err) return { error: err };
    if (tags.some((t) => lc(t.name) === lc(patch.name!.trim()))) return { error: `Tag '${patch.name.trim()}' already exists in this scope` };
  }
  const project = mutateScope(p, scope, (list) =>
    list.map((t) => {
      if (lc(t.name) !== lc(name)) return t;
      const n: TagDef = { ...t, ...patch };
      if (patch.name !== undefined) n.name = patch.name.trim();
      if (patch.description !== undefined && !patch.description.trim()) delete n.description;
      if (patch.alias !== undefined && !patch.alias.trim()) delete n.alias;
      if (patch.dims !== undefined && (!patch.dims || !patch.dims.length)) delete n.dims;
      if (patch.dataType !== undefined) delete n.value;
      return n;
    }),
  );
  return { project };
}

// ---------------------------------------------------------------------------- instructions

/** Neutral text of an instruction with '?' operands, e.g. `TON ? ? ?`. */
export function blankInstruction(mnemonic: string): string {
  const def = getInstruction(mnemonic);
  const m = mnemonic.toUpperCase();
  if (!def) return m;
  if (m === 'JSR') return 'JSR ? 0';
  const n = def.variadic ? 0 : def.operands.length;
  return n ? `${m} ${Array(n).fill('?').join(' ')}` : m;
}

function bodyOf(elementsText: string): string {
  return elementsText.replace(/\s*;\s*$/, '').trim();
}

/**
 * Insert an instruction into a rung's neutral text. Conditions (input
 * instructions) go before the trailing output group, everything else at the
 * end. Returns the new text and the selection of the first '?' operand.
 */
export function insertInstructionText(rungText: string, mnemonic: string): { text: string; selStart: number; selEnd: number } {
  const ins = blankInstruction(mnemonic);
  const kind = getInstruction(mnemonic)?.kind;
  let before: string;
  let after = '';
  try {
    const rung = parseRung(rungText);
    const split = kind === 'input' ? outputGroupStart(rung.elements) : rung.elements.length;
    before = bodyOf(serializeRung(rung.elements.slice(0, split)));
    after = bodyOf(serializeRung(rung.elements.slice(split)));
  } catch {
    before = bodyOf(rungText);
  }
  const head = before ? `${before} ` : '';
  const text = `${head}${ins}${after ? ` ${after}` : ''} ;`;
  const q = ins.indexOf('?');
  const selStart = q >= 0 ? head.length + q : head.length + ins.length;
  return { text, selStart, selEnd: q >= 0 ? selStart + 1 : selStart };
}

/** Normalized text of a rung (serializeRung(parseRung)), or the raw text when it does not parse. */
export function normalizeRungText(text: string): string {
  try {
    return serializeRung(parseRung(text));
  } catch {
    return text;
  }
}

/**
 * A routine as editable text: `// comment` lines followed by the rung's
 * neutral text, one rung per line (read back with parseRoutineText).
 */
export function routineAsText(rungs: RungDef[]): string {
  return rungs
    .map((r) => {
      const c = r.comment ? r.comment.split('\n').map((l) => `// ${l}`).join('\n') + '\n' : '';
      return c + (normalizeRungText(r.text || '') || ';');
    })
    .join('\n');
}

// ---------------------------------------------------------------------------- import

/** Basic shape check of an imported .lsim.json project. Returns an error message or null. */
export function validateProjectJson(obj: unknown): string | null {
  if (!obj || typeof obj !== 'object') return 'The file is not a LogixSim project (not a JSON object)';
  const o = obj as Partial<ProjectDef>;
  if (!o.controller || typeof o.controller !== 'object' || typeof o.controller.name !== 'string') return 'The file has no controller';
  if (!Array.isArray(o.tasks)) return 'The file has no task list';
  if (!Array.isArray(o.programs) || !o.programs.length) return 'The file has no programs';
  for (const prog of o.programs) {
    if (!prog || typeof prog.name !== 'string' || !Array.isArray(prog.routines)) return 'A program in the file is malformed';
    for (const r of prog.routines) {
      if (!r || typeof r.name !== 'string') return `A routine in program ${prog.name} is malformed`;
      if (r.type === 'RLL' && !Array.isArray((r as RLLRoutineDef).rungs)) return `Routine ${r.name} has no rungs list`;
    }
  }
  if (o.tags !== undefined && !Array.isArray(o.tags)) return 'The controller tag list is malformed';
  return null;
}

// ---------------------------------------------------------------------------- quick fix

const MEMBER_TYPE: Record<string, string> = {
  tt: 'TIMER',
  en: 'TIMER',
  dn: 'TIMER',
  acc: 'TIMER',
  pre: 'TIMER',
  cu: 'COUNTER',
  cd: 'COUNTER',
  ov: 'COUNTER',
  un: 'COUNTER',
  eu: 'CONTROL',
  em: 'CONTROL',
  er: 'CONTROL',
  ul: 'CONTROL',
  pos: 'CONTROL',
  len: 'CONTROL',
};

/**
 * For an "Undefined tag" verify error on a ladder operand, guess the tag to
 * create from how the operand is used (bit -> BOOL, timer -> TIMER, source /
 * dest -> DINT, `X.DN` -> TIMER, `Arr[3]` -> DINT[16]...). Returns null when no
 * sensible guess exists.
 */
export function undefinedTagFix(p: ProjectDef, err: VerifyError): { name: string; dataType: string; dims?: number[] } | null {
  const m = /Undefined tag '([^']+)'/.exec(err.message);
  if (!m) return null;
  const name = m[1];
  if (validateName(name) !== null) return null;
  let operandText: string | undefined;
  let kind: string | undefined;
  if (err.program && err.routine && err.rung !== undefined && err.element !== undefined) {
    const text = getRoutine(p, err.program, err.routine)?.rungs[err.rung]?.text;
    let instr: LadderInstr | undefined;
    try {
      if (text) walkRung(parseRung(text).elements, (el, info) => {
        if (info.id === err.element && el.kind === 'instr') instr = el;
      });
    } catch {
      /* unparseable rung */
    }
    if (instr) {
      const def = getInstruction(instr.mnemonic);
      const i = err.operand ?? 0;
      operandText = instr.operands[i];
      const spec = def ? (i < def.operands.length ? def.operands[i] : def.variadic ? def.operands[def.operands.length - 1] : undefined) : undefined;
      kind = spec?.kind;
    }
  }
  const rest = operandText ? operandText.trim().slice(name.length) : '';
  const sub = /^\[\s*(\d+)\s*\]/.exec(rest);
  const member = /^(?:\[[^\]]*\])?\.([A-Za-z]+)\b/.exec(rest)?.[1]?.toLowerCase();
  const bitOfInt = /^(?:\[[^\]]*\])?\.\d+$/.test(rest);
  let dataType: string | null = null;
  if (member && MEMBER_TYPE[member]) dataType = MEMBER_TYPE[member];
  else if (bitOfInt) dataType = 'DINT';
  else
    switch (kind) {
      case 'bit':
        dataType = 'BOOL';
        break;
      case 'timer':
        dataType = 'TIMER';
        break;
      case 'counter':
        dataType = 'COUNTER';
        break;
      case 'control':
        dataType = 'CONTROL';
        break;
      case 'tag':
        dataType = member ? null : 'TIMER';
        break;
      case 'source':
      case 'dest':
      case 'array':
      case 'expression':
      case 'param':
      case undefined:
        dataType = member ? null : 'DINT';
        break;
      default:
        dataType = null;
    }
  if (!dataType) return null;
  const dims = sub ? [Math.max(16, Number(sub[1]) + 1)] : kind === 'array' ? [16] : undefined;
  return dims ? { name, dataType, dims } : { name, dataType };
}
