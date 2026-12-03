/**
 * The plant building in world coordinates (see src/sim/world.ts): concrete
 * floor with a painted aisle, safety-yellow lines and hatching, clad walls with
 * high windows, roof trusses, light fixtures, cable trays, fences between bays
 * and the entrance at the west end. Static geometry is merged per material
 * (a handful of draw calls for the whole hall).
 */
import { useMemo } from 'react';
import * as THREE from 'three';
import { AISLE, BUILDING, MACHINE_AREA, BAY_SIZE, BAY_LAYOUT } from '../../sim/world';
import { GeoBuilder } from './geo';
import { BAY_FURNITURE, CEILING, CLASSROOM, FENCE_X, FENCE_FRONT_LOCAL, centred, localRect, type Rect } from './layout';
import { LAB_MAT } from './materials';
import { bannerTexture, wallSignTexture } from './textures';

const B = BUILDING;
const LEN_X = B.maxX - B.minX;
const LEN_Z = B.maxZ - B.minZ;
const CX = (B.minX + B.maxX) / 2;
const CZ = (B.minZ + B.maxZ) / 2;
const YELLOW = '#e9b824';
const WHITE = '#e8e8e2';
/** Roof trusses sit on the wall columns every 6 m. */
const COLUMN_X = [-18, -12, -6, 0, 6, 12, 18, 24];
const TRUSS_X = [-12, -6, 0, 6, 12, 18];

interface BuildingGeo {
  painted: THREE.BufferGeometry;
  steel: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
  lines: THREE.BufferGeometry;
  hatch: THREE.BufferGeometry;
  fence: THREE.BufferGeometry;
  walls: THREE.BufferGeometry;
}

/** Outline of a rectangle as four floor strips (inside the rectangle). */
function outline(g: GeoBuilder, r: Rect, w: number, color: string, y: number): void {
  const sx = r.maxX - r.minX;
  const sz = r.maxZ - r.minZ;
  g.floorQuad((r.minX + r.maxX) / 2, r.minZ + w / 2, sx, w, y, color);
  g.floorQuad((r.minX + r.maxX) / 2, r.maxZ - w / 2, sx, w, y, color);
  g.floorQuad(r.minX + w / 2, (r.minZ + r.maxZ) / 2, w, sz - 2 * w, y, color);
  g.floorQuad(r.maxX - w / 2, (r.minZ + r.maxZ) / 2, w, sz - 2 * w, y, color);
}

