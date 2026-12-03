/** Machine registry: every machine kind and its definition. */
import type { MachineDef, MachineKind } from '../types';
import { bytronicDef } from './bytronic';
import { trafficDef } from './traffic';
import { batchTankDef } from './batchTank';
import { inkRunDef } from './inkRun';
import { threeMotorDef } from './threeMotor';
import { flowSkidDef } from './flowSkid';

export const MACHINES: Record<MachineKind, MachineDef> = {
  bytronic: bytronicDef,
  traffic: trafficDef,
  batchTank: batchTankDef,
  inkRun: inkRunDef,
  threeMotor: threeMotorDef,
  flowSkid: flowSkidDef,
};
