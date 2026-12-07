import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectDef, RLLRoutineDef } from '../../../plc';
import { Bay } from '../../../sim/bay';
import { World } from '../../../sim/world';
import { MACHINES } from '../../../sim/machines';
import { defaultPreset } from '../../../sim/presets';
import { COMPACT_EMBEDDED_CONTROLLER, bytronicsMc1Project } from '../../../sim/projects/bytronicsMc1';
import { rackLayout, sampleProject } from '../../../sim/rack';
import { DEFAULT_CONTROLLER_CATALOG } from '../../../plc';
import { SaveStore, baySaves, memoryStorage, parseProjectFile, projectsEqual, savesKey, currentKey, SAVE_FORMAT } from '../../../sim/saves';
import {
  baySaveState,
  editorImportMessage,
  exportEditorProject,
  importIntoEditor,
  openOutcomeMessage,
  openSaveInBay,
  reloadDefaultInBay,
  saveAllBays,
  saveAllMessage,
  saveAsInBay,
  saveAsSuggestion,
  saveCurrentInBay,
  commitEditorProject,
  dialogImportMessage,
  storeWorkingCopy,
  workingCopyKey,
  WORKING_COPY_NOT_STORED,
  saveHardwareBadge,
  saveLabel,
  type OpenOutcome,
} from '../saveActions';
import { hardwareChip } from '../hardware';
import { aoiExternalAccess, aoiTypeText, aoiUsage, findAoi } from '../aoiInfo';
import { validateProjectJson } from '../projectEdit';

const place = { x: 0, z: 0, rotationY: 0 };
const rungsOf = (p: ProjectDef) => (p.programs[0].routines[0] as RLLRoutineDef).rungs;
/** A bay 2 project from before bay 2 had its own rack: standard controller and 7-slot rack (it verifies). */
const legacyBay2 = (): ProjectDef => sampleProject({ ...MACHINES.bytronic, rack: undefined, presets: undefined });

function bayWithStore(id = 'bay2', def = MACHINES.bytronic) {
  const bay = new Bay(id, def, place);
  bay.loadDefault(true);
  const store = new SaveStore(id, def, { storage: memoryStorage() });
  return { bay, store };
}

