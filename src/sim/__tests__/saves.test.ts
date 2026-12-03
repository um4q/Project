import { describe, expect, it } from 'vitest';
import { Controller, type ProjectDef, type RLLRoutineDef } from '../../plc';
import { MACHINES } from '../machines';
import { sampleProject, starterProject } from '../rack';
import { defaultPreset, machinePresets, SAMPLE_PRESET_ID } from '../presets';
import { bytronicsMc1Project, BYTRONICS_MC1_RUNGS } from '../projects/bytronicsMc1';
import type { MachineDef } from '../types';
import {
  SaveStore,
  canonicalJson,
  currentKey,
  fileBaseName,
  memoryStorage,
  parseProjectFile,
  projectStats,
  projectsEqual,
  saveFileName,
  savesKey,
  untitledKey,
  validateProjectShape,
  SAVE_FORMAT,
  type SaveStorage,
} from '../saves';

/** The bytronic machine with the two built-ins of the save contract (independent of the machine file). */
const BYTRONIC: MachineDef = {
  ...MACHINES.bytronic,
  presets: [
    { id: 'bytronicsMc1', name: 'BytronicsMc_1', description: "The trainee's original project", project: bytronicsMc1Project, default: true },
    { id: 'lab10Sample', name: 'Lab 10 sample', description: 'Lab 10 sample solution', project: () => sampleProject(MACHINES.bytronic) },
  ],
};

function setup(opts: { storage?: SaveStorage; def?: MachineDef; bay?: string } = {}) {
  const storage = opts.storage ?? memoryStorage();
  let t = 1_000_000;
  const store = new SaveStore(opts.bay ?? 'bay2', opts.def ?? BYTRONIC, { storage, now: () => (t += 1000) });
  return { store, storage: storage as ReturnType<typeof memoryStorage> };
}

const rungsOf = (p: ProjectDef) => (p.programs[0].routines[0] as RLLRoutineDef).rungs;

function edited(p: ProjectDef, text = 'XIC(Running)OTE(Bad);'): ProjectDef {
  const n = structuredClone(p);
  rungsOf(n).push({ text });
  return n;
}

describe('SaveStore: built-in saves', () => {
  it('lists the presets first, in order, marked built-in, with the default flagged', () => {
    const { store } = setup();
    const l = store.list();
    expect(l.map((s) => [s.id, s.name, s.builtIn, s.isDefault])).toEqual([
      ['bytronicsMc1', 'BytronicsMc_1', true, true],
      ['lab10Sample', 'Lab 10 sample', true, false],
    ]);
    expect(l[0].description).toMatch(/original/);
    // rung / routine counts for the Open dialog
    expect(l[0]).toMatchObject({ programs: 1, routines: 1, rungs: BYTRONICS_MC1_RUNGS.length, addOnInstructions: 3 });
    expect(l[0].rungs).toBe(15);
    expect(l[0].created).toBeUndefined();
  });

  it('get() returns a fresh copy of the preset project every time', () => {
    const { store } = setup();
    const a = store.get('bytronicsMc1')!;
    expect(a.builtIn).toBe(true);
    expect(a.project).toEqual(bytronicsMc1Project());
    rungsOf(a.project).length = 0;
    a.project.tags!.push({ name: 'Junk', dataType: 'BOOL' });
    const b = store.get('bytronicsMc1')!;
    expect(b.project).toEqual(bytronicsMc1Project());
    expect(rungsOf(b.project).map((r) => r.text)).toEqual([...BYTRONICS_MC1_RUNGS]);
    expect(store.get('nope')).toBeUndefined();
  });

  it('built-ins are read-only: overwrite, rename and delete are refused with a clear error', () => {
    const { store, storage } = setup();
    for (const r of [store.overwrite('bytronicsMc1', starterProject(BYTRONIC)), store.rename('bytronicsMc1', 'Mine'), store.remove('bytronicsMc1')]) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/'BytronicsMc_1' is a built-in save file and cannot be (overwritten|renamed|deleted)/);
    }
    expect(store.get('bytronicsMc1')!.project).toEqual(bytronicsMc1Project());
    expect(storage.data[savesKey('bay2')]).toBeUndefined();
  });

  it('a machine without presets offers its sample program as the only built-in', () => {
    const { store } = setup({ def: MACHINES.traffic, bay: 'bay3' });
    const l = store.list();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ id: SAMPLE_PRESET_ID, builtIn: true, isDefault: true, name: `${MACHINES.traffic.title} sample` });
    expect(store.get(SAMPLE_PRESET_ID)!.project).toEqual(sampleProject(MACHINES.traffic));
  });
});

