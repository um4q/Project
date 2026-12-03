/**
 * Pause menu: resume, settings (mouse sensitivity, FOV, graphics quality),
 * save every bay's project, each bay's open save file, reset the machine /
 * reload the default project in a bay, and the controls help. The plant
 * simulation is paused while it is open.
 */
import { useEffect, useState } from 'react';
import { world } from '../worldInstance';
import { useGame, type Quality } from '../store';
import { closestBayId } from '../lab/Player';
import { defaultPreset } from '../../sim/presets';
import { baySaves } from '../../sim/saves';
import { baySaveState, reloadDefaultInBay, saveAllBays, saveLabel } from '../workstation/saveActions';
import './hud.css';

type Page = 'main' | 'settings' | 'help';

const HELP: [string, string][] = [
  ['W A S D / arrows', 'Walk'],
  ['Shift', 'Run'],
  ['Mouse', 'Look around (click the plant to capture the mouse)'],
  ['E / left click', 'Use what is under the crosshair - hold for momentary pushbuttons, press again to release an E-stop'],
  ['Tab', 'Tablet: bay I/O map with live LEDs, alarms, machine stats, watch list, Run / Program'],
  ['V', 'Orbit camera around the nearest machine (V again to walk)'],
  ['Mouse wheel', 'Orbit camera zoom'],
  ['Esc', 'Close the open window / pause'],
];

const WS_HELP: [string, string][] = [
  ['Ctrl+D', 'Verify and download to the controller'],
  ['Ctrl+Shift+R / Ctrl+Shift+P', 'Run / Program mode (also Alt+R / Alt+P)'],
  ['Ctrl+S', 'Save to the open save file (built-in projects are read-only: opens Save As)'],
  ['Ctrl+Shift+S / Ctrl+O', 'Save As a new save file / Open a save file'],
  ['Enter / Esc', 'Accept / cancel the rung being edited (double-click a rung to edit)'],
  ['Insert / Delete', 'Add a rung / delete the selected rung'],
];

