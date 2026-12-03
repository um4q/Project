/**
 * Save-file actions on a bay, shared by the workstation, the tablet and the
 * pause menu (no React). The bay keeps its working-copy autosave (bay.save())
 * in step with the current save pointer, so a page reload shows the same
 * project under the same save file name.
 */
import type { DownloadResult, VerifyError } from '../../plc';
import type { Bay } from '../../sim/bay';
import { defaultPreset } from '../../sim/presets';
import { baySaves, fileBaseName, type ExportResult, type ParsedProjectFile, type SaveInfo, type SaveStore } from '../../sim/saves';

export type OpenOutcome =
  | { ok: true; save: SaveInfo; downloaded: true; result: DownloadResult }
  /** Loaded into the editor only: it does not verify (or the download failed), the controller keeps its program */
  | { ok: true; save: SaveInfo; downloaded: false; errors: VerifyError[] }
  | { ok: false; error: string };

/**
 * Open a save file in a bay: replace the editor project, download it and go to
 * Run. A project that does not verify is loaded into the editor without
 * downloading (the controller keeps running what it has). Makes the save current.
 */
export function openSaveInBay(bay: Bay, store: SaveStore, id: string): OpenOutcome {
  const f = store.get(id);
  if (!f) return { ok: false, error: `No save file '${id}'` };
  const { project, ...info } = f;
  const v = bay.controller.verify(structuredClone(project));
  let out: OpenOutcome;
  if (v.ok) {
    const res = bay.download(project, true);
    if (res.ok) out = { ok: true, save: info, downloaded: true, result: res };
    else {
      bay.edit(project);
      out = { ok: true, save: info, downloaded: false, errors: res.errors };
    }
  } else {
    bay.edit(project);
    out = { ok: true, save: info, downloaded: false, errors: v.errors };
  }
  store.setCurrent(id);
  bay.save();
  return out;
}

/** Reload the bay's default built-in project (download + Run) and make it current. */
export function reloadDefaultInBay(bay: Bay, store: SaveStore = baySaves(bay)): DownloadResult {
  const res = bay.loadDefault(true);
  if (!res.ok) bay.dirty = true;
  store.setCurrent(defaultPreset(bay.def).id);
  bay.save();
  return res;
}

export interface EditorImport {
  /** Name the Untitled project now goes by (the save file's name, else the file name), null for plain Untitled */
  name: string | null;
  /** Notes for the user, e.g. a save file made for another machine */
  warnings: string[];
  verifyErrors: VerifyError[];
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
  store.setUntitled(name ? { name, description: file.kind === 'save' ? file.description : undefined } : undefined);
  bay.save();
  return {
    name: store.untitledHint()?.name ?? null,
    warnings: store.fileWarnings(file),
    verifyErrors: bay.controller.verify(structuredClone(bay.project)).errors,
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
  /** Bays whose project does not verify */
  broken: string[];
  errors: string[];
}

const bayName = (b: Bay) => b.id.replace(/^bay/, 'Bay ');

/**
 * "Save projects" for every bay: the working copy (restored on page load) and,
 * where the open save file is a user save with changes, that save file too.
 */
export function saveAllBays(bays: Bay[]): SaveAllReport {
  const rep: SaveAllReport = { updated: [], workingCopyOnly: [], broken: [], errors: [] };
  for (const b of bays) {
    b.save();
    const store = baySaves(b);
    const cur = store.current();
    if (store.isModified(b.project)) {
      if (cur && !cur.builtIn) {
        const r = store.overwrite(cur.id, b.project);
        if (r.ok) rep.updated.push(`${bayName(b)}: '${cur.name}'`);
        else rep.errors.push(`${bayName(b)}: ${r.error}`);
      } else rep.workingCopyOnly.push(bayName(b));
    }
    if (!b.controller.verify(structuredClone(b.project)).ok) rep.broken.push(bayName(b));
  }
  return rep;
}
