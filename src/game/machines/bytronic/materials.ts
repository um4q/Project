/** Shared materials and geometries for the Bytronic rig (created once, reused). */
import * as THREE from 'three';
import { PART } from '../../../sim/machines/bytronic';
import type { MatKey } from './kit';
import type { SignLine } from './rig';

const std = (color: string, metalness = 0.1, roughness = 0.6, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });

export const MAT: Record<MatKey, THREE.Material> = {
  alu: std('#b9c0c8', 0.55, 0.38),
  dark: std('#2d3238', 0.45, 0.55),
  top: std('#454c55', 0.15, 0.75),
  yellow: std('#f0c419', 0.1, 0.55),
  motor: std('#2e5f8e', 0.3, 0.45),
  steel: std('#dce1e6', 0.5, 0.25),
  black: std('#1b1d20', 0.2, 0.7),
  sensor: std('#b4bcc5', 0.5, 0.3),
  pom: std('#3a3f45', 0.05, 0.45),
  binGreen: std('#2f8a4a', 0.05, 0.6),
  binRed: std('#b8322a', 0.05, 0.6),
  binGrey: std('#69717b', 0.1, 0.6),
  tube: std('#2f7fd8', 0.05, 0.45),
  screen: std('#0d2a1c', 0.0, 0.3, { emissive: new THREE.Color('#1d8f55'), emissiveIntensity: 0.6 }),
  white: std('#e8eaec', 0.05, 0.5),
};

export const PEG_MAT = std('#dfe4e9', 0.45, 0.3);
export const RING_MAT = std('#f07a24', 0.0, 0.42);

export const MAGAZINE_MAT = new THREE.MeshStandardMaterial({
  color: '#cfe6ff',
  transparent: true,
  opacity: 0.22,
  roughness: 0.05,
  metalness: 0,
  depthWrite: false,
});

export const BEAM_MAT = new THREE.MeshBasicMaterial({ color: '#ff2a2a', transparent: true, opacity: 0.55, depthWrite: false });

/** Stack light lenses: off / on */
const lit = (color: string) => new THREE.MeshBasicMaterial({ color, toneMapped: false });
/** Lit lenses are unlit, non-tone-mapped colours so they keep their hue under any lighting. */
export const LENS = {
  green: [std('#1d4d2a', 0.1, 0.3), lit('#38ff6a')],
  amber: [std('#5a4210', 0.1, 0.3), lit('#ffb000')],
  red: [std('#4d1717', 0.1, 0.3), lit('#ff2d20')],
} as const;

function lathe(points: [number, number][], seg: number): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    points.map(([x, y]) => new THREE.Vector2(x, y)),
    seg,
  );
}

/** Peg: base at y = 0, chamfered top. */
export const PEG_GEO = lathe(
  [
    [0, 0],
    [PART.pegR, 0],
    [PART.pegR, PART.pegH - 0.006],
    [PART.pegR - 0.006, PART.pegH],
    [0, PART.pegH],
  ],
  20,
);

/** Ring (washer): base at y = 0. */
export const RING_GEO = lathe(
  [
    [PART.ringRi, 0],
    [PART.ringRo - 0.002, 0],
    [PART.ringRo, 0.002],
    [PART.ringRo, PART.ringH - 0.002],
    [PART.ringRo - 0.002, PART.ringH],
    [PART.ringRi, PART.ringH],
    [PART.ringRi, 0],
  ],
  24,
);

/** Sensor / valve LED (drawn larger than life so its state reads from the bay front) */
export const LED_GEO = new THREE.SphereGeometry(0.0095, 10, 8);

/** Small canvas used as a live text display (e.g. the gauge readout). */
export function textCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { canvas, ctx, texture };
}

/** Bench nameplate texture. */
export function nameplateTexture(): THREE.CanvasTexture {
  const { ctx, texture } = textCanvas(512, 50);
  ctx.fillStyle = '#e9ecef';
  ctx.fillRect(0, 0, 512, 50);
  ctx.fillStyle = '#1d3557';
  ctx.fillRect(0, 0, 118, 50);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('LogixSim', 10, 26);
  ctx.fillStyle = '#1b1f24';
  ctx.font = 'bold 19px sans-serif';
  ctx.fillText('LX-ICT CONTROL TRAINER  ·  BytronicsMc_1', 130, 26, 372);
  texture.needsUpdate = true;
  return texture;
}

/** Canvas texture of chain links (one link per texture repeat). */
export function chainTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3b4046';
  g.fillRect(0, 0, 64, 32);
  g.fillStyle = '#545b63';
  g.fillRect(3, 2, 58, 28);
  g.fillStyle = '#23272b';
  g.fillRect(0, 0, 3, 32);
  g.fillStyle = '#8a929b';
  for (const y of [8, 24]) {
    g.beginPath();
    g.arc(10, y, 3, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(54, y, 3, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Canvas texture of a rubber belt with a few cleats/marks so motion is visible. */
export function beltTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1f3a2c';
  g.fillRect(0, 0, 128, 32);
  g.fillStyle = '#244434';
  for (let i = 0; i < 128; i += 8) g.fillRect(i, 0, 3, 32);
  g.fillStyle = '#4d6e5b';
  g.fillRect(60, 0, 4, 32);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * Station sign printed on a plate: a bold title and lines of I/O, each a tag
 * name with its address right-aligned in blue ("CHAIN_PEG_DETECT  Local:1:I.Data.0";
 * a point without a tag is printed dimmed), or a plain note. The text shrinks to fit the plate. Aspect = w : h of the
 * plate (canvas 128 px per 0.1 m).
 */
export function stationSignTexture(title: string, lines: readonly SignLine[], w: number, h: number): THREE.CanvasTexture {
  const W = Math.round(w * 1280);
  const H = Math.round(h * 1280);
  const { ctx: g, texture } = textCanvas(W, H);
  g.fillStyle = '#f2f3f0';
  g.fillRect(0, 0, W, H);
  // blue title band
  const band = Math.round(H * 0.26);
  g.fillStyle = '#1d3557';
  g.fillRect(0, 0, W, band);
  g.fillStyle = '#ffffff';
  g.textBaseline = 'middle';
  g.font = `bold ${Math.round(band * 0.72)}px system-ui, Arial, sans-serif`;
  g.fillText(title, 14, band / 2 + 2, W - 28);
  const lh = (H - band - 10) / Math.max(4, lines.length);
  const pad = 14;
  const gap = 18;
  const mono = (px: number) => `bold ${px}px ui-monospace, Consolas, monospace`;
  // one font size for the whole plate: as large as the line height allows and the widest line fits
  let size = Math.round(lh * 0.74);
  g.font = mono(size);
  let widest = 0;
  for (const l of lines) widest = Math.max(widest, g.measureText(l.text).width + (l.addr ? gap + g.measureText(l.addr).width : 0));
  if (widest > W - 2 * pad) size = Math.floor((size * (W - 2 * pad)) / widest);
  g.font = mono(size);
  lines.forEach((l, i) => {
    const y = band + 6 + lh * (i + 0.5) + 1;
    g.textAlign = 'left';
    g.fillStyle = l.noTag ? '#7d858e' : l.addr ? '#16191d' : '#4a525b';
    g.fillText(l.text, pad, y);
    if (l.addr) {
      g.textAlign = 'right';
      g.fillStyle = '#1f63c6';
      g.fillText(l.addr, W - pad, y);
    }
  });
  g.textAlign = 'left';
  g.strokeStyle = '#1d3557';
  g.lineWidth = 4;
  g.strokeRect(2, 2, W - 4, H - 4);
  texture.needsUpdate = true;
  return texture;
}