describe('opening save files in a bay', () => {
  it('opens a built-in: replaces the editor project, downloads, runs and makes it current', () => {
    const { bay, store } = bayWithStore();
    const lab = store.list().find((s) => s.builtIn && !s.isDefault)!;
    expect(lab).toBeTruthy();
    const r = openSaveInBay(bay, store, lab.id);
    expect(r).toMatchObject({ ok: true, downloaded: true, save: { id: lab.id } });
    expect(bay.controller.mode).toBe('RUN');
    expect(bay.dirty).toBe(false);
    expect(projectsEqual(bay.project, store.get(lab.id)!.project)).toBe(true);
    expect(store.currentId()).toBe(lab.id);
    expect(store.isModified(bay.project)).toBe(false);
  });

  it('loads a save that does not verify into the editor only; the controller keeps running', () => {
    const { bay, store } = bayWithStore();
    const before = bay.controller.project;
    const p = bytronicsMc1Project();
    rungsOf(p)[2] = { text: 'XIC(Running)OTE(No_Such_Tag);' };
    const s = store.saveAs('Broken', p);
    if (!s.ok) throw new Error(s.error);
    const r = openSaveInBay(bay, store, s.save.id);
    expect(r.ok && !r.downloaded && r.errors.length > 0).toBe(true);
    expect(r).toMatchObject({ reason: 'verify', hardwareErrors: [] });
    expect(openOutcomeMessage(r)).toEqual({
      text: `Opened 'Broken' in the editor only: ${r.ok && !r.downloaded ? r.errors.length : 0} verify error(s), not downloaded. The controller keeps running its program.`,
      kind: 'err',
    });
    expect(bay.dirty).toBe(true);
    expect(rungsOf(bay.project)[2].text).toContain('No_Such_Tag');
    expect(bay.controller.project).toBe(before);
    expect(bay.controller.mode).toBe('RUN');
    expect(store.currentId()).toBe(s.save.id);
    expect(store.isModified(bay.project)).toBe(false);
  });

  it('refuses unknown ids', () => {
    const { bay, store } = bayWithStore();
    const r = openSaveInBay(bay, store, 'nope');
    expect(r).toEqual({ ok: false, error: "No save file 'nope'" });
    expect(openOutcomeMessage(r)).toEqual({ text: "No save file 'nope'", kind: 'err' });
  });

  it('a save made for other hardware goes to the editor only, and the message gives the reason (not a verify count)', () => {
    const { bay, store } = bayWithStore();
    const before = bay.controller.project;
    const s = store.saveAs('Old bay 2', legacyBay2());
    if (!s.ok) throw new Error(s.error);
    const r = openSaveInBay(bay, store, s.save.id);
    if (!r.ok || r.downloaded) throw new Error('expected editor only');
    expect(r.reason).toBe('hardware');
    expect(r.hardwareErrors).toEqual(bay.hardwareErrors(legacyBay2()));
    expect(r.hardwareErrors).toHaveLength(7);
    expect(r.errors).toEqual(r.hardwareErrors); // the project itself verifies
    const m = openOutcomeMessage(r);
    expect(m.kind).toBe('err');
    expect(m.text).toBe(
      "Opened 'Old bay 2' in the editor only - it was made for other hardware and this bay refuses the download. " +
        `Wrong controller type: the project is for '${DEFAULT_CONTROLLER_CATALOG}', but this bay's controller is '${COMPACT_EMBEDDED_CONTROLLER}'. ` +
        'Open a project made for this machine. (+6 more in the Errors pane) The controller keeps running its program.',
    );
    expect(m.text).not.toMatch(/verify error/);
    // loaded into the editor, current, controller untouched; the header shows the mismatch chip
    expect(bay.controller.project).toBe(before);
    expect(bay.controller.mode).toBe('RUN');
    expect(bay.dirty).toBe(true);
    expect(store.currentId()).toBe(s.save.id);
    expect(hardwareChip(bay.project, bay.rack)?.text).toBe('Hardware mismatch: made for a different controller');
  });

  it('other hardware and verify errors: both are reported, hardware first', () => {
    const { bay, store } = bayWithStore();
    const p = legacyBay2();
    rungsOf(p).push({ text: 'XIC(No_Such_Bit)OTE(Running);' });
    const s = store.saveAs('Old and broken', p);
    if (!s.ok) throw new Error(s.error);
    const r = openSaveInBay(bay, store, s.save.id);
    if (!r.ok || r.downloaded) throw new Error('expected editor only');
    expect(r.reason).toBe('hardware');
    expect(r.errors.slice(0, 7)).toEqual(r.hardwareErrors);
    const extra = r.errors.length - 7;
    expect(extra).toBeGreaterThan(0);
    expect(openOutcomeMessage(r).text).toContain(`It also has ${extra} verify error(s).`);
  });

  it('messages of a download and of a failed download', () => {
    const save = { id: 'x', name: 'X', builtIn: false, isDefault: false, programs: 1, routines: 1, rungs: 1, tags: 0, addOnInstructions: 0 };
    const ok: OpenOutcome = { ok: true, save, downloaded: true, result: { ok: true, errors: [], warnings: [] } };
    expect(openOutcomeMessage(ok)).toEqual({ text: "Opened 'X' - downloaded, controller in Run", kind: 'ok' });
    const failed: OpenOutcome = { ok: true, save, downloaded: false, reason: 'download', errors: [{ severity: 'error', message: 'Boom' }], hardwareErrors: [] };
    expect(openOutcomeMessage(failed)).toEqual({ text: "Opened 'X' in the editor only: the download failed (Boom). The controller keeps running its program.", kind: 'err' });
  });

  it('Open dialog badges: saves made for other hardware than the bay rack', () => {
    const { bay, store } = bayWithStore();
    const s = store.saveAs('Old bay 2', legacyBay2());
    if (!s.ok) throw new Error(s.error);
    const mine = store.saveAs('Mine', bytronicsMc1Project());
    if (!mine.ok) throw new Error(mine.error);
    const badges = Object.fromEntries(store.list().map((x) => [x.name, saveHardwareBadge(store, bay.rack, x.id)?.text ?? null]));
    expect(badges).toEqual({ BytronicsMc_1: null, 'Lab 10 sample': null, BytronicsMc_2: null, 'Old bay 2': `other machine: ${DEFAULT_CONTROLLER_CATALOG}`, Mine: null });
    expect(saveHardwareBadge(store, bay.rack, s.save.id)!.title).toContain("Module mismatch in slot 2: the project has 'LX-OB16', but this bay has 'LX-E4AI2AO' in slot 2.");
    expect(saveHardwareBadge(store, bay.rack, 'missing')).toBeNull();
    // a standard bay: BytronicsMc_1 is for another machine
    const std = new SaveStore('bay1', MACHINES.threeMotor, { storage: memoryStorage() });
    const b = std.saveAs('Trainer copy', bytronicsMc1Project());
    if (!b.ok) throw new Error(b.error);
    expect(saveHardwareBadge(std, rackLayout(MACHINES.threeMotor), b.save.id)?.text).toBe(`other machine: ${COMPACT_EMBEDDED_CONTROLLER}`);
    expect(saveHardwareBadge(std, rackLayout(MACHINES.threeMotor), defaultPreset(MACHINES.threeMotor).id)).toBeNull();
  });

  it('a controller catalog or module of the wrong type is refused at import, and a stored one is not listed (the badges never throw)', () => {
    const { bay, store } = bayWithStore();
    const badCatalog = bytronicsMc1Project() as any;
    badCatalog.controller.catalog = 42;
    const badModules = [[{ slot: 1 }], [null], [{ slot: 1, catalog: 7 }]].map((modules) => ({ ...bytronicsMc1Project(), modules }));
    for (const p of [badCatalog, ...badModules]) {
      expect(store.importJson(JSON.stringify(p)).ok).toBe(false);
      expect(parseProjectFile(JSON.stringify(p)).ok).toBe(false);
    }
    // an entry stored before the check existed
    const storage = memoryStorage({
      [savesKey('bay2')]: JSON.stringify([
        { id: 'user-1', name: 'Bad catalog', created: 1, modified: 1, project: badCatalog },
        ...badModules.map((project, i) => ({ id: `user-m${i}`, name: `Bad modules ${i}`, created: 1, modified: 1, project })),
        { id: 'user-2', name: 'Good', created: 1, modified: 2, project: bytronicsMc1Project() },
      ]),
    });
    const old = new SaveStore('bay2', MACHINES.bytronic, { storage });
    const badges = () => old.list().map((s) => [s.name, saveHardwareBadge(old, bay.rack, s.id)]);
    expect(badges).not.toThrow();
    expect(badges().map(([n]) => n)).toEqual(['BytronicsMc_1', 'Lab 10 sample', 'BytronicsMc_2', 'Good']);
  });

  it('reloading the default project makes the default built-in current again', () => {
    const { bay, store } = bayWithStore();
    store.setCurrent(null);
    bay.loadStarter();
    expect(baySaveState(bay, store)).toMatchObject({ save: null, label: 'Untitled', modified: true });
    const res = reloadDefaultInBay(bay, store);
    expect(res.ok).toBe(true);
    expect(bay.controller.mode).toBe('RUN');
    expect(store.currentId()).toBe(defaultPreset(bay.def).id);
    const st = baySaveState(bay, store);
    expect(st.modified).toBe(false);
    expect(saveLabel(st)).toBe(`${defaultPreset(bay.def).name} (built-in)`);
    expect(saveLabel({ ...st, modified: true })).toMatch(/ \*$/);
  });
});

