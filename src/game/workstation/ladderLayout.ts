/**
 * Rung layout for the graphical ladder view (pure, no React).
 *
 * A rung is laid out left to right on its main wire; a branch stacks its legs
 * vertically between two vertical bars. Every series shares one wire height,
 * so contacts, coils and boxes line up. The trailing group of output
 * instructions is pushed against the right rail (as in Logix editors).
 *
 * Every placed instruction keeps the pre-order element id used by the
 * controller's power-flow array (`walkRung`), and every wire segment carries a
 * `PowerSrc` saying which power value energizes it, so the online view only
 * evaluates `power[id]` at render time.
 */
import { getInstruction, type LadderElement, type LadderInstr, type Rung } from '../../plc';
import { boxInfo, isBox, symbolKind, symbolLetter, type BoxInfo, type OperandDescription, type SymbolKind } from './operandInfo';
import type { SeriesRef, Slot } from './rungEdit';

export const L = {
  /** Left rail x */
  railX: 4,
  /** Wire lead from the rail to the first element */
  railLead: 10,
  /** Monospace operand font (11 px) width per character */
  charW: 6.7,
  /** Description / label font (10 px sans) width per character (conservative) */
  descCharW: 5.6,
  descLineH: 11,
  maxDescLines: 3,
  contactMinW: 92,
  boxMinW: 150,
  boxMaxW: 300,
  /** Wire lead each side of a box */
  boxLead: 10,
  boxTop: 10,
  boxHeader: 30,
  operandLineH: 13,
  valueLineH: 12,
  bitsColW: 30,
  bitRowH: 14,
  legGap: 10,
  /** Branch edge to vertical bar */
  barInset: 6,
  /** Vertical bar to leg start */
  legInset: 6,
  emptyLegW: 34,
  padTop: 8,
  padBottom: 8,
  minRightGap: 16,
} as const;

export type PowerSrc = { k: 'rung' } | { k: 'el'; id: number } | { k: 'any'; of: PowerSrc[] };

export interface PlacedInstr {
  id: number;
  instr: LadderInstr;
  shape: 'symbol' | 'box';
  symbol?: SymbolKind;
  /** Left edge of the cell and wire y */
  x: number;
  y: number;
  w: number;
  /** Text drawn above/inside/below */
  label: string;
  descLines: string[];
  alias?: string;
  box?: BoxInfo;
  /** Box geometry (relative to cell) */
  boxW?: number;
  boxH?: number;
  /** Power at the element's input */
  powerIn: PowerSrc;
}

export interface WireSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  power: PowerSrc;
}

export interface RungLayout {
  width: number;
  height: number;
  /** Main wire y */
  wireY: number;
  rightRailX: number;
  items: PlacedInstr[];
  wires: WireSeg[];
  /** Power at the right rail */
  outPower: PowerSrc;
  /** Number of elements (pre-order ids 0..count-1) */
  count: number;
  /** Drop targets and element boxes for the graphical editor */
  targets: LayoutTargets;
}

// ---------------------------------------------------------------------------- editor targets

/** An insertion point drawn on a wire: the horizontal span [x1, x2] at wire y (x1 === x2 between two elements). */
export interface DropSlot {
  slot: Slot;
  x1: number;
  x2: number;
  y: number;
}

/** Where a new (last) leg of a branch would go. */
export interface LegTarget {
  branch: number;
  /** Index of the new leg (= current number of legs) */
  leg: number;
  /** Left and right vertical bar x */
  x1: number;
  x2: number;
  /** Wire y of the last leg, and y of the new leg's wire */
  yFrom: number;
  y: number;
}

/** Extent of one element (instruction or branch) for hit tests and highlights. */
export interface ElementBox {
  id: number;
  kind: 'instr' | 'branch';
  series: SeriesRef;
  /** Index in its series */
  index: number;
  x1: number;
  x2: number;
  /** Wire y */
  y: number;
  top: number;
  bottom: number;
}

/** Geometry of a branch: its vertical bars and leg wires. */
export interface BranchGeom {
  id: number;
  leftBar: number;
  rightBar: number;
  legYs: number[];
}

export interface LayoutTargets {
  slots: DropSlot[];
  legs: LegTarget[];
  elements: ElementBox[];
  branches: BranchGeom[];
}

export type Describe = (operand: string | undefined) => OperandDescription;

// ---------------------------------------------------------------------------- text helpers

export function textW(s: string, charW: number = L.charW): number {
  return Math.ceil(s.length * charW);
}

