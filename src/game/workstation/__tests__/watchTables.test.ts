import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from '../../../sim/saves';
import {
  DEFAULT_WATCH,
  LEGACY_KEY_PREFIX,
  MAX_ROWS,
  MAX_TABLES,
  TABLES_KEY_PREFIX,
  activeTableIndex,
  addRow,
  addTable,
  addWatch,
  deleteTable,
  duplicateTable,
  findRow,
  getTable,
  getWatch,
  getWatchState,
  listTables,
  moveRow,
  parseWatchState,
  removeRow,
  removeWatch,
  renameTable,
  resetWatchCache,
  sanitizeWatchState,
  setActiveTable,
  setRowStyle,
  setWatch,
  subscribeWatch,
  uniqueTableName,
  validateTableName,
} from '../watch';

let store: ReturnType<typeof memoryStorage>;
beforeEach(() => {
  store = memoryStorage();
  vi.stubGlobal('localStorage', store);
  resetWatchCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetWatchCache();
});

const stored = (bayId: string) => JSON.parse(store.data[TABLES_KEY_PREFIX + bayId]);
const paths = (bayId: string, table?: number) => getTable(bayId, table)!.rows.map((r) => r.path);

describe('loading and migration', () => {
  it('a bay with nothing stored starts with its default list as "Watch 1"', () => {
    const s = getWatchState('bay2');
    expect(s).toEqual({ active: 0, tables: [{ name: 'Watch 1', rows: DEFAULT_WATCH.bytronic.map((path) => ({ path })) }] });
    expect(getWatch('bay2')).toEqual(DEFAULT_WATCH.bytronic);
    // an unknown bay starts empty
    expect(getWatch('nowhere')).toEqual([]);
  });

  it('the old single list becomes "Watch 1"; the old key is left alone', () => {
    store.data[LEGACY_KEY_PREFIX + 'bay1'] = JSON.stringify(['Running', 'T1.ACC', 5, 'running', '  ', 'Stop']);
    expect(getWatchState('bay1')).toEqual({ active: 0, tables: [{ name: 'Watch 1', rows: [{ path: 'Running' }, { path: 'T1.ACC' }, { path: 'Stop' }] }] });
    // an empty old list stays empty (no defaults)
    store.data[LEGACY_KEY_PREFIX + 'bay3'] = '[]';
    expect(getWatch('bay3')).toEqual([]);
    // the first change writes the new key
    addWatch('bay1', 'X');
    expect(stored('bay1')).toEqual({ v: 1, active: 0, tables: [{ name: 'Watch 1', rows: [{ path: 'Running' }, { path: 'T1.ACC' }, { path: 'Stop' }, { path: 'X' }] }] });
    expect(JSON.parse(store.data[LEGACY_KEY_PREFIX + 'bay1'])).toHaveLength(6);
  });

  it('stored tables win over the old list; corrupt tables fall back to the old list, then the defaults', () => {
    store.data[LEGACY_KEY_PREFIX + 'bay1'] = '["Old"]';
    store.data[TABLES_KEY_PREFIX + 'bay1'] = JSON.stringify({
      v: 1,
      active: 1,
      tables: [
        { name: 'A', rows: [] },
        { name: 'B', rows: [{ path: 'New', style: 'hex' }] },
      ],
    });
    expect(getWatchState('bay1')).toEqual({
      active: 1,
      tables: [
        { name: 'A', rows: [] },
        { name: 'B', rows: [{ path: 'New', style: 'hex' }] },
      ],
    });
    expect(getWatch('bay1')).toEqual(['New']);

    expect(parseWatchState('{not json', '["Old"]', ['D'])).toEqual({ active: 0, tables: [{ name: 'Watch 1', rows: [{ path: 'Old' }] }] });
    expect(parseWatchState('{"tables": 5}', '{"x":1}', ['D'])).toEqual({ active: 0, tables: [{ name: 'Watch 1', rows: [{ path: 'D' }] }] });
    expect(parseWatchState('null', null, ['D'])).toEqual({ active: 0, tables: [{ name: 'Watch 1', rows: [{ path: 'D' }] }] });
    expect(parseWatchState('{"tables": []}', 'oops', [])).toEqual({ active: 0, tables: [{ name: 'Watch 1', rows: [] }] });
  });

  it('validates whatever is loaded', () => {
    const s = sanitizeWatchState({
      active: 3,
      tables: [
        null,
        'x',
        [1, 2],
        { name: '  Main  ', rows: ['A', { path: 'B', style: 'binary' }, { path: 'b' }, { path: 7 }, { path: 'C', style: 'roman' }, null, { path: ' \n ' }, { path: 'x'.repeat(300) }] },
        { name: 'main', rows: 'nope' },
        { name: '', rows: [] },
        { name: 42 },
        { rows: [{ path: 'Z', style: 'ascii' }] },
      ],
    })!;
    expect(s.tables.map((t) => t.name)).toEqual(['Main', 'main 2', 'Watch 1', 'Watch 2', 'Watch 3']);
    expect(s.tables[0].rows).toEqual([{ path: 'A' }, { path: 'B', style: 'binary' }, { path: 'C' }]);
    expect(s.tables[1].rows).toEqual([]);
    expect(s.tables[4].rows).toEqual([{ path: 'Z', style: 'ascii' }]);
    // active pointed at the stored index 3 = the first valid table
    expect(s.active).toBe(0);
    expect(sanitizeWatchState({ active: 7, tables: [{ name: 'A' }, { name: 'B' }] })!.active).toBe(0);
    expect(sanitizeWatchState({ active: 1, tables: [{ name: 'A' }, { name: 'B' }] })!.active).toBe(1);
    expect(sanitizeWatchState({ active: 'b', tables: [{ name: 'A' }, { name: 'B' }] })!.active).toBe(1);
    expect(sanitizeWatchState({ active: 1.5, tables: [{ name: 'A' }, { name: 'B' }] })!.active).toBe(0);
    expect(sanitizeWatchState({ tables: [] })).toBeNull();
    expect(sanitizeWatchState('x')).toBeNull();
    // limits
    const many = sanitizeWatchState({ tables: Array.from({ length: 30 }, (_, i) => ({ name: `T${i}`, rows: Array.from({ length: MAX_ROWS + 5 }, (_, j) => `P${j}`) })) })!;
    expect(many.tables).toHaveLength(MAX_TABLES);
    expect(many.tables[0].rows).toHaveLength(MAX_ROWS);
  });

  it('never throws when storage is missing or broken', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    });
    resetWatchCache();
    expect(getWatch('bay1')).toEqual(DEFAULT_WATCH.threeMotor);
    expect(addWatch('bay1', 'X')).toBe(true);
    expect(getWatch('bay1')).toContain('X');
  });
});