describe('editor Import / Export and Save As names', () => {
  /** A save file export named 'My test renamed' (its controller is still 'Template'). */
  function exportedSave(store: SaveStore) {
    const dup = store.duplicate('bytronicsMc1', 'My test renamed');
    if (!dup.ok) throw new Error(dup.error);
    store.describe(dup.save.id, 'Renamed copy');
    const ex = store.exportJson(dup.save.id);
    if (!ex.ok) throw new Error(ex.error);
    store.remove(dup.save.id);
    return ex;
  }
  const parsed = (text: string) => {
    const f = parseProjectFile(text);
    if (!f.ok) throw new Error(f.error);
    return f;
  };

  it("Import of a save file keeps the file's name: the header shows it and Save As suggests it", () => {
    const { bay, store } = bayWithStore();
    const ex = exportedSave(store);
    expect(ex.fileName).toBe('My_test_renamed.lsim.json');
    store.setCurrent('lab10Sample');
    const r = importIntoEditor(bay, store, parsed(ex.json), ex.fileName);
    expect(r).toEqual({ name: 'My test renamed', warnings: [], verifyErrors: [], hardwareErrors: [] });
    expect(editorImportMessage(r, "'My test renamed'")).toEqual({
      text: "Imported 'My test renamed' into the editor - Save (Ctrl+S) to keep it as a save file. Download it to run it.",
      kind: 'ok',
    });
    expect(projectsEqual(bay.project, bytronicsMc1Project())).toBe(true);
    expect(bay.project.controller.name).toBe('Template');
    // Untitled (not in a save file) under the file's own name
    expect(store.currentId()).toBeNull();
    expect(baySaveState(bay, store)).toMatchObject({ save: null, label: 'My test renamed', modified: true });
    expect(saveAsSuggestion(bay, store)).toEqual({ name: 'My test renamed', description: 'Renamed copy' });
    // Export writes the same save file format under that name
    const out = exportEditorProject(bay, store);
    expect(out).toMatchObject({ ok: true, fileName: 'My_test_renamed.lsim.json' });
    if (out.ok) expect(JSON.parse(out.json)).toMatchObject({ format: SAVE_FORMAT, name: 'My test renamed', description: 'Renamed copy', machine: 'bytronic' });
    // Save As with the suggestion makes it a save file; the hint is gone
    const sa = store.saveAs('My test renamed', bay.project, 'Renamed copy');
    if (!sa.ok) throw new Error(sa.error);
    store.setCurrent(sa.save.id);
    expect(store.untitledHint()).toBeNull();
    expect(baySaveState(bay, store)).toMatchObject({ label: 'My test renamed', modified: false });
    expect(saveAsSuggestion(bay, store).name).toBe('My test renamed copy');
  });

  it('a name already taken gets a number; another machine gives a warning; verify errors are reported', () => {
    const { bay, store } = bayWithStore();
    const ex = exportedSave(store);
    store.saveAs('My test renamed', bytronicsMc1Project());
    const doc = JSON.parse(ex.json);
    doc.machine = 'traffic';
    rungsOf(doc.project)[1] = { text: 'XIC(Undefined_Bit)OTE(Running);' };
    const r = importIntoEditor(bay, store, parsed(JSON.stringify(doc)), 'x.lsim.json');
    expect(r.name).toBe('My test renamed');
    // the title, not the internal id; the project fits this bay's hardware, so only the I/O may differ
    expect(r.warnings).toEqual(['The file was saved for another machine, the Traffic Light Intersection; this bay runs the Bytronic Industrial Control Trainer. Its I/O may not match.']);
    expect(r.verifyErrors.some((e) => /Undefined_Bit/.test(e.message))).toBe(true);
    expect(r.hardwareErrors).toEqual([]);
    const m = editorImportMessage(r, "'My test renamed'");
    expect(m.kind).toBe('info');
    expect(m.text).toContain('another machine');
    expect(m.text).toContain(`It has ${r.verifyErrors.length} verify error(s) to fix before it can be downloaded.`);
    expect(m.text).not.toContain('Download it to run it.');
    expect(saveAsSuggestion(bay, store).name).toBe('My test renamed 2');
  });

  it("Import of the bay 1 sample into bay 2: the other machine's title and a single hardware note (Open dialog and editor)", () => {
    const { bay, store } = bayWithStore();
    const bay1 = new SaveStore('bay1', MACHINES.threeMotor, { storage: memoryStorage() });
    const ex = bay1.exportJson(defaultPreset(MACHINES.threeMotor).id);
    if (!ex.ok) throw new Error(ex.error);
    const r = store.importJson(ex.json);
    if (!r.ok) throw new Error(r.error);
    const m = dialogImportMessage(r, ex.fileName, saveHardwareBadge(store, bay.rack, r.save.id));
    expect(m).toEqual({
      text:
        `Imported ${ex.fileName} as '${r.save.name}'. The file was saved for another machine, the Three-Motor Panel; this bay runs the Bytronic Industrial Control Trainer. ` +
        `It was made for other hardware (other machine: ${DEFAULT_CONTROLLER_CATALOG}): opening it loads it into the editor without downloading.`,
      kind: 'info',
    });
    const e = editorImportMessage(importIntoEditor(bay, store, parsed(ex.json), ex.fileName), `'${r.save.name}'`);
    for (const text of [m.text, e.text]) {
      expect(text).not.toContain('threeMotor');
      expect(text).not.toContain('may not match');
      expect(text.match(/other hardware/g)).toHaveLength(1);
    }
    expect(e.text).toContain('the Three-Motor Panel');
    // a file that fits: no notes
    const own = store.exportJson('bytronicsMc1');
    if (!own.ok) throw new Error(own.error);
    const r2 = store.importJson(own.json);
    if (!r2.ok) throw new Error(r2.error);
    expect(dialogImportMessage(r2, own.fileName, saveHardwareBadge(store, bay.rack, r2.save.id))).toEqual({ text: `Imported ${own.fileName} as '${r2.save.name}'.`, kind: 'ok' });
  });

  it('Import of a project made for other hardware: the reason, not a verify count', () => {
    const { bay, store } = bayWithStore();
    const r = importIntoEditor(bay, store, parsed(JSON.stringify(legacyBay2())), 'old.lsim.json');
    expect(r.verifyErrors).toEqual([]);
    expect(r.hardwareErrors).toEqual(bay.hardwareErrors(legacyBay2()));
    const m = editorImportMessage(r, "'old'");
    expect(m.kind).toBe('err');
    expect(m.text).toContain(`It was made for other hardware and cannot be downloaded to this bay. Wrong controller type: the project is for '${DEFAULT_CONTROLLER_CATALOG}'`);
    expect(m.text).not.toMatch(/verify error|Download it to run it/);
    expect(hardwareChip(bay.project, bay.rack)).not.toBeNull();
  });

  it('a bare project goes by its file name; without one it is plain Untitled named after the controller', () => {
    const { bay, store } = bayWithStore();
    const p = JSON.stringify(bytronicsMc1Project());
    expect(importIntoEditor(bay, store, parsed(p), 'C:\\fakepath\\Conveyor v2.lsim.json').name).toBe('Conveyor v2');
    expect(store.currentLabel()).toBe('Conveyor v2');
    expect(saveAsSuggestion(bay, store).name).toBe('Conveyor v2');
    expect(importIntoEditor(bay, store, parsed(p)).name).toBeNull();
    expect(store.currentLabel()).toBe('Untitled');
    expect(saveAsSuggestion(bay, store)).toEqual({ name: 'Template', description: '' });
    expect(exportEditorProject(bay, store)).toMatchObject({ ok: true, fileName: 'Template.lsim.json' });
  });

  it('a project opened from a built-in suggests "<name> copy" and exports under the save name', () => {
    const { bay, store } = bayWithStore();
    expect(saveAsSuggestion(bay, store)).toEqual({ name: 'BytronicsMc_1 copy', description: '' });
    const out = exportEditorProject(bay, store);
    expect(out).toMatchObject({ ok: true, fileName: 'BytronicsMc_1.lsim.json' });
    if (out.ok) expect(JSON.parse(out.json).project).toEqual(bay.project);
    // New after an import drops the imported name
    importIntoEditor(bay, store, parsed(exportedSave(store).json));
    store.setCurrent(null);
    expect(store.currentLabel()).toBe('Untitled');
  });
});

