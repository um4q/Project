/**
 * Procedural canvas textures for the lab: concrete, wall cladding, floor
 * hatching, fence mesh, and every text label (signs, panel legends, rack
 * module faces, laptop screen, whiteboard). Canvas text works offline - no
 * font downloads. All functions are lazy (call them from components only).
 */
import * as THREE from 'three';
import type { LabelPlate, PanelLayout } from './panelLayout';

export const FONT = '"Segoe UI", system-ui, Roboto, "Helvetica Neue", Arial, sans-serif';
export const MONO = '"Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace';

export function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext('2d')!;
  return { canvas, ctx };
}

export function toTexture(canvas: HTMLCanvasElement, repeat = false, aniso = 4): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Simple seeded PRNG so procedural textures look the same every load. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const once = <T>(make: () => T): (() => T) => {
  let v: T | undefined;
  return () => (v ??= make());
};

// ---------------------------------------------------------------- surfaces

/** Polished concrete, one 4 m slab per tile with saw-cut joints along two edges. */
export const concreteTexture = once(() => {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S, S);
  const r = prng(11);
  ctx.fillStyle = '#9a9b97';
  ctx.fillRect(0, 0, S, S);
  // soft blotches
  for (let i = 0; i < 46; i++) {
    const x = r() * S;
    const y = r() * S;
    const rad = 20 + r() * 90;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const dark = r() < 0.55;
    g.addColorStop(0, dark ? 'rgba(60,60,58,0.07)' : 'rgba(255,255,250,0.07)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // aggregate speckles
  for (let i = 0; i < 9000; i++) {
    const v = 90 + r() * 90;
    ctx.fillStyle = `rgba(${v},${v},${v - 4},${0.18 + r() * 0.25})`;
    ctx.fillRect(r() * S, r() * S, 1 + r() * 1.4, 1 + r() * 1.4);
  }
  // a few hairline cracks / scuffs
  ctx.strokeStyle = 'rgba(50,50,50,0.18)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 7; i++) {
    let x = r() * S;
    let y = r() * S;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (r() - 0.5) * 40;
      y += (r() - 0.5) * 40;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // saw-cut joints
  ctx.fillStyle = 'rgba(40,40,40,0.55)';
  ctx.fillRect(0, 0, S, 2);
  ctx.fillRect(0, 0, 2, S);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(0, 2, S, 1);
  ctx.fillRect(2, 0, 1, S);
  return toTexture(canvas, true, 8);
});

/** Wall cladding: dark dado band at the bottom, ribbed light panels above. 1 m wide x 7 m tall. */
export const wallTexture = once(() => {
  const W = 128;
  const H = 896;
  const { canvas, ctx } = makeCanvas(W, H);
  const band = Math.round((1.15 / 7) * H);
  ctx.fillStyle = '#c3c8cb';
  ctx.fillRect(0, 0, W, H - band);
  // trapezoid ribs every 0.25 m
  for (let i = 0; i < 4; i++) {
    const x = i * (W / 4);
    ctx.fillStyle = 'rgba(0,0,0,0.10)';
    ctx.fillRect(x, 0, 3, H - band);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(x + 3, 0, 2, H - band);
  }
  // panel seam
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(W - 2, 0, 2, H - band);
  // horizontal sheet joint
  ctx.fillRect(0, Math.round(H * 0.38), W, 2);
  // dado band (painted block wall)
  ctx.fillStyle = '#46525e';
  ctx.fillRect(0, H - band, W, band);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = H - band; y < H; y += 18) ctx.fillRect(0, y, W, 1);
  ctx.fillRect(W / 2, H - band, 1, band);
  // yellow kick strip
  ctx.fillStyle = '#d9b02a';
  ctx.fillRect(0, H - band, W, 5);
  return toTexture(canvas, true);
});

