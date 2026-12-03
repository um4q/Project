/**
 * Lab layout shared by the 3D scene and the player's collision: furniture
 * positions in the bay-local frame (see src/sim/world.ts), classroom furniture
 * in world coordinates, fences, and the collision / near-bay helpers.
 * Pure functions only (unit tested).
 */
import { BAY_SIZE, BUILDING, MACHINE_AREA } from '../../sim/world';
import type { BayPlacement } from '../../sim/bay';

/** Axis-aligned rectangle on the floor (world or bay-local XZ). */
export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const PLAYER = { radius: 0.3, eye: 1.65, walk: 2.4, run: 5.2 } as const;

/** Bay-local furniture. Footprints are the collision rectangles. */
export const BAY_FURNITURE = {
  /** Control panel pedestal, face toward +Z */
  panel: { x: -2.5, z: 3, footW: 0.74, footD: 0.34 },
  /** Workstation desk with the laptop */
  desk: { x: 2.5, z: 3.2, w: 1.3, d: 0.66, h: 0.76 },
  /** I/O cabinet, door toward +Z */
  cabinet: { x: 4.3, z: -3.9, w: 0.76, d: 0.4, h: 2.05 },
  /** Bay sign hanging above the front of the bay, facing the aisle */
  sign: { x: 0, y: 3.35, z: 4.35, w: 3.6, h: 0.78 },
  /** Machine centre the camera looks at (workstation / orbit view) */
  machineFocus: { x: 0, y: 0.9, z: -1 },
  /** Where the player stands to use the laptop */
  laptopSpot: { x: 2.1, z: 4.25 },
  /** Camera spot while the workstation is open: clear view past the desk and panel */
  viewSpot: { x: 0.9, z: 6.4 },
} as const;

/** Height of the main cable trays and the truss bottom chord. */
export const CEILING = { tray: 4.7, trussBottom: 6.0, trussTop: 6.85, roof: 7.0, fixture: 5.6 } as const;

/** The classroom / lab corner at the east end (world x 17..24). */
export const CLASSROOM = { minX: 17, maxX: 24 } as const;

/** Workbenches in the classroom (world, long side along X). Stools sit on the aisle side. */
export const BENCHES: { x: number; z: number; w: number; d: number; stoolSide: 1 | -1 }[] = [
  { x: 20.4, z: -6.6, w: 2.6, d: 0.8, stoolSide: 1 },
  { x: 20.4, z: -10.2, w: 2.6, d: 0.8, stoolSide: 1 },
  { x: 20.4, z: 6.6, w: 2.6, d: 0.8, stoolSide: -1 },
  { x: 20.4, z: 10.2, w: 2.6, d: 0.8, stoolSide: -1 },
];

/** Instructor desk, lockers and a shelf rack in the classroom (world rects). */
export const CLASSROOM_FURNITURE = {
  desk: { x: 22.7, z: 3.4, w: 1.5, d: 0.75 },
  lockers: { x: 20.6, z: -13.72, w: 5.2, d: 0.5, h: 1.9 },
  shelf: { x: 20.6, z: 13.62, w: 4.2, d: 0.6, h: 2.2 },
  whiteboard: { x: 23.93, y: 1.75, z: 0, w: 4.2, h: 1.4 },
} as const;

/** Mesh fences between neighbouring bays, from the wall to the front of the machine areas (world x). */
export const FENCE_X = [-5.5, 5.5] as const;
/** Bay-local z where the side fences stop (front of the machine area). */
export const FENCE_FRONT_LOCAL = MACHINE_AREA.maxZ;

// ---------------------------------------------------------------- transforms

/** Bay-local point -> world (same convention as a three.js group rotated by rotationY). */
export function localToWorld(p: BayPlacement, lx: number, lz: number): { x: number; z: number } {
  const c = Math.cos(p.rotationY);
  const s = Math.sin(p.rotationY);
  return { x: p.x + lx * c + lz * s, z: p.z - lx * s + lz * c };
}

