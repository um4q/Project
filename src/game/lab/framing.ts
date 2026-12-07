/**
 * Camera framing for the workstation view: while the PLC workstation's windows
 * cover part of the screen, the camera orbits the bay's machine and is placed
 * so the machine fills the free region the windows leave (an off-axis
 * projection centres the machine there). Pure math (unit tested).
 */
import * as THREE from 'three';
import type { BayPlacement } from '../../sim/bay';
import { MACHINE_AREA } from '../../sim/world';
import { localToWorld } from './layout';

/** Axis-aligned box in the bay-local frame (metres). */
export interface LocalBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/** Fallback box: the whole machine area, 1.6 m tall. */
export const MACHINE_BOX: LocalBox = { minX: MACHINE_AREA.minX, maxX: MACHINE_AREA.maxX, minY: 0, maxY: 1.6, minZ: MACHINE_AREA.minZ, maxZ: MACHINE_AREA.maxZ };

/** Where a machine's measured bounds are allowed to reach (pooled / parked parts are ignored). */
const BOX_LIMIT: LocalBox = { minX: -5, maxX: 5, minY: 0, maxY: 4, minZ: -4.4, maxZ: 2.2 };

/** Clamp a measured box to the bay and fall back to the machine area when it is empty or degenerate. */
export function clampMachineBox(b: LocalBox | null): LocalBox {
  if (!b || !(b.maxX > b.minX) || !(b.maxZ > b.minZ) || !(b.maxY > b.minY)) return MACHINE_BOX;
  const c: LocalBox = {
    minX: Math.max(BOX_LIMIT.minX, b.minX),
    maxX: Math.min(BOX_LIMIT.maxX, b.maxX),
    minY: Math.max(BOX_LIMIT.minY, b.minY),
    maxY: Math.min(BOX_LIMIT.maxY, b.maxY),
    minZ: Math.max(BOX_LIMIT.minZ, b.minZ),
    maxZ: Math.min(BOX_LIMIT.maxZ, b.maxZ),
  };
  if (c.maxX - c.minX < 0.5 || c.maxZ - c.minZ < 0.3 || c.maxY - c.minY < 0.2) return MACHINE_BOX;
  return c;
}

/**
 * Fraction of the canvas width the workstation overlay covers. Mirrors the
 * `.ws` CSS rule: 62vw, at least 760 px, leaving at least 200 px of plant.
 */
export function workstationCover(canvasWidth: number): number {
  if (!(canvasWidth > 0)) return 0.62;
  const w = Math.min(Math.max(0.62 * canvasWidth, 760), canvasWidth - 200);
  return Math.min(0.9, Math.max(0, w / canvasWidth));
}

export interface ViewPose {
  /** World position of the eye */
  x: number;
  z: number;
  eye: number;
  /** Camera yaw / pitch (three.js 'YXZ', yaw 0 looks toward -Z) */
  yaw: number;
  pitch: number;
}

export interface FrameOptions {
  /** Vertical field of view in degrees */
  fov: number;
  /** Canvas width / height */
  aspect: number;
  /** Fraction of the screen width covered on the left (0..1) */
  cover: number;
  /** Highest eye position (stay under the cable trays) */
  maxEye?: number;
  /** Camera azimuth around the machine, radians from the bay's +Z (front) toward +X */
  azimuth?: number;
  /** Preferred elevation angle, radians */
  elevation?: number;
  /** Margin kept free inside the strip (NDC units) */
  margin?: number;
  /** Fraction of the box width that must fit (the outer edges of a wide floor mat may be cropped) */
  widthFit?: number;
}

/**
 * Off-axis projection for the workstation view: the camera's principal point
 * moves to the middle of the visible strip, so the machine is seen straight on
 * there (no stretching at the screen edge) and the strip keeps the full field of view.
 */
export function applyStripView(camera: THREE.PerspectiveCamera, width: number, height: number, cover: number): void {
  camera.setViewOffset(width, height, (-cover * width) / 2, 0, width, height);
}

const cam = new THREE.PerspectiveCamera();
const v = new THREE.Vector3();

/**
 * Pose that shows the whole `box` (bay-local) in the strip to the right of the
 * workstation overlay (with applyStripView): the camera looks down at the
 * machine from the aisle side and backs off until every corner of the box
 * projects inside the strip.
 */
