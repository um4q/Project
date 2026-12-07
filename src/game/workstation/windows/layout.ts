/**
 * Window layout of the workstation desktop (pure, unit tested): the windows,
 * their rectangles, open / minimized / maximized state and stacking order,
 * presets, clamping and snapping inside the work area, persistence and the
 * free part of the screen the 3D machine is framed in.
 *
 * Rectangles are kept as fractions of the work area (the desktop between the
 * top bar and the taskbar), so a layout follows the browser window from
 * 1280x720 to 4K; they are clamped to pixel minimum sizes when displayed.
 */

export type WinId = 'organizer' | 'logic' | 'toolbox' | 'watch' | 'machine' | 'errors';

/** Window ids in Alt+1 … Alt+6 / taskbar order. */
export const WIN_IDS: readonly WinId[] = ['organizer', 'logic', 'toolbox', 'watch', 'machine', 'errors'];

export interface WinInfo {
  title: string;
  /** Short taskbar label */
  short: string;
  icon: string;
  minW: number;
  minH: number;
}

export const WIN_INFO: Record<WinId, WinInfo> = {
  organizer: { title: 'Controller Organizer', short: 'Organizer', icon: '▣', minW: 170, minH: 140 },
  logic: { title: 'Logic', short: 'Logic', icon: '≣', minW: 340, minH: 200 },
  toolbox: { title: 'Toolbox', short: 'Toolbox', icon: '⊕', minW: 150, minH: 140 },
  watch: { title: 'Watch', short: 'Watch', icon: '◉', minW: 240, minH: 110 },
  machine: { title: 'Machine', short: 'Machine', icon: '⚙', minW: 250, minH: 150 },
  errors: { title: 'Errors', short: 'Errors', icon: '⚠', minW: 240, minH: 100 },
};

