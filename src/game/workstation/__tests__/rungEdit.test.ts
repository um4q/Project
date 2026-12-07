import { describe, expect, it } from 'vitest';
import { Controller, getInstruction, ladderProject, parseRung, serializeRung, walkRung, type AOIDef, type Rung } from '../../../plc';
import { layoutRung } from '../ladderLayout';
import { dropHitKey, hitDrop, nearestSlot } from '../ladderShared';
import {
  addLeg,
  allSlots,
  aoiOperandNames,
  blankElement,
  defaultSlot,
  duplicateElement,
  elementAt,
  elementsText,
  emptyBranch,
  idOf,
  insertAt,
  instructionIds,
  locate,
  moveElement,
  moveElementTo,
  placeElements,
  isInside,
  removeElement,
  removeElements,
  removeLeg,
  roundTrips,
  rungToText,
  sameElements,
  seriesAt,
  seriesInside,
  setMnemonic,
  setOperand,
  setOperands,
  slotOf,
  wrapInBranch,
  type Slot,
} from '../rungEdit';

const P = (t: string) => parseRung(t);
/** Rung text compared in the spaced form (rungToText writes the paren form; AOI rungs stay as written). */
const T = (r: Rung | null | undefined) => {
  if (!r) return 'null';
  const text = rungToText(r);
  if (!text) return '';
  let unknown = false;
  walkRung(r.elements, (el) => void (el.kind === 'instr' && !getInstruction(el.mnemonic) && (unknown = true)));
  return unknown ? text : serializeRung(parseRung(text), 'spaced');
};
const main = (index: number): Slot => ({ branch: null, leg: 0, index });
const noDesc = () => ({});

/** Pre-order labels: `XIC A` for instructions, `[` for branches */
function labels(r: Rung): string[] {
  const out: string[] = [];
  walkRung(r.elements, (el, info) => (out[info.id] = el.kind === 'instr' ? `${el.mnemonic} ${el.operands.join(' ')}`.trim() : '['));
  return out;
}

const tags = [
  { name: 'A', dataType: 'BOOL' },
  { name: 'B', dataType: 'BOOL' },
  { name: 'C', dataType: 'BOOL' },
  { name: 'D', dataType: 'BOOL' },
  { name: 'E', dataType: 'BOOL' },
  { name: 'Out', dataType: 'BOOL' },
  { name: 'Tmr', dataType: 'TIMER' },
  { name: 'N', dataType: 'DINT' },
];

/** Verify a routine of rung texts against a small project with tags A..E, Out, Tmr, N. */
function verify(...rungs: string[]) {
  return new Controller().verify(ladderProject({ tags, rungs }));
}

describe('rungEdit lookup', () => {
  const r = P('[XIC A ,XIC B [XIC C ,XIO D ] ] XIC E OTE Out ;');

  it('locates elements by pre-order id like walkRung', () => {
    expect(labels(r)).toEqual(['[', 'XIC A', 'XIC B', '[', 'XIC C', 'XIO D', 'XIC E', 'OTE Out']);
    const c = locate(r, 4)!;
    expect(c.el).toMatchObject({ mnemonic: 'XIC', operands: ['C'] });
    expect(c.ref).toEqual({ branch: 3, leg: 0 });
    expect(c.index).toBe(0);
    expect(c.depth).toBe(2);
    expect(locate(r, 99)).toBeUndefined();
    expect(elementAt(r, 7)).toMatchObject({ mnemonic: 'OTE' });
    expect(instructionIds(r)).toEqual([1, 2, 4, 5, 6, 7]);
  });

  it('finds series, slots and ids', () => {
    expect(seriesAt(r, { branch: null, leg: 0 })).toBe(r.elements);
    expect(seriesAt(r, { branch: 0, leg: 1 })!.length).toBe(2);
    expect(seriesAt(r, { branch: 1, leg: 0 })).toBeUndefined();
    expect(seriesAt(r, { branch: 0, leg: 5 })).toBeUndefined();
    expect(slotOf(r, 5)).toEqual({ branch: 3, leg: 1, index: 0 });
    expect(slotOf(r, 5, true)).toEqual({ branch: 3, leg: 1, index: 1 });
    expect(idOf(r, r.elements[2])).toBe(7);
    const slots = allSlots(r);
    // main 4 slots, branch 0 legs (2 + 3), branch 3 legs (2 + 2)
    expect(slots.length).toBe(4 + 2 + 3 + 2 + 2);
    expect(slots.filter((s) => s.branch === 3).map((s) => `${s.leg}:${s.index}`)).toEqual(['0:0', '0:1', '1:0', '1:1']);
    expect(seriesInside(r, { branch: 3, leg: 1 }, 0)).toBe(true);
    expect(seriesInside(r, { branch: 3, leg: 1 }, 3)).toBe(true);
    expect(seriesInside(r, { branch: 0, leg: 0 }, 3)).toBe(false);
    expect(seriesInside(r, { branch: null, leg: 0 }, 0)).toBe(false);
  });
});

