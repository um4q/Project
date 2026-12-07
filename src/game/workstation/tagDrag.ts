/**
 * Tag drags (see dnd.ts): start one from a tag editor or watch row, and read the
 * tag paths out of a drop.
 */
import { DND_TAG, dragHas } from './dnd';
import { looksLikeTagPath } from './watchInfo';

/** Put a tag path on a drag: DND_TAG plus text/plain. */
export function startTagDrag(dt: DataTransfer, path: string): void {
  dt.setData(DND_TAG, path);
  dt.setData('text/plain', path);
  dt.effectAllowed = 'copyMove';
}

/** True when a drag may carry tag paths (DND_TAG, or plain text to check on drop). */
export function mayCarryTags(e: { dataTransfer: DataTransfer | null }): boolean {
  return dragHas(e, DND_TAG) || dragHas(e, 'text/plain');
}

/**
 * Tag paths of a drop: the DND_TAG path, else the lines of the plain text.
 * `rejected` gets the plain-text lines that do not look like tag paths.
 */
export function droppedTagPaths(dt: DataTransfer, rejected: string[] = []): string[] {
  const tag = dt.getData(DND_TAG).trim();
  if (tag) return [tag];
  const out: string[] = [];
  for (const line of dt.getData('text/plain').split(/[\r\n\t]+/)) {
    const p = line.trim();
    if (!p) continue;
    if (looksLikeTagPath(p)) out.push(p);
    else rejected.push(p.length > 40 ? p.slice(0, 40) + '…' : p);
  }
  return out;
}

/**
 * A dragged tag path as an operand of a routine in `program`: the watch and tag
 * editor write tags of other than the first program as `Program:<name>.<tag>`;
 * inside that program the tag is referenced by its plain name.
 */
export function operandFromTagPath(path: string, program: string): string {
  const m = /^Program:([A-Za-z_]\w*)\.(.+)$/i.exec(path.trim());
  return m && m[1].toLowerCase() === program.toLowerCase() ? m[2] : path.trim();
}
