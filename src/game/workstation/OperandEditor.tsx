/**
 * Inline operand editor of one ladder instruction: one input per operand,
 * labelled with the operand name, with tag autocomplete (program and
 * controller tags, structure members, routines, labels), Tab / Shift+Tab
 * between operands, Enter to commit and Esc to cancel. An operand naming a
 * tag that does not exist turns red and offers to create the tag.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LadderInstr, ProjectDef, TagDef } from '../../plc';
import { getInstruction } from '../../plc';
import { addTag, setRungText, undefinedTagFix } from './projectEdit';
import { rungToText, setOperands, tryParseRung } from './rungEdit';
import { operandSpecs, suggestOperands, undefinedTagName, type Suggestion } from './tagSuggest';
import { DND_TAG, dragHas } from './dnd';
import { operandFromTagPath } from './tagDrag';
import type { WsApi } from './wsTypes';

interface Props {
  api: WsApi;
  program: string;
  routine: string;
  rung: number;
  id: number;
  instr: LadderInstr;
  /** Operand to focus first */
  focus: number;
  /** Position inside the rung canvas */
  left: number;
  top: number;
  /** `outside`: accepted by a click outside the editor (focus stays where the user clicked) */
  onCommit(operands: string[], outside?: boolean): void;
  onCancel(): void;
}

/** Guess the tag to create for an undefined operand (same rules as the verify quick fix). */
export function guessNewTag(project: ProjectDef, program: string, routine: string, rung: number, id: number, operands: string[], index: number, name: string): TagDef {
  const text = project.programs.find((p) => p.name.toLowerCase() === program.toLowerCase())?.routines.find((r) => r.name.toLowerCase() === routine.toLowerCase());
  let fix: { name: string; dataType: string; dims?: number[] } | null = null;
  if (text && text.type === 'RLL') {
    const parsed = tryParseRung(text.rungs[rung]?.text ?? '');
    const next = parsed && setOperands(parsed, id, operands);
    if (next) {
      const tmp = setRungText(project, program, routine, rung, rungToText(next));
      fix = undefinedTagFix(tmp, { severity: 'error', message: `Undefined tag '${name}'`, program, routine, rung, element: id, operand: index });
    }
  }
  return fix ? { name: fix.name, dataType: fix.dataType, ...(fix.dims ? { dims: fix.dims } : {}) } : { name, dataType: 'DINT' };
}

