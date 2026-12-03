/**
 * The bay's operator station: a pedestal panel facing +Z (bay-local) with the
 * machine's pushbuttons / E-stop / selectors / set-point keys as 3D operators,
 * its indicator lamps and a controller status row (RUN / FAULT / FORCED).
 * Operating a control calls bay.machine.setControl; lamps only read state.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bay } from '../../sim/bay';
import type { InteractTarget } from '../interaction';
import { Interactable, useOccluder } from './Interactable';
import { GeoBuilder } from './geo';
import { BAY_FURNITURE } from './layout';
import { LAB_MAT, capMaterial } from './materials';
import { PANEL_FACE, formatValue, layoutPanel, selectorPositions, stepSlider, type PanelLayout, type PanelOp, type PanelSliderLayout } from './panelLayout';
import { operatorTarget } from './targets';
import { Readout, panelLegendTexture } from './textures';

/** Top edge of the panel face (m). */
const FACE_TOP = 1.5;
const D = PANEL_FACE.depth;
const FACE_Z = D / 2 + 0.001;

/** Shared lens geometry (domed), scaled per instance. */
export const LENS_GEO = new THREE.SphereGeometry(1, 14, 4, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2);
/** Module LEDs: tiny square lenses (12 triangles each). */
export const LED_GEO = new THREE.BoxGeometry(2, 2, 2);
const CAP_GEO = new THREE.CylinderGeometry(PANEL_FACE.buttonR, PANEL_FACE.buttonR * 1.04, 0.02, 24).rotateX(Math.PI / 2);
const MUSHROOM_GEO = new THREE.CylinderGeometry(PANEL_FACE.estopR * 0.92, PANEL_FACE.estopR, 0.024, 28).rotateX(Math.PI / 2);
const STEM_GEO = new THREE.CylinderGeometry(0.013, 0.013, 0.03, 16).rotateX(Math.PI / 2);
const KNOB_GEO = new THREE.CylinderGeometry(0.024, 0.026, 0.014, 24).rotateX(Math.PI / 2);
const KNOB_BAR_GEO = new THREE.BoxGeometry(0.012, 0.052, 0.02);
const KNOB_MARK_GEO = new THREE.BoxGeometry(0.004, 0.02, 0.002);
const KEY_GEO = new THREE.BoxGeometry(0.036, 0.036, 0.014);
const HIT_GEO = new THREE.CylinderGeometry(1, 1, 0.05, 12).rotateX(Math.PI / 2);
const PLANE_GEO = new THREE.PlaneGeometry(1, 1);

export function panelFaceBottom(layout: PanelLayout): number {
  return Math.max(0.78, FACE_TOP - layout.height);
}

function buildPanelStatic(layout: PanelLayout, y0: number): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const W = layout.width;
  const H = layout.height;
  const enc = '#c4c8c2';
  const dark = '#30343a';
  const chrome = '#8b9197';
  // enclosure and rain hood
  g.box(0, y0 + H / 2, 0, W + 0.04, H + 0.04, D, enc);
  g.box(0, y0 + H + 0.03, 0.01, W + 0.08, 0.02, D + 0.06, '#b4b9b3');
  // door seam
  g.box(0, y0 + H / 2, D / 2 - 0.004, W + 0.044, H + 0.044, 0.006, '#9ea39d');
  // pedestal: post, base, gland box
  g.box(0, (y0 - 0.02) / 2, -0.01, 0.12, y0 - 0.02, 0.12, '#3b4148');
  g.box(0, 0.012, -0.01, 0.42, 0.024, 0.36, '#2a2e33');
  g.box(0, y0 - 0.04, -0.01, 0.2, 0.06, 0.14, '#3b4148');
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.cyl(sx * 0.17, 0.03, -0.01 + sz * 0.14, 0.012, 0.02, chrome, 'y', 8);
  // conduit from the gland to the floor
  g.cyl(0.04, y0 / 2, -0.09, 0.018, y0, '#59606a', 'y', 10);
  // lamp bezels
  for (const l of layout.lamps) g.cyl(l.x, y0 + l.y, FACE_Z + 0.003, l.r + 0.006, 0.008, dark, 'z', 20);
  // operator bezels / e-stop guard plate
  for (const op of layout.ops) {
    if (op.control.kind === 'estop') {
      g.cyl(op.x, y0 + op.y, FACE_Z + 0.002, 0.05, 0.004, '#f2c200', 'z', 32);
      g.cyl(op.x, y0 + op.y, FACE_Z + 0.008, 0.024, 0.012, dark, 'z', 20);
    } else g.cyl(op.x, y0 + op.y, FACE_Z + 0.004, PANEL_FACE.buttonR + 0.008, 0.009, op.control.kind === 'selector' ? dark : chrome, 'z', 24);
  }
  // set-point key bezels
  for (const s of layout.sliders) {
    for (const kx of [s.minusX, s.plusX]) g.box(kx, y0 + s.keysY, FACE_Z + 0.003, 0.046, 0.046, 0.006, dark);
  }
  return g.build();
}

