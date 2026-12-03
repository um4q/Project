/**
 * Controller Organizer: controller tags, tasks / programs / routines, the
 * Add-On Instruction definitions (read-only) and the I/O configuration with
 * live LED strips of the digital modules (inputs and outputs of combination
 * modules on one slot). A strip is live only while the controller runs a
 * module of that catalog in the slot; otherwise it is dimmed and off.
 */
import { useState } from 'react';
import { catalogEntry, hasDigitalInputs, hasDigitalOutputs, isComboModule } from '../../plc';
import { liveSlot } from './live';
import { addRoutine, deleteRoutine } from './projectEdit';
import type { WsApi, WsTab } from './wsTypes';

interface Props {
  api: WsApi;
  active: WsTab | null;
}

function isActive(active: WsTab | null, t: WsTab): boolean {
  if (!active || active.kind !== t.kind) return false;
  if (t.kind === 'routine' && active.kind === 'routine') return active.program.toLowerCase() === t.program.toLowerCase() && active.routine.toLowerCase() === t.routine.toLowerCase();
  if (t.kind === 'tags' && active.kind === 'tags') return (active.scope ?? '').toLowerCase() === (t.scope ?? '').toLowerCase();
  if (t.kind === 'module' && active.kind === 'module') return active.slot === t.slot;
  if (t.kind === 'aoi' && active.kind === 'aoi') return active.name.toLowerCase() === t.name.toLowerCase();
  return false;
}

