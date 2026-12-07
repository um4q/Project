/**
 * Save file dialogs of the workstation: Save As (name + description) and Open
 * (built-in and user save files with open / rename / delete / duplicate /
 * export / import). Keys typed here never move the player (it ignores
 * movement keys while the workstation is open), and Esc closes the top-most
 * dialog.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SaveInfo, SaveStore } from '../../sim/saves';
import type { RackLayout } from '../../sim/types';
import { dialogImportMessage, downloadText, fmtTime, saveHardwareBadge } from './saveActions';
import type { ToastKind } from './wsTypes';

// ---------------------------------------------------------------------------- Save As

interface SaveAsProps {
  store: SaveStore;
  /** Suggested name */
  initialName: string;
  /** Suggested description (e.g. the one of an imported save file) */
  initialDescription?: string;
  /** Why the dialog opened (e.g. the current save is built-in) */
  reason?: string;
  /** Create the save; returns an error message or null when done */
  onSave(name: string, description: string): string | null;
  onClose(): void;
}

export function SaveAsDialog({ store, initialName, initialDescription, reason, onSave, onClose }: SaveAsProps) {
  const [name, setName] = useState(initialName);
  const [desc, setDesc] = useState(initialDescription ?? '');
  const [error, setError] = useState<string | null>(null);
  const check = store.checkName(name);
  const liveError = name.trim() ? (check.ok ? null : check.error) : null;
  const submit = () => {
    const err = onSave(name, desc);
    if (err) setError(err);
  };
  return (
    <div className="ws-modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ws-modal ws-dialog small" role="dialog" aria-modal="true" aria-label="Save As" tabIndex={-1}>
        <div className="ws-dialog-title">Save As</div>
        {reason && <p className="ws-dialog-note">{reason}</p>}
        <label className="ws-field">
          <span>Save file name</span>
          <input
            autoFocus
            maxLength={80}
            value={name}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
            aria-invalid={!!(error ?? liveError)}
          />
        </label>
        {(error ?? liveError) && <div className="ws-inline-err small">{error ?? liveError}</div>}
        <label className="ws-field">
          <span>
            Description <span className="ws-dim">(optional)</span>
          </span>
          <input
            value={desc}
            maxLength={200}
            placeholder="What this version does"
            onChange={(e) => setDesc(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
          />
        </label>
        <p className="ws-dialog-note ws-dim">Save files are kept in this browser. Use Open… › Export to keep a copy as a file.</p>
        <div className="ws-row end">
          <button className="ws-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="ws-btn primary" onClick={submit} disabled={!name.trim() || !!liveError}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- Open

interface OpenProps {
  store: SaveStore;
  /** Bay title for the dialog heading */
  title: string;
  /** The bay's controller and rack: saves made for other hardware get an "other machine" badge */
  rack: RackLayout;
  /** Id of the save open in the editor (null: Untitled) */
  currentId: string | null;
  /** The editor project differs from the current save */
  modified: boolean;
  /** Open a save in the editor (the workstation confirms unsaved changes) */
  onOpen(id: string): void;
  onClose(): void;
  ask(msg: string, yes: () => void, yesLabel?: string): void;
  toast(msg: string, kind?: ToastKind): void;
  /** Something changed (re-render the workstation header) */
  onChange(): void;
}

export function OpenDialog({ store, title, rack, currentId, modified, onOpen, onClose, ask, toast, onChange }: OpenProps) {
  const [rev, setRev] = useState(0);
  // `rev` re-reads the store after a change made in this dialog
  const list = useMemo(() => store.list(), [store, rev]);
  /** Saves that do not fit this bay's controller / rack (opening them loads the editor only) */
  const hardware = useMemo(() => new Map(list.map((s) => [s.id, saveHardwareBadge(store, rack, s.id)])), [list, store, rack]);
  const [selected, setSelected] = useState<string | null>(() => currentId ?? list[0]?.id ?? null);
  const [renaming, setRenaming] = useState<{ id: string; text: string; error?: string } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const sel = list.find((s) => s.id === selected) ?? null;

  const changed = (select?: string | null) => {
    setRev((r) => r + 1);
    if (select !== undefined) setSelected(select);
    onChange();
  };

  // keep the selected row in view
  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>('tr.sel');
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  useEffect(() => {
    listRef.current?.focus();
  }, []);

  const focusList = () => setTimeout(() => listRef.current?.focus(), 0);

  const startRename = (s: SaveInfo | null) => {
    if (!s) return;
    if (s.builtIn) {
      toast(`'${s.name}' is built-in and read-only. Duplicate it to get a copy you can rename.`, 'info');
      return;
    }
    setRenaming({ id: s.id, text: s.name });
  };

  const commitRename = () => {
    if (!renaming) return;
    const r = store.rename(renaming.id, renaming.text);
    if (!r.ok) {
      setRenaming({ ...renaming, error: r.error });
      return;
    }
    setRenaming(null);
    changed(r.save.id);
    toast(`Renamed to '${r.save.name}'`, 'ok');
    focusList();
  };

  const del = (s: SaveInfo | null) => {
    if (!s) return;
    if (s.builtIn) {
      toast(`'${s.name}' is built-in and cannot be deleted`, 'info');
      return;
    }
    const isCur = s.id === currentId;
    ask(
      `Delete the save file '${s.name}'? This cannot be undone.${isCur ? ' It is open in the editor: the project stays there as Untitled.' : ''}`,
      () => {
        const idx = list.findIndex((x) => x.id === s.id);
        const r = store.remove(s.id);
        if (!r.ok) {
          toast(r.error, 'err');
          return;
        }
        const rest = list.filter((x) => x.id !== s.id);
        changed(rest[Math.min(idx, rest.length - 1)]?.id ?? null);
        toast(`Deleted '${s.name}'`, 'ok');
      },
      'Delete',
    );
  };

  const duplicate = (s: SaveInfo | null) => {
    if (!s) return;
    const r = store.duplicate(s.id);
    if (!r.ok) {
      toast(r.error, 'err');
      return;
    }
    changed(r.save.id);
    toast(`Duplicated as '${r.save.name}'`, 'ok');
    focusList();
  };

  const exportSave = (s: SaveInfo | null) => {
    if (!s) return;
    const r = store.exportJson(s.id);
    if (!r.ok) {
      toast(r.error, 'err');
      return;
    }
    try {
      downloadText(r.fileName, r.json);
      toast(`Exported ${r.fileName}`, 'ok');
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, 'err');
    }
  };

  const importFile = async (file: File) => {
    let text: string;
    try {
      text = await file.text();
    } catch (e) {
      toast(`Import failed: ${(e as Error).message}`, 'err');
      return;
    }
    const r = store.importJson(text);
    if (!r.ok) {
      toast(`Import of ${file.name} failed: ${r.error}`, 'err');
      return;
    }
    changed(r.save.id);
    const m = dialogImportMessage(r, file.name, saveHardwareBadge(store, rack, r.save.id));
    toast(m.text, m.kind);
    focusList();
  };

  /** List keys anywhere in the dialog (buttons keep Enter / Space, inputs keep everything). */
  const onDialogKey = (e: React.KeyboardEvent) => {
    if (renaming) return;
    const t = e.target as HTMLElement;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
    const inList = !!listRef.current?.contains(t);
    const i = list.findIndex((s) => s.id === selected);
    const move = (to: number) => {
      e.preventDefault();
      const n = list[Math.max(0, Math.min(list.length - 1, to))];
      if (n) setSelected(n.id);
    };
    if (e.key === 'ArrowDown') move(i + 1);
    else if (e.key === 'ArrowUp') move(i < 0 ? 0 : i - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(list.length - 1);
    else if (e.key === 'Enter' && inList && sel) {
      e.preventDefault();
      onOpen(sel.id);
    } else if (e.key === 'F2') {
      e.preventDefault();
      startRename(sel);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      del(sel);
    }
  };

  const builtIns = list.filter((s) => s.builtIn);
  const users = list.filter((s) => !s.builtIn);

  const row = (s: SaveInfo) => {
    const isCur = s.id === currentId;
    const isSel = s.id === selected;
    const hw = hardware.get(s.id) ?? null;
    return (
      <tr
        key={s.id}
        className={`${isSel ? 'sel' : ''}${isCur ? ' cur' : ''}`}
        onClick={() => {
          setSelected(s.id);
          if (!renaming) listRef.current?.focus();
        }}
        onDoubleClick={() => !renaming && onOpen(s.id)}
      >
        <td className="ws-save-name-cell">
          {renaming && renaming.id === s.id ? (
            <div className="ws-save-rename">
              <input
                autoFocus
                value={renaming.text}
                maxLength={80}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setRenaming({ id: s.id, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitRename();
                  } else if (e.key === 'Escape') {
                    // cancel the rename only (not the dialog)
                    e.preventDefault();
                    e.stopPropagation();
                    setRenaming(null);
                    focusList();
                  }
                }}
                onClick={(e) => e.stopPropagation()}
              />
              <button className="ws-mini" onClick={(e) => (e.stopPropagation(), commitRename())}>
                OK
              </button>
              {renaming.error && <div className="ws-inline-err small">{renaming.error}</div>}
            </div>
          ) : (
            <>
              <div className="ws-save-title">
                <span className="nm">{s.name}</span>
                {s.builtIn && (
                  <span className="ws-badge" title="Ships with the machine. Read-only: Save As or Duplicate to make your own copy.">
                    built-in
                  </span>
                )}
                {s.isDefault && (
                  <span className="ws-badge main" title="The bay starts with this project">
                    default
                  </span>
                )}
                {isCur && (
                  <span className="ws-badge open" title={modified ? 'Open in the editor, with unsaved changes' : 'Open in the editor'}>
                    open{modified ? ' *' : ''}
                  </span>
                )}
                {hw && (
                  <span className="ws-badge hw" data-testid="save-hw-badge" title={hw.title}>
                    {hw.text}
                  </span>
                )}
              </div>
              {s.description && <div className="ws-save-desc">{s.description}</div>}
            </>
          )}
        </td>
        <td className="ws-dim">{s.builtIn ? 'read-only' : fmtTime(s.modified)}</td>
        <td className="center">{s.rungs}</td>
        <td className="center">{s.routines}</td>
      </tr>
    );
  };

  return (
    <div className="ws-modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ws-modal ws-dialog" role="dialog" aria-modal="true" aria-label="Open save file" tabIndex={-1} onKeyDown={onDialogKey}>
        <div className="ws-dialog-title">
          Open save file <span className="ws-dim">- {title}</span>
        </div>
        <div className="ws-save-list" ref={listRef} tabIndex={0} aria-label="Save files">
          <table className="ws-table ws-save-table">
            <thead>
              <tr>
                <th>Name</th>
                <th style={{ width: 150 }}>Modified</th>
                <th style={{ width: 54 }}>Rungs</th>
                <th style={{ width: 64 }}>Routines</th>
              </tr>
            </thead>
            <tbody>
              <tr className="ws-save-sec">
                <td colSpan={4}>Built-in (read-only)</td>
              </tr>
              {builtIns.map(row)}
              <tr className="ws-save-sec">
                <td colSpan={4}>My save files</td>
              </tr>
              {users.map(row)}
              {!users.length && (
                <tr>
                  <td colSpan={4} className="ws-dim ws-save-empty">
                    No save files yet. Use Save As in the workstation, Duplicate a built-in, or Import a .lsim.json file.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="ws-dialog-hint ws-dim">↑↓ select · Enter / double-click open · F2 rename · Del delete · Esc close</div>
        <div className="ws-row ws-dialog-actions">
          <button
            className="ws-btn primary"
            disabled={!sel}
            onClick={() => sel && onOpen(sel.id)}
            title={
              sel && hardware.get(sel.id)
                ? 'Made for other hardware: loads it into the editor only (this bay refuses the download)'
                : 'Replace the editor project, download it and go to Run'
            }
          >
            Open
          </button>
          <button className="ws-btn" disabled={!sel} onClick={() => duplicate(sel)} title="Copy into a new save file you can change">
            Duplicate
          </button>
          <button className="ws-btn" disabled={!sel || sel.builtIn} onClick={() => startRename(sel)} title={sel?.builtIn ? 'Built-in save files are read-only' : 'Rename (F2)'}>
            Rename
          </button>
          <button className="ws-btn danger" disabled={!sel || sel.builtIn} onClick={() => del(sel)} title={sel?.builtIn ? 'Built-in save files are read-only' : 'Delete (Del)'}>
            Delete
          </button>
          <button className="ws-btn" disabled={!sel} onClick={() => exportSave(sel)} title="Download the save file as stored (not the editor's unsaved changes) as .lsim.json">
            Export
          </button>
          <span className="ws-flex" />
          <button className="ws-btn" onClick={() => fileRef.current?.click()} title="Add a .lsim.json save file or exported project as a new save file">
            Import file…
          </button>
          <button className="ws-btn" onClick={onClose}>
            Close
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
      </div>
    </div>
  );
}
