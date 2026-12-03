/** PLACEHOLDER PLC workstation (replaced by the workstation implementation). */
import { useGame } from '../store';

export function Workstation() {
  const close = useGame((s) => s.closeOverlay);
  return (
    <div className="overlay-placeholder">
      PLC workstation <button onClick={close}>Close</button>
    </div>
  );
}
