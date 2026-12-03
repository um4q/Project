/**
 * Control panel face layout from a machine's controls and indicators (pure).
 * Face coordinates in metres: x across the face (centre 0), y up from the
 * bottom edge of the face. The 3D panel and its legend texture both use it.
 */
import type { Indicator, PanelControl } from '../../sim/types';

export const PANEL_FACE = {
  width: 0.68,
  pad: 0.025,
  depth: 0.17,
  headerH: 0.1,
  lampRowH: 0.11,
  opRowH: 0.155,
  sliderRowH: 0.175,
  lampR: 0.017,
  statusR: 0.011,
  buttonR: 0.021,
  estopR: 0.034,
} as const;

export type StatusKey = 'run' | 'fault' | 'forced';

export interface PanelLamp {
  kind: 'status' | 'indicator';
  /** status key or indicator index */
  key: StatusKey | number;
  label: string;
  color: string;
  x: number;
  y: number;
  r: number;
}

export interface PanelOp {
  control: PanelControl;
  x: number;
  y: number;
}

export interface PanelSliderLayout {
  control: PanelControl;
  x: number;
  /** label plate centre y */
  labelY: number;
  /** readout centre y and size */
  readoutY: number;
  readoutW: number;
  readoutH: number;
  /** minus / plus key centres */
  keysY: number;
  minusX: number;
  plusX: number;
}

export interface LabelPlate {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  style: 'plate' | 'small' | 'estop';
}

export interface PanelLayout {
  width: number;
  height: number;
  title: { x: number; y: number; text: string };
  lamps: PanelLamp[];
  ops: PanelOp[];
  sliders: PanelSliderLayout[];
  plates: LabelPlate[];
  /** y of the horizontal separators drawn on the legend */
  separators: number[];
}

export const STATUS_LAMPS: { key: StatusKey; label: string; color: string }[] = [
  { key: 'run', label: 'RUN', color: '#33d16a' },
  { key: 'fault', label: 'FAULT', color: '#ff3b30' },
  { key: 'forced', label: 'FORCED', color: '#ffb020' },
];

function columns(n: number, max: number): number[] {
  // row sizes: as even as possible with at most `max` per row
  if (n <= 0) return [];
  const rows = Math.ceil(n / max);
  const base = Math.floor(n / rows);
  const extra = n % rows;
  return Array.from({ length: rows }, (_, i) => base + (i < extra ? 1 : 0));
}

