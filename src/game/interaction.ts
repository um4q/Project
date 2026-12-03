/**
 * Interaction contract. Any object the player can use is wrapped in
 * <Interactable target={...}> (src/game/lab/Interactable.tsx). The player
 * raycasts from the screen centre; the nearest object (within reach) whose
 * userData carries an InteractTarget gets the prompt. E / left mouse button
 * call onPress, releasing calls onRelease (for momentary pushbuttons).
 */
export interface InteractTarget {
  /** Prompt text, e.g. "Start (N/O)" or "Open PLC workstation" */
  label: string;
  onPress?(): void;
  onRelease?(): void;
}

export const INTERACT_KEY = 'interact';
/** Max reach in metres */
export const REACH = 2.6;