/** Word-wrap `text` into at most `maxLines` lines of `maxChars` characters (ellipsis on overflow). */
export function wrapText(text: string | undefined, maxChars: number, maxLines: number = L.maxDescLines): string[] {
  if (!text) return [];
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  let i = 0;
  for (; i < words.length; i++) {
    let w = words[i];
    if (w.length > maxChars) w = w.slice(0, Math.max(1, maxChars - 1)) + '…';
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= maxChars) {
      cur = next;
      continue;
    }
    lines.push(cur);
    cur = w;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && cur) {
    lines.push(cur);
    cur = '';
    i = words.length;
  }
  if (i < words.length || cur) {
    const last = lines[lines.length - 1] ?? '';
    lines[lines.length - 1] = (last.length >= maxChars ? last.slice(0, maxChars - 1) : last) + '…';
  }
  return lines;
}

/** Truncate to `maxChars` with an ellipsis. */
export function clip(s: string, maxChars: number): string {
  return s.length <= maxChars ? s : s.slice(0, Math.max(1, maxChars - 1)) + '…';
}

/** Half width of a contact/coil symbol (wires stop there). Wider when a mnemonic is drawn inside. */
export function symbolHalf(instr: LadderInstr, symbol: SymbolKind): number {
  const wide = symbolLetter(instr.mnemonic).length > 1;
  if (symbol === 'coil') return wide ? 19 : 10;
  return wide ? 17 : 7;
}

// ---------------------------------------------------------------------------- measure

interface InstrMeasure {
  kind: 'instr';
  el: LadderInstr;
  w: number;
  above: number;
  below: number;
  label: string;
  descLines: string[];
  alias?: string;
  box?: BoxInfo;
  boxW?: number;
  boxH?: number;
  symbol?: SymbolKind;
}

interface BranchMeasure {
  kind: 'branch';
  legs: SeriesMeasure[];
  w: number;
  above: number;
  below: number;
}

interface SeriesMeasure {
  items: (InstrMeasure | BranchMeasure)[];
  w: number;
  above: number;
  below: number;
}

function measureInstr(el: LadderInstr, describe: Describe): InstrMeasure {
  if (isBox(el)) {
    const box = boxInfo(el);
    let content = Math.max(textW(box.mnemonic, 7.4) + 10 + textW(box.title, L.descCharW), 0);
    let rowsH = 0;
    for (const r of box.rows) {
      const opW = Math.min(textW(r.text), L.boxMaxW - 40);
      content = Math.max(content, textW(r.label, L.descCharW) + 14 + opW);
      rowsH += L.operandLineH + (r.live && !r.inPlace ? L.valueLineH : 0);
    }
    const bitsW = box.bits.length ? L.bitsColW : 0;
    const boxW = Math.max(L.boxMinW, Math.min(L.boxMaxW, Math.ceil(content + 12 + bitsW)));
    const boxH = Math.max(L.boxHeader + rowsH + 6, L.boxTop + box.bits.length * L.bitRowH + 8, 40);
    const w = boxW + 2 * L.boxLead;
    const d = describe(box.describe);
    const descLines = wrapText(d.description, Math.floor((w - 4) / L.descCharW), 2);
    const above = L.boxTop + (descLines.length ? 4 + descLines.length * L.descLineH : 0) + 2;
    return { kind: 'instr', el, w, above, below: boxH - L.boxTop + 6, label: box.mnemonic, descLines, box, boxW, boxH };
  }
  const op = el.operands[0];
  const label = el.operands.length ? (op && op.trim() ? op.trim() : '?') : '';
  const d = describe(op);
  const alias = d.alias ? `<${d.alias}>` : undefined;
  const w = Math.max(L.contactMinW, textW(label) + 16, alias ? textW(alias, 6.1) + 12 : 0);
  const descLines = wrapText(d.description, Math.floor((w - 4) / L.descCharW));
  const above = 26 + descLines.length * L.descLineH;
  const below = alias ? 26 : 16;
  return { kind: 'instr', el, w, above, below, label, descLines, alias, symbol: symbolKind(el) };
}

function measureSeries(series: LadderElement[], describe: Describe): SeriesMeasure {
  const items = series.map((el) => (el.kind === 'instr' ? measureInstr(el, describe) : measureBranch(el.legs, describe)));
  if (!items.length) return { items, w: L.emptyLegW, above: 8, below: 6 };
  return {
    items,
    w: items.reduce((a, m) => a + m.w, 0),
    above: Math.max(...items.map((m) => m.above)),
    below: Math.max(...items.map((m) => m.below)),
  };
}

function measureBranch(legs: LadderElement[][], describe: Describe): BranchMeasure {
  const ms = legs.map((l) => measureSeries(l, describe));
  const w = Math.max(...ms.map((m) => m.w), L.emptyLegW) + 2 * (L.barInset + L.legInset);
  let below = ms[0]?.below ?? 6;
  for (let i = 1; i < ms.length; i++) below += L.legGap + ms[i].above + ms[i].below;
  return { kind: 'branch', legs: ms, w, above: ms[0]?.above ?? 8, below };
}

