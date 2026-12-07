/**
 * First-person player: pointer-lock mouse look, WASD (+Shift to run) with
 * sliding collision, E / left mouse to operate the interactable under the
 * crosshair (held until release), Tab for the tablet, Esc for the pause menu,
 * V for an orbit camera around the nearest machine. Also keeps the store's
 * prompt, near bay and pointer-lock flag up to date.
 *
 * While the PLC workstation is open the camera orbits that bay's machine and
 * frames it in the part of the screen no workstation window covers
 * (viewState.wsRegion): drag on the bay to orbit, right / Shift-drag to pan,
 * wheel to zoom, double-click to re-frame. Layout changes re-frame smoothly.
 *
 * Debug: ?cam=x,z,yawDeg[,pitchDeg[,eyeY]] spawns there (yaw 0 looks toward -Z,
 * 90 toward -X).
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { SPAWN } from '../../sim/world';
import { world } from '../worldInstance';
import { useGame } from '../store';
import type { InteractTarget } from '../interaction';
import { pickTarget } from './Interactable';
import { BAY_FURNITURE, BUILDING_RECT, CEILING, PLAYER, bayAt, buildColliders, localToWorld, parseCam, resolveCircle, yawTo } from './layout';
import {
  FULL_REGION,
  applyRegionView,
  boxCentre,
  boxCorners,
  clampMachineBox,
  cleanRegion,
  fitOrbitDistance,
  lerpRegion,
  measureLocalBox,
  orbitEye,
  sameRegion,
  stripRegion,
  workstationCover,
  wsOrbitEye,
  type Region,
  type Vec3,
} from './framing';
import { viewState } from './viewState';

/** Last player position (read by the pause menu to pick the closest bay). */
export const playerPose: { x: number; z: number } = { x: SPAWN.x, z: SPAWN.z };

/** The bay whose front (panel side) is closest to the player. */
export function closestBayId(): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const b of world.bays) {
    const f = localToWorld(b.placement, 0, 2.5);
    const d = Math.hypot(f.x - playerPose.x, f.z - playerPose.z);
    if (d < bestD) {
      bestD = d;
      best = b.id;
    }
  }
  return best;
}

/** Name of the group that holds a bay's machine view (Lab.tsx); the workstation camera frames it. */
export const machineGroupName = (bayId: string) => `machine:${bayId}`;
const LOOK = 0.0022;
const PITCH_LIMIT = 1.5;
const PICK_INTERVAL = 0.05;
const NEAR_INTERVAL = 0.2;
const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** Highest eye of the workstation camera (under the cable trays) */
const WS_MAX_EYE = 4.2;
/** Home view of the workstation camera: azimuth from the bay's front toward +X, and pitch */
const WS_HOME = { az: 0.16, pitch: -0.5 };

/** The workstation camera: an orbit around the bay's machine, framed in the free screen region. */
interface WsView {
  bayId: string;
  /** Machine box centre and corners (world) */
  centre: Vec3;
  points: Vec3[];
  homeYaw: number;
  /** Target orbit angles / zoom / pan (input) and the shown ones (smoothed) */
  yaw: number;
  pitch: number;
  zoom: number;
  pan: THREE.Vector3;
  curYaw: number;
  curPitch: number;
  curPan: THREE.Vector3;
  /** Distance that fits the machine into the target region, and what it was computed for */
  fit: number;
  fitKey: string;
  /** Shown distance and region */
  dist: number;
  region: Region;
  /** viewState.wsReframe last handled */
  reframe: number;
  /** 0..1: the move from the player's view into the workstation view */
  blend: number;
  fromPos: THREE.Vector3;
  fromQuat: THREE.Quaternion;
  drag: { pan: boolean; x: number; y: number } | null;
}

interface Orbit {
  cx: number;
  cy: number;
  cz: number;
  yaw: number;
  pitch: number;
  dist: number;
}

