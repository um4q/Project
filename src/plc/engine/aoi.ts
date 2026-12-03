/**
 * Add-On Instruction definitions: verification only. LogixSim keeps AOI
 * definitions (download / upload, display) but does not execute them, so using
 * one as an instruction or as a tag data type is a verify error.
 */
import { MAX_ARRAY_DIMS, type TypeRegistry } from '../core/datatypes';
import { validateName } from '../core/names';
import { getInstruction } from '../ladder/instructions/registry';
import { AOI_EXTERNAL_ACCESS, type AOIDef, type ProjectDef } from './project';
import type { VerifyError } from './routines';

/**
 * Structure types of built-in function blocks (DEDT, SCL, LDLG). They are not
 * engine data types: they are accepted only as data types inside AOI
 * definitions, which are not executed.
 */
export const AOI_BLOCK_TYPES: readonly string[] = ['DEADTIME', 'SCALE', 'LEAD_LAG'];

const BLOCK_TYPES = new Set(AOI_BLOCK_TYPES.map((t) => t.toLowerCase()));
const USAGES = new Set(['Input', 'Output', 'InOut']);
const ROUTINE_TYPES = new Set(['FBD', 'RLL', 'ST']);
const EXTERNAL_ACCESS = new Set<unknown>(AOI_EXTERNAL_ACCESS);
const EXTERNAL_ACCESS_LIST = AOI_EXTERNAL_ACCESS.map((x) => `'${x}'`).join(', ');

/** The verify message for any attempt to run an AOI. */
export function aoiNotExecutableMessage(name: string): string {
  return `Add-On Instruction '${name}' cannot be executed in LogixSim`;
}

/** Declared AOI names by lower-case key (first declaration wins). */
export function addOnInstructionNames(def: Pick<ProjectDef, 'addOnInstructions'>): Map<string, string> {
  const m = new Map<string, string>();
  for (const a of def.addOnInstructions ?? []) {
    if (!a || typeof a.name !== 'string' || !a.name) continue;
    const k = a.name.toLowerCase();
    if (!m.has(k)) m.set(k, a.name);
  }
  return m;
}

const lc = (s: unknown): string => (typeof s === 'string' ? s.toLowerCase() : '');

/**
 * Verify the AOI definitions of a project. `types` must already hold the
 * built-in and user data types.
 */
