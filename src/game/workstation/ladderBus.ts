/**
 * Lets panels outside the ladder editor (the toolbox window, the Edit menu,
 * global shortcuts) drive the ladder editor the user last worked in.
 *
 * The ladder editor registers itself with setActiveLadder() when it mounts and
 * whenever it gets focus or a pointer-down, and calls releaseLadder() on unmount.
 */
export type LadderCommand =
  /** Insert a blank instruction at the selection (after the selected instruction,
   *  else at the end of the selected rung; adds a rung when nothing is selected or the routine is empty) */
  | { kind: 'insert'; mnemonic: string }
  | { kind: 'addRung' }
  /** Wrap the selected instruction in a branch / add a leg to the selected branch */
  | { kind: 'addBranch' }
  | { kind: 'cut' }
  | { kind: 'copy' }
  | { kind: 'paste' }
  | { kind: 'delete' }
  | { kind: 'duplicate' }
  | { kind: 'moveUp' }
  | { kind: 'moveDown' }
  /** Open the selected rung in the text editor */
  | { kind: 'editText' };

export interface LadderTarget {
  program: string;
  routine: string;
  /** Run a command; false when it did not apply (nothing selected, empty clipboard, ...) */
  run(cmd: LadderCommand): boolean;
}

let active: LadderTarget | null = null;
const subs = new Set<() => void>();

export function setActiveLadder(t: LadderTarget | null): void {
  if (active === t) return;
  active = t;
  for (const f of subs) f();
}

/** Clear the active editor if it is still `t` (call on unmount). */
export function releaseLadder(t: LadderTarget): void {
  if (active === t) setActiveLadder(null);
}

export function activeLadder(): LadderTarget | null {
  return active;
}

/** Send a command to the active ladder editor; false when there is none or it did not apply. */
export function sendLadder(cmd: LadderCommand): boolean {
  return active ? active.run(cmd) : false;
}

/** Be told when the active editor changes. Returns the unsubscribe function. */
export function subscribeLadder(fn: () => void): () => void {
  subs.add(fn);
  return () => void subs.delete(fn);
}