describe('tables', () => {
  it('add, rename, duplicate, activate and delete', () => {
    setWatch('b', ['A', 'B']);
    setRowStyle('b', 1, 'hex');
    expect(addTable('b')).toBeNull();
    expect(listTables('b')).toEqual(['Watch 1', 'Watch 2']);
    expect(activeTableIndex('b')).toBe(1);
    expect(getWatch('b')).toEqual([]);
    expect(addTable('b', 'watch 1')).toMatch(/already a table named/);
    expect(addTable('b', '   ')).toMatch(/empty/);
    expect(addTable('b', ' Motors ')).toBeNull();
    expect(listTables('b')).toEqual(['Watch 1', 'Watch 2', 'Motors']);

    expect(renameTable('b', 0, 'motors')).toMatch(/already/);
    expect(renameTable('b', 0, 'x'.repeat(41))).toMatch(/longer/);
    expect(renameTable('b', 9, 'Q')).toBe('No such table');
    expect(renameTable('b', 2, 'MOTORS')).toBeNull(); // its own name in another case
    expect(renameTable('b', 0, ' Sorting ')).toBeNull();
    expect(listTables('b')).toEqual(['Sorting', 'Watch 2', 'MOTORS']);

    expect(duplicateTable('b', 0)).toBeNull();
    expect(listTables('b')).toEqual(['Sorting', 'Sorting copy', 'Watch 2', 'MOTORS']);
    expect(activeTableIndex('b')).toBe(1);
    expect(getTable('b')!.rows).toEqual([{ path: 'A' }, { path: 'B', style: 'hex' }]);
    expect(duplicateTable('b', 0)).toBeNull();
    expect(listTables('b')[1]).toBe('Sorting copy 2');
    // the copy is independent
    addWatch('b', 'C');
    expect(paths('b', 0)).toEqual(['A', 'B']);

    setActiveTable('b', 3);
    expect(listTables('b')[activeTableIndex('b')]).toBe('Watch 2');
    setActiveTable('b', 99);
    expect(activeTableIndex('b')).toBe(3);
    // deleting a table before the active one keeps the same table active
    deleteTable('b', 0);
    expect(listTables('b')[activeTableIndex('b')]).toBe('Watch 2');
    // deleting the active (last) table activates its neighbour
    setActiveTable('b', 3);
    deleteTable('b', 3);
    expect(listTables('b')).toEqual(['Sorting copy 2', 'Sorting copy', 'Watch 2']);
    expect(activeTableIndex('b')).toBe(2);
    deleteTable('b', 0);
    deleteTable('b', 0);
    // the last table is replaced by an empty one
    deleteTable('b', 0);
    expect(getWatchState('b')).toEqual({ active: 0, tables: [{ name: 'Watch 1', rows: [] }] });
    // persisted
    resetWatchCache();
    expect(getWatchState('b')).toEqual({ active: 0, tables: [{ name: 'Watch 1', rows: [] }] });
  });

  it('caps the number of tables', () => {
    for (let i = 1; i < MAX_TABLES; i++) expect(addTable('cap')).toBeNull();
    expect(listTables('cap')).toHaveLength(MAX_TABLES);
    expect(addTable('cap')).toMatch(/At most/);
    expect(duplicateTable('cap', 0)).toMatch(/At most/);
  });

  it('names', () => {
    expect(uniqueTableName(['Watch 1', 'watch 2'], 'Watch', true)).toBe('Watch 3');
    expect(uniqueTableName(['A'], 'B')).toBe('B');
    expect(uniqueTableName(['A', 'a 2'], 'A')).toBe('A 3');
    expect(validateTableName('ok', ['OK'])).toMatch(/already/);
    expect(validateTableName('a\tb', [])).toMatch(/control/);
  });
});

