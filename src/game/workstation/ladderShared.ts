/**
 * State shared by the toolbox and the ladder editors (pure, no React): the
 * drag in progress (drag data cannot be read during dragover, only its
 * types), the ladder clipboard, recently used instructions and the drop
 * target hit test.
 */
import type { LadderElement, RungDef } from '../../plc';
import type { DropSlot, LayoutTargets } from './ladderLayout';
import type { Slot } from './rungEdit';

// ---------------------------------------------------------------------------- toolbox items

/** DND_INSTR data of the toolbox's structure items (not instruction mnemonics). */
export const DRAG_RUNG = '#RUNG';
export const DRAG_BRANCH = '#BRANCH';

/** Common instructions shown in the editor's favourites strip. */
export const FAVOURITES = ['XIC', 'XIO', 'OTE', 'OTL', 'OTU', 'ONS', 'TON', 'TOF', 'CTU', 'RES', 'MOV', 'EQU', 'GRT', 'LES', 'ADD'];

// ---------------------------------------------------------------------------- drag in progress

export type LadderDrag =
  /** A new instruction (mnemonic), rung or branch from the toolbox / favourites */
  | { kind: 'new'; mnemonic: string }
  /** An instruction or branch of a rung */
  | { kind: 'element'; program: string; routine: string; rung: number; id: number; text: string; label: string }
  /** Rungs dragged by their number */
  | { kind: 'rungs'; program: string; routine: string; from: number; to: number };

let drag: LadderDrag | null = null;

export function setLadderDrag(d: LadderDrag | null): void {
  drag = d;
}

export function ladderDrag(): LadderDrag | null {
  return drag;
}

// ---------------------------------------------------------------------------- clipboard

export type LadderClip = { kind: 'elements'; elements: LadderElement[]; text: string } | { kind: 'rungs'; rungs: RungDef[]; text: string };

let clip: LadderClip | null = null;

export function setLadderClip(c: LadderClip | null): void {
  clip = c;
}

export function ladderClip(): LadderClip | null {
  return clip;
}

// ---------------------------------------------------------------------------- recently used

const RECENT_KEY = 'lsim.ladder.recent';
const RECENT_MAX = 8;
let recent: string[] | null = null;
const recentSubs = new Set<() => void>();

function loadRecent(): string[] {
  if (recent) return recent;
  recent = [];
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(RECENT_KEY) : null;
    const v = raw ? JSON.parse(raw) : null;
    if (Array.isArray(v)) recent = v.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX);
  } catch {
    /* storage blocked */
  }
  return recent;
}

export function recentInstructions(): string[] {
  return loadRecent();
}

/** Remember an instruction the user added (most recent first). */
export function noteRecent(mnemonic: string): void {
  if (!mnemonic || mnemonic.startsWith('#')) return;
  const m = mnemonic.toUpperCase();
  recent = [m, ...loadRecent().filter((x) => x !== m)].slice(0, RECENT_MAX);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {
    /* storage blocked */
  }
  for (const f of recentSubs) f();
}

export function subscribeRecent(fn: () => void): () => void {
  recentSubs.add(fn);
  return () => void recentSubs.delete(fn);
}

// ---------------------------------------------------------------------------- drop hit test

export type DropHit =
  /** Insert at a slot of a series */
  | { kind: 'slot'; slot: Slot; x1: number; x2: number; y: number }
  /** Add a new leg to a branch */
  | { kind: 'leg'; branch: number; leg: number; x1: number; x2: number; yFrom: number; y: number }
  /** Put a branch around element `id` (the dropped instruction, if any, goes on the new leg) */
  | { kind: 'wrap'; id: number; x1: number; x2: number; y: number; bottom: number };

export function dropHitKey(h: DropHit | null): string {
  if (!h) return '';
  if (h.kind === 'slot') return `s:${h.slot.branch}:${h.slot.leg}:${h.slot.index}`;
  if (h.kind === 'leg') return `l:${h.branch}`;
  return `w:${h.id}`;
}

/** Distance score from a point to a slot (horizontal distance outside the span, vertical weighted). */
function slotScore(s: DropSlot, px: number, py: number): number {
  const dx = px < s.x1 ? s.x1 - px : px > s.x2 ? px - s.x2 : 0;
  return dx + 2.5 * Math.abs(py - s.y);
}

/** The nearest insertion slot to a point (layout coordinates). */
export function nearestSlot(t: LayoutTargets, px: number, py: number): DropSlot | null {
  let best: DropSlot | null = null;
  let bestScore = Infinity;
  for (const s of t.slots) {
    const sc = slotScore(s, px, py);
    if (sc < bestScore) {
      best = s;
      bestScore = sc;
    }
  }
  return best;
}

/**
 * Drop target under a point of a rung (layout coordinates).
 *  - 'branch' (the toolbox Branch item): on an instruction wraps it in a
 *    branch, elsewhere inserts an empty branch at the nearest slot.
 *  - 'instr': just below the last leg of a branch adds a leg; just below an
 *    instruction puts a branch around it with the new instruction on the new
 *    leg; anywhere else the nearest slot.
 * `skip` leaves out an element (the one being dragged) as a wrap target.
 */
export function hitDrop(t: LayoutTargets, px: number, py: number, what: 'instr' | 'branch', skip?: number): DropHit | null {
  if (what === 'branch') {
    let box: LayoutTargets['elements'][number] | null = null;
    for (const e of t.elements) {
      if (e.kind !== 'instr' || e.id === skip) continue;
      if (px >= e.x1 + 2 && px <= e.x2 - 2 && py >= e.top && py <= e.bottom && (!box || e.x2 - e.x1 < box.x2 - box.x1)) box = e;
    }
    if (box) return { kind: 'wrap', id: box.id, x1: box.x1, x2: box.x2, y: box.y, bottom: box.bottom };
  } else {
    for (const l of t.legs) {
      if (px >= l.x1 && px <= l.x2 && py >= l.y - 7 && py <= l.y + 14) return { kind: 'leg', branch: l.branch, leg: l.leg, x1: l.x1, x2: l.x2, yFrom: l.yFrom, y: l.y };
    }
    for (const e of t.elements) {
      if (e.kind !== 'instr' || e.id === skip) continue;
      const top = Math.max(e.y + 13, e.bottom - 6);
      if (px >= e.x1 + 4 && px <= e.x2 - 4 && py >= top && py <= e.bottom + 10) return { kind: 'wrap', id: e.id, x1: e.x1, x2: e.x2, y: e.y, bottom: e.bottom };
    }
  }
  const s = nearestSlot(t, px, py);
  return s ? { kind: 'slot', slot: s.slot, x1: s.x1, x2: s.x2, y: s.y } : null;
}
