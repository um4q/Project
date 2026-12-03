import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { BAY_LAYOUT, BUILDING } from '../../../sim/world';
import { CEILING, worldToLocal } from '../layout';
import { MACHINE_BOX, applyStripView, clampMachineBox, frameMachine, measureLocalBox, orbitEye, workstationCover, type LocalBox } from '../framing';

const corners = (b: LocalBox) => {
  const out: [number, number, number][] = [];
  for (const x of [b.minX, b.maxX]) for (const y of [b.minY, b.maxY]) for (const z of [b.minZ, b.maxZ]) out.push([x, y, z]);
  return out;
};

/** NDC of bay-local points seen by the workstation camera (with the strip projection). */
function project(p: (typeof BAY_LAYOUT)[number]['placement'], pose: ReturnType<typeof frameMachine>, pts: [number, number, number][], aspect: number, cover: number) {
  const cam = new THREE.PerspectiveCamera(70, aspect, 0.05, 200);
  applyStripView(cam, 1000 * aspect, 1000, cover);
  cam.updateProjectionMatrix();
  cam.position.set(pose.x, pose.eye, pose.z);
  cam.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
  cam.updateMatrixWorld(true);
  const c = Math.cos(p.rotationY);
  const s = Math.sin(p.rotationY);
  return pts.map(([x, y, z]) => new THREE.Vector3(p.x + x * c + z * s, y, p.z - x * s + z * c).project(cam));
}

describe('workstation camera framing', () => {
  it('cover follows the overlay CSS (62vw, min 760 px, at least 200 px of plant)', () => {
    expect(workstationCover(1366)).toBeCloseTo(0.62, 2);
    expect(workstationCover(1920)).toBeCloseTo(0.62, 2);
    expect(workstationCover(1024)).toBeCloseTo(760 / 1024, 3);
    expect(workstationCover(900)).toBeCloseTo(700 / 900, 3);
  });

  it('puts the machine inside the visible strip for every bay (north and south)', () => {
    const box: LocalBox = { minX: -3.5, maxX: 3.5, minY: 0, maxY: 1.4, minZ: -3, maxZ: 1.2 };
    for (const aspect of [1366 / 768, 1920 / 1080]) {
      const cover = 0.62;
      for (const b of BAY_LAYOUT) {
        const pose = frameMachine(b.placement, box, { fov: 70, aspect, cover, widthFit: 1 });
        for (const v of project(b.placement, pose, corners(box), aspect, cover)) {
          expect(v.x).toBeGreaterThan(2 * cover - 1);
          expect(v.x).toBeLessThan(1);
          expect(Math.abs(v.y)).toBeLessThan(1);
          expect(v.z).toBeLessThan(1);
        }
        // the camera looks down from the aisle side, under the cable trays
        expect(pose.eye).toBeLessThanOrEqual(4.2 + 1e-9);
        expect(pose.pitch).toBeLessThan(0);
        expect(worldToLocal(b.placement, pose.x, pose.z).z).toBeGreaterThan(box.maxZ);
        // and the box centre lands near the middle of the strip
        const mid = project(b.placement, pose, [[0, 0.7, -0.9]], aspect, cover)[0];
        expect(mid.x).toBeCloseTo(cover, 1);
      }
    }
  });

  it('clamps a measured box to the bay and falls back to the machine area', () => {
    expect(clampMachineBox(null)).toEqual(MACHINE_BOX);
    expect(clampMachineBox({ minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 })).toEqual(MACHINE_BOX);
    // a parked instance far away does not blow up the box
    const c = clampMachineBox({ minX: -3, maxX: 3, minY: -50, maxY: 1.5, minZ: -2, maxZ: 90 });
    expect(c.minY).toBe(0);
    expect(c.maxZ).toBeLessThan(3);
  });

  it('measures visible meshes in the bay frame (south bays are rotated 180 degrees)', () => {
    const south = BAY_LAYOUT.find((b) => b.placement.rotationY !== 0)!.placement;
    const bayGroup = new THREE.Group();
    bayGroup.position.set(south.x, 0, south.z);
    bayGroup.rotation.y = south.rotationY;
    const m = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1));
    m.position.set(1, 0.5, -2); // bay-local
    const hidden = new THREE.Mesh(new THREE.BoxGeometry(50, 50, 50));
    hidden.visible = false;
    bayGroup.add(m, hidden);
    const b = measureLocalBox(bayGroup, south)!;
    expect(b.minX).toBeCloseTo(0, 6);
    expect(b.maxX).toBeCloseTo(2, 6);
    expect(b.minZ).toBeCloseTo(-2.5, 6);
    expect(b.maxZ).toBeCloseTo(-1.5, 6);
    expect(b.maxY).toBeCloseTo(1, 6);
  });
});

describe('orbit camera', () => {
  const bounds = { minX: BUILDING.minX, maxX: BUILDING.maxX, minZ: BUILDING.minZ, maxZ: BUILDING.maxZ };
  it('keeps the requested distance when there is room', () => {
    const e = orbitEye({ cx: 0, cy: 0.9, cz: -10, yaw: 0, pitch: -0.45, dist: 7 }, bounds, CEILING.trussBottom - 0.5);
    expect(Math.hypot(e.x, e.y - 0.9, e.z + 10)).toBeCloseTo(7, 6);
  });
  it('stays under the roof trusses and inside the walls', () => {
    const top = orbitEye({ cx: 0, cy: 0.9, cz: -10, yaw: 0, pitch: -1.4, dist: 14 }, bounds, 5.5);
    expect(top.y).toBeLessThanOrEqual(5.5 + 1e-9);
    const back = orbitEye({ cx: 0, cy: 0.9, cz: -10, yaw: Math.PI, pitch: -0.1, dist: 14 }, bounds, 5.5);
    expect(back.z).toBeGreaterThanOrEqual(BUILDING.minZ + 0.4 - 1e-9);
    const side = orbitEye({ cx: -11, cy: 0.9, cz: 9, yaw: -Math.PI / 2, pitch: -0.2, dist: 14 }, bounds, 5.5);
    expect(side.x).toBeCloseTo(BUILDING.minX + 0.4, 6);
    expect(side.x).toBeGreaterThanOrEqual(BUILDING.minX + 0.4 - 1e-9);
  });
});
