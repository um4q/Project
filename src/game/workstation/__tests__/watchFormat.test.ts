import { describe, expect, it } from 'vitest';
import { defaultStyle, effectiveStyle, formatStyled, parseStyled, stylesFor } from '../watchFormat';

describe('watch display styles', () => {
  it('offers the styles that suit a type', () => {
    expect(stylesFor('BOOL')).toEqual(['decimal']);
    expect(stylesFor('real')).toEqual(['float']);
    expect(stylesFor('DINT')).toEqual(['decimal', 'hex', 'binary', 'ascii']);
    // structures and arrays: the styles of their integer members
    expect(stylesFor('TIMER')).toEqual(['decimal', 'hex', 'binary', 'ascii']);
    expect(defaultStyle('REAL')).toBe('float');
    expect(defaultStyle('INT')).toBe('decimal');
    expect(effectiveStyle('hex', 'REAL')).toBe('float');
    expect(effectiveStyle('hex', 'BOOL')).toBe('decimal');
    expect(effectiveStyle('hex', 'SINT')).toBe('hex');
    expect(effectiveStyle(undefined, 'DINT')).toBe('decimal');
  });

  it('formats in each style with the width of the type (two’s complement)', () => {
    expect(formatStyled(42, 'DINT')).toBe('42');
    expect(formatStyled(42, 'DINT', 'hex')).toBe('16#0000_002a');
    expect(formatStyled(-1, 'DINT', 'hex')).toBe('16#ffff_ffff');
    expect(formatStyled(-1, 'INT', 'hex')).toBe('16#ffff');
    expect(formatStyled(10, 'SINT', 'hex')).toBe('16#0a');
    expect(formatStyled(5, 'SINT', 'binary')).toBe('2#0000_0101');
    expect(formatStyled(-2, 'INT', 'binary')).toBe('2#1111_1111_1111_1110');
    expect(formatStyled(5, 'DINT', 'binary')).toBe('2#0000_0000_0000_0000_0000_0000_0000_0101');
    expect(formatStyled(0x41, 'DINT', 'ascii')).toBe("'$00$00$00A'");
    expect(formatStyled(0x2427, 'INT', 'ascii')).toBe("'$$$''");
    expect(formatStyled(0x4142, 'INT', 'ascii')).toBe("'AB'");
    expect(formatStyled(1.5, 'REAL')).toBe('1.5');
    expect(formatStyled(2, 'REAL', 'hex')).toBe('2.0');
    expect(formatStyled(1, 'BOOL', 'hex')).toBe('1');
    expect(formatStyled(undefined, 'DINT')).toBe('??');
  });

  it('reads typed values back in any style', () => {
    expect(parseStyled('42', 'DINT')).toBe(42);
    expect(parseStyled('16#0000_002a', 'DINT')).toBe(42);
    expect(parseStyled('16#ffff_ffff', 'DINT')).toBe(-1);
    expect(parseStyled('16#ffff', 'INT')).toBe(-1);
    expect(parseStyled('16#ffff', 'DINT')).toBe(65535);
    expect(parseStyled('2#1111_1110', 'SINT')).toBe(-2);
    expect(parseStyled('8#17', 'DINT')).toBe(15);
    expect(parseStyled('-16#10', 'DINT')).toBe(-16);
    expect(parseStyled("'AB'", 'INT')).toBe(0x4142);
    expect(parseStyled("'$00$00$00A'", 'DINT')).toBe(0x41);
    expect(parseStyled("'$$$''", 'INT')).toBe(0x2427);
    expect(parseStyled("'$FF$FF'", 'INT')).toBe(-1);
    expect(parseStyled("'ABC'", 'INT')).toBeNull();
    expect(parseStyled("'A'", 'REAL')).toBeNull();
    expect(parseStyled("'$q'", 'DINT')).toBeNull();
    expect(parseStyled('1.25', 'REAL')).toBe(1.25);
    expect(parseStyled('true', 'BOOL')).toBe(1);
    expect(parseStyled('abc', 'DINT')).toBeNull();
    // every style formats to text that reads back to the same value
    for (const [v, t] of [
      [-123456, 'DINT'],
      [32767, 'INT'],
      [-128, 'SINT'],
      [0x7e7e, 'INT'],
    ] as const)
      for (const s of ['decimal', 'hex', 'binary', 'ascii'] as const) expect(parseStyled(formatStyled(v, t, s), t), `${v} ${t} ${s}`).toBe(v);
  });
});