describe('rungEdit inserts', () => {
  it('inserts on the main series and in nested legs without touching the input', () => {
    const r = P('[XIC A ,XIC B [XIC C ,XIO D ] ] OTE Out ;');
    const before = JSON.stringify(r);
    const a = insertAt(r, main(1), [blankElement('XIO')])!;
    expect(T(a.rung)).toBe('[XIC A ,XIC B [XIC C ,XIO D ] ] XIO ? OTE Out ;');
    expect(labels(a.rung)[a.ids[0]]).toBe('XIO ?');
    const b = insertAt(r, { branch: 3, leg: 1, index: 1 }, [blankElement('XIC')])!;
    expect(T(b.rung)).toBe('[XIC A ,XIC B [XIC C ,XIO D XIC ? ] ] OTE Out ;');
    expect(b.ids).toEqual([6]);
    const c = insertAt(r, { branch: 0, leg: 0, index: 0 }, [blankElement('ONS')])!;
    expect(T(c.rung)).toBe('[ONS ? XIC A ,XIC B [XIC C ,XIO D ] ] OTE Out ;');
    expect(JSON.stringify(r)).toBe(before);
    expect(insertAt(r, main(9), [blankElement('XIC')])).toBeNull();
    expect(insertAt(r, { branch: 1, leg: 0, index: 0 }, [blankElement('XIC')])).toBeNull();
  });

  it('inserts into an empty rung and an empty leg', () => {
    const e = insertAt({ elements: [] }, main(0), [blankElement('OTE')])!;
    expect(T(e.rung)).toBe('OTE ? ;');
    const r = P('[XIC A , ] OTE Out ;');
    const b = insertAt(r, { branch: 0, leg: 1, index: 0 }, [blankElement('XIC')])!;
    expect(T(b.rung)).toBe('[XIC A ,XIC ? ] OTE Out ;');
  });

  it('builds blank instructions, AOI calls included', () => {
    expect(blankElement('ton')).toEqual({ kind: 'instr', mnemonic: 'TON', operands: ['?', '?', '?'] });
    expect(blankElement('JSR')).toEqual({ kind: 'instr', mnemonic: 'JSR', operands: ['?', '0'] });
    const aoi: AOIDef = {
      name: 'Valve',
      parameters: [
        { name: 'EnableIn', dataType: 'BOOL', usage: 'Input' },
        { name: 'EnableOut', dataType: 'BOOL', usage: 'Output' },
        { name: 'Cmd', dataType: 'BOOL', usage: 'Input', required: true },
        { name: 'Opt', dataType: 'BOOL', usage: 'Input' },
        { name: 'Fb', dataType: 'BOOL', usage: 'Output', required: true },
      ],
      localTags: [],
      routines: [],
    };
    expect(aoiOperandNames(aoi)).toEqual(['AOI tag', 'Cmd', 'Fb']);
    const p = ladderProject({ rungs: [], addOnInstructions: [aoi] });
    const call = blankElement('valve', p);
    expect(call).toEqual({ kind: 'instr', mnemonic: 'Valve', operands: ['?', '?', '?'] });
    // AOI calls are stored in the paren form so they read back
    const r = insertAt(P('XIC A OTE Out ;'), main(1), [{ ...call, operands: ['V1', 'B', 'C'] }])!.rung;
    expect(rungToText(r)).toBe('XIC(A)Valve(V1,B,C)OTE(Out);');
    expect(roundTrips(r)).toBe(true);
  });

  it('puts conditions before the outputs by default', () => {
    const r = P('XIC A [OTE B ,OTE C ] ;');
    expect(defaultSlot(r, 'XIO')).toEqual(main(1));
    expect(defaultSlot(r, 'OTE')).toEqual(main(2));
    expect(defaultSlot({ elements: [] }, 'XIC')).toEqual(main(0));
  });
});