export function verifyAddOnInstructions(def: ProjectDef, types: TypeRegistry): VerifyError[] {
  const errors: VerifyError[] = [];
  const aois: AOIDef[] = def.addOnInstructions ?? [];
  if (!aois.length) return errors;
  const names = addOnInstructionNames(def);
  const udts = new Map((def.dataTypes ?? []).map((d) => [lc(d?.name), d?.name]));
  const ctags = new Map((def.tags ?? []).map((t) => [lc(t?.name), t?.name]));
  /** AOI key -> AOI keys used as local tag types (nesting) */
  const nested = new Map<string, { local: string; type: string }[]>();
  const seen = new Set<string>();

  for (const a of aois) {
    const name = typeof a?.name === 'string' ? a.name : '';
    const err = (message: string) => errors.push({ severity: 'error', message, aoi: name });
    const label = `Add-On Instruction '${name}'`;
    const ne = validateName(name, 'Add-On Instruction name');
    if (ne) err(ne);
    const key = name.toLowerCase();
    if (seen.has(key)) {
      err(`Duplicate Add-On Instruction '${name}'`);
      continue;
    }
    seen.add(key);
    if (!ne) {
      if (getInstruction(name)) err(`${label} has the same name as the instruction ${name.toUpperCase()}`);
      if (udts.has(key)) err(`${label} has the same name as data type '${udts.get(key)}'`);
      else if (types.has(name)) err(`${label} has the same name as the built-in data type ${types.get(name)!.name}`);
      else if (BLOCK_TYPES.has(key)) err(`${label} has the same name as the built-in function block type ${name.toUpperCase()}`);
      if (ctags.has(key)) err(`${label} has the same name as controller tag '${ctags.get(key)}'`);
    }

    const members = new Set<string>();
    const member = (what: string, mname: unknown): string => {
      const n = typeof mname === 'string' ? mname : '';
      const me = validateName(n, `${label}: ${what} name`);
      if (me) err(me);
      const k = n.toLowerCase();
      if (n && members.has(k)) err(`${label}: duplicate parameter or local tag name '${n}'`);
      members.add(k);
      return n;
    };
    const checkAccess = (what: string, mname: string, access: unknown): void => {
      if (access !== undefined && !EXTERNAL_ACCESS.has(access))
        err(`${label}: ${what} '${mname}' has invalid external access '${String(access)}' (${EXTERNAL_ACCESS_LIST})`);
    };
    /** Returns the AOI key when the type is another AOI. */
    const checkType = (what: string, mname: string, dataType: unknown): string | null => {
      if (typeof dataType !== 'string' || !dataType) {
        err(`${label}: ${what} '${mname}' has no data type`);
        return null;
      }
      const k = dataType.toLowerCase();
      const t = types.get(dataType);
      if (t && !(t.kind === 'struct' && t.origin === 'module')) return null;
      if (BLOCK_TYPES.has(k)) return null;
      if (names.has(k)) {
        if (k === key) err(`${label}: ${what} '${mname}' cannot use the Add-On Instruction itself as its data type`);
        return k;
      }
      err(`${label}: ${what} '${mname}' has unknown data type '${dataType}'`);
      return null;
    };

    if (!Array.isArray(a.parameters)) err(`${label}: parameters must be a list`);
    for (const p of Array.isArray(a.parameters) ? a.parameters : []) {
      const pn = member('parameter', p?.name);
      if (!USAGES.has(p?.usage as string)) err(`${label}: parameter '${pn}' has invalid usage '${p?.usage}' (Input, Output or InOut)`);
      checkType('parameter', pn, p?.dataType);
      checkAccess('parameter', pn, p?.externalAccess);
    }
    if (!Array.isArray(a.localTags)) err(`${label}: localTags must be a list`);
    const uses: { local: string; type: string }[] = [];
    for (const l of Array.isArray(a.localTags) ? a.localTags : []) {
      const ln = member('local tag', l?.name);
      const sub = checkType('local tag', ln, l?.dataType);
      if (sub && sub !== key) uses.push({ local: ln, type: sub });
      checkAccess('local tag', ln, l?.externalAccess);
      const d = l?.dims;
      if (d !== undefined && (!Array.isArray(d) || d.length < 1 || d.length > MAX_ARRAY_DIMS || d.some((n) => !Number.isInteger(n) || n < 1)))
        err(`${label}: local tag '${ln}' has invalid array dimensions (1 to ${MAX_ARRAY_DIMS} positive integers)`);
    }
    nested.set(key, uses);

    if (!Array.isArray(a.routines)) err(`${label}: routines must be a list`);
    const routines = new Set<string>();
    for (const r of Array.isArray(a.routines) ? a.routines : []) {
      const rn = typeof r?.name === 'string' ? r.name : '';
      const re = validateName(rn, `${label}: routine name`);
      if (re) err(re);
      if (rn && routines.has(rn.toLowerCase())) err(`${label}: duplicate routine '${rn}'`);
      routines.add(rn.toLowerCase());
      if (!ROUTINE_TYPES.has(r?.type as string)) err(`${label}: routine '${rn}' has invalid type '${r?.type}' (FBD, RLL or ST)`);
      if (r?.blocks !== undefined && (!Array.isArray(r.blocks) || r.blocks.some((b) => typeof b !== 'string')))
        err(`${label}: routine '${rn}': blocks must be a list of text lines`);
      if (r?.text !== undefined && typeof r.text !== 'string') err(`${label}: routine '${rn}': text must be text`);
    }
  }

  // AOIs nested through local tags must not contain themselves
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (k: string, path: string[]): void => {
    const st = state.get(k);
    if (st === 'done') return;
    if (st === 'visiting') {
      const name = names.get(k)!;
      const loop = [...path.slice(Math.max(0, path.indexOf(name))), name];
      errors.push({ severity: 'error', message: `Add-On Instruction '${name}' contains itself (${loop.join(' -> ')})`, aoi: name });
      return;
    }
    state.set(k, 'visiting');
    for (const u of nested.get(k) ?? []) visit(u.type, [...path, names.get(k)!]);
    state.set(k, 'done');
  };
  for (const k of nested.keys()) visit(k, []);
  return errors;
}