interface PlayerState {
  x: number;
  z: number;
  eye: number;
  yaw: number;
  pitch: number;
  vx: number;
  vz: number;
  keys: Set<string>;
  hover: InteractTarget | null;
  held: InteractTarget | null;
  pickT: number;
  nearT: number;
  lastLockExit: number;
  /** When an overlay last closed (an Esc / Tab that closed it must not reopen anything) */
  overlayClosedAt: number;
  orbit: Orbit | null;
  wasActive: boolean;
  /** Pose before the workstation opened (restored when it closes) */
  savedPose: { x: number; z: number; eye: number; yaw: number; pitch: number } | null;
  /** Workstation camera (while the workstation is open) */
  ws: WsView | null;
}

const TEXT_INPUTS = new Set(['text', 'search', 'number', 'email', 'password', 'url', 'tel', '']);
/** True when keys go to a text field (editor rungs, tag names...), not to the game. */
function isTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable || t.tagName === 'TEXTAREA') return true;
  return t instanceof HTMLInputElement && TEXT_INPUTS.has(t.type);
}

const regionKey = (r: Region) => `${r.x0.toFixed(4)},${r.y0.toFixed(4)},${r.x1.toFixed(4)},${r.y1.toFixed(4)}`;

/** Where the workstation wants the machine: its published free region, else the strip right of the old docked panel. */
function wsTargetRegion(canvas: HTMLCanvasElement): Region {
  const width = canvas.clientWidth || window.innerWidth;
  return cleanRegion(viewState.wsRegion ?? stripRegion(workstationCover(width)));
}

/** Measure the machine and the orbit distance that fits it into `target` (for the current angles). */
function fitWsView(ws: WsView, target: Region, camera: THREE.PerspectiveCamera, scene: THREE.Object3D): void {
  const bay = world.bay(ws.bayId);
  if (!bay) return;
  const group = scene.getObjectByName(machineGroupName(ws.bayId));
  const box = clampMachineBox(group ? measureLocalBox(group, bay.placement) : null);
  ws.centre = boxCentre(bay.placement, box);
  ws.points = boxCorners(bay.placement, box, 0.9);
  ws.fit = fitOrbitDistance(ws.centre, ws.points, {
    fov: camera.fov,
    aspect: camera.aspect,
    region: target,
    yaw: ws.yaw,
    pitch: ws.pitch,
    bounds: BUILDING_RECT,
    maxEye: WS_MAX_EYE,
  });
  ws.fitKey = `${regionKey(target)}|${camera.fov}|${camera.aspect.toFixed(4)}`;
}

/** Back to the home view (angles, zoom, pan); re-fitted on the next frame. */
function resetWsView(ws: WsView): void {
  ws.yaw = ws.homeYaw;
  ws.pitch = WS_HOME.pitch;
  ws.zoom = 1;
  ws.pan.set(0, 0, 0);
  ws.fitKey = '';
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);

function initialState(): PlayerState {
  const cam = typeof location !== 'undefined' ? parseCam(new URLSearchParams(location.search).get('cam')) : null;
  return {
    x: cam?.x ?? SPAWN.x,
    z: cam?.z ?? SPAWN.z,
    eye: cam?.eye ?? PLAYER.eye,
    yaw: cam?.yaw ?? SPAWN.yaw,
    pitch: cam?.pitch ?? -0.05,
    vx: 0,
    vz: 0,
    keys: new Set(),
    hover: null,
    held: null,
    pickT: 0,
    nearT: 0,
    lastLockExit: -1e9,
    overlayClosedAt: -1e9,
    orbit: null,
    wasActive: true,
    savedPose: null,
    ws: null,
  };
}

