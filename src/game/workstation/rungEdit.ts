/**
 * Graphical rung edits on the parsed rung (pure, no React). Every function
 * takes a Rung, never mutates it, and returns a new Rung (or null when the
 * edit does not apply), so results can be serialized with `rungToText` and
 * stored as the rung's neutral text.
 *
 * Addressing matches the layout and the controller's power-flow array:
 *  - an element is addressed by its pre-order id (`walkRung`, `layoutRung`);
 *  - a series is the rung's main series (`branch: null`) or leg `leg` of the
 *    branch whose pre-order id is `branch`;
 *  - a slot is an insertion point in a series: before element `index`
 *    (`index === series.length` appends).
 *
 * Empty legs are kept when they are made on purpose (a new branch or leg is
 * empty until something is dropped on it; an empty leg is a valid bypass for
 * the parser and the controller). Removing or moving the last element of a
 * leg removes that leg, and a branch left with one leg is replaced by that
 * leg's elements, so deleting never leaves a one-leg branch (a verify error).
 */
import {
  getInstruction,
  parseRung,
  serializeRung,
  walkRung,
  type AOIDef,
  type LadderBranch,
  type LadderElement,
  type LadderInstr,
  type ProjectDef,
  type Rung,
} from '../../plc';
import { outputGroupStart } from './ladderLayout';
import { blankInstruction } from './projectEdit';

/** A series: the main rung (branch null) or one leg of the branch with that pre-order id. */
export interface SeriesRef {
  branch: number | null;
  leg: number;
}

/** Insertion point: before element `index` of a series (`index` = length appends). */
export interface Slot extends SeriesRef {
  index: number;
}

/** Where an element sits in its rung. */
export interface Located {
  el: LadderElement;
  id: number;
  /** The series array holding the element (inside the rung passed in) */
  series: LadderElement[];
  index: number;
  ref: SeriesRef;
  depth: number;
}

const lc = (s: string) => s.toLowerCase();

// ---------------------------------------------------------------------------- text

/** True when the rung calls an instruction the parser does not know (an Add-On Instruction). */
function hasUnknown(elements: LadderElement[]): boolean {
  let unknown = false;
  walkRung(elements, (el) => {
    if (el.kind === 'instr' && !getInstruction(el.mnemonic)) unknown = true;
  });
  return unknown;
}

/**
 * Neutral text of a rung as stored in the project: '' for an empty rung, else
 * serializeRung. Rungs calling unknown instructions (Add-On Instructions) use
 * the paren form, since spaced operands of an unknown instruction would
 * swallow the instructions after it when read back.
 */
export function rungToText(rung: Rung | LadderElement[]): string {
  const elements = Array.isArray(rung) ? rung : rung.elements;
  if (!elements.length) return '';
  return serializeRung(elements, hasUnknown(elements) ? 'paren' : 'spaced');
}

/** Text of some elements for the clipboard (no trailing ';'). */
export function elementsText(elements: LadderElement[]): string {
  return rungToText(elements).replace(/\s*;\s*$/, '');
}

/** Parse rung text; null when it does not parse. */
export function tryParseRung(text: string): Rung | null {
  try {
    return parseRung(text ?? '');
  } catch {
    return null;
  }
}

export function cloneElements<T extends LadderElement | LadderElement[]>(x: T): T {
  return structuredClone(x);
}

function cloneRung(r: Rung): Rung {
  return structuredClone(r);
}

/** Structural equality of two element lists (mnemonics case-insensitive, operands trimmed). */
export function sameElements(a: LadderElement[], b: LadderElement[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x.kind !== y.kind) return false;
    if (x.kind === 'instr' && y.kind === 'instr') {
      if (lc(x.mnemonic) !== lc(y.mnemonic) || x.operands.length !== y.operands.length) return false;
      for (let k = 0; k < x.operands.length; k++) if (normOp(x.operands[k]) !== normOp(y.operands[k])) return false;
    } else if (x.kind === 'branch' && y.kind === 'branch') {
      if (x.legs.length !== y.legs.length) return false;
      for (let k = 0; k < x.legs.length; k++) if (!sameElements(x.legs[k], y.legs[k])) return false;
    }
  }
  return true;
}

