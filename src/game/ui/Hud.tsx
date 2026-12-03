/**
 * In-plant HUD: crosshair, interact prompt, the near bay's title with the
 * controller mode badge (PROG / RUN / FAULT), I/O forced warning and machine
 * alarms, the key hints and the "Click to enter the plant" splash.
 */
import { useEffect, useMemo, useState } from 'react';
import { world } from '../worldInstance';
import { useGame } from '../store';
import { useTick } from '../useTick';
import { statLabel, statValue } from './statLabel';
import './hud.css';

export function modeBadge(mode: string): { text: string; cls: string } {
  if (mode === 'RUN') return { text: 'RUN', cls: 'run' };
  if (mode === 'FAULTED') return { text: 'FAULT', cls: 'fault' };
  return { text: 'PROG', cls: 'prog' };
}

function BayStatus({ bayId }: { bayId: string | null }) {
  useTick(5);
  const bay = bayId ? world.bay(bayId) : undefined;
  if (!bay) {
    return (
      <div className="ls-hud-card ls-hud-bay" data-testid="hud-bay">
        <div className="ls-hud-bay-title">LogixSim Training Plant</div>
        <div className="ls-hud-sub">Walk into a bay to see its controller</div>
      </div>
    );
  }
  const c = bay.controller;
  const badge = modeBadge(c.mode);
  const alarms = bay.machine.alarms;
  // a compact line: the machine's first few counters
  const stats = Object.entries(bay.machine.stats).slice(0, 4);
  return (
    <div className="ls-hud-card ls-hud-bay" data-testid="hud-bay">
      <div className="ls-hud-bay-row">
        <span className="ls-hud-bayno">{bay.id.replace('bay', 'BAY ')}</span>
        <span className="ls-hud-bay-title">{bay.title}</span>
      </div>
      <div className="ls-hud-bay-row">
        <span className={`ls-badge ls-badge-${badge.cls}`} data-testid="hud-mode">
          {badge.text}
        </span>
        {c.forcesActive && <span className="ls-badge ls-badge-forced">I/O FORCED</span>}
        {!c.forcesActive && c.io.hasForces && <span className="ls-badge ls-badge-forced-off">FORCES DISABLED</span>}
        {bay.dirty && <span className="ls-badge ls-badge-dirty">EDITS NOT DOWNLOADED</span>}
      </div>
      {c.majorFault && <div className="ls-hud-alarm">Major fault (type {c.majorFault.type}, code {c.majorFault.code}): {c.majorFault.message}</div>}
      {alarms.map((a, i) => (
        <div key={i} className="ls-hud-alarm">
          ⚠ {a}
        </div>
      ))}
      {stats.length > 0 && (
        <div className="ls-hud-stats">
          {stats.map(([k, v]) => {
            const l = statLabel(k);
            return (
              <span key={k}>
                {l.name} <b>{statValue(v)}</b>
                {l.unit && ` ${l.unit}`}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Short message under the crosshair (e.g. why a key did nothing), shown for a few seconds. */
function Notice() {
  const notice = useGame((s) => s.notice);
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (!notice) return;
    setShown(notice.id);
    const t = setTimeout(() => setShown(null), 2600);
    return () => clearTimeout(t);
  }, [notice]);
  if (!notice || shown !== notice.id) return null;
  return (
    <div className="ls-hud-notice" data-testid="hud-notice">
      {notice.text}
    </div>
  );
}

export function Hud() {
  const overlay = useGame((s) => s.overlay);
  const prompt = useGame((s) => s.prompt);
  const locked = useGame((s) => s.locked);
  const nearBay = useGame((s) => s.nearBay);
  const orbiting = useGame((s) => s.orbiting);
  // screenshots / automation (?cam=...) skip the click-to-enter splash
  const noSplash = useMemo(() => new URLSearchParams(location.search).has('cam'), []);
  if (overlay !== 'none') return null;
  return (
    <div className="ls-hud" data-testid="hud">
      {!orbiting && <div className={`ls-crosshair${prompt ? ' ls-crosshair-on' : ''}`} />}
      {orbiting && (
        <div className="ls-hud-orbit" data-testid="hud-orbit">
          Orbit view - mouse to circle the machine, wheel to zoom, <kbd>V</kbd> to walk again
        </div>
      )}
      <Notice />
      {prompt && (
        <div className="ls-hud-prompt" data-testid="hud-prompt">
          <kbd>E</kbd>
          <span>{prompt}</span>
        </div>
      )}
      <BayStatus bayId={nearBay} />
      <div className="ls-hud-hints">
        <span>
          <kbd>WASD</kbd> move
        </span>
        <span>
          <kbd>E</kbd> interact
        </span>
        <span>
          <kbd>Tab</kbd> tablet
        </span>
        <span>
          <kbd>V</kbd> {orbiting ? 'walk' : 'orbit view'}
        </span>
        <span>
          <kbd>Esc</kbd> pause
        </span>
      </div>
      {!locked && !noSplash && (
        <div className="ls-splash" data-testid="hud-splash">
          <div className="ls-splash-card">
            <div className="ls-splash-brand">LogixSim</div>
            <div className="ls-splash-title">Training Plant</div>
            <div className="ls-splash-cta">Click to enter the plant</div>
            <div className="ls-splash-keys">
              WASD move · Shift run · Mouse look · E / click interact · Tab tablet · Esc pause
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
