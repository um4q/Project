/**
 * Developer preview: one bay's machine with an orbit camera and a 2D control
 * strip, without the lab or the player. Open with `?preview=<bayId>` (bay1..bay6)
 * or `?preview=<machineKind>`.
 */
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { world } from '../worldInstance';
import { MACHINE_VIEWS } from '../machines';
import { useTick } from '../useTick';
import type { Bay } from '../../sim/bay';

function Loop() {
  useFrame((_, dt) => world.update(dt));
  return null;
}

export function Preview({ id }: { id: string }) {
  const bay = world.bay(id) ?? world.bays.find((b) => b.def.kind === id);
  if (!bay) return <div style={{ padding: 16 }}>Unknown bay '{id}'. Use bay1..bay6 or a machine kind.</div>;
  const View = MACHINE_VIEWS[bay.def.kind];
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <Canvas shadows="percentage" camera={{ position: [0, 4.5, 8], fov: 55 }}>
        <Loop />
        <color attach="background" args={['#20242a']} />
        <hemisphereLight args={['#dfe8f0', '#3a3530', 0.8]} />
        <directionalLight position={[6, 10, 6]} intensity={1.6} castShadow shadow-mapSize={[2048, 2048]} />
        <mesh rotation-x={-Math.PI / 2} receiveShadow>
          <planeGeometry args={[10, 9]} />
          <meshStandardMaterial color="#8d8f8c" />
        </mesh>
        <View bay={bay} />
        <OrbitControls target={[0, 0.8, -1]} />
      </Canvas>
      <ControlStrip bay={bay} />
    </div>
  );
}

function ControlStrip({ bay }: { bay: Bay }) {
  useTick(10);
  const m = bay.machine;
  const c = bay.controller;
  const bits = (n: number, get: (p: number) => boolean) => Array.from({ length: n }, (_, i) => (get(i) ? '1' : '0')).join('');
  return (
    <div
      data-testid="preview-strip"
      style={{ position: 'absolute', left: 8, top: 8, padding: 8, background: 'rgba(0,0,0,0.7)', color: '#eee', font: '12px monospace', maxWidth: 520 }}
    >
      <div>
        {bay.title} · {c.mode} · t={world.time.toFixed(1)}s
      </div>
      <div>IN  {bits(16, bay.io.getInput)}</div>
      <div>OUT {bits(16, bay.io.getOutput)}</div>
      <div>alarms: {m.alarms.join('; ') || '-'}</div>
      <div style={{ overflowWrap: 'anywhere' }}>stats: {JSON.stringify(m.stats)}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
        {m.controls.map((k) =>
          k.kind === 'slider' ? (
            <label key={k.id}>
              {k.label}{' '}
              <input type="range" min={k.min} max={k.max} step={k.step ?? 'any'} value={k.value} onChange={(e) => m.setControl(k.id, Number(e.target.value))} />
            </label>
          ) : (
            <button key={k.id} data-control={k.id} onPointerDown={() => m.setControl(k.id, 1)} onPointerUp={() => m.setControl(k.id, 0)}>
              {k.label} [{k.value}]
            </button>
          ),
        )}
        <button onClick={() => bay.resetMachine()}>Reset machine</button>
        <button onClick={() => c.setMode(c.mode === 'RUN' ? 'PROGRAM' : 'RUN')}>Toggle Run</button>
        <button onClick={() => (world.speed = world.speed === 1 ? 4 : 1)}>Speed x{world.speed}</button>
      </div>
    </div>
  );
}
