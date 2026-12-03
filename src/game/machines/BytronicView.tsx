/**
 * 3D view of the Bytronic Industrial Control Trainer (the BytronicsMc_1 replica)
 * in the bay-local frame (Y up, metres, +Z toward the aisle). Static rig geometry
 * is merged per material; conveyors and their flight dogs, pushers, the gauging
 * head, the cam, the stack light, LEDs and parts are animated from
 * bay.machine.state and the bay I/O in useFrame (read only).
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Bay } from '../../sim/bay';
import { BYT, BYT_IN, BYT_OUT, type BytronicState } from '../../sim/machines/bytronic';
import { aliasesByAddress } from '../../sim/rack';
import { buildRig, CAM_AXIS, GAUGE_BEAM_Y, GAUGE_DISPLAY, NAMEPLATE, REJECT_BODY, SIGN, SORT_BODY, STACK_Y, STATION_SIGNS, signLines } from './bytronic/rig';
import { BEAM_MAT, LENS, MAGAZINE_MAT, MAT, beltTexture, chainTexture, nameplateTexture, stationSignTexture, textCanvas } from './bytronic/materials';
import { BytronicLeds, BytronicParts, ChainFlights } from './bytronic/dynamic';

const CHAIN_LINK = 0.04;
const BELT_TILE = 0.2;
const ROLLER_R = 0.034;

// Shared geometries for the animated pieces
const ROD_GEO = new THREE.CylinderGeometry(1, 1, 1, 10).rotateX(Math.PI / 2); // axis along Z, unit length
const ROLLER_GEO = new THREE.CylinderGeometry(ROLLER_R, ROLLER_R, 1, 18).rotateX(Math.PI / 2);
const SPOKE_GEO = new THREE.BoxGeometry(ROLLER_R * 1.7, 0.012, 1);
const FACE_GEO = new THREE.BoxGeometry(0.09, 0.032, 0.012);
const LENS_GEO = new THREE.CylinderGeometry(0.035, 0.035, 0.06, 20);
const HEAD_GEO = new THREE.BoxGeometry(0.06, 0.022, 0.05);
const TIP_GEO = new THREE.CylinderGeometry(0.004, 0.004, 0.014, 8);
const HEAD_ROD_GEO = new THREE.CylinderGeometry(0.007, 0.007, 0.12, 10);
const FINGER_GEO = new THREE.BoxGeometry(0.05, 0.008, 0.01);

/** The project whose tag names the station signs print: the downloaded one, else the editor's. */
const signProject = (bay: Bay) => bay.controller.project ?? bay.project;

