/**
 * Operand helpers for the ladder editor and the tag editor (pure, no React):
 * tag lookup in the editor project, operand descriptions (shown above each
 * operand), alias targets, box-instruction rows with the paths of their live
 * values, and value formatting.
 */
import { BUILTIN_STRUCTS, getInstruction, type LadderInstr, type ProjectDef, type TagDef } from '../../plc';

export interface FoundTag {
  tag: TagDef;
  /** null = controller scope, else the program name */
  scope: string | null;
}

const lc = (s: string) => s.toLowerCase();

/** Find a tag by name: program scope first, then controller scope (case-insensitive). */
export function findTag(project: ProjectDef, program: string | null, name: string): FoundTag | undefined {
  const key = lc(name.trim());
  if (!key) return undefined;
  if (program) {
    const prog = project.programs.find((p) => lc(p.name) === lc(program));
    const t = prog?.tags?.find((x) => lc(x.name) === key);
    if (t) return { tag: t, scope: prog!.name };
  }
  const t = project.tags?.find((x) => lc(x.name) === key);
  return t ? { tag: t, scope: null } : undefined;
}

/** True when the operand text looks like a tag reference (not a literal, '?' or an expression). */
export function isTagOperand(text: string | undefined): boolean {
  if (!text) return false;
  const t = text.trim();
  return /^[A-Za-z_][\w:.[\]]*$/.test(t) && !/\[\s*\]/.test(t);
}

/** Base tag name of an operand: `Sort_Tmr.DN` -> `Sort_Tmr`, `Track[3]` -> `Track`, `Local:1:I.Data.3` -> `Local:1:I`. */
export function baseName(operand: string): string {
  const t = operand.trim();
  const m = /^[A-Za-z_][\w:]*/.exec(t);
  return m ? m[0] : t;
}

const STATUS_DESC: Record<string, string> = {
  fs: 'First scan',
  n: 'Negative result',
  z: 'Zero result',
  v: 'Overflow',
  c: 'Carry',
  minor: 'Minor fault',
};

export interface OperandDescription {
  /** Description text shown above the operand */
  description?: string;
  /** Alias target shown under an alias tag, e.g. `Local:1:I.Data.6` */
  alias?: string;
}

/**
 * Description of an operand as the ladder editor shows it: the tag's own
 * description (alias tags show the alias description), or for raw I/O
 * addresses the description of the alias tag that points at them, else the
 * module description.
 */
export function describeOperand(project: ProjectDef, program: string | null, operand: string | undefined): OperandDescription {
  if (!isTagOperand(operand)) return {};
  const text = operand!.trim();
  const base = baseName(text);
  const whole = text.length === base.length;
  if (/^s:/i.test(text)) {
    const flag = text.slice(2).toLowerCase();
    return STATUS_DESC[flag] ? { description: STATUS_DESC[flag] } : {};
  }
  const found = findTag(project, program, base);
  if (found) {
    return { description: found.tag.description || undefined, alias: whole && found.tag.alias ? found.tag.alias : undefined };
  }
  const io = /^local:(\d+):([ioc])$/i.exec(base);
  if (io) {
    const target = lc(text);
    const all = [...(project.tags ?? []), ...project.programs.flatMap((p) => p.tags ?? [])];
    const aliasTag = all.find((t) => t.alias && lc(t.alias) === target);
    if (aliasTag) return { description: aliasTag.description || aliasTag.name };
    const mod = project.modules?.find((m) => m.slot === Number(io[1]));
    if (mod) return { description: mod.description || mod.catalog };
  }
  return {};
}

/** Alias tag (name) whose target is this raw I/O path, if any. */
export function aliasNameFor(project: ProjectDef, path: string): string | undefined {
  const target = lc(path.trim());
  const all = [...(project.tags ?? []), ...project.programs.flatMap((p) => p.tags ?? [])];
  return all.find((t) => t.alias && lc(t.alias) === target)?.name;
}

// ---------------------------------------------------------------------------- box instructions

export interface BoxRow {
  /** Operand name from the instruction definition, e.g. 'Preset' */
  label: string;
  /** Operand text as written in the rung */
  text: string;
  /** Tag path whose live value is shown under the operand */
  live?: string;
  /**
   * The live value replaces the operand text online (timer/counter Preset and
   * Accum, file Length and Position: immediates copied into the structure).
   */
  inPlace?: boolean;
}

export interface BoxBit {
  name: string;
  path: string;
}

