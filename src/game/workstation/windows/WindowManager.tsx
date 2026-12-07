/**
 * Workstation desktop windows: the layout state (persisted), a window frame
 * (drag by the title bar, resize from every edge and corner, minimize,
 * maximize / restore, close, snap to edges, other windows and screen halves)
 * and the taskbar. A drag moves only the frame (local state) and commits the
 * layout when the pointer is released, so the window contents do not
 * re-render while it moves. Styles: windows.css (imported by the workstation
 * after its theme).
 */
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
  WIN_IDS,
  WIN_INFO,
  clampRect,
  defaultLayout,
  displayRect,
  focused,
  loadLayout,
  resizeRect,
  snapRect,
  snapZone,
  storeLayout,
  toPx,
  zoneRect,
  type Edge,
  type Layout,
  type Rect,
  type Size,
  type SnapZone,
  type WinId,
  type WinState,
} from './layout';

const storage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** Work area estimate before it is measured: the viewport minus the top bar and the taskbar. */
function estimateArea(): Size {
  if (typeof window === 'undefined') return { w: 1600, h: 800 };
  return { w: window.innerWidth, h: Math.max(200, window.innerHeight - 62 - 32) };
}

/**
 * Layout state of the desktop: measured work area, the layout (restored from
 * localStorage, else the default) and an updater that persists every change.
 */
export function useDesktopLayout(areaRef: React.RefObject<HTMLElement | null>) {
  const [area, setArea] = useState<Size>(estimateArea);
  const [layout, setLayoutState] = useState<Layout>(() => loadLayout(storage()) ?? defaultLayout(estimateArea()));

  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      if (w > 0 && h > 0) setArea((a) => (a.w === w && a.h === h ? a : { w, h }));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [areaRef]);

  const setLayout = useCallback((f: (l: Layout) => Layout) => setLayoutState((l) => f(l)), []);
  useEffect(() => storeLayout(storage(), layout), [layout]);
  return { area, layout, setLayout };
}

// ---------------------------------------------------------------------------- window frame

const EDGES: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

interface FrameProps {
  id: WinId;
  state: WinState;
  area: Size;
  zIndex: number;
  isFocused: boolean;
  /** Title bar text after the window name (e.g. the open routine) */
  subtitle?: React.ReactNode;
  /** Badge next to the title (e.g. the error count) */
  badge?: React.ReactNode;
  /** 'fill': the content manages its own scrolling; 'scroll': the body scrolls */
  body?: 'fill' | 'scroll';
  /** Work area element (pointer coordinates) */
  areaEl(): HTMLElement | null;
  /** Rectangles of the other visible windows (snapping) */
  others(): Rect[];
  onRaise(): void;
  /** Commit a move / resize: the new normal rectangle (px), or a snap zone */
  onCommit(r: Rect, zone: SnapZone | null): void;
  onPreview(r: Rect | null): void;
  onMinimize(): void;
  onToggleMax(): void;
  onClose(): void;
  children: React.ReactNode;
}

