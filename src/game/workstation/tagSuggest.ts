/**
 * Operand autocomplete for the inline operand editor (pure, no React): tags
 * of the program and controller scope, structure members (`Tmr.DN`,
 * `Cnt.ACC`...), routines for JSR and labels for JMP, ranked so the tags
 * whose type fits the operand come first. Also the "undefined tag" check.
 */
import { BUILTIN_STRUCTS, getInstruction, parseRung, walkRung, type OperandSpec, type ProjectDef, type TagDef } from '../../plc';
import { baseName, findTag, isTagOperand } from './operandInfo';
import { getProgram, getRoutine } from './projectEdit';
import { aoiOperandNames } from './rungEdit';

export type OperandKind = OperandSpec['kind'];

export interface Suggestion {
  /** Text put into the operand */
  text: string;
  /** Type shown next to it, e.g. `TIMER`, `DINT[10]`, `Routine` */
  type: string;
  description?: string;
  /** The type fits the operand */
  fit: boolean;
}

const lc = (s: string) => s.toLowerCase();
const NUMERIC = ['SINT', 'INT', 'DINT', 'REAL'];

/** Names and kinds of an instruction's operands (variadic tails and Add-On Instructions included). */
export function operandSpecs(project: ProjectDef, mnemonic: string, count: number): { name: string; kind?: OperandKind; description?: string }[] {
  const def = getInstruction(mnemonic);
  if (def) {
    const specs = def.operands;
    return Array.from({ length: Math.max(count, def.variadic ? 0 : specs.length) }, (_, i) => {
      const s = i < specs.length ? specs[i] : def.variadic && specs.length ? specs[specs.length - 1] : undefined;
      return s ? { name: s.name, kind: s.kind, description: s.description } : { name: `Operand ${i}` };
    });
  }
  const aoi = project.addOnInstructions?.find((a) => a && typeof a.name === 'string' && lc(a.name) === lc(mnemonic));
  const names = aoi ? aoiOperandNames(aoi) : [];
  return Array.from({ length: Math.max(count, names.length) }, (_, i) => ({ name: names[i] ?? `Operand ${i}`, kind: i === 0 && aoi ? ('tag' as const) : undefined }));
}

function typeText(t: { dataType: string; dims?: number[] }): string {
  return t.dims && t.dims.length ? `${t.dataType}[${t.dims.join(',')}]` : t.dataType;
}

/** Does a value of this type fit an operand of this kind? */
export function typeFits(kind: OperandKind | undefined, dataType: string, dims?: number[]): boolean {
  const t = dataType.toUpperCase();
  const arr = !!dims && dims.length > 0;
  switch (kind) {
    case 'bit':
      return !arr && t === 'BOOL';
    case 'timer':
      return !arr && t === 'TIMER';
    case 'counter':
      return !arr && t === 'COUNTER';
    case 'control':
      return !arr && t === 'CONTROL';
    case 'source':
    case 'dest':
      return !arr && NUMERIC.includes(t);
    case 'array':
      return arr;
    default:
      return true;
  }
}

interface Member {
  name: string;
  dataType: string;
  dims?: number[];
  description?: string;
}

/** Members of a built-in structure or UDT (hidden ones left out). */
function membersOf(project: ProjectDef, dataType: string): Member[] {
  const key = lc(dataType);
  const b = BUILTIN_STRUCTS.find((s) => lc(s.name) === key);
  if (b) return b.members.filter((m) => !m.hidden).map((m) => ({ name: m.name, dataType: m.dataType, dims: m.dims, description: m.description }));
  const u = project.dataTypes?.find((d) => lc(d.name) === key);
  if (u) return (u.members ?? []).filter((m) => !m.hidden).map((m) => ({ name: m.name, dataType: m.dataType, dims: m.dims, description: m.description }));
  return [];
}

/** Tags visible from a program: its own tags first, then controller tags it does not shadow. */
export function visibleTags(project: ProjectDef, program: string): { tag: TagDef; scope: 'Program' | 'Controller' }[] {
  const own = getProgram(project, program)?.tags ?? [];
  const names = new Set(own.map((t) => lc(t.name)));
  return [
    ...own.map((tag) => ({ tag, scope: 'Program' as const })),
    ...(project.tags ?? []).filter((t) => !names.has(lc(t.name))).map((tag) => ({ tag, scope: 'Controller' as const })),
  ];
}

