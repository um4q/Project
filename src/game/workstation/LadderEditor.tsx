/**
 * Ladder routine editor: instruction palette, rung actions, the graphical rung
 * list with online highlighting, the inline neutral-text rung editor, rung
 * comments and "routine as text".
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CATEGORIES,
  instructionsByCategory,
  NeutralParseError,
  parseRoutineText,
  parseRung,
  serializeRung,
  type InstrCategory,
  type ProjectDef,
  type Rung,
  type RungDef,
} from '../../plc';
import { layoutRung, type RungLayout } from './ladderLayout';
import { describeOperand } from './operandInfo';
import { deleteRung, getRoutine, insertInstructionText, insertRung, moveRung, normalizeRungText, routineAsText, setRoutineRungs, setRungComment, setRungText } from './projectEdit';
import { readLive } from './live';
import { RungView, type RungLive } from './RungView';
import type { WsApi } from './wsTypes';

interface Props {
  api: WsApi;
  program: string;
  routine: string;
  selected: number | null;
  onSelect(rung: number | null): void;
  /** Changes when something outside asks to scroll the selection into view */
  focusTick: number;
}

interface EditState {
  rung: number;
  text: string;
  error?: { message: string; pos: number };
  /** Selection to apply once when the editor opens */
  sel?: [number, number];
  nonce: number;
}

const GUTTER = 46;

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

