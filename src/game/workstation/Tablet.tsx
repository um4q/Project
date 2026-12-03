/** PLACEHOLDER tablet. */
import { useGame } from '../store';

export function Tablet() {
  const close = useGame((s) => s.closeOverlay);
  return (
    <div className="overlay-placeholder">
      Tablet <button onClick={close}>Close</button>
    </div>
  );
}
