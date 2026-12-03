import { useEffect, useReducer } from 'react';

/** Re-render the component at `hz` times per second (for live values in 2D UI). */
export function useTick(hz = 10): void {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const id = setInterval(force, 1000 / hz);
    return () => clearInterval(id);
  }, [hz]);
}