export function layoutPanel(controls: PanelControl[], indicators: Indicator[], title: string): PanelLayout {
  const P = PANEL_FACE;
  const W = P.width;
  const innerW = W - 2 * P.pad;
  const left = -W / 2 + P.pad;
  const ops = controls.filter((c) => c.kind !== 'slider');
  const sliders = controls.filter((c) => c.kind === 'slider');
  const lampRows = columns(indicators.length, 6);
  const opRows = columns(ops.length, 4);
  const sliderRows = columns(sliders.length, 3);
  const H = 2 * P.pad + P.headerH + lampRows.length * P.lampRowH + opRows.length * P.opRowH + sliderRows.length * P.sliderRowH;

  const out: PanelLayout = { width: W, height: H, title: { x: left, y: H - P.pad - 0.03, text: title }, lamps: [], ops: [], sliders: [], plates: [], separators: [] };

  // header: title on the left, controller status lamps on the right
  let top = H - P.pad;
  STATUS_LAMPS.forEach((s, i) => {
    const x = W / 2 - P.pad - 0.04 - (STATUS_LAMPS.length - 1 - i) * 0.07;
    const y = top - 0.032;
    out.lamps.push({ kind: 'status', key: s.key, label: s.label, color: s.color, x, y, r: P.statusR });
    out.plates.push({ x, y: y - 0.033, w: 0.066, h: 0.02, text: s.label, style: 'small' });
  });
  top -= P.headerH;
  out.separators.push(top + 0.005);

  // indicator lamps
  let li = 0;
  for (const n of lampRows) {
    const colW = innerW / n;
    for (let c = 0; c < n; c++, li++) {
      const ind = indicators[li];
      const x = left + colW * (c + 0.5);
      const y = top - 0.035;
      out.lamps.push({ kind: 'indicator', key: li, label: ind.label, color: ind.color, x, y, r: P.lampR });
      out.plates.push({ x, y: y - 0.045, w: Math.min(colW - 0.01, 0.13), h: 0.03, text: ind.label, style: 'plate' });
    }
    top -= P.lampRowH;
  }

  // pushbuttons, e-stops and selectors
  let oi = 0;
  for (const n of opRows) {
    const colW = innerW / n;
    for (let c = 0; c < n; c++, oi++) {
      const ctl = ops[oi];
      const x = left + colW * (c + 0.5);
      const y = top - 0.06;
      out.ops.push({ control: ctl, x, y });
      const estop = ctl.kind === 'estop';
      out.plates.push({ x, y: y - (estop ? 0.071 : 0.062), w: Math.min(colW - 0.01, 0.14), h: 0.03, text: ctl.label, style: estop ? 'estop' : 'plate' });
    }
    top -= P.opRowH;
  }

  // sliders (analog set-points): label, readout, - / + keys
  let si = 0;
  for (const n of sliderRows) {
    const colW = innerW / n;
    for (let c = 0; c < n; c++, si++) {
      const ctl = sliders[si];
      const x = left + colW * (c + 0.5);
      const labelY = top - 0.022;
      out.plates.push({ x, y: labelY, w: Math.min(colW - 0.01, 0.17), h: 0.03, text: ctl.label, style: 'plate' });
      out.sliders.push({
        control: ctl,
        x,
        labelY,
        readoutY: top - 0.068,
        readoutW: Math.min(colW - 0.02, 0.16),
        readoutH: 0.042,
        keysY: top - 0.128,
        minusX: x - 0.04,
        plusX: x + 0.04,
      });
    }
    top -= P.sliderRowH;
  }
  return out;
}

/** Prompt text for a panel control (shown as "[E] ..."). */
export function controlPrompt(c: PanelControl): string {
  switch (c.kind) {
    case 'momentary':
      return `${c.label} (${c.contact === 'NC' ? 'N/C' : 'N/O'} pushbutton)`;
    case 'latching':
      return `${c.label} (latching, ${c.value ? 'ON' : 'OFF'})`;
    case 'estop':
      return c.value ? `${c.label} LATCHED - press to twist-release` : `${c.label} (emergency stop, latching)`;
    case 'selector':
      return `${c.label}: position ${c.value} - turn`;
    case 'slider':
      return `${c.label} ${formatValue(c)}`;
  }
}

/** Selector positions (min..max, default 0..1). */
export function selectorPositions(c: PanelControl): number[] {
  const lo = Math.round(c.min ?? 0);
  const hi = Math.max(lo + 1, Math.round(c.max ?? 1));
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
}

/** Next selector position (wraps). */
export function nextSelector(c: PanelControl): number {
  const pos = selectorPositions(c);
  const i = pos.indexOf(Math.round(c.value));
  return pos[(i + 1) % pos.length];
}

/** Slider step used by the - / + keys (the control's step, or 1 % of the range). */
export function sliderStep(c: PanelControl): number {
  const range = Math.abs((c.max ?? 1) - (c.min ?? 0)) || 1;
  const s = c.step && c.step > 0 ? c.step : range / 100;
  // a key press moves about 1 % of the range, in whole multiples of the control's step
  const k = Math.max(1, Math.round(range / 100 / s));
  return k * s;
}

/** Value after one - / + key press (clamped, snapped to the step). */
export function stepSlider(c: PanelControl, dir: 1 | -1): number {
  const lo = c.min ?? 0;
  const hi = c.max ?? 1;
  const st = sliderStep(c);
  const base = c.step && c.step > 0 ? c.step : st;
  const v = Math.round((c.value + dir * st - lo) / base) * base + lo;
  return Math.min(hi, Math.max(lo, Number(v.toFixed(6))));
}

export function formatValue(c: PanelControl): string {
  const step = c.step ?? 0;
  const digits = step > 0 && step < 1 ? Math.min(3, Math.ceil(-Math.log10(step))) : 0;
  return `${c.value.toFixed(digits)}${c.units ? ' ' + c.units : ''}`;
}