describe('Save projects (all bays)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('updates open user save files with changes and reports built-in / broken bays', () => {
    const data: Record<string, string> = {};
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (k in data ? data[k] : null),
      setItem: (k: string, v: string) => void (data[k] = v),
      removeItem: (k: string) => void delete data[k],
    });
    const a = new Bay('bay91', MACHINES.bytronic, place);
    const b = new Bay('bay92', MACHINES.traffic, place);
    const c = new Bay('bay93', MACHINES.threeMotor, place);
    const d = new Bay('bay94', MACHINES.bytronic, place);
    for (const x of [a, b, c, d]) x.loadDefault(true);
    // d: an old project for another controller in the editor (it verifies, but cannot be downloaded there)
    d.edit(legacyBay2());
    // a: user save open, then edited
    const sa = baySaves(a);
    const s = sa.saveAs('Mine', a.project);
    if (!s.ok) throw new Error(s.error);
    sa.setCurrent(s.save.id);
    const edited = structuredClone(a.project);
    rungsOf(edited).push({ text: 'XIC(Running)OTE(Bad);' });
    a.edit(edited);
    // b: built-in edited so it does not verify
    const eb = structuredClone(b.project);
    rungsOf(eb)[0] = { text: 'XIC Missing_Tag OTE Missing_Too ;' };
    b.edit(eb);
    const rep = saveAllBays([a, b, c, d]);
    expect(rep.updated).toEqual(["Bay 91: 'Mine'"]);
    expect(rep.workingCopyOnly).toEqual(['Bay 92', 'Bay 94']);
    // verify errors and other hardware are told apart (the project of bay 94 verifies)
    expect(rep.broken).toEqual(['Bay 92']);
    expect(rep.otherHardware).toEqual(['Bay 94']);
    expect(rep.errors).toEqual([]);
    const m = saveAllMessage(rep, 4);
    expect(m.bad).toBe(true);
    expect(m.text).toContain(
      'Bay 94: the project was made for other hardware and cannot be downloaded to that bay - a page reload starts that bay with the default project',
    );
    expect(m.text).toContain('Bay 92: verify errors - until they are fixed, a page reload starts that bay with the default project');
    expect(m.text).not.toMatch(/Bay 94[^.]*verify errors/);
    expect(rungsOf(sa.get(s.save.id)!.project)).toHaveLength(rungsOf(edited).length);
    // working copies were saved for every bay
    for (const id of ['bay91', 'bay92', 'bay93']) expect(data[`logixsim.bay.${id}`]).toBeTruthy();
    expect(data[savesKey('bay91')]).toBeTruthy();
    expect(data[currentKey('bay91')]).toBe(s.save.id);
  });
});

