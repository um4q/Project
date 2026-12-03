import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Bay } from '../../../sim/bay';
import { MACHINES } from '../../../sim/machines';
import type { Indicator, PanelControl } from '../../../sim/types';
import { INTERACT_KEY, type InteractTarget } from '../../interaction';
import { PANEL_FACE, controlPrompt, formatValue, layoutPanel, nextSelector, selectorPositions, sliderStep, stepSlider } from '../panelLayout';
import { operatorTarget } from '../targets';
import { pickTarget } from '../Interactable';

const ind = (label: string): Indicator => ({ id: label, label, color: '#0f0', on: () => false });
const btn = (id: string, kind: PanelControl['kind'] = 'momentary', extra: Partial<PanelControl> = {}): PanelControl => ({ id, label: id, kind, value: 0, ...extra });

describe('panel layout', () => {
  it('fits every machine panel on the face without overlapping operators', () => {
    for (const def of Object.values(MACHINES)) {
      const m = def.create(1);
      const L = layoutPanel(m.controls, m.indicators, def.title);
      expect(L.lamps.filter((l) => l.kind === 'indicator')).toHaveLength(m.indicators.length);
      expect(L.lamps.filter((l) => l.kind === 'status').map((l) => l.key)).toEqual(['run', 'fault', 'forced']);
      expect(L.ops.length + L.sliders.length).toBe(m.controls.length);
      expect(L.height).toBeLessThan(0.75);
      const pts: { x: number; y: number; r: number; what: string }[] = [
        ...L.lamps.map((l) => ({ x: l.x, y: l.y, r: l.r + 0.006, what: String(l.label) })),
        ...L.ops.map((o) => ({ x: o.x, y: o.y, r: o.control.kind === 'estop' ? 0.05 : PANEL_FACE.buttonR + 0.008, what: o.control.id })),
        ...L.sliders.flatMap((s) => [
          { x: s.minusX, y: s.keysY, r: 0.023, what: `${s.control.id}-` },
          { x: s.plusX, y: s.keysY, r: 0.023, what: `${s.control.id}+` },
        ]),
      ];
      for (const p of pts) {
        expect(Math.abs(p.x) + p.r, `${def.title} ${p.what} x`).toBeLessThanOrEqual(L.width / 2);
        expect(p.y - p.r, `${def.title} ${p.what} bottom`).toBeGreaterThanOrEqual(0);
        expect(p.y + p.r, `${def.title} ${p.what} top`).toBeLessThanOrEqual(L.height);
      }
      for (let i = 0; i < pts.length; i++)
        for (let j = i + 1; j < pts.length; j++)
          expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y), `${def.title}: ${pts[i].what} vs ${pts[j].what}`).toBeGreaterThanOrEqual(pts[i].r + pts[j].r);
      for (const p of L.plates) expect(Math.abs(p.x) + p.w / 2).toBeLessThanOrEqual(L.width / 2 + 1e-9);
    }
  });

  it('wraps many lamps and controls into rows', () => {
    const L = layoutPanel(
      Array.from({ length: 6 }, (_, i) => btn(`b${i}`)),
      Array.from({ length: 9 }, (_, i) => ind(`L${i}`)),
      'Big',
    );
    const rowsOf = (ys: number[]) => new Set(ys.map((y) => y.toFixed(4))).size;
    expect(rowsOf(L.lamps.filter((l) => l.kind === 'indicator').map((l) => l.y))).toBe(2);
    expect(rowsOf(L.ops.map((o) => o.y))).toBe(2);
  });

  it('prompts describe the operator', () => {
    expect(controlPrompt(btn('Start', 'momentary', { contact: 'NO' }))).toBe('Start (N/O pushbutton)');
    expect(controlPrompt(btn('Stop', 'momentary', { contact: 'NC' }))).toBe('Stop (N/C pushbutton)');
    expect(controlPrompt(btn('E-Stop', 'estop'))).toContain('emergency stop');
    expect(controlPrompt(btn('E-Stop', 'estop', { value: 1 }))).toContain('LATCHED');
    expect(controlPrompt(btn('Lamp test', 'latching', { value: 1 }))).toContain('ON');
  });

  it('selectors step through their positions and wrap', () => {
    const s = btn('Mode', 'selector', { min: 0, max: 2 });
    expect(selectorPositions(s)).toEqual([0, 1, 2]);
    expect(nextSelector(s)).toBe(1);
    s.value = 2;
    expect(nextSelector(s)).toBe(0);
    expect(selectorPositions(btn('Hand/Auto', 'selector'))).toEqual([0, 1]);
  });

  it('set-point keys step about 1 % of the range in whole steps, clamped', () => {
    const flow = btn('Flow', 'slider', { min: 0, max: 300, step: 1, units: 'L/min', value: 120 });
    expect(sliderStep(flow)).toBe(3);
    expect(stepSlider(flow, 1)).toBe(123);
    expect(stepSlider(flow, -1)).toBe(117);
    flow.value = 299;
    expect(stepSlider(flow, 1)).toBe(300);
    const temp = btn('Temp', 'slider', { min: -50, max: 80, step: 0.5, units: '°C', value: 25 });
    expect(stepSlider(temp, 1)).toBeCloseTo(26.5, 9);
    expect(formatValue(temp)).toBe('25.0 °C');
    expect(formatValue(flow)).toBe('299 L/min');
  });
});

