/**
 * A bay: one machine, its controller (standard rack) and the project in the
 * bay's workstation editor.
 */
import { Controller, scaleToEngineering, type DownloadResult, type ProjectDef } from '../plc';
import type { FieldIO, Machine, MachineDef } from './types';
import { SLOT, sampleProject, starterProject } from './rack';
import { defaultPreset, findPreset } from './presets';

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

  constructor(
    readonly id: string,
    readonly def: MachineDef,
    readonly placement: BayPlacement,
    readonly seed = 1,
  ) {
    this.machine = def.create(seed);
    const io = this.controller.io;
    this.io = {
      getOutput: (p) => io.getOutput(SLOT.DO, p),
      setInput: (p, on) => io.setInput(SLOT.DI, p, on),
      getInput: (p) => io.getInput(SLOT.DI, p),
      setAnalogIn: (ch, eng) => io.setAnalogInputEng(SLOT.AI, ch, eng),
      getAnalogOut: (ch) => {
        const cfg = io.channelConfig(SLOT.AO, ch);
        return cfg ? scaleToEngineering(cfg, io.getAnalogOutput(SLOT.AO, ch)).value : 0;
      },
    };
    this.project = defaultPreset(def).project();
  }

  get title(): string {
    return this.def.title;
  }

  /**
   * Download the editor project, optionally going to Run afterwards. Switches
   * to Program mode first (clearing a fault) like a technician would.
   */
  download(project: ProjectDef = this.project, thenRun = false): DownloadResult {
    const c = this.controller;
    if (c.mode === 'FAULTED') c.clearFault();
    if (c.mode === 'RUN') c.setMode('PROGRAM');
    const res = c.download(project);
    if (res.ok) {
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
      this.project = JSON.parse(raw) as ProjectDef;
      return true;
    } catch {
      return false;
    }
  }
}
