/**
 * Add-On Instruction lookups for the workstation (pure, no React): find an
 * AOI definition, where the project uses it (rung calls, ST calls, tags,
 * UDT members and other AOIs that use it as a data type), and its text for
 * the viewer. A definition is kept as it came from the file and only verify
 * checks its parts, so everything here reads them defensively: a malformed
 * part is a verify error, never a crash of the viewer.
 */
import { parseRung, walkRung, type AOIDef, type ProjectDef } from '../../plc';

const lc = (s: string) => s.toLowerCase();

export function findAoi(p: ProjectDef, name: string): AOIDef | undefined {
  return p.addOnInstructions?.find((a) => lc(a.name) === lc(name));
}

/** A rung / ST line that calls the AOI. */
export interface AoiCall {
  program: string;
  routine: string;
  /** Rung index (ladder) */
  rung?: number;
  /** Line number, 1-based (structured text) */
  line?: number;
}

export interface AoiUsage {
  calls: AoiCall[];
  /** Things that use the AOI as a data type, e.g. "Controller tag 'X'" */
  typeUses: string[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Instruction mnemonics of a rung (falls back to a text match when the rung does not parse). */
function rungCalls(text: string, name: string): boolean {
  try {
    let hit = false;
    walkRung(parseRung(text).elements, (el) => {
      if (el.kind === 'instr' && lc(el.mnemonic) === lc(name)) hit = true;
    });
    return hit;
  } catch {
    // unparsable rung: look for `NAME(` as an instruction call
    return new RegExp(`(^|[^A-Za-z0-9_:.])${escapeRe(name)}\\s*\\(`, 'i').test(text);
  }
}

const sameType = (dataType: unknown, name: string) => typeof dataType === 'string' && !!dataType && lc(dataType.trim()) === lc(name);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** The object entries of a list of an AOI definition ([] when it is not a list). */
const entries = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
/** A value of an AOI definition as text ('' unless it is text or a number). */
const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/** Where `name` is used in the project. */
export function aoiUsage(p: ProjectDef, name: string): AoiUsage {
  const calls: AoiCall[] = [];
  const typeUses: string[] = [];
  const stCall = new RegExp(`(^|[^A-Za-z0-9_.])${escapeRe(name)}\\s*\\(`, 'i');
  for (const prog of p.programs ?? []) {
    for (const r of prog.routines ?? []) {
      if (r.type === 'RLL' && Array.isArray(r.rungs)) {
        r.rungs.forEach((rung, i) => {
          if (rung && typeof rung.text === 'string' && rungCalls(rung.text, name)) calls.push({ program: prog.name, routine: r.name, rung: i });
        });
      } else if (r.type === 'ST' && typeof r.code === 'string') {
        r.code.split('\n').forEach((line, i) => {
          if (stCall.test(line.replace(/\/\/.*$/, ''))) calls.push({ program: prog.name, routine: r.name, line: i + 1 });
        });
      }
    }
    for (const t of prog.tags ?? []) if (sameType(t.dataType, name)) typeUses.push(`Program tag '${prog.name}.${t.name}'`);
  }
  for (const t of p.tags ?? []) if (sameType(t.dataType, name)) typeUses.push(`Controller tag '${t.name}'`);
  for (const u of p.dataTypes ?? []) for (const m of u.members ?? []) if (sameType(m.dataType, name)) typeUses.push(`Data type '${u.name}' member '${m.name}'`);
  for (const a of p.addOnInstructions ?? []) {
    if (lc(a.name) === lc(name)) continue;
    for (const prm of entries(a.parameters)) if (sameType(prm.dataType, name)) typeUses.push(`Add-On Instruction '${a.name}' parameter '${text(prm.name)}'`);
    for (const l of entries(a.localTags)) if (sameType(l.dataType, name)) typeUses.push(`Add-On Instruction '${a.name}' local tag '${text(l.name)}'`);
  }
  return { calls, typeUses };
}

/** "REAL[1000]" ('' parts when the definition has no text there). */
export function aoiTypeText(t: { dataType?: unknown; dims?: unknown }): string {
  const dims = Array.isArray(t.dims) ? t.dims.map(text) : [];
  return dims.length ? `${text(t.dataType)}[${dims.join(',')}]` : text(t.dataType);
}

/**
 * External access of an AOI parameter or local tag ('Read/Write', 'Read Only'
 * or 'None'), '—' when the definition does not say. A value that is not text
 * is shown as '—' (verify reports it).
 */
export function aoiExternalAccess(t: { name?: unknown; externalAccess?: unknown }): string {
  return (typeof t.externalAccess === 'string' && t.externalAccess.trim()) || '—';
}

/** A parameter row of the AOI viewer. */
export interface AoiParameterRow {
  name: string;
  dataType: string;
  usage: string;
  required: boolean;
  visible: boolean;
  externalAccess: string;
  description: string;
}

/** A local tag row of the AOI viewer. */
export interface AoiLocalTagRow {
  name: string;
  /** Data type with the array dimensions, e.g. REAL[1000] */
  type: string;
  externalAccess: string;
  description: string;
}

/** A routine of the AOI viewer. */
export interface AoiRoutineRow {
  name: string;
  type: string;
  /** Function block chain (FBD), null when the routine stores none */
  blocks: string[] | null;
  /** Routine text (RLL or ST), '' when none */
  text: string;
}

/** What the AOI viewer shows of a definition, as text. */
export interface AoiDisplay {
  name: string;
  description: string;
  revision: string;
  parameters: AoiParameterRow[];
  localTags: AoiLocalTagRow[];
  routines: AoiRoutineRow[];
}

/**
 * The viewer's text of an AOI definition. Parts that are missing or of the
 * wrong type (verify errors) are shown empty, and list entries that are not
 * objects are left out, so a malformed definition still renders.
 */
export function aoiDisplay(a: AOIDef): AoiDisplay {
  const d = a as unknown as Record<string, unknown>;
  return {
    name: text(d.name),
    description: text(d.description),
    revision: text(d.revision),
    parameters: entries(d.parameters).map((p) => ({
      name: text(p.name),
      dataType: text(p.dataType),
      usage: text(p.usage),
      required: p.required === true,
      visible: p.visible === true,
      externalAccess: aoiExternalAccess(p),
      description: text(p.description),
    })),
    localTags: entries(d.localTags).map((l) => ({ name: text(l.name), type: aoiTypeText(l), externalAccess: aoiExternalAccess(l), description: text(l.description) })),
    routines: entries(d.routines).map((r) => ({ name: text(r.name), type: text(r.type), blocks: Array.isArray(r.blocks) ? r.blocks.map(text) : null, text: text(r.text) })),
  };
}
