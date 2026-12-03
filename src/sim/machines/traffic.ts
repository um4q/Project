/**
 * Traffic Light Intersection - PLACEHOLDER (replaced by the machine implementation).
 */
import { BaseMachine } from '../machineBase';
import type { MachineDef } from '../types';

class Placeholder extends BaseMachine {
  readonly state = {};
  protected update(): void {}
  reset(): void {}
}

export const trafficDef: MachineDef = {
  kind: 'traffic',
  title: 'Traffic Light Intersection',
  description: 'Traffic Light Intersection (simulation not built yet).',
  io: {
    inputs: [
      { point: 8, tag: 'Start_PB', description: 'Start pushbutton (N/O)' },
      { point: 9, tag: 'Stop_PB', description: 'Stop pushbutton (N/C)' },
    ],
    outputs: [
      { point: 0, tag: 'NS_Red', description: 'North-south red' },
      { point: 1, tag: 'NS_Amber', description: 'North-south amber' },
      { point: 2, tag: 'NS_Green', description: 'North-south green' },
      { point: 5, tag: 'EW_Red', description: 'East-west red' },
      { point: 6, tag: 'EW_Amber', description: 'East-west amber' },
      { point: 7, tag: 'EW_Green', description: 'East-west green' },
    ],
  },
  create: () => new Placeholder(),
  sample: { rungs: [] },
};
