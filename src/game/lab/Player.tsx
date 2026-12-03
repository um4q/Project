/** PLACEHOLDER player (replaced by the first-person controller). */
import { OrbitControls } from '@react-three/drei';

export function Player() {
  return <OrbitControls target={[0, 1, 0]} />;
}
