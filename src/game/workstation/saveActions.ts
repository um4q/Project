/**
 * Save-file actions on a bay, shared by the workstation, the tablet and the
 * pause menu (no React). The bay keeps its working-copy autosave (bay.save())
 * in step with the current save pointer, so a page reload shows the same
 * project under the same save file name: the working copy is stored first and
 * the pointer only names a save file when it was (see commitEditorProject).
 */
import type { DownloadResult, VerifyError } from '../../plc';
import type { Bay } from '../../sim/bay';
import { defaultPreset } from '../../sim/presets';
import {
  baySaves,
  fileBaseName,
  type ExportResult,
  type ImportResult,
  type ParsedProjectFile,
  type SaveInfo,
  type SaveStore,
  type UntitledHint,
} from '../../sim/saves';
import type { RackLayout } from '../../sim/types';
import { hardwareBadge, hardwareSummary, verifyForBay, type HardwareNote } from './hardware';
import type { ToastKind } from './wsTypes';

/** Why an opened save went to the editor only. */
export type EditorOnlyReason =
  /** It does not fit the bay's controller / rack (see Bay.hardwareErrors) */
  | 'hardware'
  /** It does not verify */
  | 'verify'
  /** The controller refused the download */
  | 'download';

export type OpenOutcome =
  | {
      ok: true;
      save: SaveInfo;
      downloaded: true;
      result: DownloadResult;
      /** The working copy could not be stored (storage full): the project is open as Untitled (see commitEditorProject) */
      storageError?: string;
    }
  /** Loaded into the editor only: the controller keeps its program */
  | {
      ok: true;
      save: SaveInfo;
      downloaded: false;
      reason: EditorOnlyReason;
      /** Every error: the hardware errors first, then the verify (or download) errors */
      errors: VerifyError[];
      /** Where it does not fit the bay's hardware (empty unless reason is 'hardware') */
      hardwareErrors: VerifyError[];
      storageError?: string;
    }
  | { ok: false; error: string };

/** localStorage key of a bay's working copy (written by Bay.save, read back by Bay.restore at page load). */
export const workingCopyKey = (bayId: string) => `logixsim.bay.${bayId}`;

/** Why the editor project is Untitled after its working copy could not be stored. */
export const WORKING_COPY_NOT_STORED =
  "This browser's storage is full, so the project could not be kept for a page reload: it is Untitled now. Delete save files you do not need (Open…), then use Save As.";

/**
 * Store the bay's working copy (Bay.save) and check that it was stored:
 * Bay.save ignores a full storage, and the old copy stays behind. True when
 * the stored copy is the editor project, or when this browser has no storage
 * to restore one from (nothing stale can come back).
 */
export function storeWorkingCopy(bay: Bay): boolean {
  bay.save();
  let stored: string | null;
  try {
    const ls = globalThis.localStorage;
    if (!ls) return true;
    stored = ls.getItem(workingCopyKey(bay.id));
  } catch {
    return true;
  }
  return stored === JSON.stringify(bay.project);
}

/**
 * After the editor project changed (open, import, Save As, New): store the
 * working copy, then point the save pointer at save `id` (null: Untitled,
 * with `hint` as its name). The pointer only moves once the working copy is
 * stored. When it cannot be (storage full) the project becomes plain
 * Untitled: otherwise a page reload would show the old working copy under
 * this save's name, and Save projects would overwrite the save with it.
 * Returns the error to show, or null.
 */
export function commitEditorProject(bay: Bay, store: SaveStore, id: string | null, hint?: Partial<UntitledHint>): string | null {
  if (!storeWorkingCopy(bay)) {
    store.setUntitled();
    return WORKING_COPY_NOT_STORED;
  }
  const r = id === null ? store.setUntitled(hint) : store.setCurrent(id);
  if (r.ok) return null;
  store.setUntitled();
  return `${r.error}: the project is Untitled now.`;
}

/**
 * Open a save file in a bay: replace the editor project, download it and go to
 * Run. A project made for other hardware, or one that does not verify, is
 * loaded into the editor without downloading (the controller keeps running
 * what it has). Makes the save current (Untitled, with `storageError`, when
 * the working copy cannot be stored: see commitEditorProject).
 */
