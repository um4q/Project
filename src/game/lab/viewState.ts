/**
 * Camera state shared between the player and the scene (plain mutable object,
 * read in useFrame - no React re-renders).
 */
export const viewState = {
  /**
   * Bay the camera is studying (orbit view or the workstation view). Its
   * hanging bay sign is hidden so it cannot block the view of the machine.
   */
  focusBay: null as string | null,
};
