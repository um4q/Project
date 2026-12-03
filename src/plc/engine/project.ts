/**
 * Serializable project model (saved to localStorage / exported as .lsim.json).
 */
import type { TagDef } from '../core/tags';
import type { UDTDef } from '../core/datatypes';
import type { ModuleDef } from './io';

export type RoutineType = 'RLL' | 'ST' | 'SFC' | 'FBD';

export interface RungDef {
  /** Neutral text, e.g. `XIC Start OTE Run ;` */
  text: string;
  comment?: string;
}

export interface RLLRoutineDef {
  name: string;
  type: 'RLL';
  description?: string;
  rungs: RungDef[];
}

export interface STRoutineDef {
  name: string;
  type: 'ST';
  description?: string;
  code: string;
}

/** SFC and FBD bodies are defined by their own stages; kept opaque here. */
export interface SFCRoutineDef {
  name: string;
  type: 'SFC';
  description?: string;
  chart: unknown;
}

export interface FBDRoutineDef {
  name: string;
  type: 'FBD';
  description?: string;
  sheets: unknown;
}

export type RoutineDef = RLLRoutineDef | STRoutineDef | SFCRoutineDef | FBDRoutineDef;

export interface ProgramDef {
  name: string;
  description?: string;
  mainRoutine: string;
  /** Optional fault routine run when an instruction in this program faults */
  faultRoutine?: string;
  inhibited?: boolean;
  tags?: TagDef[];
  routines: RoutineDef[];
}

export interface TaskDef {
  name: string;
  type: 'CONTINUOUS' | 'PERIODIC';
  /** Period in ms (periodic tasks) */
  periodMs?: number;
  /** 1 (highest) .. 15 (lowest); periodic tasks only */
  priority?: number;
  /** Watchdog in ms (default 500) */
  watchdogMs?: number;
  inhibited?: boolean;
  /** Programs in execution order */
  programs: string[];
}

export interface ControllerDef {
  name: string;
  /** Controller catalog, normally one of CONTROLLER_CATALOG (other values are accepted) */
  catalog?: string;
  description?: string;
  /** Continuous task scan period in ms (default 10) */
  scanPeriodMs?: number;
}

export interface ControllerCatalogEntry {
  catalog: string;
  description: string;
  /** I/O built into the controller, in its fixed local slots (compact controllers with embedded I/O) */
  embeddedModules?: { slot: number; catalog: string }[];
}

/** Controller of new projects and of the standard bay rack. */
export const DEFAULT_CONTROLLER_CATALOG = 'LX-C30 Compact Controller';
/** Compact controller with embedded I/O: LX-E16DIO in slot 1, LX-E4AI2AO in slot 2. */
export const EMBEDDED_IO_CONTROLLER_CATALOG = 'LX-C24E Compact Controller';

/** Known controllers. Verify accepts any catalog string; this list is for pickers and display. */
export const CONTROLLER_CATALOG: readonly ControllerCatalogEntry[] = [
  { catalog: DEFAULT_CONTROLLER_CATALOG, description: 'Compact controller with a local I/O chassis' },
  {
    catalog: EMBEDDED_IO_CONTROLLER_CATALOG,
    description: 'Compact controller with embedded I/O: 16 DC inputs / 16 DC outputs and 4 analog inputs / 2 analog outputs',
    embeddedModules: [
      { slot: 1, catalog: 'LX-E16DIO' },
      { slot: 2, catalog: 'LX-E4AI2AO' },
    ],
  },
];

export function controllerCatalogEntry(catalog: string | undefined): ControllerCatalogEntry | undefined {
  if (!catalog) return undefined;
  const k = catalog.toLowerCase();
  return CONTROLLER_CATALOG.find((c) => c.catalog.toLowerCase() === k);
}

// ------------------------------------------------------------------ Add-On Instructions

export type AOIParameterUsage = 'Input' | 'Output' | 'InOut';