const normOp = (o: string | undefined) => {
  const t = (o ?? '').trim();
  return t === '' ? '?' : t;
};

/** True when the rung survives a text round trip unchanged (what gets stored reads back the same). */
export function roundTrips(rung: Rung): boolean {
  const back = tryParseRung(rungToText(rung));
  return !!back && sameElements(back.elements, rung.elements);
}

// ---------------------------------------------------------------------------- lookup

/** Locate an element by pre-order id. */
export function locate(rung: Rung, id: number): Located | undefined {
  let found: Located | undefined;
  let next = 0;
  const visit = (series: LadderElement[], ref: SeriesRef, depth: number) => {
    for (let i = 0; i < series.length && !found; i++) {
      const el = series[i];
      const myId = next++;
      if (myId === id) {
        found = { el, id: myId, series, index: i, ref, depth };
        return;
      }
      if (el.kind === 'branch') el.legs.forEach((leg, li) => !found && visit(leg, { branch: myId, leg: li }, depth + 1));
    }
  };
  visit(rung.elements, { branch: null, leg: 0 }, 0);
  return found;
}

export function elementAt(rung: Rung, id: number): LadderElement | undefined {
  return locate(rung, id)?.el;
}

/** The element array of a series (inside the rung passed in), or undefined. */
export function seriesAt(rung: Rung, ref: SeriesRef): LadderElement[] | undefined {
  if (ref.branch === null) return ref.leg === 0 ? rung.elements : undefined;
  const b = locate(rung, ref.branch)?.el;
  return b && b.kind === 'branch' ? b.legs[ref.leg] : undefined;
}

/** Pre-order id of an element object (identity) in the rung, or -1. */
export function idOf(rung: Rung, el: LadderElement): number {
  let id = -1;
  walkRung(rung.elements, (e, info) => {
    if (e === el) id = info.id;
  });
  return id;
}

/** Pre-order ids of the instructions (branches left out), in drawing order. */
export function instructionIds(rung: Rung): number[] {
  const ids: number[] = [];
  walkRung(rung.elements, (el, info) => {
    if (el.kind === 'instr') ids.push(info.id);
  });
  return ids;
}

/** Slot just before (or after) an element. */
export function slotOf(rung: Rung, id: number, after = false): Slot | undefined {
  const at = locate(rung, id);
  return at ? { ...at.ref, index: at.index + (after ? 1 : 0) } : undefined;
}

/** Every slot of the rung (main series first, then branch legs in pre-order). */
export function allSlots(rung: Rung): Slot[] {
  const out: Slot[] = [];
  let next = 0;
  // ids are pre-order: an element gets its id before its legs are visited
  const visit = (series: LadderElement[], ref: SeriesRef) => {
    for (let i = 0; i <= series.length; i++) out.push({ ...ref, index: i });
    for (const el of series) {
      const myId = next++;
      if (el.kind === 'branch') el.legs.forEach((leg, li) => visit(leg, { branch: myId, leg: li }));
    }
  };
  visit(rung.elements, { branch: null, leg: 0 });
  return out;
}

/** True when series `ref` lies inside element `id` (a branch's own legs and anything nested). */
export function seriesInside(rung: Rung, ref: SeriesRef, id: number): boolean {
  if (ref.branch === null) return false;
  const at = locate(rung, id);
  if (!at || at.el.kind !== 'branch') return false;
  const n = countIn(at.el);
  return ref.branch >= id && ref.branch < id + n;
}

/** Number of elements in an element's subtree (itself included). */
function countIn(el: LadderElement): number {
  return walkRung([el], () => {});
}

// ---------------------------------------------------------------------------- new elements