export function WindowFrame(p: FrameProps) {
  const { id, state, area } = p;
  const info = WIN_INFO[id];
  const [live, setLive] = useState<Rect | null>(null);
  const shown = live ?? displayRect(id, state, area);
  const min: Size = { w: info.minW, h: info.minH };
  const vis = state.open && !state.min;

  const startDrag = (e: React.PointerEvent<HTMLElement>, edge: Edge | 'move') => {
    if (e.button !== 0) return;
    if (edge === 'move' && (e.target as HTMLElement).closest('button')) return;
    const areaBox = p.areaEl()?.getBoundingClientRect();
    if (!areaBox) return;
    const el = e.currentTarget;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events */
    }
    const start = displayRect(id, state, area);
    const normal = clampRect(toPx(state, area), area, min);
    // where the window was grabbed (a maximized window restores under the pointer)
    const gx = state.max ? ((e.clientX - areaBox.left - start.x) / Math.max(1, start.w)) * normal.w : e.clientX - areaBox.left - start.x;
    const gy = e.clientY - areaBox.top - start.y;
    const others = p.others();
    let moved = false;
    let last: Rect | null = null;
    let zone: SnapZone | null = null;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - e.clientX;
      const dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) document.body.classList.add('ws-dragging');
      moved = true;
      let r: Rect;
      if (edge === 'move') {
        const px = ev.clientX - areaBox.left;
        const py = ev.clientY - areaBox.top;
        const size = state.max ? normal : start;
        r = { x: px - gx, y: py - gy, w: size.w, h: size.h };
        if (!ev.altKey) r = snapRect(r, area, others, 'move');
        r = clampRect(r, area, min);
        const z = snapZone(px, py, area);
        if (z !== zone) {
          zone = z;
          p.onPreview(z ? zoneRect(z, area) : null);
        }
      } else {
        const raw = resizeRect(start, edge, dx, dy, area, min);
        const snapped = ev.altKey ? raw : snapRect(raw, area, others, edge);
        r = snapped.w >= min.w && snapped.h >= min.h ? snapped : raw;
      }
      last = r;
      setLive(r);
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      document.body.classList.remove('ws-dragging');
      if (moved && last) p.onCommit(last, zone);
      if (zone) p.onPreview(null);
      setLive(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };

  return (
    <section
      className={`ws-win ws-win-${id}${p.isFocused ? ' focused' : ''}${state.max ? ' max' : ''}${live ? ' moving' : ''}`}
      style={{ left: shown.x, top: shown.y, width: shown.w, height: shown.h, zIndex: p.zIndex, display: vis ? undefined : 'none' }}
      aria-label={info.title}
      data-win={id}
      tabIndex={-1}
      onPointerDownCapture={p.onRaise}
    >
      <header className="ws-win-title" onPointerDown={(e) => startDrag(e, 'move')} onDoubleClick={(e) => !(e.target as HTMLElement).closest('button') && p.onToggleMax()}>
        <span className="ic">{info.icon}</span>
        <span className="tt">{info.title}</span>
        {p.badge}
        {p.subtitle && <span className="sub">{p.subtitle}</span>}
        <span className="ws-flex" />
        <button className="ws-win-btn" title="Minimize" aria-label={`Minimize ${info.title}`} onClick={p.onMinimize}>
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M1.5 7.5h7" />
          </svg>
        </button>
        <button className="ws-win-btn" title={state.max ? 'Restore (double-click the title)' : 'Maximize (double-click the title)'} aria-label={state.max ? `Restore ${info.title}` : `Maximize ${info.title}`} onClick={p.onToggleMax}>
          {state.max ? (
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M1.5 3.5h5v5h-5z M3.5 3.5v-2h5v5h-2" />
            </svg>
          ) : (
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M1.5 1.5h7v7h-7z" />
            </svg>
          )}
        </button>
        <button className="ws-win-btn close" title="Close (reopen from the View menu or the taskbar)" aria-label={`Close ${info.title}`} onClick={p.onClose}>
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 2l6 6M8 2l-6 6" />
          </svg>
        </button>
      </header>
      <div className={`ws-win-body ${p.body ?? 'fill'}`}>{p.children}</div>
      {!state.max && EDGES.map((ed) => <div key={ed} className={`ws-rz ${ed}`} onPointerDown={(e) => startDrag(e, ed)} />)}
    </section>
  );
}

// ---------------------------------------------------------------------------- taskbar

interface TaskbarProps {
  layout: Layout;
  onClick(id: WinId): void;
  /** Badge per window (error count, alarms ...) */
  badges?: Partial<Record<WinId, React.ReactNode>>;
  children?: React.ReactNode;
}

export function Taskbar({ layout, onClick, badges, children }: TaskbarProps) {
  const top = focused(layout);
  return (
    <footer className="ws-taskbar">
      <div className="ws-tasks" role="toolbar" aria-label="Windows">
        {WIN_IDS.map((id, i) => {
          const s = layout.wins[id];
          const st = !s.open ? 'closed' : s.min ? 'minimized' : top === id ? 'focused' : 'open';
          const info = WIN_INFO[id];
          return (
            <button
              key={id}
              className={`ws-task ${st}`}
              data-task={id}
              title={`${info.title} (Alt+${i + 1}) - ${st === 'closed' ? 'closed: click to open' : st === 'minimized' ? 'minimized: click to restore' : st === 'focused' ? 'click to minimize' : 'click to bring to front'}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onClick(id)}
            >
              <span className="ic">{info.icon}</span>
              <span className="lb">{info.short}</span>
              {badges?.[id]}
            </button>
          );
        })}
      </div>
      {children}
    </footer>
  );
}

/** The other visible windows' rectangles (px), for snapping. */
export function otherRects(l: Layout, id: WinId, area: Size): Rect[] {
  return WIN_IDS.filter((o) => o !== id && l.wins[o].open && !l.wins[o].min).map((o) => displayRect(o, l.wins[o], area));
}

/** Focus something useful inside a window (its ladder, list or the window itself). */
export function focusWindow(id: WinId): void {
  if (typeof document === 'undefined') return;
  setTimeout(() => {
    const w = document.querySelector<HTMLElement>(`.ws-win[data-win="${id}"]`);
    if (!w) return;
    if (w.contains(document.activeElement) && document.activeElement !== w) return;
    const t = w.querySelector<HTMLElement>('.ws-win-body [tabindex="0"], .ws-win-body input, .ws-win-body button') ?? w;
    t.focus({ preventScroll: true });
  }, 0);
}

/** Pointer-free helper for tests and the View menu: the stacking index of each window. */
export function zIndexOf(l: Layout, id: WinId): number {
  return 10 + Math.max(0, l.z.indexOf(id));
}

