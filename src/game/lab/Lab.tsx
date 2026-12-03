/**
 * The walkable training plant: lighting, the building, the classroom corner
 * and the six bays. Each bay renders its machine view (MACHINE_VIEWS) plus the
 * generic bay furniture (BayShell) in the bay-local frame.
 */
import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { world } from '../worldInstance';
import { MACHINE_VIEWS } from '../machines';
import { useGame } from '../store';
import { Building } from './Building';
import { Classroom } from './Classroom';
import { BayShell } from './BayShell';
import { machineGroupName } from './Player';

function Lights() {
  const quality = useGame((s) => s.settings.quality);
  const target = useMemo(() => {
    const t = new THREE.Object3D();
    t.position.set(3, 0, 0);
    t.updateMatrixWorld();
    return t;
  }, []);
  const shadowSize = quality === 'high' ? 2048 : 1024;
  return (
    <>
      <color attach="background" args={['#3a4048']} />
      <hemisphereLight args={['#e9eff6', '#5b5650', 1.25]} />
      <ambientLight intensity={0.18} />
      <directionalLight
        key={quality}
        target={target}
        position={[14, 26, 9]}
        intensity={1.55}
        color="#fff5e6"
        castShadow={quality !== 'low'}
        shadow-mapSize={[shadowSize, shadowSize]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-camera-left={-26}
        shadow-camera-right={26}
        shadow-camera-top={19}
        shadow-camera-bottom={-19}
        shadow-camera-near={2}
        shadow-camera-far={70}
      />
      {quality === 'high' && <pointLight position={[20.5, 3.2, 0]} intensity={6} distance={11} decay={1.6} color="#ffe7c4" />}
    </>
  );
}

/** Logs the draw-call count once (dev aid: keep the whole lab modest). */
function DrawCallProbe() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (!new URLSearchParams(location.search).has('stats')) return;
    let n = 0;
    let raf = 0;
    const tick = () => {
      if (++n === 30) {
        const info = gl.info;
        console.info(`[lab] draw calls ${info.render.calls}, triangles ${info.render.triangles}, geometries ${info.memory.geometries}, textures ${info.memory.textures}`);
        (window as unknown as { __labStats: unknown }).__labStats = { calls: info.render.calls, triangles: info.render.triangles };
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [gl]);
  return null;
}

/** Dev aid: ?nomachines renders the lab without the machine views (draw-call budgeting). */
const NO_MACHINES = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nomachines');

export function Lab() {
  return (
    <>
      <Lights />
      <DrawCallProbe />
      <Building />
      <Classroom />
      {world.bays.map((bay) => {
        const View = MACHINE_VIEWS[bay.def.kind];
        return (
          <group key={bay.id} position={[bay.placement.x, 0, bay.placement.z]} rotation-y={bay.placement.rotationY}>
            {/* named so the workstation camera can frame the machine */}
            <group name={machineGroupName(bay.id)}>{!NO_MACHINES && <View bay={bay} />}</group>
            <BayShell bay={bay} />
          </group>
        );
      })}
    </>
  );
}