export function LadderEditor({ api, program, routine, selected, onSelect, focusTick }: Props) {
  const { bay } = api;
  const project = bay.project;
  const routineDef = getRoutine(project, program, routine);
  const rungs = routineDef?.rungs ?? [];
  const [category, setCategory] = useState<InstrCategory>('Bit');
  const [edit, setEdit] = useState<EditState | null>(null);
  const [comment, setComment] = useState<{ rung: number; text: string } | null>(null);
  const [textMode, setTextMode] = useState<{ text: string; error?: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [viewW, setViewW] = useState(640);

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

  // apply the initial selection of a freshly opened editor once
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
    if (e.rung === undefined || !e.routine || e.routine.toLowerCase() !== routine.toLowerCase()) continue;
    if (e.program && e.program.toLowerCase() !== program.toLowerCase()) continue;
    let s = errs.get(e.rung);
    if (!s) errs.set(e.rung, (s = new Set()));
    if (e.element !== undefined) s.add(e.element);
  }

  // the instruction that caused a major fault is outlined like a verify error
  const f = c.majorFault;
  if (inSync && f && f.rung !== undefined && f.routine?.toLowerCase() === routine.toLowerCase() && (!f.program || f.program.toLowerCase() === program.toLowerCase())) {
    let s = errs.get(f.rung);
    if (!s) errs.set(f.rung, (s = new Set()));
    if (f.element !== undefined) s.add(f.element);
  }

  // ------------------------------------------------------------------ edits
  const apply = (p: ProjectDef) => api.apply(p);
  const sel = selected !== null && selected < rungs.length ? selected : null;

  const openEditor = (r: number, text?: string, selRange?: [number, number]) => {
    setComment(null);
    const t = text ?? normalizeRungText(rungs[r]?.text ?? '');
    setEdit({ rung: r, text: t === ';' ? '' : t, sel: selRange, nonce: Math.random() });
    onSelect(r);
  };

  const acceptEdit = () => {
    if (!edit) return;
    const src = edit.text.trim();
    try {
      const rung = parseRung(src);
      const text = rung.elements.length ? serializeRung(rung) : '';
      if (text !== (rungs[edit.rung]?.text ?? '')) apply(setRungText(project, program, routine, edit.rung, text));
      setEdit(null);
      scrollRef.current?.focus({ preventScroll: true });
    } catch (e) {
      if (e instanceof NeutralParseError) setEdit({ ...edit, error: { message: e.message, pos: e.pos } });
      else setEdit({ ...edit, error: { message: String(e), pos: 0 } });
    }
  };

  const cancelEdit = () => {
    setEdit(null);
    scrollRef.current?.focus({ preventScroll: true });
  };

  const addRung = (after: number | null) => {
    const at = after === null ? rungs.length : after + 1;
    const res = insertRung(project, program, routine, at);
    apply(res.project);
    // a new rung opens straight in the text editor (or use the instruction palette)
    openEditor(res.index, '');
  };

  const removeRung = (r: number) => {
    apply(deleteRung(project, program, routine, r));
    setEdit(null);
    setComment(null);
    const n = rungs.length - 1;
    onSelect(n <= 0 ? null : Math.min(r, n - 1));
    api.toast(`Rung ${r} deleted`, 'info');
  };

  const move = (r: number, dir: -1 | 1) => {
    const res = moveRung(project, program, routine, r, dir);
    apply(res.project);
    onSelect(res.index);
  };

  const insertInstr = (mnemonic: string) => {
    if (edit) {
      // insert at the caret of the open editor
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
      return;
    }
    let r = sel;
    let p = project;
    if (r === null) {
      const res = insertRung(project, program, routine, rungs.length);
      p = res.project;
      r = res.index;
      apply(p);
    }
    const cur = getRoutine(p, program, routine)!.rungs[r]?.text ?? '';
    const res = insertInstructionText(cur, mnemonic);
    openEditor(r, res.text, [res.selStart, res.selEnd]);
  };

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const n = rungs.length;
    switch (e.key) {
      case 'ArrowDown':
        onSelect(sel === null ? 0 : Math.min(n - 1, sel + 1));
        break;
      case 'ArrowUp':
        onSelect(sel === null ? Math.max(0, n - 1) : Math.max(0, sel - 1));
        break;
      case 'Enter':
        if (sel !== null) openEditor(sel);
        break;
      case 'Insert':
        addRung(sel);
        break;
      case 'Delete':
        if (sel !== null) removeRung(sel);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  // ------------------------------------------------------------------ routine as text
  if (textMode) {
    const applyText = () => {
      try {
        const parsed = parseRoutineText(textMode.text);
        const defs: RungDef[] = parsed.map((r) => {
          const d: RungDef = { text: r.elements.length ? serializeRung(r) : '' };
          if (r.comment) d.comment = r.comment;
          return d;
        });
        apply(setRoutineRungs(project, program, routine, defs));
        setTextMode(null);
        onSelect(null);
        api.toast(`${routine}: ${defs.length} rung(s) applied from text`, 'ok');
      } catch (e) {
        setTextMode({ ...textMode, error: e instanceof NeutralParseError ? e.message : String(e) });
      }
    };
    return (
      <div className="ws-ladder">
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

  return (
    <div className="ws-ladder">
      <div className="ws-ladder-bar" onMouseDown={(e) => (e.target as HTMLElement).closest('button') && e.preventDefault()}>
        <button className="ws-btn" title="Add a rung after the selected rung (Insert)" onClick={() => addRung(sel)}>
          + Rung
        </button>
        <button className="ws-btn" disabled={sel === null} title="Edit the rung text (Enter or double-click)" onClick={() => sel !== null && openEditor(sel)}>
          Edit Rung
        </button>
        <button
          className="ws-btn"
          disabled={sel === null}
          title="Edit the rung comment"
          onClick={() => {
            if (sel === null) return;
            setEdit(null);
            setComment({ rung: sel, text: rungs[sel]?.comment ?? '' });
          }}
        >
          Comment
        </button>
        <button className="ws-btn icon" disabled={sel === null || sel === 0} title="Move rung up" onClick={() => sel !== null && move(sel, -1)}>
          ▲
        </button>
        <button className="ws-btn icon" disabled={sel === null || sel >= rungs.length - 1} title="Move rung down" onClick={() => sel !== null && move(sel, 1)}>
          ▼
        </button>
        <button className="ws-btn danger" disabled={sel === null} title="Delete the selected rung (Delete)" onClick={() => sel !== null && removeRung(sel)}>
          Delete
        </button>
        <span className="ws-flex" />
        <span className={`ws-online-chip ${running ? 'run' : inSync ? 'sync' : 'off'}`}>{running ? 'Online - Run' : inSync ? 'Online' : c.project ? 'Edited offline' : 'Offline'}</span>
        <button className="ws-btn" title="Edit or paste the whole routine as neutral text" onClick={() => setTextMode({ text: routineAsText(rungs) })}>
          Routine as Text
        </button>
      </div>
      <div className="ws-palette">
        <div className="ws-palette-tabs">
          {CATEGORIES.map((cat) => (
            <button key={cat} className={`ws-ptab${cat === category ? ' active' : ''}`} onClick={() => setCategory(cat)}>
              {cat}
            </button>
          ))}
        </div>
        <div className="ws-palette-btns">
          {instructionsByCategory(category).map((d) => (
            <button
              key={d.mnemonic}
              className={`ws-instr ${d.box ? 'box' : d.kind === 'input' ? 'contact' : 'coil'}`}
              title={`${d.mnemonic} - ${d.title}${d.operands.length ? ` (${d.operands.map((o) => o.name).join(', ')})` : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertInstr(d.mnemonic)}
            >
              {d.mnemonic}
            </button>
          ))}
          <span className="ws-hint">Click to add to the selected rung, then type the operands.</span>
        </div>
      </div>
      <div className="ws-rungs" ref={scrollRef} tabIndex={0} onKeyDown={onListKey}>
        <div className="ws-rungs-inner">
        {rungs.map((rd, i) => (
          <RungRow
            key={i}
            index={i}
            def={rd}
            project={project}
            program={program}
            describe={describe}
            viewW={viewW}
            selected={sel === i}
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
            inputRef={inputRef}
            onClick={() => {
              onSelect(i);
              if (edit && edit.rung !== i) setEdit(null);
            }}
            onDoubleClick={() => openEditor(i)}
            onEditChange={(text) => edit && setEdit({ ...edit, text, error: undefined, sel: undefined })}
            onAccept={acceptEdit}
            onCancel={cancelEdit}
            onCommentChange={(text) => setComment({ rung: i, text })}
            onCommentSave={() => {
              if (!comment) return;
              apply(setRungComment(project, program, routine, i, comment.text));
              setComment(null);
              scrollRef.current?.focus({ preventScroll: true });
            }}
            onCommentCancel={() => {
              setComment(null);
              scrollRef.current?.focus({ preventScroll: true });
            }}
          />
        ))}
        <div className={`ws-rung end${sel === null && rungs.length === 0 ? ' sel' : ''}`} onClick={() => onSelect(null)} onDoubleClick={() => addRung(null)}>
          <div className="ws-rung-gutter">
            <span className="num" />
          </div>
          <div className="ws-rung-body" style={{ minWidth: viewW + 8 }}>
            <div className="ws-rail l" />
            <div className="ws-rail r" style={{ left: viewW + 4 - 2 }} />
            <div className="ws-end-label">(End){rungs.length === 0 ? ' - empty routine: click an instruction above or + Rung to start' : ''}</div>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- one rung

interface RowProps {
  index: number;
  def: RungDef;
  project: ProjectDef;
  program: string;
  describe: (op: string | undefined) => ReturnType<typeof describeOperand>;
  viewW: number;
  selected: boolean;
  errorEls?: Set<number>;
  live: RungLive | null;
  edit: EditState | null;
  comment: { rung: number; text: string } | null;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onClick(): void;
  onDoubleClick(): void;
  onEditChange(text: string): void;
  onAccept(): void;
  onCancel(): void;
  onCommentChange(text: string): void;
  onCommentSave(): void;
  onCommentCancel(): void;
}

function RungRow(p: RowProps) {
  const { def, edit } = p;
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

  return (
    <div className={`ws-rung${p.selected ? ' sel' : ''}${hasErr ? ' has-err' : ''}`} data-rung={p.index} onClick={p.onClick} onDoubleClick={p.onDoubleClick}>
      <div className="ws-rung-gutter">
        <span className="num">{p.index}</span>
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
            <div className="ws-rung-comment" style={{ maxWidth: Math.max(240, Math.min(p.viewW - 20, rightRail - 30)) }}>
              {def.comment}
            </div>
          )
        )}
        {edit && (
          <div className="ws-rung-edit" style={{ width: Math.max(300, p.viewW - 24) }} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            <div className="ws-row">
              <span className="ws-edit-label">Rung {p.index}</span>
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
          <RungView layout={layout} live={isPreview ? null : p.live} errorEls={isPreview ? undefined : p.errorEls} preview={isPreview} />
        ) : (
          <div className="ws-rung-bad">
            <b>Rung text has errors:</b> {stored.error}
            <code>{def.text}</code>
          </div>
        )}
      </div>
    </div>
  );
}