export function frameMachine(p: BayPlacement, box: LocalBox, o: FrameOptions): ViewPose {
  const maxEye = o.maxEye ?? 4.2;
  const az = o.azimuth ?? 0.16;
  const el0 = o.elevation ?? 0.5;
  const m = o.margin ?? 0.04;
  const wf = Math.min(1, Math.max(0.5, o.widthFit ?? 0.9));
  const cover = Math.min(0.9, Math.max(0, o.cover));
  cam.fov = o.fov;
  cam.aspect = o.aspect;
  cam.near = 0.05;
  cam.far = 200;
  applyStripView(cam, 1000 * o.aspect, 1000, cover);
  cam.updateProjectionMatrix();
  const leftNdc = 2 * cover - 1;

  const tx = (box.minX + box.maxX) / 2;
  const ty = (box.minY + box.maxY) / 2;
  const tz = (box.minZ + box.maxZ) / 2;
  const hw = ((box.maxX - box.minX) / 2) * wf;
  const corners: [number, number, number][] = [];
  for (const x of [tx - hw, tx + hw]) for (const y of [box.minY, box.maxY]) for (const z of [box.minZ, box.maxZ]) corners.push([x, y, z]);

  const poseAt = (d: number) => {
    let el = el0;
    if (ty + d * Math.sin(el) > maxEye) el = Math.asin(Math.max(0, Math.min(1, (maxEye - ty) / d)));
    const h = d * Math.cos(el);
    const lx = tx + Math.sin(az) * h;
    const lz = tz + Math.cos(az) * h;
    const eye = ty + d * Math.sin(el);
    const yaw = Math.atan2(-(tx - lx), -(tz - lz));
    const pitch = Math.atan2(ty - eye, h);
    return { lx, lz, eye, yaw, pitch };
  };
  const fits = (q: ReturnType<typeof poseAt>) => {
    cam.position.set(q.lx, q.eye, q.lz);
    cam.rotation.set(q.pitch, q.yaw, 0, 'YXZ');
    cam.updateMatrixWorld(true);
    for (const [x, y, z] of corners) {
      v.set(x, y, z).project(cam);
      if (v.z > 1 || v.x < leftNdc + m || v.x > 1 - m || v.y < -1 + m || v.y > 1 - m) return false;
    }
    return true;
  };

  let q = poseAt(16);
  for (let d = 2; d <= 16; d += 0.1) {
    const c = poseAt(d);
    if (fits(c)) {
      q = c;
      break;
    }
  }
  const w = localToWorld(p, q.lx, q.lz);
  return { x: w.x, z: w.z, eye: q.eye, yaw: q.yaw + p.rotationY, pitch: q.pitch };
}

/** Bay-local bounds of everything visible under `root` (world matrices must be current). */
export function measureLocalBox(root: THREE.Object3D, p: BayPlacement): LocalBox | null {
  const inv = new THREE.Matrix4().makeRotationY(p.rotationY).setPosition(p.x, 0, p.z).invert();
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  let any = false;
  root.updateWorldMatrix(true, true);
  root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    // instanced parts (pools of pegs, rings...) may park unused instances anywhere: skip them
    if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh || !mesh.geometry) return;
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingBox || g.boundingBox.isEmpty()) return;
    tmp.copy(g.boundingBox).applyMatrix4(mesh.matrixWorld).applyMatrix4(inv);
    box.union(tmp);
    any = true;
  });
  if (!any) return null;
  return { minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z };
}

/**
 * Orbit camera position around (cx, cy, cz): yaw / pitch / dist like the
 * player's orbit state, pulled in so the camera stays inside `bounds` (with
 * `margin`) and below `maxY` (under the roof trusses).
 */
export function orbitEye(
  o: { cx: number; cy: number; cz: number; yaw: number; pitch: number; dist: number },
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  maxY: number,
  margin = 0.4,
): { x: number; y: number; z: number } {
  const cp = Math.cos(o.pitch);
  const dx = Math.sin(o.yaw) * cp;
  const dy = -Math.sin(o.pitch);
  const dz = Math.cos(o.yaw) * cp;
  let t = o.dist;
  if (dy > 1e-6) t = Math.min(t, (maxY - o.cy) / dy);
  if (dx > 1e-6) t = Math.min(t, (bounds.maxX - margin - o.cx) / dx);
  else if (dx < -1e-6) t = Math.min(t, (bounds.minX + margin - o.cx) / dx);
  if (dz > 1e-6) t = Math.min(t, (bounds.maxZ - margin - o.cz) / dz);
  else if (dz < -1e-6) t = Math.min(t, (bounds.minZ + margin - o.cz) / dz);
  t = Math.max(0.5, t);
  return { x: o.cx + dx * t, y: o.cy + dy * t, z: o.cz + dz * t };
}

// ---------------------------------------------------------------------------- free-region orbit framing

