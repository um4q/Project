/**
 * Merged, vertex-coloured static geometry. Lots of small boxes and cylinders
 * collapse into ONE BufferGeometry (one draw call) with a per-vertex colour, so
 * the plant can have plenty of detail on a modest draw-call budget.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type V3 = [number, number, number];

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);
const cylCache = new Map<string, THREE.CylinderGeometry>();
function unitCyl(seg: number, topRatio: number): THREE.CylinderGeometry {
  const key = `${seg}:${topRatio}`;
  let g = cylCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(topRatio, 1, 1, seg);
    cylCache.set(key, g);
  }
  return g;
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpP = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();

export class GeoBuilder {
  private parts: THREE.BufferGeometry[] = [];

  get size(): number {
    return this.parts.length;
  }

  /** Add a copy of `geo` transformed by position / euler rotation / scale with a flat colour. */
  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, pos: V3, rot: V3 = [0, 0, 0], scale: V3 = [1, 1, 1], uvScale?: [number, number]): this {
    const g = geo.clone();
    tmpE.set(rot[0], rot[1], rot[2], 'YXZ');
    tmpQ.setFromEuler(tmpE);
    tmpM.compose(tmpP.set(pos[0], pos[1], pos[2]), tmpQ, tmpS.set(scale[0], scale[1], scale[2]));
    g.applyMatrix4(tmpM);
    if (uvScale) {
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uvScale[0], uv.getY(i) * uvScale[1]);
    }
    tmpC.set(color);
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col[i * 3] = tmpC.r;
      col[i * 3 + 1] = tmpC.g;
      col[i * 3 + 2] = tmpC.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.parts.push(g);
    return this;
  }

  /** Axis-aligned (optionally yawed) box centred at (x, y, z). */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation, rotY = 0, rotX = 0, rotZ = 0): this {
    return this.add(UNIT_BOX, color, [x, y, z], [rotX, rotY, rotZ], [sx, sy, sz]);
  }

  /** Box spanning two corners (axis aligned). */
  span(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: THREE.ColorRepresentation): this {
    return this.box((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), color);
  }

  /** Cylinder centred at (x, y, z). axis: direction of the cylinder axis. */
  cyl(x: number, y: number, z: number, r: number, h: number, color: THREE.ColorRepresentation, axis: 'x' | 'y' | 'z' = 'y', seg = 12, topRatio = 1): this {
    const rot: V3 = axis === 'y' ? [0, 0, 0] : axis === 'z' ? [Math.PI / 2, 0, 0] : [0, 0, Math.PI / 2];
    return this.add(unitCyl(seg, topRatio), color, [x, y, z], rot, [r, h, r]);
  }

  /** A rod between two points (square section, for diagonals and hangers). */
  rod(a: V3, b: V3, t: number, color: THREE.ColorRepresentation): this {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return this;
    const g = UNIT_BOX.clone();
    const dir = new THREE.Vector3(dx, dy, dz).normalize();
    tmpQ.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    tmpM.compose(tmpP.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), tmpQ, tmpS.set(t, len, t));
    g.applyMatrix4(tmpM);
    this.addColored(g, color);
    return this;
  }

  /** Flat quad lying on the floor (XZ plane, facing +Y). */
  floorQuad(cx: number, cz: number, sx: number, sz: number, y: number, color: THREE.ColorRepresentation, rotY = 0, uvTile?: number): this {
    return this.add(UNIT_PLANE, color, [cx, y, cz], [-Math.PI / 2, rotY, 0], [sx, sz, 1], uvTile ? [sx / uvTile, sz / uvTile] : undefined);
  }

  /** Vertical quad facing direction `rotY` (0 = facing +Z). */
  wallQuad(cx: number, cy: number, cz: number, w: number, h: number, rotY: number, color: THREE.ColorRepresentation, uvScale?: [number, number]): this {
    return this.add(UNIT_PLANE, color, [cx, cy, cz], [0, rotY, 0], [w, h, 1], uvScale);
  }

  private addColored(g: THREE.BufferGeometry, color: THREE.ColorRepresentation): void {
    tmpC.set(color);
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col[i * 3] = tmpC.r;
      col[i * 3 + 1] = tmpC.g;
      col[i * 3 + 2] = tmpC.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.parts.push(g);
  }

  /** Merge everything added so far into one geometry. */
  build(): THREE.BufferGeometry {
    if (!this.parts.length) return new THREE.BufferGeometry();
    const merged = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts = [];
    if (!merged) throw new Error('GeoBuilder: geometries could not be merged');
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    return merged;
  }
}
