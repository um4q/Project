/**
 * The PLC workstation overlay (opened from a bay's laptop): a Logix-style
 * editor docked on the left of the screen while the 3D machine stays visible
 * on the right. Menu strip (save files: Save / Save As / Open, New, project
 * Export / Import), toolbar (mode, download, verify, forces, faults),
 * controller organizer, routine / tag / module / Add-On Instruction tabs,
 * errors and watch panes and a status bar. Live values refresh at 10 Hz.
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
import { AoiView } from './AoiView';
import { Organizer } from './Organizer';
import { WatchList } from './WatchList';
import { OpenDialog, SaveAsDialog } from './SaveDialogs';
import { addTag, getProgram, scopeTags, undefinedTagFix } from './projectEdit';
import {
  commitEditorProject,
  downloadText,
  editorImportMessage,
  exportEditorProject,
  importIntoEditor,
  openOutcomeMessage,
  openSaveInBay,
  saveAsInBay,
  saveAsSuggestion,
  saveCurrentInBay,
} from './saveActions';
import { downloadRefusal, hardwareChip, hardwareSummary, verifyForBay } from './hardware';
import { baySaves, parseProjectFile } from '../../sim/saves';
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
  const [dialog, setDialog] = useState<{ kind: 'saveAs'; reason?: string; name: string; description: string } | { kind: 'open' } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const project = bay.project;
  const saves = baySaves(bay);
  const current = saves.current();
  /** Name of an Untitled project (e.g. the save file it was imported from) */
  const untitled = current ? null : saves.untitledHint();
  /** What the editor project is called: its save file, else the Untitled project's name */
  const editorName = current?.name ?? untitled?.name;
  const modified = saves.isModified(project);
  const modalOpen = !!confirm || !!dialog;

  /** Where the editor project does not fit the bay's controller and rack (part of Verify; download is refused) */
  const hardwareErrors = useMemo(() => bay.hardwareErrors(project), [bay, project]);
  const hwChip = useMemo(() => hardwareChip(project, bay.rack), [bay, project]);
  // the hardware errors come first in verify.errors (see verifyForBay)
  const verify = useMemo(() => verifyForBay(bay, project), [bay, project]);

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
  /** After a dialog closes, keep the keyboard focus in the overlay (an open dialog's list first). */
  const restoreFocus = () =>
    setTimeout(() => {
      const root = rootRef.current;
      const target = root?.querySelector<HTMLElement>('.ws-save-list') ?? root?.querySelector<HTMLElement>('.ws-dialog') ?? root;
      if (target && !target.contains(document.activeElement)) target.focus();
    }, 0);
  const closeConfirm = () => {
    setConfirm(null);
    restoreFocus();
  };
  const closeDialog = () => {
    setDialog(null);
    restoreFocus();
  };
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
    openAoi: (name) => openTab({ kind: 'aoi', name }),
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
    else if (hardwareErrors.length)
      toast(`Verify found ${verify.errors.length} error(s) - the project was made for other hardware than this bay's. ${hardwareSummary(hardwareErrors)}`, 'err');
    else toast(`Verify found ${verify.errors.length} error(s)`, 'err');
  };

  const doDownload = () => {
    const v = verifyForBay(bay);
    if (!v.ok) {
      setBottomTab('errors');
      setBottomOpen(true);
      toast(downloadRefusal(v.errors, bay.hardwareErrors(bay.project)), 'err');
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

  /** Export the editor project, unsaved changes included, as a save file (the same format as Open… › Export). */
  const exportProject = () => {
    const r = exportEditorProject(bay, saves);
    if (!r.ok) {
      toast(`Export failed: ${r.error}`, 'err');
      return;
    }
    try {
      downloadText(r.fileName, r.json);
      toast(`Exported the editor project as ${r.fileName}`, 'ok');
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, 'err');
    }
  };

  /**
   * Import a project file (save file or bare project) into the editor. It is
   * Untitled until saved, under the save file's own name (Save As suggests it).
   */
  const importFile = async (file: File) => {
    let text: string;
    try {
      text = await file.text();
    } catch (e) {
      toast(`Import failed: ${(e as Error).message}`, 'err');
      return;
    }
    const parsed = parseProjectFile(text);
    if (!parsed.ok) {
      toast(`Import failed: ${parsed.error}`, 'err');
      return;
    }
    const doImport = () => {
      const r = importIntoEditor(bay, saves, parsed, file.name);
      resetTabs();
      if (r.verifyErrors.length || r.hardwareErrors.length) {
        setBottomTab('errors');
        setBottomOpen(true);
      }
      const m = editorImportMessage(r, r.name ? `'${r.name}'` : file.name);
      toast(m.text, m.kind);
      bump();
    };
    if (modified) ask(`Replace the project in the editor with ${file.name}? Unsaved changes${editorName ? ` to '${editorName}'` : ''} are lost.`, doImport, 'Import');
    else doImport();
  };

  const verifyNote = () =>
    hardwareErrors.length
      ? ' - it was made for other hardware and cannot be downloaded to this bay (a page reload starts this bay with the default project)'
      : !verify.ok
        ? ` - it has ${verify.errors.length} verify error(s): it cannot be downloaded until they are fixed (until then a page reload starts this bay with the default project)`
        : bay.dirty
          ? ' (with edits that are not downloaded yet)'
          : '';

  /**
   * Save (Ctrl+S): overwrite the current user save file. A built-in save is
   * read-only and an Untitled project has no file yet: both open Save As. The
   * working copy (restored on page load) is saved either way.
   */
  const saveProject = () => {
    const r = saveCurrentInBay(bay, saves);
    if (!r) {
      const cur = saves.current();
      const hint = cur ? null : saves.untitledHint();
      openSaveAs(
        cur
          ? `'${cur.name}' is a built-in save file and is read-only. Save your project as a new save file.`
          : `${hint ? `'${hint.name}'` : 'This project'} is not in a save file yet. Give it a name to save it.`,
      );
      return;
    }
    if (!r.ok) toast(`Save failed: ${r.error}`, 'err');
    else toast(`Saved '${r.save.name}'${verifyNote()}${r.storageError ? `. ${r.storageError}` : ''}`, verify.ok && !r.storageError ? 'ok' : 'err');
    bump();
  };

  const openSaveAs = (reason?: string) => {
    const s = saveAsSuggestion(bay, saves);
    setDialog({ kind: 'saveAs', reason, name: s.name, description: s.description });
  };

  const submitSaveAs = (name: string, description: string): string | null => {
    const r = saveAsInBay(bay, saves, name, description);
    if (!r.ok) return r.error;
    closeDialog();
    toast(`Saved as '${r.save.name}'${verifyNote()}${r.storageError ? `. ${r.storageError}` : ''}`, verify.ok && !r.storageError ? 'ok' : 'err');
    bump();
    return null;
  };

  /** Open a save file: replace the editor project, download and Run (editor only when it does not verify). */
  const openSave = (id: string) => {
    const info = saves.info(id);
    if (!info) return;
    const doOpen = () => {
      const r = openSaveInBay(bay, saves, id);
      setDialog(null);
      resetTabs();
      const m = openOutcomeMessage(r);
      toast(m.text, m.kind);
      if (r.ok && r.downloaded) reportFaultSoon();
      else if (r.ok) {
        // the reasons (hardware or verify errors) are listed in the Errors pane
        setBottomTab('errors');
        setBottomOpen(true);
      }
      restoreFocus();
      bump();
    };
    if (modified)
      ask(
        id === current?.id
          ? `Discard your changes and reopen '${info.name}' as it was saved?`
          : `Open '${info.name}'? The project in the editor has unsaved changes${editorName ? ` to '${editorName}'` : ''}; they are lost unless you save them first.`,
        doOpen,
        id === current?.id ? 'Discard and reopen' : 'Open without saving',
      );
    else doOpen();
  };

  const resetTabs = () => {
    setTabs([mainTab(bay), { kind: 'tags', scope: null }]);
    setActiveKey(tabKey(mainTab(bay)));
    setSelection({});
  };

  // ------------------------------------------------------------------ keys
  /**
   * Ctrl+D download, Ctrl+Shift+R / Alt+R run, Ctrl+Shift+P / Alt+P program, Ctrl+S save,
   * Ctrl+Shift+S save as, Ctrl+O open (the Alt keys for browsers that keep Ctrl+Shift+P / R
   * for themselves). Nothing runs while a dialog is open. Returns true when handled.
   */
  const shortcut = (e: KeyboardEvent | React.KeyboardEvent): boolean => {
    if (modalOpen) {
      // no commands behind a dialog; keep the browser's Save page / bookmark keys away too
      if ((e.ctrlKey || e.metaKey) && !e.altKey && ['s', 'd', 'o'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        return true;
      }
      return false;
    }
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
    else if (e.shiftKey && k === 's') openSaveAs();
    else if (!e.shiftKey && k === 'o') setDialog({ kind: 'open' });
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
      if (confirm) closeConfirm();
      else if (dialog) closeDialog();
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
  } else if (active?.kind === 'aoi') {
    body = <AoiView api={api} name={active.name} />;
  }

  const activeRung = active?.kind === 'routine' ? selection[tabKey(active)] : null;

  return (
    <div className="ws" ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown}>
      {/* ---------------------------------------------------------- menu strip */}
      <div className="ws-menu">
        <span className="ws-logo">LX</span>
        <span className="ws-app">LogixSim Workstation</span>
        <span className="ws-sep">|</span>
        <span
          className={`ws-savefile${modified ? ' modified' : ''}`}
          data-testid="ws-savefile"
          title={
            current
              ? `Save file '${current.name}'${current.builtIn ? ' (built-in, read-only)' : ''}${modified ? ' - the editor project has unsaved changes' : ''}`
              : `${untitled ? `'${untitled.name}'` : 'Untitled'} - this project is not in a save file yet (Save / Save As)`
          }
        >
          <span className="ic">▤</span>
          <span className="nm">{current?.name ?? untitled?.name ?? 'Untitled'}</span>
          {current?.builtIn && <span className="ws-dim"> (built-in)</span>}
          {modified && (
            <span className="ws-modmark">
              ●<span className="tx">{current ? ' modified' : ' not saved'}</span>
            </span>
          )}
        </span>
        {hwChip && (
          <span
            className="ws-chip warn ws-hw-chip"
            data-testid="ws-hw-mismatch"
            title={hwChip.title}
            onClick={() => (setBottomTab('errors'), setBottomOpen(true))}
          >
            ⚠ {hwChip.text}
          </span>
        )}
        <span className="ws-sep">|</span>
        <span className="ws-ctrl-name" title={project.controller.catalog}>
          {project.controller.name}
        </span>
        <span className="ws-dim ws-bay-title">{bay.title}</span>
        <span className="ws-flex" />
        <button className="ws-mbtn" title={current && !current.builtIn ? `Save to '${current.name}' (Ctrl+S)` : 'Save (Ctrl+S) - opens Save As: built-in projects are read-only'} onClick={saveProject}>
          Save
        </button>
        <button className="ws-mbtn" title="Save the project as a new save file (Ctrl+Shift+S)" onClick={() => openSaveAs()}>
          Save As…
        </button>
        <button className="ws-mbtn" title="Open a save file: built-in projects and your own save files (Ctrl+O)" onClick={() => setDialog({ kind: 'open' })}>
          Open…
        </button>
        <button
          className="ws-mbtn"
          title="Start from an empty MainRoutine (I/O tags kept)"
          onClick={() =>
            ask(
              `Start a new empty program? Rungs and internal tags are removed (I/O tags are kept).${modified ? ' Unsaved changes in the editor are lost.' : ''} The new project is Untitled until you use Save As, and nothing changes in the controller until you download.`,
              () => {
                bay.loadStarter();
                const storageError = commitEditorProject(bay, saves, null);
                resetTabs();
                bump();
                if (storageError) toast(`New empty program. ${storageError}`, 'err');
                else toast('New empty program - write your rungs, then Download', 'ok');
              },
              'New program',
            )
          }
        >
          New
        </button>
        <span className="ws-sep">|</span>
        <button className="ws-mbtn" title="Download the editor project, unsaved changes included, as a .lsim.json save file" onClick={exportProject}>
          Export
        </button>
        <button className="ws-mbtn" title="Load a .lsim.json save file or project into the editor (Open… › Import file… adds it to your save files instead)" onClick={() => fileRef.current?.click()}>
          Import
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
                    className={`ws-err-row ${e.severity}${e.routine && e.rung !== undefined ? ' link' : ''}${i < hardwareErrors.length ? ' hw' : ''}`}
                    onClick={() => {
                      if (e.routine) openRoutine(e.program ?? project.programs[0].name, e.routine, e.rung);
                      else if (e.tag) openTab({ kind: 'tags', scope: e.scope && e.scope !== 'controller' && getProgram(project, e.scope) ? e.scope : null });
                    }}
                  >
                    <span className="ic">{e.severity === 'error' ? '✖' : '▲'}</span>
                    <span className="msg">{e.message}</span>
                    {quickFix(e)}
                    <span className="loc">{i < hardwareErrors.length ? `Bay hardware (${bay.rack.controller.catalog})` : errorLocation(e)}</span>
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

      {dialog?.kind === 'saveAs' && (
        <SaveAsDialog store={saves} initialName={dialog.name} initialDescription={dialog.description} reason={dialog.reason} onSave={submitSaveAs} onClose={closeDialog} />
      )}
      {dialog?.kind === 'open' && (
        <OpenDialog
          store={saves}
          title={bay.title}
          rack={bay.rack}
          currentId={current?.id ?? null}
          modified={modified}
          onOpen={openSave}
          onClose={closeDialog}
          ask={ask}
          toast={toast}
          onChange={bump}
        />
      )}

      {confirm && (
        <div className="ws-modal-back" onClick={closeConfirm}>
          <div className="ws-modal" role="alertdialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <p>{confirm.msg}</p>
            <div className="ws-row end">
              <button className="ws-btn" onClick={closeConfirm}>
                Cancel
              </button>
              <button
                className="ws-btn primary"
                autoFocus
                onClick={() => {
                  const fn = confirm.yes;
                  closeConfirm();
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