// ---------------------------------------------------------------------------- outputs

/** An element that belongs to the right-aligned output group. */
export function isOutputish(el: LadderElement): boolean {
  if (el.kind === 'instr') {
    const k = getInstruction(el.mnemonic)?.kind;
    return k === 'output';
  }
  return el.legs.length > 0 && el.legs.every((leg) => leg.length > 0 && isOutputish(leg[leg.length - 1]));
}

/** Index of the first element of the trailing output group (elements.length when there is none). */
export function outputGroupStart(elements: LadderElement[]): number {
  let k = elements.length;
  while (k > 0 && isOutputish(elements[k - 1])) k--;
  // an unconditional rung (outputs only) is right-aligned completely
  return k;
}

// ---------------------------------------------------------------------------- place

/** Lay out a rung. `minWidth` is the visible width; the right rail sits at least there. */
export function layoutRung(rung: Rung, describe: Describe, minWidth = 600): RungLayout {
  const items: PlacedInstr[] = [];
  const wires: WireSeg[] = [];
  let nextId = 0;

  const targets: LayoutTargets = { slots: [], legs: [], elements: [], branches: [] };

  const wire = (x1: number, y1: number, x2: number, y2: number, power: PowerSrc) => {
    if (x1 !== x2 || y1 !== y2) wires.push({ x1, y1, x2, y2, power });
  };

  /**
   * Place a measured series; returns the power at its output. `ref`/`base`
   * address the series for the editor targets; returns the x of each element
   * boundary in `bounds` (items + 1 values).
   */
  const placeSeries = (m: SeriesMeasure, x: number, y: number, pin: PowerSrc, ref: SeriesRef, base = 0, bounds: number[] = []): PowerSrc => {
    let p = pin;
    let cx = x;
    bounds.push(x);
    if (!m.items.length) {
      wire(x, y, x + m.w, y, pin);
      return pin;
    }
    m.items.forEach((it, i) => {
      const id = nextId;
      p = it.kind === 'instr' ? placeInstr(it, cx, y, p) : placeBranch(it, cx, y, p);
      targets.elements.push({ id, kind: it.kind, series: ref, index: base + i, x1: cx, x2: cx + it.w, y, top: y - it.above, bottom: y + it.below });
      cx += it.w;
      bounds.push(cx);
    });
    return p;
  };

  const slot = (ref: SeriesRef, index: number, x1: number, x2: number, y: number) => targets.slots.push({ slot: { ...ref, index }, x1, x2, y });

  const placeInstr = (m: InstrMeasure, x: number, y: number, pin: PowerSrc): PowerSrc => {
    const id = nextId++;
    const out: PowerSrc = { k: 'el', id };
    const cx = x + m.w / 2;
    if (m.box) {
      wire(x, y, x + L.boxLead, y, pin);
      wire(x + m.w - L.boxLead, y, x + m.w, y, out);
    } else {
      const half = symbolHalf(m.el, m.symbol ?? 'contact');
      wire(x, y, cx - half, y, pin);
      wire(cx + half, y, x + m.w, y, out);
    }
    items.push({
      id,
      instr: m.el,
      shape: m.box ? 'box' : 'symbol',
      symbol: m.symbol,
      x,
      y,
      w: m.w,
      label: m.label,
      descLines: m.descLines,
      alias: m.alias,
      box: m.box,
      boxW: m.boxW,
      boxH: m.boxH,
      powerIn: pin,
    });
    return out;
  };

  const placeBranch = (m: BranchMeasure, x: number, y: number, pin: PowerSrc): PowerSrc => {
    const id = nextId++;
    const out: PowerSrc = { k: 'el', id };
    const leftBar = x + L.barInset;
    const rightBar = x + m.w - L.barInset;
    const legX = leftBar + L.legInset;
    const ys: number[] = [];
    const ends: PowerSrc[] = [];
    let ly = y;
    m.legs.forEach((leg, i) => {
      if (i > 0) ly += m.legs[i - 1].below + L.legGap + leg.above;
      ys.push(ly);
      wire(leftBar, ly, legX, ly, pin);
      const ref: SeriesRef = { branch: id, leg: i };
      const b: number[] = [];
      const end = placeSeries(leg, legX, ly, pin, ref, 0, b);
      ends.push(end);
      wire(legX + leg.w, ly, rightBar, ly, end);
      if (!leg.items.length) slot(ref, 0, legX, rightBar, ly);
      else b.forEach((bx, k) => slot(ref, k, bx, k === b.length - 1 ? rightBar : bx, ly));
    });
    const last = m.legs[m.legs.length - 1];
    if (last) targets.legs.push({ branch: id, leg: m.legs.length, x1: leftBar, x2: rightBar, yFrom: ys[ys.length - 1], y: ys[ys.length - 1] + last.below + 6 });
    targets.branches.push({ id, leftBar, rightBar, legYs: ys });
    // lead-in / lead-out on the first leg's wire
    wire(x, y, leftBar, y, pin);
    wire(rightBar, y, x + m.w, y, out);
    // vertical bars
    if (ys.length > 1) {
      wire(leftBar, ys[0], leftBar, ys[ys.length - 1], pin);
      for (let i = 0; i < ys.length - 1; i++) {
        const below = ends.slice(i + 1);
        wire(rightBar, ys[i], rightBar, ys[i + 1], below.length === 1 ? below[0] : { k: 'any', of: below });
      }
    }
    return out;
  };

  const els = rung.elements;
  const split = outputGroupStart(els);
  const empty: SeriesMeasure = { items: [], w: 0, above: 0, below: 0 };
  const condM = split > 0 ? measureSeries(els.slice(0, split), describe) : empty;
  const outM = split < els.length ? measureSeries(els.slice(split), describe) : empty;
  const above = Math.max(condM.items.length ? condM.above : 8, outM.items.length ? outM.above : 8);
  const below = Math.max(condM.items.length ? condM.below : 6, outM.items.length ? outM.below : 6);
  const y = L.padTop + above;
  const x0 = L.railX + L.railLead;
  const natural = x0 + condM.w + L.minRightGap + outM.w + L.railLead;
  const rightRailX = Math.max(natural, minWidth - 2);
  const rung0: PowerSrc = { k: 'rung' };

  wire(L.railX, y, x0, y, rung0);
  const main: SeriesRef = { branch: null, leg: 0 };
  const cb: number[] = [];
  const pc = condM.items.length ? placeSeries(condM, x0, y, rung0, main, 0, cb) : rung0;
  const outX = rightRailX - L.railLead - outM.w;
  wire(x0 + condM.w, y, outX, y, pc);
  const ob: number[] = [];
  const po = outM.items.length ? placeSeries(outM, outX, y, pc, main, split, ob) : pc;
  wire(outX + outM.w, y, rightRailX, y, po);

  // main series slots: element boundaries, with the gap between the conditions and the outputs as one slot
  for (let k = 0; k < split; k++) slot(main, k, cb[k], cb[k], y);
  slot(main, split, split > 0 ? cb[split] : x0, split < els.length ? ob[0] : rightRailX - L.railLead, y);
  for (let k = split + 1; k <= els.length; k++) {
    const bx = ob[k - split];
    slot(main, k, bx, k === els.length ? Math.max(bx, rightRailX - L.railLead) : bx, y);
  }

  return {
    width: rightRailX + L.railX,
    height: y + below + L.padBottom,
    wireY: y,
    rightRailX,
    items,
    wires,
    outPower: po,
    count: nextId,
    targets,
  };
}