describe('rungEdit branches', () => {
  it('adds a leg, empty or with an instruction', () => {
    const r = P('[XIC A ,XIC B ] OTE Out ;');
    const e = addLeg(r, 0)!;
    expect(T(e.rung)).toBe('[XIC A ,XIC B , ] OTE Out ;');
    expect(e.ref).toEqual({ branch: 0, leg: 2 });
    const w = addLeg(r, 0, [blankElement('XIC')])!;
    expect(T(w.rung)).toBe('[XIC A ,XIC B ,XIC ? ] OTE Out ;');
    expect(w.ids).toEqual([3]);
    const first = addLeg(r, 0, [blankElement('XIO')], 0)!;
    expect(T(first.rung)).toBe('[XIO ? ,XIC A ,XIC B ] OTE Out ;');
    expect(addLeg(r, 1)).toBeNull();
  });

  it('wraps an element or a run of elements in a branch', () => {
    const r = P('XIC A XIC B XIC C OTE Out ;');
    const one = wrapInBranch(r, 1)!;
    expect(T(one.rung)).toBe('XIC A [XIC B , ] XIC C OTE Out ;');
    expect(one.branchId).toBe(1);
    const seal = wrapInBranch(r, 0, 0, [blankElement('XIC')])!;
    expect(T(seal.rung)).toBe('[XIC A ,XIC ? ] XIC B XIC C OTE Out ;');
    expect(seal.ids).toEqual([2]);
    const run = wrapInBranch(r, 2, 0)!;
    expect(T(run.rung)).toBe('[XIC A XIC B XIC C , ] OTE Out ;');
    // not in the same series
    const nested = P('[XIC A ,XIC B ] XIC C OTE Out ;');
    expect(wrapInBranch(nested, 1, 3)).toBeNull();
    expect(T(wrapInBranch(nested, 1)!.rung)).toBe('[[XIC A , ] ,XIC B ] XIC C OTE Out ;');
    expect(T(insertAt(r, main(3), [emptyBranch()])!.rung)).toBe('XIC A XIC B XIC C [ , ] OTE Out ;');
  });

  it('removes legs and collapses one-leg branches', () => {
    const r = P('[XIC A ,XIC B ,XIC C ] OTE Out ;');
    expect(T(removeLeg(r, 0, 1))).toBe('[XIC A ,XIC C ] OTE Out ;');
    expect(T(removeLeg(P('[XIC A ,XIC B ] OTE Out ;'), 0, 0))).toBe('XIC B OTE Out ;');
    expect(removeLeg(r, 0, 3)).toBeNull();
    expect(removeLeg(r, 1, 0)).toBeNull();
  });
});

