/**
 * Handheld tablet (Tab anywhere): the near bay's machine card with its open
 * save file, I/O map with live LEDs, alarms and stats, controller mode with
 * Run/Program, and a small watch list. A bay picker switches to any other bay.
 * The I/O map lists the machine's wired points with the tags of the project
 * the controller runs; a point that project has no alias for shows "(no tag)".
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { world } from '../worldInstance';
import { useGame } from '../store';
import { useTick } from '../useTick';
import { readLive } from './live';
import { fmtScan, formatValue } from './operandInfo';
import { WatchList } from './WatchList';
import { baySaveState, saveLabel } from './saveActions';
import { aliasesByAddress } from '../../sim/rack';
import type { AnalogPoint } from '../../sim/types';
import { hardwareChip } from './hardware';
import { pointLabel, wiredPoints, type PointLabel } from './pointLabels';
import type { Bay } from '../../sim/bay';
import { scaleToEngineering } from '../../plc';
import { statLabel, statValue } from '../ui/statLabel';
import './workstation.css';
import './tablet.css';

const shortTitle = (t: string) => t.replace(/^Bytronic Industrial Control Trainer$/, 'Bytronic Trainer');

export function Tablet() {
  useTick(10);
  const close = useGame((s) => s.closeOverlay);
  const near = useGame((s) => s.nearBay);
  const openWorkstation = useGame((s) => s.openWorkstation);
  const [bayId, setBayId] = useState<string>(() => (near && world.bay(near) ? near : world.bays[0].id));
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const bay = world.bay(bayId) ?? world.bays[0];
  const c = bay.controller;
  const def = bay.def;

  useEffect(() => {
    rootRef.current?.focus();
    if (typeof document !== 'undefined' && document.pointerLockElement) document.exitPointerLock?.();
  }, []);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(t);
  }, [msg]);

  const toast = (text: string, kind: 'ok' | 'err' | 'info' = 'info') => setMsg({ text, err: kind === 'err' });
  const setMode = (m: 'PROGRAM' | 'RUN') => {
    const err = c.setMode(m);
    if (err) toast(err, 'err');
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
    if (e.key === 'Escape' || (e.key === 'Tab' && !typing)) {
      e.preventDefault();
      close();
    }
    e.stopPropagation();
  };

  const mode = c.mode;
  const stats = Object.entries(bay.machine.stats ?? {});
  const alarms = bay.machine.alarms ?? [];
  const fault = c.majorFault;
  const slots = bay.rack.slots;
  const hasAnalog = (slots.ai !== undefined && (def.io.analogIn?.length ?? 0) > 0) || (slots.ao !== undefined && (def.io.analogOut?.length ?? 0) > 0);
  const saveState = baySaveState(bay);
  const hwChip = hardwareChip(bay.project, bay.rack);
  // tag names of the project the controller runs (else the editor's)
  const runProject = c.project ?? bay.project;
  const aliases = useMemo(() => aliasesByAddress(runProject), [runProject]);
  const wired = useMemo(() => wiredPoints(def, bay.rack), [def, bay.rack]);
  const label = (address: string) => pointLabel(address, aliases, wired);

  return (
    <div className="tb-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="tb-device ws" ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="tb-camera" />
        <div className="tb-screen">
          <div className="tb-head">
            <span className="ws-logo">LX</span>
            <span className="tb-app">LogixSim Tablet</span>
            <div className="tb-bays">
              {world.bays.map((b, i) => (
                <button
                  key={b.id}
                  className={`tb-bay${b.id === bay.id ? ' on' : ''}${b.id === near ? ' near' : ''}`}
                  onClick={() => setBayId(b.id)}
                  title={`${b.title} - save file ${saveLabel(baySaveState(b))}`}
                >
                  <span className={`tb-bay-dot ${b.controller.mode === 'RUN' ? 'run' : b.controller.mode === 'FAULTED' ? 'fault' : 'prog'}`} />
                  {i + 1} {shortTitle(b.title).split(' ')[0]}
                </button>
              ))}
            </div>
            <span className="ws-flex" />
            <button className="ws-btn" onClick={close} title="Close (Tab / Esc)">
              ✕
            </button>
          </div>

          <div className="tb-body">
            <div className="tb-col left">
              <div className="tb-card">
                <div className="tb-title">
                  Bay {world.bays.indexOf(bay) + 1} - {def.title}
                  {bay.id === near && <span className="tb-here">you are here</span>}
                </div>
                <div className="tb-desc">{def.description}</div>
              </div>

              <div className="tb-card">
                <div className="tb-row">
                  <span className={`ws-mode ${mode === 'RUN' ? 'run' : mode === 'FAULTED' ? 'fault' : 'prog'}`}>
                    <span className="dot" />
                    {mode === 'RUN' ? 'RUN' : mode === 'FAULTED' ? 'FAULT' : 'PROG'}
                  </span>
                  <div className="ws-seg">
                    <button className={mode === 'PROGRAM' ? 'on' : ''} disabled={mode === 'FAULTED'} onClick={() => setMode('PROGRAM')}>
                      Program
                    </button>
                    <button className={mode === 'RUN' ? 'on run' : ''} disabled={mode === 'FAULTED' || !c.project} onClick={() => setMode('RUN')}>
                      Run
                    </button>
                  </div>
                  {mode === 'FAULTED' && (
                    <button className="ws-btn danger" onClick={() => c.clearFault()}>
                      Clear Fault
                    </button>
                  )}
                  <span className="ws-flex" />
                  <button className="ws-btn" title="Empty the machine and clear jams" onClick={() => (bay.resetMachine(), toast('Machine reset', 'ok'))}>
                    Reset Machine
                  </button>
                  <button className="ws-btn primary" title="Open this bay's PLC workstation" onClick={() => openWorkstation(bay.id)}>
                    Workstation
                  </button>
                </div>
                <div
                  className="tb-sub tb-savefile"
                  data-testid="tablet-savefile"
                  title={!saveState.save ? 'The editor project is not in a save file yet' : saveState.modified ? 'The editor project has unsaved changes' : 'Save file open in the workstation'}
                >
                  <span className="ws-dim">Save file</span> <b>{saveState.label}</b>
                  {saveState.modified && <span className="ws-chip warn">{saveState.save ? 'unsaved changes' : 'not saved'}</span>}
                  {hwChip && (
                    <span className="ws-chip warn ws-hw-chip" title={hwChip.title}>
                      hardware mismatch
                    </span>
                  )}
                </div>
                <div className="tb-sub">
                  {c.project ? c.project.controller.name : 'No project downloaded'}
                  {bay.dirty && <span className="ws-chip warn">Edits not downloaded</span>}
                  {c.forcesActive && <span className="st-forced">I/O Forced</span>}
                  <span className="ws-dim">
                    scan {fmtScan(c.stats.lastScanUs)} - {c.stats.scans.toLocaleString()} scans
                  </span>
                </div>
                {fault && (
                  <div className="tb-fault">
                    Major fault Type {fault.type} Code {fault.code}: {fault.message}
                    {fault.routine && ` (${fault.routine}${fault.rung !== undefined ? `, rung ${fault.rung}` : ''})`}
                  </div>
                )}
                {msg && <div className={`tb-msg${msg.err ? ' err' : ''}`}>{msg.text}</div>}
              </div>

              <div className="tb-card">
                <div className="tb-h">Alarms</div>
                {alarms.length ? (
                  alarms.map((a, i) => (
                    <div key={i} className="tb-alarm">
                      ⚠ {a}
                    </div>
                  ))
                ) : (
                  <div className="ws-dim">No active alarms</div>
                )}
                {stats.length > 0 && (
                  <>
                    <div className="tb-h">Machine stats</div>
                    <div className="tb-stats">
                      {stats.map(([k, v]) => {
                        const l = statLabel(k);
                        return (
                          <div key={k} className="tb-stat">
                            <span className="v">
                              {statValue(v)}
                              {l.unit && <small> {l.unit}</small>}
                            </span>
                            <span className="k">{l.name}</span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              <div className="tb-card grow">
                <div className="tb-h">Watch</div>
                <WatchList bay={bay} toast={toast} compact />
              </div>
            </div>

            <div className="tb-col right">
              <div className="tb-card grow">
                <div className="tb-h">I/O map - {c.project ? 'live' : 'field'}</div>
                <table className="ws-table tb-io">
                  <thead>
                    <tr>
                      <th style={{ width: hasAnalog ? 60 : 34 }} />
                      <th style={{ width: 118 }}>Address</th>
                      <th style={{ width: 150 }}>Tag</th>
                      <th>Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="tb-sec">
                      <td colSpan={4}>Digital inputs - slot {slots.di}</td>
                    </tr>
                    {def.io.inputs.map((p) => (
                      <tr key={`i${p.point}`}>
                        <td className="center">
                          <span className={`ws-led in${bay.io.getInput(p.point) ? ' on' : ''}`} />
                        </td>
                        <td className="mono">I.Data.{p.point}</td>
                        <td className="name">
                          <TagCell label={label(`Local:${slots.di}:I.Data.${p.point}`)} />
                        </td>
                        <td className="ws-dim" title={p.description}>
                          {p.description}
                        </td>
                      </tr>
                    ))}
                    <tr className="tb-sec">
                      <td colSpan={4}>Digital outputs - slot {slots.do}</td>
                    </tr>
                    {def.io.outputs.map((p) => (
                      <tr key={`o${p.point}`}>
                        <td className="center">
                          <span className={`ws-led out${bay.io.getOutput(p.point) ? ' on' : ''}`} />
                        </td>
                        <td className="mono">O.Data.{p.point}</td>
                        <td className="name">
                          <TagCell label={label(`Local:${slots.do}:O.Data.${p.point}`)} />
                        </td>
                        <td className="ws-dim" title={p.description}>
                          {p.description}
                        </td>
                      </tr>
                    ))}
                    {slots.ai !== undefined && (def.io.analogIn?.length ?? 0) > 0 && (
                      <tr className="tb-sec">
                        <td colSpan={4}>Analog inputs - slot {slots.ai}</td>
                      </tr>
                    )}
                    {slots.ai !== undefined &&
                      def.io.analogIn?.map((a) => {
                        const lb = label(`Local:${slots.ai}:I.Ch${a.channel}Data`);
                        return (
                          <tr key={`ai${a.channel}`}>
                            <td className="val tb-an">{formatValue(roundTo((lb.kind === 'tag' ? readLive(c, lb.tag) : undefined) ?? fieldAnalogIn(bay, slots.ai, a), 2), 'REAL')}</td>
                            <td className="mono">I.Ch{a.channel}Data</td>
                            <td className="name">
                              <TagCell label={lb} />
                            </td>
                            <td className="ws-dim" title={a.description}>
                              {a.description} ({a.units})
                            </td>
                          </tr>
                        );
                      })}
                    {slots.ao !== undefined && (def.io.analogOut?.length ?? 0) > 0 && (
                      <tr className="tb-sec">
                        <td colSpan={4}>Analog outputs - slot {slots.ao}</td>
                      </tr>
                    )}
                    {slots.ao !== undefined && def.io.analogOut?.map((a) => (
                      <tr key={`ao${a.channel}`}>
                        <td className="val tb-an">{formatValue(roundTo(bay.io.getAnalogOut(a.channel), 2), 'REAL')}</td>
                        <td className="mono">O.Ch{a.channel}Data</td>
                        <td className="name">
                          <TagCell label={label(`Local:${slots.ao}:O.Ch${a.channel}Data`)} />
                        </td>
                        <td className="ws-dim" title={a.description}>
                          {a.description} ({a.units})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
        <div className="tb-home" />
      </div>
    </div>
  );
}

/** Tag column of the I/O map: the project's tag, or "(no tag)" for a wired point it does not alias. */
function TagCell({ label }: { label: PointLabel }) {
  if (label.kind === 'tag') return <>{label.tag}</>;
  return (
    <span className="ws-notag" title={label.kind === 'noTag' ? `${label.text}: the running project has no alias tag for this point` : undefined}>
      {label.kind === 'noTag' ? '(no tag)' : label.text}
    </span>
  );
}

/**
 * Field value of an analog input in the device's engineering units, for a
 * project without an alias tag for it (e.g. BytronicsMc_1 names no analog tags).
 */
function fieldAnalogIn(bay: Bay, slot: number | undefined, a: AnalogPoint): number | undefined {
  const sig = slot === undefined ? undefined : bay.controller.io.slot(slot)?.analogIn[a.channel];
  return sig === undefined ? undefined : scaleToEngineering(a, sig).value;
}

function roundTo(v: number | undefined, d: number): number | undefined {
  if (v === undefined) return undefined;
  const k = 10 ** d;
  return Math.round(v * k) / k;
}
