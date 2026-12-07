/**
 * Drag-and-drop contract shared by the workstation windows (HTML5 drag and drop,
 * so drags work across separate windows of the workstation).
 *
 *  - DND_INSTR: an instruction from the toolbox; data = mnemonic (e.g. 'XIC').
 *  - DND_TAG: a tag path (ladder operand, tag editor row); data = path
 *    (e.g. 'Ring_Queue.ACC'). Sources also set 'text/plain' to the same path.
 *  - DND_LADDER: an instruction or rung moved inside the ladder editor; data is
 *    owned by the ladder editor (JSON).
 */
export const DND_INSTR = 'application/x-lsim-instr';
export const DND_TAG = 'application/x-lsim-tag';
export const DND_LADDER = 'application/x-lsim-ladder';

/** True when a drag carries the given type (types are readable during dragover, data is not). */
export function dragHas(e: { dataTransfer: DataTransfer | null }, type: string): boolean {
  return !!e.dataTransfer && Array.from(e.dataTransfer.types).includes(type);
}
