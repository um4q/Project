/**
 * Display styles of watch values (pure): which styles suit a data type, value
 * formatting in a style and reading a typed value back.
 *
 *  Decimal  42            (BOOL 0 / 1)
 *  Hex      16#0000_002a  (two's complement, the type's width)
 *  Binary   2#0010_1010
 *  ASCII    '$00$00$00*'  (one character per byte, high byte first; $hh for unprintable bytes)
 *  Float    REAL values
 */
import { formatValue, parseValueInput } from './operandInfo';
import type { WatchStyle } from './watch';

export const STYLE_LABEL: Record<WatchStyle, string> = {
  decimal: 'Decimal',
  hex: 'Hex',
  binary: 'Binary',
  float: 'Float',
  ascii: 'ASCII',
};

const INTEGER_STYLES: WatchStyle[] = ['decimal', 'hex', 'binary', 'ascii'];

/** Bit width of an integer type name (0 when not an integer type). */
export function intWidth(dataType: string | undefined): number {
  switch ((dataType ?? '').toUpperCase()) {
    case 'SINT':
      return 8;
    case 'INT':
      return 16;
    case 'DINT':
      return 32;
    default:
      return 0;
  }
}

/**
 * Styles a value of `dataType` can be shown in. Structures and arrays (any
 * other type name, or undefined) get the integer styles: they apply to their
 * integer members.
 */
export function stylesFor(dataType: string | undefined): WatchStyle[] {
  const t = (dataType ?? '').toUpperCase();
  if (t === 'BOOL') return ['decimal'];
  if (t === 'REAL') return ['float'];
  return INTEGER_STYLES;
}

export function defaultStyle(dataType: string | undefined): WatchStyle {
  return (dataType ?? '').toUpperCase() === 'REAL' ? 'float' : 'decimal';
}

/** The style actually used: `style` when it suits the type, else the type's default. */
export function effectiveStyle(style: WatchStyle | undefined, dataType: string | undefined): WatchStyle {
  return style && stylesFor(dataType).includes(style) ? style : defaultStyle(dataType);
}

/** Unsigned bits of an integer value in `width` bits (two's complement). */
function unsigned(v: number, width: number): number {
  const m = 2 ** width;
  return ((Math.trunc(v) % m) + m) % m;
}

function grouped(digits: string): string {
  const out: string[] = [];
  for (let i = digits.length; i > 0; i -= 4) out.unshift(digits.slice(Math.max(0, i - 4), i));
  return out.join('_');
}

function asciiOf(u: number, width: number): string {
  let s = '';
  for (let shift = width - 8; shift >= 0; shift -= 8) {
    const b = Math.floor(u / 2 ** shift) % 256;
    if (b === 0x24) s += '$$';
    else if (b === 0x27) s += "$'";
    else if (b >= 0x20 && b <= 0x7e) s += String.fromCharCode(b);
    else s += '$' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return `'${s}'`;
}

/** A live value as text in a style (`??` when there is no value). */
export function formatStyled(v: number | undefined, dataType: string | undefined, style?: WatchStyle): string {
  if (v === undefined || Number.isNaN(v)) return '??';
  const t = (dataType ?? '').toUpperCase();
  if (t === 'BOOL') return v ? '1' : '0';
  const s = effectiveStyle(style, t);
  const w = intWidth(t);
  if (!w || !Number.isFinite(v) || s === 'decimal' || s === 'float') return formatValue(v, t || undefined);
  const u = unsigned(v, w);
  if (s === 'hex') return '16#' + grouped(u.toString(16).padStart(w / 4, '0'));
  if (s === 'binary') return '2#' + grouped(u.toString(2).padStart(w, '0'));
  return asciiOf(u, w);
}

const ESCAPES: Record<string, number> = { $: 0x24, "'": 0x27, l: 0x0a, n: 0x0a, r: 0x0d, t: 0x09, p: 0x0c };

/** Bytes of an ASCII literal `'...'` ($$, $', $hh, $L $N $R $T $P), or null. */
function parseAscii(text: string): number[] | null {
  const m = /^'(.*)'$/s.exec(text.trim());
  if (!m) return null;
  const body = m[1];
  const bytes: number[] = [];
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '$') {
      const hex = /^[0-9a-fA-F]{2}/.exec(body.slice(i + 1));
      if (hex) {
        bytes.push(parseInt(hex[0], 16));
        i += 2;
        continue;
      }
      const e = ESCAPES[(body[i + 1] ?? '').toLowerCase()];
      if (e === undefined) return null;
      bytes.push(e);
      i++;
      continue;
    }
    const c = ch.charCodeAt(0);
    if (c > 0xff) return null;
    bytes.push(c);
  }
  return bytes;
}

/** `u` (0 .. 2^width-1) as a signed value of that width. */
function signed(u: number, width: number): number {
  return u >= 2 ** (width - 1) ? u - 2 ** width : u;
}

/**
 * Read a value typed into a watch cell for a value of `dataType`: decimal,
 * 16#hex / 2#binary / 8#octal (an unsigned bit pattern of the type's width is
 * read as two's complement, e.g. 16#ffff_ffff = -1 for a DINT), true/false, and
 * for integers an ASCII literal like 'AB'. Returns null when it is not valid.
 */
export function parseStyled(text: string, dataType: string | undefined): number | null {
  const t = text.trim();
  const w = intWidth(dataType);
  if (t.startsWith("'")) {
    if (!w) return null;
    const bytes = parseAscii(t);
    if (!bytes || !bytes.length || bytes.length > w / 8) return null;
    return signed(
      bytes.reduce((a, b) => a * 256 + b, 0),
      w,
    );
  }
  let v: number | null;
  const oct = /^([-+]?)8#([0-7_]+)$/.exec(t);
  if (oct) v = parseInt(oct[1] + oct[2].replace(/_/g, ''), 8);
  else v = parseValueInput(t);
  if (v === null || !Number.isFinite(v)) return null;
  if (w && /^[+]?(16|8|2)#/.test(t) && v >= 2 ** (w - 1) && v < 2 ** w) return signed(v, w);
  return v;
}