export function PauseMenu() {
  const close = useGame((s) => s.closeOverlay);
  const settings = useGame((s) => s.settings);
  const setSettings = useGame((s) => s.setSettings);
  const nearBay = useGame((s) => s.nearBay);
  const [page, setPage] = useState<Page>('main');
  const [bayId, setBayId] = useState<string>(() => nearBay ?? closestBayId() ?? world.bays[0]?.id ?? '');
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  /** Bay waiting for "reload the default project" to be confirmed (its editor has unsaved changes) */
  const [confirmReload, setConfirmReload] = useState<string | null>(null);

  // freeze the plant while paused (restore whatever it was afterwards)
  useEffect(() => {
    const prev = world.paused;
    world.paused = true;
    return () => {
      world.paused = prev;
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const bay = world.bay(bayId);
  const saveState = bay ? baySaveState(bay) : null;
  const defaultName = bay ? defaultPreset(bay.def).name : '';
  const saveAll = () => {
    const r = saveAllBays(world.bays);
    const parts = [`Saved the PLC projects of all ${world.bays.length} bays`];
    if (r.updated.length) parts.push(`updated save files ${r.updated.join(', ')}`);
    if (r.workingCopyOnly.length)
      parts.push(`${r.workingCopyOnly.join(', ')}: changes to a built-in or Untitled project are kept in this browser only - use Save As in the workstation to make a save file`);
    // a saved project that does not verify cannot be downloaded when the page loads again
    if (r.broken.length)
      parts.push(`${r.broken.join(', ')}: verify errors - until they are fixed, a page reload starts ${r.broken.length > 1 ? 'those bays' : 'that bay'} with the default project`);
    parts.push(...r.errors);
    setToast({ text: parts.join('. '), bad: r.broken.length > 0 || r.errors.length > 0 });
  };
  const resetMachine = () => {
    if (!bay) return;
    bay.resetMachine();
    setToast({ text: `${bay.title}: machine reset` });
  };
  const reloadDefault = (confirmed = false) => {
    if (!bay) return;
    if (!confirmed && baySaveState(bay).modified) {
      setConfirmReload(bay.id);
      return;
    }
    setConfirmReload(null);
    const name = defaultPreset(bay.def).name;
    const res = reloadDefaultInBay(bay, baySaves(bay));
    setToast(res.ok ? { text: `${bay.title}: ${name} downloaded, controller in Run` } : { text: `${bay.title}: ${name} download failed (${res.errors.length} errors)`, bad: true });
  };

  return (
    <div className="ls-pause" data-testid="pause-menu" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="ls-pause-panel" role="dialog" aria-label="Pause menu">
        <div className="ls-pause-head">
          <div>
            <div className="ls-pause-brand">LogixSim</div>
            <div className="ls-pause-title">{page === 'main' ? 'Paused' : page === 'settings' ? 'Settings' : 'Controls'}</div>
          </div>
          <div className="ls-pause-sim">Plant simulation paused</div>
        </div>

        {page === 'main' && (
          <div className="ls-pause-body">
            <button className="ls-btn ls-btn-primary" onClick={close} autoFocus>
              Resume
            </button>
            <button className="ls-btn" onClick={() => setPage('settings')}>
              Settings
            </button>
            <button className="ls-btn" onClick={saveAll}>
              Save projects
            </button>
            <div className="ls-pause-group">
              <label className="ls-field">
                <span>Bay</span>
                <select
                  value={bayId}
                  onChange={(e) => {
                    setBayId(e.target.value);
                    setConfirmReload(null);
                  }}
                  data-testid="pause-bay"
                >
                  {world.bays.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.id.replace('bay', 'Bay ')} – {b.title}
                      {b.id === nearBay ? ' (here)' : ''} · {saveLabel(baySaveState(b))}
                    </option>
                  ))}
                </select>
              </label>
              {saveState && (
                <div className="ls-pause-save" data-testid="pause-savefile">
                  Save file: <b>{saveState.label}</b>
                  {saveState.modified && <span className="ls-pause-mod">{saveState.save ? ' - unsaved changes' : ' - not saved'}</span>}
                </div>
              )}
              <div className="ls-row">
                <button className="ls-btn" onClick={resetMachine} disabled={!bay}>
                  Reset machine
                </button>
                <button className="ls-btn" onClick={() => reloadDefault()} disabled={!bay} title={`Replace this bay's project with ${defaultName}, download it and run`}>
                  Reload default project
                  <small className="ls-btn-sub">{defaultName}</small>
                </button>
              </div>
              {confirmReload && confirmReload === bay?.id && (
                <div className="ls-pause-confirm" role="alertdialog">
                  <span>
                    {bay.id.replace('bay', 'Bay ')} has unsaved changes{saveState?.save ? ` to '${saveState.save.name}'` : ''}. Replace them with {defaultName}?
                  </span>
                  <div className="ls-row">
                    <button className="ls-btn" onClick={() => setConfirmReload(null)}>
                      Cancel
                    </button>
                    <button className="ls-btn ls-btn-primary" onClick={() => reloadDefault(true)} autoFocus>
                      Reload {defaultName}
                    </button>
                  </div>
                </div>
              )}
            </div>
            <button className="ls-btn" onClick={() => setPage('help')}>
              Controls help
            </button>
          </div>
        )}

        {page === 'settings' && (
          <div className="ls-pause-body">
            <label className="ls-field">
              <span>
                Mouse sensitivity <b>{settings.mouseSensitivity.toFixed(2)}</b>
              </span>
              <input
                type="range"
                min={0.2}
                max={3}
                step={0.05}
                value={settings.mouseSensitivity}
                onChange={(e) => setSettings({ mouseSensitivity: Number(e.target.value) })}
                data-testid="set-sensitivity"
              />
            </label>
            <label className="ls-field">
              <span>
                Field of view <b>{settings.fov}°</b>
              </span>
              <input type="range" min={50} max={100} step={1} value={settings.fov} onChange={(e) => setSettings({ fov: Number(e.target.value) })} data-testid="set-fov" />
            </label>
            <div className="ls-field">
              <span>Graphics quality</span>
              <div className="ls-seg">
                {(['low', 'medium', 'high'] as Quality[]).map((q) => (
                  <button key={q} className={settings.quality === q ? 'ls-seg-on' : ''} onClick={() => setSettings({ quality: q })}>
                    {q}
                  </button>
                ))}
              </div>
              <small>Low turns shadows off (and antialiasing after a page reload); high renders at full display resolution.</small>
            </div>
            <button className="ls-btn" onClick={() => setPage('main')}>
              Back
            </button>
          </div>
        )}

        {page === 'help' && (
          <div className="ls-pause-body">
            <table className="ls-help">
              <tbody>
                {HELP.map(([k, v]) => (
                  <tr key={k}>
                    <td>
                      <kbd>{k}</kbd>
                    </td>
                    <td>{v}</td>
                  </tr>
                ))}
                <tr className="ls-help-sec">
                  <td colSpan={2}>PLC workstation (laptop)</td>
                </tr>
                {WS_HELP.map(([k, v]) => (
                  <tr key={k}>
                    <td>
                      <kbd>{k}</kbd>
                    </td>
                    <td>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="ls-help-note">
              Each bay has an operator panel (pushbuttons, E-stop, lamps), a laptop that opens the PLC workstation and an I/O cabinet (E opens the door) whose
              module LEDs follow the controller's inputs and outputs.
            </p>
            <button className="ls-btn" onClick={() => setPage('main')}>
              Back
            </button>
          </div>
        )}
        {toast && <div className={`ls-toast${toast.bad ? ' ls-toast-bad' : ''}`}>{toast.text}</div>}
      </div>
    </div>
  );
}