/**
 * localStorage stub: `limit` caps the total size (keys + values), and writes
 * to `failing` keys throw, as a full browser storage does.
 */
function stubStorage() {
  const data: Record<string, string> = {};
  let limit = Infinity;
  const failing = new Set<string>();
  const size = () => Object.entries(data).reduce((n, [k, v]) => n + k.length + v.length, 0);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      const next = size() - (k in data ? k.length + data[k].length : 0) + k.length + String(v).length;
      if (failing.has(k) || next > limit) throw new Error('QuotaExceededError');
      data[k] = String(v);
    },
    removeItem: (k: string) => void delete data[k],
  });
  return { data, size, failing, setLimit: (n: number) => (limit = n) };
}

describe('a full browser storage: the save pointer never names a save the working copy is not from', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** BytronicsMc_1 with one more rung (16). */
  const edited16 = () => {
    const p = bytronicsMc1Project();
    rungsOf(p).push({ text: 'XIC(Running)OTE(Running);' });
    return p;
  };
  /** BytronicsMc_1 with 40 more rungs (55). */
  const bigger = () => {
    const p = bytronicsMc1Project();
    for (let i = 0; i < 40; i++) rungsOf(p).push({ text: 'XIC(Running)OTE(Running);' });
    return p;
  };

  it('Open: the working copy is checked before the pointer moves; a reload and Save projects keep the opened save intact', () => {
    const st = stubStorage();
    const world = new World({ restore: true });
    const bay = world.bay('bay2')!;
    const store = baySaves(bay);
    const a = store.saveAs('A', bytronicsMc1Project());
    const b = store.saveAs('B', bigger());
    if (!a.ok || !b.ok) throw new Error('saveAs failed');
    expect(openSaveInBay(bay, store, a.save.id)).toMatchObject({ ok: true, downloaded: true });
    expect(st.data[workingCopyKey('bay2')]).toBe(JSON.stringify(bay.project));
    expect(store.currentId()).toBe(a.save.id);

    // room for a pointer, not for B's working copy
    st.setLimit(st.size() + 16);
    const r = openSaveInBay(bay, store, b.save.id);
    expect(r).toMatchObject({ ok: true, downloaded: true, storageError: WORKING_COPY_NOT_STORED });
    expect(openOutcomeMessage(r)).toEqual({ text: `Opened 'B' - downloaded, controller in Run ${WORKING_COPY_NOT_STORED}`, kind: 'err' });
    // B runs, but under no save file name: the stored working copy is still A
    expect(rungsOf(bay.project)).toHaveLength(55);
    expect(store.currentId()).toBeNull();
    expect(store.untitledHint()).toBeNull();

    // a page reload shows A as Untitled (not as 'B'), and Save projects leaves B alone
    st.setLimit(Infinity);
    const w2 = new World({ restore: true });
    const bay2 = w2.bay('bay2')!;
    expect(projectsEqual(bay2.project, store.get(a.save.id)!.project)).toBe(true);
    expect(baySaveState(bay2)).toMatchObject({ save: null, label: 'Untitled', modified: true });
    const rep = saveAllBays(w2.bays);
    expect(rep.updated).toEqual([]);
    expect(rep.workingCopyOnly).toContain('Bay 2');
    expect(rungsOf(store.get(b.save.id)!.project)).toHaveLength(55);
    expect(rungsOf(store.get(a.save.id)!.project)).toHaveLength(15);
  });

  it('storeWorkingCopy: true when stored, false when the old copy stayed behind, true without any storage', () => {
    const bay = new Bay('bay81', MACHINES.bytronic, place);
    bay.loadDefault(true);
    // Node: no localStorage at all, nothing can come back after a reload
    expect(storeWorkingCopy(bay)).toBe(true);
    const st = stubStorage();
    expect(storeWorkingCopy(bay)).toBe(true);
    expect(st.data[workingCopyKey('bay81')]).toBe(JSON.stringify(bay.project));
    st.failing.add(workingCopyKey('bay81'));
    bay.edit(bigger());
    expect(storeWorkingCopy(bay)).toBe(false);
    // no copy at all is just as wrong: a reload would load the default project under the pointer's name
    delete st.data[workingCopyKey('bay81')];
    expect(storeWorkingCopy(bay)).toBe(false);
  });

  it('Import, Save As, Save, New, Reload default and Save projects: Untitled with the reason when the working copy is not stored', () => {
    const st = stubStorage();
    const bay = new Bay('bay82', MACHINES.bytronic, place);
    bay.loadDefault(true);
    const store = baySaves(bay);
    // 16 rungs: not the default project (a working copy equal to the editor project counts as stored)
    const mine = store.saveAs('Mine', edited16());
    if (!mine.ok) throw new Error(mine.error);
    expect(openSaveInBay(bay, store, mine.save.id)).toMatchObject({ ok: true });
    expect(store.currentId()).toBe(mine.save.id);
    st.failing.add(workingCopyKey('bay82'));

    // Import into the editor: plain Untitled, without the file's name
    const parsed = parseProjectFile(JSON.stringify({ format: SAVE_FORMAT, version: 1, machine: 'bytronic', name: 'Big', project: bigger() }));
    if (!parsed.ok) throw new Error(parsed.error);
    const im = importIntoEditor(bay, store, parsed, 'Big.lsim.json');
    expect(im).toMatchObject({ name: null, storageError: WORKING_COPY_NOT_STORED });
    expect(editorImportMessage(im, 'Big.lsim.json')).toMatchObject({ kind: 'err' });
    expect(editorImportMessage(im, 'Big.lsim.json').text).toContain(WORKING_COPY_NOT_STORED);
    expect(store.currentId()).toBeNull();

    // Save As: the save file is made, but it is not made current
    const sa = saveAsInBay(bay, store, 'Second', '');
    expect(sa).toMatchObject({ ok: true, storageError: WORKING_COPY_NOT_STORED });
    expect(store.findByName('Second')).toBeTruthy();
    expect(store.currentId()).toBeNull();

    // Save (Ctrl+S) into a user save: the save file is updated, the editor becomes Untitled
    st.failing.delete(workingCopyKey('bay82'));
    expect(openSaveInBay(bay, store, mine.save.id)).not.toHaveProperty('storageError');
    expect(store.currentId()).toBe(mine.save.id);
    st.failing.add(workingCopyKey('bay82'));
    bay.edit(bigger());
    const sv = saveCurrentInBay(bay, store);
    expect(sv).toMatchObject({ ok: true, storageError: WORKING_COPY_NOT_STORED });
    expect(rungsOf(store.get(mine.save.id)!.project)).toHaveLength(55);
    expect(store.currentId()).toBeNull();
    // Untitled or built-in: Save As instead
    expect(saveCurrentInBay(bay, store)).toBeNull();

    // New: stays Untitled and says so
    bay.loadStarter();
    expect(commitEditorProject(bay, store, null)).toBe(WORKING_COPY_NOT_STORED);

    // Reload default: downloads, but does not claim the default built-in
    const rd = reloadDefaultInBay(bay, store);
    expect(rd).toMatchObject({ ok: true, storageError: WORKING_COPY_NOT_STORED });
    expect(store.currentId()).toBeNull();

    // Save projects: the open user save is updated, the bay becomes Untitled, and the report says why
    st.failing.delete(workingCopyKey('bay82'));
    openSaveInBay(bay, store, mine.save.id);
    st.failing.add(workingCopyKey('bay82'));
    bay.edit(bytronicsMc1Project());
    const rep = saveAllBays([bay]);
    expect(rep.updated).toEqual(["Bay 82: 'Mine'"]);
    expect(rep.errors).toEqual([`Bay 82: ${WORKING_COPY_NOT_STORED}`]);
    expect(rungsOf(store.get(mine.save.id)!.project)).toHaveLength(15);
    expect(store.currentId()).toBeNull();
    expect(saveAllMessage(rep, 1)).toMatchObject({ bad: true });
  });

  it('with room to spare every path makes its save current', () => {
    stubStorage();
    const bay = new Bay('bay83', MACHINES.bytronic, place);
    bay.loadDefault(true);
    const store = baySaves(bay);
    const sa = saveAsInBay(bay, store, 'Kept', 'd');
    expect(sa).toMatchObject({ ok: true });
    expect(sa).not.toHaveProperty('storageError');
    if (!sa.ok) return;
    expect(store.currentId()).toBe(sa.save.id);
    bay.edit(bigger());
    expect(saveCurrentInBay(bay, store)).toMatchObject({ ok: true, save: { name: 'Kept' } });
    expect(store.currentId()).toBe(sa.save.id);
    const rd = reloadDefaultInBay(bay, store);
    expect(rd).not.toHaveProperty('storageError');
    expect(store.currentId()).toBe(defaultPreset(bay.def).id);
  });
});