export interface Size {
  w: number;
  h: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WinState {
  /** Normal (restored) rectangle as fractions of the work area */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Shown on the desktop or in the taskbar (false: closed) */
  open: boolean;
  /** In the taskbar only */
  min: boolean;
  /** Fills the work area */
  max: boolean;
}

export type PresetId = 'logic-machine' | 'full-editor' | 'machine-focus';

export const PRESETS: { id: PresetId; label: string }[] = [
  { id: 'logic-machine', label: 'Logic + machine' },
  { id: 'full-editor', label: 'Full editor' },
  { id: 'machine-focus', label: 'Machine focus' },
];

export const OPACITIES = [1, 0.92, 0.85, 0.75] as const;

export interface Layout {
  wins: Record<WinId, WinState>;
  /** Stacking order, bottom first (the last visible one has the focus) */
  z: WinId[];
  /** Window opacity (1: opaque) so the bay shows through */
  opacity: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------------------- geometry

export function toPx(w: Pick<WinState, 'x' | 'y' | 'w' | 'h'>, area: Size): Rect {
  return { x: w.x * area.w, y: w.y * area.h, w: w.w * area.w, h: w.h * area.h };
}

export function toFrac(r: Rect, area: Size): Pick<WinState, 'x' | 'y' | 'w' | 'h'> {
  const aw = area.w > 0 ? area.w : 1;
  const ah = area.h > 0 ? area.h : 1;
  return { x: r.x / aw, y: r.y / ah, w: r.w / aw, h: r.h / ah };
}

/**
 * Keep a rectangle inside the area: at least `min` (but never larger than the
 * area), fully inside it. Whole pixels.
 */
export function clampRect(r: Rect, area: Size, min: Size = { w: 0, h: 0 }): Rect {
  const w = Math.round(clamp(r.w, Math.min(min.w, area.w), area.w));
  const h = Math.round(clamp(r.h, Math.min(min.h, area.h), area.h));
  const x = Math.round(clamp(r.x, 0, Math.max(0, area.w - w)));
  const y = Math.round(clamp(r.y, 0, Math.max(0, area.h - h)));
  return { x, y, w, h };
}

/** Where a window is drawn (px): the whole area when maximized, else its clamped rectangle. */
export function displayRect(id: WinId, s: WinState, area: Size): Rect {
  if (s.max) return { x: 0, y: 0, w: Math.round(area.w), h: Math.round(area.h) };
  const i = WIN_INFO[id];
  return clampRect(toPx(s, area), area, { w: i.minW, h: i.minH });
}

export function visible(s: WinState): boolean {
  return s.open && !s.min;
}

export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * Snap the moving edges of `r` to the area's edges and to the edges of
 * `others` when they are within `threshold` px. `edges` says which sides move
 * ('move' keeps the size and moves both).
 */
export function snapRect(r: Rect, area: Size, others: Rect[], edges: Edge | 'move', threshold = 10): Rect {
  const xs = [0, area.w];
  const ys = [0, area.h];
  for (const o of others) {
    // only edges of windows that overlap r on the other axis (or nearly) are useful
    const nearY = o.y < r.y + r.h + threshold && o.y + o.h > r.y - threshold;
    const nearX = o.x < r.x + r.w + threshold && o.x + o.w > r.x - threshold;
    if (nearY) xs.push(o.x, o.x + o.w);
    if (nearX) ys.push(o.y, o.y + o.h);
  }
  const best = (v: number, cands: number[]) => {
    let d = threshold + 1;
    let to = v;
    for (const c of cands) {
      const dd = Math.abs(c - v);
      if (dd < d) {
        d = dd;
        to = c;
      }
    }
    return { d, to };
  };
  const out = { ...r };
  const move = edges === 'move';
  const W = move || edges.includes('w');
  const E = move || edges.includes('e');
  const N = move || edges.includes('n');
  const S = move || edges.includes('s');
  if (move) {
    const l = best(r.x, xs);
    const rr = best(r.x + r.w, xs);
    if (l.d <= threshold || rr.d <= threshold) out.x = l.d <= rr.d ? l.to : rr.to - r.w;
    const t = best(r.y, ys);
    const b = best(r.y + r.h, ys);
    if (t.d <= threshold || b.d <= threshold) out.y = t.d <= b.d ? t.to : b.to - r.h;
    return out;
  }
  if (W) {
    const l = best(r.x, xs);
    if (l.d <= threshold) {
      out.w = r.x + r.w - l.to;
      out.x = l.to;
    }
  }
  if (E) {
    const rr = best(r.x + r.w, xs);
    if (rr.d <= threshold) out.w = rr.to - out.x;
  }
  if (N) {
    const t = best(r.y, ys);
    if (t.d <= threshold) {
      out.h = r.y + r.h - t.to;
      out.y = t.to;
    }
  }
  if (S) {
    const b = best(r.y + r.h, ys);
    if (b.d <= threshold) out.h = b.to - out.y;
  }
  return out;
}

/** Resize `start` by dragging edge(s) `edge` by (dx, dy), keeping the minimum size and the area. */
export function resizeRect(start: Rect, edge: Edge, dx: number, dy: number, area: Size, min: Size): Rect {
  let { x, y, w, h } = start;
  const right = start.x + start.w;
  const bottom = start.y + start.h;
  if (edge.includes('e')) w = clamp(start.w + dx, min.w, area.w - start.x);
  if (edge.includes('s')) h = clamp(start.h + dy, min.h, area.h - start.y);
  if (edge.includes('w')) {
    x = clamp(start.x + dx, 0, right - min.w);
    w = right - x;
  }
  if (edge.includes('n')) {
    y = clamp(start.y + dy, 0, bottom - min.h);
    h = bottom - y;
  }
  return { x, y, w, h };
}

export type SnapZone = 'left' | 'right' | 'top';

/** Aero-style snap zone for a title-bar drag: the pointer (area px) at the left / right / top edge. */
export function snapZone(px: number, py: number, area: Size, margin = 6): SnapZone | null {
  if (py <= margin) return 'top';
  if (px <= margin) return 'left';
  if (px >= area.w - margin) return 'right';
  return null;
}

/** Rectangle of a snap zone (px); 'top' maximizes. */
export function zoneRect(z: SnapZone, area: Size): Rect {
  const half = Math.round(area.w / 2);
  if (z === 'left') return { x: 0, y: 0, w: half, h: area.h };
  if (z === 'right') return { x: half, y: 0, w: area.w - half, h: area.h };
  return { x: 0, y: 0, w: area.w, h: area.h };
}

/**
 * The largest rectangle of the area no obstacle covers, scored by how big a
 * landscape object (aspect `aspect`) would show in it. Null when nothing of at
 * least `minW` x `minH` is free.
 */
export function freeArea(obstacles: Rect[], area: Size, opts: { minW?: number; minH?: number; aspect?: number } = {}): Rect | null {
  const minW = opts.minW ?? 180;
  const minH = opts.minH ?? 140;
  const A = opts.aspect ?? 1.5;
  const obs = obstacles.filter((o) => o.w > 0 && o.h > 0);
  const uniq = (v: number[], hi: number) => [...new Set(v.map((n) => clamp(Math.round(n), 0, hi)))].sort((a, b) => a - b);
  const xs = uniq([0, area.w, ...obs.flatMap((o) => [o.x, o.x + o.w])], area.w);
  const ys = uniq([0, area.h, ...obs.flatMap((o) => [o.y, o.y + o.h])], area.h);
  let best: Rect | null = null;
  let bestScore = 0;
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const x0 = xs[i];
      const x1 = xs[j];
      const w = x1 - x0;
      if (w < minW) continue;
      for (let k = 0; k < ys.length; k++) {
        for (let l = k + 1; l < ys.length; l++) {
          const y0 = ys[k];
          const y1 = ys[l];
          const h = y1 - y0;
          if (h < minH) continue;
          // size of an `A`-shaped object fitted into w x h
          const score = w / h > A ? h * h * A : (w * w) / A;
          if (score <= bestScore) continue;
          if (obs.some((o) => o.x < x1 && o.x + o.w > x0 && o.y < y1 && o.y + o.h > y0)) continue;
          bestScore = score;
          best = { x: x0, y: y0, w, h };
        }
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------- presets

const win = (r: Rect, area: Size, open = true, min = false): WinState => ({ ...toFrac(r, area), open, min, max: false });

/** Pixel rectangles of the default layout ("Logic + machine"): editor windows on the left ~60 %, the machine on the right. */
function defaultRects(area: Size): Record<WinId, Rect> {
  const { w: W, h: H } = area;
  const m = 4;
  const g = 4;
  const edW = Math.round(clamp(W * 0.6, Math.min(W - 200, 640), W - 200));
  const colW = Math.round(clamp(W * 0.14, 180, 270));
  const bottomH = Math.round(clamp(H * 0.3, 130, 320));
  const orgH = Math.round((H - 2 * m - g) * 0.52);
  const logicX = m + colW + g;
  const logicW = edW - logicX;
  const logicH = H - 2 * m - g - bottomH;
  const watchW = Math.round((logicW - g) * 0.56);
  const machineH = Math.round(clamp(H * 0.33, 190, 320));
  const machineX = edW + g;
  return {
    organizer: { x: m, y: m, w: colW, h: orgH },
    toolbox: { x: m, y: m + orgH + g, w: colW, h: H - 2 * m - g - orgH },
    logic: { x: logicX, y: m, w: logicW, h: logicH },
    watch: { x: logicX, y: m + logicH + g, w: watchW, h: bottomH },
    errors: { x: logicX + watchW + g, y: m + logicH + g, w: logicW - watchW - g, h: bottomH },
    machine: { x: machineX, y: H - m - machineH, w: W - m - machineX, h: machineH },
  };
}

export function presetLayout(id: PresetId, area: Size, opacity = 1): Layout {
  const a: Size = { w: Math.max(area.w, 1), h: Math.max(area.h, 1) };
  const d = defaultRects(a);
  const { w: W, h: H } = a;
  const m = 4;
  const g = 4;
  let wins: Record<WinId, WinState>;
  let z: WinId[] = ['machine', 'toolbox', 'organizer', 'watch', 'errors', 'logic'];
  if (id === 'full-editor') {
    const colW = d.organizer.w;
    const logicX = m + colW + g;
    const logicW = W - m - logicX;
    const bottomH = d.watch.h;
    const logicH = H - 2 * m - g - bottomH;
    const watchW = Math.round((logicW - g) * 0.56);
    wins = {
      organizer: win(d.organizer, a),
      toolbox: win(d.toolbox, a),
      logic: win({ x: logicX, y: m, w: logicW, h: logicH }, a),
      watch: win({ x: logicX, y: m + logicH + g, w: watchW, h: bottomH }, a),
      errors: win({ x: logicX + watchW + g, y: m + logicH + g, w: logicW - watchW - g, h: bottomH }, a),
      machine: win(d.machine, a, true, true),
    };
  } else if (id === 'machine-focus') {
    const logicW = Math.round(clamp(W * 0.42, 380, W - 220));
    const logicH = Math.round((H - 2 * m - g) * 0.62);
    const machineH = Math.round(clamp(H * 0.36, 200, 340));
    const mx = m + logicW + g;
    wins = {
      organizer: win(d.organizer, a, true, true),
      toolbox: win(d.toolbox, a, true, true),
      logic: win({ x: m, y: m, w: logicW, h: logicH }, a),
      watch: win({ x: m, y: m + logicH + g, w: logicW, h: H - 2 * m - g - logicH }, a),
      errors: win(d.errors, a, true, true),
      machine: win({ x: mx, y: H - m - machineH, w: W - m - mx, h: machineH }, a),
    };
    z = ['toolbox', 'organizer', 'errors', 'watch', 'machine', 'logic'];
  } else {
    wins = {
      organizer: win(d.organizer, a),
      toolbox: win(d.toolbox, a),
      logic: win(d.logic, a),
      watch: win(d.watch, a),
      errors: win(d.errors, a),
      machine: win(d.machine, a),
    };
  }
  return { wins, z, opacity: clampOpacity(opacity) };
}

export function defaultLayout(area: Size): Layout {
  return presetLayout('logic-machine', area);
}

export function clampOpacity(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0.5, 1) : 1;
}

// ---------------------------------------------------------------------------- state changes (pure)

/** The window with the focus: the top-most visible one. */
export function focused(l: Layout): WinId | null {
  for (let i = l.z.length - 1; i >= 0; i--) if (visible(l.wins[l.z[i]])) return l.z[i];
  return null;
}

export function raise(l: Layout, id: WinId): Layout {
  if (l.z[l.z.length - 1] === id) return l;
  return { ...l, z: [...l.z.filter((x) => x !== id), id] };
}

const patch = (l: Layout, id: WinId, p: Partial<WinState>): Layout => ({ ...l, wins: { ...l.wins, [id]: { ...l.wins[id], ...p } } });

/** Open (if closed), restore (if minimized) and bring to front. */
export function show(l: Layout, id: WinId): Layout {
  const s = l.wins[id];
  return raise(s.open && !s.min ? l : patch(l, id, { open: true, min: false }), id);
}

export function minimize(l: Layout, id: WinId): Layout {
  return patch(l, id, { min: true });
}

export function close(l: Layout, id: WinId): Layout {
  return patch(l, id, { open: false, min: false });
}

export function toggleMax(l: Layout, id: WinId): Layout {
  return raise(patch(l, id, { max: !l.wins[id].max, min: false, open: true }), id);
}

/** Set the normal rectangle (px of `area`); un-maximizes. */
export function setRect(l: Layout, id: WinId, r: Rect, area: Size): Layout {
  return patch(l, id, { ...toFrac(r, area), max: false });
}

/** Taskbar button: open / restore, focus, or minimize the focused window. */
export function taskbarClick(l: Layout, id: WinId): Layout {
  const s = l.wins[id];
  if (!s.open || s.min) return show(l, id);
  if (focused(l) === id) return minimize(l, id);
  return raise(l, id);
}

// ---------------------------------------------------------------------------- persistence

export const LAYOUT_KEY = 'logixsim.ws.layout';
const VERSION = 1;

export function serializeLayout(l: Layout): string {
  return JSON.stringify({ v: VERSION, wins: l.wins, z: l.z, opacity: l.opacity });
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/**
 * A stored layout, validated: every window with finite fractions inside the
 * area (sizes above 2 %), booleans, and a stacking order naming each window
 * once. Null when the text is not a usable layout (then the default is used).
 */
export function parseLayout(text: string | null | undefined): Layout | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(raw) || raw.v !== VERSION || !isObj(raw.wins)) return null;
  const wins = {} as Record<WinId, WinState>;
  for (const id of WIN_IDS) {
    const s = raw.wins[id];
    if (!isObj(s)) return null;
    const x = num(s.x, -0.01, 1);
    const y = num(s.y, -0.01, 1);
    const w = num(s.w, 0.02, 1.01);
    const h = num(s.h, 0.02, 1.01);
    if (x === null || y === null || w === null || h === null) return null;
    if (typeof s.open !== 'boolean' || typeof s.min !== 'boolean' || typeof s.max !== 'boolean') return null;
    wins[id] = { x: clamp(x, 0, 1), y: clamp(y, 0, 1), w: Math.min(w, 1), h: Math.min(h, 1), open: s.open, min: s.min, max: s.max };
  }
  const seen = new Set<WinId>();
  const z: WinId[] = [];
  if (Array.isArray(raw.z)) {
    for (const v of raw.z) {
      if (typeof v === 'string' && (WIN_IDS as readonly string[]).includes(v) && !seen.has(v as WinId)) {
        seen.add(v as WinId);
        z.push(v as WinId);
      }
    }
  }
  // windows missing from the order go to the bottom
  const missing = WIN_IDS.filter((id) => !seen.has(id));
  return { wins, z: [...missing, ...z], opacity: clampOpacity(raw.opacity) };
}

export function loadLayout(storage: Pick<Storage, 'getItem'> | null): Layout | null {
  try {
    return parseLayout(storage?.getItem(LAYOUT_KEY));
  } catch {
    return null;
  }
}

export function storeLayout(storage: Pick<Storage, 'setItem'> | null, l: Layout): void {
  try {
    storage?.setItem(LAYOUT_KEY, serializeLayout(l));
  } catch {
    /* storage unavailable or full */
  }
}

/** The free part of the work area (px) for framing the machine: the largest region no visible window covers. */
export function layoutFreeArea(l: Layout, area: Size): Rect | null {
  const rects = WIN_IDS.filter((id) => visible(l.wins[id])).map((id) => displayRect(id, l.wins[id], area));
  return freeArea(rects, area, { minW: Math.min(220, area.w * 0.2), minH: Math.min(160, area.h * 0.25) });
}
