/**
 * Watch lists per bay, shared by the workstation's Watch pane and the tablet,
 * remembered in localStorage. Plain module state: the UI re-renders on its
 * 10 Hz tick anyway.
 */
import { BAY_LAYOUT } from '../../sim/world';
import type { MachineKind } from '../../sim/types';

const KEY = 'logixsim.watch.';
const lists = new Map<string, string[]>();

/**
 * Starting watch list per machine: the most telling values of the bay's
 * default project (bytronic: the trainee's BytronicsMc_1).
 */
export const DEFAULT_WATCH: Record<MachineKind, string[]> = {
  threeMotor: ['T_Start_M2.ACC', 'T_Start_M3.ACC', 'Stopping', 'T_Stop_M2.ACC', 'T_Stop_M1.ACC'],
  bytronic: [
    'Running',
    'CHAIN_PEG_DETECT',
    'SORT_AREA_DETECT',
    'Clear.ACC',
    'Ring_Queue.ACC',
    'SORTING_SOLENOID',
    'RING_DISPENSING_SOLENOID',
    'ASSEMBLY_DETECT',
    'REJECT_SOLENOID',
    'OUT_VALUE',
    'CNTRL.POS',
  ],
  traffic: ['Running', 'T_NS_Green.ACC', 'T_EW_Green.ACC', 'Cycle_Count.ACC'],
  batchTank: ['TT1', 'LT1', 'Fill1_Tmr.ACC', 'Blend_Tmr.ACC', 'Batch_Count.ACC'],
  inkRun: ['LT1', 'SP_Level_1', 'SP_Level_3', 'SP_Level_4', 'Blend_Tmr.ACC', 'Batch_Count.ACC'],
  flowSkid: ['Flow_Rate', 'Flow_Avg', 'Total_L', 'TT', 'PT', 'Pulse_Ctr.ACC'],
};

function defaults(bayId: string): string[] {
  const kind = BAY_LAYOUT.find((b) => b.id === bayId)?.kind;
  return kind ? [...DEFAULT_WATCH[kind]] : [];
}

function load(bayId: string): string[] {
  try {
    const raw = localStorage.getItem(KEY + bayId);
    if (raw === null) return defaults(bayId);
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : defaults(bayId);
  } catch {
    return defaults(bayId);
  }
}

function store(bayId: string, list: string[]): void {
  try {
    localStorage.setItem(KEY + bayId, JSON.stringify(list));
  } catch {
    /* storage unavailable */
  }
}

export function getWatch(bayId: string): string[] {
  let l = lists.get(bayId);
  if (!l) {
    l = load(bayId);
    lists.set(bayId, l);
  }
  return l;
}

export function setWatch(bayId: string, list: string[]): void {
  const clean = [...new Set(list.map((s) => s.trim()).filter(Boolean))];
  lists.set(bayId, clean);
  store(bayId, clean);
}

/** Add a path (no duplicates, case-insensitive). Returns false when it was already there. */
export function addWatch(bayId: string, path: string): boolean {
  const p = path.trim();
  if (!p) return false;
  const l = getWatch(bayId);
  if (l.some((x) => x.toLowerCase() === p.toLowerCase())) return false;
  setWatch(bayId, [...l, p]);
  return true;
}

export function removeWatch(bayId: string, path: string): void {
  setWatch(
    bayId,
    getWatch(bayId).filter((x) => x.toLowerCase() !== path.toLowerCase()),
  );
}