export function ControlPanel({ bay }: { bay: Bay }) {
  const machine = bay.machine;
  const bayNo = bay.id.replace(/\D/g, '') || bay.id;
  const layout = useMemo(() => layoutPanel(machine.controls, machine.indicators, bay.title), [machine, bay.title]);
  const y0 = panelFaceBottom(layout);
  const statics = useMemo(() => buildPanelStatic(layout, y0), [layout, y0]);
  const legend = useMemo(() => {
    const map = panelLegendTexture(layout, `BAY ${bayNo}`);
    return new THREE.MeshStandardMaterial({ map, roughness: 0.55, metalness: 0.05 });
  }, [layout, bayNo]);
  useEffect(
    () => () => {
      statics.dispose();
      legend.map?.dispose();
      legend.dispose();
    },
    [statics, legend],
  );
  const enclosure = useRef<THREE.Mesh>(null);
  useOccluder(enclosure);
  const f = BAY_FURNITURE.panel;
  return (
    <group position={[f.x, 0, f.z]}>
      <mesh ref={enclosure} geometry={statics} material={LAB_MAT.painted()} castShadow receiveShadow />
      <mesh geometry={PLANE_GEO} material={legend} position={[0, y0 + layout.height / 2, FACE_Z]} scale={[layout.width, layout.height, 1]} />
      <PanelLamps bay={bay} layout={layout} y0={y0} />
      {layout.ops.map((op) => (
        <PanelOperator key={op.control.id} bay={bay} op={op} y0={y0} />
      ))}
      {layout.sliders.map((s) => (
        <PanelSetpoint key={s.control.id} bay={bay} s={s} y0={y0} />
      ))}
    </group>
  );
}

// ---------------------------------------------------------------- lamps

const OFF_FACTOR = 0.13;

function PanelLamps({ bay, layout, y0 }: { bay: Bay; layout: PanelLayout; y0: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const colors = useMemo(
    () =>
      layout.lamps.map((l) => {
        const on = new THREE.Color(l.color);
        return { on, off: on.clone().multiplyScalar(OFF_FACTOR) };
      }),
    [layout],
  );
  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    layout.lamps.forEach((l, i) => {
      o.position.set(l.x, y0 + l.y, FACE_Z + 0.006);
      o.scale.set(l.r, l.r, l.r * 0.55);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, colors[i].off);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }, [layout, y0, colors]);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const c = bay.controller;
    const blink = Math.floor(clock.elapsedTime * 2.5) % 2 === 0;
    const inds = bay.machine.indicators;
    layout.lamps.forEach((l, i) => {
      let on: boolean;
      if (l.kind === 'status') {
        if (l.key === 'run') on = c.mode === 'RUN';
        else if (l.key === 'fault') on = c.mode === 'FAULTED' && blink;
        else on = c.forcesActive || (c.io.hasForces && blink);
      } else {
        const ind = inds[l.key as number];
        on = !!ind && ind.on(bay.io);
      }
      m.setColorAt(i, on ? colors[i].on : colors[i].off);
    });
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[LENS_GEO, LAB_MAT.led(), layout.lamps.length]} frustumCulled={false} />;
}

// ---------------------------------------------------------------- operators

