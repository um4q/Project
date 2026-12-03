/** Instanced, per-frame parts of the Bytronic view: workpieces, chain flight dogs and indicator LEDs. */
import { useLayoutEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bay } from '../../../sim/bay';
import { BYT, PART, type BytPart, type BytronicState } from '../../../sim/machines/bytronic';
import { LED_GEO, MAT, PEG_GEO, PEG_MAT, RING_GEO, RING_MAT } from './materials';
import type { LedDef } from './rig';

const MAX_PEGS = 160;
const MAX_RINGS = 280;
const MAGAZINE_SHOWN = 8;
/** Top of the clear magazine tube */
const MAGAZINE_TOP = 1.655;

const _pos = new THREE.Vector3();
const _off = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _one = new THREE.Vector3(1, 1, 1);
const _m = new THREE.Matrix4();

/** All workpieces (pegs, rings, assemblies) as two instanced meshes. */
export function BytronicParts({ bay }: { bay: Bay }) {
  const pegs = useRef<THREE.InstancedMesh>(null!);
  const rings = useRef<THREE.InstancedMesh>(null!);

  useFrame(() => {
    const s = bay.machine.state as BytronicState;
    const pm = pegs.current;
    const rm = rings.current;
    if (!pm || !rm) return;
    let np = 0;
    let nr = 0;
    const put = (p: BytPart) => {
      _e.set(p.tilt, p.yaw, p.roll, 'YXZ');
      _q.setFromEuler(_e);
      if (p.kind === 'peg') {
        if (np < MAX_PEGS) {
          _m.compose(_pos.set(p.x, p.y, p.z), _q, _one);
          pm.setMatrixAt(np++, _m);
        }
        for (let k = 0; k < p.rings && nr < MAX_RINGS; k++) {
          _off.set(0, 0.001 + k * PART.ringH, 0).applyQuaternion(_q);
          _m.compose(_pos.set(p.x + _off.x, p.y + _off.y, p.z + _off.z), _q, _one);
          rm.setMatrixAt(nr++, _m);
        }
      } else if (nr < MAX_RINGS) {
        _m.compose(_pos.set(p.x, p.y, p.z), _q, _one);
        rm.setMatrixAt(nr++, _m);
      }
    };
    for (const p of s.chain) put(p);
    for (const p of s.slide) put(p);
    for (const p of s.belt) put(p);
    for (const p of s.chute) put(p);
    for (const p of s.flying) put(p);
    for (const p of s.bins.assembled) put(p);
    for (const p of s.bins.reject) put(p);
    for (const p of s.bins.overflow) put(p);
    if (s.jam) put(s.jam);
    if (s.hopper) put(s.hopper);

    // magazine stack (bottom first)
    _q.identity();
    let y = BYT.chain.y + 0.1;
    const n = Math.min(MAGAZINE_SHOWN, s.magazine.length);
    for (let i = 0; i < n; i++) {
      const h = s.magazine[i] === 'peg' ? PART.pegH : PART.ringH;
      if (y + h > MAGAZINE_TOP) break;
      _m.compose(_pos.set(BYT.emitX, y, BYT.chain.z), _q, _one);
      if (s.magazine[i] === 'peg') {
        if (np < MAX_PEGS) pm.setMatrixAt(np++, _m);
        y += PART.pegH + 0.002;
      } else {
        if (nr < MAX_RINGS) rm.setMatrixAt(nr++, _m);
        y += PART.ringH + 0.002;
      }
    }

    pm.count = np;
    rm.count = nr;
    pm.instanceMatrix.needsUpdate = true;
    rm.instanceMatrix.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh ref={pegs} args={[PEG_GEO, PEG_MAT, MAX_PEGS]} frustumCulled={false} castShadow receiveShadow />
      <instancedMesh ref={rings} args={[RING_GEO, RING_MAT, MAX_RINGS]} frustumCulled={false} castShadow receiveShadow />
    </>
  );
}

/** Sensor / valve LEDs: one instanced mesh, colour per instance follows the I/O point. */
export function BytronicLeds({ bay, leds }: { bay: Bay; leds: LedDef[] }) {
  const ref = useRef<THREE.InstancedMesh>(null!);
  const state = useRef<Int8Array>(new Int8Array(0));
  const colors = useRef<{ on: THREE.Color; off: THREE.Color }[]>([]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    state.current = new Int8Array(leds.length).fill(-1);
    colors.current = leds.map((l) => {
      const on = new THREE.Color(l.color);
      const off = on.clone().multiplyScalar(0.12);
      return { on, off };
    });
    leds.forEach((l, i) => {
      _m.makeTranslation(l.pos[0], l.pos[1], l.pos[2]);
      mesh.setMatrixAt(i, _m);
      mesh.setColorAt(i, colors.current[i].off);
    });
    mesh.count = leds.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [leds]);

  useFrame(() => {
    const mesh = ref.current;
    if (!mesh) return;
    let dirty = false;
    const st = state.current;
    for (let i = 0; i < leds.length; i++) {
      const l = leds[i];
      const on = l.kind === 'in' ? bay.io.getInput(l.point) : bay.io.getOutput(l.point);
      const v = on ? 1 : 0;
      if (st[i] === v) continue;
      st[i] = v;
      mesh.setColorAt(i, on ? colors.current[i].on : colors.current[i].off);
      dirty = true;
    }
    if (dirty && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh ref={ref} args={[LED_GEO, undefined, Math.max(1, leds.length)]} frustumCulled={false}>
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

const CHAIN_LEN = BYT.chain.x1 - BYT.chain.x0;
const MAX_DOGS = Math.ceil(CHAIN_LEN / BYT.flightPitch) + 1;
/** Flight dog: a low cross bar on the chain links, the part rides in front of it */
const DOG_GEO = new THREE.BoxGeometry(BYT.dogT, BYT.dogH, BYT.chain.width * 0.92);

/** The chain's flight dogs on the top run, placed from the chain's flight phase every frame. */
export function ChainFlights({ bay }: { bay: Bay }) {
  const ref = useRef<THREE.InstancedMesh>(null!);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const s = bay.machine.state as BytronicState;
    let n = 0;
    // dogs turn round the sprockets just past the chain ends
    for (let sp = s.flightPhase; sp <= CHAIN_LEN + 0.01 && n < MAX_DOGS; sp += BYT.flightPitch) {
      _m.makeTranslation(BYT.chain.x0 + sp, BYT.chain.y + BYT.dogH / 2, BYT.chain.z);
      m.setMatrixAt(n++, _m);
    }
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[DOG_GEO, MAT.steel, MAX_DOGS]} frustumCulled={false} castShadow />;
}
