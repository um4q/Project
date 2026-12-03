import { describe, it, expect } from 'vitest';
import { BAY_LAYOUT, BUILDING, SPAWN, bayToWorld } from '../../../sim/world';
import {
  BAY_FURNITURE,
  BENCHES,
  BUILDING_RECT,
  PLAYER,
  bayAt,
  buildColliders,
  centred,
  localRect,
  localToWorld,
  parseCam,
  resolveCircle,
  worldToLocal,
  yawTo,
  type Rect,
} from '../layout';

const placements = BAY_LAYOUT.map((b) => b.placement);
const bays = BAY_LAYOUT.map((b) => ({ id: b.id, placement: b.placement }));
const colliders = buildColliders(placements);

const inside = (r: Rect, x: number, z: number, m = 0) => x > r.minX - m && x < r.maxX + m && z > r.minZ - m && z < r.maxZ + m;
const free = (x: number, z: number) => !colliders.some((r) => inside(r, x, z, PLAYER.radius - 1e-6)) && inside(BUILDING_RECT, x, z, -PLAYER.radius);

/** Flood fill on a 0.1 m grid from the spawn point: which cells can the player reach? */
function reachable(): (x: number, z: number) => boolean {
  const S = 0.1;
  const nx = Math.round((BUILDING.maxX - BUILDING.minX) / S);
  const nz = Math.round((BUILDING.maxZ - BUILDING.minZ) / S);
  const seen = new Uint8Array(nx * nz);
  const cx = (i: number) => BUILDING.minX + (i + 0.5) * S;
  const cz = (k: number) => BUILDING.minZ + (k + 0.5) * S;
  const start = [Math.floor((SPAWN.x - BUILDING.minX) / S), Math.floor((SPAWN.z - BUILDING.minZ) / S)];
  const queue = [start];
  seen[start[0] + start[1] * nx] = 1;
  while (queue.length) {
    const [i, k] = queue.pop()!;
    for (const [di, dk] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const a = i + di;
      const b = k + dk;
      if (a < 0 || b < 0 || a >= nx || b >= nz || seen[a + b * nx]) continue;
      if (!free(cx(a), cz(b))) continue;
      seen[a + b * nx] = 1;
      queue.push([a, b]);
    }
  }
  return (x, z) => {
    const i = Math.floor((x - BUILDING.minX) / S);
    const k = Math.floor((z - BUILDING.minZ) / S);
    return !!seen[i + k * nx];
  };
}

describe('lab layout transforms', () => {
  it('local <-> world agrees with the simulation and round-trips', () => {
    for (const p of placements) {
      for (const [lx, lz] of [
        [0, 0],
        [-2.5, 3],
        [4.3, -3.9],
        [-5, 4.5],
      ]) {
        const w = localToWorld(p, lx, lz);
        const ref = bayToWorld(p, lx, lz);
        expect(w.x).toBeCloseTo(ref.x, 9);
        expect(w.z).toBeCloseTo(ref.z, 9);
        const back = worldToLocal(p, w.x, w.z);
        expect(back.x).toBeCloseTo(lx, 9);
        expect(back.z).toBeCloseTo(lz, 9);
      }
    }
  });

  it('localRect returns the world AABB for rotated bays', () => {
    const south = { x: 0, z: 9, rotationY: Math.PI };
    const r = localRect(south, { minX: 1, maxX: 3, minZ: -1, maxZ: 2 });
    expect(r.minX).toBeCloseTo(-3, 9);
    expect(r.maxX).toBeCloseTo(-1, 9);
    expect(r.minZ).toBeCloseTo(7, 9);
    expect(r.maxZ).toBeCloseTo(10, 9);
  });

  it('yawTo follows the three.js convention (0 looks toward -Z, +90 deg toward -X)', () => {
    expect(yawTo(0, 0, 0, -5)).toBeCloseTo(0, 9);
    expect(yawTo(0, 0, -5, 0)).toBeCloseTo(Math.PI / 2, 9);
    expect(yawTo(0, 0, 5, 0)).toBeCloseTo(-Math.PI / 2, 9);
    // SPAWN faces -X like the world says
    expect(SPAWN.yaw).toBeCloseTo(Math.PI / 2, 9);
  });

  it('parses the ?cam debug parameter', () => {
    expect(parseCam(null)).toBeNull();
    expect(parseCam('abc')).toBeNull();
    const c = parseCam('1.5,-3,90,-20')!;
    expect(c.x).toBe(1.5);
    expect(c.z).toBe(-3);
    expect(c.yaw).toBeCloseTo(Math.PI / 2, 9);
    expect(c.pitch).toBeCloseTo((-20 * Math.PI) / 180, 9);
    expect(parseCam('0,0')!.yaw).toBe(0);
    expect(parseCam('0,0,0,0,12')!.eye).toBe(12);
  });
});

