/**
 * Bay racks and project generation from a machine's I/O list.
 *
 * A machine names its controller and rack in MachineDef.rack. Without one it
 * gets the standard rack: slot 0 controller, slot 1 LX-IQ16 (machine inputs),
 * slot 2 LX-OB16 (machine outputs), slot 3 LX-IQ16 and slot 4 LX-OB16 (spare),
 * slot 5 LX-IF4 (analog in), slot 6 LX-OF2 (analog out).
 */
import {
  DEFAULT_CONTROLLER_CATALOG,
  catalogEntry,
  defaultChannels,
  defaultOutputChannels,
  hasAnalogInputs,
  hasAnalogOutputs,
  newProject,
  type AnalogChannelConfig,
  type ModuleDef,
  type ProjectDef,
  type TagDef,
  type VerifyError,
} from '../plc';
import type { AnalogPoint, MachineDef, RackLayout, RackSlots } from './types';

/** Slots of the standard rack. */
export const SLOT = { DI: 1, DO: 2, DI_SPARE: 3, DO_SPARE: 4, AI: 5, AO: 6 } as const;

/** Where the machine points live in the standard rack. */
export const STANDARD_SLOTS: Readonly<RackSlots> = { di: SLOT.DI, do: SLOT.DO, ai: SLOT.AI, ao: SLOT.AO };

/** The standard 7-slot rack for a machine (no analog channel configuration yet, see rackModules). */
export function standardRack(def: MachineDef): RackLayout {
  return {
    controller: { name: controllerName(def), catalog: DEFAULT_CONTROLLER_CATALOG },
    modules: [
      { slot: SLOT.DI, catalog: 'LX-IQ16', description: `${def.title} inputs` },
      { slot: SLOT.DO, catalog: 'LX-OB16', description: `${def.title} outputs` },
      { slot: SLOT.DI_SPARE, catalog: 'LX-IQ16', description: 'Spare inputs' },
      { slot: SLOT.DO_SPARE, catalog: 'LX-OB16', description: 'Spare outputs' },
      { slot: SLOT.AI, catalog: 'LX-IF4', description: 'Analog inputs', channels: defaultChannels(catalogEntry('LX-IF4')!) },
      { slot: SLOT.AO, catalog: 'LX-OF2', description: 'Analog outputs', channels: defaultChannels(catalogEntry('LX-OF2')!) },
    ],
    slots: { ...STANDARD_SLOTS },
  };
}

/** The bay's controller and rack: the machine's own layout, or the standard rack. */
export function rackLayout(def: MachineDef): RackLayout {
  return def.rack ?? standardRack(def);
}

const channelOf = (a: AnalogPoint): AnalogChannelConfig => ({ range: a.range, lowEng: a.lowEng, highEng: a.highEng, units: a.units });

/**
 * The modules of a starter project: the layout's modules, with the channels of
 * the machine's analog points configured (inputs on the analog input slot,
 * outputs on the analog output slot; `outputChannels` on a combination module).
 */
export function rackModules(def: MachineDef): ModuleDef[] {
  const layout = rackLayout(def);
  const modules = layout.modules.map((m) => structuredClone(m));
  const at = (slot: number | undefined) => (slot === undefined ? undefined : modules.find((m) => m.slot === slot));
  const ins = def.io.analogIn ?? [];
  const outs = def.io.analogOut ?? [];
  const ai = at(layout.slots.ai);
  const aiEntry = ai && catalogEntry(ai.catalog);
  if (ai && aiEntry && hasAnalogInputs(aiEntry.kind) && ins.length) {
    const ch = ai.channels ?? defaultChannels(aiEntry);
    for (const a of ins) ch[a.channel] = channelOf(a);
    ai.channels = ch;
  }
  const ao = at(layout.slots.ao);
  const aoEntry = ao && catalogEntry(ao.catalog);
  if (ao && aoEntry && hasAnalogOutputs(aoEntry.kind) && outs.length) {
    if (aoEntry.kind === 'AO') {
      const ch = ao.channels ?? defaultChannels(aoEntry);
      for (const a of outs) ch[a.channel] = channelOf(a);
      ao.channels = ch;
    } else {
      const ch = ao.outputChannels ?? defaultOutputChannels(aoEntry);
      for (const a of outs) ch[a.channel] = channelOf(a);
      ao.outputChannels = ch;
    }
  }
  return modules;
}

