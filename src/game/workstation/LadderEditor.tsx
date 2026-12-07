/**
 * Graphical ladder routine editor.
 *
 *  - Instructions are dragged in from the Toolbox (or the favourites strip)
 *    and dropped on a wire, a branch leg, below a branch (new leg), below an
 *    instruction (parallel branch around it) or between rungs (new rung). A
 *    dropped instruction opens its operand editor straight away.
 *  - Instructions and branches move by dragging (Ctrl copies), rungs by
 *    dragging their number. Operand labels drag out as tags (watch tables).
 *  - Click selects an instruction, a rung number selects the rung (Shift for a
 *    range), double-click / Enter / F2 or a click on an operand edits the
 *    operands in place with tag autocomplete.
 *  - Right-click menus, the ladder shortcuts of shortcuts.ts and the ladder
 *    command bus (toolbox clicks, Edit menu).
 *  - Online power flow, live values, verify errors, rung comments, the neutral
 *    text rung editor (Ctrl+E, double-click a rung number) and "Routine as
 *    Text" stay as secondary tools.
 *
 * Every change is one api.apply() per user action (the workstation's undo).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  allInstructions,
  getInstruction,
  NeutralParseError,
  parseRoutineText,
  parseRung,
  serializeRung,
  type LadderElement,
  type LadderInstr,
  type ProjectDef,
  type Rung,
  type RungDef,
} from '../../plc';
import { layoutRung, operandBoxes, type PlacedInstr, type RungLayout } from './ladderLayout';
import { describeOperand, findTag, isTagOperand } from './operandInfo';
import { getRoutine, insertInstructionText, normalizeRungText, routineAsText, setRoutineRungs, setRungComment, setRungText } from './projectEdit';
import { readLive } from './live';
import { RungView, type RungLive } from './RungView';
import { DND_INSTR, DND_LADDER, DND_TAG, dragHas } from './dnd';
import { operandFromTagPath } from './tagDrag';
import { releaseLadder, setActiveLadder, type LadderCommand, type LadderTarget } from './ladderBus';
import {
  DRAG_BRANCH,
  DRAG_RUNG,
  FAVOURITES,
  dropHitKey,
  hitDrop,
  ladderClip,
  ladderDrag,
  noteRecent,
  setLadderClip,
  setLadderDrag,
  type DropHit,
} from './ladderShared';
import {
  addLeg,
  blankElement,
  cloneElements,
  defaultSlot,
  duplicateElement,
  elementsText,
  emptyBranch,
  insertAt,
  instructionIds,
  locate,
  moveElementTo,
  placeElements,
  removeElement,
  roundTrips,
  sameElements,
  rungToText,
  setOperand,
  setOperands,
  slotOf,
  tryParseRung,
  wrapInBranch,
  type EditTarget,
} from './rungEdit';
import { InstrIcon } from './instrIcons';
import { endToolDrag, startToolDrag } from './Toolbox';
import { OperandEditor } from './OperandEditor';
import { LadderContextMenu, type MenuItem } from './LadderContextMenu';
import type { WsApi } from './wsTypes';
import './ladder.css';

interface Props {
  api: WsApi;
  program: string;
  routine: string;
  /** Anchor rung of the selection */
  selected: number | null;
  onSelect(rung: number | null): void;
  /** Changes when something outside asks to scroll the selection into view */
  focusTick: number;
  /** Show the strip of common instructions above the rungs (default true) */
  showFavourites?: boolean;
}

interface EditState {
  rung: number;
  text: string;
  error?: { message: string; pos: number };
  /** Selection to apply once when the editor opens */
  sel?: [number, number];
  nonce: number;
}

/** What a drag over the editor would do on drop. */
type DropState = { kind: 'between'; index: number } | { kind: 'rung'; rung: number; hit: DropHit };

type DragKind = 'new-instr' | 'new-branch' | 'new-rung' | 'element' | 'rungs' | 'tag';

/** DND_LADDER payloads of this editor */
type LadderPayload =
  | { type: 'element'; program: string; routine: string; rung: number; id: number; text: string }
  | { type: 'rungs'; program: string; routine: string; from: number; to: number };

type MenuTarget = { kind: 'instr' | 'branch'; rung: number; id: number } | { kind: 'rung'; rung: number } | { kind: 'empty' };

const GUTTER = 46;
const lc = (s: string) => s.toLowerCase();

function parseSafe(text: string): { rung?: Rung; error?: string } {
  try {
    return { rung: parseRung(text) };
  } catch (e) {
    return { error: e instanceof NeutralParseError ? e.message : String(e) };
  }
}