export interface BoxInfo {
  mnemonic: string;
  title: string;
  rows: BoxRow[];
  /** Status bits shown on the right edge (EN/TT/DN...) */
  bits: BoxBit[];
  /** Operand whose description is shown above the box */
  describe?: string;
  known: boolean;
}

const IMMEDIATE_MEMBER: Record<string, string> = { preset: 'PRE', accum: 'ACC', length: 'LEN', position: 'POS' };

const STATUS_BITS: Record<string, string[]> = {
  TON: ['EN', 'TT', 'DN'],
  TOF: ['EN', 'TT', 'DN'],
  RTO: ['EN', 'TT', 'DN'],
  CTU: ['CU', 'DN'],
  CTD: ['CD', 'DN'],
  BSL: ['EN', 'DN', 'ER'],
  BSR: ['EN', 'DN', 'ER'],
  FFL: ['EN', 'DN', 'EM'],
  LFL: ['EN', 'DN', 'EM'],
  FFU: ['EU', 'DN', 'EM'],
  LFU: ['EU', 'DN', 'EM'],
};

/** Rows and status bits of a box instruction, with the tag paths of the live values. */
export function boxInfo(instr: LadderInstr): BoxInfo {
  const def = getInstruction(instr.mnemonic);
  const m = instr.mnemonic.toUpperCase();
  if (!def) {
    return {
      mnemonic: m,
      title: 'Unknown instruction',
      rows: instr.operands.map((o, i) => ({ label: `Operand ${i}`, text: o || '?' })),
      bits: [],
      known: false,
    };
  }
  const specs = def.operands;
  const specAt = (i: number) => (i < specs.length ? specs[i] : def.variadic ? specs[specs.length - 1] : undefined);
  // structure operand (TIMER/COUNTER/CONTROL) for Preset/Accum/Length/Position members
  let structText: string | undefined;
  instr.operands.forEach((o, i) => {
    const k = specAt(i)?.kind;
    if ((k === 'timer' || k === 'counter' || k === 'control') && isTagOperand(o)) structText = o.trim();
  });
  const rows: BoxRow[] = instr.operands.map((o, i) => {
    const spec = specAt(i);
    const text = o && o.trim() ? o.trim() : '?';
    const row: BoxRow = { label: spec?.name ?? `Operand ${i}`, text };
    if (!spec) return row;
    if ((spec.kind === 'source' || spec.kind === 'dest' || spec.kind === 'bit' || spec.kind === 'array') && isTagOperand(text)) row.live = text;
    else if (spec.kind === 'immediate' && structText && IMMEDIATE_MEMBER[spec.name.toLowerCase()]) {
      row.live = `${structText}.${IMMEDIATE_MEMBER[spec.name.toLowerCase()]}`;
      row.inPlace = true;
    }
    return row;
  });
  const bits = structText ? (STATUS_BITS[m] ?? []).map((b) => ({ name: b, path: `${structText}.${b}` })) : [];
  const describe = structText ?? instr.operands.find((o, i) => isTagOperand(o) && specAt(i)?.kind !== 'routine' && specAt(i)?.kind !== 'label');
  return { mnemonic: m, title: def.title, rows, bits, describe: describe?.trim(), known: true };
}

/** Contact / coil shape of a non-box instruction. */
export type SymbolKind = 'contact' | 'coil';

export function symbolKind(instr: LadderInstr): SymbolKind {
  const def = getInstruction(instr.mnemonic);
  return def && (def.kind === 'input' || def.kind === 'either') ? 'contact' : 'coil';
}

/** True when the instruction is drawn as a box. Unknown instructions are boxes. */
export function isBox(instr: LadderInstr): boolean {
  const def = getInstruction(instr.mnemonic);
  return !def || def.box;
}

/** Letter drawn inside a contact/coil symbol ('' for plain XIC / OTE). */
export function symbolLetter(mnemonic: string): string {
  switch (mnemonic.toUpperCase()) {
    case 'XIO':
      return '/';
    case 'OTL':
      return 'L';
    case 'OTU':
      return 'U';
    case 'ONS':
      return 'ONS';
    case 'RES':
      return 'RES';
    case 'JMP':
      return 'JMP';
    case 'LBL':
      return 'LBL';
    case 'MCR':
      return 'MCR';
    case 'AFI':
      return 'AFI';
    case 'NOP':
      return 'NOP';
    default:
      return '';
  }
}

