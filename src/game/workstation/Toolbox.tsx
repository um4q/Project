/**
 * Instruction toolbox: search, Rung / Branch items, recently used, the
 * instruction categories and the project's Add-On Instructions. Every tile
 * can be dragged onto a rung of a ladder editor (HTML5 drag and drop, so it
 * works across workstation windows) or clicked (Enter) to add it after the
 * selection of the ladder editor the user last worked in.
 *
 * Sizing: fills its parent (height 100%) and scrolls internally; the tile
 * grid reflows from a narrow column to several columns.
 */
import { useMemo, useState, useSyncExternalStore } from 'react';
import { CATEGORIES, instructionsByCategory, getInstruction, type InstructionDef } from '../../plc';
import { activeLadder, sendLadder, subscribeLadder } from './ladderBus';
import { DND_INSTR } from './dnd';
import { InstrIcon } from './instrIcons';
import { DRAG_BRANCH, DRAG_RUNG, noteRecent, recentInstructions, setLadderDrag, subscribeRecent } from './ladderShared';
import { aoiOperandNames } from './rungEdit';
import type { WsApi } from './wsTypes';
import './ladder.css';

interface Item {
  mnemonic: string;
  title: string;
  operands: string[];
  /** Kind text for the tooltip */
  note: string;
}

const COLLAPSED_KEY = 'lsim.toolbox.collapsed';
const AOI_CAT = 'Add-On';

function loadCollapsed(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveCollapsed(s: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...s]));
  } catch {
    /* storage blocked */
  }
}

function kindNote(d: InstructionDef): string {
  if (d.kind === 'input') return 'Condition (place before the outputs)';
  if (d.kind === 'output') return 'Output (place at the end of the rung)';
  return 'Can be placed anywhere on the rung';
}

function itemOf(d: InstructionDef): Item {
  return { mnemonic: d.mnemonic, title: d.title, operands: d.operands.map((o) => o.name), note: kindNote(d) };
}

function tooltip(it: Item): string {
  const ops = it.operands.length ? `\nOperands: ${it.operands.join(', ')}` : '';
  return `${it.mnemonic} - ${it.title}${ops}\n${it.note}\nDrag onto a rung, or click to add after the selection`;
}

const STRUCTURE: Item[] = [
  { mnemonic: DRAG_RUNG, title: 'Rung', operands: [], note: 'A new empty rung' },
  { mnemonic: DRAG_BRANCH, title: 'Branch', operands: [], note: 'Drop on an instruction to put a parallel branch around it, or on a wire to add an empty branch' },
];

const label = (m: string) => (m === DRAG_RUNG ? 'Rung' : m === DRAG_BRANCH ? 'Branch' : m);

/** Add an item to the active ladder editor (click / Enter). */
export function addFromToolbox(api: WsApi, mnemonic: string): boolean {
  const target = activeLadder();
  if (!target) {
    api.toast('Open a routine first', 'info');
    return false;
  }
  const ok =
    mnemonic === DRAG_RUNG ? sendLadder({ kind: 'addRung' }) : mnemonic === DRAG_BRANCH ? sendLadder({ kind: 'addBranch' }) : sendLadder({ kind: 'insert', mnemonic });
  if (!ok) api.toast(mnemonic === DRAG_BRANCH ? 'Select an instruction on a rung first' : 'Open a routine first', 'info');
  else noteRecent(mnemonic);
  return ok;
}

/** Drag start of a toolbox tile (also used by the editor's favourites strip). */
export function startToolDrag(e: React.DragEvent, mnemonic: string): void {
  e.dataTransfer.setData(DND_INSTR, mnemonic);
  if (!mnemonic.startsWith('#')) e.dataTransfer.setData('text/plain', mnemonic);
  e.dataTransfer.effectAllowed = 'copy';
  setLadderDrag({ kind: 'new', mnemonic });
}

export function endToolDrag(e: React.DragEvent, mnemonic: string): void {
  setLadderDrag(null);
  if (e.dataTransfer && e.dataTransfer.dropEffect !== 'none') noteRecent(mnemonic);
}

function Tile({ api, it, wide }: { api: WsApi; it: Item; wide?: boolean }) {
  return (
    <button
      className={`lx-tile${wide ? ' wide' : ''}`}
      draggable
      title={tooltip(it)}
      data-mnemonic={it.mnemonic}
      onDragStart={(e) => startToolDrag(e, it.mnemonic)}
      onDragEnd={(e) => endToolDrag(e, it.mnemonic)}
      onClick={() => addFromToolbox(api, it.mnemonic)}
    >
      <InstrIcon mnemonic={it.mnemonic} />
      <span className="mn">{label(it.mnemonic)}</span>
      <span className="ttl">{it.mnemonic.startsWith('#') ? it.note : it.title}</span>
    </button>
  );
}