describe('SaveStore: user saves', () => {
  it('saveAs stores {id, name, created, modified, description?, project} under logixsim.saves.<bayId>', () => {
    const { store, storage } = setup();
    const p = edited(bytronicsMc1Project());
    const r = store.saveAs('  My sorter  ', p, ' first try ');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.save).toMatchObject({ name: 'My sorter', builtIn: false, isDefault: false, description: 'first try', rungs: 16 });
    const stored = JSON.parse(storage.data[savesKey('bay2')]);
    expect(stored).toHaveLength(1);
    expect(Object.keys(stored[0]).sort()).toEqual(['created', 'description', 'id', 'modified', 'name', 'project']);
    expect(stored[0]).toMatchObject({ id: r.save.id, name: 'My sorter', description: 'first try' });
    expect(stored[0].project).toEqual(p);
    expect(typeof stored[0].created).toBe('number');
    // user save ids never collide with built-in ids
    expect(store.isBuiltIn(r.save.id)).toBe(false);
    // a private copy was stored: changing the caller's project does nothing
    rungsOf(p).length = 0;
    expect(store.get(r.save.id)!.project.programs[0].routines[0]).toMatchObject({ rungs: expect.arrayContaining([{ text: 'XIC(Running)OTE(Bad);' }]) });
    // no description -> no key
    const r2 = store.saveAs('Other', p);
    expect(r2.ok && r2.save.description).toBeFalsy();
    expect(Object.keys(JSON.parse(storage.data[savesKey('bay2')])[1])).not.toContain('description');
  });

  it('lists built-ins first, then user saves newest first; overwrite moves a save to the top', () => {
    const { store } = setup();
    const a = store.saveAs('A', starterProject(BYTRONIC));
    const b = store.saveAs('B', starterProject(BYTRONIC));
    const c = store.saveAs('C', starterProject(BYTRONIC));
    expect(store.list().map((s) => s.name)).toEqual(['BytronicsMc_1', 'Lab 10 sample', 'C', 'B', 'A']);
    expect(a.ok && b.ok && c.ok).toBe(true);
    if (!a.ok) return;
    const before = store.info(a.save.id)!;
    const r = store.overwrite(a.save.id, edited(bytronicsMc1Project()));
    expect(r.ok).toBe(true);
    const after = store.info(a.save.id)!;
    expect(after.modified).toBeGreaterThan(before.modified!);
    expect(after.created).toBe(before.created);
    expect(after.rungs).toBe(16);
    expect(store.list().map((s) => s.name)).toEqual(['BytronicsMc_1', 'Lab 10 sample', 'A', 'C', 'B']);
    expect(rungsOf(store.get(a.save.id)!.project)).toHaveLength(16);
  });

  it('get() of a user save returns a private copy', () => {
    const { store } = setup();
    const r = store.saveAs('Mine', bytronicsMc1Project());
    if (!r.ok) throw new Error(r.error);
    const g = store.get(r.save.id)!;
    rungsOf(g.project).length = 0;
    expect(rungsOf(store.get(r.save.id)!.project)).toHaveLength(15);
  });

  it('storedProject() reads a save without copying it (built-ins and user saves; follows overwrites)', () => {
    const { store } = setup();
    const b = store.storedProject('bytronicsMc1')!;
    expect(b).toEqual(bytronicsMc1Project());
    expect(store.storedProject('bytronicsMc1')).toBe(b);
    const r = store.saveAs('Mine', bytronicsMc1Project());
    if (!r.ok) throw new Error(r.error);
    expect(rungsOf(store.storedProject(r.save.id) as ProjectDef)).toHaveLength(15);
    store.overwrite(r.save.id, edited(bytronicsMc1Project()));
    expect(rungsOf(store.storedProject(r.save.id) as ProjectDef)).toHaveLength(16);
    expect(store.storedProject('missing')).toBeUndefined();
  });

  it('rename and remove user saves; unknown ids give errors', () => {
    const { store } = setup();
    const r = store.saveAs('Old name', starterProject(BYTRONIC));
    if (!r.ok) throw new Error(r.error);
    expect(store.rename(r.save.id, '  New name ')).toMatchObject({ ok: true, save: { name: 'New name' } });
    // same name in another case is fine for the same save
    expect(store.rename(r.save.id, 'NEW NAME')).toMatchObject({ ok: true, save: { name: 'NEW NAME' } });
    expect(store.findByName('new name')?.id).toBe(r.save.id);
    expect(store.remove(r.save.id)).toEqual({ ok: true });
    expect(store.list().filter((s) => !s.builtIn)).toEqual([]);
    for (const res of [store.remove(r.save.id), store.rename('x', 'y'), store.overwrite('x', starterProject(BYTRONIC)), store.duplicate('x')]) {
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toMatch(/No save file/);
    }
  });

  it('describe() sets and clears a user save description', () => {
    const { store } = setup();
    const r = store.saveAs('D', starterProject(BYTRONIC));
    if (!r.ok) throw new Error(r.error);
    expect(store.describe(r.save.id, ' notes ')).toMatchObject({ ok: true, save: { description: 'notes' } });
    expect(store.describe(r.save.id, '').ok).toBe(true);
    expect(store.info(r.save.id)!.description).toBeUndefined();
    expect(store.describe('bytronicsMc1', 'x').ok).toBe(false);
  });

  it('refuses malformed projects', () => {
    const { store } = setup();
    const r = store.saveAs('Bad', { controller: { name: 'x' }, tasks: [], programs: [] } as unknown as ProjectDef);
    expect(r).toEqual({ ok: false, error: 'The file has no programs' });
  });
});