/** Part of the canvas as fractions of its width / height (y grows downward). */
export interface Region {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const FULL_REGION: Region = { x0: 0, y0: 0, x1: 1, y1: 1 };

/** The strip right of a left-docked overlay covering `cover` of the width (the old workstation view). */
export function stripRegion(cover: number): Region {
  return { x0: Math.min(0.9, Math.max(0, cover)), y0: 0, x1: 1, y1: 1 };
}

/** Sanitize a region: inside the canvas, ordered, at least 5 % on each axis. */
export function cleanRegion(r: Region | null | undefined): Region {
  if (!r || ![r.x0, r.y0, r.x1, r.y1].every(Number.isFinite)) return FULL_REGION;
  const c = (v: number) => Math.min(1, Math.max(0, v));
  let x0 = c(Math.min(r.x0, r.x1));
  let x1 = c(Math.max(r.x0, r.x1));
  let y0 = c(Math.min(r.y0, r.y1));
  let y1 = c(Math.max(r.y0, r.y1));
  if (x1 - x0 < 0.05) [x0, x1] = [Math.max(0, x0 - 0.025), Math.min(1, x1 + 0.025)];
  if (y1 - y0 < 0.05) [y0, y1] = [Math.max(0, y0 - 0.025), Math.min(1, y1 + 0.025)];
  return { x0, y0, x1, y1 };
}

/** Move `a` toward `b` by `k` (0..1). */
export function lerpRegion(a: Region, b: Region, k: number): Region {
  return { x0: a.x0 + (b.x0 - a.x0) * k, y0: a.y0 + (b.y0 - a.y0) * k, x1: a.x1 + (b.x1 - a.x1) * k, y1: a.y1 + (b.y1 - a.y1) * k };
}

export function sameRegion(a: Region, b: Region, eps = 1e-4): boolean {
  return Math.abs(a.x0 - b.x0) < eps && Math.abs(a.y0 - b.y0) < eps && Math.abs(a.x1 - b.x1) < eps && Math.abs(a.y1 - b.y1) < eps;
}

/**
 * Off-axis projection: the camera's principal point moves to the middle of
 * `r`, so what the camera looks at is seen straight on there with the full
 * field of view (generalizes applyStripView).
 */
export function applyRegionView(camera: THREE.PerspectiveCamera, width: number, height: number, r: Region): void {
  const cx = ((r.x0 + r.x1) / 2) * width;
  const cy = ((r.y0 + r.y1) / 2) * height;
  camera.setViewOffset(width, height, width / 2 - cx, height / 2 - cy, width, height);
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Eye of the workstation orbit camera around `c`: yaw / pitch / dist as in
 * orbitEye (pitch < 0 looks down). Far away the elevation drops so the eye
 * stays under `maxEye` (the cable trays), and the walls pull it in.
 */
export function wsOrbitEye(c: Vec3, yaw: number, pitch: number, dist: number, bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, maxEye: number): Vec3 {
  let el = -pitch;
  if (c.y + dist * Math.sin(el) > maxEye) el = Math.asin(Math.max(-1, Math.min(1, (maxEye - c.y) / dist)));
  return orbitEye({ cx: c.x, cy: c.y, cz: c.z, yaw, pitch: -el, dist }, bounds, maxEye + 0.01);
}

/** World corners of a bay-local box, `widthFit` of its width around the centre (wide floor mats may be cropped). */
export function boxCorners(p: BayPlacement, box: LocalBox, widthFit = 0.9): Vec3[] {
  const tx = (box.minX + box.maxX) / 2;
  const hw = ((box.maxX - box.minX) / 2) * Math.min(1, Math.max(0.5, widthFit));
  const out: Vec3[] = [];
  for (const x of [tx - hw, tx + hw])
    for (const y of [box.minY, box.maxY])
      for (const z of [box.minZ, box.maxZ]) {
        const w = localToWorld(p, x, z);
        out.push({ x: w.x, y, z: w.z });
      }
  return out;
}

/** World centre of a bay-local box. */
export function boxCentre(p: BayPlacement, box: LocalBox): Vec3 {
  const w = localToWorld(p, (box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2);
  return { x: w.x, y: (box.minY + box.maxY) / 2, z: w.z };
}

export interface FitOptions {
  fov: number;
  aspect: number;
  region: Region;
  yaw: number;
  pitch: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  maxEye: number;
  /** Free margin kept inside the region, as a fraction of its size */
  margin?: number;
  minDist?: number;
  maxDist?: number;
}

/**
 * Smallest orbit distance at which every point projects inside the region
 * (with applyRegionView); maxDist when none fits (the walls or the trays hold
 * the camera back).
 */
export function fitOrbitDistance(centre: Vec3, points: Vec3[], o: FitOptions): number {
  const r = cleanRegion(o.region);
  const m = o.margin ?? 0.05;
  const minD = o.minDist ?? 1.5;
  const maxD = o.maxDist ?? 20;
  cam.fov = o.fov;
  cam.aspect = o.aspect;
  cam.near = 0.05;
  cam.far = 200;
  applyRegionView(cam, 1000 * o.aspect, 1000, r);
  cam.updateProjectionMatrix();
  const left = 2 * r.x0 - 1;
  const right = 2 * r.x1 - 1;
  const top = 1 - 2 * r.y0;
  const bottom = 1 - 2 * r.y1;
  const mx = (right - left) * m;
  const my = (top - bottom) * m;
  const fits = (d: number) => {
    const e = wsOrbitEye(centre, o.yaw, o.pitch, d, o.bounds, o.maxEye);
    cam.position.set(e.x, e.y, e.z);
    cam.lookAt(centre.x, centre.y, centre.z);
    cam.updateMatrixWorld(true);
    for (const p of points) {
      v.set(p.x, p.y, p.z).project(cam);
      if (v.z > 1 || v.x < left + mx || v.x > right - mx || v.y < bottom + my || v.y > top - my) return false;
    }
    return true;
  };
  for (let d = minD; d <= maxD; d += 0.1) if (fits(d)) return d;
  return maxD;
}
