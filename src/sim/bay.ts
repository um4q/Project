/**
 * A bay: one machine, its controller and rack (see MachineDef.rack) and the
 * project in the bay's workstation editor.
 */
import { Controller, scaleToEngineering, scaleToSignal, type DownloadResult, type ProjectDef, type VerifyError } from '../plc';
import type { FieldIO, Machine, MachineDef, RackLayout } from './types';
import { rackLayout, rackMismatches, sampleProject, starterProject } from './rack';
import { defaultPreset, findPreset } from './presets';
import { validateProjectShape } from './saves';

/** Fixed physics step in ms. */
export const PHYSICS_STEP_MS = 5;

export interface BayPlacement {
  /** Bay centre on the floor (world x, z) */
  x: number;
  z: number;
  /** Rotation about Y. The bay's local +Z (front, where the panel and laptop are) faces the aisle. */
  rotationY: number;
}

const STORAGE_PREFIX = 'logixsim.bay.';

export class Bay {
  readonly controller = new Controller();
  machine: Machine;
  /** Project open in the workstation editor (may differ from what is downloaded) */
  project: ProjectDef;
  /** True when `project` has edits that are not downloaded yet */
  dirty = false;
  readonly io: FieldIO;
  /** The bay's controller and rack as installed (the hardware the machine is wired to) */
  readonly rack: RackLayout;

  constructor(
    readonly id: string,
    readonly def: MachineDef,
    readonly placement: BayPlacement,
    readonly seed = 1,
  ) {
    this.machine = def.create(seed);
    this.rack = rackLayout(def);
    this.io = fieldIO(this.controller, def, this.rack);
    this.project = defaultPreset(def).project();
  }

  get title(): string {
    return this.def.title;
  }

  /**
   * Where a project does not fit this bay's controller and rack (wrong
   * controller type, or a module the rack does not have in that slot). A
   * download of such a project is refused. Empty when it fits.
   */
  hardwareErrors(project: ProjectDef = this.project): VerifyError[] {
    return rackMismatches(project, this.rack);
  }

  /**
   * Download the editor project, optionally going to Run afterwards. Switches
   * to Program mode first (clearing a fault) like a technician would. A
   * project made for other hardware (see hardwareErrors) is refused before
   * the controller is touched, so it keeps running what it has.
   */
  download(project: ProjectDef = this.project, thenRun = false): DownloadResult {
    const hw = this.hardwareErrors(project);
    if (hw.length) return { ok: false, errors: hw, warnings: [] };
    const c = this.controller;
    if (c.mode === 'FAULTED') c.clearFault();
    if (c.mode === 'RUN') c.setMode('PROGRAM');
    const res = c.download(project);
    if (res.ok) {
      // the sensors are live before the first scan
      this.machine.prime?.(this.io);
      this.project = structuredClone(project);
      this.dirty = false;
      if (thenRun) c.setMode('RUN');
    }
    return res;
  }

  /** Replace the editor project with the working sample program and download + run it. */
  loadSample(run = true): DownloadResult {
    this.project = sampleProject(this.def);
    return this.download(this.project, run);
  }

  /** Replace the editor project with a built-in project (see MachineDef.presets) and download it. */
  loadPreset(id: string, run = true): DownloadResult {
    const preset = findPreset(this.def, id);
    if (!preset) return { ok: false, errors: [{ severity: 'error', message: `No built-in project '${id}' for ${this.def.title}` }], warnings: [] };
    this.project = preset.project();
    return this.download(this.project, run);
  }

  /** Load the machine's default built-in project (what the bay starts with) and download it. */
  loadDefault(run = true): DownloadResult {
    return this.loadPreset(defaultPreset(this.def).id, run);
  }

  /** Replace the editor project with the rack + I/O tags only (empty MainRoutine). */
  loadStarter(): void {
    this.project = starterProject(this.def);
    this.dirty = true;
  }

  /** Update the editor project (marks it dirty). */
  edit(project: ProjectDef): void {
    this.project = project;
    this.dirty = true;
  }

  /** One fixed physics step: controller time, then machine physics. */
  tick(): void {
    this.controller.advance(PHYSICS_STEP_MS);
    this.machine.step(PHYSICS_STEP_MS / 1000, this.io);
  }

  resetMachine(): void {
    this.machine.reset();
  }

  // ---------------------------------------------------------------- persistence (localStorage)

  save(): void {
    try {
      localStorage.setItem(STORAGE_PREFIX + this.id, JSON.stringify(this.project));
    } catch {
      /* storage unavailable */
    }
  }

  /** Load the saved editor project if there is one. Returns true when loaded. */
  restore(): boolean {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + this.id);
      if (!raw) return false;
      const parsed: unknown = JSON.parse(raw);
      // a working copy with a broken shape (old version, hand-edited storage) is ignored, not loaded
      if (validateProjectShape(parsed) !== null) return false;
      this.project = parsed as ProjectDef;
      return true;
    } catch {
      return false;
    }
  }
}

/** The machine's view of the rack: its points on the slots the layout names. */
function fieldIO(controller: Controller, def: MachineDef, rack: RackLayout): FieldIO {
  const io = controller.io;
  const { di, do: dout, ai, ao } = rack.slots;
  const device = rack.deviceScaling === true;
  const inPoint = (ch: number) => def.io.analogIn?.find((a) => a.channel === ch);
  const outPoint = (ch: number) => def.io.analogOut?.find((a) => a.channel === ch);
  return {
    getOutput: (p) => io.getOutput(dout, p),
    setInput: (p, on) => io.setInput(di, p, on),
    getInput: (p) => io.getInput(di, p),
    setAnalogIn: (ch, eng) => {
      if (ai === undefined) return;
      const pt = device ? inPoint(ch) : undefined;
      if (pt) io.setAnalogInput(ai, ch, scaleToSignal(pt, eng).value);
      else io.setAnalogInputEng(ai, ch, eng);
    },
    getAnalogOut: (ch) => {
      if (ao === undefined) return 0;
      const pt = device ? outPoint(ch) : undefined;
      return pt ? scaleToEngineering(pt, io.getAnalogOutput(ao, ch)).value : io.getAnalogOutputEng(ao, ch);
    },
  };
}