export function openSaveInBay(bay: Bay, store: SaveStore, id: string): OpenOutcome {
  const f = store.get(id);
  if (!f) return { ok: false, error: `No save file '${id}'` };
  const { project, ...info } = f;
  const hw = bay.hardwareErrors(project);
  const v = bay.controller.verify(structuredClone(project));
  let out: OpenOutcome;
  if (!hw.length && v.ok) {
    const res = bay.download(project, true);
    if (res.ok) out = { ok: true, save: info, downloaded: true, result: res };
    else {
      bay.edit(project);
      out = { ok: true, save: info, downloaded: false, reason: 'download', errors: res.errors, hardwareErrors: [] };
    }
  } else {
    bay.edit(project);
    out = { ok: true, save: info, downloaded: false, reason: hw.length ? 'hardware' : 'verify', errors: [...hw, ...v.errors], hardwareErrors: hw };
  }
  const storageError = commitEditorProject(bay, store, id);
  return storageError ? { ...out, storageError } : out;
}

const KEEPS_RUNNING = 'The controller keeps running its program.';

/** The workstation's toast after an Open: what was downloaded, or why it is in the editor only. */
export function openOutcomeMessage(r: OpenOutcome): { text: string; kind: ToastKind } {
  if (!r.ok) return { text: r.error, kind: 'err' };
  if (r.storageError) {
    const m = openOutcomeMessage({ ...r, storageError: undefined });
    return { text: `${m.text} ${r.storageError}`, kind: 'err' };
  }
  const name = `'${r.save.name}'`;
  if (r.downloaded) return { text: `Opened ${name} - downloaded, controller in Run`, kind: 'ok' };
  if (r.reason === 'hardware') {
    const other = r.errors.length - r.hardwareErrors.length;
    return {
      text:
        `Opened ${name} in the editor only - it was made for other hardware and this bay refuses the download. ${hardwareSummary(r.hardwareErrors)}` +
        `${other > 0 ? ` It also has ${other} verify error(s).` : ''} ${KEEPS_RUNNING}`,
      kind: 'err',
    };
  }
  if (r.reason === 'download') return { text: `Opened ${name} in the editor only: the download failed (${r.errors[0]?.message ?? 'unknown error'}). ${KEEPS_RUNNING}`, kind: 'err' };
  return { text: `Opened ${name} in the editor only: ${r.errors.length} verify error(s), not downloaded. ${KEEPS_RUNNING}`, kind: 'err' };
}

/**
 * Open dialog badge of a save file made for other hardware than the bay's
 * rack ("other machine: <controller catalog>", reasons on hover), else null.
 */
export function saveHardwareBadge(store: SaveStore, rack: RackLayout, id: string): HardwareNote | null {
  const p = store.storedProject(id);
  return p ? hardwareBadge(p, rack) : null;
}

/**
 * The Open dialog's toast after Import file: the new save's name, then the
 * file's notes (e.g. made for another machine), and the one reason opening it
 * will not download it (`hw`: its badge when it does not fit the bay's
 * hardware).
 */
export function dialogImportMessage(r: Extract<ImportResult, { ok: true }>, fileName: string, hw: HardwareNote | null): { text: string; kind: ToastKind } {
  const notes = [...r.warnings];
  if (hw) notes.push(`It was made for other hardware (${hw.text}): opening it loads it into the editor without downloading.`);
  else if (r.verifyErrors.length) notes.push(`It has ${r.verifyErrors.length} verify error(s): opening it loads it into the editor without downloading.`);
  return {
    text: `Imported ${fileName} as '${r.save.name}'.${notes.length ? ' ' + notes.join(' ') : ''}`,
    kind: hw || r.verifyErrors.length || r.warnings.length ? 'info' : 'ok',
  };
}

/**
 * Reload the bay's default built-in project (download + Run) and make it
 * current. `storageError`: the working copy could not be stored (it is
 * Untitled then, see commitEditorProject).
 */
export function reloadDefaultInBay(bay: Bay, store: SaveStore = baySaves(bay)): DownloadResult & { storageError?: string } {
  const res = bay.loadDefault(true);
  if (!res.ok) bay.dirty = true;
  const storageError = commitEditorProject(bay, store, defaultPreset(bay.def).id);
  return storageError ? { ...res, storageError } : res;
}

export type SaveOutcome = { ok: true; save: SaveInfo; storageError?: string } | { ok: false; error: string };

