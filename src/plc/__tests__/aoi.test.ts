import { describe, it, expect } from 'vitest';
import { dint, timer } from './helpers';
import {
  Controller,
  ladderProject,
  AOI_BLOCK_TYPES,
  AOI_EXTERNAL_ACCESS,
  aoiNotExecutableMessage,
  addOnInstructionNames,
  type AOIDef,
  type AOIExternalAccess,
  type ProjectDef,
  type TagDef,
  type UDTDef,
} from '../index';

/** A function block process model like the ones in the trainee's template. */
const model = (name: string, extra: Partial<AOIDef> = {}): AOIDef => ({
  name,
  description: `${name} process model`,
  revision: '1.0',
  parameters: [
    { name: 'EnableIn', dataType: 'BOOL', usage: 'Input', description: 'Enable Input - System Defined Parameter' },
    { name: 'EnableOut', dataType: 'BOOL', usage: 'Output', description: 'Enable Output - System Defined Parameter' },
    { name: 'CO_RAW', dataType: 'INT', usage: 'Input', required: true, visible: true },
    { name: 'PV_RAW', dataType: 'INT', usage: 'Output', visible: true },
    { name: 'Gain', dataType: 'REAL', usage: 'InOut' },
  ],
  localTags: [
    { name: 'DT_Array', dataType: 'REAL', dims: [1000] },
    { name: 'DEDT_01', dataType: 'DEADTIME' },
    { name: 'SCL_01', dataType: 'SCALE' },
    { name: 'LDLG_01', dataType: 'LEAD_LAG' },
    { name: 'Count', dataType: 'DINT' },
    { name: 'Tmr', dataType: 'TIMER' },
  ],
  routines: [{ name: 'Logic', type: 'FBD', blocks: ['SCL_01: SCL  In = CO_RAW', 'DEDT_01: DEDT  In = SCL_01.Out, Storage = DT_Array', 'PV_RAW = DEDT_01.Out'] }],
  ...extra,
});

interface Setup {
  aois: AOIDef[];
  tags?: TagDef[];
  programTags?: TagDef[];
  rungs?: string[];
  dataTypes?: UDTDef[];
}

const project = (s: Setup): ProjectDef =>
  ladderProject({ addOnInstructions: s.aois, tags: s.tags, programTags: s.programTags, rungs: s.rungs ?? ['NOP ;'], dataTypes: s.dataTypes });

const errors = (s: Setup) => new Controller().verify(project(s)).errors;
const messages = (s: Setup) =>
  errors(s)
    .map((e) => e.message)
    .join('\n');

