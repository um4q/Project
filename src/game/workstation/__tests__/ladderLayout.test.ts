import { describe, expect, it } from 'vitest';
import { Controller, ladderProject, parseRung, walkRung } from '../../../plc';
import { evalPower, isOutputish, L, layoutRung, outputGroupStart, wrapText, type PlacedInstr, type RungLayout } from '../ladderLayout';

const noDesc = () => ({});

function lay(text: string, width = 600): RungLayout {
  return layoutRung(parseRung(text), noDesc, width);
}

function overlaps(a: PlacedInstr, b: PlacedInstr): boolean {
  // horizontal extent [x, x+w); vertical: wire y must differ when x ranges overlap
  const xOverlap = a.x < b.x + b.w && b.x < a.x + a.w;
  return xOverlap && a.y === b.y;
}

describe('layoutRung', () => {
  it('assigns the same pre-order element ids as walkRung', () => {
    const text = '[XIC A ,XIC B [XIC C ,XIO D ] ] XIC E [OTE F ,TON T 100 0 ] ;';
    const rung = parseRung(text);
    const expected: string[] = [];
    walkRung(rung.elements, (el, info) => expected[info.id] = el.kind === 'instr' ? `${el.mnemonic} ${el.operands[0]}` : 'branch');
    const l = layoutRung(rung, noDesc, 600);
    expect(l.count).toBe(expected.length);
    for (const it of l.items) expect(`${it.instr.mnemonic} ${it.instr.operands[0]}`).toBe(expected[it.id]);
    // every instruction placed once
    expect(l.items.length).toBe(expected.filter((e) => e !== 'branch').length);
  });

  it('lays a series left to right on one wire', () => {
    const l = lay('XIC A XIO B OTE C ;');
    expect(l.items.map((i) => i.instr.mnemonic)).toEqual(['XIC', 'XIO', 'OTE']);
    expect(new Set(l.items.map((i) => i.y)).size).toBe(1);
    expect(l.items[0].x + l.items[0].w).toBeLessThanOrEqual(l.items[1].x);
  });

  it('pushes the output group against the right rail', () => {
    const l = lay('XIC A OTE C ;', 800);
    const coil = l.items[1];
    expect(l.rightRailX).toBeGreaterThanOrEqual(798);
    expect(coil.x + coil.w).toBeGreaterThan(l.rightRailX - 20);
    expect(l.items[0].x).toBeLessThan(40);
  });

  it('stacks branch legs without overlapping', () => {
    const l = lay('[XIC A ,XIC B ,XIC C XIC D ] OTE E ;');
    const [a, b, c, d] = l.items;
    expect(a.y).toBeLessThan(b.y);
    expect(b.y).toBeLessThan(c.y);
    expect(c.y).toBe(d.y);
    for (let i = 0; i < l.items.length; i++) for (let j = i + 1; j < l.items.length; j++) expect(overlaps(l.items[i], l.items[j])).toBe(false);
    expect(l.height).toBeGreaterThan(c.y);
  });

  it('grows past the visible width for wide rungs', () => {
    const wide = Array.from({ length: 12 }, (_, i) => `XIC Some_Long_Tag_Name_${i}`).join(' ') + ' OTE Out ;';
    const l = lay(wide, 600);
    expect(l.width).toBeGreaterThan(1200);
    expect(l.rightRailX).toBeGreaterThan(l.items[l.items.length - 1].x);
  });

  it('draws boxes with rows, live paths and status bits', () => {
    const l = lay('XIC A TON T1 5000 0 ;');
    const box = l.items[1];
    expect(box.shape).toBe('box');
    expect(box.box!.rows.map((r) => r.live)).toEqual([undefined, 'T1.PRE', 'T1.ACC']);
    expect(box.box!.bits.map((b) => b.path)).toEqual(['T1.EN', 'T1.TT', 'T1.DN']);
    expect(box.boxH!).toBeGreaterThan(40);
  });

  it('handles an empty rung', () => {
    const l = layoutRung({ elements: [] }, noDesc, 500);
    expect(l.items).toEqual([]);
    expect(l.wires.length).toBeGreaterThan(0);
    expect(evalPower(l.outPower, undefined, true)).toBe(true);
  });

  it('adds description lines above operands', () => {
    const plain = lay('XIC Start OTE Run ;');
    const withDesc = layoutRung(parseRung('XIC Start OTE Run ;'), (op) => (op === 'Start' ? { description: 'Start pushbutton (N/O) on the operator panel', alias: 'Local:1:I.Data.6' } : {}), 600);
    expect(withDesc.items[0].descLines.length).toBeGreaterThan(0);
    expect(withDesc.items[0].alias).toBe('<Local:1:I.Data.6>');
    expect(withDesc.wireY).toBeGreaterThan(plain.wireY);
  });
});

