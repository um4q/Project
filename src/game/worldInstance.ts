/** The single simulated plant used by the game (saved bay projects are restored). */
import { World } from '../sim/world';

export const world = new World({ restore: true });