describe('Add-On Instruction definitions: verify', () => {
  it('valid definitions verify and download', () => {
    const p = project({ aois: [model('DT1'), model('FirstOrder'), model('MultiCapa')], tags: [dint('Plain')] });
    const c = new Controller();
    const v = c.verify(p);
    expect(v.errors).toEqual([]);
    expect(v.warnings).toEqual([]);
    expect(c.download(p).ok).toBe(true);
  });

  it('accepts BOOL / INT / DINT / REAL, REAL arrays, built-in structures and the function block types', () => {
    expect(AOI_BLOCK_TYPES).toEqual(['DEADTIME', 'SCALE', 'LEAD_LAG']);
    expect(messages({ aois: [model('A1', { localTags: [{ name: 'L', dataType: 'scale' }, { name: 'Arr', dataType: 'REAL', dims: [10, 2] }] })] })).toBe('');
  });

  it('accepts user data types and other AOIs as member types', () => {
    const udt: UDTDef = { name: 'Recipe', members: [{ name: 'Speed', dataType: 'REAL' }] };
    expect(messages({ dataTypes: [udt], aois: [model('Inner'), model('Outer', { localTags: [{ name: 'R', dataType: 'Recipe' }, { name: 'Sub', dataType: 'Inner' }] })] })).toBe('');
  });

  it('the function block types are not general data types', () => {
    expect(messages({ aois: [model('DT1')], tags: [{ name: 'Dead', dataType: 'DEADTIME' }] })).toMatch(/Undefined data type 'DEADTIME'/);
  });

  it('duplicate AOI names (case-insensitive)', () => {
    const e = errors({ aois: [model('DT1'), model('dt1')] });
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ severity: 'error', aoi: 'dt1', message: "Duplicate Add-On Instruction 'dt1'" });
  });

  it('invalid AOI names', () => {
    expect(messages({ aois: [model('2Fast')] })).toMatch(/Add-On Instruction name '2Fast' contains invalid characters/);
    expect(messages({ aois: [model('Bad__Name')] })).toMatch(/consecutive underscores/);
    expect(messages({ aois: [model('')] })).toMatch(/Add-On Instruction name is empty/);
  });

  it('AOI names must not clash with data types, instructions or controller tags', () => {
    expect(messages({ aois: [model('TIMER')] })).toMatch(/Add-On Instruction 'TIMER' has the same name as the built-in data type TIMER/);
    expect(messages({ aois: [model('Dint')] })).toMatch(/Add-On Instruction 'Dint' has the same name as the built-in data type DINT/);
    expect(messages({ aois: [model('Scale')] })).toMatch(/Add-On Instruction 'Scale' has the same name as the built-in function block type SCALE/);
    expect(messages({ aois: [model('Recipe')], dataTypes: [{ name: 'RECIPE', members: [{ name: 'A', dataType: 'DINT' }] }] })).toMatch(
      /Add-On Instruction 'Recipe' has the same name as data type 'RECIPE'/,
    );
    expect(messages({ aois: [model('Ton')] })).toMatch(/Add-On Instruction 'Ton' has the same name as the instruction TON/);
    expect(messages({ aois: [model('MOV')] })).toMatch(/same name as the instruction MOV/);
    expect(messages({ aois: [model('Model')], tags: [dint('MODEL')] })).toMatch(/Add-On Instruction 'Model' has the same name as controller tag 'MODEL'/);
    // program tags may share the name
    expect(messages({ aois: [model('Model')], programTags: [dint('Model')] })).toBe('');
  });

  it('duplicate parameter or local tag names inside an AOI', () => {
    const dupParam = model('A1');
    dupParam.parameters.push({ name: 'co_raw', dataType: 'INT', usage: 'Input' });
    expect(messages({ aois: [dupParam] })).toMatch(/Add-On Instruction 'A1': duplicate parameter or local tag name 'co_raw'/);
    const dupLocal = model('A2');
    dupLocal.localTags.push({ name: 'SCL_01', dataType: 'SCALE' });
    expect(messages({ aois: [dupLocal] })).toMatch(/Add-On Instruction 'A2': duplicate parameter or local tag name 'SCL_01'/);
    const clash = model('A3');
    clash.localTags.push({ name: 'PV_RAW', dataType: 'INT' });
    expect(messages({ aois: [clash] })).toMatch(/Add-On Instruction 'A3': duplicate parameter or local tag name 'PV_RAW'/);
  });

  it('unknown parameter and local tag data types', () => {
    const a = model('A1');
    a.parameters.push({ name: 'Mystery', dataType: 'WIDGET', usage: 'Input' });
    a.localTags.push({ name: 'Gizmo', dataType: 'GADGET' });
    const m = messages({ aois: [a] });
    expect(m).toMatch(/Add-On Instruction 'A1': parameter 'Mystery' has unknown data type 'WIDGET'/);
    expect(m).toMatch(/Add-On Instruction 'A1': local tag 'Gizmo' has unknown data type 'GADGET'/);
    // I/O module types are not usable in AOIs
    const b = model('B1', { localTags: [{ name: 'Img', dataType: 'LX:IQ16:I:0' }] });
    expect(
      new Controller()
        .verify(ladderProject({ modules: [{ slot: 1, catalog: 'LX-IQ16' }], addOnInstructions: [b], rungs: ['NOP ;'] }))
        .errors.map((e) => e.message)
        .join('\n'),
    ).toMatch(/local tag 'Img' has unknown data type 'LX:IQ16:I:0'/);
  });

  it('invalid member names, usage, dimensions and routines', () => {
    const a = model('A1');
    a.parameters.push({ name: 'Bad Name', dataType: 'BOOL', usage: 'Input' });
    a.parameters.push({ name: 'Dir', dataType: 'BOOL', usage: 'Both' as never });
    a.localTags.push({ name: 'Arr', dataType: 'REAL', dims: [0] });
    a.routines.push({ name: 'Logic', type: 'ST', text: 'x := 1;' });
    a.routines.push({ name: 'Chart', type: 'SFC' as never });
    const m = messages({ aois: [a] });
    expect(m).toMatch(/Add-On Instruction 'A1': parameter name 'Bad Name' contains invalid characters/);
    expect(m).toMatch(/parameter 'Dir' has invalid usage 'Both'/);
    expect(m).toMatch(/local tag 'Arr' has invalid array dimensions/);
    expect(m).toMatch(/Add-On Instruction 'A1': duplicate routine 'Logic'/);
    expect(m).toMatch(/routine 'Chart' has invalid type 'SFC'/);
  });

  it('external access: Read/Write, Read Only or None; anything else is an error', () => {
    expect(AOI_EXTERNAL_ACCESS).toEqual(['Read/Write', 'Read Only', 'None']);
    const ok = model('A1');
    ok.parameters[0].externalAccess = 'Read Only';
    ok.parameters[2].externalAccess = 'Read/Write';
    ok.localTags[0].externalAccess = 'None';
    expect(messages({ aois: [ok] })).toBe('');

    const bad = model('A2');
    bad.parameters[2].externalAccess = 'ReadWrite' as AOIExternalAccess;
    bad.parameters[3].externalAccess = 'read only' as AOIExternalAccess;
    bad.localTags[1].externalAccess = 1 as unknown as AOIExternalAccess;
    const e = errors({ aois: [bad] });
    expect(e.map((x) => x.message)).toEqual([
      "Add-On Instruction 'A2': parameter 'CO_RAW' has invalid external access 'ReadWrite' ('Read/Write', 'Read Only', 'None')",
      "Add-On Instruction 'A2': parameter 'PV_RAW' has invalid external access 'read only' ('Read/Write', 'Read Only', 'None')",
      "Add-On Instruction 'A2': local tag 'DEDT_01' has invalid external access '1' ('Read/Write', 'Read Only', 'None')",
    ]);
    expect(e.every((x) => x.severity === 'error' && x.aoi === 'A2')).toBe(true);
    expect(new Controller().download(project({ aois: [bad] })).ok).toBe(false);
  });

  it('an AOI cannot contain itself', () => {
    expect(messages({ aois: [model('Loop', { localTags: [{ name: 'Me', dataType: 'Loop' }] })] })).toMatch(/local tag 'Me' cannot use the Add-On Instruction itself/);
    const m = messages({
      aois: [model('Ping', { localTags: [{ name: 'P', dataType: 'Pong' }] }), model('Pong', { localTags: [{ name: 'Q', dataType: 'Ping' }] })],
    });
    expect(m).toMatch(/Add-On Instruction 'Ping' contains itself \(Ping -> Pong -> Ping\)/);
  });

  it('AOI errors carry the AOI name', () => {
    const e = errors({ aois: [model('A1', { localTags: [{ name: 'X', dataType: 'NOPE' }] })] });
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ severity: 'error', aoi: 'A1' });
  });
});