describe('rungEdit removal', () => {
  it('removes instructions, legs left empty and one-leg branches', () => {
    expect(T(removeElement(P('XIC A XIC B OTE Out ;'), 1))).toBe('XIC A OTE Out ;');
    // the only instruction on a leg: the leg goes, then the one-leg branch
    expect(T(removeElement(P('[XIC A ,XIC B ] OTE Out ;'), 2))).toBe('XIC A OTE Out ;');
    expect(T(removeElement(P('[XIC A ,XIC B ,XIC C ] OTE Out ;'), 2))).toBe('[XIC A ,XIC C ] OTE Out ;');
    // a leg keeps its other instructions
    expect(T(removeElement(P('[XIC A XIC D ,XIC B ] OTE Out ;'), 1))).toBe('[XIC D ,XIC B ] OTE Out ;');
    // a fresh empty leg goes with the last instruction of the other leg
    expect(T(removeElement(P('[XIC A , ] OTE Out ;'), 1))).toBe('OTE Out ;');
    // nested: removing collapses up the tree
    expect(T(removeElement(P('[XIC A ,[XIC B ,XIC C ] ] OTE Out ;'), 4))).toBe('[XIC A ,XIC B ] OTE Out ;');
    expect(T(removeElement(P('[[XIC B , ] ,XIC C ] OTE Out ;'), 2))).toBe('XIC C OTE Out ;');
    // a whole branch
    expect(T(removeElement(P('[XIC A ,XIC B ] OTE Out ;'), 0))).toBe('OTE Out ;');
    // the last element: an empty rung ('' text)
    expect(rungToText(removeElement(P('OTE Out ;'), 0)!)).toBe('');
    expect(removeElement(P('OTE Out ;'), 3)).toBeNull();
  });

  it('removes several elements at once', () => {
    expect(T(removeElements(P('XIC A XIC B [XIC C ,XIC D ] OTE Out ;'), [0, 4]))).toBe('XIC B XIC C OTE Out ;');
    expect(T(removeElements(P('XIC A XIC B OTE Out ;'), [0, 1, 2]))).toBe('');
  });
});

describe('rungEdit moves', () => {
  it('moves an element to another slot of the same rung', () => {
    const r = P('XIC A XIC B XIC C OTE Out ;');
    const m = moveElement(r, 0, main(3))!;
    expect(T(m.rung)).toBe('XIC B XIC C XIC A OTE Out ;');
    expect(m.id).toBe(2);
    const back = moveElement(r, 2, main(0))!;
    expect(T(back.rung)).toBe('XIC C XIC A XIC B OTE Out ;');
    expect(back.id).toBe(0);
    // to its own slot: unchanged
    expect(T(moveElement(r, 1, main(1))!.rung)).toBe(T(r));
    expect(T(moveElement(r, 1, main(2))!.rung)).toBe(T(r));
  });

  it('moves into and out of branch legs, collapsing what is left', () => {
    const r = P('[XIC A ,XIC B ] XIC C OTE Out ;');
    // into a leg
    const into = moveElement(r, 3, { branch: 0, leg: 1, index: 1 })!;
    expect(T(into.rung)).toBe('[XIC A ,XIC B XIC C ] OTE Out ;');
    expect(labels(into.rung)[into.id]).toBe('XIC C');
    // out of a two-leg branch: the branch collapses
    const out = moveElement(r, 2, main(2))!;
    expect(T(out.rung)).toBe('XIC A XIC C XIC B OTE Out ;');
    // a whole branch
    const br = moveElement(r, 0, main(2))!;
    expect(T(br.rung)).toBe('XIC C [XIC A ,XIC B ] OTE Out ;');
    expect(br.id).toBe(1);
    // not into itself
    expect(moveElement(r, 0, { branch: 0, leg: 1, index: 0 })).toBeNull();
    expect(moveElement(r, 1, { branch: 7, leg: 0, index: 0 })).toBeNull();
  });

  it('copies with copy = true and duplicates', () => {
    const r = P('XIC A [XIC B ,XIC C ] OTE Out ;');
    const c = moveElement(r, 0, { branch: 1, leg: 1, index: 0 }, true)!;
    expect(T(c.rung)).toBe('XIC A [XIC B ,XIC A XIC C ] OTE Out ;');
    // a branch copied into its own leg is fine
    expect(T(moveElement(r, 1, { branch: 1, leg: 0, index: 1 }, true)!.rung)).toBe('XIC A [XIC B [XIC B ,XIC C ] ,XIC C ] OTE Out ;');
    const d = duplicateElement(r, 1)!;
    expect(T(d.rung)).toBe('XIC A [XIC B ,XIC C ] [XIC B ,XIC C ] OTE Out ;');
    expect(d.id).toBe(4);
  });
});

