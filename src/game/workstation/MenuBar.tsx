/**
 * Drop-down menu bar of the workstation (File, Edit, View, ...). Menus never
 * take the keyboard focus (so Edit › Cut still goes to the ladder editor the
 * user was in); while one is open a capture-phase key listener owns the
 * keyboard: arrows move, Enter runs, Esc closes. A click elsewhere closes it.
 */
import { useEffect, useRef, useState } from 'react';

export type MenuEntry =
  | { sep: true }
  | {
      sep?: false;
      label: string;
      /** Shortcut shown on the right */
      keys?: string;
      disabled?: boolean;
      /** Check mark (true / false) or a radio dot ('radio') */
      checked?: boolean | 'radio';
      title?: string;
      run(): void;
    };

export interface MenuDef {
  id: string;
  label: string;
  items: MenuEntry[];
}

interface Props {
  menus: MenuDef[];
  open: string | null;
  setOpen(id: string | null): void;
}

type Item = Exclude<MenuEntry, { sep: true }>;
const isItem = (e: MenuEntry): e is Item => !e.sep;

export function MenuBar({ menus, open, setOpen }: Props) {
  const [hot, setHot] = useState(-1);
  const barRef = useRef<HTMLDivElement>(null);
  const menu = menus.find((m) => m.id === open) ?? null;
  const state = useRef({ menus, open, hot, menu });
  state.current = { menus, open, hot, menu };

  useEffect(() => setHot(-1), [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!barRef.current?.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      const { menus: ms, open: id, hot: h, menu: m } = state.current;
      if (!m) return;
      const items = m.items;
      const step = (dir: 1 | -1) => {
        for (let k = 1; k <= items.length; k++) {
          const i = (((h < 0 ? (dir > 0 ? -1 : 0) : h) + dir * k) % items.length + items.length) % items.length;
          const it = items[i];
          if (isItem(it) && !it.disabled) return i;
        }
        return h;
      };
      const mi = ms.findIndex((x) => x.id === id);
      let handled = true;
      if (e.key === 'Escape') setOpen(null);
      else if (e.key === 'ArrowDown') setHot(step(1));
      else if (e.key === 'ArrowUp') setHot(step(-1));
      else if (e.key === 'ArrowRight') setOpen(ms[(mi + 1) % ms.length].id);
      else if (e.key === 'ArrowLeft') setOpen(ms[(mi - 1 + ms.length) % ms.length].id);
      else if (e.key === 'Enter' || e.key === ' ') {
        const it = items[h];
        if (it && isItem(it) && !it.disabled) {
          setOpen(null);
          it.run();
        }
      } else if (e.key === 'Tab') setOpen(null);
      else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, setOpen]);

  return (
    <div className="ws-menubar" ref={barRef} role="menubar">
      {menus.map((m) => (
        <div key={m.id} className="ws-menu-wrap">
          <button
            className={`ws-menu-title${open === m.id ? ' open' : ''}`}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === m.id}
            data-menu={m.id}
            onMouseDown={(e) => {
              // keep the focus in the editor; toggle on press like a desktop menu
              e.preventDefault();
              setOpen(open === m.id ? null : m.id);
            }}
            onMouseEnter={() => open && open !== m.id && setOpen(m.id)}
          >
            {m.label}
          </button>
          {open === m.id && menu && (
            <div className="ws-menu-pop" role="menu" aria-label={m.label}>
              {menu.items.map((it, i) =>
                !isItem(it) ? (
                  <div key={i} className="ws-menu-sep" role="separator" />
                ) : (
                  <button
                    key={i}
                    role={it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
                    aria-checked={it.checked === undefined ? undefined : !!it.checked}
                    className={`ws-menu-item${i === hot ? ' hot' : ''}`}
                    disabled={it.disabled}
                    title={it.title}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setHot(i)}
                    onClick={() => {
                      setOpen(null);
                      it.run();
                    }}
                  >
                    <span className="ck">{it.checked === 'radio' ? '●' : it.checked ? '✓' : ''}</span>
                    <span className="lb">{it.label}</span>
                    {it.keys && <span className="ky">{it.keys}</span>}
                  </button>
                ),
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