describe('Add-On Instructions are not executed', () => {
  it('using an AOI as an instruction in a rung is a clear verify error', () => {
    expect(aoiNotExecutableMessage('DT1')).toBe("Add-On Instruction 'DT1' cannot be executed in LogixSim");
    const e = errors({ aois: [model('DT1')], tags: [dint('CO'), dint('PV')], rungs: ['NOP ;', 'DT1(Model,CO,PV) ;'] });
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ message: "Rung 1: Add-On Instruction 'DT1' cannot be executed in LogixSim", program: 'MainProgram', routine: 'MainRoutine', rung: 1 });
    // the AOI's declared name is reported whatever the case in the rung
    expect(messages({ aois: [model('FirstOrder')], rungs: ['XIC S:FS firstorder(M,1,2) ;'] })).toMatch(/Add-On Instruction 'FirstOrder' cannot be executed in LogixSim/);
    // without a definition it is an ordinary unknown instruction
    expect(messages({ aois: [], rungs: ['DT1(Model,CO,PV) ;'] })).toMatch(/Unknown instruction 'DT1'/);
  });

  it('using an AOI as a tag data type is a clear verify error', () => {
    const e = errors({ aois: [model('DT1')], tags: [{ name: 'Model', dataType: 'DT1' }], programTags: [{ name: 'Local_Model', dataType: 'dt1', dims: [2] }] });
    expect(e.map((x) => x.message)).toEqual([
      "Tag 'Model' (Controller): data type 'DT1' is an Add-On Instruction. Add-On Instruction 'DT1' cannot be executed in LogixSim",
      "Tag 'Local_Model' (MainProgram): data type 'dt1' is an Add-On Instruction. Add-On Instruction 'DT1' cannot be executed in LogixSim",
    ]);
    expect(e[0]).toMatchObject({ scope: 'Controller', tag: 'Model' });
  });

  it('using an AOI as a user data type member is a clear verify error', () => {
    const m = messages({ aois: [model('DT1')], dataTypes: [{ name: 'Plant', members: [{ name: 'Loop1', dataType: 'DT1' }] }] });
    expect(m).toMatch(/Data type 'Plant': member 'Loop1' has the Add-On Instruction 'DT1' as its data type\. Add-On Instruction 'DT1' cannot be executed in LogixSim/);
    expect(m).not.toMatch(/unknown data type/);
  });

  it('addOnInstructionNames maps lower-case keys to the declared names', () => {
    expect([...addOnInstructionNames({ addOnInstructions: [model('DT1'), model('FirstOrder'), model('dt1')] })]).toEqual([
      ['dt1', 'DT1'],
      ['firstorder', 'FirstOrder'],
    ]);
    expect(addOnInstructionNames({}).size).toBe(0);
  });
});

