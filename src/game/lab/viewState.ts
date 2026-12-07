/**
 * Camera state shared between the player and the scene (plain mutable object,
 * read in useFrame - no React re-renders).
 */
import type { Region } from './framing';

export const viewState = {
  /**
   * Bay the camera is studying (orbit view or the workstation view). Its
   * hanging bay sign is hidden so it cannot block the view of the machine.
   */
  focusBay: null as string | null,
  /**
   * Workstation desktop: the part of the canvas no window covers (fractions,
   * y down), where the machine is framed. Null: the strip right of 62 % of
   * the width (no layout published yet).
   */
  wsRegion: null as Region | null,
  /** Bumped by the workstation to re-frame the machine (reset the orbit and zoom) */
  wsReframe: 0,
};
