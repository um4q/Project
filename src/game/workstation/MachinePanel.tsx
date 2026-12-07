/**
 * Machine window of the workstation: the bay's operator panel as 2D controls
 * (pushbuttons held while pressed, latching buttons, E-stops, selectors,
 * set-points) driving bay.machine.setControl exactly like the 3D panel
 * (operatorTarget / stepSlider), its indicator lamps and the controller status
 * lamps, the machine's counters and alarms, the controller mode with
 * Program / Run / Clear Fault, and Reset Machine.
 */
import { useEffect, useRef } from 'react';
import type { Bay } from '../../sim/bay';
import type { PanelControl } from '../../sim/types';
import { controlPrompt, formatValue, selectorPositions, sliderStep, stepSlider, STATUS_LAMPS } from '../lab/panelLayout';
import { operatorTarget } from '../lab/targets';
import { statLabel, statValue } from '../ui/statLabel';
import type { ToastKind } from './wsTypes';
import './tablet.css';

interface Props {
  bay: Bay;
  toast(msg: string, kind?: ToastKind): void;
  setMode(m: 'PROGRAM' | 'RUN'): void;
  clearFault(): void;
}

export function MachinePanel({ bay, toast, setMode, clearFault }: Props) {
  const c = bay.controller;
  const m = bay.machine;
  const mode = c.mode;
  const ops = m.controls.filter((k) => k.kind !== 'slider');
  const sliders = m.controls.filter((k) => k.kind === 'slider');
  const stats = Object.entries(m.stats ?? {});
  const alarms = m.alarms ?? [];
  const blink = Math.floor(performance.now() / 400) % 2 === 0;
  const status = (key: string) => (key === 'run' ? mode === 'RUN' : key === 'fault' ? mode === 'FAULTED' && blink : c.forcesActive || (c.io.hasForces && blink));

  return (
    <div className="ws-mach" data-testid="machine-panel">
      <div className="ws-mach-head">
        <span className={`ws-mode ${mode === 'RUN' ? 'run' : mode === 'FAULTED' ? 'fault' : 'prog'}`} title="Controller mode">
          <span className="dot" />
          {mode === 'RUN' ? 'RUN' : mode === 'FAULTED' ? 'FAULT' : 'PROG'}
        </span>
        <div className="ws-seg">
          <button className={mode === 'PROGRAM' ? 'on' : ''} disabled={mode === 'FAULTED'} title="Program mode (Alt+P)" onClick={() => setMode('PROGRAM')}>
            Program
          </button>
          <button className={mode === 'RUN' ? 'on run' : ''} disabled={mode === 'FAULTED' || !c.project} title="Run mode (Alt+R)" onClick={() => setMode('RUN')}>
            Run
          </button>
        </div>
        {mode === 'FAULTED' && (
          <button className="ws-btn danger" onClick={clearFault}>
            Clear Fault
          </button>
        )}
        <div className="ws-mach-status" title="Controller status lamps (as on the bay's panel)">
          {STATUS_LAMPS.map((s) => (
            <span key={s.key} className="ws-mach-slamp">
              <Lamp color={s.color} on={status(s.key)} small />
              {s.label}
            </span>
          ))}
        </div>
        <span className="ws-flex" />
        <button
          className="ws-btn"
          title="Empty the machine and clear jams"
          onClick={() => {
            bay.resetMachine();
            toast('Machine reset', 'ok');
          }}
        >
          ↺ Reset Machine
        </button>
      </div>

      {c.majorFault && (
        <div className="ws-mach-fault">
          Major fault: {c.majorFault.message}
          {c.majorFault.rung !== undefined && ` (rung ${c.majorFault.rung})`}
        </div>
      )}

      <div className="ws-mach-panel">
        {m.indicators.length > 0 && (
          <div className="ws-mach-lamps">
            {m.indicators.map((ind) => {
              const on = ind.on(bay.io);
              return (
                <div key={ind.id} className={`ws-mach-lamp${on ? ' on' : ''}`} title={`${ind.label}: ${on ? 'on' : 'off'}`} data-lamp={ind.id}>
                  <Lamp color={ind.color} on={on} />
                  <span className="lb">{ind.label}</span>
                </div>
              );
            })}
          </div>
        )}
        {ops.length > 0 && (
          <div className="ws-mach-ops">
            {ops.map((k) => (
              <Operator key={k.id} bay={bay} c={k} />
            ))}
          </div>
        )}
        {sliders.length > 0 && (
          <div className="ws-mach-sliders">
            {sliders.map((k) => (
              <Setpoint key={k.id} bay={bay} c={k} />
            ))}
          </div>
        )}
      </div>

      {alarms.length > 0 && (
        <div className="ws-mach-alarms">
          {alarms.map((a, i) => (
            <div key={i} className="tb-alarm">
              ⚠ {a}
            </div>
          ))}
        </div>
      )}

      {stats.length > 0 && (
        <div className="ws-mach-stats" title="Machine counters">
          {stats.map(([k, v]) => {
            const l = statLabel(k);
            return (
              <div key={k} className="ws-mach-stat" title={`${l.name}: ${statValue(v)}${l.unit ? ` ${l.unit}` : ''}`}>
                <span className="v">
                  {statValue(v)}
                  {l.unit && <small> {l.unit}</small>}
                </span>
                <span className="k">{l.name}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Lamp({ color, on, small }: { color: string; on: boolean; small?: boolean }) {
  return <span className={`ws-lamp${on ? ' on' : ''}${small ? ' small' : ''}`} style={{ '--lamp': color } as React.CSSProperties} />;
}

/** A pushbutton / E-stop / selector: pressed while the pointer (or Space / Enter) is down, like E on the 3D panel. */
function Operator({ bay, c }: { bay: Bay; c: PanelControl }) {
  const target = useRef(operatorTarget(bay, c));
  const held = useRef(false);
  const press = () => {
    if (held.current) return;
    held.current = true;
    target.current.onPress?.();
  };
  const release = () => {
    if (!held.current) return;
    held.current = false;
    target.current.onRelease?.();
  };
  // a momentary button must not stay pressed when the window closes mid-press
  useEffect(() => () => release(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const on = c.value !== 0;
  const kind = c.kind;
  const label =
    kind === 'selector' ? `${c.label}` : kind === 'estop' ? c.label : `${c.label}${kind === 'latching' ? (on ? ' (on)' : ' (off)') : ''}`;
  const pos = kind === 'selector' ? selectorPositions(c) : [];
  return (
    <div className={`ws-op ${kind}`}>
      <button
        className={`ws-op-btn${on ? ' on' : ''}`}
        style={{ '--cap': c.color ?? (kind === 'estop' ? '#e01b1b' : '#2fa84f') } as React.CSSProperties}
        title={controlPrompt(c)}
        aria-pressed={kind === 'selector' ? undefined : on}
        data-control={c.id}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* synthetic events */
          }
          press();
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onKeyDown={(e) => {
          if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
            e.preventDefault();
            press();
          }
        }}
        onKeyUp={(e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            release();
          }
        }}
        onBlur={release}
      >
        {kind === 'selector' ? <span className="ws-op-knob" style={{ transform: `rotate(${selectorAngle(c, pos)}deg)` }} /> : <span className="ws-op-cap" />}
      </button>
      <span className="ws-op-lb">{label}</span>
      {kind === 'estop' && on && <span className="ws-op-latched">LATCHED</span>}
      {kind === 'selector' && <span className="ws-op-pos">pos {Math.round(c.value)}</span>}
    </div>
  );
}

function selectorAngle(c: PanelControl, pos: number[]): number {
  if (pos.length < 2) return 0;
  const i = Math.max(0, pos.indexOf(Math.round(c.value)));
  return -45 + (i / (pos.length - 1)) * 90;
}

/** A set-point (slider control): − / + keys like the 3D panel (held to repeat) and a range input. */
function Setpoint({ bay, c }: { bay: Bay; c: PanelControl }) {
  const timers = useRef<{ t?: ReturnType<typeof setTimeout>; i?: ReturnType<typeof setInterval> }>({});
  const stop = () => {
    clearTimeout(timers.current.t);
    clearInterval(timers.current.i);
    timers.current = {};
  };
  useEffect(() => stop, []);
  const start = (dir: 1 | -1) => {
    stop();
    const step = () => bay.machine.setControl(c.id, stepSlider(c, dir));
    step();
    timers.current.t = setTimeout(() => (timers.current.i = setInterval(step, 70)), 380);
  };
  const key = (dir: 1 | -1, text: string) => (
    <button className="ws-btn icon ws-sp-key" title={`${c.label} ${dir > 0 ? '+' : '−'}`} onPointerDown={() => start(dir)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}>
      {text}
    </button>
  );
  return (
    <div className="ws-sp" data-control={c.id}>
      <span className="ws-sp-lb">{c.label}</span>
      <span className="ws-sp-val">{formatValue(c)}</span>
      <div className="ws-row">
        {key(-1, '−')}
        <input
          type="range"
          min={c.min ?? 0}
          max={c.max ?? 1}
          step={c.step && c.step > 0 ? c.step : sliderStep(c)}
          value={c.value}
          onChange={(e) => bay.machine.setControl(c.id, Number(e.target.value))}
          aria-label={c.label}
        />
        {key(1, '+')}
      </div>
    </div>
  );
}