/** Evaluate a power source against the controller's power-flow array. */
export function evalPower(src: PowerSrc, power: ArrayLike<number> | undefined, rungIn: boolean): boolean {
  switch (src.k) {
    case 'rung':
      return rungIn;
    case 'el':
      return !!power && power[src.id] === 1;
    case 'any':
      return src.of.some((s) => evalPower(s, power, rungIn));
  }
}

// ---------------------------------------------------------------------------- operand hit boxes

/** Where an operand is drawn (for clicking it to edit, or dragging the tag). */
export interface OperandBox {
  /** Operand index of the instruction */
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Areas of the operand texts of a placed instruction (same geometry as RungView draws). */
export function operandBoxes(it: PlacedInstr): OperandBox[] {
  if (it.shape === 'box' && it.box) {
    const box = it.box;
    const bx = it.x + L.boxLead;
    const bw = it.boxW ?? L.boxMinW;
    const bitsW = box.bits.length ? L.bitsColW : 0;
    let ry = it.y - L.boxTop + L.boxHeader;
    return box.rows.map((r, i) => {
      const h = L.operandLineH + (r.live && !r.inPlace ? L.valueLineH : 0);
      const b = { index: i, x: bx + 2, y: ry, w: bw - 4 - bitsW, h };
      ry += h;
      return b;
    });
  }
  if (!it.label) return [];
  const cx = it.x + it.w / 2;
  const tw = Math.min(textW(it.label), it.w - 6);
  return [{ index: 0, x: cx - tw / 2 - 3, y: it.y - 26, w: tw + 6, h: 15 }];
}
