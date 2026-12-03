/**
 * Generic furniture of a bay in the bay-local frame: the hanging bay sign, the
 * operator panel, the workstation desk with the laptop, the I/O cabinet and
 * the cable tray drop to it. The machine itself is drawn by its own view.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bay } from '../../sim/bay';
import { GeoBuilder } from './geo';
import { BAY_FURNITURE, CEILING } from './layout';
import { LAB_MAT } from './materials';
import { ControlPanel } from './ControlPanel';
import { IoCabinet } from './IoCabinet';
import { Laptop } from './Laptop';
import { baySignTexture } from './textures';
import { viewState } from './viewState';

const S = BAY_FURNITURE.sign;
const PLANE = new THREE.PlaneGeometry(1, 1);

const STEEL = '#9aa1a8';

let signGeo: THREE.BufferGeometry | null = null;
/** Sign board and its hanger rods (same for every bay). */
function signStatic(): THREE.BufferGeometry {
  if (signGeo) return signGeo;
  const g = new GeoBuilder();
  g.box(S.x, S.y, S.z - 0.03, S.w + 0.08, S.h + 0.08, 0.05, '#1a232c');
  for (const sx of [-1, 1]) g.box(S.x + sx * (S.w / 2 - 0.3), (S.y + S.h / 2 + CEILING.trussBottom) / 2, S.z - 0.03, 0.02, CEILING.trussBottom - S.y - S.h / 2, 0.02, STEEL);
  signGeo = g.build();
  return signGeo;
}

let shellGeo: THREE.BufferGeometry | null = null;
/** The cable tray branch down to the I/O cabinet (same for every bay). */
function shellStatic(): THREE.BufferGeometry {
  if (shellGeo) return shellGeo;
  const g = new GeoBuilder();
  const steel = STEEL;
  // cable tray branch from the aisle tray to the cabinet, with hangers
  const cab = BAY_FURNITURE.cabinet;
  const y = CEILING.tray;
  const x = cab.x;
  const z0 = cab.z - 0.15;
  const z1 = 5.0;
  const len = z1 - z0;
  g.box(x, y, (z0 + z1) / 2, 0.3, 0.01, len, steel);
  for (const sx of [-1, 1]) g.box(x + sx * 0.15, y + 0.04, (z0 + z1) / 2, 0.01, 0.09, len, steel);
  for (let z = z0 + 0.5; z < z1; z += 2) for (const sx of [-1, 1]) g.box(x + sx * 0.17, (y + CEILING.trussBottom) / 2, z, 0.012, CEILING.trussBottom - y, 0.012, steel);
  // cables in the tray
  g.box(x - 0.05, y + 0.02, (z0 + z1) / 2, 0.12, 0.025, len, '#2b2f34');
  // drop from the tray into the cabinet roof
  g.box(x - 0.18, (cab.h + y) / 2 + 0.3, cab.z - 0.05, 0.06, y - cab.h - 0.6, 0.06, '#8e959b');
  shellGeo = g.build();
  return shellGeo;
}

function subtitle(description: string): string {
  const first = description.split(/[.:;]/)[0].trim();
  if (first.length <= 64) return first;
  const cut = first.slice(0, 62);
  return cut.slice(0, cut.lastIndexOf(' ')) + '…';
}

/**
 * The hanging bay sign. It is hidden while the camera studies this bay (orbit
 * view, workstation view): from there it would hang right in front of the machine.
 */
export function BaySign({ bay }: { bay: Bay }) {
  const bayNo = bay.id.replace(/\D/g, '') || bay.id;
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    if (ref.current) ref.current.visible = viewState.focusBay !== bay.id;
  });
  const mat = useMemo(() => {
    const map = baySignTexture(bayNo, bay.title, subtitle(bay.def.description));
    // slightly self-lit so the sign reads from the far end of the aisle
    return new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: '#ffffff', emissiveIntensity: 0.18, roughness: 0.6 });
  }, [bay, bayNo]);
  useEffect(
    () => () => {
      mat.map?.dispose();
      mat.dispose();
    },
    [mat],
  );
  return (
    <group ref={ref}>
      <mesh geometry={signStatic()} material={LAB_MAT.steel()} />
      <mesh geometry={PLANE} material={mat} position={[S.x, S.y, S.z]} scale={[S.w, S.h, 1]} />
    </group>
  );
}

export function BayShell({ bay }: { bay: Bay }) {
  return (
    <group>
      <mesh geometry={shellStatic()} material={LAB_MAT.steel()} />
      <BaySign bay={bay} />
      <ControlPanel bay={bay} />
      <Laptop bay={bay} />
      <IoCabinet bay={bay} />
    </group>
  );
}
