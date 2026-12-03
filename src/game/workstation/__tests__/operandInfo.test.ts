import { describe, expect, it } from 'vitest';
import { ladderProject, parseRung, type LadderInstr } from '../../../plc';
import { baseName, boxInfo, childPaths, describeOperand, findTag, fmtScan, formatValue, isTagOperand, parseValueInput, symbolTrue, typeText } from '../operandInfo';

const project = (() => {
  const p = ladderProject({
    modules: [
      { slot: 1, catalog: 'LX-IQ16', description: 'Rig inputs' },
      { slot: 2, catalog: 'LX-OB16', description: 'Rig outputs' },
    ],
    tags: [
      { name: 'Start_PB', dataType: 'BOOL', alias: 'Local:1:I.Data.6', description: 'Start pushbutton (N/O)' },
      { name: 'Sort_Tmr', dataType: 'TIMER', description: 'Sort solenoid pulse' },
      { name: 'Track', dataType: 'DINT', dims: [16], description: 'Tracking FIFO' },
      { name: 'Running', dataType: 'BOOL' },
    ],
    programTags: [{ name: 'Local_Bit', dataType: 'BOOL', description: 'Program scoped bit' }],
    rungs: [],
  });
  return p;
})();

const instr = (text: string) => parseRung(text).elements[0] as LadderInstr;

describe('describeOperand', () => {
  it('returns the tag description and the alias target', () => {
    expect(describeOperand(project, 'MainProgram', 'Start_PB')).toEqual({ description: 'Start pushbutton (N/O)', alias: 'Local:1:I.Data.6' });
    expect(describeOperand(project, 'MainProgram', 'start_pb').description).toBe('Start pushbutton (N/O)');
  });

  it('uses the base tag description for members and elements', () => {
    expect(describeOperand(project, 'MainProgram', 'Sort_Tmr.DN')).toEqual({ description: 'Sort solenoid pulse', alias: undefined });
    expect(describeOperand(project, 'MainProgram', 'Track[3]').description).toBe('Tracking FIFO');
  });

  it('finds program-scope tags first', () => {
    expect(describeOperand(project, 'MainProgram', 'Local_Bit').description).toBe('Program scoped bit');
    expect(describeOperand(project, null, 'Local_Bit').description).toBeUndefined();
  });

  it('describes raw I/O addresses through their alias tag, else the module', () => {
    expect(describeOperand(project, 'MainProgram', 'Local:1:I.Data.6').description).toBe('Start pushbutton (N/O)');
    expect(describeOperand(project, 'MainProgram', 'Local:2:O.Data.4').description).toBe('Rig outputs');
  });

  it('ignores literals, missing operands and expressions', () => {
    expect(describeOperand(project, 'MainProgram', '5000')).toEqual({});
    expect(describeOperand(project, 'MainProgram', '?')).toEqual({});
    expect(describeOperand(project, 'MainProgram', 'A + B')).toEqual({});
    expect(describeOperand(project, 'MainProgram', 'S:FS').description).toBe('First scan');
  });

  it('has no description for tags without one', () => {
    expect(describeOperand(project, null, 'Running').description).toBeUndefined();
    expect(describeOperand(project, null, 'Nope').description).toBeUndefined();
  });
});

describe('tag helpers', () => {
  it('finds tags case-insensitively', () => {
    expect(findTag(project, null, 'TRACK')?.tag.name).toBe('Track');
    expect(findTag(project, 'MainProgram', 'local_bit')?.scope).toBe('MainProgram');
  });
  it('splits base names', () => {
    expect(baseName('Sort_Tmr.DN')).toBe('Sort_Tmr');
    expect(baseName('Track[Idx].3')).toBe('Track');
    expect(baseName('Local:1:I.Data.3')).toBe('Local:1:I');
  });
  it('recognizes tag operands', () => {
    expect(isTagOperand('Track[3]')).toBe(true);
    expect(isTagOperand('Local:1:I.Data.3')).toBe(true);
    expect(isTagOperand('12.5')).toBe(false);
    expect(isTagOperand('?')).toBe(false);
    expect(isTagOperand('A*2')).toBe(false);
  });
  it('lists structure members and array elements', () => {
    expect(childPaths(project, 'Sort_Tmr', 'TIMER').map((c) => c.path)).toEqual(['Sort_Tmr.PRE', 'Sort_Tmr.ACC', 'Sort_Tmr.EN', 'Sort_Tmr.TT', 'Sort_Tmr.DN']);
    expect(childPaths(project, 'Track', 'DINT', [16]).length).toBe(16);
    expect(childPaths(project, 'M', 'DINT', [2, 3]).map((c) => c.path)).toEqual(['M[0,0]', 'M[0,1]', 'M[0,2]', 'M[1,0]', 'M[1,1]', 'M[1,2]']);
    expect(childPaths(project, 'Big', 'DINT', [500], 64).length).toBe(64);
    expect(typeText({ dataType: 'DINT', dims: [16] })).toBe('DINT[16]');
  });
});

