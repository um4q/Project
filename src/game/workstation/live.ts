/**
 * Safe live reads from a controller for the 2D UI. Paths that fail to resolve
 * are remembered per downloaded project so they are not recompiled 10 times a
 * second.
 */
import type { Controller, ProjectDef } from '../../plc';

const failed = new WeakMap<ProjectDef, Set<string>>();

/** Atomic value of a tag path, or undefined (nothing downloaded, bad path, structure...). */
export function readLive(c: Controller, path: string, program: string | null = null): number | undefined {
  const proj = c.project;
  if (!proj) return undefined;
  const key = `${program ?? ''}|${path}`.toLowerCase();
  let bad = failed.get(proj);
  if (bad?.has(key)) return undefined;
  try {
    return c.readNumber(path, program);
  } catch {
    if (!bad) {
      bad = new Set();
      failed.set(proj, bad);
    }
    bad.add(key);
    return undefined;
  }
}

/** Write a live value. Returns an error message or null. */
export function writeLive(c: Controller, path: string, value: number, program: string | null = null): string | null {
  if (!c.project) return 'Download the project first';
  try {
    c.write(path, value, program);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** True when `path` resolves to something in the downloaded project (atomic or not). */
export function existsLive(c: Controller, path: string, program: string | null = null): boolean {
  if (!c.project) return false;
  try {
    c.read(path, program);
    return true;
  } catch {
    return false;
  }
}