describe('panel operators drive the machine through the PLC', () => {
  function bay(kind: keyof typeof MACHINES): Bay {
    const b = new Bay('t', MACHINES[kind], { x: 0, z: 0, rotationY: 0 });
    expect(b.loadSample(true).ok).toBe(true);
    return b;
  }
  const ticks = (b: Bay, s: number) => {
    for (let i = 0; i < Math.round(s / 0.005); i++) b.tick();
  };
  const control = (b: Bay, id: string) => b.machine.controls.find((c) => c.id === id)!;
  const lamp = (b: Bay, id: string) => b.machine.indicators.find((i) => i.id === id)!.on(b.io);

  it('Start / Stop on the Bytronic panel run and stop the chain (lamp follows the output)', () => {
    const b = bay('bytronic');
    ticks(b, 0.2);
    expect(lamp(b, 'chain')).toBe(false);
    const start = operatorTarget(b, control(b, 'start'));
    start.onPress!();
    ticks(b, 0.15);
    start.onRelease!();
    ticks(b, 0.5);
    expect(control(b, 'start').value).toBe(0);
    expect(lamp(b, 'chain')).toBe(true);
    const stop = operatorTarget(b, control(b, 'stop'));
    stop.onPress!();
    ticks(b, 0.15);
    stop.onRelease!();
    ticks(b, 0.3);
    expect(lamp(b, 'chain')).toBe(false);
  });

  it('the E-stop latches on press, ignores the release and resets on the next press', () => {
    const b = bay('threeMotor');
    const e = operatorTarget(b, control(b, 'estop'));
    e.onPress!();
    e.onRelease!();
    ticks(b, 0.2);
    expect(control(b, 'estop').value).toBe(1);
    expect(lamp(b, 'estop')).toBe(true);
    e.onPress!();
    e.onRelease!();
    ticks(b, 0.2);
    expect(control(b, 'estop').value).toBe(0);
  });
});

describe('interaction picking', () => {
  function target(label: string): InteractTarget {
    return { label };
  }
  function button(label: string, z: number, visible = true): THREE.Group {
    const g = new THREE.Group();
    g.userData[INTERACT_KEY] = target(label);
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.05));
    m.visible = visible;
    g.add(m);
    g.position.set(0, 0, z);
    g.updateMatrixWorld(true);
    return g;
  }
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1));

  it('returns the nearest interactable within reach', () => {
    const near = button('near', -1);
    const far = button('far', -2);
    expect(pickTarget(ray, [far, near], 2.6)?.target.label).toBe('near');
    expect(pickTarget(ray, [far], 2.6)?.target.label).toBe('far');
    expect(pickTarget(ray, [button('too far', -4)], 2.6)).toBeNull();
  });

  it('skips hidden meshes unless they are hit boxes', () => {
    const hidden = button('hidden', -1, false);
    expect(pickTarget(ray, [hidden], 2.6)).toBeNull();
    (hidden.children[0] as THREE.Mesh).userData.hitBox = true;
    expect(pickTarget(ray, [hidden], 2.6)?.target.label).toBe('hidden');
    const g = button('parent hidden', -1);
    g.visible = false;
    expect(pickTarget(ray, [g], 2.6)).toBeNull();
  });

  it('a solid occluder in front blocks the pick (no pressing buttons through the back of a panel)', () => {
    const btn = button('start', -1.5);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.05));
    wall.position.set(0, 0, -1);
    wall.updateMatrixWorld(true);
    expect(pickTarget(ray, [btn], 2.6, [wall])).toBeNull();
    // an occluder behind the button does not matter
    wall.position.set(0, 0, -2);
    wall.updateMatrixWorld(true);
    expect(pickTarget(ray, [btn], 2.6, [wall])?.target.label).toBe('start');
    // a hidden occluder (e.g. a hidden sign) does not block
    wall.position.set(0, 0, -1);
    wall.visible = false;
    wall.updateMatrixWorld(true);
    expect(pickTarget(ray, [btn], 2.6, [wall])?.target.label).toBe('start');
  });
});
