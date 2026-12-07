import { describe, expect, it } from 'vitest';
import { Controller, ladderProject, type ProjectDef } from '../../../plc';
import { allTagPaths, childrenOf, editorDb, expandable, looksLikeTagPath, resolveIn, scopedPath, splitScope, suggestTags, watchPath } from '../watchInfo';

function project(): ProjectDef {
  const p = ladderProject({
    modules: [
      { slot: 1, catalog: 'LX-IQ16' },
      { slot: 2, catalog: 'LX-OB16' },
    ],
    dataTypes: [
      {
        name: 'Station',
        description: 'A station',
        members: [
          { name: 'Count', dataType: 'DINT', description: 'Parts done' },
          { name: 'Busy', dataType: 'BOOL' },
          { name: 'Hist', dataType: 'INT', dims: [3] },
        ],
      },
    ],
    tags: [
      { name: 'Running', dataType: 'BOOL', description: 'Line running' },
      { name: 'N', dataType: 'DINT' },
      { name: 'Ratio', dataType: 'REAL' },
      { name: 'K', dataType: 'DINT', constant: true, value: 5 },
      { name: 'T1', dataType: 'TIMER', description: 'Start delay' },
      { name: 'Arr', dataType: 'DINT', dims: [4] },
      { name: 'Grid', dataType: 'SINT', dims: [2, 3] },
      { name: 'St', dataType: 'Station' },
      { name: 'Start_PB', dataType: 'BOOL', alias: 'Local:1:I.Data.3', description: 'Start button' },
      { name: 'Lamp', dataType: 'BOOL', alias: 'Local:2:O.Data.0' },
    ],
    programTags: [{ name: 'Local_Step', dataType: 'INT', description: 'Step of the main program' }],
    rungs: ['XIC Start_PB TON T1 1000 0 ;', 'XIC T1.DN OTE Lamp ;'],
  });
  p.programs.push({
    name: 'Aux',
    mainRoutine: 'Main',
    tags: [
      { name: 'Aux_Cnt', dataType: 'COUNTER' },
      { name: 'Running', dataType: 'DINT' },
    ],
    routines: [{ name: 'Main', type: 'RLL', rungs: [] }],
  });
  p.tasks[0].programs.push('Aux');
  return p;
}

describe('scope prefixes', () => {
  it('first-program and controller tags are plain; other programs use Program:<name>.', () => {
    const p = project();
    expect(splitScope(p, ' Running ')).toEqual({ program: 'MainProgram', path: 'Running', explicit: false });
    expect(splitScope(p, 'Program:Aux.Aux_Cnt.ACC')).toEqual({ program: 'Aux', path: 'Aux_Cnt.ACC', explicit: true });
    expect(splitScope(null, 'X')).toEqual({ program: null, path: 'X', explicit: false });
    expect(scopedPath(p, null, 'T1.ACC')).toBe('T1.ACC');
    expect(scopedPath(p, 'mainprogram', 'Local_Step')).toBe('Local_Step');
    expect(scopedPath(p, 'Aux', 'Aux_Cnt.DN')).toBe('Program:Aux.Aux_Cnt.DN');
  });

  it('recognizes tag paths', () => {
    for (const ok of ['Running', 'T1.ACC', 'Local:1:I.Data.3', 'Arr[2]', 'Grid[1, 2]', 'St.Hist[0]', 'N.5', 'Program:Aux.Aux_Cnt.ACC']) expect(looksLikeTagPath(ok), ok).toBe(true);
    for (const bad of ['', '1abc', 'A B', 'A+B', 'Arr[i]', 'x'.repeat(201), 'T1.', 'hello world']) expect(looksLikeTagPath(bad), bad).toBe(false);
  });
});

