/**
 * Static geometry builder for the Bytronic rig: primitives are transformed into
 * the bay-local frame and merged per material, so the whole static rig costs one
 * draw call per material.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type MatKey =
  | 'alu'
  | 'dark'
  | 'top'
  | 'yellow'
  | 'motor'
  | 'steel'
  | 'black'
  | 'sensor'
  | 'pom'
  | 'binGreen'
  | 'binRed'
  | 'binGrey'
  | 'tube'
  | 'screen'
  | 'white';

export type V3 = readonly [number, number, number];

export class Kit {
  private readonly groups = new Map<MatKey, THREE.BufferGeometry[]>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);

  add(mat: MatKey, geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    this.e.set(rx, ry, rz);
    this.q.setFromEuler(this.e);
    this.m.compose(this.v.set(x, y, z), this.q, this.one);
    geo.applyMatrix4(this.m);
    if (geo.index) geo = geo.toNonIndexed();
    let list = this.groups.get(mat);
    if (!list) this.groups.set(mat, (list = []));
    list.push(geo);
  }

  box(mat: MatKey, sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    this.add(mat, new THREE.BoxGeometry(sx, sy, sz), x, y, z, rx, ry, rz);
  }

  /** Cylinder of radius r and length h centred at (x, y, z) with its axis along `axis`. */
  cyl(mat: MatKey, r: number, h: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'y', seg = 16, rTop = r): void {
    const g = new THREE.CylinderGeometry(rTop, r, h, seg);
    if (axis === 'x') this.add(mat, g, x, y, z, 0, 0, -Math.PI / 2);
    else if (axis === 'z') this.add(mat, g, x, y, z, Math.PI / 2, 0, 0);
    else this.add(mat, g, x, y, z);
  }

  /** Axis-aligned bar from a to b (they differ in one coordinate), square section t. */
  bar(mat: MatKey, a: V3, b: V3, t: number): void {
    const sx = Math.abs(b[0] - a[0]) || t;
    const sy = Math.abs(b[1] - a[1]) || t;
    const sz = Math.abs(b[2] - a[2]) || t;
    this.box(mat, sx, sy, sz, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  }

  /** Flexible tube (air line) through the given points. */
  tube(mat: MatKey, pts: V3[], r: number): void {
    const curve = new THREE.CatmullRomCurve3(
      pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      false,
      'catmullrom',
      0.2,
    );
    this.add(mat, new THREE.TubeGeometry(curve, Math.max(12, pts.length * 8), r, 6, false), 0, 0, 0);
  }

  /** Open-top tote: inner half sizes hx/hz, wall height h, floor top at floorY. */
  tote(mat: MatKey, cx: number, floorY: number, cz: number, hx: number, hz: number, h: number, t = 0.008): void {
    this.box(mat, 2 * hx + 2 * t, t, 2 * hz + 2 * t, cx, floorY - t / 2, cz);
    this.box(mat, 2 * hx + 2 * t, h, t, cx, floorY + h / 2, cz - hz - t / 2);
    this.box(mat, 2 * hx + 2 * t, h, t, cx, floorY + h / 2, cz + hz + t / 2);
    this.box(mat, t, h, 2 * hz, cx - hx - t / 2, floorY + h / 2, cz);
    this.box(mat, t, h, 2 * hz, cx + hx + t / 2, floorY + h / 2, cz);
  }

  /** Merge each material group into one mesh. */
  build(materials: Record<MatKey, THREE.Material>, shadows: (k: MatKey) => boolean): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    for (const [key, list] of this.groups) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, materials[key]);
      mesh.castShadow = shadows(key);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      meshes.push(mesh);
    }
    this.groups.clear();
    return meshes;
  }
}