describe('boxInfo', () => {
  it('maps timer preset/accum to live members', () => {
    const b = boxInfo(instr('TON Sort_Tmr 300 0 ;'));
    expect(b.title).toBe('Timer On Delay');
    expect(b.rows).toEqual([
      { label: 'Timer', text: 'Sort_Tmr' },
      { label: 'Preset', text: '300', live: 'Sort_Tmr.PRE', inPlace: true },
      { label: 'Accum', text: '0', live: 'Sort_Tmr.ACC', inPlace: true },
    ]);
    expect(b.bits.map((x) => x.name)).toEqual(['EN', 'TT', 'DN']);
    expect(b.describe).toBe('Sort_Tmr');
  });

  it('shows live source and dest values', () => {
    const b = boxInfo(instr('MOV Gauge_Head Gauge_mm ;'));
    expect(b.rows.map((r) => r.live)).toEqual(['Gauge_Head', 'Gauge_mm']);
    const c = boxInfo(instr('GRT Count.ACC 0 ;'));
    expect(c.rows.map((r) => r.live)).toEqual(['Count.ACC', undefined]);
    expect(c.bits).toEqual([]);
  });

  it('handles counters and FIFOs', () => {
    expect(boxInfo(instr('CTU C1 5 0 ;')).bits.map((x) => x.path)).toEqual(['C1.CU', 'C1.DN']);
    const f = boxInfo(instr('FFU Track[0] Out Ctl 16 0 ;'));
    expect(f.rows.map((r) => r.live)).toEqual(['Track[0]', 'Out', undefined, 'Ctl.LEN', 'Ctl.POS']);
    expect(f.bits.map((x) => x.name)).toEqual(['EU', 'DN', 'EM']);
  });

  it('labels unknown instructions', () => {
    const b = boxInfo(instr('FOO A B ;'));
    expect(b.known).toBe(false);
    expect(b.rows.length).toBe(2);
  });

  it('uses the last operand name for variadic operands', () => {
    const b = boxInfo(instr('JSR(Sub,1,In1,Ret1);'));
    expect(b.rows.map((r) => r.label)).toEqual(['Routine Name', 'Input Par Count', 'Input Par / Return Par', 'Input Par / Return Par']);
  });
});

describe('values', () => {
  it('formats values', () => {
    expect(formatValue(5)).toBe('5');
    expect(formatValue(30, 'REAL')).toBe('30.0');
    expect(formatValue(32.123456789)).toBe('32.12346');
    expect(formatValue(undefined)).toBe('??');
  });
  it('formats scan times', () => {
    expect(fmtScan(0)).toBe('< 0.1 ms');
    expect(fmtScan(42.4)).toBe('42 µs');
    expect(fmtScan(2100)).toBe('2.10 ms');
  });
  it('parses typed values', () => {
    expect(parseValueInput('12')).toBe(12);
    expect(parseValueInput('-3.5')).toBe(-3.5);
    expect(parseValueInput('16#FF')).toBe(255);
    expect(parseValueInput('2#101')).toBe(5);
    expect(parseValueInput('on')).toBe(1);
    expect(parseValueInput('abc')).toBeNull();
    expect(parseValueInput('')).toBeNull();
  });
  it('decides contact highlighting from the bit', () => {
    expect(symbolTrue('XIC', 1)).toBe(true);
    expect(symbolTrue('XIO', 1)).toBe(false);
    expect(symbolTrue('XIO', 0)).toBe(true);
    expect(symbolTrue('OTE', 0)).toBe(false);
    expect(symbolTrue('ONS', 1)).toBeNull();
    expect(symbolTrue('XIC', undefined)).toBeNull();
  });
});