/** Diagonal safety hatching (yellow on transparent), one 0.6 m tile. */
export const hatchTexture = once(() => {
  const S = 128;
  const { canvas, ctx } = makeCanvas(S, S);
  ctx.strokeStyle = '#f0c22e';
  ctx.lineWidth = S * 0.22;
  for (let k = -1; k <= 1; k++) {
    ctx.beginPath();
    ctx.moveTo(k * S - S * 0.1, S * 1.1);
    ctx.lineTo(k * S + S * 1.1, -S * 0.1);
    ctx.stroke();
  }
  return toTexture(canvas, true);
});

/** Welded wire fence mesh (transparent background), one 0.25 m tile. */
export const meshTexture = once(() => {
  const S = 64;
  const { canvas, ctx } = makeCanvas(S, S);
  ctx.fillStyle = 'rgba(40,44,48,0.08)';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = 'rgba(38,42,46,0.95)';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(i * 16, 0, 2, S);
    ctx.fillRect(0, i * 16, S, 2);
  }
  return toTexture(canvas, true);
});

// ---------------------------------------------------------------- text helpers

/** Largest font size <= size whose text fits maxW; returns lines (wraps to 2 lines if needed). */
export function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number, size: number, weight = 600, family = FONT, minSize = size * 0.55): { lines: string[]; size: number } {
  const setFont = (s: number) => (ctx.font = `${weight} ${s}px ${family}`);
  for (let s = size; s >= minSize; s -= 1) {
    setFont(s);
    if (ctx.measureText(text).width <= maxW) return { lines: [text], size: s };
  }
  const words = text.split(/\s+/);
  if (words.length > 1) {
    for (let s = size; s >= minSize * 0.85; s -= 1) {
      setFont(s);
      let best: string[] | null = null;
      for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(' ');
        const b = words.slice(i).join(' ');
        if (ctx.measureText(a).width <= maxW && ctx.measureText(b).width <= maxW) {
          best = [a, b];
          break;
        }
      }
      if (best) return { lines: best, size: s * 0.92 };
    }
  }
  setFont(minSize);
  return { lines: [text], size: minSize };
}