let cached: BuildingGeo | null = null;
function buildBuilding(): BuildingGeo {
  if (cached) return cached;
  const painted = new GeoBuilder();
  const steel = new GeoBuilder();
  const glow = new GeoBuilder();
  const lines = new GeoBuilder();
  const hatch = new GeoBuilder();
  const fence = new GeoBuilder();
  const walls = new GeoBuilder();
  const H = B.height;

  // ---------------------------------------------------------------- walls (inside faces, textured)
  walls.wallQuad(CX, H / 2, B.minZ, LEN_X, H, 0, '#ffffff', [LEN_X, 1]);
  walls.wallQuad(CX, H / 2, B.maxZ, LEN_X, H, Math.PI, '#ffffff', [LEN_X, 1]);
  walls.wallQuad(B.minX, H / 2, CZ, LEN_Z, H, Math.PI / 2, '#ffffff', [LEN_Z, 1]);
  walls.wallQuad(B.maxX, H / 2, CZ, LEN_Z, H, -Math.PI / 2, '#ffffff', [LEN_Z, 1]);

  // ---------------------------------------------------------------- columns with guards
  const colC = '#2f5d8a';
  for (const x of COLUMN_X) {
    for (const z of [B.minZ + 0.16, B.maxZ - 0.16]) {
      const xx = Math.min(B.maxX - 0.16, Math.max(B.minX + 0.16, x));
      painted.box(xx, H / 2, z, 0.32, H, 0.04, colC); // flange
      painted.box(xx, H / 2, z + Math.sign(-z) * 0.14, 0.32, H, 0.04, colC);
      painted.box(xx, H / 2, z + Math.sign(-z) * 0.07, 0.03, H, 0.14, colC); // web
      painted.box(xx, 0.45, z + Math.sign(-z) * 0.07, 0.46, 0.9, 0.36, YELLOW);
      painted.box(xx, 0.62, z + Math.sign(-z) * 0.07, 0.465, 0.08, 0.365, '#1d1d1d');
      painted.box(xx, 0.32, z + Math.sign(-z) * 0.07, 0.465, 0.08, 0.365, '#1d1d1d');
    }
  }
  for (const z of [-7, 7]) {
    for (const x of [B.minX + 0.16, B.maxX - 0.16]) {
      painted.box(x, H / 2, z, 0.32, H, 0.32, colC);
      painted.box(x, 0.45, z, 0.46, 0.9, 0.46, YELLOW);
    }
  }
  // concrete kerb along the walls
  painted.box(CX, 0.06, B.minZ + 0.05, LEN_X, 0.12, 0.1, '#7b7d7a');
  painted.box(CX, 0.06, B.maxZ - 0.05, LEN_X, 0.12, 0.1, '#7b7d7a');

  // ---------------------------------------------------------------- roof structure
  const trussC = '#a9b1b8';
  for (const x of TRUSS_X) {
    steel.box(x, CEILING.trussBottom, CZ, 0.14, 0.14, LEN_Z, trussC);
    steel.box(x, CEILING.trussTop, CZ, 0.14, 0.16, LEN_Z, trussC);
    for (let z = B.minZ; z <= B.maxZ + 1e-6; z += 2) {
      steel.box(x, (CEILING.trussBottom + CEILING.trussTop) / 2, z, 0.08, CEILING.trussTop - CEILING.trussBottom, 0.08, trussC);
      if (z + 2 <= B.maxZ + 1e-6) {
        const up = Math.round((z - B.minZ) / 2) % 2 === 0;
        steel.rod([x, up ? CEILING.trussBottom : CEILING.trussTop, z], [x, up ? CEILING.trussTop : CEILING.trussBottom, z + 2], 0.06, trussC);
      }
    }
  }
  for (let z = B.minZ + 1; z < B.maxZ; z += 2) steel.box(CX, CEILING.roof - 0.07, z, LEN_X, 0.12, 0.08, '#8c949b');

  // ---------------------------------------------------------------- light fixtures (housing + glowing diffuser)
  const fixtureRows = [-11.2, -6.8, -1.6, 1.6, 6.8, 11.2];
  for (const z of fixtureRows) {
    for (let x = -15; x <= 22; x += 4) {
      steel.box(x, CEILING.fixture, z, 1.3, 0.08, 0.26, '#4a5057');
      for (const dx of [-0.5, 0.5]) steel.box(x + dx, (CEILING.fixture + CEILING.trussBottom) / 2, z, 0.012, CEILING.trussBottom - CEILING.fixture, 0.012, '#7f878e');
      glow.floorQuad(x, z, 1.22, 0.19, CEILING.fixture - 0.042, '#fff1d8', 0);
    }
  }
  // (the diffusers are floor-facing quads; the glow material is double-sided)

  // ---------------------------------------------------------------- main cable trays along the aisle
  const trayC = '#a3aab0';
  for (const z of [AISLE.minZ - 0.5, AISLE.maxZ + 0.5]) {
    const x0 = B.minX + 0.4;
    const x1 = CLASSROOM.minX - 0.2;
    const cx = (x0 + x1) / 2;
    const len = x1 - x0;
    steel.box(cx, CEILING.tray, z, len, 0.012, 0.45, trayC);
    for (const sz of [-1, 1]) steel.box(cx, CEILING.tray + 0.05, z + sz * 0.225, len, 0.1, 0.012, trayC);
    steel.box(cx, CEILING.tray + 0.025, z - 0.08, len, 0.035, 0.2, '#2b2f34');
    steel.box(cx, CEILING.tray + 0.025, z + 0.12, len, 0.03, 0.1, '#3d5f86');
    for (let x = x0 + 1; x < x1; x += 2.5) for (const sz of [-1, 1]) steel.box(x, (CEILING.tray + CEILING.trussBottom) / 2, z + sz * 0.25, 0.014, CEILING.trussBottom - CEILING.tray, 0.014, '#7f878e');
  }

  // ---------------------------------------------------------------- high windows (glowing panes + mullions)
  const winY0 = 4.3;
  const winY1 = 5.5;
  for (let i = 0; i < COLUMN_X.length - 1; i++) {
    const x0 = COLUMN_X[i] + 0.7;
    const x1 = COLUMN_X[i + 1] - 0.7;
    for (const [z, rot, dz] of [
      [B.minZ + 0.02, 0, 1],
      [B.maxZ - 0.02, Math.PI, -1],
    ] as const) {
      glow.wallQuad((x0 + x1) / 2, (winY0 + winY1) / 2, z, x1 - x0, winY1 - winY0, rot, '#cfe0ee');
      // frame and mullions
      painted.box((x0 + x1) / 2, winY0, z + dz * 0.03, x1 - x0 + 0.1, 0.08, 0.06, '#5b636b');
      painted.box((x0 + x1) / 2, winY1, z + dz * 0.03, x1 - x0 + 0.1, 0.08, 0.06, '#5b636b');
      for (let k = 0; k <= 4; k++) painted.box(x0 + ((x1 - x0) * k) / 4, (winY0 + winY1) / 2, z + dz * 0.03, 0.06, winY1 - winY0, 0.06, '#5b636b');
      painted.box((x0 + x1) / 2, (winY0 + winY1) / 2, z + dz * 0.03, x1 - x0, 0.04, 0.05, '#5b636b');
    }
  }
  // classroom windows on the east wall (lower, for daylight)
  for (const zc of [-8, 8]) {
    const w = 4.5;
    glow.wallQuad(B.maxX - 0.02, 1.95, zc, w, 1.5, -Math.PI / 2, '#d8e7f2');
    painted.box(B.maxX - 0.04, 1.2, zc, 0.08, 0.08, w + 0.1, '#5b636b');
    painted.box(B.maxX - 0.04, 2.7, zc, 0.08, 0.08, w + 0.1, '#5b636b');
    for (let k = 0; k <= 3; k++) painted.box(B.maxX - 0.04, 1.95, zc - w / 2 + (w * k) / 3, 0.06, 1.5, 0.06, '#5b636b');
    painted.box(B.maxX - 0.12, 1.16, zc, 0.24, 0.04, w + 0.1, '#d8d8d2'); // sill
  }

  // ---------------------------------------------------------------- west entrance: roll-up door, personnel door
  const dx = B.minX + 0.04;
  for (let y = 0.1; y < 4.4; y += 0.16) painted.box(dx, y + 0.08, 0, 0.04, 0.15, 4.6, Math.round(y / 0.16) % 2 ? '#9aa3ab' : '#a9b2ba');
  painted.box(dx + 0.05, 4.75, 0, 0.5, 0.55, 5.0, '#3d444b'); // roll housing
  for (const z of [-2.4, 2.4]) painted.box(dx + 0.05, 2.25, z, 0.14, 4.5, 0.16, YELLOW);
  painted.box(dx + 0.03, 1.05, 0, 0.05, 0.32, 0.6, '#30353b'); // window strip in the door
  for (const z of [-2.9, 2.9]) {
    painted.cyl(B.minX + 0.5, 0.55, z, 0.1, 1.1, YELLOW, 'y', 14);
    painted.cyl(B.minX + 0.5, 0.85, z, 0.102, 0.08, '#1d1d1d', 'y', 14);
  }
  // personnel door at z = 5.6
  painted.box(dx, 1.06, 5.6, 0.06, 2.12, 1.1, '#5d6d7c');
  painted.box(dx + 0.02, 1.06, 5.6, 0.07, 2.2, 1.2, '#3a4148');
  painted.box(dx + 0.07, 1.0, 5.95, 0.06, 0.05, 0.25, '#c9cdd1'); // push bar
  glow.wallQuad(dx + 0.05, 2.45, 5.6, 0.42, 0.17, Math.PI / 2, '#28d16a'); // exit sign

  // ---------------------------------------------------------------- fences between bays (frame + mesh)
  for (const x of FENCE_X) {
    for (const [z0, z1] of [
      [B.minZ + 0.3, -9 + FENCE_FRONT_LOCAL],
      [9 - FENCE_FRONT_LOCAL, B.maxZ - 0.3],
    ] as const) {
      const len = z1 - z0;
      const n = Math.max(1, Math.round(len / 1.6));
      for (let k = 0; k <= n; k++) {
        const z = z0 + (len * k) / n;
        painted.box(x, 0.95, z, 0.06, 1.9, 0.06, YELLOW);
        painted.box(x, 0.01, z, 0.16, 0.02, 0.16, '#3a3d41');
      }
      painted.box(x, 1.88, (z0 + z1) / 2, 0.04, 0.04, len, YELLOW);
      painted.box(x, 0.16, (z0 + z1) / 2, 0.04, 0.04, len, YELLOW);
      fence.wallQuad(x, 1.02, (z0 + z1) / 2, len, 1.7, Math.PI / 2, '#ffffff', [len / 0.25, 1.7 / 0.25]);
      // fire extinguisher point on the front post
      const fz = z1 > 0 ? z0 : z1;
      const toAisle = z1 > 0 ? -1 : 1;
      painted.cyl(x + 0.0, 0.62, fz + toAisle * 0.12, 0.075, 0.5, '#c8231d', 'y', 14);
      painted.cyl(x + 0.0, 0.92, fz + toAisle * 0.12, 0.025, 0.1, '#1d1d1d', 'y', 8);
      painted.box(x, 1.45, fz + toAisle * 0.04, 0.22, 0.22, 0.01, '#c8231d');
    }
  }

  // ---------------------------------------------------------------- floor markings
  const ly = 0.006;
  const x0 = B.minX;
  const x1 = CLASSROOM.minX;
  for (const z of [AISLE.minZ, AISLE.maxZ]) lines.floorQuad((x0 + x1) / 2, z, x1 - x0, 0.12, ly, YELLOW);
  // classroom threshold (white)
  lines.floorQuad(CLASSROOM.minX, CZ, 0.12, LEN_Z, ly, WHITE);
  for (const b of BAY_LAYOUT) {
    const p = b.placement;
    outline(lines, localRect(p, centred(0, 0, BAY_SIZE.x - 0.1, BAY_SIZE.z - 0.1)), 0.08, YELLOW, ly);
    outline(lines, localRect(p, { minX: MACHINE_AREA.minX - 0.15, maxX: MACHINE_AREA.maxX + 0.15, minZ: MACHINE_AREA.minZ - 0.15, maxZ: MACHINE_AREA.maxZ + 0.15 }), 0.05, WHITE, ly);
    // keep-clear hatching in front of the cabinet and under the operator station
    const cab = BAY_FURNITURE.cabinet;
    const r = localRect(p, { minX: cab.x - cab.w / 2, maxX: cab.x + cab.w / 2, minZ: cab.z + cab.d / 2 + 0.02, maxZ: cab.z + cab.d / 2 + 0.72 });
    hatch.floorQuad((r.minX + r.maxX) / 2, (r.minZ + r.maxZ) / 2, r.maxX - r.minX, r.maxZ - r.minZ, ly + 0.002, '#ffffff', 0, 0.6);
    outline(lines, r, 0.04, YELLOW, ly);
  }
  // entrance keep-clear zone
  const ent: Rect = { minX: B.minX + 0.05, maxX: B.minX + 1.6, minZ: -2.35, maxZ: 2.35 };
  hatch.floorQuad((ent.minX + ent.maxX) / 2, 0, ent.maxX - ent.minX, ent.maxZ - ent.minZ, ly + 0.002, '#ffffff', 0, 0.6);
  outline(lines, ent, 0.08, YELLOW, ly);
  // pedestrian crossing stripes across the aisle at the classroom end
  for (let k = 0; k < 7; k++) lines.floorQuad(CLASSROOM.minX - 1.0, AISLE.minZ + 0.5 + k, 1.4, 0.45, ly, WHITE);

  cached = {
    painted: painted.build(),
    steel: steel.build(),
    glow: glow.build(),
    lines: lines.build(),
    hatch: hatch.build(),
    fence: fence.build(),
    walls: walls.build(),
  };
  return cached;
}

