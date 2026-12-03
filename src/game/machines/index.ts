/** 3D view per machine kind. Views render in the bay's local frame (see src/sim/world.ts). */
import type { ComponentType } from 'react';
import type { Bay } from '../../sim/bay';
import type { MachineKind } from '../../sim/types';
import { BytronicView } from './BytronicView';
import { TrafficView } from './TrafficView';
import { BatchTankView } from './BatchTankView';
import { InkRunView } from './InkRunView';
import { ThreeMotorView } from './ThreeMotorView';
import { FlowSkidView } from './FlowSkidView';

export const MACHINE_VIEWS: Record<MachineKind, ComponentType<{ bay: Bay }>> = {
  bytronic: BytronicView,
  traffic: TrafficView,
  batchTank: BatchTankView,
  inkRun: InkRunView,
  threeMotor: ThreeMotorView,
  flowSkid: FlowSkidView,
};