/**
 * Save (Ctrl+S) into the current user save: overwrite it with the editor
 * project and store the working copy. Null when the current save is a
 * built-in or the project is Untitled (the caller opens Save As). When the
 * working copy cannot be stored the project becomes Untitled (see
 * commitEditorProject), so the old working copy can never overwrite the save.
 */
export function saveCurrentInBay(bay: Bay, store: SaveStore): SaveOutcome | null {
  const stored = storeWorkingCopy(bay);
  const cur = store.current();
  if (!cur || cur.builtIn) return null;
  const r = store.overwrite(cur.id, bay.project);
  if (stored) return r;
  store.setUntitled();
  return r.ok ? { ...r, storageError: WORKING_COPY_NOT_STORED } : { ok: false, error: `${r.error}. ${WORKING_COPY_NOT_STORED}` };
}

/**
 * Save As: a new user save from the editor project, made current (see
 * commitEditorProject for `storageError`).
 */
export function saveAsInBay(bay: Bay, store: SaveStore, name: string, description?: string): SaveOutcome {
  const r = store.saveAs(name, bay.project, description);
  if (!r.ok) return r;
  const storageError = commitEditorProject(bay, store, r.save.id);
  return storageError ? { ...r, storageError } : r;
}

export interface EditorImport {
  /** Name the Untitled project now goes by (the save file's name, else the file name), null for plain Untitled */
  name: string | null;
  /** Notes for the user, e.g. a save file made for another machine */
  warnings: string[];
  /** Verify errors of the project itself */
  verifyErrors: VerifyError[];
  /** Where it does not fit the bay's controller / rack (the download is refused) */
  hardwareErrors: VerifyError[];
  /** The working copy could not be stored: plain Untitled (see commitEditorProject) */
  storageError?: string;
}

/**
 * The workstation's Import: put a project file into the editor (nothing is
 * downloaded). The project is Untitled until saved, but keeps the name and
 * description of the save file it came from (a bare project: the file's name)
 * so the editor shows it and Save As suggests it. Saves the working copy.
 */
export function importIntoEditor(bay: Bay, store: SaveStore, file: Extract<ParsedProjectFile, { ok: true }>, fileName?: string): EditorImport {
  bay.edit(file.project);
  const name = (file.kind === 'save' ? file.name?.trim() : '') || fileBaseName(fileName ?? '');
  const storageError = commitEditorProject(bay, store, null, name ? { name, description: file.kind === 'save' ? file.description : undefined } : undefined);
  const out: EditorImport = {
    name: store.untitledHint()?.name ?? null,
    warnings: store.fileWarnings(file),
    verifyErrors: bay.controller.verify(structuredClone(bay.project)).errors,
    hardwareErrors: bay.hardwareErrors(bay.project),
  };
  if (storageError) out.storageError = storageError;
  return out;
}

/** The workstation's toast after an Import into the editor (`what`: the name or file name shown). */
export function editorImportMessage(r: EditorImport, what: string): { text: string; kind: ToastKind } {
  const notes = [...r.warnings];
  if (r.hardwareErrors.length) notes.push(`It was made for other hardware and cannot be downloaded to this bay. ${hardwareSummary(r.hardwareErrors)}`);
  if (r.verifyErrors.length) notes.push(`It has ${r.verifyErrors.length} verify error(s) to fix before it can be downloaded.`);
  if (!r.hardwareErrors.length && !r.verifyErrors.length) notes.push('Download it to run it.');
  if (r.storageError) notes.push(r.storageError);
  const bad = r.hardwareErrors.length > 0 || r.verifyErrors.length > 0;
  return {
    text: `Imported ${what} into the editor - Save (Ctrl+S) to keep it as a save file. ${notes.join(' ')}`,
    kind: r.hardwareErrors.length || r.storageError ? 'err' : bad || r.warnings.length ? 'info' : 'ok',
  };
}

/**
 * Save As defaults for the editor project: '<save> copy' for a project opened
 * from a save file, the Untitled project's own name (e.g. the imported file's),
 * else the controller name; made unique.
 */
export function saveAsSuggestion(bay: Bay, store: SaveStore): { name: string; description: string } {
  const cur = store.current();
  if (cur) return { name: store.uniqueName(`${cur.name} copy`), description: '' };
  const hint = store.untitledHint();
  return { name: store.uniqueName(hint?.name ?? bay.project.controller.name), description: hint?.description ?? '' };
}

