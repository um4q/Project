/**
 * The PLC workstation overlay (opened from a bay's laptop): a Logix-style
 * editor docked on the left of the screen while the 3D machine stays visible
 * on the right. Menu strip, toolbar (mode, download, verify, forces, faults),
 * controller organizer, routine / tag / module tabs, errors and watch panes
 * and a status bar. Live values refresh at 10 Hz.
 */
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ProjectDef, VerifyError } from '../../plc';
import type { Bay } from '../../sim/bay';
import { world } from '../worldInstance';
import { useGame } from '../store';
import { useTick } from '../useTick';
import { LadderEditor } from './LadderEditor';
import { TagEditor } from './TagEditor';
import { ModuleView } from './ModuleView';
import { Organizer } from './Organizer';
import { WatchList } from './WatchList';
import { addTag, getProgram, scopeTags, undefinedTagFix, validateProjectJson } from './projectEdit';
import { addWatch } from './watch';
import { fmtScan } from './operandInfo';
import { tabKey, tabTitle, type ToastKind, type WsApi, type WsTab } from './wsTypes';
import './workstation.css';

export function Workstation() {
  const bayId = useGame((s) => s.workstationBay);
  const close = useGame((s) => s.closeOverlay);
  const bay = bayId ? world.bay(bayId) : undefined;
  if (!bay) {
    return (
      <div className="ws ws-missing">
        <p>No workstation selected.</p>
        <button className="ws-btn" onClick={close}>
          Close
        </button>
      </div>
    );
  }
  return <WorkstationView key={bay.id} bay={bay} />;
}

function mainTab(bay: Bay): WsTab {
  const prog = bay.project.programs[0];
  return { kind: 'routine', program: prog?.name ?? 'MainProgram', routine: prog?.mainRoutine ?? 'MainRoutine' };
}

function errorLocation(e: VerifyError): string {
  const parts: string[] = [];
  if (e.program) parts.push(e.program);
  if (e.routine) parts.push(e.routine);
  if (e.rung !== undefined) parts.push(`Rung ${e.rung}`);
  if (e.tag) parts.push(`Tag ${e.tag}`);
  if (e.slot !== undefined) parts.push(`Slot ${e.slot}`);
  if (e.task) parts.push(`Task ${e.task}`);
  return parts.join(' / ');
}

