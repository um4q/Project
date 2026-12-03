/**
 * Scene simulation contracts. The simulation is headless and deterministic:
 * machines advance in fixed 5 ms steps and talk to their bay's controller only
 * through FieldIO (the field side of the local I/O rack).
 */
import type { AnalogRange, ModuleDef, ProjectDef, RoutineDef, RungDef, TagDef } from '../plc';

export type MachineKind = 'bytronic' | 'traffic' | 'batchTank' | 'inkRun' | 'threeMotor' | 'flowSkid';

/**
 * Field side of the bay's rack, as a machine sees it. Points are wired to the
 * slots its rack layout names (standard rack: inputs Local:1, outputs Local:2,
 * analog in Local:5, analog out Local:6).
 */
export interface FieldIO {
  /** Digital output Local:<do>:O.Data.<point> as driven by the controller (false unless in Run, or forced) */
  getOutput(point: number): boolean;
  /** Drive digital input Local:<di>:I.Data.<point> */
  setInput(point: number, on: boolean): void;
  /** Current state of a digital input as last driven (field value) */
  getInput(point: number): boolean;
  /** Drive analog input channel <ch> of the analog input slot in engineering units (converted to V/mA, see RackLayout.deviceScaling) */
  setAnalogIn(ch: number, eng: number): void;
  /** Analog output channel <ch> of the analog output slot, converted back to engineering units */
  getAnalogOut(ch: number): number;
}

export interface DigitalPoint {
  point: number;
  /** Tag name created as an alias in the starter project, e.g. 'Chain_Peg_Detect' */
  tag: string;
  description: string;
}

export interface AnalogPoint {
  channel: number;
  tag: string;
  description: string;
  range: AnalogRange;
  lowEng: number;
  highEng: number;
  units: string;
}

/** The machine's I/O list (the work order's I/O sheet). Slots: see RackLayout.slots. */
export interface MachineIODef {
  /** Local:<di>:I.Data.x */
  inputs: DigitalPoint[];
  /** Local:<do>:O.Data.x */
  outputs: DigitalPoint[];
  /** Local:<ai>:I.ChNData */
  analogIn?: AnalogPoint[];
  /** Local:<ao>:O.ChNData */
  analogOut?: AnalogPoint[];
}

/** Slots of a rack that carry the machine's digital inputs / outputs and analog inputs / outputs. */
export interface RackSlots {
  di: number;
  do: number;
  ai?: number;
  ao?: number;
}

/**
 * The bay's controller and local rack, and where the machine is wired into it.
 * Machines without one use the standard 7-slot rack (src/sim/rack.ts).
 */
export interface RackLayout {
  /** Controller name and catalog of a starter project */
  controller: { name: string; catalog: string };
  /**
   * The modules as installed. Starter projects get a copy, with the analog
   * channels of the machine's analog points configured on the analog slots.
   */
  modules: ModuleDef[];
  /** Where the machine's points are wired (a combination module can carry both directions) */
  slots: RackSlots;
  /**
   * Analog field devices put out their own signal (the AnalogPoint's range
   * and engineering span) whatever channel configuration the downloaded
   * project has. Default false: converted with the downloaded module's
   * channel configuration, as the standard rack always has been.
   */
  deviceScaling?: boolean;
}

export type ControlKind = 'momentary' | 'latching' | 'estop' | 'selector' | 'slider';

/** Something the player operates on the bay's control panel. */
export interface PanelControl {
  id: string;
  label: string;
  kind: ControlKind;
  /** Contact type for buttons (E-stops are NC) */
  contact?: 'NO' | 'NC';
  /** Digital input point driven by this control (buttons/selectors) */
  point?: number;
  /** Button cap colour (CSS colour) */
  color?: string;
  /** Slider range */
  min?: number;
  max?: number;
  step?: number;
  units?: string;
  /** Current value: pressed/latched 0|1, selector position, slider value */
  value: number;
}

/** Panel indicator lamp. */
export interface Indicator {
  id: string;
  label: string;
  color: string;
  /** Lamp state, evaluated by the renderer every frame */
  on(io: FieldIO): boolean;
}

export interface Machine {
  /** Fixed-step update. dt in seconds (normally 0.005). Reads outputs and writes inputs through io. */
  step(dt: number, io: FieldIO): void;
  /** Panel controls (pushbuttons, selectors, sliders) */
  readonly controls: PanelControl[];
  /** Operate a control (press: 1 / release: 0; slider: value). E-stop toggles latched on press. */
  setControl(id: string, value: number): void;
  /** Panel lamps */
  readonly indicators: Indicator[];
  /** Active alarms shown on the HUD, e.g. 'Assembly chute jammed' */
  readonly alarms: string[];
  /** Counters for display and acceptance tests, e.g. { assembled: 3, rejected: 1 } */
  readonly stats: Record<string, number>;
  /** Empty the machine, clear jams, reset process values */
  reset(): void;
  /**
   * Drive every input from the plant as it stands, without advancing time.
   * The bay calls it after a download, before the controller's first scan,
   * so the program never sees undriven (all OFF) sensors.
   */
  prime?(io: FieldIO): void;
  /** Machine-specific state read by its 3D view (never mutated by the view) */
  readonly state: unknown;
}

/** A working ladder program for the machine (the sample solution). */
export interface SampleProgram {
  /** Extra controller tags (internal bits, timers, counters...) beyond the I/O aliases */
  tags?: TagDef[];
  /** MainRoutine rungs */
  rungs: RungDef[];
  /** Extra routines (subroutines) in MainProgram */
  routines?: RoutineDef[];
}

export interface MachineDef {
  kind: MachineKind;
  title: string;
  /** One-paragraph description for the tablet / bay sign */
  description: string;
  io: MachineIODef;
  /** Create a fresh machine. `seed` makes any randomness reproducible. */
  create(seed?: number): Machine;
  sample: SampleProgram;
  /** Controller and rack of the bay (default: the standard 7-slot rack) */
  rack?: RackLayout;
  /**
   * Built-in projects that ship with the machine (read-only save files in the
   * Open dialog). The one marked `default` is loaded and run when the bay starts.
   * Without presets the bay offers its sample program as the only built-in.
   */
  presets?: ProjectPreset[];
}

/** A built-in project (read-only save file) that ships with a machine. */
export interface ProjectPreset {
  /** Stable id, also the built-in save file id */
  id: string;
  /** Save file name shown in the Open dialog, e.g. 'BytronicsMc_1' */
  name: string;
  description: string;
  /** A fresh copy of the project */
  project(): ProjectDef;
  /** Loaded and run when the bay starts (at most one per machine) */
  default?: boolean;
}

export type { ProjectDef };