function sameRungs(a: RungDef[], b: RungDef[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if ((a[i].text ?? '') !== (b[i].text ?? '')) return false;
  return true;
}

function dropKey(d: DropState | null): string {
  if (!d) return '';
  return d.kind === 'between' ? `b${d.index}` : `r${d.rung}:${dropHitKey(d.hit)}`;
}

/** What kind of drag is over the editor (data is not readable during dragover, only types). */
function classify(e: React.DragEvent): DragKind | null {
  const d = ladderDrag();
  if (dragHas(e, DND_LADDER)) return d?.kind === 'rungs' ? 'rungs' : 'element';
  if (dragHas(e, DND_INSTR)) {
    const m = d && d.kind === 'new' ? d.mnemonic : '';
    return m === DRAG_RUNG ? 'new-rung' : m === DRAG_BRANCH ? 'new-branch' : 'new-instr';
  }
  if (dragHas(e, DND_TAG)) return 'tag';
  return null;
}

function readPayload(e: React.DragEvent): LadderPayload | null {
  try {
    const v = JSON.parse(e.dataTransfer.getData(DND_LADDER) || 'null');
    return v && (v.type === 'element' || v.type === 'rungs') ? (v as LadderPayload) : null;
  } catch {
    return null;
  }
}

/** A small label as the drag image (the hit areas are transparent). */
function setGhost(e: React.DragEvent, text: string): void {
  if (typeof document === 'undefined' || !e.dataTransfer.setDragImage) return;
  const g = document.createElement('div');
  g.className = 'lx-ghost';
  g.textContent = text;
  document.body.appendChild(g);
  e.dataTransfer.setDragImage(g, 12, 12);
  setTimeout(() => g.remove(), 0);
}

function instrLabel(el: LadderElement): string {
  if (el.kind === 'branch') return `Branch (${el.legs.length} legs)`;
  const ops = el.operands.filter((o) => o.trim()).join(', ');
  return ops ? `${el.mnemonic} ${ops}` : el.mnemonic;
}

function writeClipboard(text: string): void {
  try {
    void navigator.clipboard?.writeText(text).catch(() => {});
  } catch {
    /* no clipboard */
  }
}

/** Mnemonics for the quick-add box: prefix matches first, then title matches. */
function quickMatches(project: ProjectDef, text: string): { mnemonic: string; title: string }[] {
  const q = text.trim().toUpperCase();
  const all = [
    ...allInstructions().map((d) => ({ mnemonic: d.mnemonic, title: d.title })),
    ...(project.addOnInstructions ?? []).filter((a) => a && typeof a.name === 'string').map((a) => ({ mnemonic: a.name, title: 'Add-On Instruction' })),
  ];
  if (!q) return all.slice(0, 12);
  const pre = all.filter((x) => x.mnemonic.toUpperCase().startsWith(q));
  const tit = all.filter((x) => !x.mnemonic.toUpperCase().startsWith(q) && x.title.toUpperCase().includes(q));
  return [...pre, ...tit].slice(0, 12);
}

export function LadderEditor({ api, program, routine, selected, onSelect, focusTick, showFavourites = true }: Props) {
  const { bay } = api;
  const project = bay.project;
  const routineDef = getRoutine(project, program, routine);
  const rungs = routineDef?.rungs ?? [];
  const [edit, setEdit] = useState<EditState | null>(null);
  const [comment, setComment] = useState<{ rung: number; text: string } | null>(null);
  const [textMode, setTextMode] = useState<{ text: string; error?: string } | null>(null);
  const [selEl, setSelEl] = useState<{ rung: number; id: number } | null>(null);
  const [extent, setExtent] = useState<number | null>(null);
  const [opEdit, setOpEdit] = useState<{ rung: number; id: number; focus: number; nonce: number } | null>(null);
  const [drop, setDropState] = useState<DropState | null>(null);
  const dropRef = useRef<DropState | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [quick, setQuick] = useState<{ text: string; hi: number } | null>(null);
  const [dragging, setDragging] = useState<{ rung: number; id: number | null; to?: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingPaste = useRef(false);
  const [viewW, setViewW] = useState(640);
  /** Parsed stored rungs (null when the text does not parse), for keyboard navigation */
  const parsed = useMemo(() => rungs.map((r) => tryParseRung(r.text ?? '')), [rungs]);

  // ------------------------------------------------------------------ ladder bus
  const runRef = useRef<(c: LadderCommand) => boolean>(() => false);
  const target = useMemo<LadderTarget>(() => ({ program, routine, run: (c) => runRef.current(c) }), [program, routine]);
  useEffect(() => {
    setActiveLadder(target);
    return () => releaseLadder(target);
  }, [target]);
  const activate = () => setActiveLadder(target);

  // a drag that ends anywhere (another window's editor, outside) clears this editor's drag state
  useEffect(() => {
    const clear = () =>
      setTimeout(() => {
        setDragging(null);
        if (dropRef.current) {
          dropRef.current = null;
          setDropState(null);
        }
      }, 0);
    window.addEventListener('drop', clear, true);
    window.addEventListener('dragend', clear, true);
    return () => {
      window.removeEventListener('drop', clear, true);
      window.removeEventListener('dragend', clear, true);
    };
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setViewW(Math.max(360, el.clientWidth - GUTTER - 4));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [textMode === null]);

  // scroll the selected rung into view when asked from outside (errors pane, fault)
  useEffect(() => {
    if (selected === null) return;
    const sc = scrollRef.current;
    const el = sc?.querySelector<HTMLElement>(`[data-rung="${selected}"]`);
    if (!sc || !el) return;
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight;
    if (top < sc.scrollTop) sc.scrollTop = top;
    else if (bottom > sc.scrollTop + sc.clientHeight) sc.scrollTop = Math.min(top, bottom - sc.clientHeight + 8);
  }, [focusTick, selected]);

  // apply the initial selection of a freshly opened text editor once
  useEffect(() => {
    const inp = inputRef.current;
    if (!edit || !inp) return;
    inp.focus({ preventScroll: true });
    if (edit.sel) inp.setSelectionRange(edit.sel[0], edit.sel[1]);
    else inp.setSelectionRange(edit.text.length, edit.text.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit?.nonce]);

  if (!routineDef) {
    return <div className="ws-empty-pane">Routine {routine} is not a ladder routine (or no longer exists).</div>;
  }

  // ------------------------------------------------------------------ online state
  const c = bay.controller;
  const downloaded = c.project ? getRoutine(c.project, program, routine) : undefined;
  const inSync = !!downloaded && sameRungs(downloaded.rungs, rungs);
  const running = inSync && c.mode === 'RUN';
  const ls = inSync ? c.ladderState(program, routine) : undefined;
  const scanId = c.runtime?.scanId ?? -1;
  const read = (path: string) => readLive(c, path, program);

  // verify errors of this routine
  const errs = new Map<number, Set<number>>();
  for (const e of api.verify.errors) {
    if (e.rung === undefined || !e.routine || lc(e.routine) !== lc(routine)) continue;
    if (e.program && lc(e.program) !== lc(program)) continue;
    let s = errs.get(e.rung);
    if (!s) errs.set(e.rung, (s = new Set()));
    if (e.element !== undefined) s.add(e.element);
  }

  // the instruction that caused a major fault is outlined like a verify error
  const f = c.majorFault;
  if (inSync && f && f.rung !== undefined && f.routine && lc(f.routine) === lc(routine) && (!f.program || lc(f.program) === lc(program))) {
    let s = errs.get(f.rung);
    if (!s) errs.set(f.rung, (s = new Set()));
    if (f.element !== undefined) s.add(f.element);
  }

  // ------------------------------------------------------------------ selection
  const n = rungs.length;
  const sel = selected !== null && selected < n ? selected : null;
  const range: [number, number] | null = sel === null ? null : extent !== null && extent < n && extent !== sel ? [Math.min(sel, extent), Math.max(sel, extent)] : [sel, sel];
  const curEl = selEl && sel !== null && selEl.rung === sel ? selEl : null;

  const proj = () => api.bay.project;
  const rungsNow = () => getRoutine(proj(), program, routine)?.rungs ?? [];
  const parseNow = (i: number) => {
    const rd = rungsNow()[i];
    return rd ? tryParseRung(rd.text ?? '') : null;
  };
  const focusList = () => scrollRef.current?.focus({ preventScroll: true });
  const apply = (p: ProjectDef) => api.apply(p);
  const writeRung = (i: number, rung: Rung, base: ProjectDef = proj()) => setRungText(base, program, routine, i, rungToText(rung));

  const selectRung = (i: number | null, shift = false) => {
    if (shift && sel !== null && i !== null) setExtent(i);
    else {
      onSelect(i);
      setExtent(null);
    }
    setSelEl(null);
  };
  const selectEl = (rung: number, id: number | null) => {
    onSelect(rung);
    setExtent(null);
    setSelEl(id === null ? null : { rung, id });
  };
  const rungBroken = (i: number) => {
    api.toast(`Rung ${i} has text errors: fix them in the text editor first (Ctrl+E)`, 'err');
    return true;
  };

  /** Open the operand editor of an instruction (when it has operands). */
  const openOps = (rung: number, id: number, focus = 0, el?: LadderElement) => {
    const e = el ?? (() => {
      const r = parseNow(rung);
      return r ? locate(r, id)?.el : undefined;
    })();
    if (!e || e.kind !== 'instr') return;
    if (!e.operands.length && !getInstruction(e.mnemonic)?.variadic) return;
    setEdit(null);
    setComment(null);
    setOpEdit({ rung, id, focus, nonce: Math.random() });
  };

  const closeOps = () => {
    setOpEdit(null);
    focusList();
  };

  const commitOps = (rung: number, id: number, ops: string[], outside = false) => {
    setOpEdit(null);
    const r = parseNow(rung);
    const next = r && setOperands(r, id, ops);
    if (!next) return;
    if (!roundTrips(next)) {
      api.toast('That operand text would break the rung (check brackets, commas and semicolons)', 'err');
      return;
    }
    if (!sameElements(r.elements, next.elements)) apply(writeRung(rung, next));
    if (!outside) focusList();
  };

  // ------------------------------------------------------------------ text editor (advanced)
  const openEditor = (r: number, text?: string, selRange?: [number, number]) => {
    setComment(null);
    setOpEdit(null);
    const t = text ?? normalizeRungText(rungsNow()[r]?.text ?? '');
    setEdit({ rung: r, text: t === ';' ? '' : t, sel: selRange, nonce: Math.random() });
    onSelect(r);
    setExtent(null);
  };

  const acceptEdit = () => {
    if (!edit) return;
    const src = edit.text.trim();
    try {
      const rung = parseRung(src);
      const text = rung.elements.length ? serializeRung(rung) : '';
      if (text !== (rungsNow()[edit.rung]?.text ?? '')) apply(setRungText(proj(), program, routine, edit.rung, text));
      setEdit(null);
      focusList();
    } catch (e) {
      if (e instanceof NeutralParseError) setEdit({ ...edit, error: { message: e.message, pos: e.pos } });
      else setEdit({ ...edit, error: { message: String(e), pos: 0 } });
    }
  };

  const cancelEdit = () => {
    setEdit(null);
    focusList();
  };

  const openComment = (i: number) => {
    setEdit(null);
    setOpEdit(null);
    onSelect(i);
    setComment({ rung: i, text: rungsNow()[i]?.comment ?? '' });
  };

  // ------------------------------------------------------------------ rung edits
  const setRungs = (defs: RungDef[], base: ProjectDef = proj()) => setRoutineRungs(base, program, routine, defs);

  /** Insert rungs at `at`; selects them. */
  const insertRungs = (at: number, defs: RungDef[], base: ProjectDef = proj()) => {
    const cur = getRoutine(base, program, routine)?.rungs ?? [];
    const k = Math.max(0, Math.min(at, cur.length));
    const next = [...cur.slice(0, k), ...defs.map((d) => ({ ...d })), ...cur.slice(k)];
    apply(setRungs(next, base));
    onSelect(k);
    setExtent(defs.length > 1 ? k + defs.length - 1 : null);
    setSelEl(null);
    return k;
  };

  const addRung = (after: number | null) => {
    const at = after === null ? rungsNow().length : after + 1;
    insertRungs(at, [{ text: '' }]);
  };

  const deleteRange = (a: number, b: number) => {
    const cur = rungsNow();
    apply(setRungs([...cur.slice(0, a), ...cur.slice(b + 1)]));
    setEdit(null);
    setComment(null);
    setOpEdit(null);
    const left = cur.length - (b - a + 1);
    selectRung(left <= 0 ? null : Math.min(a, left - 1));
    api.toast(a === b ? `Rung ${a} deleted (Ctrl+Z undoes)` : `Rungs ${a}-${b} deleted (Ctrl+Z undoes)`, 'info');
  };

  const moveRange = (dir: -1 | 1): boolean => {
    if (!range) return false;
    const [a, b] = range;
    const cur = rungsNow();
    if ((dir < 0 && a === 0) || (dir > 0 && b >= cur.length - 1)) return false;
    const next = [...cur];
    const block = next.splice(a, b - a + 1);
    next.splice(a + dir, 0, ...block);
    apply(setRungs(next));
    if (sel !== null) onSelect(sel + dir);
    if (extent !== null) setExtent(extent + dir);
    setSelEl((s) => (s ? { rung: s.rung + dir, id: s.id } : s));
    return true;
  };

  /** Move (or copy) rungs a..b of a routine so they start at index `at` of this routine. */
  const moveRungsTo = (src: { program: string; routine: string; from: number; to: number }, at: number, copy: boolean) => {
    const same = lc(src.program) === lc(program) && lc(src.routine) === lc(routine);
    const p0 = proj();
    const srcRungs = getRoutine(p0, src.program, src.routine)?.rungs ?? [];
    const block = srcRungs.slice(src.from, src.to + 1).map((r) => ({ ...r }));
    if (!block.length) return;
    if (same) {
      const cur = [...srcRungs];
      if (copy) {
        insertRungs(at, block);
        return;
      }
      if (at >= src.from && at <= src.to + 1) return;
      cur.splice(src.from, block.length);
      const k = at > src.to ? at - block.length : at;
      cur.splice(k, 0, ...block);
      apply(setRungs(cur));
      onSelect(k);
      setExtent(block.length > 1 ? k + block.length - 1 : null);
      setSelEl(null);
      return;
    }
    let base = p0;
    if (!copy) base = setRoutineRungs(p0, src.program, src.routine, [...srcRungs.slice(0, src.from), ...srcRungs.slice(src.to + 1)]);
    insertRungs(at, block, base);
  };

  // ------------------------------------------------------------------ instruction edits
  /** Insert a new instruction from the toolbox / quick add at the selection. */
  const insertNew = (mnemonic: string): boolean => {
    if (mnemonic === DRAG_RUNG) {
      addRung(range ? range[1] : null);
      return true;
    }
    if (mnemonic === DRAG_BRANCH) return addBranch();
    if (edit) {
      // the text editor is open: insert at its caret
      const inp = inputRef.current;
      const at = inp?.selectionStart ?? edit.text.length;
      const before = edit.text.slice(0, at);
      const after = edit.text.slice(at);
      const ins = insertInstructionText('', mnemonic).text.replace(/ ;$/, '');
      const lead = before && !/\s$/.test(before) ? ' ' : '';
      const trail = after && !/^\s/.test(after) ? ' ' : '';
      const text = before + lead + ins + trail + after;
      const q = ins.indexOf('?');
      const s = before.length + lead.length + (q >= 0 ? q : ins.length);
      setEdit({ ...edit, text, error: undefined, sel: [s, q >= 0 ? s + 1 : s], nonce: Math.random() });
      return true;
    }
    const el = blankElement(mnemonic, proj());
    noteRecent(mnemonic);
    const cur = rungsNow();
    if (sel === null || !cur.length) {
      const k = insertRungs(sel === null ? cur.length : sel + 1, [{ text: rungToText([el]) }]);
      selectEl(k, 0);
      openOps(k, 0, 0, el);
      return true;
    }
    const r = parseNow(sel);
    if (!r) return rungBroken(sel);
    const slot = curEl ? slotOf(r, curEl.id, true) : defaultSlot(r, mnemonic);
    const res = slot && insertAt(r, slot, [el]);
    if (!res) return false;
    apply(writeRung(sel, res.rung));
    selectEl(sel, res.ids[0]);
    openOps(sel, res.ids[0], 0, el);
    return true;
  };

  /** Ctrl+B: branch around the selected instruction / a leg on the selected branch / an empty branch. */
  const addBranch = (): boolean => {
    if (sel === null) return false;
    const r = parseNow(sel);
    if (!r) return rungBroken(sel);
    if (curEl) {
      const at = locate(r, curEl.id);
      if (!at) return false;
      if (at.el.kind === 'branch') {
        const res = addLeg(r, curEl.id);
        if (!res) return false;
        apply(writeRung(sel, res.rung));
        return true;
      }
      const res = wrapInBranch(r, curEl.id);
      if (!res) return false;
      apply(writeRung(sel, res.rung));
      selectEl(sel, res.branchId);
      return true;
    }
    const res = insertAt(r, defaultSlot(r, 'XIC'), [emptyBranch()]);
    if (!res) return false;
    apply(writeRung(sel, res.rung));
    selectEl(sel, res.ids[0]);
    return true;
  };

  const addLegTo = (rung: number, branchId: number) => {
    const r = parseNow(rung);
    const res = r && addLeg(r, branchId);
    if (res) apply(writeRung(rung, res.rung));
  };

  const deleteElement = (rung: number, id: number) => {
    const r = parseNow(rung);
    const next = r && removeElement(r, id);
    if (!next) return;
    apply(writeRung(rung, next));
    setOpEdit(null);
    // keep a selection at the same place when something is there
    const ids = instructionIds(next);
    const keep = ids.includes(id) ? id : ids.filter((x) => x < id).pop();
    selectEl(rung, keep ?? null);
  };

  // ------------------------------------------------------------------ clipboard
  const copySel = (): boolean => {
    if (curEl) {
      const r = parseNow(curEl.rung);
      const el = r && locate(r, curEl.id)?.el;
      if (!el) return false;
      const text = elementsText([el]);
      setLadderClip({ kind: 'elements', elements: cloneElements([el]), text });
      writeClipboard(text);
      return true;
    }
    if (!range) return false;
    const defs = rungsNow()
      .slice(range[0], range[1] + 1)
      .map((d) => ({ ...d }));
    const text = routineAsText(defs);
    setLadderClip({ kind: 'rungs', rungs: defs, text });
    writeClipboard(text);
    return true;
  };

  const cutSel = (): boolean => {
    if (!copySel()) return false;
    if (curEl) deleteElement(curEl.rung, curEl.id);
    else if (range) deleteRange(range[0], range[1]);
    return true;
  };

  /** Paste elements after the selected instruction (before with `before`), else into the selected rung, else a new rung. */
  const pasteElements = (elements: LadderElement[], before = false): boolean => {
    if (!elements.length) return false;
    const cur = rungsNow();
    if (sel === null || !cur.length) {
      const k = insertRungs(cur.length, [{ text: rungToText(elements) }]);
      selectEl(k, 0);
      return true;
    }
    const r = parseNow(sel);
    if (!r) return rungBroken(sel);
    const first = elements[0];
    const slot = curEl ? slotOf(r, curEl.id, !before) : defaultSlot(r, first.kind === 'instr' ? first.mnemonic : 'OTE');
    const res = slot && insertAt(r, slot, elements);
    if (!res) return false;
    apply(writeRung(sel, res.rung));
    selectEl(sel, res.ids[0]);
    return true;
  };

  const pasteRungs = (defs: RungDef[], before = false): boolean => {
    if (!defs.length) return false;
    const at = range ? (before ? range[0] : range[1] + 1) : rungsNow().length;
    insertRungs(at, defs);
    return true;
  };

  const pasteClip = (before = false): boolean => {
    const cl = ladderClip();
    if (!cl) return false;
    return cl.kind === 'elements' ? pasteElements(cloneElements(cl.elements), before) : pasteRungs(cl.rungs, before);
  };

  /** Paste neutral text from the system clipboard: rungs when it has ';', else instructions. */
  const pasteText = (text: string): boolean => {
    const t = text.trim();
    if (!t) return false;
    try {
      if (t.includes(';') || t.includes('\n')) {
        const parsed = parseRoutineText(t);
        if (!parsed.length) return false;
        return pasteRungs(parsed.map((r) => ({ text: rungToText(r), ...(r.comment ? { comment: r.comment } : {}) })));
      }
      const r = parseRung(t);
      return pasteElements(r.elements);
    } catch {
      return false;
    }
  };

  const duplicate = (): boolean => {
    if (curEl) {
      const r = parseNow(curEl.rung);
      const res = r && duplicateElement(r, curEl.id);
      if (!res) return false;
      apply(writeRung(curEl.rung, res.rung));
      selectEl(curEl.rung, res.id);
      return true;
    }
    if (!range) return false;
    const defs = rungsNow()
      .slice(range[0], range[1] + 1)
      .map((d) => ({ ...d }));
    insertRungs(range[1] + 1, defs);
    return true;
  };

  const deleteSel = (): boolean => {
    if (curEl) {
      deleteElement(curEl.rung, curEl.id);
      return true;
    }
    if (!range) return false;
    deleteRange(range[0], range[1]);
    return true;
  };

  // ------------------------------------------------------------------ commands (bus, menus, keys)
  const runCommand = (cmd: LadderCommand): boolean => {
    if (textMode) return false;
    switch (cmd.kind) {
      case 'insert':
        return insertNew(cmd.mnemonic);
      case 'addRung':
        addRung(range ? range[1] : null);
        return true;
      case 'addBranch':
        return addBranch();
      case 'cut':
        return cutSel();
      case 'copy':
        return copySel();
      case 'paste':
        return pasteClip();
      case 'delete':
        return deleteSel();
      case 'duplicate':
        return duplicate();
      case 'moveUp':
        return moveRange(-1);
      case 'moveDown':
        return moveRange(1);
      case 'editText':
        if (sel === null) return false;
        openEditor(sel);
        return true;
    }
  };
  runRef.current = runCommand;

  // ------------------------------------------------------------------ drag and drop
  const setDrop = (d: DropState | null) => {
    if (dropKey(d) === dropKey(dropRef.current)) return;
    dropRef.current = d;
    setDropState(d);
  };

  const endDrag = () => {
    setLadderDrag(null);
    setDragging(null);
    setDrop(null);
  };

  /** Drag over a rung row (gutter, body) or the end row: work out the drop target. */
  const rowDragOver = (e: React.DragEvent, i: number, row: HTMLElement, canvas: HTMLElement | null, layout: RungLayout | null) => {
    const kind = classify(e);
    if (!kind || kind === 'tag') return;
    e.stopPropagation();
    const rr = row.getBoundingClientRect();
    const y = e.clientY - rr.top;
    const between = i >= n ? n : y < rr.height / 2 ? i : i + 1;
    const inGutter = e.clientX - rr.left < GUTTER;
    let next: DropState | null = null;
    if (i >= n || kind === 'rungs' || kind === 'new-rung' || inGutter || !layout || !canvas) {
      next = kind === 'new-branch' ? null : { kind: 'between', index: between };
    } else {
      const cr = canvas.getBoundingClientRect();
      const px = e.clientX - cr.left;
      const py = e.clientY - cr.top;
      const d = ladderDrag();
      const own = d && d.kind === 'element' && lc(d.program) === lc(program) && lc(d.routine) === lc(routine) && d.rung === i ? d.id : undefined;
      const hit = hitDrop(layout.targets, px, py, kind === 'new-branch' ? 'branch' : 'instr', own);
      const edge = 5;
      if ((y < edge || y > rr.height - edge) && hit?.kind !== 'leg' && kind !== 'new-branch') next = { kind: 'between', index: between };
      else if (hit) {
        next = { kind: 'rung', rung: i, hit };
        // a move of an element into itself is no target
        if (own !== undefined) {
          const r = parseNow(i);
          if (!r || !moveElementTo(r, own, hit as EditTarget)) next = null;
        }
      }
    }
    if (!next) {
      e.dataTransfer.dropEffect = 'none';
      setDrop(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = kind.startsWith('new') ? 'copy' : e.ctrlKey || e.metaKey ? 'copy' : 'move';
    setDrop(next);
  };

  /** Drop: insert / move / copy at the target worked out by the last dragover. */
  const doDrop = (e: React.DragEvent) => {
    const kind = classify(e);
    const target0 = dropRef.current;
    endDrag();
    if (!kind || kind === 'tag' || !target0) return;
    e.preventDefault();
    e.stopPropagation();
    activate();
    const copy = e.ctrlKey || e.metaKey;
    if (kind === 'new-instr' || kind === 'new-branch' || kind === 'new-rung') {
      const d = ladderDrag();
      const mnemonic = e.dataTransfer.getData(DND_INSTR) || (d && d.kind === 'new' ? d.mnemonic : '');
      if (!mnemonic) return;
      dropNew(mnemonic, target0);
    } else {
      const pl = readPayload(e);
      if (!pl) return;
      if (pl.type === 'rungs') {
        if (target0.kind === 'between') moveRungsTo(pl, target0.index, copy);
      } else dropElement(pl, target0, copy);
    }
    focusList();
  };

  const dropNew = (mnemonic: string, t: DropState) => {
    if (mnemonic !== DRAG_RUNG && mnemonic !== DRAG_BRANCH) noteRecent(mnemonic);
    if (t.kind === 'between') {
      if (mnemonic === DRAG_RUNG) {
        insertRungs(t.index, [{ text: '' }]);
        return;
      }
      if (mnemonic === DRAG_BRANCH) return;
      const el = blankElement(mnemonic, proj());
      const k = insertRungs(t.index, [{ text: rungToText([el]) }]);
      selectEl(k, 0);
      openOps(k, 0, 0, el);
      return;
    }
    const r = parseNow(t.rung);
    if (!r) {
      rungBroken(t.rung);
      return;
    }
    if (mnemonic === DRAG_RUNG) {
      insertRungs(t.rung + 1, [{ text: '' }]);
      return;
    }
    if (mnemonic === DRAG_BRANCH) {
      const h = t.hit;
      let next: Rung | null = null;
      let bid = -1;
      if (h.kind === 'wrap') {
        const res = wrapInBranch(r, h.id);
        if (res) [next, bid] = [res.rung, res.branchId];
      } else if (h.kind === 'leg') {
        const res = addLeg(r, h.branch);
        if (res) [next, bid] = [res.rung, h.branch];
      } else {
        const res = insertAt(r, h.slot, [emptyBranch()]);
        if (res) [next, bid] = [res.rung, res.ids[0]];
      }
      if (!next) return;
      apply(writeRung(t.rung, next));
      selectEl(t.rung, bid);
      return;
    }
    const el = blankElement(mnemonic, proj());
    const res = placeElements(r, t.hit as EditTarget, [el]);
    if (!res) return;
    apply(writeRung(t.rung, res.rung));
    selectEl(t.rung, res.ids[0]);
    openOps(t.rung, res.ids[0], 0, el);
  };

  const dropElement = (src: Extract<LadderPayload, { type: 'element' }>, t: DropState, copy: boolean) => {
    const p0 = proj();
    const srcDef = getRoutine(p0, src.program, src.routine)?.rungs[src.rung];
    if (!srcDef || (srcDef.text ?? '') !== src.text) {
      api.toast('The rung changed while dragging: nothing was moved', 'info');
      return;
    }
    const srcRung = tryParseRung(src.text);
    const el = srcRung && locate(srcRung, src.id)?.el;
    if (!srcRung || !el) return;
    const sameRoutine = lc(src.program) === lc(program) && lc(src.routine) === lc(routine);
    // same rung: one edit of the rung
    if (sameRoutine && t.kind === 'rung' && t.rung === src.rung) {
      const res = moveElementTo(srcRung, src.id, t.hit as EditTarget, copy);
      if (!res) return;
      if (rungToText(res.rung) !== (srcDef.text ?? '')) apply(writeRung(t.rung, res.rung));
      selectEl(t.rung, res.id);
      return;
    }
    // another rung or routine: remove from the source (unless copying), then place
    let base = p0;
    if (!copy) {
      const left = removeElement(srcRung, src.id);
      if (!left) return;
      base = setRungText(p0, src.program, src.routine, src.rung, rungToText(left));
    }
    const piece = cloneElements(el);
    if (t.kind === 'between') {
      insertRungs(t.index, [{ text: rungToText([piece]) }], base);
      selectEl(Math.max(0, Math.min(t.index, rungsNow().length - 1)), 0);
      return;
    }
    const dstDef = getRoutine(base, program, routine)?.rungs[t.rung];
    const dst = dstDef ? tryParseRung(dstDef.text ?? '') : null;
    if (!dst) {
      rungBroken(t.rung);
      return;
    }
    const res = placeElements(dst, t.hit as EditTarget, [piece]);
    if (!res) return;
    apply(writeRung(t.rung, res.rung, base));
    selectEl(t.rung, res.ids[0]);
  };

  const startElementDrag = (e: React.DragEvent, rung: number, id: number, el: LadderElement) => {
    e.stopPropagation();
    const text = rungsNow()[rung]?.text ?? '';
    const pl: LadderPayload = { type: 'element', program, routine, rung, id, text };
    e.dataTransfer.setData(DND_LADDER, JSON.stringify(pl));
    e.dataTransfer.setData('text/plain', elementsText([el]));
    e.dataTransfer.effectAllowed = 'copyMove';
    setLadderDrag({ kind: 'element', program, routine, rung, id, text, label: instrLabel(el) });
    setGhost(e, instrLabel(el));
    setOpEdit(null);
    selectEl(rung, id);
    setTimeout(() => setDragging({ rung, id }), 0);
  };

  const startRungDrag = (e: React.DragEvent, i: number) => {
    e.stopPropagation();
    const [a, b] = range && i >= range[0] && i <= range[1] ? range : [i, i];
    const defs = rungsNow().slice(a, b + 1);
    const pl: LadderPayload = { type: 'rungs', program, routine, from: a, to: b };
    e.dataTransfer.setData(DND_LADDER, JSON.stringify(pl));
    e.dataTransfer.setData('text/plain', routineAsText(defs));
    e.dataTransfer.effectAllowed = 'copyMove';
    setLadderDrag({ kind: 'rungs', program, routine, from: a, to: b });
    setGhost(e, a === b ? `Rung ${a}` : `Rungs ${a}-${b}`);
    if (!(range && i >= range[0] && i <= range[1])) selectRung(i);
    setTimeout(() => setDragging({ rung: a, id: null, to: b }), 0);
  };

  /** A tag dropped on an operand sets it. */
  const dropTag = (rung: number, id: number, index: number, path: string) => {
    const r = parseNow(rung);
    const next = r && setOperand(r, id, index, operandFromTagPath(path, program));
    if (!next || !roundTrips(next)) return;
    apply(writeRung(rung, next));
    selectEl(rung, id);
  };

  // ------------------------------------------------------------------ context menus
  const openMenu = (e: React.MouseEvent, t: MenuTarget) => {
    e.preventDefault();
    e.stopPropagation();
    activate();
    setOpEdit(null);
    setMenu({ x: e.clientX, y: e.clientY, items: menuItems(t) });
  };

  const menuItems = (t: MenuTarget): MenuItem[] => {
    const cl = ladderClip();
    const items: MenuItem[] = [];
    if (t.kind === 'instr' || t.kind === 'branch') {
      const r = parseNow(t.rung);
      const at = r ? locate(r, t.id) : undefined;
      if (!r || !at) return [{ header: 'Nothing here' }];
      const el = at.el;
      items.push({ header: el.kind === 'instr' ? instrLabel(el) : `Branch on rung ${t.rung}` });
      if (el.kind === 'instr') {
        items.push({ label: 'Edit operands', keys: 'Enter', disabled: !el.operands.length, action: () => openOps(t.rung, t.id) });
      }
      items.push(
        'sep',
        { label: 'Cut', keys: 'Ctrl+X', action: () => cutSel() },
        { label: 'Copy', keys: 'Ctrl+C', action: () => copySel() },
        { label: 'Paste before', disabled: !cl, action: () => pasteClip(true) },
        { label: 'Paste after', keys: 'Ctrl+V', disabled: !cl, action: () => pasteClip(false) },
        { label: el.kind === 'instr' ? 'Duplicate instruction' : 'Duplicate branch', action: () => duplicate() },
        { label: el.kind === 'instr' ? 'Delete instruction' : 'Delete branch', keys: 'Del', danger: true, action: () => deleteElement(t.rung, t.id) },
        'sep',
      );
      if (el.kind === 'branch') items.push({ label: 'Add leg', keys: 'Ctrl+B', action: () => addLegTo(t.rung, t.id) });
      items.push({
        label: el.kind === 'instr' ? 'Add branch around it' : 'Add branch around the branch',
        keys: el.kind === 'instr' ? 'Ctrl+B' : undefined,
        action: () => {
          const res = wrapInBranch(r, t.id);
          if (res) {
            apply(writeRung(t.rung, res.rung));
            selectEl(t.rung, res.branchId);
          }
        },
      });
      if (at.ref.branch !== null) {
        const bid = at.ref.branch;
        items.push({ label: 'Add leg to this branch', action: () => addLegTo(t.rung, bid) });
      }
      if (el.kind === 'instr') {
        const tags = [...new Set(el.operands.map((o) => o.trim()).filter((o) => isTagOperand(o)))].slice(0, 3);
        if (tags.length) items.push('sep');
        for (const tg of tags) items.push({ label: `Add ${tg} to Watch`, action: () => api.addWatch(tg) });
        for (const tg of tags) {
          const found = findTag(proj(), program, tg.replace(/[.[].*$/, ''));
          items.push({
            label: found ? `Go to ${found.tag.name} in ${found.scope ? 'Program' : 'Controller'} Tags` : `Go to tag ${tg}`,
            disabled: !found,
            action: () => found && api.openTags(found.scope),
          });
        }
      }
      items.push('sep', { label: 'Edit rung as text', keys: 'Ctrl+E', action: () => openEditor(t.rung) }, { label: 'Edit rung comment', action: () => openComment(t.rung) });
      return items;
    }
    if (t.kind === 'rung') {
      const i = t.rung;
      const inR = range && i >= range[0] && i <= range[1];
      const many = inR && range && range[1] > range[0];
      const what = many && range ? `Rungs ${range[0]}-${range[1]}` : `Rung ${i}`;
      items.push(
        { header: what },
        { label: 'Add rung above', action: () => insertRungs(i, [{ text: '' }]) },
        { label: 'Add rung below', keys: 'Insert', action: () => insertRungs(i + 1, [{ text: '' }]) },
        { label: 'Add branch', keys: 'Ctrl+B', action: () => addBranch() },
        'sep',
        { label: 'Cut', keys: 'Ctrl+X', action: () => cutSel() },
        { label: 'Copy', keys: 'Ctrl+C', action: () => copySel() },
        { label: cl?.kind === 'elements' ? 'Paste instruction(s)' : 'Paste rung(s) above', disabled: !cl, action: () => pasteClip(true) },
        { label: cl?.kind === 'elements' ? 'Paste instruction(s) at the end' : 'Paste rung(s) below', keys: 'Ctrl+V', disabled: !cl, action: () => pasteClip(false) },
        { label: many ? 'Duplicate rungs' : 'Duplicate rung', keys: 'Ctrl+Shift+D', action: () => duplicate() },
        { label: many ? 'Delete rungs' : 'Delete rung', keys: 'Del', danger: true, action: () => deleteSel() },
        'sep',
        { label: 'Move up', keys: 'Alt+↑', disabled: !range || range[0] === 0, action: () => moveRange(-1) },
        { label: 'Move down', keys: 'Alt+↓', disabled: !range || range[1] >= n - 1, action: () => moveRange(1) },
        'sep',
        { label: 'Edit rung as text', keys: 'Ctrl+E', action: () => openEditor(i) },
        { label: 'Edit rung comment', action: () => openComment(i) },
      );
      return items;
    }
    items.push(
      { header: routine },
      { label: 'Add rung', keys: 'Insert', action: () => addRung(null) },
      { label: 'Paste', keys: 'Ctrl+V', disabled: !cl, action: () => pasteClip(false) },
      'sep',
      { label: 'Routine as text…', action: () => setTextMode({ text: routineAsText(rungsNow()) }) },
    );
    return items;
  };

  // ------------------------------------------------------------------ keyboard
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key;
    const lk = key.length === 1 ? key.toLowerCase() : key;
    // the workstation's keys (save, open, download, undo/redo, help) are never handled here
    if (ctrl && ['z', 'y', 's', 'o'].includes(lk)) return;
    if (ctrl && lk === 'd' && !e.shiftKey) return;
    if (key === 'F1') return;
    let done = true;
    const r = sel !== null ? parsed[sel] : null;
    if (e.altKey && !ctrl && (key === 'ArrowUp' || key === 'ArrowDown')) {
      moveRange(key === 'ArrowUp' ? -1 : 1);
    } else if (e.altKey) {
      done = false;
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!n) done = false;
      else {
        const dir = key === 'ArrowDown' ? 1 : -1;
        if (e.shiftKey && sel !== null) {
          const end = extent ?? sel;
          setExtent(Math.max(0, Math.min(n - 1, end + dir)));
          setSelEl(null);
        } else selectRung(sel === null ? (dir > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, (range ? (dir > 0 ? range[1] : range[0]) : sel) + dir)));
      }
    } else if (key === 'ArrowRight' || key === 'ArrowLeft') {
      if (sel === null || !r) done = false;
      else {
        const ids = instructionIds(r);
        if (!ids.length) done = false;
        else {
          const at = curEl ? ids.indexOf(curEl.id) : -1;
          const dir = key === 'ArrowRight' ? 1 : -1;
          if (at < 0) selectEl(sel, dir > 0 ? ids[0] : ids[ids.length - 1]);
          else if (at + dir >= 0 && at + dir < ids.length) selectEl(sel, ids[at + dir]);
          else if (dir > 0 && sel < n - 1) {
            const nr = parsed[sel + 1];
            const nid = nr ? instructionIds(nr)[0] : undefined;
            selectEl(sel + 1, nid ?? null);
          } else if (dir < 0 && sel > 0) {
            const pr = parsed[sel - 1];
            const pids = pr ? instructionIds(pr) : [];
            selectEl(sel - 1, pids.length ? pids[pids.length - 1] : null);
          }
        }
      }
    } else if (key === 'Home' || key === 'End') {
      if (!n) done = false;
      else if (e.shiftKey && sel !== null) setExtent(key === 'Home' ? 0 : n - 1);
      else selectRung(key === 'Home' ? 0 : n - 1);
    } else if (key === 'Enter' && ctrl) {
      addRung(range ? range[1] : null);
    } else if (key === 'Enter' || key === 'F2') {
      if (curEl) openOps(curEl.rung, curEl.id);
      else if (sel !== null && r) {
        const ids = instructionIds(r);
        if (ids.length) {
          selectEl(sel, ids[0]);
          openOps(sel, ids[0]);
        } else openEditor(sel);
      } else if (sel !== null) openEditor(sel);
      else done = false;
    } else if (key === 'Insert') {
      addRung(range ? range[1] : null);
    } else if (ctrl && lk === 'b') {
      if (!addBranch()) api.toast('Select an instruction or a rung first', 'info');
    } else if (key === 'Delete' || key === 'Backspace') {
      done = deleteSel();
    } else if (ctrl && lk === 'c' && !e.shiftKey) {
      done = copySel();
    } else if (ctrl && lk === 'x' && !e.shiftKey) {
      done = cutSel();
    } else if (ctrl && lk === 'v' && !e.shiftKey) {
      // let the browser fire 'paste' (system clipboard text); fall back to the ladder clipboard
      pendingPaste.current = true;
      setTimeout(() => {
        if (!pendingPaste.current) return;
        pendingPaste.current = false;
        runRef.current({ kind: 'paste' });
      }, 40);
      e.stopPropagation();
      return;
    } else if (ctrl && e.shiftKey && lk === 'd') {
      done = duplicate();
    } else if (ctrl && lk === 'e') {
      if (sel !== null) openEditor(sel);
      else done = false;
    } else if (ctrl && lk === 'a') {
      if (n) {
        onSelect(0);
        setExtent(n - 1);
        setSelEl(null);
      }
    } else if (key === 'Escape') {
      if (curEl) setSelEl(null);
      else if (extent !== null && extent !== sel) setExtent(null);
      else if (sel !== null) selectRung(null);
      else done = false;
    } else if (!ctrl && key.length === 1 && /[a-z]/i.test(key)) {
      setQuick({ text: key.toUpperCase(), hi: 0 });
    } else done = false;
    if (done) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    if (e.target !== e.currentTarget) return;
    pendingPaste.current = false;
    e.preventDefault();
    const text = e.clipboardData?.getData('text/plain') ?? '';
    const cl = ladderClip();
    if (text && (!cl || text.trim() !== cl.text.trim()) && pasteText(text)) return;
    if (!pasteClip()) {
      if (text) api.toast('The clipboard does not hold ladder rungs or instructions', 'info');
    }
  };

  // ------------------------------------------------------------------ routine as text
  if (textMode) {
    const applyText = () => {
      try {
        const parsedText = parseRoutineText(textMode.text);
        const defs: RungDef[] = parsedText.map((r) => {
          const d: RungDef = { text: r.elements.length ? serializeRung(r) : '' };
          if (r.comment) d.comment = r.comment;
          return d;
        });
        apply(setRoutineRungs(proj(), program, routine, defs));
        setTextMode(null);
        selectRung(null);
        api.toast(`${routine}: ${defs.length} rung(s) applied from text`, 'ok');
      } catch (e) {
        setTextMode({ ...textMode, error: e instanceof NeutralParseError ? e.message : String(e) });
      }
    };
    return (
      <div className="ws-ladder" onFocusCapture={activate} onPointerDownCapture={activate}>
        <div className="ws-ladder-bar">
          <span className="ws-bar-title">Routine text - {routine}</span>
          <span className="ws-hint">One rung per ';'. Lines starting with // are rung comments.</span>
          <span className="ws-flex" />
          <button className="ws-btn primary" onClick={applyText}>
            Apply
          </button>
          <button className="ws-btn" onClick={() => setTextMode(null)}>
            Cancel
          </button>
        </div>
        {textMode.error && <div className="ws-inline-err">{textMode.error}</div>}
        <textarea
          className="ws-routine-text"
          spellCheck={false}
          value={textMode.text}
          onChange={(e) => setTextMode({ text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setTextMode(null);
            } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              applyText();
            }
          }}
          autoFocus
        />
      </div>
    );
  }

  // ------------------------------------------------------------------ graphics
  const describe = (op: string | undefined) => describeOperand(project, program, op);
  const quickList = quick ? quickMatches(project, quick.text) : [];

  const rowCtx: RowCtx = {
    api,
    program,
    routine,
    selectRung,
    selectEl,
    openOps,
    closeOps,
    commitOps,
    openEditor,
    openMenu,
    rowDragOver,
    doDrop,
    startElementDrag,
    startRungDrag,
    endDrag,
    dropTag,
  };

  return (
    <div className="ws-ladder" onFocusCapture={activate} onPointerDownCapture={activate} style={{ position: 'relative' }}>
      <div className="ws-ladder-bar" onMouseDown={(e) => (e.target as HTMLElement).closest('button') && e.preventDefault()}>
        <button className="ws-btn" title="Add an empty rung below the selection (Insert)" onClick={() => addRung(range ? range[1] : null)}>
          + Rung
        </button>
        <button className="ws-btn" disabled={sel === null} title="Branch around the selected instruction, a leg on the selected branch, or an empty branch (Ctrl+B)" onClick={() => addBranch()}>
          + Branch
        </button>
        <button className="ws-btn" disabled={sel === null} title="Edit the selected rung as neutral text (Ctrl+E, or double-click the rung number)" onClick={() => sel !== null && openEditor(sel)}>
          Text
        </button>
        <button className="ws-btn" disabled={sel === null} title="Edit the rung comment" onClick={() => sel !== null && openComment(sel)}>
          Comment
        </button>
        <button className="ws-btn icon" disabled={!range || range[0] === 0} title="Move the selected rung(s) up (Alt+↑)" onClick={() => moveRange(-1)}>
          ▲
        </button>
        <button className="ws-btn icon" disabled={!range || range[1] >= n - 1} title="Move the selected rung(s) down (Alt+↓)" onClick={() => moveRange(1)}>
          ▼
        </button>
        <button className="ws-btn danger" disabled={sel === null} title={curEl ? 'Delete the selected instruction (Delete)' : 'Delete the selected rung(s) (Delete)'} onClick={() => deleteSel()}>
          Delete
        </button>
        <span className="ws-flex" />
        <span className={`ws-online-chip ${running ? 'run' : inSync ? 'sync' : 'off'}`}>{running ? 'Online - Run' : inSync ? 'Online' : c.project ? 'Edited offline' : 'Offline'}</span>
        <button className="ws-btn" title="Edit or paste the whole routine as neutral text" onClick={() => setTextMode({ text: routineAsText(rungs) })}>
          Routine as Text
        </button>
      </div>
      {showFavourites && (
        <div className="lx-favs" data-testid="ladder-favourites">
          {[DRAG_RUNG, DRAG_BRANCH].map((m) => (
            <button
              key={m}
              className="lx-fav struct"
              draggable
              title={m === DRAG_RUNG ? 'Rung: drag between rungs, or click to add one below the selection' : 'Branch: drop on an instruction to put a branch around it (or click: Ctrl+B)'}
              onDragStart={(e) => startToolDrag(e, m)}
              onDragEnd={(e) => {
                endToolDrag(e, m);
                endDrag();
              }}
              onClick={() => (m === DRAG_RUNG ? addRung(range ? range[1] : null) : addBranch() || api.toast('Select an instruction first', 'info'))}
            >
              <InstrIcon mnemonic={m} />
              {m === DRAG_RUNG ? 'Rung' : 'Branch'}
            </button>
          ))}
          <span className="lx-favs-sep" />
          {FAVOURITES.map((m) => (
            <button
              key={m}
              className="lx-fav"
              draggable
              data-mnemonic={m}
              title={`${m} - ${getInstruction(m)?.title ?? ''}\nDrag onto a rung, or click to add after the selection`}
              onDragStart={(e) => startToolDrag(e, m)}
              onDragEnd={(e) => {
                endToolDrag(e, m);
                endDrag();
              }}
              onClick={() => insertNew(m)}
            >
              <InstrIcon mnemonic={m} />
              {m}
            </button>
          ))}
          <span className="ws-hint">Drag onto a rung · more in the Toolbox · type a mnemonic to add</span>
        </div>
      )}
      {quick && (
        <div className="lx-quick" data-testid="quick-add">
          <input
            autoFocus
            value={quick.text}
            spellCheck={false}
            onChange={(e) => setQuick({ text: e.target.value.toUpperCase(), hi: 0 })}
            onBlur={() => setQuick(null)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                e.preventDefault();
                setQuick(null);
                focusList();
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const d = e.key === 'ArrowDown' ? 1 : -1;
                setQuick({ ...quick, hi: Math.max(0, Math.min(quickList.length - 1, quick.hi + d)) });
              } else if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                const exact = quickList.find((x) => x.mnemonic.toUpperCase() === quick.text.trim().toUpperCase());
                const pick = quickList[quick.hi] ?? exact;
                setQuick(null);
                if (pick) insertNew(pick.mnemonic);
                else focusList();
              }
            }}
          />
          <div className="lx-quick-list">
            {quickList.map((x, k) => (
              <div
                key={x.mnemonic}
                className={`lx-quick-item${k === quick.hi ? ' hi' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setQuick(null);
                  insertNew(x.mnemonic);
                }}
              >
                <InstrIcon mnemonic={x.mnemonic} />
                <span className="mn">{x.mnemonic}</span>
                <span className="ttl">{x.title}</span>
              </div>
            ))}
            {!quickList.length && <div className="lx-quick-hint">No instruction starts with '{quick.text}'.</div>}
          </div>
          <div className="lx-quick-hint">Enter adds it {curEl ? 'after the selected instruction' : sel !== null ? `to rung ${sel}` : 'on a new rung'} · Esc cancels</div>
        </div>
      )}
      <div
        className="ws-rungs"
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={onListKey}
        onPaste={onPaste}
        onDragOver={(e) => {
          // below the last rung: a new rung at the end
          const kind = classify(e);
          if (!kind || kind === 'tag' || kind === 'new-branch') return;
          e.preventDefault();
          e.dataTransfer.dropEffect = kind.startsWith('new') ? 'copy' : e.ctrlKey || e.metaKey ? 'copy' : 'move';
          setDrop({ kind: 'between', index: n });
        }}
        onDragLeave={(e) => {
          const to = e.relatedTarget as Node | null;
          if (!to || !e.currentTarget.contains(to)) setDrop(null);
        }}
        onDrop={doDrop}
        onContextMenu={(e) => openMenu(e, { kind: 'empty' })}
      >
        <div className="ws-rungs-inner">
          {rungs.map((rd, i) => (
            <RungRow
              key={i}
              ctx={rowCtx}
              index={i}
              def={rd}
              project={project}
              program={program}
              describe={describe}
              viewW={viewW}
              selected={sel === i}
              inRange={!!range && i >= range[0] && i <= range[1] && range[0] !== range[1]}
              selEl={curEl && curEl.rung === i ? curEl.id : null}
              errorEls={errs.get(i)}
              live={
                inSync
                  ? {
                      power: running && ls && ls.scanned[i] === scanId ? ls.power[i] : undefined,
                      rungIn: !!ls && ls.rungIn[i] === 1,
                      energized: running && !!ls && ls.scanned[i] === scanId,
                      read,
                    }
                  : null
              }
              edit={edit && edit.rung === i ? edit : null}
              comment={comment && comment.rung === i ? comment : null}
              opEdit={opEdit && opEdit.rung === i ? opEdit : null}
              marker={drop && drop.kind === 'rung' && drop.rung === i ? drop.hit : null}
              dropBefore={!!drop && drop.kind === 'between' && drop.index === i}
              dragging={dragging && dragging.id !== null && dragging.rung === i ? dragging.id : null}
              draggingRung={!!dragging && dragging.id === null && i >= dragging.rung && i <= (dragging.to ?? dragging.rung)}
              inputRef={inputRef}
              onEditChange={(text) => edit && setEdit({ ...edit, text, error: undefined, sel: undefined })}
              onAccept={acceptEdit}
              onCancel={cancelEdit}
              onCommentChange={(text) => setComment({ rung: i, text })}
              onCommentEdit={() => openComment(i)}
              onCommentSave={() => {
                if (!comment) return;
                apply(setRungComment(proj(), program, routine, i, comment.text));
                setComment(null);
                focusList();
              }}
              onCommentCancel={() => {
                setComment(null);
                focusList();
              }}
            />
          ))}
          <div
            className={`ws-rung end${sel === null && n === 0 ? ' sel' : ''}${n === 0 ? ' empty-routine' : ''}${drop && drop.kind === 'between' && drop.index === n ? ' lx-drop-before' : ''}`}
            onClick={() => selectRung(null)}
            onDoubleClick={() => addRung(null)}
            onDragOver={(e) => rowDragOver(e, n, e.currentTarget, null, null)}
            onDrop={doDrop}
          >
            <div className="ws-rung-gutter">
              <span className="num" />
            </div>
            <div className="ws-rung-body" style={{ minWidth: viewW + 8 }}>
              <div className="ws-rail l" />
              <div className="ws-rail r" style={{ left: viewW + 4 - 2 }} />
              {n === 0 ? (
                <div className="lx-start-hint">
                  <b>Empty routine.</b> Drag an instruction from the Toolbox (or the strip above) here to start the first rung, or press Insert for an empty rung.
                </div>
              ) : (
                <div className="ws-end-label">(End)</div>
              )}
            </div>
          </div>
        </div>
      </div>
      {menu && (
        <LadderContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          onClose={() => {
            setMenu(null);
            focusList();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------- one rung

interface RowCtx {
  api: WsApi;
  program: string;
  routine: string;
  selectRung(i: number | null, shift?: boolean): void;
  selectEl(rung: number, id: number | null): void;
  openOps(rung: number, id: number, focus?: number): void;
  closeOps(): void;
  commitOps(rung: number, id: number, ops: string[], outside?: boolean): void;
  openEditor(rung: number): void;
  openMenu(e: React.MouseEvent, t: MenuTarget): void;
  rowDragOver(e: React.DragEvent, i: number, row: HTMLElement, canvas: HTMLElement | null, layout: RungLayout | null): void;
  doDrop(e: React.DragEvent): void;
  startElementDrag(e: React.DragEvent, rung: number, id: number, el: LadderElement): void;
  startRungDrag(e: React.DragEvent, i: number): void;
  endDrag(): void;
  dropTag(rung: number, id: number, index: number, path: string): void;
}

interface RowProps {
  ctx: RowCtx;
  index: number;
  def: RungDef;
  project: ProjectDef;
  program: string;
  describe: (op: string | undefined) => ReturnType<typeof describeOperand>;
  viewW: number;
  selected: boolean;
  inRange: boolean;
  selEl: number | null;
  errorEls?: Set<number>;
  live: RungLive | null;
  edit: EditState | null;
  comment: { rung: number; text: string } | null;
  opEdit: { rung: number; id: number; focus: number; nonce: number } | null;
  marker: DropHit | null;
  dropBefore: boolean;
  dragging: number | null;
  draggingRung: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onEditChange(text: string): void;
  onAccept(): void;
  onCancel(): void;
  onCommentChange(text: string): void;
  onCommentEdit(): void;
  onCommentSave(): void;
  onCommentCancel(): void;
}

function RungRow(p: RowProps) {
  const { def, edit, ctx, index } = p;
  const rowRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const stored = useMemo(() => parseSafe(def.text ?? ''), [def.text]);
  const previewText = edit ? edit.text : null;
  const preview = useMemo(() => (previewText !== null ? parseSafe(previewText) : null), [previewText]);
  const shown = preview && preview.rung ? preview.rung : stored.rung;
  const isPreview = !!(preview && preview.rung && previewText !== null && normalizeRungText(previewText) !== normalizeRungText(def.text ?? ''));
  const layout: RungLayout | null = useMemo(
    () => (shown ? layoutRung(shown, p.describe, p.viewW) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, p.viewW, p.project],
  );
  const hasErr = !!p.errorEls || !!stored.error;
  const bodyW = Math.max(layout ? layout.width : 0, p.viewW + 8);
  const rightRail = layout ? layout.rightRailX : p.viewW + 2;
  const interactive = !!layout && !isPreview && !!stored.rung;
  const opItem = p.opEdit && layout ? layout.items.find((it) => it.id === p.opEdit!.id) : undefined;
  const opBox = opItem && layout ? layout.targets.elements.find((e) => e.id === opItem.id) : undefined;

  return (
    <div
      ref={rowRef}
      className={`ws-rung lx-rung${p.selected ? ' sel' : ''}${p.inRange ? ' in-range' : ''}${hasErr ? ' has-err' : ''}${p.dropBefore ? ' lx-drop-before' : ''}${p.draggingRung ? ' dragging-rung' : ''}`}
      data-rung={index}
      onClick={(e) => ctx.selectRung(index, e.shiftKey)}
      onContextMenu={(e) => {
        if (!p.inRange) ctx.selectRung(index);
        ctx.openMenu(e, { kind: 'rung', rung: index });
      }}
      onDragOver={(e) => ctx.rowDragOver(e, index, rowRef.current!, canvasRef.current, interactive ? layout : null)}
      onDrop={ctx.doDrop}
    >
      <div
        className="ws-rung-gutter"
        draggable
        title="Rung number: click to select (Shift for a range), drag to move (Ctrl copies), double-click to edit as text"
        onDragStart={(e) => ctx.startRungDrag(e, index)}
        onDragEnd={ctx.endDrag}
        onClick={(e) => {
          e.stopPropagation();
          ctx.selectRung(index, e.shiftKey);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          ctx.openEditor(index);
        }}
      >
        <span className="num">{index}</span>
        {hasErr && (
          <span className="err-mark" title="This rung has verify errors">
            e
          </span>
        )}
      </div>
      <div className="ws-rung-body" style={{ minWidth: bodyW }}>
        <div className="ws-rail l" />
        <div className="ws-rail r" style={{ left: rightRail - 1 }} />
        {p.comment ? (
          <div className="ws-comment-edit" style={{ width: Math.max(260, p.viewW - 24) }} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            <textarea
              value={p.comment.text}
              autoFocus
              rows={3}
              placeholder="Rung comment"
              onChange={(e) => p.onCommentChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  p.onCommentCancel();
                } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  p.onCommentSave();
                }
              }}
            />
            <div className="ws-row">
              <button className="ws-btn primary" onClick={p.onCommentSave}>
                Save Comment
              </button>
              <button className="ws-btn" onClick={p.onCommentCancel}>
                Cancel
              </button>
              <span className="ws-hint">Ctrl+Enter saves, Esc cancels</span>
            </div>
          </div>
        ) : (
          def.comment && (
            <div
              className="ws-rung-comment"
              title="Double-click to edit the comment"
              style={{ maxWidth: Math.max(240, Math.min(p.viewW - 20, rightRail - 30)) }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                p.onCommentEdit();
              }}
            >
              {def.comment}
            </div>
          )
        )}
        {edit && (
          <div className="ws-rung-edit" style={{ width: Math.max(300, p.viewW - 24) }} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            <div className="ws-row">
              <span className="ws-edit-label">Rung {index}</span>
              <input
                ref={p.inputRef}
                className={`ws-rung-input${edit.error ? ' bad' : ''}`}
                value={edit.text}
                spellCheck={false}
                placeholder="e.g. [XIC Start ,XIC Run ] XIC Stop OTE Run ;"
                onChange={(e) => p.onEditChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    p.onAccept();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    p.onCancel();
                  }
                }}
              />
              <button className="ws-btn primary" onClick={p.onAccept} title="Accept (Enter)">
                ✔
              </button>
              <button className="ws-btn" onClick={p.onCancel} title="Cancel (Esc)">
                ✖
              </button>
            </div>
            {edit.error ? (
              <div className="ws-parse-err">
                <div>✖ {edit.error.message}</div>
                <pre>
                  {edit.text}
                  {'\n'}
                  {' '.repeat(Math.max(0, Math.min(edit.error.pos, edit.text.length)))}^
                </pre>
              </div>
            ) : preview && preview.error ? (
              <div className="ws-hint pad">Typing... ({preview.error})</div>
            ) : (
              <div className="ws-hint pad">Enter accepts, Esc cancels. The graphics below preview the text.</div>
            )}
          </div>
        )}
        {layout ? (
          <div className="lx-canvas" ref={canvasRef} style={{ width: layout.width, height: layout.height }}>
            <RungView
              layout={layout}
              live={isPreview ? null : p.live}
              errorEls={isPreview ? undefined : p.errorEls}
              preview={isPreview}
              selected={interactive ? p.selEl : null}
              marker={interactive ? p.marker : null}
              dragging={interactive ? p.dragging : null}
            />
            {interactive && layout.items.length === 0 && (
              <div className="lx-empty-hint" style={{ left: (layout.targets.slots[0]?.x1 + layout.targets.slots[0]?.x2) / 2 || 200, top: layout.wireY }}>
                Empty rung: drag instructions onto the wire
              </div>
            )}
            {interactive && layout.items.map((it) => <InstrHit key={it.id} ctx={ctx} rung={index} it={it} layout={layout} selected={p.selEl === it.id} program={p.program} project={p.project} />)}
            {interactive &&
              layout.targets.branches.map((b) => {
                const y0 = b.legYs[0];
                const y1 = b.legYs[b.legYs.length - 1];
                const el = stored.rung ? locate(stored.rung, b.id)?.el : undefined;
                return [b.leftBar, b.rightBar].map((bx, k) => (
                  <div
                    key={`${b.id}:${k}`}
                    className="lx-bar"
                    style={{ left: bx - 5, top: y0 - 6, width: 10, height: y1 - y0 + 12 }}
                    title="Branch: click to select, drag to move (Ctrl copies), right-click for legs"
                    draggable
                    onMouseDown={(e) => e.button === 0 && ctx.selectEl(index, b.id)}
                    onClick={(e) => e.stopPropagation()}
                    onDragStart={(e) => el && ctx.startElementDrag(e, index, b.id, el)}
                    onDragEnd={ctx.endDrag}
                    onContextMenu={(e) => {
                      ctx.selectEl(index, b.id);
                      ctx.openMenu(e, { kind: 'branch', rung: index, id: b.id });
                    }}
                  />
                ));
              })}
            {interactive && p.opEdit && opItem && opBox && (
              <OperandEditor
                key={p.opEdit.nonce}
                api={ctx.api}
                program={ctx.program}
                routine={ctx.routine}
                rung={index}
                id={opItem.id}
                instr={opItem.instr}
                focus={p.opEdit.focus}
                left={Math.max(2, Math.min(opBox.x1, p.viewW - 390))}
                top={opBox.bottom + 6}
                onCommit={(ops, outside) => ctx.commitOps(index, opItem.id, ops, outside)}
                onCancel={ctx.closeOps}
              />
            )}
          </div>
        ) : (
          <div className="ws-rung-bad">
            <b>Rung text has errors:</b> {stored.error}
            <code>{def.text}</code>
            <span className="ws-hint">Double-click the rung number (or Ctrl+E) to fix the text.</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- instruction hit area

interface HitProps {
  ctx: RowCtx;
  rung: number;
  it: PlacedInstr;
  layout: RungLayout;
  selected: boolean;
  program: string;
  project: ProjectDef;
}

function InstrHit({ ctx, rung, it, layout, selected, program, project }: HitProps) {
  const [tagOver, setTagOver] = useState<number | null>(null);
  const box = layout.targets.elements.find((e) => e.id === it.id);
  if (!box) return null;
  const left = box.x1 + 2;
  const top = box.top - 2;
  const instr: LadderInstr = it.instr;
  const def = getInstruction(instr.mnemonic);
  const ops = operandBoxes(it);
  const tip = `${instr.mnemonic}${def ? ` - ${def.title}` : ''}${instr.operands.length ? `\n${instr.operands.map((o, i) => `${def?.operands[Math.min(i, def.operands.length - 1)]?.name ?? `Operand ${i}`}: ${o}`).join('\n')}` : ''}\nDouble-click or click an operand to edit · drag to move (Ctrl copies) · right-click for more`;
  const tagDrop = (index: number) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!dragHas(e, DND_TAG)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      if (tagOver !== index) setTagOver(index);
    },
    onDragLeave: () => setTagOver(null),
    onDrop: (e: React.DragEvent) => {
      const path = e.dataTransfer.getData(DND_TAG);
      setTagOver(null);
      if (!path) return;
      e.preventDefault();
      e.stopPropagation();
      ctx.dropTag(rung, it.id, index, path);
    },
  });
  // a tag dropped on a contact / coil sets its operand
  const whole = it.shape === 'symbol' && instr.operands.length ? tagDrop(0) : {};
  return (
    <div
      className={`lx-hit${selected ? ' sel' : ''}${tagOver === 0 && it.shape === 'symbol' ? ' tag-over' : ''}`}
      style={{ left, top, width: box.x2 - box.x1 - 4, height: box.bottom - box.top + 4 }}
      title={tip}
      draggable
      data-el={it.id}
      data-mnemonic={instr.mnemonic}
      onMouseDown={(e) => e.button === 0 && ctx.selectEl(rung, it.id)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        ctx.openOps(rung, it.id, 0);
      }}
      onContextMenu={(e) => {
        ctx.selectEl(rung, it.id);
        ctx.openMenu(e, { kind: 'instr', rung, id: it.id });
      }}
      onDragStart={(e) => ctx.startElementDrag(e, rung, it.id, instr)}
      onDragEnd={ctx.endDrag}
      {...whole}
    >
      {ops.map((ob) => {
        const text = (instr.operands[ob.index] ?? '').trim();
        const isTag = (isTagOperand(text) && !!findTag(project, program, text.replace(/[.[].*$/, ''))) || /^[A-Za-z_]\w*:/.test(text);
        return (
          <div
            key={ob.index}
            className={`lx-op${isTag ? ' tag' : ''}${tagOver === ob.index ? ' tag-over' : ''}`}
            style={{ left: ob.x - left, top: ob.y - top, width: ob.w, height: ob.h }}
            title={isTag ? `${text}: click to edit, drag to a watch table` : 'Click to edit'}
            draggable={isTag}
            onClick={(e) => {
              e.stopPropagation();
              ctx.selectEl(rung, it.id);
              ctx.openOps(rung, it.id, ob.index);
            }}
            onDragStart={(e) => {
              if (!isTag) return;
              e.stopPropagation();
              e.dataTransfer.setData(DND_TAG, text);
              e.dataTransfer.setData('text/plain', text);
              e.dataTransfer.effectAllowed = 'copy';
              setLadderDrag(null);
              setGhost(e, text);
            }}
            {...tagDrop(ob.index)}
          />
        );
      })}
    </div>
  );
}
