/**
 * Bytronic Industrial Control Trainer - PLACEHOLDER (replaced by the machine implementation).
 */
import { BaseMachine } from '../machineBase';
import type { MachineDef } from '../types';

class Placeholder extends BaseMachine {
  readonly state = {};
  protected update(): void {}
  reset(): void {}
}

export const bytronicDef: MachineDef = {
  kind: 'bytronic',
  title: 'Bytronic Industrial Control Trainer',
  description: 'Bytronic Industrial Control Trainer (simulation not built yet).',
  io: {
    inputs: [
      { point: 0, tag: 'Chain_Peg_Detect', description: 'Chain peg detect (inductive, metal pegs only)' },
      { point: 1, tag: 'Sort_Area_Detect', description: 'Sort area detect (diffuse IR)' },
      { point: 2, tag: 'Hopper_Full', description: 'Assembly hopper full' },
      { point: 3, tag: 'Ring_Assembled', description: 'Ring assembled (capacitive, normally ON, OFF for an assembled part)' },
      { point: 4, tag: 'Assembly_Detect', description: 'Assembly detect (fibre-optic thru-beam)' },
      { point: 5, tag: 'Reject_Area_Detect', description: 'Reject area detect' },
      { point: 6, tag: 'Start_PB', description: 'Start pushbutton (N/O)' },
      { point: 7, tag: 'Stop_PB', description: 'Stop pushbutton (N/C)' },
      { point: 8, tag: 'Belt_Peg_Detect', description: 'Belt peg detect' },
      { point: 9, tag: 'Sort_Sol_Return', description: 'Sort solenoid returned' },
      { point: 10, tag: 'Reject_Sol_Return', description: 'Reject solenoid returned' },
      { point: 11, tag: 'Gauge_Area_Detect', description: 'Gauging head area detect' },
    ],
    outputs: [
      { point: 0, tag: 'Chain_Conveyor', description: 'Chain conveyor motor' },
      { point: 1, tag: 'Sort_Solenoid', description: 'Sorting solenoid' },
      { point: 2, tag: 'Ring_Dispense_Sol', description: 'Ring dispensing solenoid (45 deg cam)' },
      { point: 3, tag: 'Reject_Solenoid', description: 'Reject solenoid' },
      { point: 4, tag: 'Belt_Conveyor', description: 'Belt conveyor motor' },
      { point: 5, tag: 'Gauge_Head_Sol', description: 'Gauging head solenoid' },
    ],
    analogIn: [{ channel: 0, tag: 'Gauge_Head', description: 'Gauging head', range: '0-5V', lowEng: 30, highEng: 35, units: 'mm' }],
  },
  create: () => new Placeholder(),
  sample: { rungs: [] },
};
