/**
 * Watch lists per bay, shared by the workstation's Watch pane and the tablet,
 * remembered in localStorage. Plain module state: the UI re-renders on its
 * 10 Hz tick anyway.
 */
const KEY = 'logixsim.watch.';
const lists = new Map<string, string[]>();

function load(bayId: string): string[] {
  try {
    const raw = localStorage.getItem(KEY + bayId);
    const v = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function store(bayId: string, list: string[]): void {
  try {
    localStorage.setItem(KEY + bayId, JSON.stringify(list));
  } catch {
    /* storage unavailable */
  }
}

export function getWatch(bayId: string): string[] {
  let l = lists.get(bayId);
  if (!l) {
    l = load(bayId);
    lists.set(bayId, l);
  }
  return l;
}

export function setWatch(bayId: string, list: string[]): void {
  const clean = [...new Set(list.map((s) => s.trim()).filter(Boolean))];
  lists.set(bayId, clean);
  store(bayId, clean);
}

/** Add a path (no duplicates, case-insensitive). Returns false when it was already there. */
export function addWatch(bayId: string, path: string): boolean {
  const p = path.trim();
  if (!p) return false;
  const l = getWatch(bayId);
  if (l.some((x) => x.toLowerCase() === p.toLowerCase())) return false;
  setWatch(bayId, [...l, p]);
  return true;
}

export function removeWatch(bayId: string, path: string): void {
  setWatch(
    bayId,
    getWatch(bayId).filter((x) => x.toLowerCase() !== path.toLowerCase()),
  );
}
