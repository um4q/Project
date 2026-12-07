/**
 * Instruction toolbox (placeholder: the drag-and-drop version replaces this).
 * Clicking an instruction inserts it into the active ladder editor.
 */
import { CATEGORIES, instructionsByCategory } from '../../plc';
import { sendLadder } from './ladderBus';
import type { WsApi } from './wsTypes';

export function Toolbox({ api }: { api: WsApi }) {
  return (
    <div className="ws-toolbox">
      {CATEGORIES.map((cat) => (
        <div key={cat}>
          <div className="ws-toolbox-cat">{cat}</div>
          {instructionsByCategory(cat).map((d) => (
            <button key={d.mnemonic} className="ws-btn" onClick={() => sendLadder({ kind: 'insert', mnemonic: d.mnemonic }) || api.toast('Open a routine first', 'info')}>
              {d.mnemonic}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