/** Operands of an Add-On Instruction call: the AOI tag, then its required parameters. */
export function aoiOperandNames(aoi: AOIDef): string[] {
  const params = Array.isArray(aoi.parameters) ? aoi.parameters : [];
  const names = ['AOI tag'];
  for (const p of params) {
    if (!p || typeof p.name !== 'string') continue;
    if (/^enable(in|out)$/i.test(p.name)) continue;
    if (p.required || p.usage === 'InOut') names.push(p.name);
  }
  return names;
}

/** A blank instruction with '?' operands (Add-On Instructions of the project included). */
export function blankElement(mnemonic: string, project?: ProjectDef): LadderInstr {
  const def = getInstruction(mnemonic);
  if (def) {
    const r = parseRung(blankInstruction(def.mnemonic));
    return r.elements[0] as LadderInstr;
  }
  const aoi = project?.addOnInstructions?.find((a) => a && typeof a.name === 'string' && lc(a.name) === lc(mnemonic));
  if (aoi) return { kind: 'instr', mnemonic: aoi.name, operands: aoiOperandNames(aoi).map(() => '?') };
  return { kind: 'instr', mnemonic: mnemonic.toUpperCase(), operands: [] };
}

/** A new branch with two empty legs. */
export function emptyBranch(): LadderBranch {
  return { kind: 'branch', legs: [[], []] };
}

/**
 * Default slot for adding an instruction to a rung without a position:
 * conditions (input instructions) before the trailing output group, anything
 * else at the end.
 */
export function defaultSlot(rung: Rung, mnemonic: string): Slot {
  const kind = getInstruction(mnemonic)?.kind;
  const index = kind === 'input' ? outputGroupStart(rung.elements) : rung.elements.length;
  return { branch: null, leg: 0, index };
}

// ---------------------------------------------------------------------------- edits

export interface InsertResult {
  rung: Rung;
  /** Pre-order ids of the inserted elements in the new rung */
  ids: number[];
}

/** Insert elements at a slot. Null when the slot does not exist. */
export function insertAt(rung: Rung, slot: Slot, elements: LadderElement[]): InsertResult | null {
  const r = cloneRung(rung);
  const series = seriesAt(r, slot);
  if (!series || slot.index < 0 || slot.index > series.length) return null;
  const add = cloneElements(elements);
  series.splice(slot.index, 0, ...add);
  return { rung: r, ids: add.map((e) => idOf(r, e)) };
}

/** Add a leg (empty, or holding `elements`) to a branch, at `at` (default: last). */
export function addLeg(rung: Rung, branchId: number, elements: LadderElement[] = [], at?: number): (InsertResult & { ref: SeriesRef }) | null {
  const r = cloneRung(rung);
  const b = locate(r, branchId)?.el;
  if (!b || b.kind !== 'branch') return null;
  const i = at === undefined ? b.legs.length : Math.max(0, Math.min(at, b.legs.length));
  const add = cloneElements(elements);
  b.legs.splice(i, 0, add);
  return { rung: r, ids: add.map((e) => idOf(r, e)), ref: { branch: branchId, leg: i } };
}

/**
 * Wrap the run of elements from `firstId` to `lastId` (same series) in a new
 * branch whose second leg is `newLeg` (empty by default).
 */
export function wrapInBranch(rung: Rung, firstId: number, lastId: number = firstId, newLeg: LadderElement[] = []): (InsertResult & { branchId: number }) | null {
  const r = cloneRung(rung);
  const a = locate(r, firstId);
  const b = locate(r, lastId);
  if (!a || !b || a.series !== b.series) return null;
  const i = Math.min(a.index, b.index);
  const j = Math.max(a.index, b.index);
  const run = a.series.slice(i, j + 1);
  const add = cloneElements(newLeg);
  const branch: LadderBranch = { kind: 'branch', legs: [run, add] };
  a.series.splice(i, j - i + 1, branch);
  return { rung: r, branchId: idOf(r, branch), ids: add.map((e) => idOf(r, e)) };
}

interface Owner {
  branch: LadderBranch;
  leg: number;
  parent: LadderElement[];
  parentOwner: Owner | null;
}

