/**
 * Add-On Instruction lookups for the workstation (pure, no React): find an
 * AOI definition and where the project uses it (rung calls, ST calls, tags,
 * UDT members and other AOIs that use it as a data type).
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

const sameType = (dataType: string | undefined, name: string) => !!dataType && lc(dataType.trim()) === lc(name);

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
    for (const prm of a.parameters ?? []) if (sameType(prm.dataType, name)) typeUses.push(`Add-On Instruction '${a.name}' parameter '${prm.name}'`);
    for (const l of a.localTags ?? []) if (sameType(l.dataType, name)) typeUses.push(`Add-On Instruction '${a.name}' local tag '${l.name}'`);
  }
  return { calls, typeUses };
}

/** "REAL[1000]" */
export function aoiTypeText(t: { dataType: string; dims?: number[] }): string {
  return t.dims?.length ? `${t.dataType}[${t.dims.join(',')}]` : t.dataType;
}