describe('rungEdit drop targets (slot, new leg, wrap)', () => {
  const r = P('XIC A [XIC B ,XIC C ] XIC D OTE Out ;');

  it('places new elements into a slot, a new leg or a branch around an element', () => {
    expect(T(placeElements(r, { kind: 'slot', slot: main(1) }, [blankElement('XIO')])!.rung)).toBe('XIC A XIO ? [XIC B ,XIC C ] XIC D OTE Out ;');
    const leg = placeElements(r, { kind: 'leg', branch: 1 }, [blankElement('XIO')])!;
    expect(T(leg.rung)).toBe('XIC A [XIC B ,XIC C ,XIO ? ] XIC D OTE Out ;');
    expect(leg.ids).toEqual([4]);
    const wrap = placeElements(r, { kind: 'wrap', id: 4 }, [blankElement('XIO')])!;
    expect(T(wrap.rung)).toBe('XIC A [XIC B ,XIC C ] [XIC D ,XIO ? ] OTE Out ;');
    expect(placeElements(r, { kind: 'leg', branch: 0 }, [blankElement('XIO')])).toBeNull();
  });

  it('moves and copies an element into a new leg or around another element', () => {
    const toLeg = moveElementTo(r, 0, { kind: 'leg', branch: 1 })!;
    expect(T(toLeg.rung)).toBe('[XIC B ,XIC C ,XIC A ] XIC D OTE Out ;');
    expect(toLeg.id).toBe(3);
    const around = moveElementTo(r, 4, { kind: 'wrap', id: 0 })!;
    expect(T(around.rung)).toBe('[XIC A ,XIC D ] [XIC B ,XIC C ] OTE Out ;');
    expect(around.id).toBe(2);
    const copy = moveElementTo(r, 2, { kind: 'leg', branch: 1 }, true)!;
    expect(T(copy.rung)).toBe('XIC A [XIC B ,XIC C ,XIC B ] XIC D OTE Out ;');
    expect(copy.id).toBe(4);
    // the leg left with one element collapses the branch it came from
    const out = moveElementTo(r, 3, { kind: 'wrap', id: 4 })!;
    expect(T(out.rung)).toBe('XIC A XIC B [XIC D ,XIC C ] OTE Out ;');
    expect(out.id).toBe(4);
  });

  it('refuses to move a branch into itself', () => {
    expect(isInside(r, 2, 1)).toBe(true);
    expect(isInside(r, 4, 1)).toBe(false);
    expect(moveElementTo(r, 1, { kind: 'leg', branch: 1 })).toBeNull();
    expect(moveElementTo(r, 1, { kind: 'wrap', id: 2 })).toBeNull();
    expect(T(moveElementTo(r, 1, { kind: 'leg', branch: 1 }, true)!.rung)).toBe('XIC A [XIC B ,XIC C ,[XIC B ,XIC C ] ] XIC D OTE Out ;');
  });
});

