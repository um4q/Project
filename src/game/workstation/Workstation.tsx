/**
 * The PLC workstation (opened from a bay's laptop): a windowed desktop over
 * the live 3D bay. A top bar with the menus (File, Edit, View, Controller,
 * Help) and the toolbar (undo / redo, mode, download, verify, forces, faults);
 * floating windows (Controller Organizer, Logic with the routine / tag /
 * module / Add-On Instruction tabs, Toolbox, Watch, Machine, Errors) that move,
 * resize, minimize and maximize; and a taskbar with the controller status.
 * The desktop between the windows is transparent: the machine is framed
 * there (viewState.wsRegion) and dragging it orbits the camera. Live values
 * refresh at 10 Hz.
 */
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ProjectDef, VerifyError } from '../../plc';
import type { Bay } from '../../sim/bay';
import { world } from '../worldInstance';
import { useGame } from '../store';
import { useTick } from '../useTick';
import { viewState } from '../lab/viewState';
import { LadderEditor } from './LadderEditor';
import { TagEditor } from './TagEditor';
import { ModuleView } from './ModuleView';
import { AoiView } from './AoiView';
import { Organizer } from './Organizer';
import { WatchList } from './WatchList';
import { Toolbox } from './Toolbox';
import { MachinePanel } from './MachinePanel';
import { ShortcutsHelp } from './ShortcutsHelp';
import { MenuBar, type MenuDef, type MenuEntry } from './MenuBar';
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
import { activeLadder, sendLadder, subscribeLadder, type LadderCommand } from './ladderBus';
import { applyEdit, historyState, redoEdit, undoEdit } from './history';
import { Taskbar, WindowFrame, focusWindow, otherRects, useDesktopLayout, zIndexOf } from './windows/WindowManager';
import {
  OPACITIES,
  PRESETS,
  WIN_IDS,
  WIN_INFO,
  close as closeWin,
  focused as focusedWin,
  layoutFreeArea,
  minimize,
  presetLayout,
  raise,
  setRect,
  show,
  taskbarClick,
  toggleMax,
  visible,
  type PresetId,
  type WinId,
} from './windows/layout';
import { tabKey, tabTitle, type ToastKind, type WsApi, type WsTab } from './wsTypes';
import './workstation.css';
import './windows/windows.css';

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

/** Keys typed into a field (the global non-Ctrl shortcuts leave them alone). */
export function isTypingTarget(t: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
}

/** What to say when a ladder command did not apply. */
const LADDER_MISS: Partial<Record<LadderCommand['kind'], string>> = {
  paste: 'Nothing to paste - copy an instruction or rung first',
  addBranch: 'Select an instruction to put a branch around it',
  moveUp: 'Select a rung to move',
  moveDown: 'Select a rung to move',
  editText: 'Select a rung to edit it as text',
};

