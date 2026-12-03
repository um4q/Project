/** PLACEHOLDER 3D view for the threeMotor machine (replaced by the machine implementation). */
import type { Bay } from '../../sim/bay';

export function ThreeMotorView({ bay }: { bay: Bay }) {
  void bay;
  return (
    <mesh position={[0, 0.5, -1]} castShadow>
      <boxGeometry args={[6, 1, 3]} />
      <meshStandardMaterial color="#8a939e" />
    </mesh>
  );
}
