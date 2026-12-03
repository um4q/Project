/**
 * Ink Colour Run - PLACEHOLDER (replaced by the machine implementation).
 */
import { BaseMachine } from '../machineBase';
import type { MachineDef } from '../types';

class Placeholder extends BaseMachine {
  readonly state = {};
  protected update(): void {}
  reset(): void {}
}

export const inkRunDef: MachineDef = {
  kind: 'inkRun',
  title: 'Ink Colour Run',
  description: 'Ink Colour Run (simulation not built yet).',
  io: {
    inputs: [
      { point: 8, tag: 'START', description: 'Start pushbutton (N/O)' },
    ],
    outputs: [
      { point: 0, tag: 'PMP_1', description: 'Pigment pump 1' },
      { point: 1, tag: 'PMP_2', description: 'Pigment pump 2' },
      { point: 2, tag: 'PMP_3', description: 'Pigment pump 3' },
      { point: 3, tag: 'PMP_4', description: 'Pigment pump 4' },
      { point: 4, tag: 'PMP_5', description: 'Pigment pump 5' },
      { point: 5, tag: 'PMP_6', description: 'Pigment pump 6' },
      { point: 6, tag: 'PMP_7', description: 'Pigment pump 7' },
      { point: 7, tag: 'Blender', description: 'Blender motor' },
    ],
    analogIn: [{ channel: 0, tag: 'LT1', description: 'Mixing tank level transmitter', range: '4-20mA', lowEng: 0, highEng: 2, units: 'm' }],
  },
  create: () => new Placeholder(),
  sample: { rungs: [] },
};
