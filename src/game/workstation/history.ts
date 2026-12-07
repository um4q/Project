/**
 * Undo / redo of the workstation editor: a per-bay stack of project snapshots
 * recorded around WsApi.apply (every editor change goes through it). Editor
 * projects are replaced, never mutated, so a snapshot is just the reference.
 *
 * The history forgets itself when the editor project was replaced some other
 * way (Open, Import, New, the pause menu's "reload default"): it only ever
 * steps back from the project it last saw. A download replaces the project
 * with an equal copy, which keeps the history.
 */
import type { ProjectDef } from '../../plc';
import type { Bay } from '../../sim/bay';
import { projectsEqual } from '../../sim/saves';

export interface HistoryOptions<T> {
  /** Most snapshots kept (oldest dropped first) */
  cap?: number;
  /** Edits with the same group key within this many ms are one undo step */
  groupMs?: number;
  /** Content equality (an equal "edit" is not recorded) */
  equals?(a: T, b: T): boolean;
}

export class EditHistory<T> {
  past: T[] = [];
  future: T[] = [];
  /** The value the history last saw (after the last record / undo / redo) */
  head: T | null = null;
  private lastGroup: string | null = null;
  private lastAt = -Infinity;
  readonly cap: number;
  readonly groupMs: number;
  private readonly eq: (a: T, b: T) => boolean;

  constructor(o: HistoryOptions<T> = {}) {
    this.cap = Math.max(1, o.cap ?? 200);
    this.groupMs = o.groupMs ?? 1000;
    this.eq = o.equals ?? ((a, b) => a === b);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Forget everything when `current` is not what the history last saw (replaced outside it). */
  sync(current: T): void {
    if (this.head === current) return;
    if (this.head !== null && this.eq(this.head, current)) {
      this.head = current;
      return;
    }
    this.clear(current);
  }

  clear(current: T | null = null): void {
    this.past = [];
    this.future = [];
    this.head = current;
    this.lastGroup = null;
    this.lastAt = -Infinity;
  }

  /**
   * Record an edit from `before` to `after`. Rapid edits with the same `group`
   * (e.g. typing into one field) merge into one step. Returns false when
   * nothing changed (no step recorded).
   */
  record(before: T, after: T, group?: string, now = Date.now()): boolean {
    this.sync(before);
    if (before === after || this.eq(before, after)) {
      this.head = after;
      return false;
    }
    const merge = !!group && group === this.lastGroup && now - this.lastAt <= this.groupMs && this.past.length > 0;
    if (!merge) {
      this.past.push(before);
      if (this.past.length > this.cap) this.past.splice(0, this.past.length - this.cap);
    }
    this.future = [];
    this.head = after;
    this.lastGroup = group ?? null;
    this.lastAt = now;
    return true;
  }

  /** Step back from `current`; the value to show, or null when there is nothing to undo. */
  undo(current: T): T | null {
    this.sync(current);
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(current);
    this.head = prev;
    this.lastGroup = null;
    return prev;
  }

  /** Step forward again; the value to show, or null when there is nothing to redo. */
  redo(current: T): T | null {
    this.sync(current);
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(current);
    this.head = next;
    this.lastGroup = null;
    return next;
  }
}

// ---------------------------------------------------------------------------- per bay

const stacks = new Map<string, EditHistory<ProjectDef>>();

export function bayHistory(bayId: string): EditHistory<ProjectDef> {
  let h = stacks.get(bayId);
  if (!h) {
    h = new EditHistory<ProjectDef>({ cap: 200, equals: projectsEqual });
    stacks.set(bayId, h);
  }
  return h;
}

/** Replace the bay's editor project with an undoable edit (WsApi.apply). */
export function applyEdit(bay: Bay, p: ProjectDef, group?: string): void {
  bayHistory(bay.id).record(bay.project, p, group);
  bay.edit(p);
}

/** Show `p` in the editor; it is "in sync" again when it equals what the controller runs. */
function restore(bay: Bay, p: ProjectDef): void {
  bay.edit(p);
  const running = bay.controller.project;
  if (running && projectsEqual(p, running)) bay.dirty = false;
}

export function undoEdit(bay: Bay): boolean {
  const p = bayHistory(bay.id).undo(bay.project);
  if (!p) return false;
  restore(bay, p);
  return true;
}

export function redoEdit(bay: Bay): boolean {
  const p = bayHistory(bay.id).redo(bay.project);
  if (!p) return false;
  restore(bay, p);
  return true;
}

/** Undo / redo availability for the bay's current editor project. */
export function historyState(bay: Bay): { canUndo: boolean; canRedo: boolean } {
  const h = bayHistory(bay.id);
  h.sync(bay.project);
  return { canUndo: h.canUndo, canRedo: h.canRedo };
}
