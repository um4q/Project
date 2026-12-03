/**
 * Built-in projects per machine. A machine's `presets` list wins; without one
 * the bay offers its sample program as the only built-in.
 */
import type { MachineDef, ProjectPreset } from './types';
import { sampleProject } from './rack';

export const SAMPLE_PRESET_ID = 'sample';

export function machinePresets(def: MachineDef): ProjectPreset[] {
  if (def.presets?.length) return def.presets;
  return [
    {
      id: SAMPLE_PRESET_ID,
      name: `${def.title} sample`,
      description: 'The working sample program for this machine.',
      project: () => sampleProject(def),
      default: true,
    },
  ];
}

export function defaultPreset(def: MachineDef): ProjectPreset {
  const ps = machinePresets(def);
  return ps.find((p) => p.default) ?? ps[0];
}

export function findPreset(def: MachineDef, id: string): ProjectPreset | undefined {
  return machinePresets(def).find((p) => p.id === id);
}