describe('rungEdit operands', () => {
  it('sets operands', () => {
    const r = P('XIC ? TON ? ? ? ;');
    expect(T(setOperand(r, 0, 0, ' Start '))).toBe('XIC Start TON ? ? ? ;');
    expect(T(setOperand(r, 1, 1, '500'))).toBe('XIC ? TON ? 500 ? ;');
    expect(T(setOperand(r, 1, 1, ''))).toBe('XIC ? TON ? ? ? ;');
    expect(setOperand(r, 0, 3, 'X')).toBeNull();
    expect(T(setOperands(r, 1, ['Tmr', '1000', '0']))).toBe('XIC ? TON Tmr 1000 0 ;');
    // variadic: grows
    expect(T(setOperand(P('JSR Fill 0 ;'), 0, 3, 'Q'))).toBe('JSR Fill 0 ? Q ;');
    // operands with spaces use the paren form and still read back
    const cpt = setOperands(P('CPT ? ? ;'), 0, ['N', 'N + 1'])!;
    expect(T(cpt)).toBe('CPT(N,N + 1) ;');
    expect(roundTrips(cpt)).toBe(true);
    // text that would break the rung does not round trip
    expect(roundTrips(setOperand(P('XIC ? OTE B ;'), 0, 0, 'A)')!)).toBe(false);
    expect(roundTrips(setOperand(P('XIC ? OTE B ;'), 0, 0, 'A ]')!)).toBe(false);
  });

  it('changes the mnemonic keeping operands that fit', () => {
    expect(T(setMnemonic(P('XIC Start OTE B ;'), 0, 'XIO'))).toBe('XIO Start OTE B ;');
    expect(T(setMnemonic(P('TON Tmr 500 0 ;'), 0, 'RTO'))).toBe('RTO Tmr 500 0 ;');
    expect(T(setMnemonic(P('XIC Start OTE B ;'), 0, 'TON'))).toBe('TON Start ? ? OTE B ;');
  });

  it('compares element lists and texts', () => {
    expect(sameElements(P('xic a ote b').elements, P('XIC a OTE b ;').elements)).toBe(true);
    expect(sameElements(P('XIC A').elements, [])).toBe(false);
    expect(sameElements(P('[XIC A ,XIC B ]').elements, P('[XIC A ,XIC C ]').elements)).toBe(false);
    expect(elementsText(P('[XIC A ,XIC B ]').elements)).toBe('[XIC(A) ,XIC(B) ]');
  });
});

describe('rungEdit results verify and round-trip', () => {
  it('every edit of a sample rung reads back and verifies', () => {
    const start = P('XIC A XIC B OTE Out ;');
    const steps: Rung[] = [];
    let r = start;
    // seal-in: a branch around A with E on the new leg
    r = wrapInBranch(r, 0, 0, [{ kind: 'instr', mnemonic: 'XIC', operands: ['E'] }])!.rung;
    steps.push(r);
    // a third leg with D
    r = addLeg(r, 0, [{ kind: 'instr', mnemonic: 'XIO', operands: ['D'] }])!.rung;
    steps.push(r);
    // a nested branch in leg 1
    r = wrapInBranch(r, 2, 2, [{ kind: 'instr', mnemonic: 'XIC', operands: ['C'] }])!.rung;
    steps.push(r);
    // a timer output in parallel with Out
    const out = instructionIds(r).find((id) => labels(r)[id] === 'OTE Out')!;
    r = wrapInBranch(r, out, out, [{ kind: 'instr', mnemonic: 'TON', operands: ['Tmr', '500', '0'] }])!.rung;
    steps.push(r);
    // move B into leg 2 and back
    const bId = instructionIds(r).find((id) => labels(r)[id] === 'XIC B')!;
    r = moveElement(r, bId, { branch: 0, leg: 2, index: 1 })!.rung;
    steps.push(r);
    r = removeElement(r, instructionIds(r).find((id) => labels(r)[id] === 'XIO D')!)!;
    steps.push(r);
    for (const s of steps) {
      expect(roundTrips(s)).toBe(true);
      const res = verify(rungToText(s));
      expect(res.errors.map((e) => e.message)).toEqual([]);
    }
    expect(T(r)).toBe('[XIC A ,[XIC E ,XIC C ] ,XIC B ] [OTE Out ,TON Tmr 500 0 ] ;');
  });

  it('an empty leg is accepted by the parser and verify (a bypass), an empty rung too', () => {
    const r = wrapInBranch(P('XIC A OTE Out ;'), 0)!.rung;
    expect(rungToText(r)).toBe('[XIC(A) , ]OTE(Out);');
    expect(roundTrips(r)).toBe(true);
    expect(verify(rungToText(r)).ok).toBe(true);
    expect(verify('').ok).toBe(true);
    // an empty branch at the end is reported (rung must end with an output), not a crash
    const tail = insertAt(P('XIC A OTE Out ;'), main(2), [emptyBranch()])!.rung;
    expect(roundTrips(tail)).toBe(true);
    expect(verify(rungToText(tail)).errors.length).toBeGreaterThan(0);
  });
});

