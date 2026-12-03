/**
 * Batch Tank - PLACEHOLDER (replaced by the machine implementation).
 */
import { BaseMachine } from '../machineBase';
import type { MachineDef } from '../types';

class Placeholder extends BaseMachine {
  readonly state = {};
  protected update(): void {}
  reset(): void {}
}

export const batchTankDef: MachineDef = {
  kind: 'batchTank',
  title: 'Batch Tank',
  description: 'Batch Tank (simulation not built yet).',
  io: {
    inputs: [
      { point: 0, tag: 'Tank_Full', description: 'Tank full level switch' },
      { point: 1, tag: 'Temp_OK', description: 'Temperature OK' },
      { point: 2, tag: 'Tank_Empty', description: 'Tank empty level switch' },
      { point: 8, tag: 'Start_PB', description: 'Start pushbutton (N/O)' },
    ],
    outputs: [
      { point: 0, tag: 'Fill_Valve_1', description: 'Fill valve 1' },
      { point: 1, tag: 'Fill_Valve_2', description: 'Fill valve 2' },
      { point: 2, tag: 'Drain_Valve', description: 'Drain valve' },
      { point: 3, tag: 'Heater', description: 'Heater' },
      { point: 4, tag: 'Blend_Motor', description: 'Blend motor' },
    ],
  },
  create: () => new Placeholder(),
  sample: { rungs: [] },
};