describe('SaveStore: names', () => {
  it('are trimmed, 1..64 characters and unique case-insensitively among built-in and user saves', () => {
    const { store } = setup();
    const p = starterProject(BYTRONIC);
    const err = (r: { ok: boolean; error?: string }) => (r.ok ? null : r.error);
    expect(err(store.saveAs('   ', p))).toBe('Enter a name for the save file');
    expect(err(store.saveAs('x'.repeat(65), p))).toMatch(/at most 64 characters \(this one has 65\)/);
    expect(store.saveAs('x'.repeat(64), p).ok).toBe(true);
    expect(store.saveAs(`  ${'y'.repeat(64)}  `, p).ok).toBe(true);
    expect(err(store.saveAs('bytronicsmc_1', p))).toBe("A save file named 'BytronicsMc_1' already exists (built-in)");
    expect(err(store.saveAs('LAB 10 SAMPLE', p))).toMatch(/already exists \(built-in\)/);
    expect(store.saveAs('Mine', p).ok).toBe(true);
    expect(err(store.saveAs(' mine ', p))).toBe("A save file named 'Mine' already exists");
    expect(err(store.saveAs('tab\there', p))).toMatch(/control characters/);
    const mine = store.findByName('MINE')!;
    expect(err(store.rename(mine.id, 'BytronicsMc_1'))).toMatch(/already exists/);
    expect(store.checkName('Fresh')).toEqual({ ok: true, name: 'Fresh' });
  });

  it('uniqueName appends a number and stays within the limit', () => {
    const { store } = setup();
    expect(store.uniqueName('Mine')).toBe('Mine');
    store.saveAs('Mine', starterProject(BYTRONIC));
    expect(store.uniqueName('mine')).toBe('mine 2');
    store.saveAs('Mine 2', starterProject(BYTRONIC));
    expect(store.uniqueName('Mine')).toBe('Mine 3');
    const long = 'z'.repeat(64);
    store.saveAs(long, starterProject(BYTRONIC));
    const u = store.uniqueName(long);
    expect(u.length).toBeLessThanOrEqual(64);
    expect(u.endsWith(' 2')).toBe(true);
    expect(store.uniqueName('   ')).toBe('Project');
  });
});

describe('SaveStore: duplicate', () => {
  it("copies a built-in into a user save named '<name> copy', made unique", () => {
    const { store } = setup();
    const a = store.duplicate('bytronicsMc1');
    expect(a).toMatchObject({ ok: true, save: { name: 'BytronicsMc_1 copy', builtIn: false, rungs: 15 } });
    const b = store.duplicate('bytronicsMc1');
    expect(b).toMatchObject({ ok: true, save: { name: 'BytronicsMc_1 copy 2' } });
    if (!a.ok) return;
    expect(store.get(a.save.id)!.project).toEqual(bytronicsMc1Project());
    // the copy carries the description
    expect(a.save.description).toMatch(/original/);
    // a copy is writable
    expect(store.overwrite(a.save.id, edited(bytronicsMc1Project())).ok).toBe(true);
    expect(store.get('bytronicsMc1')!.project).toEqual(bytronicsMc1Project());
  });

  it('takes an explicit name (validated) and duplicates user saves', () => {
    const { store } = setup();
    const r = store.duplicate('lab10Sample', 'Lab 10 work');
    expect(r).toMatchObject({ ok: true, save: { name: 'Lab 10 work' } });
    if (!r.ok) return;
    expect(store.duplicate(r.save.id)).toMatchObject({ ok: true, save: { name: 'Lab 10 work copy' } });
    expect(store.duplicate(r.save.id, 'lab 10 WORK').ok).toBe(false);
  });
});

