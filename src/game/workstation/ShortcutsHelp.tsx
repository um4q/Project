/**
 * Help › Keyboard shortcuts (F1): every workstation shortcut, grouped by scope
 * (from shortcuts.ts), plus the controller-mode keys and the bay view's mouse
 * controls.
 */
import { SHORTCUTS, type Shortcut, type ShortcutScope } from './shortcuts';

const SCOPES: { scope: ShortcutScope; title: string; note: string }[] = [
  { scope: 'Global', title: 'Workstation', note: 'Anywhere in the workstation' },
  { scope: 'Windows', title: 'Windows', note: 'Desktop windows and layout' },
  { scope: 'Ladder', title: 'Ladder editor', note: 'While the ladder editor has the focus' },
];

/** Keys handled by the workstation that are not editor shortcuts. */
export const EXTRA_KEYS: { group: string; items: { keys: string; action: string }[] }[] = [
  {
    group: 'Controller',
    items: [
      { keys: 'Alt+P / Ctrl+Shift+P', action: 'Program mode' },
      { keys: 'Alt+R / Ctrl+Shift+R', action: 'Run mode' },
    ],
  },
  {
    group: 'Bay view (empty desktop)',
    items: [
      { keys: 'Drag', action: 'Orbit the camera around the machine' },
      { keys: 'Right-drag / Shift+drag', action: 'Pan' },
      { keys: 'Mouse wheel', action: 'Zoom' },
      { keys: 'Double-click', action: 'Re-frame the machine' },
    ],
  },
];

export function groupShortcuts(list: Shortcut[] = SHORTCUTS): Record<ShortcutScope, Shortcut[]> {
  const out: Record<ShortcutScope, Shortcut[]> = { Global: [], Windows: [], Ladder: [] };
  for (const s of list) out[s.scope].push(s);
  return out;
}

/** "Ctrl+Shift+S" -> key caps; "Alt+1 … Alt+6" and "↑ / ↓" keep their separators. */
function Keys({ keys }: { keys: string }) {
  const parts = keys.split(/(\s\/\s|\s…\s)/);
  return (
    <span className="ws-keys">
      {parts.map((p, i) =>
        /^\s(\/|…)\s$/.test(p) ? (
          <span key={i} className="ws-dim">
            {p}
          </span>
        ) : (
          <kbd key={i}>{p}</kbd>
        ),
      )}
    </span>
  );
}

function Section({ title, note, items }: { title: string; note?: string; items: { keys: string; action: string }[] }) {
  return (
    <section className="ws-help-sec">
      <h3>
        {title} {note && <span className="ws-dim">- {note}</span>}
      </h3>
      <table className="ws-help-table">
        <tbody>
          {items.map((s, i) => (
            <tr key={i}>
              <td className="k">
                <Keys keys={s.keys} />
              </td>
              <td>{s.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function ShortcutsHelp({ onClose }: { onClose(): void }) {
  const groups = groupShortcuts();
  const section = (scope: ShortcutScope) => {
    const sc = SCOPES.find((x) => x.scope === scope)!;
    return <Section key={scope} title={sc.title} note={sc.note} items={groups[scope]} />;
  };
  return (
    <div className="ws-modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ws-modal ws-dialog ws-help" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabIndex={-1} data-testid="shortcuts-help">
        <div className="ws-row">
          <div className="ws-dialog-title">Keyboard shortcuts</div>
          <span className="ws-flex" />
          <span className="ws-dim">Ctrl also means ⌘ on a Mac</span>
          <button className="ws-btn" autoFocus onClick={onClose}>
            Close
          </button>
        </div>
        <div className="ws-help-cols">
          <div className="ws-help-col">
            {section('Global')}
            {section('Windows')}
            {EXTRA_KEYS.map((g) => (
              <Section key={g.group} title={g.group} items={g.items} />
            ))}
          </div>
          <div className="ws-help-col">{section('Ladder')}</div>
        </div>
      </div>
    </div>
  );
}
