import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectDef, RLLRoutineDef } from '../../../plc';
import { Bay } from '../../../sim/bay';
import { MACHINES } from '../../../sim/machines';
import { defaultPreset } from '../../../sim/presets';
import { bytronicsMc1Project } from '../../../sim/projects/bytronicsMc1';
import { SaveStore, baySaves, memoryStorage, parseProjectFile, projectsEqual, savesKey, currentKey, SAVE_FORMAT } from '../../../sim/saves';
import {
  baySaveState,
  exportEditorProject,
  importIntoEditor,
  openSaveInBay,
  reloadDefaultInBay,
  saveAllBays,
  saveAsSuggestion,
  saveLabel,
} from '../saveActions';
import { aoiTypeText, aoiUsage, findAoi } from '../aoiInfo';
import { validateProjectJson } from '../projectEdit';

const place = { x: 0, z: 0, rotationY: 0 };
const rungsOf = (p: ProjectDef) => (p.programs[0].routines[0] as RLLRoutineDef).rungs;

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
    expect(bay.dirty).toBe(true);
    expect(rungsOf(bay.project)[2].text).toContain('No_Such_Tag');
    expect(bay.controller.project).toBe(before);
    expect(bay.controller.mode).toBe('RUN');
    expect(store.currentId()).toBe(s.save.id);
    expect(store.isModified(bay.project)).toBe(false);
  });

  it('refuses unknown ids', () => {
    const { bay, store } = bayWithStore();
    expect(openSaveInBay(bay, store, 'nope')).toEqual({ ok: false, error: "No save file 'nope'" });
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
    expect(r).toEqual({ name: 'My test renamed', warnings: [], verifyErrors: [] });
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
    expect(r.warnings[0]).toMatch(/another machine \('traffic'\)/);
    expect(r.verifyErrors.some((e) => /Undefined_Bit/.test(e.message))).toBe(true);
    expect(saveAsSuggestion(bay, store).name).toBe('My test renamed 2');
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
    for (const x of [a, b, c]) x.loadDefault(true);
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
    const rep = saveAllBays([a, b, c]);
    expect(rep.updated).toEqual(["Bay 91: 'Mine'"]);
    expect(rep.workingCopyOnly).toEqual(['Bay 92']);
    expect(rep.broken).toEqual(['Bay 92']);
    expect(rep.errors).toEqual([]);
    expect(rungsOf(sa.get(s.save.id)!.project)).toHaveLength(rungsOf(edited).length);
    // working copies were saved for every bay
    for (const id of ['bay91', 'bay92', 'bay93']) expect(data[`logixsim.bay.${id}`]).toBeTruthy();
    expect(data[savesKey('bay91')]).toBeTruthy();
    expect(data[currentKey('bay91')]).toBe(s.save.id);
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