/** Find the series holding `target` (identity) and the chain of branches above it. */
function findOwner(elements: LadderElement[], target: LadderElement): { series: LadderElement[]; owner: Owner | null } | null {
  const visit = (series: LadderElement[], owner: Owner | null): { series: LadderElement[]; owner: Owner | null } | null => {
    for (const el of series) {
      if (el === target) return { series, owner };
      if (el.kind === 'branch') {
        for (let li = 0; li < el.legs.length; li++) {
          const hit = visit(el.legs[li], { branch: el, leg: li, parent: series, parentOwner: owner });
          if (hit) return hit;
        }
      }
    }
    return null;
  };
  return visit(elements, null);
}

/**
 * Remove an element object (identity) from a rung in place, then tidy up:
 * a leg left empty is removed, and a branch left with one leg is replaced
 * by that leg's elements (recursively up the tree).
 */
function detach(r: Rung, target: LadderElement): boolean {
  const hit = findOwner(r.elements, target);
  if (!hit) return false;
  hit.series.splice(hit.series.indexOf(target), 1);
  let series = hit.series;
  let owner = hit.owner;
  while (owner && series.length === 0) {
    owner.branch.legs.splice(owner.leg, 1);
    const b = owner.branch;
    const at = owner.parent.indexOf(b);
    if (b.legs.length === 1) {
      owner.parent.splice(at, 1, ...b.legs[0]);
    } else if (b.legs.length === 0) {
      owner.parent.splice(at, 1);
    } else break;
    series = owner.parent;
    owner = owner.parentOwner;
  }
  // a branch left with one leg after removing a leg
  if (owner) collapseOneLeg(owner);
  return true;
}

function collapseOneLeg(owner: Owner): void {
  const b = owner.branch;
  if (b.legs.length === 1) {
    const at = owner.parent.indexOf(b);
    if (at >= 0) owner.parent.splice(at, 1, ...b.legs[0]);
  }
}

/** Remove an element (instruction or a whole branch). Null when there is no such element. */
export function removeElement(rung: Rung, id: number): Rung | null {
  const r = cloneRung(rung);
  const at = locate(r, id);
  if (!at) return null;
  detach(r, at.el);
  return r;
}

/** Remove several elements (ids of the rung passed in; nested ids are fine). */
export function removeElements(rung: Rung, ids: number[]): Rung {
  const r = cloneRung(rung);
  const els = ids.map((id) => locate(r, id)?.el).filter((e): e is LadderElement => !!e);
  for (const el of els) detach(r, el);
  return r;
}

/** Remove one leg of a branch; a branch left with one leg is replaced by that leg. */
export function removeLeg(rung: Rung, branchId: number, leg: number): Rung | null {
  const r = cloneRung(rung);
  const at = locate(r, branchId);
  if (!at || at.el.kind !== 'branch' || leg < 0 || leg >= at.el.legs.length) return null;
  const b = at.el;
  b.legs.splice(leg, 1);
  if (b.legs.length === 1) at.series.splice(at.index, 1, ...b.legs[0]);
  else if (b.legs.length === 0) at.series.splice(at.index, 1);
  return r;
}

export interface MoveResult {
  rung: Rung;
  /** Pre-order id of the moved (or copied) element in the new rung */
  id: number;
}

/**
 * Move (or copy) an element to a slot of the same rung. The slot is
 * addressed in the rung passed in (before the move). Null when the slot does
 * not exist or lies inside the element itself.
 */
export function moveElement(rung: Rung, id: number, slot: Slot, copy = false): MoveResult | null {
  const r = cloneRung(rung);
  const src = locate(r, id);
  const target = seriesAt(r, slot);
  if (!src || !target || slot.index < 0 || slot.index > target.length) return null;
  if (!copy && seriesInside(rung, slot, id)) return null;
  const moved = copy ? cloneElements(src.el) : src.el;
  const placeholder: LadderInstr = { kind: 'instr', mnemonic: '\u0000', operands: [] };
  if (!copy) src.series[src.index] = placeholder;
  target.splice(slot.index, 0, moved);
  if (!copy) detach(r, placeholder);
  return { rung: r, id: idOf(r, moved) };
}