/** World point -> bay-local. */
export function worldToLocal(p: BayPlacement, x: number, z: number): { x: number; z: number } {
  const c = Math.cos(p.rotationY);
  const s = Math.sin(p.rotationY);
  const dx = x - p.x;
  const dz = z - p.z;
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

/** World AABB of a bay-local rectangle (exact for rotations that are multiples of 90 degrees). */
export function localRect(p: BayPlacement, r: Rect): Rect {
  const pts = [
    localToWorld(p, r.minX, r.minZ),
    localToWorld(p, r.maxX, r.minZ),
    localToWorld(p, r.minX, r.maxZ),
    localToWorld(p, r.maxX, r.maxZ),
  ];
  return {
    minX: Math.min(...pts.map((q) => q.x)),
    maxX: Math.max(...pts.map((q) => q.x)),
    minZ: Math.min(...pts.map((q) => q.z)),
    maxZ: Math.max(...pts.map((q) => q.z)),
  };
}

export const centred = (x: number, z: number, w: number, d: number): Rect => ({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });

// ---------------------------------------------------------------- colliders

/** Every solid obstacle of the lab as a world AABB (walls are handled by the building bounds). */
export function buildColliders(placements: BayPlacement[]): Rect[] {
  const out: Rect[] = [];
  const f = BAY_FURNITURE;
  for (const p of placements) {
    out.push(localRect(p, { minX: MACHINE_AREA.minX, maxX: MACHINE_AREA.maxX, minZ: MACHINE_AREA.minZ, maxZ: MACHINE_AREA.maxZ }));
    out.push(localRect(p, centred(f.panel.x, f.panel.z, f.panel.footW, f.panel.footD)));
    out.push(localRect(p, centred(f.desk.x, f.desk.z, f.desk.w, f.desk.d)));
    out.push(localRect(p, centred(f.cabinet.x, f.cabinet.z, f.cabinet.w, f.cabinet.d)));
  }
  for (const r of fenceRects()) out.push(r);
  for (const b of BENCHES) out.push(centred(b.x, b.z, b.w, b.d));
  const cf = CLASSROOM_FURNITURE;
  out.push(centred(cf.desk.x, cf.desk.z, cf.desk.w, cf.desk.d));
  out.push(centred(cf.lockers.x, cf.lockers.z, cf.lockers.w, cf.lockers.d));
  out.push(centred(cf.shelf.x, cf.shelf.z, cf.shelf.w, cf.shelf.d));
  return out;
}

/** Fence footprints (thin rectangles) on both sides of the plant. */
export function fenceRects(): Rect[] {
  const out: Rect[] = [];
  for (const x of FENCE_X) {
    // north bays (centre z = -9, front toward +z) and south bays (centre z = +9, front toward -z)
    out.push({ minX: x - 0.05, maxX: x + 0.05, minZ: BUILDING.minZ, maxZ: -9 + FENCE_FRONT_LOCAL });
    out.push({ minX: x - 0.05, maxX: x + 0.05, minZ: 9 - FENCE_FRONT_LOCAL, maxZ: BUILDING.maxZ });
  }
  return out;
}

/**
 * Push a circle (x, z, r) out of every rectangle and keep it inside `bounds`.
 * Sliding falls out naturally: only the penetrating component is removed.
 */
export function resolveCircle(x: number, z: number, r: number, rects: Rect[], bounds: Rect): { x: number; z: number } {
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const b of rects) {
      if (x < b.minX - r || x > b.maxX + r || z < b.minZ - r || z > b.maxZ + r) continue;
      const cx = Math.min(b.maxX, Math.max(b.minX, x));
      const cz = Math.min(b.maxZ, Math.max(b.minZ, z));
      const dx = x - cx;
      const dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        const push = (r - d) / d;
        x += dx * push;
        z += dz * push;
      } else {
        // centre inside the rectangle: leave by the nearest side
        const left = x - b.minX;
        const right = b.maxX - x;
        const back = z - b.minZ;
        const front = b.maxZ - z;
        const m = Math.min(left, right, back, front);
        if (m === left) x = b.minX - r;
        else if (m === right) x = b.maxX + r;
        else if (m === back) z = b.minZ - r;
        else z = b.maxZ + r;
      }
      moved = true;
    }
    x = Math.min(bounds.maxX - r, Math.max(bounds.minX + r, x));
    z = Math.min(bounds.maxZ - r, Math.max(bounds.minZ + r, z));
    if (!moved) break;
  }
  return { x, z };
}

/** Building interior as a rectangle. */
export const BUILDING_RECT: Rect = { minX: BUILDING.minX, maxX: BUILDING.maxX, minZ: BUILDING.minZ, maxZ: BUILDING.maxZ };

/**
 * The bay whose floor rectangle contains (x, z). The rectangle is extended
 * toward the aisle by `front` metres so standing at the panel / laptop counts.
 */
export function bayAt<T extends { placement: BayPlacement }>(bays: T[], x: number, z: number, front = 1): T | null {
  for (const b of bays) {
    const l = worldToLocal(b.placement, x, z);
    if (Math.abs(l.x) <= BAY_SIZE.x / 2 && l.z >= -BAY_SIZE.z / 2 && l.z <= BAY_SIZE.z / 2 + front) return b;
  }
  return null;
}

/**
 * Yaw (three.js Y rotation, 0 = looking toward -Z) that looks from (x, z) at (tx, tz).
 */
export function yawTo(x: number, z: number, tx: number, tz: number): number {
  return Math.atan2(-(tx - x), -(tz - z));
}

/** Parse the ?cam=x,z,yawDeg[,pitchDeg[,eyeY]] debug parameter. */
export function parseCam(v: string | null): { x: number; z: number; yaw: number; pitch: number; eye?: number } | null {
  if (!v) return null;
  const n = v.split(',').map((s) => Number(s.trim()));
  if (n.length < 2 || n.slice(0, 2).some((k) => !Number.isFinite(k))) return null;
  const deg = Math.PI / 180;
  return {
    x: n[0],
    z: n[1],
    yaw: Number.isFinite(n[2]) ? n[2] * deg : 0,
    pitch: Number.isFinite(n[3]) ? Math.max(-89, Math.min(89, n[3])) * deg : 0,
    eye: Number.isFinite(n[4]) ? n[4] : undefined,
  };
}