describe('Add-On Instructions: download / upload', () => {
  it('upload gives back addOnInstructions unchanged', () => {
    const aois = [model('DT1'), model('FirstOrder', { revision: undefined, description: undefined })];
    const p = project({ aois, tags: [timer('T1')], rungs: ['TON T1 1000 0 ;'] });
    const before = structuredClone(p);
    const c = new Controller();
    expect(c.verify(p).errors).toEqual([]);
    expect(c.download(p).ok).toBe(true);
    // neither verify nor download changes the caller's project
    expect(p).toEqual(before);
    const up = c.upload()!;
    expect(up.addOnInstructions).toEqual(aois);
    expect(c.project!.addOnInstructions).toEqual(aois);
    // the upload is a copy
    up.addOnInstructions![0].localTags.length = 0;
    expect(c.upload()!.addOnInstructions).toEqual(aois);
    // running does not touch them
    expect(c.setMode('RUN')).toBeNull();
    c.advance(100);
    expect(c.upload()!.addOnInstructions).toEqual(aois);
  });

  it('external access survives download and upload', () => {
    const a = model('DT1');
    a.parameters.forEach((p, i) => (p.externalAccess = AOI_EXTERNAL_ACCESS[i % 3]));
    a.localTags.forEach((l) => (l.externalAccess = 'None'));
    const c = new Controller();
    expect(c.download(project({ aois: [a] })).ok).toBe(true);
    const up = c.upload()!.addOnInstructions![0];
    expect(up).toEqual(a);
    expect(up.parameters.map((p) => p.externalAccess)).toEqual(['Read/Write', 'Read Only', 'None', 'Read/Write', 'Read Only']);
  });

  it('a project without AOIs uploads without the key', () => {
    const c = new Controller();
    expect(c.download(ladderProject({ rungs: ['NOP ;'] })).ok).toBe(true);
    expect('addOnInstructions' in c.upload()!).toBe(false);
  });

  it('a project with AOI errors cannot be downloaded', () => {
    const c = new Controller();
    const r = c.download(project({ aois: [model('DT1'), model('DT1')] }));
    expect(r.ok).toBe(false);
    expect(c.project).toBeNull();
  });
});
