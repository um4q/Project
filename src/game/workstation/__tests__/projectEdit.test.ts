import { describe, expect, it } from 'vitest';
import { Controller, ladderProject, parseRoutineText, parseRung, serializeRung, type ProjectDef } from '../../../plc';
import {
  addRoutine,
  addTag,
  blankInstruction,
  deleteRoutine,
  deleteRung,
  deleteTag,
  getRoutine,
  insertInstructionText,
  insertRung,
  moveRung,
  normalizeRungText,
  parseDims,
  routineAsText,
  setRoutineRungs,
  setRungComment,
  setRungText,
  undefinedTagFix,
  updateTag,
  validateName,
  validateProjectJson,
} from '../projectEdit';

const base = () =>
  ladderProject({
    tags: [
      { name: 'A', dataType: 'BOOL', description: 'Input A' },
      { name: 'B', dataType: 'BOOL' },
    ],
    rungs: ['XIC A OTE B ;', 'XIO A OTE B ;'],
  });
const P = 'MainProgram';
const R = 'MainRoutine';

describe('rung edits', () => {
  it('never mutates the input project', () => {
    const p = base();
    const before = JSON.stringify(p);
    setRungText(p, P, R, 0, 'XIC B OTE A ;');
    insertRung(p, P, R, 1);
    deleteRung(p, P, R, 0);
    setRungComment(p, P, R, 0, 'hello');
    addTag(p, null, { name: 'C', dataType: 'DINT' });
    expect(JSON.stringify(p)).toBe(before);
  });

  it('sets text and comments', () => {
    let p = setRungText(base(), P, R, 1, 'XIC B OTE A ;');
    expect(getRoutine(p, P, R)!.rungs[1].text).toBe('XIC B OTE A ;');
    p = setRungComment(p, P, R, 1, 'Comment  ');
    expect(getRoutine(p, P, R)!.rungs[1].comment).toBe('Comment');
    p = setRungComment(p, P, R, 1, '   ');
    expect(getRoutine(p, P, R)!.rungs[1].comment).toBeUndefined();
  });

  it('inserts, deletes and moves rungs', () => {
    const ins = insertRung(base(), P, R, 1, { text: 'XIC B OTE A ;' });
    expect(ins.index).toBe(1);
    expect(getRoutine(ins.project, P, R)!.rungs.map((r) => r.text)).toEqual(['XIC A OTE B ;', 'XIC B OTE A ;', 'XIO A OTE B ;']);
    const end = insertRung(base(), P, R, 99);
    expect(end.index).toBe(2);
    const del = deleteRung(ins.project, P, R, 0);
    expect(getRoutine(del, P, R)!.rungs.length).toBe(2);
    const mv = moveRung(ins.project, P, R, 0, 1);
    expect(mv.index).toBe(1);
    expect(getRoutine(mv.project, P, R)!.rungs[1].text).toBe('XIC A OTE B ;');
    expect(moveRung(ins.project, P, R, 0, -1).index).toBe(0);
  });

  it('replaces all rungs (routine text apply)', () => {
    const p = setRoutineRungs(base(), P, R, [{ text: 'XIC A OTE B ;', comment: 'c' }]);
    expect(getRoutine(p, P, R)!.rungs).toEqual([{ text: 'XIC A OTE B ;', comment: 'c' }]);
  });
});

describe('routines', () => {
  it('adds and deletes routines with name checks', () => {
    const r = addRoutine(base(), P, 'Sub_1');
    expect(r.error).toBeUndefined();
    expect(getRoutine(r.project!, P, 'Sub_1')!.rungs).toEqual([]);
    expect(addRoutine(r.project!, P, 'sub_1').error).toMatch(/already exists/);
    expect(addRoutine(base(), P, '1abc').error).toBeTruthy();
    expect(deleteRoutine(r.project!, P, 'MainRoutine').error).toMatch(/main routine/);
    expect(getRoutine(deleteRoutine(r.project!, P, 'Sub_1').project!, P, 'Sub_1')).toBeUndefined();
  });
});

describe('tags', () => {
  it('validates names', () => {
    expect(validateName('Good_Name1')).toBeNull();
    expect(validateName('')).toBeTruthy();
    expect(validateName('bad name')).toBeTruthy();
    expect(validateName('Bad__Name')).toBeTruthy();
    expect(validateName('x'.repeat(41))).toBeTruthy();
  });

  it('adds tags to controller and program scope', () => {
    const r = addTag(base(), null, { name: 'Count', dataType: 'COUNTER', description: ' Parts ' });
    expect(r.project!.tags!.find((t) => t.name === 'Count')).toEqual({ name: 'Count', dataType: 'COUNTER', description: 'Parts' });
    expect(addTag(r.project!, null, { name: 'count', dataType: 'DINT' }).error).toMatch(/already exists/);
    const q = addTag(base(), P, { name: 'Arr', dataType: 'DINT', dims: [8] });
    expect(q.project!.programs[0].tags!.find((t) => t.name === 'Arr')!.dims).toEqual([8]);
    // the result downloads
    const c = new Controller();
    expect(c.download(q.project!).ok).toBe(true);
  });

  it('updates and deletes tags', () => {
    let p = updateTag(base(), null, 'A', { description: 'New text' }).project!;
    expect(p.tags![0].description).toBe('New text');
    p = updateTag(p, null, 'A', { description: '' }).project!;
    expect(p.tags![0].description).toBeUndefined();
    expect(updateTag(p, null, 'A', { name: 'B' }).error).toMatch(/already exists/);
    expect(updateTag(p, null, 'Nope', { name: 'X' }).error).toMatch(/not found/);
    p = deleteTag(p, null, 'a');
    expect(p.tags!.map((t) => t.name)).toEqual(['B']);
  });

  it('parses array dimensions', () => {
    expect(parseDims('')).toEqual({});
    expect(parseDims('16')).toEqual({ dims: [16] });
    expect(parseDims('[4, 4]')).toEqual({ dims: [4, 4] });
    expect(parseDims('1,2,3,4').error).toBeTruthy();
    expect(parseDims('x').error).toBeTruthy();
    expect(parseDims('0').error).toBeTruthy();
  });
});