describe('path resolution', () => {
  const p = project();
  const db = editorDb(p);

  it('types, members, bits, arrays, aliases and descriptions', () => {
    const acc = resolveIn(db, p, 'T1.ACC');
    expect(acc).toMatchObject({
      ok: true,
      dataType: 'DINT',
      atomic: 'DINT',
      writable: true,
      forceable: false,
      tagDescription: 'Start delay',
      memberDescription: 'Accumulated time (ms)',
      program: 'MainProgram',
      inner: 'T1.ACC',
    });
    expect(resolveIn(db, p, 't1')).toMatchObject({ ok: true, dataType: 'TIMER', atomic: undefined, dims: null });
    expect(resolveIn(db, p, 'T1').type?.kind).toBe('struct');
    expect(resolveIn(db, p, 'N.5')).toMatchObject({ ok: true, atomic: 'BOOL' });
    expect(resolveIn(db, p, 'Arr')).toMatchObject({ ok: true, dataType: 'DINT', dims: [4], atomic: undefined });
    expect(resolveIn(db, p, 'Arr[3]')).toMatchObject({ ok: true, atomic: 'DINT' });
    expect(resolveIn(db, p, 'St.Count')).toMatchObject({ ok: true, atomic: 'DINT', memberDescription: 'Parts done' });
    expect(resolveIn(db, p, 'K')).toMatchObject({ ok: true, writable: false });
    const alias = resolveIn(db, p, 'Start_PB');
    expect(alias).toMatchObject({ ok: true, atomic: 'BOOL', forceable: true, canonical: 'Local:1:I.Data.3', tagDescription: 'Start button' });
    expect(resolveIn(db, p, 'Local:2:O.Data.0')).toMatchObject({ ok: true, forceable: true });
    // program scope: plain = first program; explicit prefix = that program (its own Running shadows the controller's)
    expect(resolveIn(db, p, 'Local_Step')).toMatchObject({ ok: true, atomic: 'INT', program: 'MainProgram' });
    expect(resolveIn(db, p, 'Running')).toMatchObject({ ok: true, atomic: 'BOOL' });
    expect(resolveIn(db, p, 'Program:Aux.Running')).toMatchObject({ ok: true, atomic: 'DINT', program: 'Aux', inner: 'Running' });
    expect(resolveIn(db, p, 'Program:Aux.Aux_Cnt.DN')).toMatchObject({ ok: true, atomic: 'BOOL' });
    expect(resolveIn(db, p, 'Program:Aux.Local_Step').ok).toBe(false);
  });

  it('unknown and malformed paths are errors with a message', () => {
    for (const bad of ['Nope', 'T1.XYZ', 'Arr[9]', 'Arr.Foo', '1x', 'Program:Ghost.N', 'T1..ACC']) {
      const r = resolveIn(db, p, bad);
      expect(r.ok, bad).toBe(false);
      expect(r.error, bad).toBeTruthy();
    }
    expect(resolveIn(db, p, 'Program:Ghost.N').error).toBe("Unknown program 'Ghost'");
  });

  it('children of structures and arrays', () => {
    expect(childrenOf(resolveIn(db, p, 'T1'), 'T1').children.map((c) => c.label)).toEqual(['.PRE', '.ACC', '.EN', '.TT', '.DN']);
    expect(childrenOf(resolveIn(db, p, 'Grid'), 'Grid').children.map((c) => c.path)).toEqual(['Grid[0,0]', 'Grid[0,1]', 'Grid[0,2]', 'Grid[1,0]', 'Grid[1,1]', 'Grid[1,2]']);
    expect(childrenOf(resolveIn(db, p, 'Arr'), 'Arr', 3)).toEqual({
      children: [
        { path: 'Arr[0]', label: '[0]' },
        { path: 'Arr[1]', label: '[1]' },
        { path: 'Arr[2]', label: '[2]' },
      ],
      more: 1,
    });
    expect(childrenOf(resolveIn(db, p, 'St'), 'St').children.map((c) => c.path)).toEqual(['St.Count', 'St.Busy', 'St.Hist']);
    expect(childrenOf(resolveIn(db, p, 'Program:Aux.Aux_Cnt'), 'Program:Aux.Aux_Cnt').children[1].path).toBe('Program:Aux.Aux_Cnt.ACC');
    expect(expandable(resolveIn(db, p, 'St.Hist'))).toBe(true);
    expect(expandable(resolveIn(db, p, 'N'))).toBe(false);
    expect(expandable(resolveIn(db, p, 'Nope'))).toBe(false);
  });

  it('a broken editor project still resolves what it can', () => {
    const b = project() as unknown as Record<string, unknown>;
    (b.tags as unknown[]).push(null, { name: 'Bad Name', dataType: 'DINT' }, { name: 'Q', dataType: 'NOPE' }, 7);
    b.dataTypes = 'x';
    b.modules = [{ slot: 'a', catalog: 5 }];
    (b.programs as unknown[]).push(null, { name: 5 });
    const pd = b as unknown as ProjectDef;
    expect(() => editorDb(pd)).not.toThrow();
    expect(resolveIn(editorDb(pd), pd, 'T1.ACC').ok).toBe(true);
    expect(resolveIn(editorDb(pd), pd, 'Q').ok).toBe(false);
    expect(() => allTagPaths(pd)).not.toThrow();
  });
});

