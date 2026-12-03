/**
 * Shared process-simulation helpers for the tank machines (batch tank, ink run):
 * a layered liquid column with blending, subtractive colour mixing and small
 * numeric helpers. Headless and allocation-free in the per-step paths.
 */

/** One horizontal slice of liquid: its height and its composition (fractions of each feed, summing to 1). */
export interface LiquidLayer {
  /** Height (or volume, in whatever unit the owner uses) of this layer */
  h: number;
  /** Fraction of each component in this layer */
  c: Float64Array;
}

/**
 * A column of liquid made of layers stacked in the order they were added
 * (bottom first). Unmixed feeds sit in layers; blending relaxes every layer
 * toward the column's mean composition until they merge into one layer.
 * Draining takes liquid from the bottom.
 */
export class LayeredLiquid {
  /** Bottom to top */
  readonly layers: LiquidLayer[] = [];
  private readonly mean: Float64Array;
  /** Bit mask of the feeds the top layer is being filled with (-1 when the top layer is a blend) */
  private topFeed = -1;
  private readonly scratch: Float64Array;

  constructor(
    /** Number of components (feeds / pigments) */
    readonly n: number,
    /** Max layers kept; the two lowest merge when exceeded */
    readonly maxLayers = 6,
  ) {
    this.mean = new Float64Array(n);
    this.scratch = new Float64Array(n);
  }

  /** Total height / volume */
  get total(): number {
    let t = 0;
    for (const l of this.layers) t += l.h;
    return t;
  }

  clear(): void {
    this.layers.length = 0;
    this.topFeed = -1;
  }

  /** Add an amount of pure component i on top of the column. */
  add(i: number, amount: number): void {
    if (!(amount > 0)) return;
    this.scratch.fill(0);
    this.scratch[i] = amount;
    this.addMany(this.scratch);
  }

  /**
   * Add several components at once (amount of each), e.g. two valves open
   * together. A new layer starts whenever the set of incoming feeds changes;
   * while the same feeds keep pouring the top layer grows.
   */
  addMany(amounts: ArrayLike<number>): void {
    let total = 0;
    let mask = 0;
    for (let k = 0; k < this.n; k++) {
      const a = amounts[k] ?? 0;
      if (a > 0) {
        total += a;
        mask |= 1 << k;
      }
    }
    if (!(total > 0)) return;
    const top = this.layers[this.layers.length - 1];
    if (top && this.topFeed === mask) {
      const h = top.h + total;
      for (let k = 0; k < this.n; k++) top.c[k] = (top.c[k] * top.h + Math.max(0, amounts[k] ?? 0)) / h;
      top.h = h;
      return;
    }
    if (this.layers.length >= this.maxLayers) this.mergeBottom();
    const c = new Float64Array(this.n);
    for (let k = 0; k < this.n; k++) c[k] = Math.max(0, amounts[k] ?? 0) / total;
    this.layers.push({ h: total, c });
    this.topFeed = mask;
  }

  /** Remove an amount from the bottom of the column. Returns the amount actually removed. */
  removeBottom(amount: number): number {
    let left = amount;
    while (left > 0 && this.layers.length) {
      const b = this.layers[0];
      if (b.h > left) {
        b.h -= left;
        left = 0;
      } else {
        left -= b.h;
        this.layers.shift();
      }
    }
    if (!this.layers.length) this.topFeed = -1;
    return amount - left;
  }

  /** Remove an amount from the top of the column (overflow). Returns the amount actually removed. */
  removeTop(amount: number): number {
    let left = amount;
    while (left > 0 && this.layers.length) {
      const t = this.layers[this.layers.length - 1];
      if (t.h > left) {
        t.h -= left;
        left = 0;
      } else {
        left -= t.h;
        this.layers.pop();
        this.topFeed = -1;
      }
    }
    return amount - left;
  }

  /** Volume-weighted composition of the whole column (all zeros when empty). */
  composition(out: Float64Array = new Float64Array(this.n)): Float64Array {
    out.fill(0);
    const t = this.total;
    if (t <= 0) return out;
    for (const l of this.layers) for (let k = 0; k < this.n; k++) out[k] += (l.c[k] * l.h) / t;
    return out;
  }

  /** 1 when every layer has the mean composition, lower the more stratified the column is. */
  uniformity(): number {
    if (this.layers.length <= 1) return 1;
    const m = this.composition(this.mean);
    let dev = 0;
    for (const l of this.layers) for (let k = 0; k < this.n; k++) dev = Math.max(dev, Math.abs(l.c[k] - m[k]));
    return Math.max(0, 1 - dev);
  }

  /**
   * Blend: relax every layer toward the mean composition at `rate` per second.
   * Layers merge into one when they are practically identical.
   */
  blend(rate: number, dt: number): void {
    if (this.layers.length <= 1 || rate <= 0) return;
    const m = this.composition(this.mean);
    const a = 1 - Math.exp(-rate * dt);
    let dev = 0;
    for (const l of this.layers) {
      for (let k = 0; k < this.n; k++) {
        l.c[k] += (m[k] - l.c[k]) * a;
        dev = Math.max(dev, Math.abs(l.c[k] - m[k]));
      }
    }
    if (dev < 0.002) {
      const h = this.total;
      const keep = this.layers[0];
      keep.h = h;
      keep.c.set(m);
      this.layers.length = 1;
      this.topFeed = -1;
    }
  }

  private mergeBottom(): void {
    const [a, b] = this.layers;
    const h = a.h + b.h;
    for (let k = 0; k < this.n; k++) a.c[k] = h > 0 ? (a.c[k] * a.h + b.c[k] * b.h) / h : a.c[k];
    a.h = h;
    this.layers.splice(1, 1);
    if (this.layers.length === 1) this.topFeed = -1;
  }
}

/** RGB triple, components 0..1 (sRGB). */
export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const v = parseInt(hex.replace('#', ''), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export function rgbToHex(c: RGB | Float64Array | number[]): string {
  const h = (x: number) =>
    Math.round(Math.min(1, Math.max(0, x)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

/**
 * Subtractive (pigment-like) colour mix: weighted geometric mean of each
 * channel's reflectance, so cyan + yellow gives green and a little black
 * darkens a lot. `fractions` need not sum to 1 (they are normalised).
 */
export function mixColor(fractions: ArrayLike<number>, palette: RGB[], out: RGB = [0, 0, 0]): RGB {
  let sum = 0;
  for (let k = 0; k < palette.length; k++) sum += fractions[k] ?? 0;
  if (sum <= 0) {
    out[0] = out[1] = out[2] = 0;
    return out;
  }
  for (let ch = 0; ch < 3; ch++) {
    let acc = 0;
    for (let k = 0; k < palette.length; k++) {
      const w = (fractions[k] ?? 0) / sum;
      if (w > 0) acc += w * Math.log(Math.max(0.03, palette[k][ch]));
    }
    out[ch] = Math.exp(acc);
  }
  return out;
}

/** Largest channel difference between two colours (0..1). */
export function colorDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

/** Move `x` toward `target` by at most `rate * dt`. */
export function approach(x: number, target: number, rate: number, dt: number): number {
  const d = target - x;
  const s = rate * dt;
  return Math.abs(d) <= s ? target : x + Math.sign(d) * s;
}

/** Add or remove an alarm text in place (keeps the array identity, no allocation when unchanged). */
export function setAlarm(list: string[], text: string, active: boolean): void {
  const i = list.indexOf(text);
  if (active && i < 0) list.push(text);
  else if (!active && i >= 0) list.splice(i, 1);
}

export const TAU = Math.PI * 2;