export function BytronicView({ bay }: { bay: Bay }) {
  const rig = useMemo(() => buildRig(), []);
  const tex = useMemo(() => {
    const chain = chainTexture();
    chain.repeat.set((BYT.chain.x1 - BYT.chain.x0 + 0.06) / CHAIN_LINK, 1);
    const belt = beltTexture();
    belt.repeat.set((BYT.belt.x0 - BYT.belt.x1 + 0.06) / BELT_TILE, 1);
    return { chain, belt };
  }, []);
  const surf = useMemo(
    () => ({
      chain: new THREE.MeshStandardMaterial({ map: tex.chain, metalness: 0.35, roughness: 0.5 }),
      belt: new THREE.MeshStandardMaterial({ map: tex.belt, metalness: 0.0, roughness: 0.85 }),
    }),
    [tex],
  );
  const display = useMemo(() => {
    const d = textCanvas(128, 48);
    return { ...d, material: new THREE.MeshBasicMaterial({ map: d.texture, toneMapped: false }), shown: '', last: -1 };
  }, []);
  const plate = useMemo(() => {
    const map = nameplateTexture();
    return { map, material: new THREE.MeshStandardMaterial({ map, roughness: 0.4, metalness: 0.2 }) };
  }, []);
  // station signs print the tags of the project the bay runs (redrawn when another one is downloaded)
  const signs = useMemo(() => {
    const project = signProject(bay);
    const aliases = aliasesByAddress(project);
    const list = STATION_SIGNS.map((sg) => {
      const lines = signLines(sg, aliases);
      const map = stationSignTexture(sg.title, lines, sg.w, SIGN.h);
      // a little self-light keeps the print readable in the shadow of the bench top
      const material = new THREE.MeshStandardMaterial({ map, roughness: 0.55, metalness: 0, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.3 });
      return { sign: sg, x: sg.x, w: sg.w, map, material, shown: JSON.stringify(lines) };
    });
    return { list, project };
  }, [bay]);
  useEffect(
    () => () => {
      for (const sg of signs.list) {
        sg.map.dispose();
        sg.material.dispose();
      }
    },
    [signs],
  );
  useEffect(
    () => () => {
      for (const m of rig.meshes) m.geometry.dispose();
      tex.chain.dispose();
      tex.belt.dispose();
      surf.chain.dispose();
      surf.belt.dispose();
      display.texture.dispose();
      display.material.dispose();
      plate.map.dispose();
      plate.material.dispose();
    },
    [rig, tex, surf, display, plate],
  );

  const sortFace = useRef<THREE.Mesh>(null!);
  const sortRod = useRef<THREE.Mesh>(null!);
  const rejFace = useRef<THREE.Mesh>(null!);
  const rejRod = useRef<THREE.Mesh>(null!);
  const head = useRef<THREE.Group>(null!);
  const cam = useRef<THREE.Group>(null!);
  const beam = useRef<THREE.Mesh>(null!);
  const chainRollers = useRef<(THREE.Group | null)[]>([]);
  const beltRollers = useRef<(THREE.Group | null)[]>([]);
  const lenses = useRef<(THREE.Mesh | null)[]>([]);

  useFrame((state) => {
    const s = bay.machine.state as BytronicState;
    const io = bay.io;
    // station signs follow the project's tag names
    const project = signProject(bay);
    if (project !== signs.project) {
      signs.project = project;
      const aliases = aliasesByAddress(project);
      for (const sg of signs.list) {
        const lines = signLines(sg.sign, aliases);
        const shown = JSON.stringify(lines);
        if (shown === sg.shown) continue;
        sg.shown = shown;
        const map = stationSignTexture(sg.sign.title, lines, sg.w, SIGN.h);
        sg.map.dispose();
        sg.map = map;
        sg.material.map = map;
        sg.material.emissiveMap = map;
        sg.material.needsUpdate = true;
      }
    }
    // gauge amplifier readout (redrawn at most 8 times per second, only when it changes)
    const now = state.clock.elapsedTime;
    if (now - display.last > 0.125) {
      display.last = now;
      const text = s.gaugeMm.toFixed(2);
      if (text !== display.shown) {
        display.shown = text;
        const g = display.ctx;
        g.fillStyle = '#06140d';
        g.fillRect(0, 0, 128, 48);
        g.fillStyle = '#4dff9a';
        g.font = 'bold 30px monospace';
        g.textBaseline = 'middle';
        g.textAlign = 'right';
        g.fillText(text, 96, 25);
        g.font = '14px monospace';
        g.fillText('mm', 124, 30);
        display.texture.needsUpdate = true;
      }
    }
    // conveyors
    tex.chain.offset.x = -((s.chainTravel / CHAIN_LINK) % 1);
    tex.belt.offset.x = (s.beltTravel / BELT_TILE) % 1;
    for (const g of chainRollers.current) if (g) g.rotation.z = -s.chainTravel / ROLLER_R;
    for (const g of beltRollers.current) if (g) g.rotation.z = s.beltTravel / ROLLER_R;
    // sort pusher
    const sf = BYT.chain.z + BYT.sortFace0 + s.sortExt * BYT.sortStroke - 0.006;
    sortFace.current.position.z = sf;
    setRod(sortRod.current, SORT_BODY.z1, sf - 0.006);
    // reject pusher
    const rf = BYT.belt.z + BYT.rejectFace0 + s.rejectExt * BYT.rejectStroke - 0.006;
    rejFace.current.position.z = rf;
    setRod(rejRod.current, REJECT_BODY.z1, rf - 0.006);
    // gauging head rests on the part under it
    head.current.position.y = BYT.belt.y + 0.07 + BYT.gaugeTravel * (1 - s.gaugeHead);
    // dispense cam
    cam.current.rotation.x = -(s.camAngle * Math.PI) / 180;
    // fibre thru-beam visible while unbroken (ASSEMBLY_DETECT is ON while the receiver sees the light)
    beam.current.visible = io.getInput(BYT_IN.assemblyDetect);
    // stack light
    const outs = [BYT_OUT.green, BYT_OUT.amber, BYT_OUT.red];
    const lens = [LENS.green, LENS.amber, LENS.red];
    for (let i = 0; i < 3; i++) {
      const m = lenses.current[i];
      if (m) m.material = lens[i][io.getOutput(outs[i]) ? 1 : 0];
    }
  });

  const chainW = BYT.chain.width;
  const beltW = BYT.belt.width;
  const chainLen = BYT.chain.x1 - BYT.chain.x0 + 0.06;
  const beltLen = BYT.belt.x0 - BYT.belt.x1 + 0.06;

  return (
    <group dispose={null}>
      {rig.meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}

      {/* chain conveyor: moving links and sprockets */}
      <mesh position={[(BYT.chain.x0 + BYT.chain.x1) / 2, BYT.chain.y - 0.006, BYT.chain.z]} material={surf.chain} receiveShadow>
        <boxGeometry args={[chainLen, 0.012, chainW]} />
      </mesh>
      {[BYT.chain.x0 - 0.03, BYT.chain.x1 + 0.03].map((x, i) => (
        <group key={i} position={[x, BYT.chain.y - ROLLER_R, BYT.chain.z]} ref={(g) => void (chainRollers.current[i] = g)}>
          <mesh geometry={ROLLER_GEO} material={MAT.dark} scale={[1, 1, chainW + 0.01]} />
          <mesh geometry={SPOKE_GEO} material={MAT.alu} scale={[1, 1, chainW + 0.03]} />
        </group>
      ))}

      {/* belt conveyor: moving belt and end rollers */}
      <mesh position={[(BYT.belt.x0 + BYT.belt.x1) / 2, BYT.belt.y - 0.004, BYT.belt.z]} material={surf.belt} receiveShadow>
        <boxGeometry args={[beltLen, 0.008, beltW]} />
      </mesh>
      {[BYT.belt.x0 + 0.03, BYT.belt.x1 - 0.03].map((x, i) => (
        <group key={i} position={[x, BYT.belt.y - ROLLER_R, BYT.belt.z]} ref={(g) => void (beltRollers.current[i] = g)}>
          <mesh geometry={ROLLER_GEO} material={MAT.alu} scale={[1, 1, beltW + 0.01]} />
          <mesh geometry={SPOKE_GEO} material={MAT.dark} scale={[1, 1, beltW + 0.03]} />
        </group>
      ))}

      {/* magazine tube (clear) */}
      <mesh position={[BYT.emitX, (BYT.chain.y + 0.1 + 1.66) / 2, BYT.chain.z]} material={MAGAZINE_MAT}>
        <cylinderGeometry args={[0.047, 0.047, 1.66 - BYT.chain.y - 0.1, 20, 1, true]} />
      </mesh>

      {/* sort pusher rod + face */}
      <mesh ref={sortRod} geometry={ROD_GEO} material={MAT.steel} position={[BYT.sortX, SORT_BODY.y, SORT_BODY.z1]} />
      <mesh ref={sortFace} geometry={FACE_GEO} material={MAT.pom} position={[BYT.sortX, BYT.chain.y + 0.022, BYT.chain.z]} castShadow />

      {/* reject pusher rod + face */}
      <mesh ref={rejRod} geometry={ROD_GEO} material={MAT.steel} position={[BYT.rejectX, REJECT_BODY.y, REJECT_BODY.z1]} />
      <mesh ref={rejFace} geometry={FACE_GEO} material={MAT.pom} position={[BYT.rejectX, BYT.belt.y + 0.02, BYT.belt.z]} castShadow />

      {/* gauging head (probe tip at y = 0 of the group) */}
      <group ref={head} position={[BYT.gaugeX, BYT.belt.y + 0.13, BYT.belt.z]}>
        <mesh geometry={TIP_GEO} material={MAT.steel} position={[0, 0.007, 0]} />
        <mesh geometry={HEAD_GEO} material={MAT.yellow} position={[0, 0.025, 0]} castShadow />
        <mesh geometry={HEAD_ROD_GEO} material={MAT.steel} position={[0, 0.036 + 0.06, 0]} />
      </group>
      <mesh position={[BYT.gaugeX, GAUGE_BEAM_Y - 0.16, BYT.belt.z]} material={MAT.dark}>
        <boxGeometry args={[0.03, 0.01, 0.03]} />
      </mesh>

      {/* dispense cam finger */}
      <group ref={cam} position={[CAM_AXIS[0], CAM_AXIS[1], CAM_AXIS[2]]}>
        <mesh geometry={FINGER_GEO} material={MAT.yellow} position={[-0.03, 0.012, 0]} />
      </group>

      {/* fibre thru-beam */}
      <mesh ref={beam} position={[BYT.asmX, BYT.belt.y + 0.045, BYT.belt.z]} rotation-x={Math.PI / 2} material={BEAM_MAT}>
        <cylinderGeometry args={[0.0015, 0.0015, 0.21, 6]} />
      </mesh>

      {/* stack light lenses */}
      {[STACK_Y.green, STACK_Y.amber, STACK_Y.red].map((y, i) => (
        <mesh
          key={i}
          ref={(m) => void (lenses.current[i] = m)}
          geometry={LENS_GEO}
          material={[LENS.green, LENS.amber, LENS.red][i][0]}
          position={[BYT.stack.x, y, BYT.stack.z]}
        />
      ))}

      {/* gauge amplifier display and bench nameplate */}
      <mesh position={[GAUGE_DISPLAY.x, GAUGE_DISPLAY.y, GAUGE_DISPLAY.z]} material={display.material}>
        <planeGeometry args={[0.085, 0.032]} />
      </mesh>
      <mesh position={[NAMEPLATE.x, NAMEPLATE.y, NAMEPLATE.z]} material={plate.material}>
        <boxGeometry args={[NAMEPLATE.w, NAMEPLATE.h, 0.004]} />
      </mesh>
      {/* station signs with their I/O on the bench front rail */}
      {signs.list.map((sg) => (
        <mesh key={sg.x} position={[sg.x, SIGN.y, SIGN.z]} material={sg.material}>
          <boxGeometry args={[sg.w, SIGN.h, 0.004]} />
        </mesh>
      ))}

      <ChainFlights bay={bay} />
      <BytronicLeds bay={bay} leds={rig.leds} />
      <BytronicParts bay={bay} />
    </group>
  );
}

/** Stretch a unit rod (axis Z) between z0 and z1. */
function setRod(rod: THREE.Mesh, z0: number, z1: number): void {
  const len = Math.max(0.002, z1 - z0);
  rod.position.z = (z0 + z1) / 2;
  rod.scale.set(0.006, 0.006, len);
}