describe('collision', () => {
  it('pushes a circle out of a box and slides along it', () => {
    const box = centred(0, 0, 2, 2);
    const bounds = centred(0, 0, 100, 100);
    // overlapping the +x face: pushed out to x = 1 + r, z untouched
    const a = resolveCircle(1.1, 0.4, 0.3, [box], bounds);
    expect(a.x).toBeCloseTo(1.3, 9);
    expect(a.z).toBeCloseTo(0.4, 9);
    // centre inside: leaves by the nearest side
    const b = resolveCircle(0.1, 0.95, 0.3, [box], bounds);
    expect(b.z).toBeCloseTo(1.3, 9);
    // a free point is unchanged
    expect(resolveCircle(5, 5, 0.3, [box], bounds)).toEqual({ x: 5, z: 5 });
    // building bounds clamp
    const c = resolveCircle(60, 0, 0.3, [], bounds);
    expect(c.x).toBeCloseTo(49.7, 9);
  });

  it('walking into a wall diagonally keeps the tangential motion', () => {
    const wall = { minX: -10, maxX: 10, minZ: -0.1, maxZ: 0.1 };
    let p = { x: 0, z: 1 };
    for (let i = 0; i < 40; i++) p = resolveCircle(p.x + 0.05, p.z - 0.05, 0.3, [wall], centred(0, 0, 100, 100));
    expect(p.z).toBeCloseTo(0.4, 6);
    expect(p.x).toBeCloseTo(2, 6);
  });

  it('blocks every machine area, panel, desk and cabinet', () => {
    for (const p of placements) {
      for (const [lx, lz] of [
        [0, -1],
        [BAY_FURNITURE.panel.x, BAY_FURNITURE.panel.z],
        [BAY_FURNITURE.desk.x, BAY_FURNITURE.desk.z],
        [BAY_FURNITURE.cabinet.x, BAY_FURNITURE.cabinet.z],
      ]) {
        const w = localToWorld(p, lx, lz);
        expect(free(w.x, w.z), `${lx},${lz} in bay at ${p.x},${p.z}`).toBe(false);
      }
    }
    for (const b of BENCHES) expect(free(b.x, b.z)).toBe(false);
  });

  it('the spawn point is free and every panel, laptop and cabinet can be walked up to', () => {
    expect(free(SPAWN.x, SPAWN.z)).toBe(true);
    const canReach = reachable();
    for (const p of placements) {
      const spots: [string, number, number][] = [
        ['panel', BAY_FURNITURE.panel.x, BAY_FURNITURE.panel.z + 0.6],
        ['laptop', BAY_FURNITURE.desk.x, BAY_FURNITURE.desk.z + 0.75],
        ['laptop spot', BAY_FURNITURE.laptopSpot.x, BAY_FURNITURE.laptopSpot.z],
        ['cabinet', BAY_FURNITURE.cabinet.x + 0.15, BAY_FURNITURE.cabinet.z + 0.6],
      ];
      for (const [what, lx, lz] of spots) {
        const w = localToWorld(p, lx, lz);
        expect(canReach(w.x, w.z), `${what} of bay at ${p.x},${p.z}`).toBe(true);
      }
    }
    // the whiteboard and the west entrance too
    expect(canReach(23, 0)).toBe(true);
    expect(canReach(-17, 0)).toBe(true);
  });
});

describe('near bay', () => {
  it('finds the bay containing the player, including its front strip', () => {
    expect(bayAt(bays, 0, -9)?.id).toBe('bay2');
    expect(bayAt(bays, -2.5, -5.2)?.id).toBe('bay2'); // at the panel
    expect(bayAt(bays, 13.5, 5.2)?.id).toBe('bay6'); // at a south panel
    expect(bayAt(bays, -11, 12)?.id).toBe('bay4');
    expect(bayAt(bays, 0, 0)).toBeNull(); // aisle centre
    expect(bayAt(bays, 20, 0)).toBeNull(); // classroom
    expect(bayAt(bays, 5.5, -9)).toBeNull(); // between bays
  });
});
