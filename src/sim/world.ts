/**
 * The training plant: six bays on both sides of a central aisle, stepped in
 * fixed 5 ms ticks. Rendering only reads state.
 *
 * World coordinates (metres, Y up):
 *  - Building floor spans x -18..24, z -14..14. The aisle runs along X at z -3.5..3.5.
 *  - North bays (z = -9) face +Z, south bays (z = +9) face -Z (toward the aisle).
 *  - Each bay is 10 m (local x) by 9 m (local z), centred on its placement.
 *    Local frame: +Z = front (aisle side). Machine area: x -4..4, z -3.5..1.5.
 *    Front strip z 1.8..4.5 holds the control panel (x -2.5, z 3), the laptop desk
 *    (x 2.5, z 3.2) and the bay sign; the I/O cabinet stands at (x 4.3, z -3.9).
 *  - The east end (x 17..24) is the classroom / lab bay with workbenches; the
 *    player spawns at (20, 0) facing -X.
 */
import { Bay, PHYSICS_STEP_MS, type BayPlacement } from './bay';
import { MACHINES } from './machines';
import type { MachineKind } from './types';

export const BUILDING = { minX: -18, maxX: 24, minZ: -14, maxZ: 14, height: 7 } as const;
export const AISLE = { minZ: -3.5, maxZ: 3.5 } as const;
export const BAY_SIZE = { x: 10, z: 9 } as const;
export const MACHINE_AREA = { minX: -4, maxX: 4, minZ: -3.5, maxZ: 1.5 } as const;
export const SPAWN = { x: 20, z: 0, yaw: Math.PI / 2 } as const;

export const BAY_LAYOUT: { id: string; kind: MachineKind; placement: BayPlacement }[] = [
  { id: 'bay1', kind: 'threeMotor', placement: { x: -11, z: -9, rotationY: 0 } },
  { id: 'bay2', kind: 'bytronic', placement: { x: 0, z: -9, rotationY: 0 } },
  { id: 'bay3', kind: 'traffic', placement: { x: 11, z: -9, rotationY: 0 } },
  { id: 'bay4', kind: 'batchTank', placement: { x: -11, z: 9, rotationY: Math.PI } },
  { id: 'bay5', kind: 'inkRun', placement: { x: 0, z: 9, rotationY: Math.PI } },
  { id: 'bay6', kind: 'flowSkid', placement: { x: 11, z: 9, rotationY: Math.PI } },
];

/** Max real time simulated per frame (avoids a spiral after a stall). */
const MAX_FRAME_S = 0.1;

export class World {
  readonly bays: Bay[];
  /** Simulated time in seconds */
  time = 0;
  /** Simulation speed multiplier */
  speed = 1;
  paused = false;
  private acc = 0;

  constructor(opts: { restore?: boolean; seed?: number } = {}) {
    this.bays = BAY_LAYOUT.map((b, i) => new Bay(b.id, MACHINES[b.kind], b.placement, (opts.seed ?? 1) + i));
    for (const bay of this.bays) {
      if (opts.restore && bay.restore()) {
        const res = bay.download(bay.project, true);
        if (!res.ok) {
          // keep the saved work in the editor (not downloaded) and run the default project meanwhile
          const saved = bay.project;
          bay.loadDefault(true);
          bay.project = saved;
          bay.dirty = true;
        }
      } else bay.loadDefault(true);
    }
  }

  bay(id: string): Bay | undefined {
    return this.bays.find((b) => b.id === id);
  }

  /** Advance by real time (seconds); runs whole 5 ms ticks. */
  update(realDt: number): void {
    if (this.paused) return;
    this.acc += Math.min(MAX_FRAME_S, Math.max(0, realDt)) * this.speed;
    const step = PHYSICS_STEP_MS / 1000;
    while (this.acc >= step) {
      this.acc -= step;
      this.tick();
    }
  }

  /** One deterministic 5 ms tick of every bay. */
  tick(): void {
    for (const b of this.bays) b.tick();
    this.time += PHYSICS_STEP_MS / 1000;
  }

  /** Run n seconds of simulated time (tests). */
  runFor(seconds: number): void {
    const n = Math.round((seconds * 1000) / PHYSICS_STEP_MS);
    for (let i = 0; i < n; i++) this.tick();
  }

  saveAll(): void {
    for (const b of this.bays) b.save();
  }
}

/** Local bay coordinates -> world coordinates. */
export function bayToWorld(p: BayPlacement, lx: number, lz: number): { x: number; z: number } {
  const c = Math.cos(p.rotationY);
  const s = Math.sin(p.rotationY);
  return { x: p.x + lx * c + lz * s, z: p.z - lx * s + lz * c };
}
