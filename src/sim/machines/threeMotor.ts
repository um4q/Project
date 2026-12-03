/**
 * Three-Motor Panel - PLACEHOLDER (replaced by the machine implementation).
 */
import { BaseMachine } from '../machineBase';
import type { MachineDef } from '../types';

class Placeholder extends BaseMachine {
  readonly state = {};
  protected update(): void {}
  reset(): void {}
}

export const threeMotorDef: MachineDef = {
  kind: 'threeMotor',
  title: 'Three-Motor Panel',
  description: 'Three-Motor Panel (simulation not built yet).',
  io: {
    inputs: [
      { point: 8, tag: 'Start_1', description: 'Start 1 pushbutton (N/O)' },
      { point: 9, tag: 'Start_2', description: 'Start 2 pushbutton (N/O)' },
      { point: 12, tag: 'Shut_Down', description: 'Shut down pushbutton (N/C)' },
      { point: 13, tag: 'E_Stop', description: 'Emergency stop (N/C)' },
    ],
    outputs: [
      { point: 0, tag: 'M1', description: 'Motor 1' },
      { point: 1, tag: 'M2', description: 'Motor 2' },
      { point: 2, tag: 'M3', description: 'Motor 3' },
    ],
  },
  create: () => new Placeholder(),
  sample: { rungs: [] },
};