export function Player() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const st = useRef<PlayerState>(null as unknown as PlayerState);
  if (st.current === null) st.current = initialState();
  const colliders = useMemo(() => buildColliders(world.bays.map((b) => b.placement)), []);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const centre = useMemo(() => new THREE.Vector2(0, 0), []);
  const tmp = useMemo(() => ({ pos: new THREE.Vector3(), quat: new THREE.Quaternion(), right: new THREE.Vector3(), up: new THREE.Vector3() }), []);

  useEffect(() => {
    const s = st.current;
    const canvas = gl.domElement;
    camera.rotation.order = 'YXZ';
    // dev builds: expose the player for automation / screenshots
    if (import.meta.env.DEV) (window as unknown as { __player: PlayerState }).__player = s;

    const pick = (): InteractTarget | null => {
      camera.updateMatrixWorld();
      raycaster.setFromCamera(centre, camera);
      return pickTarget(raycaster)?.target ?? null;
    };
    const press = () => {
      if (s.orbit) return;
      const t = pick();
      s.hover = t;
      if (!t) return;
      if (s.held) release();
      s.held = t;
      t.onPress?.();
    };
    const release = () => {
      const t = s.held;
      s.held = null;
      t?.onRelease?.();
    };
    const requestLock = () => {
      try {
        const r = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (r && typeof r.catch === 'function') r.catch(() => undefined);
      } catch {
        /* pointer lock unavailable (headless, iframe...) */
      }
    };
    const wsTarget = () => wsTargetRegion(canvas);
    const fitWs = (ws: WsView, r: Region) => fitWsView(ws, r, camera, scene);
    const faceBay = (bayId: string) => {
      const bay = world.bay(bayId);
      if (!bay) return;
      // orbit the machine from the aisle side, framed in the screen region the workstation windows
      // leave free; the player is put back where they stood when the workstation closes
      s.savedPose ??= { x: s.x, z: s.z, eye: s.eye, yaw: s.yaw, pitch: s.pitch };
      setOrbit(null);
      s.vx = s.vz = 0;
      const homeYaw = WS_HOME.az + bay.placement.rotationY;
      const ws: WsView = {
        bayId,
        centre: { x: 0, y: 0, z: 0 },
        points: [],
        homeYaw,
        yaw: homeYaw,
        pitch: WS_HOME.pitch,
        zoom: 1,
        pan: new THREE.Vector3(),
        curYaw: homeYaw,
        curPitch: WS_HOME.pitch,
        curPan: new THREE.Vector3(),
        fit: 8,
        fitKey: '',
        dist: 8,
        region: wsTarget(),
        reframe: viewState.wsReframe,
        blend: 0,
        fromPos: camera.position.clone(),
        fromQuat: camera.quaternion.clone(),
        drag: null,
      };
      s.ws = ws;
      fitWs(ws, ws.region);
      ws.dist = ws.fit;
      canvas.style.cursor = 'grab';
      viewState.focusBay = bayId;
    };
    const endWs = () => {
      if (!s.ws) return;
      s.ws = null;
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
      canvas.style.cursor = '';
    };
    const setOrbit = (o: Orbit | null) => {
      s.orbit = o;
      viewState.focusBay = o ? (bayAt(world.bays, o.cx, o.cz, 0)?.id ?? null) : null;
      useGame.getState().setOrbiting(!!o);
    };
    const toggleOrbit = () => {
      if (s.orbit) {
        setOrbit(null);
        return;
      }
      const bay = bayAt(world.bays, s.x, s.z, 3);
      if (!bay) {
        useGame.getState().flash('Walk up to a bay to orbit its machine');
        return;
      }
      const fp = BAY_FURNITURE.machineFocus;
      const f = localToWorld(bay.placement, fp.x, fp.z);
      release();
      setOrbit({ cx: f.x, cy: fp.y, cz: f.z, yaw: yawTo(f.x, f.z, s.x, s.z) + Math.PI, pitch: -0.45, dist: 7 });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const g = useGame.getState();
      const justClosed = performance.now() - s.overlayClosedAt < 250;
      if (e.code === 'Escape') {
        if (e.defaultPrevented || isTyping(e.target) || (g.overlay === 'none' && justClosed)) return;
        if (g.overlay !== 'none') {
          // the Esc that released the pointer lock already opened the pause menu
          if (g.overlay === 'pause' && performance.now() - s.lastLockExit < 450) return;
          g.closeOverlay();
        } else {
          // browsers usually swallow this Esc to release the pointer (pointerlockchange then pauses);
          // when it does reach us, pause directly - opening the overlay releases the pointer
          g.openPause();
        }
        return;
      }
      if (e.code === 'Tab') {
        if (g.overlay === 'none') {
          if (justClosed) {
            e.preventDefault();
            return;
          }
          e.preventDefault();
          g.openTablet();
        } else if (g.overlay === 'tablet' && !isTyping(e.target)) {
          e.preventDefault();
          g.closeOverlay();
        }
        return;
      }
      if (g.overlay !== 'none' || isTyping(e.target)) return;
      if (e.code === 'KeyE') {
        if (!e.repeat) press();
      } else if (e.code === 'KeyV') {
        if (!e.repeat) toggleOrbit();
      } else if (MOVE_KEYS.has(e.code)) {
        s.keys.add(e.code);
        if (e.code.startsWith('Arrow')) e.preventDefault();
      } else if (e.key === 'Shift') s.keys.add('Shift');
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyE') release();
      else if (e.key === 'Shift') s.keys.delete('Shift');
      else s.keys.delete(e.code);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (s.ws) {
        // workstation: drag the bay to orbit (right / middle / Shift-drag pans); keep the keyboard focus where it is
        if (e.button > 2) return;
        e.preventDefault();
        s.ws.drag = { pan: e.button !== 0 || e.shiftKey, x: e.clientX, y: e.clientY };
        canvas.style.cursor = 'grabbing';
        return;
      }
      if (e.button !== 0 || useGame.getState().overlay !== 'none') return;
      if (document.pointerLockElement !== canvas) {
        requestLock();
        return;
      }
      press();
    };
    const onMouseUp = (e: MouseEvent) => {
      if (s.ws?.drag) {
        s.ws.drag = null;
        canvas.style.cursor = 'grab';
        return;
      }
      if (e.button === 0) release();
    };
    const onMouseMove = (e: MouseEvent) => {
      const ws = s.ws;
      if (ws?.drag) {
        const dx = e.clientX - ws.drag.x;
        const dy = e.clientY - ws.drag.y;
        ws.drag.x = e.clientX;
        ws.drag.y = e.clientY;
        if (!e.buttons) {
          ws.drag = null;
          canvas.style.cursor = 'grab';
          return;
        }
        if (ws.drag.pan) {
          // move the look-at point in the view plane (about one pixel of the machine per pixel)
          const h = canvas.clientHeight || window.innerHeight;
          const k = (2 * ws.dist * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / h;
          tmp.right.setFromMatrixColumn(camera.matrixWorld, 0);
          tmp.up.setFromMatrixColumn(camera.matrixWorld, 1);
          ws.pan.addScaledVector(tmp.right, -dx * k).addScaledVector(tmp.up, dy * k);
          if (ws.pan.length() > 5) ws.pan.setLength(5);
          ws.pan.y = Math.max(-ws.centre.y, ws.pan.y);
        } else {
          const k = 0.006 * useGame.getState().settings.mouseSensitivity;
          ws.yaw -= dx * k;
          ws.pitch = Math.min(-0.03, Math.max(-1.35, ws.pitch - dy * k));
        }
        return;
      }
      if (document.pointerLockElement !== canvas || useGame.getState().overlay !== 'none') return;
      // some browsers emit one huge jump right after locking: ignore implausible deltas
      if (Math.abs(e.movementX) > 350 || Math.abs(e.movementY) > 350) return;
      const k = LOOK * useGame.getState().settings.mouseSensitivity;
      if (s.orbit) {
        s.orbit.yaw -= e.movementX * k;
        s.orbit.pitch = Math.min(-0.05, Math.max(-1.4, s.orbit.pitch - e.movementY * k));
        return;
      }
      s.yaw -= e.movementX * k;
      s.pitch = Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, s.pitch - e.movementY * k));
    };
    const onWheel = (e: WheelEvent) => {
      if (s.ws) s.ws.zoom = Math.min(2.5, Math.max(0.3, s.ws.zoom * (e.deltaY > 0 ? 1.12 : 1 / 1.12)));
      else if (s.orbit) s.orbit.dist = Math.min(14, Math.max(2.5, s.orbit.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
    };
    const onDblClick = () => {
      if (s.ws) resetWsView(s.ws);
    };
    const onContextMenu = (e: MouseEvent) => {
      if (s.ws) e.preventDefault();
    };
    const onLockChange = () => {
      const locked = document.pointerLockElement === canvas;
      const g = useGame.getState();
      g.setLocked(locked);
      if (!locked) {
        s.lastLockExit = performance.now();
        release();
        s.keys.clear();
        if (g.overlay === 'none') g.openPause();
      }
    };
    const onBlur = () => {
      release();
      s.keys.clear();
    };

    const unsub = useGame.subscribe((g, prev) => {
      if (g.overlay === prev.overlay && g.workstationBay === prev.workstationBay) return;
      if (g.overlay !== 'none') {
        release();
        s.keys.clear();
        s.hover = null;
        if (document.pointerLockElement === canvas) document.exitPointerLock();
        if (g.overlay === 'workstation' && g.workstationBay && (g.workstationBay !== prev.workstationBay || prev.overlay !== 'workstation' || !s.ws))
          faceBay(g.workstationBay);
      } else if (prev.overlay !== 'none') {
        s.overlayClosedAt = performance.now();
        endWs();
        if (s.savedPose) {
          Object.assign(s, s.savedPose);
          s.savedPose = null;
          if (!s.orbit) viewState.focusBay = null;
        }
        // closing an overlay from a click: take the pointer back (fails quietly without a user gesture)
        requestLock();
      }
    });
    // an overlay opened before the player mounted (e.g. ?ws=bay2)
    const g0 = useGame.getState();
    if (g0.overlay === 'workstation' && g0.workstationBay) faceBay(g0.workstationBay);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    document.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('wheel', onWheel, { passive: true });
    canvas.addEventListener('dblclick', onDblClick);
    canvas.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('pointerlockchange', onLockChange);
    window.addEventListener('blur', onBlur);
    return () => {
      endWs();
      unsub();
      release();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDblClick);
      canvas.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('pointerlockchange', onLockChange);
      window.removeEventListener('blur', onBlur);
    };
  }, [camera, gl, scene, raycaster, centre, tmp]);

  useFrame((_, rawDt) => {
    const s = st.current;
    const dt = Math.min(rawDt, 0.1);
    const g = useGame.getState();
    const active = g.overlay === 'none';

    // ---- movement
    if (active && !s.orbit) {
      const k = s.keys;
      let fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
      let str = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
      const len = Math.hypot(fwd, str);
      if (len > 0) {
        fwd /= len;
        str /= len;
      }
      const speed = k.has('Shift') ? PLAYER.run : PLAYER.walk;
      const sin = Math.sin(s.yaw);
      const cos = Math.cos(s.yaw);
      const tx = (-sin * fwd + cos * str) * speed;
      const tz = (-cos * fwd - sin * str) * speed;
      const a = 1 - Math.exp(-dt * 12);
      s.vx += (tx - s.vx) * a;
      s.vz += (tz - s.vz) * a;
    } else {
      s.vx = s.vz = 0;
    }
    const dist = Math.hypot(s.vx, s.vz) * dt;
    if (dist > 1e-5) {
      const n = Math.max(1, Math.ceil(dist / 0.12));
      for (let i = 0; i < n; i++) {
        const r = resolveCircle(s.x + (s.vx * dt) / n, s.z + (s.vz * dt) / n, PLAYER.radius, colliders, BUILDING_RECT);
        s.x = r.x;
        s.z = r.z;
      }
    }

    playerPose.x = s.x;
    playerPose.z = s.z;

    // ---- camera
    if (camera.fov !== g.settings.fov) {
      camera.fov = g.settings.fov;
      camera.updateProjectionMatrix();
    }
    if (s.ws) {
      updateWsCamera(s.ws, dt);
    } else if (s.orbit) {
      const o = s.orbit;
      // stay inside the building and under the roof trusses
      const e = orbitEye(o, BUILDING_RECT, CEILING.trussBottom - 0.5);
      camera.position.set(e.x, e.y, e.z);
      camera.lookAt(o.cx, o.cy, o.cz);
    } else {
      camera.position.set(s.x, s.eye, s.z);
      camera.rotation.set(s.pitch, s.yaw, 0, 'YXZ');
    }

    // ---- interaction prompt (throttled raycast from the screen centre)
    s.pickT -= dt;
    if (active && !s.orbit) {
      if (s.pickT <= 0) {
        s.pickT = PICK_INTERVAL;
        camera.updateMatrixWorld();
        raycaster.setFromCamera(centre, camera);
        s.hover = pickTarget(raycaster)?.target ?? null;
        const shown = s.held ?? s.hover;
        g.setPrompt(shown ? shown.label : null);
      }
      s.wasActive = true;
    } else if (s.wasActive) {
      s.wasActive = false;
      s.hover = null;
      g.setPrompt(null);
    }

    // ---- near bay
    s.nearT -= dt;
    if (s.nearT <= 0) {
      s.nearT = NEAR_INTERVAL;
      const px = s.orbit ? s.orbit.cx : s.x;
      const pz = s.orbit ? s.orbit.cz : s.z;
      g.setNearBay(bayAt(world.bays, px, pz, 1)?.id ?? null);
    }
  });

  /** Place the workstation camera: smoothed orbit around the machine, framed in the (smoothed) free region. */
  function updateWsCamera(ws: WsView, dt: number) {
    const canvas = gl.domElement;
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    if (viewState.wsReframe !== ws.reframe) {
      ws.reframe = viewState.wsReframe;
      resetWsView(ws);
    }
    const target = wsTargetRegion(canvas);
    // a new free region, window size or FOV: fit the machine again (the zoom factor is kept)
    if (ws.fitKey !== `${regionKey(target)}|${camera.fov}|${camera.aspect.toFixed(4)}`) fitWsView(ws, target, camera, scene);
    const a = 1 - Math.exp(-dt * 6);
    ws.region = sameRegion(ws.region, target) ? target : lerpRegion(ws.region, target, a);
    ws.dist += (ws.fit * ws.zoom - ws.dist) * a;
    const b = 1 - Math.exp(-dt * 14);
    ws.curYaw += (ws.yaw - ws.curYaw) * b;
    ws.curPitch += (ws.pitch - ws.curPitch) * b;
    ws.curPan.lerp(ws.pan, b);
    const c = { x: ws.centre.x + ws.curPan.x, y: ws.centre.y + ws.curPan.y, z: ws.centre.z + ws.curPan.z };
    const e = wsOrbitEye(c, ws.curYaw, ws.curPitch, ws.dist, BUILDING_RECT, WS_MAX_EYE);
    camera.position.set(e.x, e.y, e.z);
    camera.lookAt(c.x, c.y, c.z);
    let region = ws.region;
    if (ws.blend < 1) {
      // glide from where the player stood into the workstation view
      ws.blend = Math.min(1, ws.blend + dt / 0.7);
      const k = smoothstep(ws.blend);
      tmp.pos.copy(camera.position);
      tmp.quat.copy(camera.quaternion);
      camera.position.lerpVectors(ws.fromPos, tmp.pos, k);
      camera.quaternion.slerpQuaternions(ws.fromQuat, tmp.quat, k);
      region = lerpRegion(FULL_REGION, region, k);
    }
    applyRegionView(camera, width, height, region);
    camera.updateProjectionMatrix();
  }

  return null;
}