describe('SaveStore: export / import', () => {
  it('exports {format, version, machine, name, project} and imports it back', () => {
    const { store } = setup();
    const ex = store.exportJson('bytronicsMc1');
    expect(ex.ok).toBe(true);
    if (!ex.ok) return;
    expect(ex.fileName).toBe('BytronicsMc_1.lsim.json');
    const doc = JSON.parse(ex.json);
    expect(doc).toMatchObject({ format: SAVE_FORMAT, version: 1, machine: 'bytronic', name: 'BytronicsMc_1' });
    expect(doc.project).toEqual(bytronicsMc1Project());

    const im = store.importJson(ex.json);
    expect(im.ok).toBe(true);
    if (!im.ok) return;
    // the name is taken from the file and made unique
    expect(im.save.name).toBe('BytronicsMc_1 2');
    expect(im.verifyErrors).toEqual([]);
    expect(im.warnings).toEqual([]);
    expect(store.get(im.save.id)!.project).toEqual(bytronicsMc1Project());
    expect(store.exportJson('missing').ok).toBe(false);
  });

  it('exports any project (the editor project) as the same save file format', () => {
    const { store } = setup();
    const p = edited(bytronicsMc1Project());
    const ex = store.exportProjectJson(p, 'My test renamed', ' Notes ');
    expect(ex).toMatchObject({ ok: true, fileName: 'My_test_renamed.lsim.json' });
    if (!ex.ok) return;
    expect(JSON.parse(ex.json)).toEqual({ format: SAVE_FORMAT, version: 1, machine: 'bytronic', name: 'My test renamed', description: 'Notes', project: p });
    // without a name: the controller name
    const bare = store.exportProjectJson(p);
    expect(bare).toMatchObject({ ok: true, fileName: 'Template.lsim.json' });
    if (bare.ok) expect(JSON.parse(bare.json)).not.toHaveProperty('description');
    expect(store.exportProjectJson({ controller: { name: 'x' } } as unknown as ProjectDef).ok).toBe(false);
    // and it reads back with its name
    if (ex.ok) expect(parseProjectFile(ex.json)).toMatchObject({ ok: true, kind: 'save', name: 'My test renamed', description: 'Notes' });
  });

  it('fileBaseName drops folders and the .lsim.json / .json extension', () => {
    expect(fileBaseName('My_test_renamed.lsim.json')).toBe('My_test_renamed');
    expect(fileBaseName('C:\\fakepath\\Template.JSON')).toBe('Template');
    expect(fileBaseName('dir/a.b.txt')).toBe('a.b.txt');
    expect(fileBaseName('.lsim.json')).toBe('');
  });

  it('imports a bare project (an older export) named after its controller', () => {
    const { store } = setup();
    const p = sampleProject(MACHINES.bytronic);
    const im = store.importJson(JSON.stringify(p, null, 2));
    expect(im.ok).toBe(true);
    if (!im.ok) return;
    expect(im.save.name).toBe(p.controller.name);
    expect(store.get(im.save.id)!.project).toEqual(p);
    // an explicit name is validated strictly
    expect(store.importJson(JSON.stringify(p), p.controller.name.toLowerCase())).toMatchObject({ ok: false, error: expect.stringMatching(/already exists/) });
    expect(store.importJson(JSON.stringify(p), 'Renamed')).toMatchObject({ ok: true, save: { name: 'Renamed' } });
  });

  it('reports verify errors without refusing the import', () => {
    const { store } = setup();
    const p = bytronicsMc1Project();
    rungsOf(p)[1] = { text: 'XIC(Undefined_Bit)OTE(Running);' };
    const im = store.importJson(JSON.stringify(p), 'Broken');
    expect(im.ok).toBe(true);
    if (!im.ok) return;
    expect(im.verifyErrors.length).toBeGreaterThan(0);
    expect(im.verifyErrors.some((e) => /Undefined_Bit/.test(e.message))).toBe(true);
    expect(rungsOf(store.get(im.save.id)!.project)[1].text).toContain('Undefined_Bit');
  });

  it('warns when the save file belongs to another machine', () => {
    const traffic = setup({ def: MACHINES.traffic, bay: 'bay3' }).store;
    const ex = traffic.exportJson(SAMPLE_PRESET_ID);
    if (!ex.ok) throw new Error(ex.error);
    const im = setup().store.importJson(ex.json);
    expect(im.ok).toBe(true);
    // the machine's title, not its internal id; it does not fit this bay's rack, so the caller's hardware note follows
    if (im.ok) expect(im.warnings).toEqual(['The file was saved for another machine, the Traffic Light Intersection; this bay runs the Bytronic Industrial Control Trainer.']);
    // a machine this version does not know keeps its id
    const doc = JSON.parse(ex.json);
    doc.machine = 'conveyor';
    const im2 = setup().store.importJson(JSON.stringify(doc));
    expect(im2.ok).toBe(true);
    if (im2.ok) expect(im2.warnings[0]).toMatch(/^The file was saved for another machine, 'conveyor';/);
    // two machines on the same standard rack: the project fits, only the I/O may differ
    const t2 = setup({ def: MACHINES.threeMotor, bay: 'bay1' }).store.importJson(ex.json);
    expect(t2.ok).toBe(true);
    if (t2.ok) expect(t2.warnings).toEqual(['The file was saved for another machine, the Traffic Light Intersection; this bay runs the Three-Motor Panel. Its I/O may not match.']);
  });

  it('rejects files that are not projects with clear errors', () => {
    const { store, storage } = setup();
    const err = (text: string) => {
      const r = store.importJson(text);
      return r.ok ? null : r.error;
    };
    expect(err('{nope')).toMatch(/not valid JSON/);
    expect(err('[1,2]')).toMatch(/not a JSON object/);
    expect(err('{"tasks":[],"programs":[{}]}')).toMatch(/no controller/);
    expect(err(JSON.stringify({ format: 'other', project: bytronicsMc1Project() }))).toMatch(/Unknown file format 'other'/);
    expect(err(JSON.stringify({ format: SAVE_FORMAT, version: 2, project: bytronicsMc1Project() }))).toMatch(/newer LogixSim/);
    expect(err(JSON.stringify({ format: SAVE_FORMAT, version: 1, name: 'x', project: { controller: { name: 'x' } } }))).toMatch(/task list/);
    expect(storage.data[savesKey('bay2')]).toBeUndefined();
  });

  it('parseProjectFile tells save files from bare projects; file names are sanitised', () => {
    const p = bytronicsMc1Project();
    expect(parseProjectFile(JSON.stringify(p))).toMatchObject({ ok: true, kind: 'project' });
    expect(parseProjectFile(JSON.stringify({ format: SAVE_FORMAT, version: 1, machine: 'bytronic', name: 'N', description: 'D', project: p }))).toMatchObject({
      ok: true,
      kind: 'save',
      name: 'N',
      description: 'D',
      machine: 'bytronic',
    });
    expect(saveFileName('My sorter / v2')).toBe('My_sorter_v2.lsim.json');
    expect(saveFileName('...')).toBe('project.lsim.json');
  });

  it('validateProjectShape checks the parts the editor relies on', () => {
    expect(validateProjectShape(bytronicsMc1Project())).toBeNull();
    expect(validateProjectShape({ ...bytronicsMc1Project(), addOnInstructions: {} })).toMatch(/Add-On Instruction list/);
    expect(validateProjectShape({ ...bytronicsMc1Project(), modules: 3 })).toMatch(/modules/);
    expect(validateProjectShape({ ...bytronicsMc1Project(), programs: [{ name: 'P', routines: [{ name: 'R', type: 'RLL' }] }] })).toMatch(/no rungs list/);
  });

  it('validateProjectShape rejects values of the wrong type that would crash the hardware check, the verify or the editor', () => {
    const bad = (fn: (p: Record<string, any>) => void) => {
      const p = bytronicsMc1Project() as unknown as Record<string, any>;
      fn(p);
      return validateProjectShape(p);
    };
    // the hardware fit check (rackMismatches) reads these as text and slot numbers
    expect(bad((p) => (p.controller.catalog = 42))).toMatch(/controller catalog number .* malformed/);
    expect(bad((p) => (p.modules = [{ slot: 1 }]))).toMatch(/module .*malformed \(it needs a slot number and a catalog number\)/);
    expect(bad((p) => (p.modules = [null]))).toMatch(/module .*malformed/);
    expect(bad((p) => (p.modules = [{ slot: 1, catalog: 7 }]))).toMatch(/module .*malformed/);
    expect(bad((p) => (p.modules[0].slot = '1'))).toMatch(/module 'Discrete_IO' in the I\/O configuration is malformed/);
    expect(bad((p) => (p.modules[0].channels = 5))).toMatch(/slot 1 .*channel configuration/);
    // entries the controller's verify and the editor read
    expect(bad((p) => (p.tags = [null]))).toMatch(/A tag in the controller tags is malformed/);
    expect(bad((p) => (p.tags[0].alias = 5))).toMatch(/Tag 'AI0' in the controller tags is malformed/);
    expect(bad((p) => (p.tags[0].dataType = 5))).toMatch(/Tag 'AI0' .* has no data type/);
    expect(bad((p) => (p.tags[0].dims = 'x'))).toMatch(/Tag 'AI0'/);
    expect(bad((p) => (p.programs[0].tags = 5))).toMatch(/tag list of program MainProgram/);
    expect(bad((p) => (p.programs[0].tags = [null]))).toMatch(/A tag in program MainProgram/);
    expect(bad((p) => (p.programs[0].mainRoutine = 5))).toMatch(/Program MainProgram is malformed/);
    expect(bad((p) => (p.programs[0].routines[0].rungs = [null]))).toMatch(/Rung 0 of routine MainRoutine/);
    expect(bad((p) => (p.programs[0].routines[0].rungs[3] = { text: 5 }))).toMatch(/Rung 3 of routine MainRoutine/);
    expect(bad((p) => (p.programs[0].routines[0].type = 5))).toMatch(/A routine in program MainProgram/);
    expect(bad((p) => (p.tasks = [null]))).toMatch(/A task in the file/);
    expect(bad((p) => delete p.tasks[0].programs)).toMatch(/Task 'MainTask' has no list of program names/);
    expect(bad((p) => (p.dataTypes = [null]))).toMatch(/A data type in the file/);
    expect(bad((p) => p.dataTypes.push({ name: 'U', members: [null] }))).toMatch(/member of data type 'U'/);
    expect(bad((p) => (p.faultHandler = 5))).toMatch(/fault handler/);
    // values that are only wrong (not of the wrong type) are the verify's job
    expect(bad((p) => (p.controller.catalog = 'LX-C30'))).toBeNull();
    expect(bad((p) => (p.modules[0].slot = 99))).toBeNull();
    expect(bad((p) => (p.controller.scanPeriodMs = 'x'))).toBeNull();
    // and the AOI verify reports malformed definitions itself
    expect(bad((p) => (p.addOnInstructions[0].parameters = [null]))).toBeNull();
  });

  it('every built-in project of every machine passes the shape check', () => {
    for (const def of Object.values(MACHINES)) {
      for (const p of machinePresets(def)) expect([def.kind, p.id, validateProjectShape(p.project())]).toEqual([def.kind, p.id, null]);
      expect(validateProjectShape(sampleProject(def))).toBeNull();
      expect(validateProjectShape(starterProject(def))).toBeNull();
    }
  });

  it('refuses to import a controller catalog or module of the wrong type (it would crash the Open dialog and the reload)', () => {
    const { store, storage } = setup();
    for (const fn of [
      (p: any) => (p.controller.catalog = 42),
      (p: any) => (p.modules = [{ slot: 1 }]),
      (p: any) => (p.modules = [null]),
      (p: any) => (p.modules = [{ slot: 1, catalog: 7 }]),
    ]) {
      const p = bytronicsMc1Project();
      fn(p);
      const r = store.importJson(JSON.stringify(p));
      expect(r.ok).toBe(false);
      expect(store.importJson(JSON.stringify({ format: SAVE_FORMAT, version: 1, machine: 'bytronic', name: 'x', project: p })).ok).toBe(false);
    }
    expect(storage.data[savesKey('bay2')]).toBeUndefined();
    // a stored entry of that shape (an import from before this check) is not listed
    const good = { id: 'user-1', name: 'Good', created: 1, modified: 2, project: bytronicsMc1Project() };
    const p42 = bytronicsMc1Project() as any;
    p42.controller.catalog = 42;
    const s2 = setup({ storage: memoryStorage({ [savesKey('bay2')]: JSON.stringify([good, { ...good, id: 'user-2', name: 'Bad', project: p42 }]) }) }).store;
    expect(s2.list().filter((s) => !s.builtIn).map((s) => s.name)).toEqual(['Good']);
    expect(s2.storedProject('user-2')).toBeUndefined();
  });
});