function WorkstationView({ bay }: { bay: Bay }) {
  useTick(10);
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const close = useGame((s) => s.closeOverlay);
  const c = bay.controller;
  const [tabs, setTabs] = useState<WsTab[]>(() => [mainTab(bay), { kind: 'tags', scope: null }]);
  const [activeKey, setActiveKey] = useState(() => tabKey(mainTab(bay)));
  const [selection, setSelection] = useState<Record<string, number | null>>({});
  const [focusTick, setFocusTick] = useState(0);
  const [bottomTab, setBottomTab] = useState<'errors' | 'watch'>('errors');
  const [bottomOpen, setBottomOpen] = useState(true);
  const [toastMsg, setToastMsg] = useState<{ msg: string; kind: ToastKind; id: number } | null>(null);
  const [confirm, setConfirm] = useState<{ msg: string; yes: () => void; yesLabel: string } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const project = bay.project;

  const verify = useMemo(() => c.verify(structuredClone(project)), [c, project]);

  useEffect(() => {
    rootRef.current?.focus();
    if (typeof document !== 'undefined' && document.pointerLockElement) document.exitPointerLock?.();
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg((cur) => (cur && cur.id === toastMsg.id ? null : cur)), 4500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // ------------------------------------------------------------------ API for panes
  const toast = (msg: string, kind: ToastKind = 'info') => setToastMsg({ msg, kind, id: Math.random() });
  const ask = (msg: string, yes: () => void, yesLabel = 'OK') => setConfirm({ msg, yes, yesLabel });
  const apply = (p: ProjectDef) => {
    bay.edit(p);
    bump();
  };
  const openTab = (t: WsTab) => {
    const k = tabKey(t);
    setTabs((cur) => (cur.some((x) => tabKey(x) === k) ? cur : [...cur, t]));
    setActiveKey(k);
  };
  const openRoutine = (program: string, routine: string, rung?: number) => {
    const t: WsTab = { kind: 'routine', program, routine };
    openTab(t);
    if (rung !== undefined) {
      setSelection((s) => ({ ...s, [tabKey(t)]: rung }));
      setFocusTick((x) => x + 1);
    }
  };
  const api: WsApi = {
    bay,
    apply,
    toast,
    ask,
    openRoutine,
    openTags: (scope) => openTab({ kind: 'tags', scope }),
    openModule: (slot) => openTab({ kind: 'module', slot }),
    addWatch: (path) => {
      if (addWatch(bay.id, path)) toast(`${path} added to the Watch window`, 'ok');
      else toast(`${path} is already watched`, 'info');
      setBottomTab('watch');
      setBottomOpen(true);
    },
    verify,
  };

  // ------------------------------------------------------------------ commands
  const doVerify = () => {
    setBottomTab('errors');
    setBottomOpen(true);
    if (verify.ok) toast(`Verify complete - 0 errors, ${verify.warnings.length} warning(s)`, 'ok');
    else toast(`Verify found ${verify.errors.length} error(s)`, 'err');
  };

  const doDownload = () => {
    const v = c.verify(structuredClone(bay.project));
    if (!v.ok) {
      setBottomTab('errors');
      setBottomOpen(true);
      toast(`Download refused: ${v.errors.length} error(s). Fix them and download again.`, 'err');
      bump();
      return;
    }
    const wasRun = c.mode === 'RUN';
    const res = bay.download(bay.project, wasRun);
    if (!res.ok) {
      setBottomTab('errors');
      toast(`Download failed: ${res.errors[0]?.message ?? 'unknown error'}`, 'err');
    } else {
      toast(wasRun ? 'Download complete - controller returned to Run' : 'Download complete - controller in Program mode', 'ok');
      if (wasRun) reportFaultSoon();
    }
    bump();
  };

  /** A program that faults on its first scans: say so instead of leaving "back in Run" on screen. */
  const reportFaultSoon = () => {
    setTimeout(() => {
      const f = c.majorFault;
      if (c.mode === 'FAULTED' && f) toast(`Major fault on entering Run: ${f.message}${f.rung !== undefined ? ` (rung ${f.rung})` : ''}`, 'err');
    }, 300);
  };

  const setMode = (m: 'PROGRAM' | 'RUN') => {
    const err = c.setMode(m);
    if (err) toast(err, 'err');
    else if (m === 'RUN' && bay.dirty) toast('Running the downloaded program - your edits are not downloaded yet', 'info');
    if (!err && m === 'RUN') reportFaultSoon();
    bump();
  };

  const clearFault = () => {
    c.clearFault();
    toast('Major fault cleared - controller in Program mode', 'ok');
    bump();
  };

  const exportProject = () => {
    const blob = new Blob([JSON.stringify(bay.project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${bay.project.controller.name}.lsim.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Exported ${a.download}`, 'ok');
  };

  const importFile = async (file: File) => {
    try {
      const obj = JSON.parse(await file.text());
      const err = validateProjectJson(obj);
      if (err) {
        toast(`Import failed: ${err}`, 'err');
        return;
      }
      apply(obj as ProjectDef);
      setTabs([mainTab(bay), { kind: 'tags', scope: null }]);
      setActiveKey(tabKey(mainTab(bay)));
      setSelection({});
      toast(`Imported ${file.name} - verify and download it to run`, 'ok');
    } catch (e) {
      toast(`Import failed: ${(e as Error).message}`, 'err');
    }
  };

  /** Save the editor project in this browser (restored, downloaded and run on the next page load). */
  const saveProject = () => {
    bay.save();
    if (!verify.ok) toast(`Project saved in this browser - it has ${verify.errors.length} verify error(s): until they are fixed, a page reload starts this bay with the sample program`, 'err');
    else if (bay.dirty) toast('Project saved in this browser (with edits that are not downloaded yet)', 'ok');
    else toast('Project saved in this browser', 'ok');
  };

  const resetTabs = () => {
    setTabs([mainTab(bay), { kind: 'tags', scope: null }]);
    setActiveKey(tabKey(mainTab(bay)));
    setSelection({});
  };

  // ------------------------------------------------------------------ keys
  /**
   * Ctrl+D download, Ctrl+Shift+R / Alt+R run, Ctrl+Shift+P / Alt+P program, Ctrl+S save
   * (the Alt keys for browsers that keep Ctrl+Shift+P / R for themselves). Returns true when handled.
   */
  const shortcut = (e: KeyboardEvent | React.KeyboardEvent): boolean => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.code === 'KeyR' || e.code === 'KeyP')) {
      setMode(e.code === 'KeyR' ? 'RUN' : 'PROGRAM');
      e.preventDefault();
      return true;
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
    const k = e.key.toLowerCase();
    if (!e.shiftKey && k === 'd') doDownload();
    else if (e.shiftKey && k === 'r') setMode('RUN');
    else if (e.shiftKey && k === 'p') setMode('PROGRAM');
    else if (!e.shiftKey && k === 's') saveProject();
    else return false;
    e.preventDefault();
    return true;
  };
  const shortcutRef = useRef(shortcut);
  shortcutRef.current = shortcut;

  // the same shortcuts while the focus is outside the overlay (e.g. after clicking the 3D view);
  // keys typed inside the overlay never get here (stopped below)
  useEffect(() => {
    const onWinKey = (e: KeyboardEvent) => {
      if (!e.defaultPrevented) shortcutRef.current(e);
    };
    window.addEventListener('keydown', onWinKey);
    return () => window.removeEventListener('keydown', onWinKey);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!shortcut(e) && e.key === 'Escape') {
      e.preventDefault();
      if (confirm) setConfirm(null);
      else close();
    }
    // keep keys typed in the workstation away from the first-person controls
    e.stopPropagation();
  };

  /** "Create tag" button for undefined-tag errors (type guessed from the operand use). */
  const quickFix = (e: VerifyError) => {
    const fix = undefinedTagFix(project, e);
    if (!fix || scopeTags(project, null).some((t) => t.name.toLowerCase() === fix.name.toLowerCase())) return null;
    const label = `${fix.dataType}${fix.dims ? `[${fix.dims.join(',')}]` : ''}`;
    return (
      <button
        className="ws-mini fix"
        title={`Create controller tag ${fix.name} as ${label}`}
        onClick={(ev) => {
          ev.stopPropagation();
          const r = addTag(project, null, fix);
          if (r.error) toast(r.error, 'err');
          else {
            apply(r.project!);
            toast(`Created tag ${fix.name} (${label}). Add a description in the Tag Editor.`, 'ok');
          }
        }}
      >
        + Create {fix.name} : {label}
      </button>
    );
  };

  // ------------------------------------------------------------------ render
  const active = tabs.find((t) => tabKey(t) === activeKey) ?? tabs[0] ?? null;
  const mode = c.mode;
  const fault = c.majorFault;
  const forces = c.io.listForces();
  const stats = c.stats;
  const allIssues = [...verify.errors, ...verify.warnings];

  let body: React.ReactNode = <div className="ws-empty-pane">Open a routine or the tags from the Controller Organizer.</div>;
  if (active?.kind === 'routine') {
    const k = tabKey(active);
    body = (
      <LadderEditor
        key={k}
        api={api}
        program={active.program}
        routine={active.routine}
        selected={selection[k] ?? null}
        onSelect={(r) => setSelection((s) => ({ ...s, [k]: r }))}
        focusTick={focusTick}
      />
    );
  } else if (active?.kind === 'tags') {
    body = <TagEditor key={tabKey(active)} api={api} scope={active.scope && getProgram(project, active.scope) ? active.scope : null} />;
  } else if (active?.kind === 'module') {
    body = <ModuleView api={api} slot={active.slot} />;
  }

  const activeRung = active?.kind === 'routine' ? selection[tabKey(active)] : null;

  return (
    <div className="ws" ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown}>
      {/* ---------------------------------------------------------- menu strip */}
      <div className="ws-menu">
        <span className="ws-logo">LX</span>
        <span className="ws-app">LogixSim Workstation</span>
        <span className="ws-sep">|</span>
        <span className="ws-ctrl-name" title={project.controller.catalog}>
          {project.controller.name}
        </span>
        <span className="ws-dim ws-bay-title">{bay.title}</span>
        <span className="ws-flex" />
        <button className="ws-mbtn" title="Save the project in this browser (Ctrl+S)" onClick={saveProject}>
          Save
        </button>
        <button className="ws-mbtn" title="Download the project as a .lsim.json file" onClick={exportProject}>
          Export
        </button>
        <button className="ws-mbtn" title="Open a .lsim.json project file" onClick={() => fileRef.current?.click()}>
          Import
        </button>
        <button
          className="ws-mbtn"
          title="Replace the project with the working sample solution, download it and run"
          onClick={() =>
            ask('Load the sample solution? Your edits in this bay are replaced, then it is downloaded and run.', () => {
              const r = bay.loadSample(true);
              resetTabs();
              bump();
              toast(r.ok ? 'Sample solution loaded and running' : `Sample failed: ${r.errors[0]?.message}`, r.ok ? 'ok' : 'err');
            }, 'Load sample')
          }
        >
          Load Sample
        </button>
        <button
          className="ws-mbtn"
          title="Start from an empty MainRoutine (I/O tags kept)"
          onClick={() =>
            ask('Start a new empty program? Rungs and internal tags are removed (I/O tags are kept). Nothing changes in the controller until you download.', () => {
              bay.loadStarter();
              resetTabs();
              bump();
              toast('New empty program - write your rungs, then Download', 'ok');
            }, 'New program')
          }
        >
          New
        </button>
        <button className="ws-mbtn close" title="Close the workstation (Esc)" onClick={close}>
          ✕ Close
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,.lsim.json,application/json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importFile(f);
            e.target.value = '';
          }}
        />
      </div>

      {/* ---------------------------------------------------------- toolbar */}
      <div className="ws-toolbar">
        <div className={`ws-mode ${mode === 'RUN' ? 'run' : mode === 'FAULTED' ? 'fault' : 'prog'}`} title="Controller mode">
          <span className="dot" />
          {mode === 'RUN' ? 'RUN' : mode === 'FAULTED' ? 'FAULT' : 'PROG'}
        </div>
        <div className="ws-seg">
          <button className={mode === 'PROGRAM' ? 'on' : ''} disabled={mode === 'FAULTED'} title="Program mode (Ctrl+Shift+P or Alt+P)" onClick={() => setMode('PROGRAM')}>
            Program
          </button>
          <button className={mode === 'RUN' ? 'on run' : ''} disabled={mode === 'FAULTED' || !c.project} title="Run mode (Ctrl+Shift+R or Alt+R)" onClick={() => setMode('RUN')}>
            Run
          </button>
        </div>
        {bay.dirty ? (
          <span className="ws-chip warn" title="The editor project differs from the controller">
            Edits not downloaded
          </span>
        ) : (
          <span className="ws-chip ok" title="The controller runs the project shown">
            In sync
          </span>
        )}
        <span className="ws-tsep" />
        <button className="ws-btn" title="Verify the whole controller" onClick={doVerify}>
          ✓ Verify
        </button>
        <button className="ws-btn primary" title="Verify and download to the controller (Ctrl+D)" onClick={doDownload}>
          ⤓ Download
        </button>
        <span className="ws-tsep" />
        <span className={`ws-forces ${c.forcesActive ? 'active' : forces.length ? 'installed' : ''}`} title={forces.map((f) => `${f.path} = ${f.value}`).join('\n') || 'No forces installed'}>
          {c.forcesActive ? 'I/O Forced' : forces.length ? `Forces disabled (${forces.length})` : 'No Forces'}
        </span>
        <button
          className="ws-btn"
          title="Enable or disable all I/O forces"
          onClick={() => {
            c.io.forcesEnabled = !c.io.forcesEnabled;
            toast(c.io.forcesEnabled ? 'I/O forces enabled' : 'I/O forces disabled', c.io.forcesEnabled ? 'info' : 'ok');
            bump();
          }}
        >
          {c.io.forcesEnabled ? 'Disable Forces' : 'Enable Forces'}
        </button>
        {forces.length > 0 && (
          <button
            className="ws-btn"
            title="Remove every force"
            onClick={() => {
              c.io.clearForces();
              bump();
            }}
          >
            Remove Forces
          </button>
        )}
        {mode === 'FAULTED' && (
          <button className="ws-btn danger" onClick={clearFault}>
            Clear Fault
          </button>
        )}
      </div>
      {toastMsg && (
        <div className={`ws-toast ${toastMsg.kind}`} onClick={() => setToastMsg(null)} role="status">
          {toastMsg.msg}
        </div>
      )}

      {fault && (
        <div className="ws-fault">
          <b>Major fault</b> Type {fault.type} Code {fault.code}: {fault.message}
          {fault.routine && (
            <>
              {' '}
              - {fault.program} / {fault.routine}
              {fault.rung !== undefined && ` / Rung ${fault.rung}`}
              {fault.instruction && ` (${fault.instruction})`}
              {fault.program && fault.routine && (
                <button className="ws-mini" onClick={() => openRoutine(fault.program!, fault.routine!, fault.rung)}>
                  Go to rung
                </button>
              )}
            </>
          )}
          <button className="ws-mini" onClick={clearFault}>
            Clear Fault
          </button>
        </div>
      )}

      {/* ---------------------------------------------------------- main */}
      <div className="ws-main">
        <Organizer api={api} active={active} />
        <div className="ws-center">
          <div className="ws-tabs">
            {tabs.map((t) => {
              const k = tabKey(t);
              return (
                <div key={k} className={`ws-tab${active && k === tabKey(active) ? ' active' : ''}`} onClick={() => setActiveKey(k)}>
                  <span className="ic">{t.kind === 'routine' ? '≣' : t.kind === 'tags' ? '⊞' : '▭'}</span>
                  {tabTitle(t)}
                  <button
                    className="x"
                    title="Close tab"
                    onClick={(e) => {
                      e.stopPropagation();
                      const rest = tabs.filter((x) => tabKey(x) !== k);
                      setTabs(rest);
                      if (k === activeKey && rest.length) setActiveKey(tabKey(rest[rest.length - 1]));
                    }}
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
          <div className="ws-editor">{body}</div>
        </div>
      </div>

      {/* ---------------------------------------------------------- bottom pane */}
      <div className={`ws-bottom${bottomOpen ? '' : ' closed'}`}>
        <div className="ws-bottom-tabs">
          <button className={bottomTab === 'errors' ? 'on' : ''} onClick={() => (setBottomTab('errors'), setBottomOpen(true))}>
            Errors{' '}
            {verify.errors.length > 0 ? <span className="ws-count err">{verify.errors.length}</span> : <span className="ws-count">{verify.warnings.length || 0}</span>}
          </button>
          <button className={bottomTab === 'watch' ? 'on' : ''} onClick={() => (setBottomTab('watch'), setBottomOpen(true))}>
            Watch
          </button>
          <span className="ws-flex" />
          <button className="ws-collapse" title={bottomOpen ? 'Hide pane' : 'Show pane'} onClick={() => setBottomOpen(!bottomOpen)}>
            {bottomOpen ? '▾' : '▴'}
          </button>
        </div>
        {bottomOpen && (
          <div className="ws-bottom-body">
            {bottomTab === 'errors' ? (
              <div className="ws-errors">
                <div className={`ws-errors-sum ${verify.ok ? 'ok' : 'bad'}`}>
                  Verify {project.controller.name}: {verify.errors.length} error(s), {verify.warnings.length} warning(s)
                  {verify.ok ? ' - ready to download' : ' - download is blocked until they are fixed'}
                </div>
                {allIssues.map((e, i) => (
                  <div
                    key={i}
                    className={`ws-err-row ${e.severity}${e.routine && e.rung !== undefined ? ' link' : ''}`}
                    onClick={() => {
                      if (e.routine) openRoutine(e.program ?? project.programs[0].name, e.routine, e.rung);
                      else if (e.tag) openTab({ kind: 'tags', scope: e.scope && e.scope !== 'controller' && getProgram(project, e.scope) ? e.scope : null });
                    }}
                  >
                    <span className="ic">{e.severity === 'error' ? '✖' : '▲'}</span>
                    <span className="msg">{e.message}</span>
                    {quickFix(e)}
                    <span className="loc">{errorLocation(e)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <WatchList bay={bay} toast={toast} />
            )}
          </div>
        )}
      </div>

      {/* ---------------------------------------------------------- status bar */}
      <div className="ws-status">
        <span className={`st-mode ${mode === 'RUN' ? 'run' : mode === 'FAULTED' ? 'fault' : 'prog'}`}>{mode === 'RUN' ? 'Run' : mode === 'FAULTED' ? 'Faulted' : 'Program'}</span>
        <span>
          Scan {fmtScan(stats.lastScanUs)} <span className="ws-dim">(max {fmtScan(stats.maxScanUs)})</span>
        </span>
        <span>Scans {stats.scans.toLocaleString()}</span>
        <span>Period {project.controller.scanPeriodMs ?? 10} ms</span>
        {c.forcesActive && <span className="st-forced">I/O Forced</span>}
        <span className="ws-flex" />
        {active?.kind === 'routine' && (
          <span className="ws-dim">
            {active.program} › {active.routine}
            {activeRung !== null && activeRung !== undefined ? ` › Rung ${activeRung}` : ''}
          </span>
        )}
        <span className="ws-dim">Esc closes</span>
      </div>

      {confirm && (
        <div className="ws-modal-back" onClick={() => setConfirm(null)}>
          <div className="ws-modal" onClick={(e) => e.stopPropagation()}>
            <p>{confirm.msg}</p>
            <div className="ws-row end">
              <button className="ws-btn" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                className="ws-btn primary"
                autoFocus
                onClick={() => {
                  const fn = confirm.yes;
                  setConfirm(null);
                  fn();
                }}
              >
                {confirm.yesLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
