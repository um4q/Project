/**
 * Game root: the 3D lab canvas, the simulation loop, the HUD and the 2D overlays.
 */
import { useEffect } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { world } from './worldInstance';
import { useGame } from './store';
import { Lab } from './lab/Lab';
import { Player } from './lab/Player';
import { Hud } from './ui/Hud';
import { PauseMenu } from './ui/PauseMenu';
import { Workstation } from './workstation/Workstation';
import { Tablet } from './workstation/Tablet';

/** Steps the plant in fixed 5 ms ticks from the render loop; rendering only reads state. */
function SimLoop() {
  useFrame((_, dt) => world.update(dt));
  return null;
}

/** ?debug exposes the renderer and the world on window.__lsim (tests, profiling). */
function DebugHandle() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (new URLSearchParams(location.search).has('debug')) (window as unknown as { __lsim: unknown }).__lsim = { gl, world, store: useGame };
  }, [gl]);
  return null;
}

/** Debug URL parameters: ?ws=<bayId> opens that bay's workstation, ?tablet opens the tablet. */
function useDebugParams() {
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const ws = q.get('ws');
    if (ws && world.bay(ws)) useGame.getState().openWorkstation(ws);
    else if (q.has('tablet')) useGame.getState().openTablet();
  }, []);
}

export function Game() {
  useDebugParams();
  const overlay = useGame((s) => s.overlay);
  const fov = useGame((s) => s.settings.fov);
  const quality = useGame((s) => s.settings.quality);
  return (
    <div className="game">
      <Canvas
        className="game-canvas"
        shadows={quality !== 'low' ? 'percentage' : false}
        dpr={quality === 'high' ? [1, 2] : 1}
        camera={{ fov, near: 0.05, far: 200, position: [20, 1.65, 0] }}
        gl={{ antialias: quality !== 'low' }}
      >
        <SimLoop />
        <DebugHandle />
        <Lab />
        <Player />
      </Canvas>
      <Hud />
      {overlay === 'workstation' && <Workstation />}
      {overlay === 'tablet' && <Tablet />}
      {overlay === 'pause' && <PauseMenu />}
    </div>
  );
}
