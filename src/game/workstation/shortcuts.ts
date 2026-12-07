/**
 * Keyboard shortcuts of the workstation, listed once for the help dialog.
 *  - 'Global' keys are handled by the workstation (window keydown listener). It
 *    skips events already handled (defaultPrevented) and, except for Ctrl/Meta
 *    combinations, events typed into inputs.
 *  - 'Ladder' keys are handled by the ladder editor while it has focus; it calls
 *    preventDefault() on every key it handles. It never handles the Global keys.
 * "Ctrl" also means Cmd on a Mac.
 */
export type ShortcutScope = 'Global' | 'Windows' | 'Ladder';

export interface Shortcut {
  scope: ShortcutScope;
  keys: string;
  action: string;
}

export const SHORTCUTS: Shortcut[] = [
  { scope: 'Global', keys: 'Ctrl+S', action: 'Save' },
  { scope: 'Global', keys: 'Ctrl+Shift+S', action: 'Save As…' },
  { scope: 'Global', keys: 'Ctrl+O', action: 'Open…' },
  { scope: 'Global', keys: 'Ctrl+D', action: 'Download to the controller' },
  { scope: 'Global', keys: 'Ctrl+Z', action: 'Undo' },
  { scope: 'Global', keys: 'Ctrl+Y / Ctrl+Shift+Z', action: 'Redo' },
  { scope: 'Global', keys: 'F1', action: 'Show these shortcuts' },
  { scope: 'Global', keys: 'Esc', action: 'Close a menu or dialog' },

  { scope: 'Windows', keys: 'Alt+1 … Alt+6', action: 'Show / focus Organizer, Logic, Toolbox, Watch, Machine, Errors' },
  { scope: 'Windows', keys: 'Alt+0', action: 'Reset the window layout' },
  { scope: 'Windows', keys: 'Double-click title', action: 'Maximize / restore a window' },
  { scope: 'Windows', keys: 'Drag title / edges', action: 'Move / resize a window' },

  { scope: 'Ladder', keys: '↑ / ↓', action: 'Previous / next rung (Shift extends the selection)' },
  { scope: 'Ladder', keys: '← / →', action: 'Previous / next instruction' },
  { scope: 'Ladder', keys: 'Home / End', action: 'First / last rung' },
  { scope: 'Ladder', keys: 'Enter / F2', action: 'Edit the operands of the selected instruction' },
  { scope: 'Ladder', keys: 'Type a mnemonic', action: 'Quick-add: e.g. type XIC then Enter inserts after the selection' },
  { scope: 'Ladder', keys: 'Insert / Ctrl+Enter', action: 'Add a rung below' },
  { scope: 'Ladder', keys: 'Ctrl+B', action: 'Add a branch around the selected instruction' },
  { scope: 'Ladder', keys: 'Delete', action: 'Delete the selected instruction or rung(s)' },
  { scope: 'Ladder', keys: 'Ctrl+C / Ctrl+X / Ctrl+V', action: 'Copy / cut / paste instructions or rungs' },
  { scope: 'Ladder', keys: 'Ctrl+Shift+D', action: 'Duplicate the selected rung(s)' },
  { scope: 'Ladder', keys: 'Alt+↑ / Alt+↓', action: 'Move the selected rung(s) up / down' },
  { scope: 'Ladder', keys: 'Ctrl+E', action: 'Edit the selected rung as text' },
  { scope: 'Ladder', keys: 'Ctrl+A', action: 'Select all rungs' },
  { scope: 'Ladder', keys: 'Esc', action: 'Cancel the edit / clear the selection' },
  { scope: 'Ladder', keys: 'Drag from the Toolbox', action: 'Drop an instruction on a rung, a branch or between rungs' },
  { scope: 'Ladder', keys: 'Drag an instruction', action: 'Move it (hold Ctrl to copy)' },
  { scope: 'Ladder', keys: 'Drag a rung number', action: 'Reorder rungs (hold Ctrl to copy)' },
  { scope: 'Ladder', keys: 'Right-click', action: 'Context menu' },
];
