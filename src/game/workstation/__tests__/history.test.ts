import { describe, expect, it } from 'vitest';
import { Bay } from '../../../sim/bay';
import { MACHINES } from '../../../sim/machines';
import { EditHistory, applyEdit, bayHistory, historyState, redoEdit, undoEdit } from '../history';
import { addTag } from '../projectEdit';

describe('EditHistory', () => {
  it('undoes and redoes in order', () => {
    const h = new EditHistory<string>();
    expect(h.canUndo).toBe(false);
    h.record('a', 'b');
    h.record('b', 'c');
    expect(h.undo('c')).toBe('b');
    expect(h.undo('b')).toBe('a');
    expect(h.undo('a')).toBeNull();
    expect(h.redo('a')).toBe('b');
    expect(h.redo('b')).toBe('c');
    expect(h.redo('c')).toBeNull();
  });

  it('a new edit after an undo drops the redo steps', () => {
    const h = new EditHistory<string>();
    h.record('a', 'b');
    h.record('b', 'c');
    expect(h.undo('c')).toBe('b');
    h.record('b', 'x');
    expect(h.canRedo).toBe(false);
    expect(h.undo('x')).toBe('b');
    expect(h.undo('b')).toBe('a');
  });

  it('keeps at most `cap` steps (the oldest go first)', () => {
    const h = new EditHistory<number>({ cap: 200 });
    for (let i = 0; i < 250; i++) h.record(i, i + 1);
    expect(h.past.length).toBe(200);
    let cur = 250;
    let n = 0;
    for (let v = h.undo(cur); v !== null; v = h.undo(cur)) {
      cur = v;
      n++;
    }
    expect(n).toBe(200);
    expect(cur).toBe(50);
  });

  it('merges rapid edits of the same group into one step', () => {
    const h = new EditHistory<string>({ groupMs: 1000 });
    h.record('a', 'ab', 'desc', 0);
    h.record('ab', 'abc', 'desc', 400);
    h.record('abc', 'abcd', 'desc', 900);
    // too late: a new step
    h.record('abcd', 'abcde', 'desc', 2500);
    // another group: a new step
    h.record('abcde', 'X', 'name', 2600);
    expect(h.undo('X')).toBe('abcde');
    expect(h.undo('abcde')).toBe('abcd');
    expect(h.undo('abcd')).toBe('a');
    expect(h.canUndo).toBe(false);
  });

  it('does not record an edit that changes nothing', () => {
    const h = new EditHistory<{ v: number }>({ equals: (a, b) => a.v === b.v });
    const a = { v: 1 };
    expect(h.record(a, { v: 1 })).toBe(false);
    expect(h.canUndo).toBe(false);
  });

  it('forgets itself when the value was replaced outside it', () => {
    const h = new EditHistory<string>();
    h.record('a', 'b');
    h.sync('opened-file');
    expect(h.canUndo).toBe(false);
    expect(h.undo('opened-file')).toBeNull();
  });

  it('an equal copy (e.g. after a download) keeps the history', () => {
    const h = new EditHistory<{ v: number }>({ equals: (a, b) => a.v === b.v });
    const a = { v: 1 };
    const b = { v: 2 };
    h.record(a, b);
    const copy = { v: 2 };
    h.sync(copy);
    expect(h.canUndo).toBe(true);
    expect(h.undo(copy)).toBe(a);
  });
});

describe('bay undo / redo', () => {
  const place = { x: 0, z: 0, rotationY: 0 };

  it('steps the editor project back and forth and keeps the download state right', () => {
    const bay = new Bay('histbay1', MACHINES.threeMotor, place);
    bay.loadDefault(true);
    expect(bay.dirty).toBe(false);
    const original = bay.project;
    const r = addTag(original, null, { name: 'Undo_Me', dataType: 'DINT' });
    expect(r.error).toBeUndefined();
    applyEdit(bay, r.project!);
    expect(bay.dirty).toBe(true);
    expect(historyState(bay)).toEqual({ canUndo: true, canRedo: false });

    expect(undoEdit(bay)).toBe(true);
    expect(bay.project).toBe(original);
    // back to what the controller runs: in sync again
    expect(bay.dirty).toBe(false);
    expect(historyState(bay)).toEqual({ canUndo: false, canRedo: true });

    expect(redoEdit(bay)).toBe(true);
    expect((bay.project.tags ?? []).some((t) => t.name === 'Undo_Me')).toBe(true);
    expect(bay.dirty).toBe(true);
    expect(undoEdit(bay) && redoEdit(bay)).toBe(true);
    expect(redoEdit(bay)).toBe(false);
  });

  it('undo after a download: the older project is an edit that is not downloaded', () => {
    const bay = new Bay('histbay2', MACHINES.threeMotor, place);
    bay.loadDefault(true);
    const r = addTag(bay.project, null, { name: 'Downloaded_Tag', dataType: 'BOOL' });
    applyEdit(bay, r.project!);
    expect(bay.download(bay.project, false).ok).toBe(true);
    expect(bay.dirty).toBe(false);
    // the download replaced the project with an equal copy: still undoable
    expect(historyState(bay).canUndo).toBe(true);
    expect(undoEdit(bay)).toBe(true);
    expect((bay.project.tags ?? []).some((t) => t.name === 'Downloaded_Tag')).toBe(false);
    expect(bay.dirty).toBe(true);
  });

  it('a project replaced outside the editor (open, import, new) clears the history', () => {
    const bay = new Bay('histbay3', MACHINES.threeMotor, place);
    bay.loadDefault(true);
    applyEdit(bay, addTag(bay.project, null, { name: 'X1', dataType: 'BOOL' }).project!);
    bay.loadStarter();
    expect(historyState(bay)).toEqual({ canUndo: false, canRedo: false });
    expect(undoEdit(bay)).toBe(false);
    expect(bayHistory('histbay3').past.length).toBe(0);
  });
});