describe('instruction insert', () => {
  it('builds blank instructions', () => {
    expect(blankInstruction('XIC')).toBe('XIC ?');
    expect(blankInstruction('TON')).toBe('TON ? ? ?');
    expect(blankInstruction('NOP')).toBe('NOP');
    expect(blankInstruction('JSR')).toBe('JSR ? 0');
  });

  it('puts conditions before the outputs and outputs at the end', () => {
    const a = insertInstructionText('XIC A OTE B ;', 'XIO');
    expect(a.text).toBe('XIC A XIO ? OTE B ;');
    expect(a.text.slice(a.selStart, a.selEnd)).toBe('?');
    const b = insertInstructionText('XIC A OTE B ;', 'TON');
    expect(b.text).toBe('XIC A OTE B TON ? ? ? ;');
    expect(b.text.slice(b.selStart, b.selEnd)).toBe('?');
    expect(b.selStart).toBe('XIC A OTE B TON '.length);
    const c = insertInstructionText('', 'XIC');
    expect(c.text).toBe('XIC ? ;');
    expect(c.selStart).toBe(4);
    // the result parses
    expect(() => parseRung(a.text)).not.toThrow();
    // unparseable rungs get the instruction appended
    expect(insertInstructionText('XIC A [ ;', 'OTE').text).toBe('XIC A [ OTE ? ;');
  });

  it('normalizes rung text', () => {
    expect(normalizeRungText('XIC(A)OTE(B);')).toBe('XIC A OTE B ;');
    expect(normalizeRungText('XIC A [')).toBe('XIC A [');
  });
});

describe('routine text', () => {
  it('round-trips rungs, comments and empty rungs', () => {
    const rungs = [{ text: 'XIC A OTE B ;', comment: 'Line 1\nLine 2' }, { text: '' }, { text: 'XIC(B)OTE(A);' }];
    const text = routineAsText(rungs);
    expect(text).toBe('// Line 1\n// Line 2\nXIC A OTE B ;\n;\nXIC B OTE A ;');
    const back = parseRoutineText(text);
    expect(back.length).toBe(3);
    expect(back[0].comment).toBe('Line 1\nLine 2');
    expect(back[1].elements).toEqual([]);
    expect(serializeRung(back[2])).toBe('XIC B OTE A ;');
  });
});

describe('import validation', () => {
  it('accepts projects and rejects junk', () => {
    expect(validateProjectJson(base())).toBeNull();
    expect(validateProjectJson(null)).toBeTruthy();
    expect(validateProjectJson({ controller: { name: 'x' }, tasks: [], programs: [] })).toMatch(/no programs/);
    expect(validateProjectJson({ tasks: [], programs: [{}] })).toMatch(/controller/);
  });
});

describe('undefined tag quick fix', () => {
  const fixesFor = (rung: string): ReturnType<typeof undefinedTagFix>[] => {
    const p: ProjectDef = ladderProject({ tags: [{ name: 'A', dataType: 'BOOL' }], rungs: [rung] });
    const v = new Controller().verify(p);
    return v.errors.map((e) => undefinedTagFix(p, e)).filter(Boolean);
  };

  it('guesses the data type from the operand use', () => {
    expect(fixesFor('XIC Start OTE Motor ;')).toEqual([
      { name: 'Start', dataType: 'BOOL' },
      { name: 'Motor', dataType: 'BOOL' },
    ]);
    expect(fixesFor('XIC A TON Tmr 1000 0 ;')).toEqual([{ name: 'Tmr', dataType: 'TIMER' }]);
    expect(fixesFor('XIC A CTU Parts 5 0 ;')).toEqual([{ name: 'Parts', dataType: 'COUNTER' }]);
    expect(fixesFor('XIC A MOV 5 Count ;')).toEqual([{ name: 'Count', dataType: 'DINT' }]);
    expect(fixesFor('XIC Delay.DN OTE A ;')).toEqual([{ name: 'Delay', dataType: 'TIMER' }]);
    expect(fixesFor('XIC Queue.EM OTE A ;')).toEqual([{ name: 'Queue', dataType: 'CONTROL' }]);
    expect(fixesFor('XIC Word.3 OTE A ;')).toEqual([{ name: 'Word', dataType: 'DINT' }]);
    expect(fixesFor('XIC A MOV 1 Arr[20] ;')).toEqual([{ name: 'Arr', dataType: 'DINT', dims: [21] }]);
  });

  it('creating the guessed tags makes the rung verify', () => {
    let p: ProjectDef = ladderProject({ rungs: ['XIC Start TON Tmr 500 0 ;', 'XIC Tmr.DN CTU Cnt 3 0 ;', 'XIC Cnt.DN MOV 7 Result ;'] });
    const c = new Controller();
    for (const e of c.verify(p).errors) {
      const fix = undefinedTagFix(p, e);
      if (fix && !(p.tags ?? []).some((t) => t.name === fix.name)) p = addTag(p, null, fix).project!;
    }
    expect(c.verify(p).ok).toBe(true);
  });

  it('ignores other errors', () => {
    expect(undefinedTagFix(base(), { severity: 'error', message: 'Rung 0: Missing operand' })).toBeNull();
  });
});