/**
 * The workstation's Export: the editor project (with any unsaved changes) as a
 * save file, under the name it goes by (save file, Untitled hint or controller).
 */
export function exportEditorProject(bay: Bay, store: SaveStore): ExportResult {
  const n = store.editorName();
  return store.exportProjectJson(bay.project, n?.name, n?.description);
}

/** Current save of a bay and whether the editor project differs from it. */
export function baySaveState(bay: Bay, store: SaveStore = baySaves(bay)): { save: SaveInfo | null; label: string; modified: boolean } {
  const save = store.current();
  return { save, label: store.currentLabel(), modified: store.isModified(bay.project) };
}

/** Short label for the HUD / tablet, e.g. "BytronicsMc_1 (built-in) *". */
export function saveLabel(state: { label: string; modified: boolean }): string {
  return state.label + (state.modified ? ' *' : '');
}

/** Start a browser download of a text file. */
export function downloadText(fileName: string, text: string, type = 'application/json'): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "3 Dec 2026 14:05" in the browser's locale (or ISO-ish without Intl). */
export function fmtTime(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  try {
    return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export interface SaveAllReport {
  /** Bays whose open user save file was updated: "Bay 2: 'Mine'" */
  updated: string[];
  /** Bays with changes to a built-in or Untitled project (kept as the working copy only) */
  workingCopyOnly: string[];
  /** Bays whose project fits the bay's hardware but does not verify */
  broken: string[];
  /** Bays whose project was made for other hardware (see Bay.hardwareErrors): a reload cannot download it */
  otherHardware: string[];
  errors: string[];
}

const bayName = (b: Bay) => b.id.replace(/^bay/, 'Bay ');

/**
 * "Save projects" for every bay: the working copy (restored on page load) and,
 * where the open save file is a user save with changes, that save file too.
 * A bay whose working copy cannot be stored (storage full) becomes Untitled,
 * as in commitEditorProject.
 */
export function saveAllBays(bays: Bay[]): SaveAllReport {
  const rep: SaveAllReport = { updated: [], workingCopyOnly: [], broken: [], otherHardware: [], errors: [] };
  for (const b of bays) {
    const stored = storeWorkingCopy(b);
    const store = baySaves(b);
    const cur = store.current();
    if (store.isModified(b.project)) {
      if (cur && !cur.builtIn) {
        const r = store.overwrite(cur.id, b.project);
        if (r.ok) rep.updated.push(`${bayName(b)}: '${cur.name}'`);
        else rep.errors.push(`${bayName(b)}: ${r.error}`);
      } else rep.workingCopyOnly.push(bayName(b));
    }
    if (!stored) {
      store.setUntitled();
      rep.errors.push(`${bayName(b)}: ${WORKING_COPY_NOT_STORED}`);
    }
    if (b.hardwareErrors(b.project).length) rep.otherHardware.push(bayName(b));
    else if (!verifyForBay(b).ok) rep.broken.push(bayName(b));
  }
  return rep;
}

/** The pause menu's toast after Save projects (`bad`: something cannot be downloaded or was not saved). */
export function saveAllMessage(r: SaveAllReport, bayCount: number): { text: string; bad: boolean } {
  const those = (l: string[]) => (l.length > 1 ? 'those bays' : 'that bay');
  const parts = [`Saved the PLC projects of all ${bayCount} bays`];
  if (r.updated.length) parts.push(`updated save files ${r.updated.join(', ')}`);
  if (r.workingCopyOnly.length)
    parts.push(`${r.workingCopyOnly.join(', ')}: changes to a built-in or Untitled project are kept in this browser only - use Save As in the workstation to make a save file`);
  // a saved project that cannot be downloaded stays in the editor, and the bay runs its default project after a reload
  if (r.otherHardware.length)
    parts.push(
      `${r.otherHardware.join(', ')}: the project was made for other hardware and cannot be downloaded to ${those(r.otherHardware)} - a page reload starts ${those(r.otherHardware)} with the default project`,
    );
  if (r.broken.length) parts.push(`${r.broken.join(', ')}: verify errors - until they are fixed, a page reload starts ${those(r.broken)} with the default project`);
  parts.push(...r.errors);
  return { text: parts.join('. '), bad: r.broken.length > 0 || r.otherHardware.length > 0 || r.errors.length > 0 };
}