/** Type of a tag path one member deep (`Tmr`, `Tmr.ACC`, `Arr[2]`), for member suggestions. */
function pathType(project: ProjectDef, program: string, path: string): { dataType: string; dims?: number[] } | null {
  const m = /^([A-Za-z_]\w*)((?:\[[^\]]*\])?)((?:\.[A-Za-z_]\w*)*)$/.exec(path.trim());
  if (!m) return null;
  const found = findTag(project, program, m[1]);
  if (!found || found.tag.alias) return null;
  let cur: { dataType: string; dims?: number[] } = { dataType: found.tag.dataType, dims: m[2] ? undefined : found.tag.dims };
  if (m[2] && !(found.tag.dims && found.tag.dims.length)) return null;
  for (const part of m[3].split('.').filter(Boolean)) {
    if (cur.dims && cur.dims.length) return null;
    const mem = membersOf(project, cur.dataType).find((x) => lc(x.name) === lc(part));
    if (!mem) return null;
    cur = { dataType: mem.dataType, dims: mem.dims };
  }
  return cur;
}

function rank(text: string, typed: string): number {
  if (!typed) return 0;
  const t = lc(text);
  const q = lc(typed);
  if (t === q) return 0;
  if (t.startsWith(q)) return 1;
  // a word inside the name: Conveyor_Run for "run"
  if (t.includes(`_${q}`) || t.includes(`.${q}`)) return 2;
  if (t.includes(q)) return 3;
  return -1;
}

/**
 * Suggestions for an operand being typed. `kind` is the operand kind of the
 * instruction (undefined = any tag).
 */
export function suggestOperands(project: ProjectDef, program: string, routine: string, kind: OperandKind | undefined, typed: string, limit = 12): Suggestion[] {
  const q = typed.trim();
  const out: (Suggestion & { r: number })[] = [];
  const push = (s: Suggestion) => {
    const r = rank(s.text, q);
    if (r >= 0) out.push({ ...s, r });
  };
  if (kind === 'immediate') return [];
  if (kind === 'routine') {
    for (const r of getProgram(project, program)?.routines ?? []) if (lc(r.name) !== lc(routine)) push({ text: r.name, type: `${r.type} routine`, fit: true });
  } else if (kind === 'label') {
    const seen = new Set<string>();
    for (const rd of getRoutine(project, program, routine)?.rungs ?? []) {
      try {
        walkRung(parseRung(rd.text ?? '').elements, (el) => {
          if (el.kind === 'instr' && (el.mnemonic === 'LBL' || el.mnemonic === 'JMP')) {
            const n = (el.operands[0] ?? '').trim();
            if (n && n !== '?' && !seen.has(lc(n))) {
              seen.add(lc(n));
              push({ text: n, type: 'Label', fit: true });
            }
          }
        });
      } catch {
        /* unparsable rung */
      }
    }
  } else {
    const dot = q.lastIndexOf('.');
    if (dot > 0) {
      // members of the typed path: `Tmr.` -> Tmr.DN, Tmr.ACC...
      const base = q.slice(0, dot);
      const bt = pathType(project, program, base);
      if (bt && !(bt.dims && bt.dims.length)) {
        const part = q.slice(dot + 1);
        for (const m of membersOf(project, bt.dataType)) {
          const text = `${base}.${m.name}`;
          const r = rank(m.name, part);
          if (r >= 0) out.push({ text, type: typeText(m), description: m.description, fit: typeFits(kind, m.dataType, m.dims), r });
        }
      }
    } else {
      for (const { tag, scope } of visibleTags(project, program)) {
        const type = tag.alias ? `alias ${tag.alias}` : typeText(tag);
        const fitsSelf = tag.alias ? kind === 'bit' || kind === undefined || kind === 'tag' || kind === 'source' || kind === 'dest' : typeFits(kind, tag.dataType, tag.dims);
        push({ text: tag.name, type: `${type}${scope === 'Program' ? ' (program)' : ''}`, description: tag.description, fit: fitsSelf });
        // structure members that fit a bit / number operand (Tmr.DN, Cnt.ACC) once the name is typed
        if (!tag.alias && !(tag.dims && tag.dims.length) && q.length >= 2 && lc(tag.name).startsWith(lc(q)) && (kind === 'bit' || kind === 'source' || kind === 'dest')) {
          for (const m of membersOf(project, tag.dataType)) {
            if (!typeFits(kind, m.dataType, m.dims)) continue;
            out.push({ text: `${tag.name}.${m.name}`, type: typeText(m), description: m.description, fit: true, r: rank(tag.name, q) + 0.5 });
          }
        }
      }
    }
  }
  out.sort((a, b) => Number(b.fit) - Number(a.fit) || a.r - b.r || a.text.localeCompare(b.text));
  return out.slice(0, limit).map(({ r: _r, ...s }) => s);
}

/**
 * The tag an operand names when that tag does not exist (null when it exists,
 * or the operand is a literal, an expression, an I/O address or empty).
 */
export function undefinedTagName(project: ProjectDef, program: string, kind: OperandKind | undefined, text: string): string | null {
  if (kind === 'immediate' || kind === 'routine' || kind === 'label' || kind === 'expression') return null;
  const t = text.trim();
  if (!t || t === '?' || !isTagOperand(t)) return null;
  const base = baseName(t);
  if (base.includes(':')) return null;
  return findTag(project, program, base) ? null : base;
}