function PanelOperator({ bay, op, y0 }: { bay: Bay; op: PanelOp; y0: number }) {
  const c = op.control;
  const target = useMemo(() => operatorTarget(bay, c), [bay, c]);
  const moving = useRef<THREE.Group>(null);
  const latchMat = useMemo(() => (c.kind === 'latching' ? capMaterial(c.color ?? '#2fa84f').clone() : null), [c]);
  const baseColor = useMemo(() => new THREE.Color(c.color ?? '#2fa84f'), [c]);
  useFrame(() => {
    const g = moving.current;
    if (!g) return;
    if (c.kind === 'selector') {
      const pos = selectorPositions(c);
      const i = Math.max(0, pos.indexOf(Math.round(c.value)));
      const span = pos.length > 1 ? Math.PI / 2 : 0;
      g.rotation.z = pos.length > 1 ? span / 2 - (i / (pos.length - 1)) * span : 0;
      return;
    }
    const pressed = c.value !== 0;
    const depth = c.kind === 'estop' ? 0.012 : c.kind === 'latching' ? 0.005 : 0.007;
    g.position.z = pressed ? -depth : 0;
    if (latchMat) latchMat.emissive.copy(baseColor).multiplyScalar(pressed ? 0.7 : 0);
  });
  const hitR = c.kind === 'estop' ? 0.055 : 0.036;
  return (
    <Interactable target={target} position={[op.x, y0 + op.y, FACE_Z]}>
      <group ref={moving}>
        {c.kind === 'estop' ? (
          <>
            <mesh geometry={STEM_GEO} material={LAB_MAT.knob()} position={[0, 0, 0.02]} />
            <mesh geometry={MUSHROOM_GEO} material={capMaterial(c.color ?? '#e01b1b')} position={[0, 0, 0.04]} />
          </>
        ) : c.kind === 'selector' ? (
          <>
            <mesh geometry={KNOB_GEO} material={LAB_MAT.knob()} position={[0, 0, 0.012]} />
            <mesh geometry={KNOB_BAR_GEO} material={LAB_MAT.knob()} position={[0, 0, 0.026]} />
            <mesh geometry={KNOB_MARK_GEO} material={LAB_MAT.knobMark()} position={[0, 0.014, 0.037]} />
          </>
        ) : (
          <mesh geometry={CAP_GEO} material={latchMat ?? capMaterial(c.color ?? '#2fa84f')} position={[0, 0, 0.016]} />
        )}
      </group>
      <mesh geometry={HIT_GEO} visible={false} userData={{ hitBox: true }} position={[0, 0, 0.03]} scale={[hitR, hitR, 1]} />
    </Interactable>
  );
}

// ---------------------------------------------------------------- set-point keys (sliders)

function PanelSetpoint({ bay, s, y0 }: { bay: Bay; s: PanelSliderLayout; y0: number }) {
  const c = s.control;
  const readout = useMemo(() => new Readout(), []);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ map: readout.texture, toneMapped: false }), [readout]);
  const timers = useRef<{ t?: ReturnType<typeof setTimeout>; i?: ReturnType<typeof setInterval> }>({});
  const minusRef = useRef<THREE.Mesh>(null);
  const plusRef = useRef<THREE.Mesh>(null);
  const held = useRef<0 | 1 | -1>(0);
  const targets = useMemo(() => {
    const stop = () => {
      clearTimeout(timers.current.t);
      clearInterval(timers.current.i);
      timers.current = {};
      held.current = 0;
    };
    const make = (dir: 1 | -1): InteractTarget => ({
      get label() {
        return `${c.label} ${dir > 0 ? '+' : '−'}  (${formatValue(c)})`;
      },
      onPress() {
        stop();
        held.current = dir;
        const step = () => bay.machine.setControl(c.id, stepSlider(c, dir));
        step();
        timers.current.t = setTimeout(() => {
          timers.current.i = setInterval(step, 70);
        }, 380);
      },
      onRelease: stop,
    });
    return { minus: make(-1), plus: make(1), stop };
  }, [bay, c]);
  useEffect(
    () => () => {
      targets.stop();
      readout.texture.dispose();
      mat.dispose();
    },
    [targets, readout, mat],
  );
  useFrame(() => {
    readout.draw(formatValue(c));
    if (minusRef.current) minusRef.current.position.z = FACE_Z + 0.009 - (held.current === -1 ? 0.004 : 0);
    if (plusRef.current) plusRef.current.position.z = FACE_Z + 0.009 - (held.current === 1 ? 0.004 : 0);
  });
  return (
    <group>
      <mesh geometry={PLANE_GEO} material={mat} position={[s.x, y0 + s.readoutY, FACE_Z + 0.0015]} scale={[s.readoutW, s.readoutH, 1]} />
      <Interactable target={targets.minus}>
        <mesh ref={minusRef} geometry={KEY_GEO} material={LAB_MAT.keyMinus()} position={[s.minusX, y0 + s.keysY, FACE_Z + 0.009]} />
      </Interactable>
      <Interactable target={targets.plus}>
        <mesh ref={plusRef} geometry={KEY_GEO} material={LAB_MAT.keyPlus()} position={[s.plusX, y0 + s.keysY, FACE_Z + 0.009]} />
      </Interactable>
    </group>
  );
}