describe('layout drop targets', () => {
  it('has one slot per insertion point, addressed like rungEdit', () => {
    for (const text of ['XIC A XIC B OTE C ;', '[XIC A ,XIC B [XIC C ,XIO D ] , ] XIC E [OTE F ,TON T 100 0 ] ;', ';', 'OTE A ;', 'XIC A ;']) {
      const rung = P(text);
      const l = layoutRung(rung, noDesc, 600);
      const key = (s: Slot) => `${s.branch}:${s.leg}:${s.index}`;
      expect(l.targets.slots.map((s) => key(s.slot)).sort()).toEqual(allSlots(rung).map(key).sort());
      for (const s of l.targets.slots) {
        expect(s.x2).toBeGreaterThanOrEqual(s.x1);
        // every slot inserts
        expect(insertAt(rung, s.slot, [blankElement('XIC')])).not.toBeNull();
      }
      // every element has a box at its id
      expect(l.targets.elements.map((e) => e.id).sort((a, b) => a - b)).toEqual(Array.from({ length: l.count }, (_, i) => i));
      for (const e of l.targets.elements) expect(locate(rung, e.id)!.index).toBe(e.index);
    }
  });

  it('keeps the slots on the wires in left to right order', () => {
    const l = layoutRung(P('XIC A XIC B OTE C ;'), noDesc, 600);
    const s = l.targets.slots;
    expect(s.map((x) => x.slot.index)).toEqual([0, 1, 2, 3]);
    expect(new Set(s.map((x) => x.y))).toEqual(new Set([l.wireY]));
    for (let i = 1; i < s.length; i++) expect(s[i].x1).toBeGreaterThanOrEqual(s[i - 1].x2);
    // the gap between the conditions and the outputs is one wide slot
    expect(s[2].x2 - s[2].x1).toBeGreaterThan(100);
    const empty = layoutRung({ elements: [] }, noDesc, 500);
    expect(empty.targets.slots).toHaveLength(1);
    expect(empty.targets.slots[0].x2 - empty.targets.slots[0].x1).toBeGreaterThan(400);
  });

  it('finds the nearest slot, new legs and wrap targets', () => {
    const rung = P('[XIC A ,XIC B ] XIC C OTE Out ;');
    const l = layoutRung(rung, noDesc, 700);
    const t = l.targets;
    const c = t.elements.find((e) => e.id === 3)!;
    // left / right half of C on the wire
    expect(nearestSlot(t, c.x1 + 10, c.y)!.slot).toEqual(main(1));
    expect(nearestSlot(t, c.x2 - 10, c.y)!.slot).toEqual(main(2));
    // on leg 2's wire
    const b = t.elements.find((e) => e.id === 2)!;
    expect(hitDrop(t, b.x2 - 5, b.y, 'instr')).toMatchObject({ kind: 'slot', slot: { branch: 0, leg: 1, index: 1 } });
    // below the last leg: a new leg
    const leg = t.legs[0];
    expect(hitDrop(t, (leg.x1 + leg.x2) / 2, leg.y + 2, 'instr')).toMatchObject({ kind: 'leg', branch: 0, leg: 2 });
    // just below C: a branch around it
    expect(hitDrop(t, (c.x1 + c.x2) / 2, c.bottom, 'instr')).toMatchObject({ kind: 'wrap', id: 3 });
    // ... unless C is the element being dragged
    expect(hitDrop(t, (c.x1 + c.x2) / 2, c.bottom, 'instr', 3)!.kind).toBe('slot');
    // the Branch item on C wraps it, on the wire gap it inserts
    expect(hitDrop(t, (c.x1 + c.x2) / 2, c.y, 'branch')).toMatchObject({ kind: 'wrap', id: 3 });
    const gap = t.slots.find((s) => s.x2 - s.x1 > 50)!;
    expect(hitDrop(t, (gap.x1 + gap.x2) / 2, gap.y, 'branch')).toMatchObject({ kind: 'slot', slot: gap.slot });
    expect(dropHitKey(hitDrop(t, (c.x1 + c.x2) / 2, c.y, 'branch'))).toBe('w:3');
  });
});