export function Organizer({ api, active }: Props) {
  const { bay } = api;
  const p = bay.project;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [newRoutine, setNewRoutine] = useState<{ program: string; name: string; error?: string } | null>(null);
  const toggle = (k: string) => {
    const n = new Set(collapsed);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    setCollapsed(n);
  };
  const open = (k: string) => !collapsed.has(k);
  const errRoutines = new Set(api.verify.errors.filter((e) => e.routine).map((e) => `${e.program ?? ''}/${e.routine}`.toLowerCase()));
  const errAois = new Set(api.verify.errors.filter((e) => e.aoi).map((e) => e.aoi!.toLowerCase()));
  const aois = p.addOnInstructions ?? [];

  const folder = (k: string, icon: string, label: React.ReactNode, children: React.ReactNode) => (
    <div className="ws-tree-node" key={k}>
      <div className="ws-tree-row folder" onClick={() => toggle(k)}>
        <span className="tw">{open(k) ? '▾' : '▸'}</span>
        <span className="ic">{icon}</span>
        <span className="lb">{label}</span>
      </div>
      {open(k) && <div className="ws-tree-kids">{children}</div>}
    </div>
  );

  const leaf = (key: string, o: { label: React.ReactNode; icon: string; tab?: WsTab; extra?: React.ReactNode; title?: string; dim?: boolean }) => (
    <div
      key={key}
      className={`ws-tree-row leaf${o.tab && isActive(active, o.tab) ? ' active' : ''}${o.dim ? ' dim' : ''}`}
      title={o.title}
      onClick={() => {
        const tab = o.tab;
        if (!tab) return;
        if (tab.kind === 'routine') api.openRoutine(tab.program, tab.routine);
        else if (tab.kind === 'tags') api.openTags(tab.scope);
        else if (tab.kind === 'aoi') api.openAoi(tab.name);
        else api.openModule(tab.slot);
      }}
    >
      <span className="tw" />
      <span className="ic">{o.icon}</span>
      <span className="lb">{o.label}</span>
      {o.extra}
    </div>
  );

  const submitRoutine = () => {
    if (!newRoutine) return;
    const r = addRoutine(p, newRoutine.program, newRoutine.name);
    if (r.error) {
      setNewRoutine({ ...newRoutine, error: r.error });
      return;
    }
    api.apply(r.project!);
    api.openRoutine(newRoutine.program, newRoutine.name.trim());
    api.toast(`Routine ${newRoutine.name.trim()} added. Call it with JSR from MainRoutine.`, 'ok');
    setNewRoutine(null);
  };

  const routineLeaf = (prog: { name: string; mainRoutine: string }, r: { name: string; type: string }) => {
    const main = r.name.toLowerCase() === prog.mainRoutine.toLowerCase();
    const hasErr = errRoutines.has(`${prog.name}/${r.name}`.toLowerCase());
    return leaf(`r:${r.name}`, {
      icon: '≣',
      label: (
        <>
          {r.name}
          {main && (
            <span className="ws-badge main" title="Main routine">
              M
            </span>
          )}
          {r.type !== 'RLL' && <span className="ws-badge">{r.type}</span>}
          {hasErr && (
            <span className="ws-badge err" title="Verify errors">
              e
            </span>
          )}
        </>
      ),
      tab: { kind: 'routine', program: prog.name, routine: r.name },
      extra: !main && (
        <button
          className="ws-mini danger hover-only"
          title="Delete routine"
          onClick={(e) => {
            e.stopPropagation();
            api.ask(
              `Delete routine '${r.name}'?`,
              () => {
                const res = deleteRoutine(p, prog.name, r.name);
                if (res.error) api.toast(res.error, 'err');
                else api.apply(res.project!);
              },
              'Delete',
            );
          }}
        >
          ✕
        </button>
      ),
    });
  };

  const newRoutineRow = (progName: string) =>
    newRoutine && newRoutine.program === progName ? (
      <div className="ws-tree-new" key="new">
        <input
          autoFocus
          placeholder="Routine name"
          value={newRoutine.name}
          onChange={(e) => setNewRoutine({ program: progName, name: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submitRoutine();
            else if (e.key === 'Escape') {
              e.stopPropagation();
              setNewRoutine(null);
            }
          }}
        />
        <button className="ws-mini" onClick={submitRoutine}>
          OK
        </button>
        {newRoutine.error && <div className="ws-inline-err small">{newRoutine.error}</div>}
      </div>
    ) : (
      <div className="ws-tree-row leaf add" key="new" onClick={() => setNewRoutine({ program: progName, name: '' })}>
        <span className="tw" />
        <span className="ic">+</span>
        <span className="lb">Routine</span>
      </div>
    );

  const modules = [...(p.modules ?? [])].sort((a, b) => a.slot - b.slot).map((m) => {
    const entry = catalogEntry(m.catalog);
    // live bits only from a module of this catalog: another module in the slot (other hardware) is not this one
    const f = liveSlot(bay.controller, m);
    const noLive = `No live values: the controller does not run a ${m.catalog} in slot ${m.slot}`;
    const din = entry && hasDigitalInputs(entry.kind) ? entry.inputCount : 0;
    const dout = entry && hasDigitalOutputs(entry.kind) ? entry.outputCount : 0;
    const combo = !!entry && isComboModule(entry.kind);
    const strip = (dir: 'in' | 'out', n: number, word: number) => (
      <div
        className={`ws-leds ${dir}${f ? '' : ' nolive'}`}
        title={f ? (combo ? (dir === 'in' ? 'Inputs' : 'Outputs') : undefined) : noLive}
        data-testid={`leds-${m.slot}-${dir}`}
      >
        {combo && <i className="ws-leds-lb">{dir === 'in' ? 'I' : 'O'}</i>}
        {Array.from({ length: n }, (_, i) => (
          <span key={i} className={(word >>> i) & 1 ? 'on' : ''} />
        ))}
      </div>
    );
    return (
      <div
        key={m.slot}
        className={`ws-module${isActive(active, { kind: 'module', slot: m.slot }) ? ' active' : ''}`}
        onClick={() => api.openModule(m.slot)}
        title={`${m.catalog} - ${entry?.description ?? 'unknown module'}${entry?.embedded ? ' (embedded in the controller)' : ''}`}
      >
        <div className="ws-module-row">
          <span className="slot">[{m.slot}]</span>
          <span className="cat">{m.catalog}</span>
          <span className="ws-dim desc">{m.name ?? m.description}</span>
        </div>
        {din > 0 && strip('in', din, f?.inputs ?? 0)}
        {dout > 0 && strip('out', dout, f?.outputs ?? 0)}
      </div>
    );
  });

  const aoiLeaves = aois.length
    ? aois.map((a) =>
        leaf(`aoi:${a.name}`, {
          icon: '◈',
          label: (
            <>
              {a.name}
              {errAois.has(a.name.toLowerCase()) && (
                <span className="ws-badge err" title="Verify errors">
                  e
                </span>
              )}
            </>
          ),
          tab: { kind: 'aoi', name: a.name },
          title: `${a.description ?? a.name} - read-only; kept with the project, not executed in LogixSim`,
        }),
      )
    : [leaf('aoi:none', { icon: '', label: 'none', dim: true, title: 'This project has no Add-On Instructions' })];

  return (
    <div className="ws-organizer">
      <div className="ws-pane-title">Controller Organizer</div>
      <div className="ws-tree">
        {folder(
          'ctrl',
          '▣',
          <>
            Controller <b>{p.controller.name}</b>
          </>,
          <>
            {leaf('ctags', { icon: '⊞', label: 'Controller Tags', tab: { kind: 'tags', scope: null } })}
            {leaf('cfh', { icon: '⚠', label: 'Controller Fault Handler', dim: true, title: 'Not used in this version' })}
          </>,
        )}
        {folder(
          'tasks',
          '⚙',
          'Tasks',
          p.tasks.map((t) =>
            folder(
              `task:${t.name}`,
              '⟳',
              <>
                {t.name} <span className="ws-dim">({t.type === 'CONTINUOUS' ? 'Continuous' : `Periodic ${t.periodMs ?? '?'} ms`})</span>
              </>,
              t.programs.map((pn) => {
                const prog = p.programs.find((x) => x.name.toLowerCase() === pn.toLowerCase());
                if (!prog) return leaf(pn, { icon: '?', label: `${pn} (missing)`, dim: true });
                return folder(`prog:${prog.name}`, '▤', prog.name, [
                  leaf('ptags', { icon: '⊞', label: 'Program Tags', tab: { kind: 'tags', scope: prog.name } }),
                  ...prog.routines.map((r) => routineLeaf(prog, r)),
                  newRoutineRow(prog.name),
                ]);
              }),
            ),
          ),
        )}
        {folder(
          'aois',
          '◈',
          <>
            Add-On Instructions {aois.length > 0 && <span className="ws-dim">({aois.length})</span>}
          </>,
          aoiLeaves,
        )}
        {folder('io', '⌸', 'I/O Configuration', [
          folder('bp', '▭', 'Local Backplane', [
            leaf('slot0', {
              icon: '▣',
              label: (
                <>
                  <span className="slot">[0]</span> {p.controller.catalog ?? 'Controller'}
                </>
              ),
              title: p.controller.name,
            }),
            ...modules,
          ]),
        ])}
      </div>
    </div>
  );
}