/** Alias tags for every I/O point of the machine. */
export function ioTags(def: MachineDef): TagDef[] {
  const { di, do: dout, ai, ao } = rackLayout(def).slots;
  const tags: TagDef[] = [];
  for (const p of def.io.inputs) tags.push({ name: p.tag, dataType: 'BOOL', alias: `Local:${di}:I.Data.${p.point}`, description: p.description });
  for (const p of def.io.outputs) tags.push({ name: p.tag, dataType: 'BOOL', alias: `Local:${dout}:O.Data.${p.point}`, description: p.description });
  if (ai !== undefined)
    for (const a of def.io.analogIn ?? [])
      tags.push({ name: a.tag, dataType: 'REAL', alias: `Local:${ai}:I.Ch${a.channel}Data`, description: `${a.description} (${a.lowEng}..${a.highEng} ${a.units})` });
  if (ao !== undefined)
    for (const a of def.io.analogOut ?? [])
      tags.push({ name: a.tag, dataType: 'REAL', alias: `Local:${ao}:O.Ch${a.channel}Data`, description: `${a.description} (${a.lowEng}..${a.highEng} ${a.units})` });
  return tags;
}

/** Project with the controller, the rack and the I/O aliases and an empty MainRoutine. */
export function starterProject(def: MachineDef): ProjectDef {
  const layout = rackLayout(def);
  const p = newProject(layout.controller.name);
  p.controller.catalog = layout.controller.catalog;
  p.modules = rackModules(def);
  p.tags = ioTags(def);
  return p;
}

/** Starter project plus the machine's sample (working) program. */
export function sampleProject(def: MachineDef): ProjectDef {
  const p = starterProject(def);
  p.tags = [...(p.tags ?? []), ...(def.sample.tags ?? [])];
  const prog = p.programs[0];
  prog.routines = [{ name: 'MainRoutine', type: 'RLL', rungs: def.sample.rungs.map((r) => ({ ...r })) }, ...(def.sample.routines ?? []).map((r) => structuredClone(r))];
  return p;
}

/**
 * A project's alias tags by the address they point at (lower case, e.g.
 * 'local:1:i.data.9' -> 'Sort_Sol_Return'): which tag, if any, a program
 * uses for a wired point. Controller scope first, then program scope; the
 * first alias of an address wins.
 */
export function aliasesByAddress(project: ProjectDef | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!project) return out;
  const add = (tags: readonly TagDef[] | undefined) => {
    for (const t of tags ?? []) {
      const key = t.alias?.trim().toLowerCase();
      if (key && !out.has(key)) out.set(key, t.name);
    }
  };
  add(project.tags);
  for (const prog of project.programs ?? []) add(prog.tags);
  return out;
}

/** Case-insensitive catalog match; tolerant of non-string values from hand-edited or old files. */
const sameCatalog = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/**
 * Where a project does not fit the bay's installed hardware, as download
 * errors: a different controller catalog (a real controller refuses that
 * download), or a module that the rack does not have in that slot (a real
 * module would fail its electronic keying and never connect). Empty when the
 * project fits. Module names, descriptions and channel configuration may
 * differ, and a project may leave installed modules out. A project without a
 * controller catalog is only checked module by module.
 */
export function rackMismatches(project: ProjectDef, rack: RackLayout): VerifyError[] {
  const errors: VerifyError[] = [];
  const err = (message: string) => errors.push({ severity: 'error', message });
  const want = project.controller?.catalog;
  if (want && !sameCatalog(want, rack.controller.catalog))
    err(`Wrong controller type: the project is for '${want}', but this bay's controller is '${rack.controller.catalog}'. Open a project made for this machine.`);
  for (const m of project.modules ?? []) {
    const have = rack.modules.find((r) => r.slot === m.slot);
    if (!have) err(`Module mismatch in slot ${m.slot}: the project has '${m.catalog}', but slot ${m.slot} of this bay's rack is empty.`);
    else if (!sameCatalog(m.catalog, have.catalog))
      err(`Module mismatch in slot ${m.slot}: the project has '${m.catalog}', but this bay has '${have.catalog}' in slot ${m.slot}.`);
  }
  return errors;
}

function controllerName(def: MachineDef): string {
  const base = def.title.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/__+/g, '_');
  return (/^[A-Za-z]/.test(base) ? base : `Bay_${base}`).slice(0, 36) + '_PLC';
}
