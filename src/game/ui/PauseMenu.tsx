/** PLACEHOLDER pause menu. */
import { useGame } from '../store';

export function PauseMenu() {
  const close = useGame((s) => s.closeOverlay);
  return (
    <div className="overlay-placeholder">
      Paused <button onClick={close}>Resume</button>
    </div>
  );
}