function WorkstationView({ bay }: { bay: Bay }) {
  useTick(10);
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const close = useGame((s) => s.closeOverlay);
  const c = bay.controller;
  const [tabs, setTabs] = useState<WsTab[]>(() => [mainTab(bay), { kind: 'tags', scope: null }]);
  const [activeKey, setActiveKey] = useState(() => tabKey(mainTab(bay)));
  const [selection, setSelection] = useState<Record<string, number | null>>({});
  const [focusTick, setFocusTick] = useState(0);
  const [toastMsg, setToastMsg] = useState<{ msg: string; kind: ToastKind; id: number } | null>(null);
  const [confirm, setConfirm] = useState<{ msg: string; yes: () => void; yesLabel: string } | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'saveAs'; reason?: string; name: string; description: string } | { kind: 'open' } | null>(null);
  const [help, setHelp] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [snapPreview, setSnapPreview] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const { area, layout, setLayout } = useDesktopLayout(areaRef);
  const project = bay.project;
  const saves = baySaves(bay);
  const current = saves.current();
  /** Name of an Untitled project (e.g. the save file it was imported from) */
  const untitled = current ? null : saves.untitledHint();
  /** What the editor project is called: its save file, else the Untitled project's name */
  const editorName = current?.name ?? untitled?.name;
  const modified = saves.isModified(project);
  const modalOpen = !!confirm || !!dialog || help;
  const hist = historyState(bay);
  const ladder = activeLadder();

  /** Where the editor project does not fit the bay's controller and rack (part of Verify; download is refused) */
  const hardwareErrors = useMemo(() => bay.hardwareErrors(project), [bay, project]);
  const hwChip = useMemo(() => hardwareChip(project, bay.rack), [bay, project]);
  // the hardware errors come first in verify.errors (see verifyForBay)
  const verify = useMemo(() => verifyForBay(bay, project), [bay, project]);

  useEffect(() => {
    rootRef.current?.focus();
    if (typeof document !== 'undefined' && document.pointerLockElement) document.exitPointerLock?.();
  }, []);

  // the Edit menu's ladder items follow the ladder editor the user works in
  useEffect(() => subscribeLadder(bump), []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg((cur) => (cur && cur.id === toastMsg.id ? null : cur)), 4500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // ------------------------------------------------------------------ the bay view: frame the machine in the free desktop
  const free = useMemo(() => layoutFreeArea(layout, area), [layout, area]);
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el || typeof window === 'undefined') return;
    const b = el.getBoundingClientRect();
    const r = free ?? { x: 0, y: 0, w: area.w, h: area.h };
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    viewState.wsRegion = { x0: (b.left + r.x) / vw, y0: (b.top + r.y) / vh, x1: (b.left + r.x + r.w) / vw, y1: (b.top + r.y + r.h) / vh };
  }, [free, area]);
  useEffect(
    () => () => {
      viewState.wsRegion = null;
    },
    [],
  );

  // ------------------------------------------------------------------ windows
  const showWin = (id: WinId, focusIt = false) => {
    setLayout((l) => show(l, id));
    if (focusIt) focusWindow(id);
  };
  const resetLayout = (preset: PresetId = 'logic-machine') => {
    setLayout((l) => presetLayout(preset, area, l.opacity));
    if (preset === 'logic-machine') toast('Window layout reset', 'info');
  };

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
  const closeHelp = () => {
    setHelp(false);
    restoreFocus();
  };
  const apply = (p: ProjectDef) => {
    applyEdit(bay, p);
    bump();
  };
  const openTab = (t: WsTab) => {
    const k = tabKey(t);
    setTabs((cur) => (cur.some((x) => tabKey(x) === k) ? cur : [...cur, t]));
    setActiveKey(k);
    showWin('logic');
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
      showWin('watch');
    },
    verify,
  };

  // ------------------------------------------------------------------ commands
  const doUndo = () => {
    if (undoEdit(bay)) bump();
    else toast('Nothing to undo', 'info');
  };
  const doRedo = () => {
    if (redoEdit(bay)) bump();
    else toast('Nothing to redo', 'info');
  };
  const ladderCmd = (cmd: LadderCommand) => {
    if (!activeLadder()) {
      toast('Open a routine in the Logic window first', 'info');
      return;
    }
    if (!sendLadder(cmd)) toast(LADDER_MISS[cmd.kind] ?? 'Select an instruction or rung in the ladder editor first', 'info');
    bump();
  };

  const doVerify = () => {
    showWin('errors');
    if (verify.ok) toast(`Verify complete - 0 errors, ${verify.warnings.length} warning(s)`, 'ok');
    else if (hardwareErrors.length)
      toast(`Verify found ${verify.errors.length} error(s) - the project was made for other hardware than this bay's. ${hardwareSummary(hardwareErrors)}`, 'err');
    else toast(`Verify found ${verify.errors.length} error(s)`, 'err');
  };

  const doDownload = () => {
    const v = verifyForBay(bay);
    if (!v.ok) {
      showWin('errors');
      toast(downloadRefusal(v.errors, bay.hardwareErrors(bay.project)), 'err');
      bump();
      return;
    }
    const wasRun = c.mode === 'RUN';
    const res = bay.download(bay.project, wasRun);
    if (!res.ok) {
      showWin('errors');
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

  const toggleForces = () => {
    c.io.forcesEnabled = !c.io.forcesEnabled;
    toast(c.io.forcesEnabled ? 'I/O forces enabled' : 'I/O forces disabled', c.io.forcesEnabled ? 'info' : 'ok');
    bump();
  };
  const removeForces = () => {
    c.io.clearForces();
    toast('All forces removed', 'ok');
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
      if (r.verifyErrors.length || r.hardwareErrors.length) showWin('errors');
      const m = editorImportMessage(r, r.name ? `'${r.name}'` : file.name);
      toast(m.text, m.kind);
      bump();
    };
    if (modified) ask(`Replace the project in the editor with ${file.name}? Unsaved changes${editorName ? ` to '${editorName}'` : ''} are lost.`, doImport, 'Import');
    else doImport();
  };

  const newProgram = () =>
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
    );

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
      // the reasons (hardware or verify errors) are listed in the Errors window
      else if (r.ok) showWin('errors');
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
  /** Esc: a menu, then a dialog, then the help, else the workstation closes. */
  const escape = () => {
    if (openMenu) setOpenMenu(null);
    else if (confirm) closeConfirm();
    else if (dialog) closeDialog();
    else if (help) closeHelp();
    else close();
  };

  /**
   * Global shortcuts (shortcuts.ts 'Global' and 'Windows', plus the mode keys):
   * one window listener that runs after the panes, so it skips what they handled
   * (defaultPrevented) and, except for Ctrl / Meta combinations, keys typed into
   * fields. Ctrl+Z / Ctrl+Y inside a field stay the field's own text undo.
   */
  const onGlobalKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (modalOpen) {
      // no commands behind a dialog; keep the browser's Save page / bookmark / help keys away too
      if ((ctrl && !e.altKey && ['s', 'd', 'o'].includes(k)) || e.key === 'F1') e.preventDefault();
      return;
    }
    const typing = isTypingTarget(e.target);
    if (!ctrl && typing && !/^F\d+$/.test(e.key)) return;
    if (e.altKey && !ctrl && !e.shiftKey) {
      if (e.code === 'KeyR' || e.code === 'KeyP') setMode(e.code === 'KeyR' ? 'RUN' : 'PROGRAM');
      else {
        const d = /^(?:Digit|Numpad)([0-6])$/.exec(e.code);
        if (!d) return;
        const n = Number(d[1]);
        if (n === 0) resetLayout();
        else showWin(WIN_IDS[n - 1], true);
      }
      e.preventDefault();
      return;
    }
    if (e.key === 'F1' && !ctrl && !e.altKey && !e.shiftKey) {
      setOpenMenu(null);
      setHelp(true);
      e.preventDefault();
      return;
    }
    if (!ctrl || e.altKey) return;
    if (typing && (k === 'z' || k === 'y')) return;
    if (!e.shiftKey && k === 'z') doUndo();
    else if ((!e.shiftKey && k === 'y') || (e.shiftKey && k === 'z')) doRedo();
    else if (!e.shiftKey && k === 'd') doDownload();
    else if (e.shiftKey && k === 'r') setMode('RUN');
    else if (e.shiftKey && k === 'p') setMode('PROGRAM');
    else if (!e.shiftKey && k === 's') saveProject();
    else if (e.shiftKey && k === 's') openSaveAs();
    else if (!e.shiftKey && k === 'o') setDialog({ kind: 'open' });
    else return;
    setOpenMenu(null);
    e.preventDefault();
  };
  const keyRef = useRef({ onGlobalKey, escape });
  keyRef.current = { onGlobalKey, escape };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyRef.current.onGlobalKey(e);
    // Esc typed outside the workstation (e.g. after clicking the bay): handled before the player's own Esc
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const root = rootRef.current;
      if (root && e.target instanceof Node && root.contains(e.target)) return;
      // popups the panes render on document.body (the ladder context menu) close themselves
      if (e.target instanceof Element && e.target.closest('.lx-menu')) return;
      e.preventDefault();
      keyRef.current.escape();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onEsc, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onEsc, true);
    };
  }, []);

  /** Esc inside the workstation that no pane used (the player's Esc never sees it). */
  const onRootKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    escape();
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
  const alarms = bay.machine.alarms ?? [];
  const top = focusedWin(layout);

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
  const where =
    active?.kind === 'routine'
      ? `${active.program} › ${active.routine}${activeRung !== null && activeRung !== undefined ? ` › Rung ${activeRung}` : ''}`
      : active
        ? tabTitle(active)
        : '';

  const contents: Record<WinId, React.ReactNode> = {
    organizer: <Organizer api={api} active={active} />,
    logic: (
      <div className="ws-center">
        <div className="ws-tabs">
          {tabs.map((t) => {
            const k = tabKey(t);
            return (
              <div key={k} className={`ws-tab${active && k === tabKey(active) ? ' active' : ''}`} onClick={() => setActiveKey(k)}>
                <span className="ic">{t.kind === 'routine' ? '≣' : t.kind === 'tags' ? '⊞' : t.kind === 'aoi' ? '◈' : '▭'}</span>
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
    ),
    toolbox: <Toolbox api={api} />,
    watch: <WatchList bay={bay} toast={toast} />,
    machine: <MachinePanel bay={bay} toast={toast} setMode={setMode} clearFault={clearFault} />,
    errors: (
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
    ),
  };

  const errCount = verify.errors.length;
  const badges: Partial<Record<WinId, React.ReactNode>> = {
    errors:
      errCount > 0 ? (
        <span className="ws-count err">{errCount}</span>
      ) : verify.warnings.length > 0 ? (
        <span className="ws-count">{verify.warnings.length}</span>
      ) : undefined,
    machine: alarms.length > 0 ? <span className="ws-count warn">{alarms.length}</span> : undefined,
  };

  // ------------------------------------------------------------------ menus
  const L = (label: string, cmd: LadderCommand, keys?: string): MenuEntry => ({ label, keys, disabled: !ladder, run: () => ladderCmd(cmd) });
  const menus: MenuDef[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'New Program…', run: newProgram, title: 'Start from an empty MainRoutine (I/O tags kept)' },
        { label: 'Open…', keys: 'Ctrl+O', run: () => setDialog({ kind: 'open' }) },
        { label: 'Save', keys: 'Ctrl+S', run: saveProject },
        { label: 'Save As…', keys: 'Ctrl+Shift+S', run: () => openSaveAs() },
        { sep: true },
        { label: 'Export Project File…', run: exportProject, title: 'Download the editor project, unsaved changes included, as a .lsim.json save file' },
        { label: 'Import Project File…', run: () => fileRef.current?.click(), title: 'Load a .lsim.json save file or project into the editor' },
        { sep: true },
        { label: 'Close Workstation', keys: 'Esc', run: close },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        { label: 'Undo', keys: 'Ctrl+Z', disabled: !hist.canUndo, run: doUndo },
        { label: 'Redo', keys: 'Ctrl+Y', disabled: !hist.canRedo, run: doRedo },
        { sep: true },
        L('Cut', { kind: 'cut' }, 'Ctrl+X'),
        L('Copy', { kind: 'copy' }, 'Ctrl+C'),
        L('Paste', { kind: 'paste' }, 'Ctrl+V'),
        L('Delete', { kind: 'delete' }, 'Del'),
        { sep: true },
        L('Add Rung', { kind: 'addRung' }, 'Insert'),
        L('Add Branch', { kind: 'addBranch' }, 'Ctrl+B'),
        L('Duplicate Rung', { kind: 'duplicate' }, 'Ctrl+Shift+D'),
        L('Move Rung Up', { kind: 'moveUp' }, 'Alt+↑'),
        L('Move Rung Down', { kind: 'moveDown' }, 'Alt+↓'),
        { sep: true },
        L('Edit Rung as Text', { kind: 'editText' }, 'Ctrl+E'),
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        ...WIN_IDS.map(
          (id, i): MenuEntry => ({
            label: WIN_INFO[id].title,
            keys: `Alt+${i + 1}`,
            checked: visible(layout.wins[id]),
            run: () => (visible(layout.wins[id]) ? setLayout((l) => closeWin(l, id)) : showWin(id, true)),
          }),
        ),
        { sep: true },
        ...PRESETS.map((p): MenuEntry => ({ label: `Layout: ${p.label}`, run: () => resetLayout(p.id) })),
        { label: 'Reset Layout', keys: 'Alt+0', run: () => resetLayout() },
        { sep: true },
        ...OPACITIES.map(
          (o): MenuEntry => ({
            label: `Window Opacity ${Math.round(o * 100)} %`,
            checked: Math.abs(layout.opacity - o) < 0.005 ? 'radio' : false,
            run: () => setLayout((l) => ({ ...l, opacity: o })),
          }),
        ),
        { sep: true },
        { label: 'Re-frame the Machine', title: 'Reset the bay camera (also: double-click the bay)', run: () => void viewState.wsReframe++ },
      ],
    },
    {
      id: 'ctrl',
      label: 'Controller',
      items: [
        { label: 'Program Mode', keys: 'Alt+P', checked: mode === 'PROGRAM' ? 'radio' : false, disabled: mode === 'FAULTED', run: () => setMode('PROGRAM') },
        { label: 'Run Mode', keys: 'Alt+R', checked: mode === 'RUN' ? 'radio' : false, disabled: mode === 'FAULTED' || !c.project, run: () => setMode('RUN') },
        { sep: true },
        { label: 'Verify Controller', run: doVerify },
        { label: 'Download', keys: 'Ctrl+D', run: doDownload },
        { sep: true },
        { label: c.io.forcesEnabled ? 'Disable I/O Forces' : 'Enable I/O Forces', run: toggleForces },
        { label: 'Remove All Forces', disabled: forces.length === 0, run: removeForces },
        { label: 'Clear Major Fault', disabled: mode !== 'FAULTED', run: clearFault },
        { sep: true },
        {
          label: 'Reset Machine',
          title: 'Empty the machine and clear jams',
          run: () => {
            bay.resetMachine();
            toast('Machine reset', 'ok');
          },
        },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [{ label: 'Keyboard Shortcuts', keys: 'F1', run: () => setHelp(true) }],
    },
  ];

  const freeHint = free && free.w >= 300 && free.h >= 160;

  return (
    <div className="ws ws-desktop" ref={rootRef} tabIndex={-1} onKeyDown={onRootKeyDown} style={{ '--ws-win-opacity': layout.opacity } as React.CSSProperties}>
      {/* ---------------------------------------------------------- top bar: menus */}
      <div className="ws-topbar">
        <div className="ws-menu">
          <span className="ws-logo">LX</span>
          <MenuBar menus={menus} open={openMenu} setOpen={setOpenMenu} />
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
            <span className="ws-chip warn ws-hw-chip" data-testid="ws-hw-mismatch" title={hwChip.title} onClick={() => showWin('errors')}>
              ⚠ {hwChip.text}
            </span>
          )}
          <span className="ws-sep">|</span>
          <span className="ws-ctrl-name" title={project.controller.catalog}>
            {project.controller.name}
          </span>
          <span className="ws-dim ws-bay-title">{bay.title}</span>
          <span className="ws-flex" />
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

        {/* -------------------------------------------------------- toolbar */}
        <div className="ws-toolbar">
          <div className="ws-seg ws-undo">
            <button disabled={!hist.canUndo} title="Undo (Ctrl+Z)" aria-label="Undo" onMouseDown={(e) => e.preventDefault()} onClick={doUndo}>
              ↶
            </button>
            <button disabled={!hist.canRedo} title="Redo (Ctrl+Y)" aria-label="Redo" onMouseDown={(e) => e.preventDefault()} onClick={doRedo}>
              ↷
            </button>
          </div>
          <span className="ws-tsep" />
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
          <button className="ws-btn" title="Enable or disable all I/O forces" onClick={toggleForces}>
            {c.io.forcesEnabled ? 'Disable Forces' : 'Enable Forces'}
          </button>
          {forces.length > 0 && (
            <button className="ws-btn" title="Remove every force" onClick={removeForces}>
              Remove Forces
            </button>
          )}
          {mode === 'FAULTED' && (
            <button className="ws-btn danger" onClick={clearFault}>
              Clear Fault
            </button>
          )}
          <span className="ws-flex" />
          <button className="ws-btn ws-quick" title={current && !current.builtIn ? `Save to '${current.name}' (Ctrl+S)` : 'Save (Ctrl+S) - opens Save As: built-in projects are read-only'} onClick={saveProject}>
            Save
          </button>
          <button className="ws-btn ws-quick" title="Open a save file: built-in projects and your own save files (Ctrl+O)" onClick={() => setDialog({ kind: 'open' })}>
            Open…
          </button>
          <button className="ws-btn ws-quick icon-only" title="Keyboard shortcuts (F1)" aria-label="Keyboard shortcuts" onClick={() => setHelp(true)}>
            ?
          </button>
        </div>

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
      </div>

      {/* ---------------------------------------------------------- desktop */}
      <div className="ws-workarea" ref={areaRef}>
        {freeHint && (
          <div className="ws-bay-hint" style={{ left: free.x, top: free.y + free.h - 30, width: free.w }}>
            <span>Drag to orbit · right-drag to pan · wheel to zoom · double-click to re-frame</span>
          </div>
        )}
        {snapPreview && <div className="ws-snap-preview" style={{ left: snapPreview.x, top: snapPreview.y, width: snapPreview.w, height: snapPreview.h }} />}
        {WIN_IDS.map((id) =>
          layout.wins[id].open ? (
            <WindowFrame
              key={id}
              id={id}
              state={layout.wins[id]}
              area={area}
              zIndex={zIndexOf(layout, id)}
              isFocused={top === id}
              body={id === 'organizer' || id === 'logic' ? 'fill' : 'scroll'}
              badge={id === 'errors' ? badges.errors : undefined}
              subtitle={id === 'logic' ? where : id === 'machine' ? bay.title : undefined}
              areaEl={() => areaRef.current}
              others={() => otherRects(layout, id, area)}
              onRaise={() => setLayout((l) => raise(l, id))}
              onCommit={(r, zone) =>
                setLayout((l) => {
                  if (zone === 'top') {
                    const cur = l.wins[id];
                    return cur.max ? raise(l, id) : toggleMax(l, id);
                  }
                  return raise(setRect(l, id, r, area), id);
                })
              }
              onPreview={setSnapPreview}
              onMinimize={() => setLayout((l) => minimize(l, id))}
              onToggleMax={() => setLayout((l) => toggleMax(l, id))}
              onClose={() => setLayout((l) => closeWin(l, id))}
            >
              {contents[id]}
            </WindowFrame>
          ) : null,
        )}
      </div>

      {/* ---------------------------------------------------------- taskbar + status */}
      <Taskbar layout={layout} onClick={(id) => setLayout((l) => taskbarClick(l, id))} badges={badges}>
        <div className="ws-tstatus">
          <span className={`st-mode ${mode === 'RUN' ? 'run' : mode === 'FAULTED' ? 'fault' : 'prog'}`}>{mode === 'RUN' ? 'Run' : mode === 'FAULTED' ? 'Faulted' : 'Program'}</span>
          {c.forcesActive && <span className="st-forced">I/O Forced</span>}
          <span className="st-scan" title={`Scans ${stats.scans.toLocaleString()} - period ${project.controller.scanPeriodMs ?? 10} ms`}>
            Scan {fmtScan(stats.lastScanUs)} <span className="ws-dim">(max {fmtScan(stats.maxScanUs)})</span>
          </span>
          <span className="st-scans">Scans {stats.scans.toLocaleString()}</span>
          {where && <span className="ws-dim st-where">{where}</span>}
          <span className={`st-proj${modified ? ' modified' : ''}`} title={modified ? 'The editor project has unsaved changes' : 'Saved'}>
            {editorName ?? 'Untitled'}
            {modified ? ' ●' : ''}
          </span>
        </div>
      </Taskbar>

      {toastMsg && (
        <div className={`ws-toast ${toastMsg.kind}`} onClick={() => setToastMsg(null)} role="status">
          {toastMsg.msg}
        </div>
      )}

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
      {help && <ShortcutsHelp onClose={closeHelp} />}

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