export function drawCentred(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, maxW: number, size: number, color: string, weight = 600, family = FONT): void {
  const f = fitText(ctx, text, maxW, size, weight, family);
  ctx.font = `${weight} ${f.size}px ${family}`;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lh = f.size * 1.05;
  f.lines.forEach((l, i) => ctx.fillText(l, cx, cy + (i - (f.lines.length - 1) / 2) * lh));
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------- panel legend

/** Pixels per metre on the panel legend. */
const LEGEND_PPM = 1400;

/** The whole panel face (background, engraved plates, title, lamp bezels) as one texture. */
export function panelLegendTexture(layout: PanelLayout, bayLabel: string): THREE.CanvasTexture {
  const W = layout.width * LEGEND_PPM;
  const H = layout.height * LEGEND_PPM;
  const { canvas, ctx } = makeCanvas(W, H);
  const px = (x: number) => (x + layout.width / 2) * LEGEND_PPM;
  const py = (y: number) => (layout.height - y) * LEGEND_PPM;
  // powder-coated face with a subtle gradient
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#dcdfdb');
  g.addColorStop(1, '#c9ccc7');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
  // title block
  ctx.fillStyle = '#1f3b57';
  roundRect(ctx, px(layout.title.x), py(layout.title.y + 0.024), 0.33 * LEGEND_PPM, 0.05 * LEGEND_PPM, 6);
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  const t = fitText(ctx, layout.title.text, 0.31 * LEGEND_PPM, 30, 700);
  ctx.font = `700 ${t.size}px ${FONT}`;
  ctx.fillText(t.lines.join(' '), px(layout.title.x) + 12, py(layout.title.y - 0.001));
  ctx.fillStyle = '#3b4652';
  ctx.font = `600 17px ${FONT}`;
  ctx.fillText(`${bayLabel} · OPERATOR STATION`, px(layout.title.x) + 2, py(layout.title.y - 0.046));
  // CONTROLLER caption over the status lamps
  const st = layout.lamps.filter((l) => l.kind === 'status');
  if (st.length) {
    const cx = (px(st[0].x) + px(st[st.length - 1].x)) / 2;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#3b4652';
    ctx.font = `700 15px ${FONT}`;
    ctx.fillText('CONTROLLER', cx, py(st[0].y + 0.026));
  }
  for (const s of layout.separators) {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(14, py(s), W - 28, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillRect(14, py(s) + 2, W - 28, 1);
  }
  for (const p of layout.plates) drawPlate(ctx, p, px, py);
  // recessed readout windows for sliders
  for (const s of layout.sliders) {
    ctx.fillStyle = '#2a2d31';
    const w = (s.readoutW + 0.012) * LEGEND_PPM;
    const h = (s.readoutH + 0.012) * LEGEND_PPM;
    roundRect(ctx, px(s.x) - w / 2, py(s.readoutY) - h / 2, w, h, 6);
    ctx.fill();
  }
  return toTexture(canvas, false, 8);
}

function drawPlate(ctx: CanvasRenderingContext2D, p: LabelPlate, px: (x: number) => number, py: (y: number) => number): void {
  const w = p.w * LEGEND_PPM;
  const h = p.h * LEGEND_PPM;
  const x = px(p.x) - w / 2;
  const y = py(p.y) - h / 2;
  if (p.style === 'small') {
    drawCentred(ctx, p.text, px(p.x), py(p.y), w, 18, '#2c3640', 700);
    return;
  }
  ctx.fillStyle = p.style === 'estop' ? '#f2c200' : '#1b1e22';
  roundRect(ctx, x, y, w, h, 5);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  drawCentred(ctx, p.text.toUpperCase(), px(p.x), py(p.y), w - 10, 24, p.style === 'estop' ? '#141414' : '#f4f4f4', 700);
}

/** Small LCD readout (slider value). Call draw() to update. */
export class Readout {
  readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private shown = '';
  constructor(w = 192, h = 52) {
    const c = makeCanvas(w, h);
    this.canvas = c.canvas;
    this.ctx = c.ctx;
    this.texture = toTexture(c.canvas);
  }
  draw(text: string): void {
    if (text === this.shown) return;
    this.shown = text;
    const { ctx, canvas } = this;
    ctx.fillStyle = '#0b1a12';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawCentred(ctx, text, canvas.width / 2, canvas.height / 2 + 1, canvas.width - 12, 34, '#5cff9a', 700, MONO);
    this.texture.needsUpdate = true;
  }
}

/** '+' / '-' key cap glyphs. */
export const glyphTexture = (() => {
  const cache = new Map<string, THREE.CanvasTexture>();
  return (glyph: '+' | '-'): THREE.CanvasTexture => {
    let t = cache.get(glyph);
    if (!t) {
      const { canvas, ctx } = makeCanvas(64, 64);
      ctx.fillStyle = '#2b2f34';
      ctx.fillRect(0, 0, 64, 64);
      ctx.fillStyle = '#f2f2f2';
      ctx.fillRect(16, 29, 32, 7);
      if (glyph === '+') ctx.fillRect(29, 16, 7, 32);
      t = toTexture(canvas);
      cache.set(glyph, t);
    }
    return t;
  };
})();

// ---------------------------------------------------------------- signs

/** Hanging bay sign: big bay number block + machine title. */
export function baySignTexture(bayNo: string, title: string, subtitle: string): THREE.CanvasTexture {
  const W = 1024;
  const H = 222;
  const { canvas, ctx } = makeCanvas(W, H);
  ctx.fillStyle = '#16212c';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#f2c230';
  ctx.fillRect(0, 0, W, 10);
  ctx.fillRect(0, H - 10, W, 10);
  ctx.fillStyle = '#f2c230';
  ctx.fillRect(18, 24, 200, H - 48);
  drawCentred(ctx, 'BAY', 118, 62, 180, 34, '#16212c', 800);
  drawCentred(ctx, bayNo, 118, 132, 180, 96, '#16212c', 800);
  ctx.textAlign = 'left';
  const t = fitText(ctx, title, W - 270, 64, 700);
  ctx.font = `700 ${t.size}px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(t.lines.join(' '), 246, 86);
  const s = fitText(ctx, subtitle, W - 270, 30, 500);
  ctx.font = `500 ${s.size}px ${FONT}`;
  ctx.fillStyle = '#9fb3c6';
  ctx.fillText(s.lines.join(' '), 248, 154);
  return toTexture(canvas, false, 8);
}

/** Wide wall banner. */
export function bannerTexture(title: string, sub: string, w = 1536, h = 256): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(w, h);
  ctx.fillStyle = '#1b2a3a';
  ctx.fillRect(0, 0, w, h);
  // hazard stripes along the bottom edge
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, h - 26, w, 26);
  ctx.clip();
  ctx.fillStyle = '#f2c230';
  ctx.fillRect(0, h - 26, w, 26);
  ctx.fillStyle = '#16191c';
  for (let x = -40; x < w + 40; x += 52) {
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + 26, h - 26);
    ctx.lineTo(x + 52, h - 26);
    ctx.lineTo(x + 26, h);
    ctx.fill();
  }
  ctx.restore();
  // logo mark: ladder rails
  ctx.strokeStyle = '#f2c230';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(70, 46);
  ctx.lineTo(70, h - 62);
  ctx.moveTo(190, 46);
  ctx.lineTo(190, h - 62);
  for (let y = 76; y < h - 62; y += 46) {
    ctx.moveTo(70, y);
    ctx.lineTo(190, y);
  }
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const t = fitText(ctx, title, w - 290, 96, 800);
  ctx.font = `800 ${t.size}px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(t.lines.join(' '), 240, h * 0.38);
  ctx.font = `500 40px ${FONT}`;
  ctx.fillStyle = '#a9bdd0';
  ctx.fillText(sub, 244, h * 0.7);
  return toTexture(canvas, false, 8);
}

/** Small rectangular wall sign (safety / room signs). */
export function wallSignTexture(lines: string[], bg: string, fg: string, w = 512, h = 256): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  const lh = (h - 60) / lines.length;
  lines.forEach((l, i) => drawCentred(ctx, l, w / 2, 30 + lh * (i + 0.5), w - 70, Math.min(64, lh * 0.7), fg, 800));
  return toTexture(canvas);
}

// ---------------------------------------------------------------- equipment faces

/** One module front on the rack face strip. */
export interface RackFaceSlot {
  name: string;
  sub: string;
  /** Width in metres */
  w: number;
  color: string;
  /** Slot number printed above the LED window (default: its index in the strip) */
  slot?: number;
  /** LED window captions under each half of the window, e.g. ['IN', 'OUT'] for a combination module */
  captions?: string[];
}

/**
 * The rack's module fronts as one texture strip: controller (slot 0) then the
 * I/O modules. `slots` gives each module's catalog name and width in metres.
 */
export function rackFaceTexture(slots: RackFaceSlot[], h: number): THREE.CanvasTexture {
  const PPM = 1600;
  const total = slots.reduce((s, m) => s + m.w, 0);
  const { canvas, ctx } = makeCanvas(total * PPM, h * PPM);
  let x = 0;
  slots.forEach((m, i) => {
    const w = m.w * PPM;
    const H = h * PPM;
    ctx.fillStyle = m.color;
    ctx.fillRect(x, 0, w, H);
    // edges
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(x, 0, 2, H);
    ctx.fillRect(x + w - 2, 0, 2, H);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x + 2, 0, 2, H);
    // LED window
    ctx.fillStyle = '#121416';
    ctx.fillRect(x + 6, H * 0.07, w - 12, H * (i === 0 ? 0.26 : 0.43));
    // catalog name
    drawCentred(ctx, m.name, x + w / 2, H * (i === 0 ? 0.41 : 0.58), w - 8, i === 0 ? 30 : 20, '#f0f0f0', 700);
    drawCentred(ctx, m.sub, x + w / 2, H * (i === 0 ? 0.48 : 0.64), w - 8, i === 0 ? 18 : 14, '#a8b0b8', 600);
    // terminal block door
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x + 6, H * 0.7, w - 12, H * 0.26);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    for (let k = 0; k < 6; k++) ctx.fillRect(x + 10, H * (0.73 + k * 0.038), w - 20, 2);
    if (i === 0) {
      // controller: brand + key switch + port
      drawCentred(ctx, 'LogixSim', x + w / 2, H * 0.58, w - 16, 26, '#f2c230', 800);
      ctx.fillStyle = '#0d0f10';
      ctx.fillRect(x + w * 0.3, H * 0.75, w * 0.4, H * 0.07);
      ctx.fillStyle = '#5e666e';
      ctx.fillRect(x + w * 0.2, H * 0.86, w * 0.6, H * 0.06);
    } else {
      // point numbers next to the LED window
      ctx.fillStyle = '#7d8790';
      ctx.font = `600 11px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(`SLOT ${m.slot ?? i}`, x + w / 2, H * 0.03 + 4);
      const caps = m.captions ?? [];
      caps.forEach((c, k) => {
        ctx.fillStyle = '#9aa4ad';
        ctx.font = `700 10px ${FONT}`;
        ctx.fillText(c, x + 6 + ((w - 12) * (k + 0.5)) / caps.length, H * 0.475);
      });
    }
    x += w;
  });
  return toTexture(canvas, false, 8);
}

/** Laptop screen: an editor screenshot-like picture (static). */
export const laptopScreenTexture = once(() => {
  const W = 512;
  const H = 320;
  const { canvas, ctx } = makeCanvas(W, H);
  ctx.fillStyle = '#e9edf1';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#1f3b57';
  ctx.fillRect(0, 0, W, 26);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 15px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('LogixSim Designer', 10, 13);
  ctx.fillStyle = '#33d16a';
  ctx.fillRect(W - 92, 6, 82, 15);
  ctx.fillStyle = '#0d2a14';
  ctx.font = `700 11px ${FONT}`;
  ctx.fillText('RUN · ONLINE', W - 86, 14);
  // toolbar + tree
  ctx.fillStyle = '#cfd6dd';
  ctx.fillRect(0, 26, W, 20);
  ctx.fillStyle = '#d9dfe5';
  ctx.fillRect(0, 46, 112, H - 46);
  ctx.fillStyle = '#56616d';
  ctx.font = `500 11px ${FONT}`;
  ['Controller', '  Tags', 'Tasks', '  MainTask', '   MainProgram', '    MainRoutine', 'I/O Config', '  1 LX-IQ16', '  2 LX-OB16', '  5 LX-IF4'].forEach((s, i) =>
    ctx.fillText(s, 8, 60 + i * 17),
  );
  // ladder
  const x0 = 130;
  const x1 = W - 14;
  ctx.strokeStyle = '#2a3440';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0, 56);
  ctx.lineTo(x0, H - 10);
  ctx.moveTo(x1, 56);
  ctx.lineTo(x1, H - 10);
  ctx.stroke();
  for (let r = 0; r < 5; r++) {
    const y = 76 + r * 50;
    ctx.strokeStyle = r % 2 === 0 ? '#1ea64a' : '#2a3440';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
    ctx.fillStyle = '#e9edf1';
    for (const cx of [x0 + 50, x0 + 120, x1 - 50]) ctx.fillRect(cx - 12, y - 10, 24, 20);
    ctx.strokeStyle = '#2a3440';
    ctx.beginPath();
    for (const cx of [x0 + 50, x0 + 120]) {
      ctx.moveTo(cx - 8, y - 10);
      ctx.lineTo(cx - 8, y + 10);
      ctx.moveTo(cx + 8, y - 10);
      ctx.lineTo(cx + 8, y + 10);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x1 - 50, y, 10, Math.PI * 0.6, Math.PI * 1.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x1 - 50, y, 10, -Math.PI * 0.4, Math.PI * 0.4);
    ctx.stroke();
    ctx.fillStyle = '#56616d';
    ctx.font = `500 9px ${FONT}`;
    ctx.fillText(`${r}`, x0 - 12, y);
  }
  return toTexture(canvas, false, 8);
});

/** Classroom whiteboard. */
export function whiteboardTexture(title: string, lines: string[]): THREE.CanvasTexture {
  const W = 1536;
  const H = 512;
  const { canvas, ctx } = makeCanvas(W, H);
  ctx.fillStyle = '#f7f8f6';
  ctx.fillRect(0, 0, W, H);
  // faint ghosting of old notes
  ctx.fillStyle = 'rgba(80,90,120,0.05)';
  for (let i = 0; i < 10; i++) ctx.fillRect(80 + i * 130, 120 + (i % 3) * 90, 110, 18);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#1f4fa8';
  ctx.font = `700 74px ${FONT}`;
  ctx.fillText(title, 60, 104);
  ctx.strokeStyle = '#1f4fa8';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(60, 124);
  ctx.lineTo(60 + Math.min(W - 120, ctx.measureText(title).width), 128);
  ctx.stroke();
  ctx.fillStyle = '#2b2f36';
  ctx.font = `500 34px ${FONT}`;
  lines.forEach((l, i) => ctx.fillText(l, 70, 190 + i * 46));
  // a rung sketch in red marker
  const x0 = 980;
  const x1 = 1470;
  const y = 250;
  ctx.strokeStyle = '#c0302a';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(x0, 170);
  ctx.lineTo(x0, 420);
  ctx.moveTo(x1, 170);
  ctx.lineTo(x1, 420);
  ctx.moveTo(x0, y);
  ctx.lineTo(x0 + 80, y);
  ctx.moveTo(x0 + 80, y - 26);
  ctx.lineTo(x0 + 80, y + 26);
  ctx.moveTo(x0 + 110, y - 26);
  ctx.lineTo(x0 + 110, y + 26);
  ctx.moveTo(x0 + 110, y);
  ctx.lineTo(x0 + 190, y);
  ctx.moveTo(x0 + 190, y - 26);
  ctx.lineTo(x0 + 190, y + 26);
  ctx.moveTo(x0 + 220, y - 26);
  ctx.lineTo(x0 + 220, y + 26);
  ctx.moveTo(x0 + 220, y);
  ctx.lineTo(x1 - 110, y);
  ctx.moveTo(x1 - 50, y);
  ctx.lineTo(x1, y);
  // seal-in branch
  ctx.moveTo(x0 + 30, y);
  ctx.lineTo(x0 + 30, y + 90);
  ctx.lineTo(x0 + 80, y + 90);
  ctx.moveTo(x0 + 80, y + 64);
  ctx.lineTo(x0 + 80, y + 116);
  ctx.moveTo(x0 + 110, y + 64);
  ctx.lineTo(x0 + 110, y + 116);
  ctx.moveTo(x0 + 110, y + 90);
  ctx.lineTo(x0 + 160, y + 90);
  ctx.lineTo(x0 + 160, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x1 - 80, y, 28, Math.PI * 0.62, Math.PI * 1.38);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x1 - 80, y, 28, -Math.PI * 0.38, Math.PI * 0.38);
  ctx.stroke();
  ctx.fillStyle = '#c0302a';
  ctx.font = `600 26px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('Start', x0 + 95, y - 40);
  ctx.fillText('Stop', x0 + 205, y - 40);
  ctx.fillText('Run', x1 - 80, y - 44);
  ctx.fillText('Run', x0 + 95, y + 150);
  // marker tray shadow
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  ctx.fillRect(0, H - 14, W, 14);
  return toTexture(canvas, false, 8);
}