/** External access of an AOI parameter or local tag (how HMIs and other clients may reach it). */
export type AOIExternalAccess = 'Read/Write' | 'Read Only' | 'None';

/** Valid AOIExternalAccess values, in display order. */
export const AOI_EXTERNAL_ACCESS: readonly AOIExternalAccess[] = ['Read/Write', 'Read Only', 'None'];

export interface AOIParameterDef {
  name: string;
  dataType: string;
  usage: AOIParameterUsage;
  required?: boolean;
  visible?: boolean;
  externalAccess?: AOIExternalAccess;
  description?: string;
}

export interface AOILocalTagDef {
  name: string;
  dataType: string;
  dims?: number[];
  externalAccess?: AOIExternalAccess;
  description?: string;
}

export type AOIRoutineType = 'FBD' | 'RLL' | 'ST';

export interface AOIRoutineDef {
  name: string;
  type: AOIRoutineType;
  /** Function block chain, one block per line (FBD) */
  blocks?: string[];
  /** Routine text (RLL neutral text or ST) */
  text?: string;
}

/**
 * Add-On Instruction definition. LogixSim stores, verifies, preserves
 * (download / upload) and displays AOI definitions, but does not execute them:
 * calling one in a rung or using one as a tag data type is a verify error.
 */
export interface AOIDef {
  name: string;
  description?: string;
  revision?: string;
  parameters: AOIParameterDef[];
  localTags: AOILocalTagDef[];
  routines: AOIRoutineDef[];
}

export interface ProjectDef {
  schema?: 'logixsim.project';
  version?: number;
  controller: ControllerDef;
  dataTypes?: UDTDef[];
  /** Controller-scope tags */
  tags?: TagDef[];
  /** I/O configuration (local chassis) */
  modules?: ModuleDef[];
  tasks: TaskDef[];
  programs: ProgramDef[];
  /** Program run when a major fault occurs (Controller Fault Handler) */
  faultHandler?: string;
  /** Add-On Instruction definitions (kept and verified, not executed) */
  addOnInstructions?: AOIDef[];
}

export const PROJECT_SCHEMA = 'logixsim.project';
export const PROJECT_VERSION = 1;

/** Minimal empty project with MainTask / MainProgram / MainRoutine. */
export function newProject(name = 'NewController'): ProjectDef {
  return {
    schema: PROJECT_SCHEMA,
    version: PROJECT_VERSION,
    controller: { name, catalog: DEFAULT_CONTROLLER_CATALOG, scanPeriodMs: 10 },
    dataTypes: [],
    tags: [],
    modules: [],
    tasks: [{ name: 'MainTask', type: 'CONTINUOUS', watchdogMs: 500, programs: ['MainProgram'] }],
    programs: [{ name: 'MainProgram', mainRoutine: 'MainRoutine', tags: [], routines: [{ name: 'MainRoutine', type: 'RLL', rungs: [] }] }],
  };
}

/**
 * Convenience builder for tests and samples: a single-program project from
 * ladder rung texts.
 */
export function ladderProject(opts: {
  tags?: TagDef[];
  programTags?: TagDef[];
  rungs: (string | RungDef)[];
  routines?: RoutineDef[];
  modules?: ModuleDef[];
  dataTypes?: UDTDef[];
  addOnInstructions?: AOIDef[];
  scanPeriodMs?: number;
}): ProjectDef {
  const p = newProject('Test');
  p.tags = opts.tags ?? [];
  p.modules = opts.modules ?? [];
  p.dataTypes = opts.dataTypes ?? [];
  if (opts.addOnInstructions) p.addOnInstructions = opts.addOnInstructions;
  if (opts.scanPeriodMs) p.controller.scanPeriodMs = opts.scanPeriodMs;
  const prog = p.programs[0];
  prog.tags = opts.programTags ?? [];
  prog.routines = [
    { name: 'MainRoutine', type: 'RLL', rungs: opts.rungs.map((r) => (typeof r === 'string' ? { text: r } : r)) },
    ...(opts.routines ?? []),
  ];
  return p;
}