export function Toolbox({ api }: { api: WsApi }) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(loadCollapsed);
  const target = useSyncExternalStore(subscribeLadder, activeLadder, activeLadder);
  const recent = useSyncExternalStore(subscribeRecent, recentInstructions, recentInstructions);

  const aois = api.bay.project.addOnInstructions;
  const groups = useMemo(() => {
    const g: { cat: string; items: Item[] }[] = CATEGORIES.map((cat) => ({ cat, items: instructionsByCategory(cat).map(itemOf) }));
    const aoiItems: Item[] = (aois ?? [])
      .filter((a) => a && typeof a.name === 'string' && a.name)
      .map((a) => ({
        mnemonic: a.name,
        title: typeof a.description === 'string' && a.description ? a.description.split('\n')[0] : 'Add-On Instruction',
        operands: aoiOperandNames(a),
        note: 'Add-On Instruction (shown and verified; LogixSim does not execute it)',
      }));
    g.push({ cat: AOI_CAT, items: aoiItems });
    return g;
  }, [aois]);

  const q = query.trim().toLowerCase();
  const match = (it: Item) => !q || it.mnemonic.toLowerCase().includes(q) || it.title.toLowerCase().includes(q) || label(it.mnemonic).toLowerCase().includes(q);
  const filtered = groups.map((g) => ({ ...g, items: g.items.filter(match) })).filter((g) => g.items.length || (!q && g.cat === AOI_CAT));
  const structure = STRUCTURE.filter(match);
  const recentItems = q
    ? []
    : recent
        .map((m) => {
          const d = getInstruction(m);
          if (d) return itemOf(d);
          return groups.find((g) => g.cat === AOI_CAT)?.items.find((x) => x.mnemonic.toUpperCase() === m) ?? null;
        })
        .filter((x): x is Item => !!x);
  // exact mnemonic first for Enter in the search box
  const flat = [...structure, ...filtered.flatMap((g) => g.items)];
  const first = flat.find((it) => it.mnemonic.toLowerCase() === q) ?? flat[0];

  const toggle = (cat: string) => {
    const next = new Set(collapsed);
    if (next.has(cat)) next.delete(cat);
    else next.add(cat);
    setCollapsed(next);
    saveCollapsed(next);
  };

  return (
    <div className="lx-toolbox" data-testid="toolbox">
      <div className="lx-tb-head">
        <input
          className="lx-tb-search"
          type="search"
          placeholder="Search: XIC, timer, move..."
          value={query}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && first) {
              e.preventDefault();
              if (addFromToolbox(api, first.mnemonic)) setQuery('');
            } else if (e.key === 'Escape' && query) {
              e.preventDefault();
              e.stopPropagation();
              setQuery('');
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              (e.currentTarget.closest('.lx-toolbox')?.querySelector('.lx-tile') as HTMLElement | null)?.focus();
            }
          }}
        />
        <div className={`lx-tb-target${target ? '' : ' none'}`} title="Clicked instructions are added to this routine, after its selected instruction">
          {target ? (
            <>
              <span className="arrow">Adds to</span> <b>{target.routine}</b> <span className="prog">({target.program})</span>
            </>
          ) : (
            'No routine open: open one from the Controller Organizer'
          )}
        </div>
      </div>
      <div className="lx-tb-scroll">
        {structure.length > 0 && (
          <div className="lx-tb-grid struct">
            {structure.map((it) => (
              <Tile key={it.mnemonic} api={api} it={it} wide />
            ))}
          </div>
        )}
        {recentItems.length > 0 && (
          <div className="lx-tb-group">
            <div className="lx-tb-cat static">Recently used</div>
            <div className="lx-tb-grid">
              {recentItems.map((it) => (
                <Tile key={it.mnemonic} api={api} it={it} />
              ))}
            </div>
          </div>
        )}
        {filtered.map((g) => {
          const open = !!q || !collapsed.has(g.cat);
          return (
            <div className="lx-tb-group" key={g.cat}>
              <button className={`lx-tb-cat${open ? ' open' : ''}`} onClick={() => toggle(g.cat)} aria-expanded={open}>
                <span className="tw">{open ? '▾' : '▸'}</span>
                {g.cat}
                <span className="n">{g.items.length}</span>
              </button>
              {open &&
                (g.items.length ? (
                  <div className="lx-tb-grid">
                    {g.items.map((it) => (
                      <Tile key={it.mnemonic} api={api} it={it} />
                    ))}
                  </div>
                ) : (
                  <div className="lx-tb-empty">This project has no Add-On Instructions.</div>
                ))}
            </div>
          );
        })}
        {q && !flat.length && <div className="lx-tb-empty">No instruction matches '{query}'.</div>}
      </div>
      <div className="lx-tb-foot">Drag onto a rung, a branch or between rungs. Click adds after the selection.</div>
    </div>
  );
}