describe('watch row status', () => {
  it('offline, live, pending (not downloaded yet) and error', () => {
    const p = project();
    const c = new Controller();
    expect(watchPath(c, p, 'T1.ACC').status).toBe('offline');
    expect(watchPath(c, p, 'Nope').status).toBe('error');
    const res = c.download(p);
    expect(res.errors).toEqual([]);
    const live = watchPath(c, p, 'T1.ACC');
    expect(live.status).toBe('live');
    expect(live.description).toBe('Start delay · Accumulated time (ms)');
    expect(watchPath(c, p, 'Start_PB').description).toBe('Start button');
    // a raw I/O address shows the description of the alias tag that points at it
    expect(watchPath(c, p, 'Local:1:I.Data.3').description).toBe('Start button');
    // a tag added in the editor after the download
    const edited = structuredClone(p);
    edited.tags!.push({ name: 'Fresh', dataType: 'DINT', description: 'New tag' });
    const pending = watchPath(c, edited, 'Fresh');
    expect(pending.status).toBe('pending');
    expect(pending.description).toBe('New tag');
    const err = watchPath(c, edited, 'T1.Bogus');
    expect(err.status).toBe('error');
    expect(err.info.error).toMatch(/not a member/);
  });
});

describe('autocomplete', () => {
  const p = project();
  const all = allTagPaths(p);
  const has = (path: string) => all.some((s) => s.path === path);

  it('lists tags, members, array elements, I/O points and other programs', () => {
    for (const path of [
      'Running',
      'T1',
      'T1.ACC',
      'T1.DN',
      'Arr[0]',
      'Arr[3]',
      'Grid[1,2]',
      'St.Count',
      'St.Hist[2]',
      'Local_Step',
      'Local:1:I.Data',
      'Local:1:I.Data.0',
      'Local:1:I.Data.15',
      'Local:2:O.Data.7',
      'Program:Aux.Aux_Cnt.ACC',
      'Program:Aux.Running',
      'Start_PB',
    ])
      expect(has(path), path).toBe(true);
    expect(has('Local:1:I.Data.16')).toBe(false);
    expect(all.find((s) => s.path === 'T1.ACC')).toMatchObject({ dataType: 'DINT', depth: 1 });
    expect(all.find((s) => s.path === 'Arr')).toMatchObject({ dataType: 'DINT[4]', depth: 0 });
    expect(all.find((s) => s.path === 'Start_PB')).toMatchObject({ dataType: 'BOOL', description: 'Start button' });
    expect(all.find((s) => s.path === 'Local:1:I.Data.3')?.description).toBe('Start button');
    // the program's own tags come first, controller tags after (no duplicates)
    expect(all.filter((s) => s.path === 'Running')).toHaveLength(1);
    expect(allTagPaths(p)).toBe(all);
  });

  it('ranks prefix matches, then part matches, then the rest; tags before members', () => {
    expect(suggestTags(all, 'running').map((s) => s.path)[0]).toBe('Running');
    const acc = suggestTags(all, 'acc').map((s) => s.path);
    expect(acc).toContain('T1.ACC');
    expect(acc).toContain('Program:Aux.Aux_Cnt.ACC');
    const t = suggestTags(all, 't1').map((s) => s.path);
    expect(t.slice(0, 2)).toEqual(['T1', 'T1.PRE']);
    const data = suggestTags(all, 'data', 500).map((s) => s.path);
    expect(data.indexOf('Local:1:I.Data')).toBeLessThan(data.indexOf('Local:1:I.Data.0'));
    expect(suggestTags(all, '').every((s) => s.depth === 0)).toBe(true);
    expect(suggestTags(all, 'zzz')).toEqual([]);
    expect(suggestTags(all, 'a', 5)).toHaveLength(5);
  });
});
