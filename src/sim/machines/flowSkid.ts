/**
 * Flow Skid - PLACEHOLDER (replaced by the machine implementation).
 */
import { BaseMachine } from '../machineBase';
import type { MachineDef } from '../types';

class Placeholder extends BaseMachine {
  readonly state = {};
  protected update(): void {}
  reset(): void {}
}

export const flowSkidDef: MachineDef = {
  kind: 'flowSkid',
  title: 'Flow Skid',
  description: 'Flow Skid (simulation not built yet).',
  io: {
    inputs: [
      { point: 8, tag: 'FT_Pulse', description: 'Turbine flow meter pulse' },
    ],
    outputs: [
    ],
    analogIn: [{ channel: 0, tag: 'TT', description: 'Temperature transmitter', range: '4-20mA', lowEng: -50, highEng: 80, units: 'degC' }, { channel: 1, tag: 'PT', description: 'Pressure transmitter', range: '4-20mA', lowEng: 0, highEng: 800, units: 'kPa' }],
  },
  create: () => new Placeholder(),
  sample: { rungs: [] },
};
