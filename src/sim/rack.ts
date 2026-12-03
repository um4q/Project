/**
 * The standard bay rack and project generation from a machine's I/O list.
 *
 * Slot 0 controller, slot 1 LX-IQ16 (machine inputs), slot 2 LX-OB16 (machine
 * outputs), slot 3 LX-IQ16 and slot 4 LX-OB16 (spare), slot 5 LX-IF4 (analog
 * in), slot 6 LX-OF2 (analog out).
 */
import { newProject, defaultChannels, catalogEntry, type AnalogChannelConfig, type ModuleDef, type ProjectDef, type TagDef } from '../plc';
import type { MachineDef } from './types';

export const SLOT = { DI: 1, DO: 2, DI_SPARE: 3, DO_SPARE: 4, AI: 5, AO: 6 } as const;

export function rackModules(def: MachineDef): ModuleDef[] {
  const ai: AnalogChannelConfig[] = defaultChannels(catalogEntry('LX-IF4')!);
  for (const a of def.io.analogIn ?? []) ai[a.channel] = { range: a.range, lowEng: a.lowEng, highEng: a.highEng, units: a.units };
  const ao: AnalogChannelConfig[] = defaultChannels(catalogEntry('LX-OF2')!);
  for (const a of def.io.analogOut ?? []) ao[a.channel] = { range: a.range, lowEng: a.lowEng, highEng: a.highEng, units: a.units };
  return [
    { slot: SLOT.DI, catalog: 'LX-IQ16', description: `${def.title} inputs` },
    { slot: SLOT.DO, catalog: 'LX-OB16', description: `${def.title} outputs` },
    { slot: SLOT.DI_SPARE, catalog: 'LX-IQ16', description: 'Spare inputs' },
    { slot: SLOT.DO_SPARE, catalog: 'LX-OB16', description: 'Spare outputs' },
    { slot: SLOT.AI, catalog: 'LX-IF4', description: 'Analog inputs', channels: ai },
    { slot: SLOT.AO, catalog: 'LX-OF2', description: 'Analog outputs', channels: ao },
  ];
}

/** Alias tags for every I/O point of the machine. */
export function ioTags(def: MachineDef): TagDef[] {
  const tags: TagDef[] = [];
  for (const p of def.io.inputs) tags.push({ name: p.tag, dataType: 'BOOL', alias: `Local:${SLOT.DI}:I.Data.${p.point}`, description: p.description });
  for (const p of def.io.outputs) tags.push({ name: p.tag, dataType: 'BOOL', alias: `Local:${SLOT.DO}:O.Data.${p.point}`, description: p.description });
  for (const a of def.io.analogIn ?? [])
    tags.push({ name: a.tag, dataType: 'REAL', alias: `Local:${SLOT.AI}:I.Ch${a.channel}Data`, description: `${a.description} (${a.lowEng}..${a.highEng} ${a.units})` });
  for (const a of def.io.analogOut ?? [])
    tags.push({ name: a.tag, dataType: 'REAL', alias: `Local:${SLOT.AO}:O.Ch${a.channel}Data`, description: `${a.description} (${a.lowEng}..${a.highEng} ${a.units})` });
  return tags;
}

/** Project with the rack and I/O aliases and an empty MainRoutine. */
export function starterProject(def: MachineDef): ProjectDef {
  const p = newProject(controllerName(def));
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

function controllerName(def: MachineDef): string {
  const base = def.title.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/__+/g, '_');
  return (/^[A-Za-z]/.test(base) ? base : `Bay_${base}`).slice(0, 36) + '_PLC';
}