export function OperandEditor(p: Props) {
  const { api, instr } = p;
  const project = api.bay.project;
  const def = getInstruction(instr.mnemonic);
  const [values, setValues] = useState<string[]>(() => instr.operands.map((o) => (o.trim() === '?' ? '' : o)));
  const [active, setActive] = useState(Math.max(0, Math.min(p.focus, instr.operands.length - 1)));
  const [hi, setHi] = useState(-1);
  const [showList, setShowList] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const specs = operandSpecs(project, instr.mnemonic, values.length);
  const variadic = !def || !!def.variadic;
  const minOps = def ? (def.variadic ? (instr.mnemonic.toUpperCase() === 'JSR' ? 2 : 0) : def.operands.length) : specs.length;

  useLayoutEffect(() => {
    const inp = inputs.current[active];
    inp?.focus({ preventScroll: true });
    inp?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // keep the editor inside the visible part of the rung list (vertically; it is placed inside the visible width)
  useLayoutEffect(() => {
    const el = rootRef.current;
    const sc = el?.closest('.ws-rungs') as HTMLElement | null;
    if (!el || !sc) return;
    const r = el.getBoundingClientRect();
    const s = sc.getBoundingClientRect();
    if (r.bottom > s.bottom - 4) sc.scrollTop += Math.min(r.bottom - s.bottom + 8, r.top - s.top - 40);
  }, []);

  const kind = specs[active]?.kind;
  const typed = values[active] ?? '';
  const suggestions: Suggestion[] = useMemo(
    () => (showList ? suggestOperands(project, p.program, p.routine, kind, typed, 10) : []),
    [project, p.program, p.routine, kind, typed, showList],
  );
  const list = suggestions.length === 1 && suggestions[0].text.toLowerCase() === typed.trim().toLowerCase() ? [] : suggestions;

  const commit = (outside = false) => {
    const ops = values.map((v) => v.trim() || '?');
    p.onCommit(ops, outside);
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;

  // a click anywhere outside the editor accepts what was typed
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const root = rootRef.current;
      if (root && !root.contains(e.target as Node)) commitRef.current(true);
    };
    window.addEventListener('mousedown', down, true);
    return () => window.removeEventListener('mousedown', down, true);
  }, []);

  const setValue = (i: number, v: string) => {
    setValues((vs) => vs.map((x, k) => (k === i ? v : x)));
    setErr(null);
    setShowList(true);
    setHi(-1);
  };

  const pick = (s: Suggestion) => {
    setValue(active, s.text);
    // keep the list open for members after a structure tag (Tmr -> Tmr.)
    setShowList(false);
    setHi(-1);
  };

  const go = (i: number) => {
    const n = values.length;
    if (!n) return;
    const k = (i + n) % n;
    setActive(k);
    setShowList(true);
    setHi(-1);
    const inp = inputs.current[k];
    inp?.focus({ preventScroll: true });
    inp?.select();
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>, i: number) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown' && list.length) {
      e.preventDefault();
      setHi((h) => Math.min(list.length - 1, h + 1));
    } else if (e.key === 'ArrowUp' && list.length) {
      e.preventDefault();
      setHi((h) => Math.max(-1, h - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (hi >= 0 && list[hi]) pick(list[hi]);
      else commit();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      if (hi >= 0 && list[hi] && !e.shiftKey) setValues((vs) => vs.map((x, k) => (k === i ? list[hi].text : x)));
      go(i + (e.shiftKey ? -1 : 1));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (list.length && showList && hi >= 0) {
        setShowList(false);
        setHi(-1);
      } else p.onCancel();
    } else if (e.key === 'F2') {
      e.preventDefault();
    }
  };

  const createTag = (i: number, name: string) => {
    const ops = values.map((v) => v.trim() || '?');
    const tag = guessNewTag(api.bay.project, p.program, p.routine, p.rung, p.id, ops, i, name);
    const r = addTag(api.bay.project, null, tag);
    if (r.error) {
      setErr(r.error);
      return;
    }
    api.apply(r.project!);
    api.toast(`Created controller tag ${tag.name} (${tag.dataType}${tag.dims ? `[${tag.dims.join(',')}]` : ''})`, 'ok');
    inputs.current[i]?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={rootRef}
      className="lx-opedit"
      style={{ left: p.left, top: p.top }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onDragStart={(e) => e.stopPropagation()}
      data-testid="operand-editor"
    >
      <div className="lx-opedit-head">
        <b>{instr.mnemonic}</b>
        <span className="ttl">{def?.title ?? 'Add-On Instruction'}</span>
        <span className="ws-flex" />
        <button className="lx-x" title="Cancel (Esc)" onClick={p.onCancel}>
          ✕
        </button>
      </div>
      {values.length === 0 && <div className="lx-opedit-none">{instr.mnemonic} has no operands.</div>}
      {values.map((v, i) => {
        const spec = specs[i];
        // no "missing tag" warning while the name is being typed and suggestions are shown
        const missing = i === active && list.length > 0 ? null : undefinedTagName(api.bay.project, p.program, spec?.kind, v);
        return (
          <div key={i} className={`lx-oprow${i === active ? ' active' : ''}`}>
            <label className="lx-oplabel" title={spec?.description ?? spec?.name}>
              {spec?.name ?? `Operand ${i}`}
            </label>
            <div className="lx-opfield">
              <input
                ref={(el) => {
                  inputs.current[i] = el;
                }}
                className={`lx-opinput${missing ? ' bad' : ''}`}
                value={v}
                placeholder={spec?.kind === 'immediate' ? 'number' : spec?.kind === 'routine' ? 'routine' : spec?.kind === 'label' ? 'label' : 'tag'}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setValue(i, e.target.value)}
                onFocus={() => {
                  if (active !== i) {
                    setActive(i);
                    setHi(-1);
                    setShowList(true);
                  }
                }}
                onKeyDown={(e) => onKey(e, i)}
                onDragOver={(e) => {
                  if (dragHas(e, DND_TAG)) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'copy';
                  }
                }}
                onDrop={(e) => {
                  const t = e.dataTransfer.getData(DND_TAG);
                  if (t) {
                    e.preventDefault();
                    e.stopPropagation();
                    setValue(i, operandFromTagPath(t, p.program));
                  }
                }}
              />
              {missing && (
                <div className="lx-opmissing">
                  <span>No tag '{missing}'</span>
                  <button className="ws-mini fix" onMouseDown={(e) => e.preventDefault()} onClick={() => createTag(i, missing)}>
                    + Create tag
                  </button>
                </div>
              )}
              {i === active && list.length > 0 && (
                <div className="lx-suggest" role="listbox">
                  {list.map((s, k) => (
                    <div
                      key={s.text}
                      role="option"
                      aria-selected={k === hi}
                      className={`lx-sug${k === hi ? ' hi' : ''}${s.fit ? '' : ' nofit'}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pick(s);
                      }}
                      onMouseEnter={() => setHi(k)}
                      title={s.description}
                    >
                      <span className="t">{s.text}</span>
                      <span className="ty">{s.type}</span>
                      {s.description && <span className="d">{s.description}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {variadic && i >= minOps && i === values.length - 1 && (
              <button
                className="lx-x small"
                title="Remove this operand"
                onClick={() => {
                  setValues((vs) => vs.slice(0, -1));
                  setActive((a) => Math.min(a, values.length - 2));
                }}
              >
                −
              </button>
            )}
          </div>
        );
      })}
      {err && <div className="ws-inline-err small">{err}</div>}
      <div className="lx-opedit-foot">
        {variadic && (
          <button
            className="ws-mini"
            onClick={() => {
              setValues((vs) => [...vs, '']);
              setTimeout(() => go(values.length), 0);
            }}
          >
            + Operand
          </button>
        )}
        <span className="ws-hint">Tab next · Enter OK · Esc cancel</span>
        <span className="ws-flex" />
        <button className="ws-btn primary" onClick={() => commit()}>
          OK
        </button>
      </div>
    </div>
  );
}
