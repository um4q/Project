/** PLACEHOLDER lab (replaced by the environment implementation). */
import { world } from '../worldInstance';
import { MACHINE_VIEWS } from '../machines';

export function Lab() {
  return (
    <>
      <ambientLight intensity={0.6} />
      <directionalLight position={[10, 20, 5]} intensity={1.2} />
      <mesh rotation-x={-Math.PI / 2}>
        <planeGeometry args={[42, 28]} />
        <meshStandardMaterial color="#9a9a96" />
      </mesh>
      {world.bays.map((bay) => {
        const View = MACHINE_VIEWS[bay.def.kind];
        return (
          <group key={bay.id} position={[bay.placement.x, 0, bay.placement.z]} rotation-y={bay.placement.rotationY}>
            <View bay={bay} />
          </group>
        );
      })}
    </>
  );
}