/** Where a drop puts elements: a slot, a new leg of a branch, or a new branch around an element. */
export type EditTarget = { kind: 'slot'; slot: Slot } | { kind: 'leg'; branch: number } | { kind: 'wrap'; id: number };

/** Insert elements at a target (slot, new leg, or a new leg of a branch put around an element). */
export function placeElements(rung: Rung, target: EditTarget, elements: LadderElement[]): InsertResult | null {
  if (target.kind === 'slot') return insertAt(rung, target.slot, elements);
  if (target.kind === 'leg') return addLeg(rung, target.branch, elements);
  return wrapInBranch(rung, target.id, target.id, elements);
}

/** True when element `inner` lies in the subtree of element `outer` (or is it). */
export function isInside(rung: Rung, inner: number, outer: number): boolean {
  const at = locate(rung, outer);
  return !!at && inner >= outer && inner < outer + countIn(at.el);
}

/** Move (or copy) an element to any target of the same rung (addressed before the move). */
export function moveElementTo(rung: Rung, id: number, target: EditTarget, copy = false): MoveResult | null {
  if (target.kind === 'slot') return moveElement(rung, id, target.slot, copy);
  const tId = target.kind === 'leg' ? target.branch : target.id;
  if (!copy && isInside(rung, tId, id)) return null;
  const r = cloneRung(rung);
  const src = locate(r, id);
  // resolve the target before the source is replaced (a moved branch takes its ids with it)
  const t = locate(r, tId);
  if (!src || !t) return null;
  if (target.kind === 'leg' && t.el.kind !== 'branch') return null;
  const moved = copy ? cloneElements(src.el) : src.el;
  const placeholder: LadderInstr = { kind: 'instr', mnemonic: '\u0000', operands: [] };
  if (!copy) src.series[src.index] = placeholder;
  if (target.kind === 'leg') (t.el as LadderBranch).legs.push([moved]);
  else t.series.splice(t.series.indexOf(t.el), 1, { kind: 'branch', legs: [[t.el], [moved]] });
  if (!copy) detach(r, placeholder);
  return { rung: r, id: idOf(r, moved) };
}

/** Insert a copy of an element right after it. */
export function duplicateElement(rung: Rung, id: number): MoveResult | null {
  const s = slotOf(rung, id, true);
  return s ? moveElement(rung, id, s, true) : null;
}

/** Set one operand of an instruction (extends a variadic operand list). */
export function setOperand(rung: Rung, id: number, index: number, text: string): Rung | null {
  const r = cloneRung(rung);
  const el = locate(r, id)?.el;
  if (!el || el.kind !== 'instr' || index < 0) return null;
  const def = getInstruction(el.mnemonic);
  if (index >= el.operands.length && !(def?.variadic || !def)) return null;
  while (el.operands.length < index) el.operands.push('?');
  el.operands[index] = text.trim() === '' ? '?' : text.trim();
  return r;
}

/** Replace all operands of an instruction. */
export function setOperands(rung: Rung, id: number, operands: string[]): Rung | null {
  const r = cloneRung(rung);
  const el = locate(r, id)?.el;
  if (!el || el.kind !== 'instr') return null;
  el.operands = operands.map((o) => (o.trim() === '' ? '?' : o.trim()));
  return r;
}

/** Replace an instruction's mnemonic, keeping the operands that still fit. */
export function setMnemonic(rung: Rung, id: number, mnemonic: string, project?: ProjectDef): Rung | null {
  const r = cloneRung(rung);
  const at = locate(r, id);
  if (!at || at.el.kind !== 'instr') return null;
  const blank = blankElement(mnemonic, project);
  const old = at.el.operands;
  blank.operands = blank.operands.map((o, i) => (i < old.length ? old[i] : o));
  at.series[at.index] = blank;
  return r;
}