const PLANE = new THREE.PlaneGeometry(1, 1);

export function Building() {
  const geo = useMemo(() => buildBuilding(), []);
  const signs = useMemo(
    () => ({
      banner: new THREE.MeshStandardMaterial({ map: bannerTexture('LogixSim Training Plant', 'Controls technician training · Bays 1-6 · Classroom / lab at the east end'), roughness: 0.6 }),
      safety: new THREE.MeshStandardMaterial({ map: wallSignTexture(['SAFETY GLASSES', 'AND SAFETY SHOES', 'REQUIRED'], '#1f5fae', '#ffffff'), roughness: 0.6 }),
      lab: new THREE.MeshStandardMaterial({ map: wallSignTexture(['CLASSROOM', 'PLC LAB'], '#1f3b57', '#f2c230'), roughness: 0.6 }),
    }),
    [],
  );
  return (
    <group>
      {/* floors */}
      <mesh geometry={PLANE} material={LAB_MAT.concrete()} position={[CX, 0, CZ]} rotation-x={-Math.PI / 2} scale={[LEN_X, LEN_Z, 1]} receiveShadow />
      <mesh
        geometry={PLANE}
        material={LAB_MAT.aislePaint()}
        position={[(B.minX + CLASSROOM.minX) / 2, 0.003, 0]}
        rotation-x={-Math.PI / 2}
        scale={[CLASSROOM.minX - B.minX, AISLE.maxZ - AISLE.minZ, 1]}
        receiveShadow
      />
      <mesh geometry={PLANE} material={LAB_MAT.classroomFloor()} position={[(CLASSROOM.minX + B.maxX) / 2, 0.003, CZ]} rotation-x={-Math.PI / 2} scale={[B.maxX - CLASSROOM.minX, LEN_Z, 1]} receiveShadow />
      <mesh geometry={geo.lines} material={LAB_MAT.lines()} receiveShadow />
      <mesh geometry={geo.hatch} material={LAB_MAT.hatch()} receiveShadow />
      {/* shell */}
      <mesh geometry={geo.walls} material={LAB_MAT.wall()} receiveShadow />
      <mesh geometry={PLANE} material={LAB_MAT.roof()} position={[CX, CEILING.roof, CZ]} rotation-x={Math.PI / 2} scale={[LEN_X, LEN_Z, 1]} />
      <mesh geometry={geo.painted} material={LAB_MAT.painted()} receiveShadow />
      <mesh geometry={geo.steel} material={LAB_MAT.steel()} />
      <mesh geometry={geo.glow} material={LAB_MAT.glow()} />
      <mesh geometry={geo.fence} material={LAB_MAT.fenceMesh()} />
      {/* signs */}
      <mesh geometry={PLANE} material={signs.banner} position={[B.minX + 0.06, 5.75, 0]} rotation-y={Math.PI / 2} scale={[6.6, 1.1, 1]} />
      <mesh geometry={PLANE} material={signs.safety} position={[B.minX + 0.06, 2.1, -3.4]} rotation-y={Math.PI / 2} scale={[0.9, 0.45, 1]} />
      <group position={[CLASSROOM.minX, 3.3, 0]}>
        <mesh geometry={PLANE} material={signs.lab} rotation-y={-Math.PI / 2} position={[-0.02, 0, 0]} scale={[1.6, 0.8, 1]} />
        <mesh geometry={PLANE} material={signs.lab} rotation-y={Math.PI / 2} position={[0.02, 0, 0]} scale={[1.6, 0.8, 1]} />
      </group>
    </group>
  );
}
