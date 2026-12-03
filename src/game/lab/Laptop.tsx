/** The bay's PLC workstation: a desk with a laptop that opens the workstation overlay. */
import { useMemo } from 'react';
import * as THREE from 'three';
import type { Bay } from '../../sim/bay';
import type { InteractTarget } from '../interaction';
import { useGame } from '../store';
import { Interactable } from './Interactable';
import { GeoBuilder } from './geo';
import { BAY_FURNITURE } from './layout';
import { LAB_MAT } from './materials';

const D = BAY_FURNITURE.desk;
const LID_TILT = -0.22; // radians, lid leaning back
const PLANE = new THREE.PlaneGeometry(1, 1);
const HIT = new THREE.BoxGeometry(0.5, 0.36, 0.42);

let deskGeo: THREE.BufferGeometry | null = null;
function deskStatic(): THREE.BufferGeometry {
  if (deskGeo) return deskGeo;
  const g = new GeoBuilder();
  const leg = '#4a5058';
  // top, legs, modesty panel, cable tray
  g.box(0, D.h - 0.015, 0, D.w, 0.03, D.d, '#a9b1b9');
  g.box(0, D.h - 0.032, D.d / 2 - 0.004, D.w, 0.006, 0.008, '#1f2226');
  for (const sx of [-1, 1]) {
    g.box(sx * (D.w / 2 - 0.05), (D.h - 0.03) / 2, 0, 0.05, D.h - 0.03, D.d - 0.08, leg);
    g.box(sx * (D.w / 2 - 0.05), 0.015, 0, 0.07, 0.03, D.d - 0.02, leg);
  }
  g.box(0, D.h * 0.55, -D.d / 2 + 0.06, D.w - 0.12, 0.3, 0.015, '#5b636c');
  // laptop base (keyboard deck) and lid shell; the screen is a separate glowing plane
  g.box(0.05, D.h + 0.009, 0.03, 0.36, 0.018, 0.25, '#2b2e33');
  g.box(0.05, D.h + 0.0185, 0.05, 0.31, 0.002, 0.12, '#17191c'); // keys
  g.box(0.05, D.h + 0.0185, 0.135, 0.1, 0.001, 0.055, '#34383e'); // touchpad
  // mouse, a binder and a tag-list printout
  g.box(0.36, D.h + 0.012, 0.08, 0.06, 0.024, 0.1, '#202327');
  g.box(-0.42, D.h + 0.025, -0.05, 0.24, 0.05, 0.31, '#2f5d8a');
  g.box(-0.4, D.h + 0.051, 0.12, 0.21, 0.002, 0.29, '#f2f2ee', 0.12);
  // network switch + cable down the leg
  g.box(-0.45, D.h - 0.07, -D.d / 2 + 0.1, 0.18, 0.04, 0.12, '#4a525a');
  deskGeo = g.build();
  return deskGeo;
}

let lidGeo: THREE.BufferGeometry | null = null;
function lidStatic(): THREE.BufferGeometry {
  if (lidGeo) return lidGeo;
  const g = new GeoBuilder();
  g.box(0, 0.12, -0.006, 0.36, 0.24, 0.012, '#2b2e33');
  lidGeo = g.build();
  return lidGeo;
}

export function Laptop({ bay }: { bay: Bay }) {
  const target = useMemo<InteractTarget>(
    () => ({
      label: `Open PLC workstation - ${bay.title}`,
      onPress: () => useGame.getState().openWorkstation(bay.id),
    }),
    [bay],
  );
  return (
    <group position={[D.x, 0, D.z]}>
      <mesh geometry={deskStatic()} material={LAB_MAT.painted()} castShadow receiveShadow />
      <Interactable target={target}>
        {/* lid hinged at the back edge of the base */}
        <group position={[0.05, D.h + 0.018, -0.095]} rotation-x={LID_TILT}>
          <mesh geometry={lidStatic()} material={LAB_MAT.painted()} castShadow />
          <mesh geometry={PLANE} material={LAB_MAT.laptopScreen()} position={[0, 0.125, 0.0005]} scale={[0.33, 0.205, 1]} />
        </group>
        <mesh geometry={HIT} visible={false} userData={{ hitBox: true }} position={[0.05, D.h + 0.15, 0]} />
      </Interactable>
    </group>
  );
}