/**
 * Whether a contact/coil is shown "true" (highlighted) online: XIC and coils
 * when the bit is 1, XIO when it is 0. Returns null when the state comes from
 * power flow instead (ONS, JMP, LBL...).
 */
export function symbolTrue(mnemonic: string, bit: number | undefined): boolean | null {
  const m = mnemonic.toUpperCase();
  if (bit === undefined) return null;
  if (m === 'XIC' || m === 'OTE' || m === 'OTL' || m === 'OTU') return bit !== 0;
  if (m === 'XIO') return bit === 0;
  return null;
}

// ---------------------------------------------------------------------------- values

/** Format a live value like the editor shows it (REAL with up to 7 significant digits). */
export function formatValue(v: number | undefined, dataType?: string): string {
  if (v === undefined || Number.isNaN(v)) return '??';
  if (!Number.isFinite(v)) return v > 0 ? '1.$' : '-1.$';
  if (Number.isInteger(v)) return dataType && dataType.toUpperCase() === 'REAL' ? v.toFixed(1) : String(v);
  const s = parseFloat(v.toPrecision(7)).toString();
  return s.includes('e') ? v.toExponential(5) : s;
}

/** Scan time for the status bar: µs below 1 ms, else ms. */
export function fmtScan(us: number): string {
  // browsers coarsen performance.now(), so very fast scans can measure 0
  if (us <= 0) return '< 0.1 ms';
  return us < 1000 ? `${Math.round(us)} µs` : `${(us / 1000).toFixed(2)} ms`;
}

/** Parse a value typed in a watch / tag editor cell. Returns null when invalid. */
export function parseValueInput(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (t === 'true' || t === 'on') return 1;
  if (t === 'false' || t === 'off') return 0;
  if (/^[-+]?16#[0-9a-f_]+$/.test(t)) return parseInt(t.replace(/^([-+]?)16#/, '$1').replace(/_/g, ''), 16);
  if (/^[-+]?2#[01_]+$/.test(t)) return parseInt(t.replace(/^([-+]?)2#/, '$1').replace(/_/g, ''), 2);
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

// ---------------------------------------------------------------------------- tag structure (tag editor)

export const ATOMIC = ['BOOL', 'SINT', 'INT', 'DINT', 'REAL'];

export function isAtomicType(dataType: string): boolean {
  return ATOMIC.includes(dataType.toUpperCase());
}

/** Visible member names of a built-in structure or UDT. */
export function structMembers(project: ProjectDef, dataType: string): { name: string; dataType: string; dims?: number[] }[] {
  const key = lc(dataType);
  const b = BUILTIN_STRUCTS.find((s) => lc(s.name) === key);
  if (b) return b.members.filter((m) => !m.hidden).map((m) => ({ name: m.name, dataType: m.dataType, dims: m.dims }));
  const u = project.dataTypes?.find((d) => lc(d.name) === key);
  if (u) return u.members.filter((m) => !m.hidden).map((m) => ({ name: m.name, dataType: m.dataType, dims: m.dims }));
  return [];
}

export interface ChildPath {
  path: string;
  /** Text shown in the name column */
  label: string;
  dataType: string;
  dims?: number[];
}

/** Children of a tag/member for the tag editor's expand arrow (array elements, then structure members). */
export function childPaths(project: ProjectDef, path: string, dataType: string, dims?: number[], limit = 64): ChildPath[] {
  if (dims && dims.length) {
    const out: ChildPath[] = [];
    const idx = dims.map(() => 0);
    const total = dims.reduce((a, b) => a * b, 1);
    for (let n = 0; n < Math.min(total, limit); n++) {
      const sub = `[${idx.join(',')}]`;
      out.push({ path: `${path}${sub}`, label: `${path}${sub}`, dataType });
      for (let d = dims.length - 1; d >= 0; d--) {
        idx[d]++;
        if (idx[d] < dims[d]) break;
        idx[d] = 0;
      }
    }
    return out;
  }
  return structMembers(project, dataType).map((m) => ({ path: `${path}.${m.name}`, label: `${path}.${m.name}`, dataType: m.dataType, dims: m.dims }));
}

/** Type text shown in the tag editor, e.g. `DINT[16]`. */
export function typeText(t: { dataType: string; dims?: number[] }): string {
  return t.dims && t.dims.length ? `${t.dataType}[${t.dims.join(',')}]` : t.dataType;
}