describe('SaveStore: current pointer and modified state', () => {
  it("defaults to the machine's default preset and persists under logixsim.saves.current.<bayId>", () => {
    const { store, storage } = setup();
    expect(store.currentId()).toBe('bytronicsMc1');
    expect(store.currentLabel()).toBe('BytronicsMc_1 (built-in)');
    const r = store.saveAs('Mine', bytronicsMc1Project());
    if (!r.ok) throw new Error(r.error);
    expect(store.setCurrent(r.save.id)).toEqual({ ok: true });
    expect(storage.data[currentKey('bay2')]).toBe(r.save.id);
    expect(store.current()).toMatchObject({ id: r.save.id, name: 'Mine' });
    expect(store.currentLabel()).toBe('Mine');
    // a second store on the same storage sees it
    expect(new SaveStore('bay2', BYTRONIC, { storage }).currentId()).toBe(r.save.id);
    expect(store.setCurrent('ghost')).toEqual({ ok: false, error: "No save file 'ghost'" });
    expect(store.setCurrent('lab10Sample').ok).toBe(true);
    expect(store.currentId()).toBe('lab10Sample');
  });

  it('null is Untitled; deleting the current save makes the editor project Untitled', () => {
    const { store } = setup();
    store.setCurrent(null);
    expect(store.currentId()).toBeNull();
    expect(store.current()).toBeNull();
    expect(store.currentLabel()).toBe('Untitled');
    const r = store.saveAs('Temp', bytronicsMc1Project());
    if (!r.ok) throw new Error(r.error);
    store.setCurrent(r.save.id);
    store.remove(r.save.id);
    expect(store.currentId()).toBeNull();
    // removing another save leaves the pointer alone
    const k = store.saveAs('Keep', bytronicsMc1Project());
    const o = store.saveAs('Other', bytronicsMc1Project());
    if (!k.ok || !o.ok) throw new Error('save failed');
    store.setCurrent(k.save.id);
    store.remove(o.save.id);
    expect(store.currentId()).toBe(k.save.id);
  });

  it("an Untitled project can keep a name hint (an imported file's name) until a save is current", () => {
    const { store, storage } = setup();
    expect(store.untitledHint()).toBeNull();
    expect(store.setUntitled({ name: '  My test renamed ', description: ' From home ' })).toEqual({ ok: true });
    expect(store.currentId()).toBeNull();
    expect(store.untitledHint()).toEqual({ name: 'My test renamed', description: 'From home' });
    expect(store.currentLabel()).toBe('My test renamed');
    expect(store.editorName()).toEqual({ name: 'My test renamed', description: 'From home' });
    expect(store.isModified(bytronicsMc1Project())).toBe(true);
    expect(storage.data[currentKey('bay2')]).toBe('');
    expect(JSON.parse(storage.data[untitledKey('bay2')])).toEqual({ name: 'My test renamed', description: 'From home' });
    // persists for the next page load
    expect(new SaveStore('bay2', BYTRONIC, { storage }).currentLabel()).toBe('My test renamed');
    // making a save current clears it
    expect(store.setCurrent('lab10Sample').ok).toBe(true);
    expect(store.untitledHint()).toBeNull();
    expect(storage.data[untitledKey('bay2')]).toBeUndefined();
    expect(store.editorName()).toMatchObject({ name: 'Lab 10 sample' });
    // so does a plain Untitled (New), and names are cleaned up
    store.setUntitled({ name: `A\u0007B${'x'.repeat(80)}` });
    expect(store.untitledHint()!.name).toHaveLength(64);
    expect(store.untitledHint()!.name.startsWith('A B')).toBe(true);
    store.setCurrent(null);
    expect(store.untitledHint()).toBeNull();
    expect(store.currentLabel()).toBe('Untitled');
    expect(store.editorName()).toBeNull();
    // blank names give a plain Untitled
    store.setUntitled({ name: '   ', description: 'x' });
    expect(store.untitledHint()).toBeNull();
    expect(storage.data[untitledKey('bay2')]).toBeUndefined();
  });

  it('ignores a stale or unreadable Untitled name hint', () => {
    const stale = memoryStorage({ [untitledKey('bay2')]: JSON.stringify({ name: 'Old' }) });
    expect(setup({ storage: stale }).store.untitledHint()).toBeNull(); // the default preset is current
    for (const raw of ['{bad', '42', JSON.stringify({ name: 7 }), JSON.stringify({ name: ' ' })]) {
      const st = memoryStorage({ [currentKey('bay2')]: '', [untitledKey('bay2')]: raw });
      const store = setup({ storage: st }).store;
      expect(store.untitledHint()).toBeNull();
      expect(store.currentLabel()).toBe('Untitled');
    }
  });

  it('a dangling stored pointer falls back to the default preset', () => {
    const storage = memoryStorage({ [currentKey('bay2')]: 'user-gone' });
    expect(setup({ storage }).store.currentId()).toBe('bytronicsMc1');
  });

  it('isModified compares the editor project with the current save (key order does not matter)', () => {
    const { store } = setup();
    const p = bytronicsMc1Project();
    expect(store.isModified(p)).toBe(false);
    expect(store.isModified(defaultPreset(BYTRONIC).project())).toBe(false);
    // same content, other key order and undefined members
    const reordered = JSON.parse(canonicalJson(p)) as ProjectDef;
    (reordered.controller as unknown as Record<string, unknown>).description = undefined;
    expect(store.isModified(reordered)).toBe(false);
    const e = edited(p);
    expect(store.isModified(e)).toBe(true);
    const r = store.saveAs('Edited', e);
    if (!r.ok) throw new Error(r.error);
    store.setCurrent(r.save.id);
    expect(store.isModified(e)).toBe(false);
    expect(store.isModified(p)).toBe(true);
    // overwrite with new content is seen at once
    store.overwrite(r.save.id, p);
    expect(store.isModified(p)).toBe(false);
    store.setCurrent(null);
    expect(store.isModified(p)).toBe(true);
  });

  it('projectsEqual / projectStats', () => {
    expect(projectsEqual(bytronicsMc1Project(), bytronicsMc1Project())).toBe(true);
    expect(projectsEqual(bytronicsMc1Project(), edited(bytronicsMc1Project()))).toBe(false);
    expect(projectStats(sampleProject(MACHINES.bytronic)).rungs).toBe(MACHINES.bytronic.sample.rungs.length);
  });
});

