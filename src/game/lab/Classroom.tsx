/**
 * Classroom / lab corner at the east end (world x 17..24): workbenches with
 * small trainer cases, stools, an instructor desk, lockers, a parts shelf and
 * the whiteboard titled 'LogixSim Training Plant'.
 */
import { useMemo } from 'react';
import * as THREE from 'three';
import { BUILDING } from '../../sim/world';
import { world } from '../worldInstance';
import { GeoBuilder } from './geo';
import { BENCHES, CLASSROOM_FURNITURE } from './layout';
import { LAB_MAT } from './materials';
import { whiteboardTexture } from './textures';

const PLANE = new THREE.PlaneGeometry(1, 1);

let geoCache: { props: THREE.BufferGeometry; glow: THREE.BufferGeometry } | null = null;
function buildClassroom() {
  if (geoCache) return geoCache;
  const g = new GeoBuilder();
  const glow = new GeoBuilder();
  const frame = '#2f5d8a';
  const top = '#b98f61';
  const benchH = 0.9;
  for (const b of BENCHES) {
    const back = -b.stoolSide; // upstand on the side away from the stools
    // top, frame, shelf, upstand
    g.box(b.x, benchH - 0.025, b.z, b.w, 0.05, b.d, top);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) g.box(b.x + sx * (b.w / 2 - 0.05), (benchH - 0.05) / 2, b.z + sz * (b.d / 2 - 0.05), 0.05, benchH - 0.05, 0.05, frame);
    g.box(b.x, 0.18, b.z, b.w - 0.1, 0.025, b.d - 0.1, '#5a6570');
    g.box(b.x, benchH + 0.3, b.z + back * (b.d / 2 - 0.02), b.w, 0.6, 0.03, '#d7d9d4');
    g.box(b.x, benchH + 0.62, b.z + back * (b.d / 2 - 0.02), b.w + 0.04, 0.04, 0.05, frame);
    g.box(b.x, benchH + 0.07, b.z + back * (b.d / 2 - 0.05), b.w - 0.2, 0.05, 0.04, '#e6e6e0'); // power strip
    for (let k = 0; k < 6; k++) g.box(b.x - b.w / 2 + 0.3 + k * 0.4, benchH + 0.07, b.z + back * (b.d / 2 - 0.072), 0.04, 0.03, 0.005, k % 3 === 2 ? '#d22' : '#333');
    // two trainer cases per bench
    for (const off of [-0.65, 0.65]) {
      const tx = b.x + off;
      const tz = b.z + back * 0.08;
      g.box(tx, benchH + 0.03, tz, 0.56, 0.06, 0.38, '#3a4047');
      // sloped face plate
      g.box(tx, benchH + 0.11, tz + back * 0.04, 0.52, 0.02, 0.3, '#c9ccc6', 0, back * -0.45);
      // mini rack, buttons and lamps on the face
      g.box(tx - 0.13, benchH + 0.15, tz + back * 0.08, 0.2, 0.08, 0.06, '#24282d', 0, back * -0.45);
      const fy = benchH + 0.125;
      for (let k = 0; k < 4; k++) g.cyl(tx + 0.04 + k * 0.05, fy, tz - back * 0.03, 0.013, 0.02, ['#2fa84f', '#d23a2a', '#2fa84f', '#f2c200'][k], 'y', 10);
      for (let k = 0; k < 4; k++) glow.cyl(tx + 0.04 + k * 0.05, fy + 0.012, tz + back * 0.06, 0.008, 0.008, ['#3f3', '#f44', '#fa2', '#3f3'][k], 'y', 8);
      // laptop shell on half of the benches
      if (off > 0 && b.z < 0) {
        g.box(tx + 0.05, benchH + 0.012, tz - back * 0.33, 0.33, 0.02, 0.23, '#2b2e33');
        g.box(tx + 0.05, benchH + 0.12, tz - back * 0.22, 0.33, 0.21, 0.012, '#2b2e33', 0, back * 0.25);
      }
    }
    // stools
    for (const off of [-0.7, 0.0, 0.7]) {
      const sx = b.x + off;
      const sz = b.z + b.stoolSide * (b.d / 2 + 0.38);
      g.cyl(sx, 0.66, sz, 0.17, 0.05, '#1f2226', 'y', 16);
      g.cyl(sx, 0.34, sz, 0.025, 0.62, '#8a9096', 'y', 8);
      g.cyl(sx, 0.03, sz, 0.22, 0.04, '#2a2d31', 'y', 16);
      g.cyl(sx, 0.25, sz, 0.18, 0.015, '#8a9096', 'y', 16);
    }
  }
  // instructor desk with monitor and chair
  const d = CLASSROOM_FURNITURE.desk;
  g.box(d.x, 0.74, d.z, d.w, 0.04, d.d, '#a9b1b9');
  for (const sx of [-1, 1]) g.box(d.x + sx * (d.w / 2 - 0.04), 0.37, d.z, 0.04, 0.72, d.d - 0.04, '#2f3338');
  g.box(d.x, 0.45, d.z - d.d / 2 + 0.03, d.w - 0.08, 0.5, 0.02, '#3b4148');
  g.box(d.x + 0.2, 0.78, d.z - 0.15, 0.2, 0.02, 0.15, '#25282c');
  g.box(d.x + 0.2, 0.9, d.z - 0.17, 0.04, 0.24, 0.04, '#25282c');
  g.box(d.x + 0.2, 1.08, d.z - 0.16, 0.6, 0.36, 0.03, '#1b1d20');
  glow.box(d.x + 0.2, 1.08, d.z - 0.143, 0.56, 0.32, 0.002, '#2f6aa8');
  g.cyl(d.x + 0.2, 0.5, d.z + 0.65, 0.24, 0.07, '#1f2226', 'y', 16);
  g.box(d.x + 0.2, 0.78, d.z + 0.86, 0.42, 0.5, 0.06, '#1f2226');
  g.cyl(d.x + 0.2, 0.25, d.z + 0.65, 0.03, 0.45, '#7a8086', 'y', 8);
  g.cyl(d.x + 0.2, 0.04, d.z + 0.65, 0.28, 0.05, '#2a2d31', 'y', 5);
  // lockers along the north wall
  const L = CLASSROOM_FURNITURE.lockers;
  const n = 7;
  for (let k = 0; k < n; k++) {
    const w = L.w / n;
    const x = L.x - L.w / 2 + w * (k + 0.5);
    g.box(x, L.h / 2 + 0.08, L.z, w - 0.012, L.h, L.d, '#56789a');
    for (let v = 0; v < 4; v++) g.box(x, L.h - 0.15 - v * 0.04, L.z + L.d / 2 + 0.002, w * 0.5, 0.012, 0.004, '#36506a');
    g.box(x + w * 0.32, L.h * 0.55, L.z + L.d / 2 + 0.01, 0.025, 0.1, 0.02, '#cfd3d6');
  }
  g.box(L.x, 0.04, L.z, L.w, 0.08, L.d - 0.04, '#2a2d31');
  // parts shelf on the south wall
  const S = CLASSROOM_FURNITURE.shelf;
  for (const sx of [-1, 0, 1]) g.box(S.x + sx * (S.w / 2 - 0.03), S.h / 2, S.z, 0.05, S.h, S.d, '#2f5d8a');
  for (let k = 0; k < 5; k++) g.box(S.x, 0.12 + k * 0.5, S.z, S.w, 0.03, S.d, '#e47c1c');
  const binColors = ['#2f6fd8', '#d23a2a', '#f2c200', '#2fa84f', '#6d7680'];
  for (let k = 0; k < 4; k++)
    for (let i = 0; i < 9; i++) {
      const bx = S.x - S.w / 2 + 0.25 + i * 0.46;
      g.box(bx, 0.24 + k * 0.5, S.z - 0.05, 0.36, 0.2, 0.4, binColors[(i + k) % binColors.length]);
    }
  // whiteboard frame and tray
  const wb = CLASSROOM_FURNITURE.whiteboard;
  g.box(BUILDING.maxX - 0.03, wb.y, wb.z, 0.04, wb.h + 0.08, wb.w + 0.08, '#b8bec4');
  g.box(BUILDING.maxX - 0.08, wb.y - wb.h / 2 - 0.05, wb.z, 0.1, 0.03, wb.w * 0.6, '#b8bec4');
  for (let k = 0; k < 3; k++) g.cyl(BUILDING.maxX - 0.09, wb.y - wb.h / 2 - 0.025, wb.z - 0.3 + k * 0.15, 0.01, 0.12, ['#1f4fa8', '#c0302a', '#222'][k], 'z', 8);
  geoCache = { props: g.build(), glow: glow.build() };
  return geoCache;
}

export function Classroom() {
  const geo = useMemo(() => buildClassroom(), []);
  const board = useMemo(() => {
    const lines = [
      ...world.bays.map((b) => `${b.id.replace('bay', 'Bay ')}  –  ${b.title}`),
      '',
      'Walk up to a panel: [E] to press buttons',
      'Laptop on each desk: open the PLC workstation',
    ];
    return new THREE.MeshStandardMaterial({ map: whiteboardTexture('LogixSim Training Plant', lines), roughness: 0.35 });
  }, []);
  const wb = CLASSROOM_FURNITURE.whiteboard;
  return (
    <group>
      <mesh geometry={geo.props} material={LAB_MAT.painted()} castShadow receiveShadow />
      <mesh geometry={geo.glow} material={LAB_MAT.glow()} />
      <mesh geometry={PLANE} material={board} position={[BUILDING.maxX - 0.055, wb.y, wb.z]} rotation-y={-Math.PI / 2} scale={[wb.w, wb.h, 1]} />
    </group>
  );
}