describe('rows', () => {
  it('add (no duplicates), insert, move, style, remove; per table', () => {
    setWatch('r', []);
    expect(addRow('r', 'A')).toBe(true);
    expect(addRow('r', ' a ')).toBe(false);
    expect(addRow('r', '')).toBe(false);
    expect(addRow('r', 'B', { at: 0, style: 'binary' })).toBe(true);
    expect(addRow('r', 'C', { at: 99 })).toBe(true);
    expect(addRow('r', 'D', { at: 1, style: 'nonsense' as never })).toBe(true);
    expect(getTable('r')!.rows).toEqual([{ path: 'B', style: 'binary' }, { path: 'D' }, { path: 'A' }, { path: 'C' }]);
    expect(findRow('r', 'c')).toBe(3);
    expect(findRow('r', 'zz')).toBe(-1);

    moveRow('r', 3, 0);
    expect(paths('r')).toEqual(['C', 'B', 'D', 'A']);
    moveRow('r', 0, 99);
    expect(paths('r')).toEqual(['B', 'D', 'A', 'C']);
    moveRow('r', 9, 0);
    expect(paths('r')).toEqual(['B', 'D', 'A', 'C']);

    setRowStyle('r', 2, 'ascii');
    setRowStyle('r', 0, undefined);
    setRowStyle('r', 7, 'hex');
    expect(getTable('r')!.rows).toEqual([{ path: 'B' }, { path: 'D' }, { path: 'A', style: 'ascii' }, { path: 'C' }]);

    removeRow('r', 1);
    removeRow('r', 10);
    expect(paths('r')).toEqual(['B', 'A', 'C']);

    // another table, addressed by index without activating it
    addTable('r', 'Other');
    setActiveTable('r', 0);
    expect(addRow('r', 'A', { table: 1 })).toBe(true);
    expect(addRow('r', 'X', { table: 5 })).toBe(false);
    moveRow('r', 0, 1, 1);
    expect(paths('r', 1)).toEqual(['A']);
    expect(paths('r')).toEqual(['B', 'A', 'C']);
  });

  it('a full table refuses more rows', () => {
    setWatch(
      'full',
      Array.from({ length: MAX_ROWS }, (_, i) => `P${i}`),
    );
    expect(getWatch('full')).toHaveLength(MAX_ROWS);
    expect(addRow('full', 'One_More')).toBe(false);
  });
});

describe('the single-list functions work on the active table', () => {
  it('getWatch / setWatch / addWatch / removeWatch', () => {
    setWatch('L', [' A ', 'B', '', 'a', 'C']);
    expect(getWatch('L')).toEqual(['A', 'B', 'C']);
    setRowStyle('L', 1, 'hex');
    // rows that stay keep their style
    setWatch('L', ['C', 'b']);
    expect(getTable('L')!.rows).toEqual([{ path: 'C' }, { path: 'b', style: 'hex' }]);
    addTable('L', 'Second');
    expect(getWatch('L')).toEqual([]);
    expect(addWatch('L', 'Z')).toBe(true);
    expect(addWatch('L', 'z')).toBe(false);
    removeWatch('L', 'Z');
    expect(getWatch('L')).toEqual([]);
    setActiveTable('L', 0);
    removeWatch('L', 'B');
    expect(getWatch('L')).toEqual(['C']);
  });
});

describe('change subscription', () => {
  it('tells listeners which bay changed; states are new objects after a change', () => {
    const seen: string[] = [];
    const off = subscribeWatch((id) => seen.push(id));
    const before = getWatchState('s1');
    addWatch('s1', 'A');
    expect(getWatchState('s1')).not.toBe(before);
    const same = getWatchState('s1');
    addWatch('s1', 'A'); // no change: no event, same object
    expect(getWatchState('s1')).toBe(same);
    setActiveTable('s1', 0); // already active: no event
    addTable('s2');
    off();
    addWatch('s1', 'B');
    expect(seen).toEqual(['s1', 's2']);
  });
});