describe('SaveStore: storage', () => {
  it('keeps each bay separate', () => {
    const storage = memoryStorage();
    const a = setup({ storage, bay: 'bay2' }).store;
    const b = setup({ storage, bay: 'bayX' }).store;
    a.saveAs('Only in bay2', bytronicsMc1Project());
    expect(b.list().some((s) => s.name === 'Only in bay2')).toBe(false);
    expect(b.saveAs('Only in bay2', bytronicsMc1Project()).ok).toBe(true);
    expect(Object.keys(storage.data).sort()).toEqual([savesKey('bay2'), savesKey('bayX')]);
  });

  it('never throws when storage fails: reads give defaults, writes give errors', () => {
    const broken: SaveStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const { store } = setup({ storage: broken });
    expect(store.list().map((s) => s.id)).toEqual(['bytronicsMc1', 'lab10Sample']);
    expect(store.currentId()).toBe('bytronicsMc1');
    const r = store.saveAs('Mine', bytronicsMc1Project());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Could not write to this browser's storage \(QuotaExceededError\)/);
    expect(store.setCurrent('lab10Sample').ok).toBe(false);
    expect(store.setUntitled({ name: 'Imported' }).ok).toBe(false);
    expect(store.untitledHint()).toBeNull();
    expect(store.duplicate('bytronicsMc1').ok).toBe(false);
  });

  it('works without any localStorage (default storage in Node)', () => {
    const store = new SaveStore('bayN', BYTRONIC);
    expect(store.list()).toHaveLength(2);
    expect(store.currentId()).toBe('bytronicsMc1');
    expect(store.saveAs('X', bytronicsMc1Project()).ok).toBe(false);
  });

  it('drops malformed stored entries and keeps unreadable data aside before writing', () => {
    const good = { id: 'user-1', name: 'Good', created: 1, modified: 2, project: bytronicsMc1Project() };
    const storage = memoryStorage({
      [savesKey('bay2')]: JSON.stringify([good, { id: 'user-2', name: 'No project', created: 1, modified: 1 }, { ...good, name: 'Dup id' }, { ...good, id: 'bytronicsMc1' }, 42]),
    });
    const { store } = setup({ storage });
    expect(store.list().filter((s) => !s.builtIn).map((s) => s.name)).toEqual(['Good']);

    const bad = memoryStorage({ [savesKey('bay2')]: '{corrupt' });
    const s2 = setup({ storage: bad }).store;
    expect(s2.list()).toHaveLength(2);
    expect(s2.saveAs('After', bytronicsMc1Project()).ok).toBe(true);
    expect(bad.data[savesKey('bay2') + '.unreadable']).toBe('{corrupt');
    expect(JSON.parse(bad.data[savesKey('bay2')])).toHaveLength(1);
  });
});

describe('the bytronic bay', () => {
  it('ships BytronicsMc_1 as its default built-in save, and it verifies unmodified', () => {
    const def = MACHINES.bytronic;
    const store = new SaveStore('bay2', def, { storage: memoryStorage() });
    const cur = store.current()!;
    expect(cur).toMatchObject({ name: 'BytronicsMc_1', builtIn: true, isDefault: true });
    const p = store.get(cur.id)!.project;
    expect(p).toEqual(bytronicsMc1Project());
    expect(new Controller().verify(p).errors).toEqual([]);
    expect(store.list().map((s) => s.name)).toContain('Lab 10 sample');
  });
});