describe('power evaluation', () => {
  it('matches the controller power flow of a running rung', () => {
    const text = '[XIC A ,XIC B ] XIO C OTE D ;';
    const plc = new Controller();
    const res = plc.download(
      ladderProject({
        tags: ['A', 'B', 'C', 'D'].map((name) => ({ name, dataType: 'BOOL' })),
        rungs: [text],
      }),
    );
    expect(res.ok).toBe(true);
    plc.setMode('RUN');
    plc.write('B', 1);
    plc.advance(10);
    const ls = plc.ladderState('MainProgram', 'MainRoutine')!;
    const l = lay(text);
    const power = ls.power[0];
    const on = (id: number) => evalPower({ k: 'el', id }, power, true);
    // ids: 0 branch, 1 XIC A, 2 XIC B, 3 XIO C, 4 OTE D
    expect([on(0), on(1), on(2), on(3), on(4)]).toEqual([true, false, true, true, true]);
    expect(evalPower(l.outPower, power, ls.rungIn[0] === 1)).toBe(true);
    // right bar segment between leg 0 and leg 1 is powered by leg 1 (B)
    const vertical = l.wires.filter((w) => w.x1 === w.x2);
    expect(vertical.length).toBe(2);
    expect(vertical.every((w) => evalPower(w.power, power, true))).toBe(true);
    expect(plc.readBool('D')).toBe(true);
  });

  it('evaluates any-of sources', () => {
    const p = new Uint8Array([0, 1]);
    expect(evalPower({ k: 'any', of: [{ k: 'el', id: 0 }, { k: 'el', id: 1 }] }, p, false)).toBe(true);
    expect(evalPower({ k: 'any', of: [{ k: 'el', id: 0 }] }, p, false)).toBe(false);
    expect(evalPower({ k: 'rung' }, p, false)).toBe(false);
  });
});

describe('output group', () => {
  it('finds the trailing outputs', () => {
    expect(outputGroupStart(parseRung('XIC A XIC B OTE C ;').elements)).toBe(2);
    expect(outputGroupStart(parseRung('XIC A [OTE B ,OTE C ] ;').elements)).toBe(1);
    expect(outputGroupStart(parseRung('OTE C ;').elements)).toBe(0);
    expect(outputGroupStart(parseRung('XIC A ;').elements)).toBe(1);
    expect(isOutputish(parseRung('[XIC A OTE B ,XIC C ] ;').elements[0])).toBe(false);
  });
});

describe('wrapText', () => {
  it('wraps on words and adds an ellipsis when cut', () => {
    expect(wrapText('Start pushbutton', 20)).toEqual(['Start pushbutton']);
    expect(wrapText('one two three four five six seven', 9, 2)).toEqual(['one two', 'three…']);
    expect(wrapText(undefined, 10)).toEqual([]);
    expect(wrapText('Supercalifragilistic', 8, 1)[0].length).toBeLessThanOrEqual(8);
  });
});

describe('box live rows', () => {
  it('shows timer Preset/Accum in place (no extra value line) but source/dest values below', () => {
    const ton = lay('TON T1 5000 0 ;').items[0];
    const mov = lay('MOV Src Dst ;').items[0];
    expect(ton.box!.rows.filter((r) => r.inPlace).map((r) => r.label)).toEqual(['Preset', 'Accum']);
    expect(mov.box!.rows.every((r) => r.live && !r.inPlace)).toBe(true);
    // TON: 3 operand lines; MOV: 2 operand lines + 2 value lines
    expect(ton.boxH!).toBeLessThan(L.boxHeader + 3 * (L.operandLineH + L.valueLineH));
    expect(mov.boxH!).toBeGreaterThanOrEqual(L.boxHeader + 2 * (L.operandLineH + L.valueLineH));
  });
});