describe('Add-On Instruction info', () => {
  it('BytronicsMc_1 keeps three AOIs that nothing calls', () => {
    const p = bytronicsMc1Project();
    expect(p.addOnInstructions!.map((a) => a.name)).toEqual(['DT1', 'FirstOrder', 'MultiCapa']);
    for (const a of p.addOnInstructions!) expect(aoiUsage(p, a.name)).toEqual({ calls: [], typeUses: [] });
    expect(findAoi(p, 'dt1')?.name).toBe('DT1');
    expect(aoiTypeText(findAoi(p, 'DT1')!.localTags[0])).toBe('REAL[1000]');
    expect(aoiTypeText({ dataType: 'SCALE' })).toBe('SCALE');
  });

  it("External access column: the definition's value, '—' when it does not say", () => {
    const p = bytronicsMc1Project();
    const dt1 = findAoi(p, 'DT1')!;
    expect(dt1.parameters.map((x) => [x.name, aoiExternalAccess(x)])).toEqual([
      ['EnableIn', 'Read Only'],
      ['EnableOut', 'Read Only'],
      ['CO_RAW', 'Read/Write'],
      ['PV_RAW', 'Read Only'],
    ]);
    expect(dt1.localTags.map(aoiExternalAccess)).toEqual(['None', 'None', 'None', 'None']);
    expect(aoiExternalAccess({ name: 'Old_Param' })).toBe('—');
    expect(aoiExternalAccess({ name: 'Blank', externalAccess: ' ' })).toBe('—');
  });

  it('finds rung calls (case-insensitive), ST calls and data type uses', () => {
    const p = bytronicsMc1Project();
    rungsOf(p).push({ text: 'XIC(Running)dt1(Model,AI0,AO0);' });
    rungsOf(p).push({ text: 'XIC(Running) [OTE(Bad) ,DT1(M2,AI1,AO1) ];' });
    rungsOf(p).push({ text: 'XIC(Running) [DT1(M4,AI0,AO0) ,OTE(Bad) ' });
    p.programs[0].routines.push({ name: 'Calc', type: 'ST', code: 'x := 1;\n// DT1(old) commented out\nDT1(M3);' });
    p.tags!.push({ name: 'Model', dataType: 'DT1' });
    p.programs[0].tags = [{ name: 'Local_Model', dataType: 'dt1' }];
    p.dataTypes = [{ name: 'Holder', members: [{ name: 'm', dataType: 'DT1' }] }];
    p.addOnInstructions![1].localTags.push({ name: 'Inner', dataType: 'DT1' });
    const u = aoiUsage(p, 'DT1');
    expect(u.calls).toEqual([
      { program: 'MainProgram', routine: 'MainRoutine', rung: 15 },
      { program: 'MainProgram', routine: 'MainRoutine', rung: 16 },
      { program: 'MainProgram', routine: 'MainRoutine', rung: 17 },
      { program: 'MainProgram', routine: 'Calc', line: 3 },
    ]);
    expect(u.typeUses).toEqual([
      "Program tag 'MainProgram.Local_Model'",
      "Controller tag 'Model'",
      "Data type 'Holder' member 'm'",
      "Add-On Instruction 'FirstOrder' local tag 'Inner'",
    ]);
    expect(aoiUsage(p, 'MultiCapa').calls).toEqual([]);
  });
});

describe('editor import', () => {
  it('validateProjectJson keeps its messages (shared with the save files)', () => {
    expect(validateProjectJson(bytronicsMc1Project())).toBeNull();
    expect(validateProjectJson('x')).toMatch(/not a JSON object/);
  });
});
