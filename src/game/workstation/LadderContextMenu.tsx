/**
 * Right-click menu of the ladder editor. Rendered in a portal on the page
 * body at the pointer (so window transforms cannot offset it), kept inside
 * the viewport, closed by Esc, a click outside, scrolling or picking an item.
 * Arrow keys move between the items.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type MenuItem =
  | {
      label: string;
      /** Shortcut text shown on the right */
      keys?: string;
      disabled?: boolean;
      danger?: boolean;
      action(): void;
    }
  | 'sep'
  | { header: string };

interface Props {
  x: number;
  y: number;
  items: MenuItem[];
  onClose(): void;
}

const isAction = (m: MenuItem): m is Extract<MenuItem, { action(): void }> => typeof m === 'object' && 'action' in m;

export function MenuList({ items, onClose, focusFirst = true }: { items: MenuItem[]; onClose(): void; focusFirst?: boolean }) {
  const [hi, setHi] = useState(-1);
  const ref = useRef<HTMLDivElement>(null);
  const actions = items.map((m, i) => (isAction(m) && !m.disabled ? i : -1)).filter((i) => i >= 0);

  useEffect(() => {
    if (focusFirst) ref.current?.focus({ preventScroll: true });
  }, [focusFirst]);

  const run = (i: number) => {
    const m = items[i];
    if (!isAction(m) || m.disabled) return;
    onClose();
    m.action();
  };

  return (
    <div
      ref={ref}
      className="lx-menu"
      role="menu"
      tabIndex={-1}
      data-testid="ladder-menu"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!actions.length) return;
          const at = actions.indexOf(hi);
          const next = e.key === 'ArrowDown' ? (at + 1) % actions.length : at <= 0 ? actions.length - 1 : at - 1;
          setHi(actions[next]);
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (hi >= 0) run(hi);
        }
      }}
    >
      {items.map((m, i) =>
        m === 'sep' ? (
          <div key={i} className="lx-menu-sep" />
        ) : 'header' in m ? (
          <div key={i} className="lx-menu-head">
            {m.header}
          </div>
        ) : (
          <div
            key={i}
            role="menuitem"
            aria-disabled={m.disabled || undefined}
            className={`lx-menu-item${m.disabled ? ' disabled' : ''}${m.danger ? ' danger' : ''}${i === hi ? ' hi' : ''}`}
            onMouseEnter={() => setHi(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => run(i)}
          >
            <span className="lb">{m.label}</span>
            {m.keys && <span className="k">{m.keys}</span>}
          </div>
        ),
      )}
    </div>
  );
}

export function LadderContextMenu({ x, y, items, onClose }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el || typeof window === 'undefined') return;
    const r = el.getBoundingClientRect();
    const left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4));
    const top = y + r.height > window.innerHeight - 4 ? Math.max(4, y - r.height) : y;
    setPos({ left, top });
  }, [x, y]);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) onClose();
    };
    const close = () => onClose();
    window.addEventListener('mousedown', down, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    window.addEventListener('wheel', close, { passive: true });
    return () => {
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('wheel', close);
    };
  }, [onClose]);

  const menu = (
    <div ref={wrap} className="lx-menu-wrap" style={{ left: pos.left, top: pos.top }} onContextMenu={(e) => e.preventDefault()}>
      <MenuList items={items} onClose={onClose} />
    </div>
  );
  return typeof document === 'undefined' ? menu : createPortal(menu, document.body);
}
