/** The single simulated plant used by the game (saved bay projects are restored). */
import { World } from '../sim/world';

export const world = new World({ restore: true });

// A sim edit during development builds a new World: reload the page instead of
// hot-swapping, so nothing keeps a reference to the old, no longer stepped one.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
