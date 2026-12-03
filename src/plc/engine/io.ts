/**
 * Local I/O chassis: module catalog, module-defined tags (`Local:<slot>:I/O`),
 * the field side the 3D scene reads and writes, analog scaling and I/O forces.
 *
 * The controller copies field -> input tags at the start of every task scan and
 * output tags -> field at the end (synchronous image, as specified).
 */
import type { MemberDef } from '../core/datatypes';
import type { TagDatabase, Tag } from '../core/tags';
import { compileRef, isRefError, type AtomicRef } from '../core/refs';
import { parseTagPath } from '../expr/parser';
import type { Runtime } from '../core/runtime';

export type AnalogRange = '0-10V' | '0-5V' | '1-5V' | '4-20mA' | '-10-10V';

export const ANALOG_RANGES: Record<AnalogRange, { lo: number; hi: number; unit: 'V' | 'mA' }> = {
  '0-10V': { lo: 0, hi: 10, unit: 'V' },
  '0-5V': { lo: 0, hi: 5, unit: 'V' },
  '1-5V': { lo: 1, hi: 5, unit: 'V' },
  '4-20mA': { lo: 4, hi: 20, unit: 'mA' },
  '-10-10V': { lo: -10, hi: 10, unit: 'V' },
};

export interface AnalogChannelConfig {
  range: AnalogRange;
  /** Engineering value at the low end of the signal range */
  lowEng: number;
  /** Engineering value at the high end of the signal range */
  highEng: number;
  /** Engineering units label, e.g. "mm", "°C" */
  units?: string;
}

export interface ModuleDef {
  slot: number;
  catalog: string;
  name?: string;
  description?: string;
  /**
   * Analog channel configuration: the input channels of AI and AIO modules,
   * or the output channels of a plain AO module.
   */
  channels?: AnalogChannelConfig[];
  /** Analog output channel configuration of a combination analog module (AIO). */
  outputChannels?: AnalogChannelConfig[];
}

/**
 * DI / DO / AI / AO: single-function modules. DIO / AIO: combination modules
 * (embedded I/O of compact controllers) with field inputs and outputs on one slot.
 */
export type ModuleKind = 'DI' | 'DO' | 'AI' | 'AO' | 'DIO' | 'AIO';

export interface CatalogEntry {
  catalog: string;
  kind: ModuleKind;
  description: string;
  /** Points (digital) or channels (analog). Combination modules: the larger of inputCount / outputCount. */
  size: number;
  /** Field input points (DI, DIO) or input channels (AI, AIO); 0 for output-only modules */
  inputCount: number;
  /** Field output points (DO, DIO) or output channels (AO, AIO); 0 for input-only modules */
  outputCount: number;
  /** Data type of `Local:<slot>:I` */
  inputType?: string;
  /** Data type of `Local:<slot>:O` */
  outputType?: string;
  /** Embedded in a compact controller (not a separate chassis module) */
  embedded?: boolean;
}

const bool = (name: string, description?: string): MemberDef => ({ name, dataType: 'BOOL', description, readOnly: true });
const dint = (name: string, description?: string): MemberDef => ({ name, dataType: 'DINT', description });
const real = (name: string, description?: string): MemberDef => ({ name, dataType: 'REAL', description });

export const MODULE_CATALOG: CatalogEntry[] = [
  { catalog: 'LX-IQ16', kind: 'DI', description: '16-point 24 V DC input', size: 16, inputCount: 16, outputCount: 0, inputType: 'LX:IQ16:I:0' },
  { catalog: 'LX-OB16', kind: 'DO', description: '16-point 24 V DC source output', size: 16, inputCount: 0, outputCount: 16, inputType: 'LX:OB16:I:0', outputType: 'LX:OB16:O:0' },
  { catalog: 'LX-IF4', kind: 'AI', description: '4-channel analog input (V / mA)', size: 4, inputCount: 4, outputCount: 0, inputType: 'LX:IF4:I:0' },
  { catalog: 'LX-OF2', kind: 'AO', description: '2-channel analog output (V / mA)', size: 2, inputCount: 0, outputCount: 2, inputType: 'LX:OF2:I:0', outputType: 'LX:OF2:O:0' },
  {
    catalog: 'LX-E16DIO',
    kind: 'DIO',
    description: 'Embedded 16 DC inputs / 16 DC outputs',
    size: 16,
    inputCount: 16,
    outputCount: 16,
    inputType: 'LX:E16DIO:I:0',
    outputType: 'LX:E16DIO:O:0',
    embedded: true,
  },
  {
    catalog: 'LX-E4AI2AO',
    kind: 'AIO',
    description: 'Embedded 4 analog inputs / 2 analog outputs',
    size: 4,
    inputCount: 4,
    outputCount: 2,
    inputType: 'LX:E4AI2AO:I:0',
    outputType: 'LX:E4AI2AO:O:0',
    embedded: true,
  },
];

export function catalogEntry(catalog: string): CatalogEntry | undefined {
  return MODULE_CATALOG.find((c) => c.catalog.toLowerCase() === catalog.toLowerCase());
}

/** Module has digital field inputs (`Local:s:I.Data`): DI, DIO. */
export function hasDigitalInputs(kind: ModuleKind): boolean {
  return kind === 'DI' || kind === 'DIO';
}

/** Module has digital field outputs (`Local:s:O.Data`): DO, DIO. */
export function hasDigitalOutputs(kind: ModuleKind): boolean {
  return kind === 'DO' || kind === 'DIO';
}

/** Module has analog input channels (`Local:s:I.ChNData`): AI, AIO. */
export function hasAnalogInputs(kind: ModuleKind): boolean {
  return kind === 'AI' || kind === 'AIO';
}

/** Module has analog output channels (`Local:s:O.ChNData`): AO, AIO. */
export function hasAnalogOutputs(kind: ModuleKind): boolean {
  return kind === 'AO' || kind === 'AIO';
}

/** Digital module: DI, DO, DIO. */
export function isDigitalModule(kind: ModuleKind): boolean {
  return kind === 'DI' || kind === 'DO' || kind === 'DIO';
}

/** Analog module: AI, AO, AIO. */
export function isAnalogModule(kind: ModuleKind): boolean {
  return kind === 'AI' || kind === 'AO' || kind === 'AIO';
}

/** Combination module (inputs and outputs on one slot): DIO, AIO. */
export function isComboModule(kind: ModuleKind): boolean {
  return kind === 'DIO' || kind === 'AIO';
}

/** One field point or channel of a module, with its tag path (for module views). */
export interface ModulePoint {
  /** 'in': driven by the field; 'out': driven by the controller */
  dir: 'in' | 'out';
  signal: 'digital' | 'analog';
  /** Point (digital) or channel (analog) number */
  index: number;
  /** Tag path, e.g. `Local:1:I.Data.3` or `Local:2:O.Ch0Data` */
  path: string;
}

/** Field points / channels of a module in a slot: inputs first, then outputs. */
export function modulePoints(slot: number, catalog: string | CatalogEntry): ModulePoint[] {
  const entry = typeof catalog === 'string' ? catalogEntry(catalog) : catalog;
  if (!entry) return [];
  const pts: ModulePoint[] = [];
  const add = (dir: 'in' | 'out', signal: 'digital' | 'analog', n: number) => {
    for (let i = 0; i < n; i++) {
      const conn = dir === 'in' ? 'I' : 'O';
      pts.push({ dir, signal, index: i, path: signal === 'digital' ? `Local:${slot}:${conn}.Data.${i}` : `Local:${slot}:${conn}.Ch${i}Data` });
    }
  };
  if (hasDigitalInputs(entry.kind)) add('in', 'digital', entry.inputCount);
  if (hasAnalogInputs(entry.kind)) add('in', 'analog', entry.inputCount);
  if (hasDigitalOutputs(entry.kind)) add('out', 'digital', entry.outputCount);
  if (hasAnalogOutputs(entry.kind)) add('out', 'analog', entry.outputCount);
  return pts;
}

/** Input image of a 16-point DC input (LX-IQ16, and the input side of LX-E16DIO). */
const digitalInputMembers = (): MemberDef[] => [dint('Fault', 'Module fault word'), dint('Data', 'Input data (bits 0-15)')];
/** Output image of a 16-point DC output (LX-OB16, and the output side of LX-E16DIO). */
const digitalOutputMembers = (): MemberDef[] => [dint('Data', 'Output data (bits 0-15)')];

/** Input image of a 4-channel analog input (LX-IF4, and the input side of LX-E4AI2AO). */
function analogInputMembers(n: number): MemberDef[] {
  const m: MemberDef[] = [dint('Fault', 'Module fault word')];
  for (let c = 0; c < n; c++) m.push(real(`Ch${c}Data`, `Channel ${c} value (engineering units)`));
  for (let c = 0; c < n; c++) m.push(bool(`Ch${c}Underrange`, `Channel ${c} under range`), bool(`Ch${c}Overrange`, `Channel ${c} over range`));
  return m;
}

/** Output image of an analog output (LX-OF2, and the output side of LX-E4AI2AO). */
function analogOutputMembers(n: number): MemberDef[] {
  return Array.from({ length: n }, (_, c) => real(`Ch${c}Data`, `Channel ${c} value (engineering units)`));
}

function moduleTypeMembers(typeName: string): MemberDef[] {
  switch (typeName) {
    case 'LX:IQ16:I:0':
    case 'LX:E16DIO:I:0':
      return digitalInputMembers();
    case 'LX:OB16:I:0':
      return [dint('Fault', 'Module fault word'), dint('Data', 'Output readback (bits 0-15)')];
    case 'LX:OB16:O:0':
    case 'LX:E16DIO:O:0':
      return digitalOutputMembers();
    case 'LX:IF4:I:0':
      return analogInputMembers(4);
    case 'LX:E4AI2AO:I:0': {
      // LX-IF4 layout for the 4 inputs, then the clamp flags of the 2 outputs
      const m = analogInputMembers(4);
      for (let c = 0; c < 2; c++) m.push(bool(`OutCh${c}Underrange`, `Output channel ${c} clamped low`), bool(`OutCh${c}Overrange`, `Output channel ${c} clamped high`));
      return m;
    }
    case 'LX:OF2:I:0': {
      const m: MemberDef[] = [dint('Fault', 'Module fault word')];
      for (let c = 0; c < 2; c++) m.push(bool(`Ch${c}Underrange`, `Channel ${c} clamped low`), bool(`Ch${c}Overrange`, `Channel ${c} clamped high`));
      return m;
    }
    case 'LX:OF2:O:0':
    case 'LX:E4AI2AO:O:0':
      return analogOutputMembers(2);
  }
  throw new Error(`Unknown module type ${typeName}`);
}

/** Input-image member holding the clamp flag of analog output channel `ch` (AO: `ChNUnderrange`, AIO: `OutChNUnderrange`). */
export function analogOutputFlagMember(kind: ModuleKind, ch: number, flag: 'Underrange' | 'Overrange'): string {
  return kind === 'AIO' ? `OutCh${ch}${flag}` : `Ch${ch}${flag}`;
}

const defaultChannel = (): AnalogChannelConfig => ({ range: '0-10V', lowEng: 0, highEng: 10 });

/**
 * Defaults for `ModuleDef.channels`: the input channels of AI / AIO modules,
 * the output channels of a plain AO module, nothing for digital modules.
 */
export function defaultChannels(entry: CatalogEntry): AnalogChannelConfig[] {
  if (entry.kind === 'AI' || entry.kind === 'AIO') return Array.from({ length: entry.inputCount }, defaultChannel);
  if (entry.kind === 'AO') return Array.from({ length: entry.outputCount }, defaultChannel);
  return [];
}

/** Defaults for the analog output channels of AO and AIO modules (0-10 V = 0..10). */
export function defaultOutputChannels(entry: CatalogEntry): AnalogChannelConfig[] {
  return hasAnalogOutputs(entry.kind) ? Array.from({ length: entry.outputCount }, defaultChannel) : [];
}

/** Field-side state of one slot (what the 3D scene sees). */
export interface FieldSlot {
  catalog: string;
  /** Digital input bits driven by the scene */
  inputs: number;
  /** Digital output bits driven by the controller */
  outputs: number;
  /** Analog input signals (V or mA) driven by the scene */
  analogIn: number[];
  /** Analog output signals (V or mA) driven by the controller */
  analogOut: number[];
}

export interface ForceEntry {
  /** Canonical tag path, e.g. `Local:1:I.Data.3` */
  path: string;
  value: number;
}

interface BoundModule {
  def: ModuleDef;
  entry: CatalogEntry;
  field: FieldSlot;
  /** Analog input channel configuration (AI, AIO) */
  inChannels: AnalogChannelConfig[];
  /** Analog output channel configuration (AO, AIO) */
  outChannels: AnalogChannelConfig[];
  inTag: Tag | null;
  outTag: Tag | null;
}

/** Bit mask of the first `n` points. */
const pointMask = (n: number): number => (n >= 32 ? -1 : (1 << n) - 1);

/** Merge a module's channel configuration over the defaults. */
const mergeChannels = (defaults: AnalogChannelConfig[], cfg: AnalogChannelConfig[] | undefined): AnalogChannelConfig[] =>
  defaults.map((d, i) => ({ ...d, ...(cfg?.[i] ?? {}) }));

interface BoundForce extends ForceEntry {
  ref: AtomicRef;
  connection: 'I' | 'O';
}

export interface ModuleProblem {
  slot: number;
  message: string;
}

export function scaleToEngineering(cfg: AnalogChannelConfig, signal: number): { value: number; under: boolean; over: boolean } {
  const r = ANALOG_RANGES[cfg.range];
  const under = signal < r.lo;
  const over = signal > r.hi;
  const s = Math.min(r.hi, Math.max(r.lo, signal));
  const value = cfg.lowEng + ((s - r.lo) * (cfg.highEng - cfg.lowEng)) / (r.hi - r.lo);
  return { value, under, over };
}

export function scaleToSignal(cfg: AnalogChannelConfig, eng: number): { value: number; under: boolean; over: boolean } {
  const r = ANALOG_RANGES[cfg.range];
  const span = cfg.highEng - cfg.lowEng;
  const sig = span === 0 ? r.lo : r.lo + ((eng - cfg.lowEng) * (r.hi - r.lo)) / span;
  const under = sig < r.lo;
  const over = sig > r.hi;
  return { value: Math.min(r.hi, Math.max(r.lo, sig)), under, over };
}

export class IOSystem {
  private modules: BoundModule[] = [];
  /** Field state by slot; survives re-download when the catalog is unchanged */
  private field = new Map<number, FieldSlot>();
  private forces: BoundForce[] = [];
  private forceDefs: ForceEntry[] = [];
  forcesEnabled = false;
  private db: TagDatabase | null = null;
  private rt: Runtime | null = null;

  /**
   * Create module tags in `db` for the given modules. Problems are returned
   * (duplicate slot, unknown catalog...). Call before compiling logic.
   */
  static createModuleTags(db: TagDatabase, modules: ModuleDef[]): ModuleProblem[] {
    const problems: ModuleProblem[] = [];
    const used = new Set<number>();
    for (const m of modules) {
      const entry = catalogEntry(m.catalog);
      if (!Number.isInteger(m.slot) || m.slot < 1 || m.slot > 30) {
        problems.push({ slot: m.slot, message: `Slot ${m.slot} is invalid (1..30; slot 0 is the controller)` });
        continue;
      }
      if (used.has(m.slot)) {
        problems.push({ slot: m.slot, message: `Slot ${m.slot} is used by more than one module` });
        continue;
      }
      used.add(m.slot);
      if (!entry) {
        problems.push({ slot: m.slot, message: `Unknown module catalog number '${m.catalog}'` });
        continue;
      }
      const tagProblems: { message: string }[] = [];
      for (const [conn, typeName] of [
        ['I', entry.inputType],
        ['O', entry.outputType],
      ] as const) {
        if (!typeName) continue;
        db.types.defineModuleType(typeName, moduleTypeMembers(typeName), `${entry.catalog} ${conn === 'I' ? 'input' : 'output'} data`);
        db.createTag(
          db.controller,
          { name: `Local:${m.slot}:${conn}`, dataType: typeName, description: m.description ?? `${entry.catalog} ${entry.description}` },
          tagProblems as any,
          { slot: m.slot, connection: conn, catalog: entry.catalog },
        );
      }
      for (const p of tagProblems) problems.push({ slot: m.slot, message: p.message });
      const checkChannels = (list: AnalogChannelConfig[], max: number, what: string, label: string) => {
        if (list.length > max) problems.push({ slot: m.slot, message: `${entry.catalog} has only ${max} ${what}` });
        list.forEach((c, i) => {
          if (!c || !ANALOG_RANGES[c.range]) problems.push({ slot: m.slot, message: `${label} ${i}: unknown range '${c?.range}'` });
          if (!c || !Number.isFinite(c.lowEng) || !Number.isFinite(c.highEng) || c.lowEng === c.highEng)
            problems.push({ slot: m.slot, message: `${label} ${i}: low and high engineering values must be different numbers` });
        });
      };
      if (m.channels && (entry.kind === 'AI' || entry.kind === 'AO')) checkChannels(m.channels, entry.size, 'channels', 'Channel');
      if (m.channels && entry.kind === 'AIO') checkChannels(m.channels, entry.inputCount, 'analog input channels', 'Input channel');
      if (m.outputChannels?.length) {
        if (entry.kind === 'AIO') checkChannels(m.outputChannels, entry.outputCount, 'analog output channels', 'Output channel');
        else
          problems.push({
            slot: m.slot,
            message:
              entry.kind === 'AO'
                ? `${entry.catalog}: configure the output channels in 'channels' (outputChannels is for combination analog modules)`
                : `${entry.catalog} has no analog outputs to configure`,
          });
      }
    }
    return problems;
  }

  /** Bind to a (new) tag database after download. Field state is kept per slot when the catalog matches. */
  bind(db: TagDatabase, modules: ModuleDef[], rt: Runtime): void {
    this.db = db;
    this.rt = rt;
    this.modules = [];
    const nextField = new Map<number, FieldSlot>();
    for (const def of modules) {
      const entry = catalogEntry(def.catalog);
      if (!entry) continue;
      let field = this.field.get(def.slot);
      if (!field || field.catalog !== entry.catalog) {
        field = {
          catalog: entry.catalog,
          inputs: 0,
          outputs: 0,
          analogIn: hasAnalogInputs(entry.kind) ? new Array(entry.inputCount).fill(0) : [],
          analogOut: hasAnalogOutputs(entry.kind) ? new Array(entry.outputCount).fill(0) : [],
        };
      }
      nextField.set(def.slot, field);
      const inChannels = hasAnalogInputs(entry.kind) ? mergeChannels(defaultChannels(entry), def.channels) : [];
      const outChannels =
        entry.kind === 'AO' ? mergeChannels(defaultOutputChannels(entry), def.channels) : entry.kind === 'AIO' ? mergeChannels(defaultOutputChannels(entry), def.outputChannels) : [];
      this.modules.push({
        def,
        entry,
        field,
        inChannels,
        outChannels,
        inTag: db.controller.own(`Local:${def.slot}:I`) ?? null,
        outTag: db.controller.own(`Local:${def.slot}:O`) ?? null,
      });
    }
    this.field = nextField;
    this.rebindForces();
  }

  // ---------------------------------------------------------------- field API (scene side)

  slot(slot: number): FieldSlot | undefined {
    return this.field.get(slot);
  }

  /**
   * Field slot if `point` is a valid digital point of its module in that
   * direction (inputs: DI / DIO, outputs: DO / DIO).
   */
  private point(slot: number, point: number, dir: 'in' | 'out'): FieldSlot | undefined {
    const f = this.field.get(slot);
    const e = f && catalogEntry(f.catalog);
    if (!f || !e || !Number.isInteger(point) || point < 0) return undefined;
    const n = dir === 'in' ? (hasDigitalInputs(e.kind) ? e.inputCount : 0) : hasDigitalOutputs(e.kind) ? e.outputCount : 0;
    return point < n ? f : undefined;
  }

  private bound(slot: number): BoundModule | undefined {
    return this.modules.find((x) => x.def.slot === slot);
  }

  /** Drive a digital field input (DI and DIO modules). */
  setInput(slot: number, point: number, on: boolean): void {
    const f = this.point(slot, point, 'in');
    if (!f) return;
    f.inputs = on ? f.inputs | (1 << point) : f.inputs & ~(1 << point);
  }

  getInput(slot: number, point: number): boolean {
    const f = this.point(slot, point, 'in');
    return !!f && ((f.inputs >>> point) & 1) === 1;
  }

  setInputWord(slot: number, word: number): void {
    const f = this.field.get(slot);
    if (f) f.inputs = word | 0;
  }

  /** Field state of a digital output (DO and DIO modules). */
  getOutput(slot: number, point: number): boolean {
    const f = this.point(slot, point, 'out');
    return !!f && ((f.outputs >>> point) & 1) === 1;
  }

  getOutputWord(slot: number): number {
    return this.field.get(slot)?.outputs ?? 0;
  }

  /** Set an analog input signal in volts / mA (AI and AIO modules). */
  setAnalogInput(slot: number, ch: number, signal: number): void {
    const f = this.field.get(slot);
    if (f && ch >= 0 && ch < f.analogIn.length) f.analogIn[ch] = signal;
  }

  /** Set an analog input by engineering value (converted to signal with the input channel config). */
  setAnalogInputEng(slot: number, ch: number, eng: number): void {
    const cfg = this.inputChannelConfig(slot, ch);
    if (!cfg) return;
    this.setAnalogInput(slot, ch, scaleToSignal(cfg, eng).value);
  }

  /** Analog output signal in volts / mA (AO and AIO modules). */
  getAnalogOutput(slot: number, ch: number): number {
    return this.field.get(slot)?.analogOut[ch] ?? 0;
  }

  /** Analog output in engineering units (signal scaled back with the output channel config); 0 if there is no such channel. */
  getAnalogOutputEng(slot: number, ch: number): number {
    const cfg = this.outputChannelConfig(slot, ch);
    return cfg ? scaleToEngineering(cfg, this.getAnalogOutput(slot, ch)).value : 0;
  }

  /**
   * Channel configuration as described by `ModuleDef.channels`: the input
   * channel of AI / AIO modules, the output channel of a plain AO module.
   */
  channelConfig(slot: number, ch: number): AnalogChannelConfig | undefined {
    const m = this.bound(slot);
    if (!m) return undefined;
    return m.entry.kind === 'AO' ? m.outChannels[ch] : m.inChannels[ch];
  }

  /** Analog input channel configuration (AI and AIO modules). */
  inputChannelConfig(slot: number, ch: number): AnalogChannelConfig | undefined {
    return this.bound(slot)?.inChannels[ch];
  }

  /** Analog output channel configuration (AO and AIO modules). For AO this equals `channelConfig`. */
  outputChannelConfig(slot: number, ch: number): AnalogChannelConfig | undefined {
    return this.bound(slot)?.outChannels[ch];
  }

  // ---------------------------------------------------------------- forces

  /** Current force list (canonical paths). */
  listForces(): ForceEntry[] {
    return this.forceDefs.map((f) => ({ ...f }));
  }

  get hasForces(): boolean {
    return this.forceDefs.length > 0;
  }

  /** True when forces are installed and enabled (yellow "I/O Forced"). */
  get forcesActive(): boolean {
    return this.forcesEnabled && this.forces.length > 0;
  }

  /**
   * Force an I/O point. `path` may be an alias (e.g. `Start`) or an I/O path
   * (`Local:1:I.Data.6`). Returns an error message or null.
   */
  addForce(path: string, value: number, program?: string): string | null {
    if (!this.db || !this.rt) return 'Controller has no project';
    const r = this.resolveForce(path, program);
    if (typeof r === 'string') return r;
    this.removeForce(r.canonical);
    this.forceDefs.push({ path: r.canonical, value });
    this.rebindForces();
    return null;
  }

  removeForce(path: string, program?: string): void {
    let canonical = path;
    if (this.db) {
      const r = this.resolveForce(path, program);
      if (typeof r !== 'string') canonical = r.canonical;
    }
    const k = canonical.toLowerCase();
    this.forceDefs = this.forceDefs.filter((f) => f.path.toLowerCase() !== k);
    this.rebindForces();
  }

  clearForces(): void {
    this.forceDefs = [];
    this.forces = [];
  }

  setForces(list: ForceEntry[]): void {
    this.forceDefs = list.map((f) => ({ ...f }));
    this.rebindForces();
  }

  private resolveForce(path: string, program?: string): AtomicRef | string {
    const db = this.db!;
    let scope = db.controller;
    if (program) {
      try {
        scope = db.scope(program);
      } catch (e) {
        return (e as Error).message;
      }
    }
    let p;
    try {
      p = parseTagPath(path);
    } catch (e) {
      return (e as Error).message;
    }
    const r = compileRef(scope, p, path, { rt: this.rt!, compileIndex: () => null });
    if (isRefError(r)) return r.error;
    if (r.kind !== 'atomic' || !r.tag?.module) return `'${path}' is not an I/O point; only module I/O can be forced`;
    if (r.tag.module.connection === 'C') return `'${path}': configuration data cannot be forced`;
    return r;
  }

  private rebindForces(): void {
    this.forces = [];
    if (!this.db) return;
    const keep: ForceEntry[] = [];
    for (const f of this.forceDefs) {
      const r = this.resolveForce(f.path);
      if (typeof r === 'string') continue;
      keep.push(f);
      this.forces.push({ ...f, ref: r, connection: r.tag!.module!.connection as 'I' | 'O' });
    }
    this.forceDefs = keep;
  }

  // ---------------------------------------------------------------- image transfer (controller side)

  /** Copy field inputs into input tags, then apply input (and output) forces. */
  readInputs(): void {
    for (const m of this.modules) {
      const tag = m.inTag;
      if (!tag) continue;
      const v = tag.holder.value as any;
      const kind = m.entry.kind;
      if (hasDigitalInputs(kind)) v.Data = m.field.inputs & pointMask(m.entry.inputCount);
      else if (kind === 'DO') v.Data = m.field.outputs & pointMask(m.entry.outputCount); // output readback
      if (hasAnalogInputs(kind)) {
        for (let c = 0; c < m.entry.inputCount; c++) {
          const s = scaleToEngineering(m.inChannels[c], m.field.analogIn[c] ?? 0);
          v[`Ch${c}Data`] = Math.fround(s.value);
          v[`Ch${c}Underrange`] = s.under ? 1 : 0;
          v[`Ch${c}Overrange`] = s.over ? 1 : 0;
        }
      }
    }
    if (this.forcesEnabled) for (const f of this.forces) f.ref.set(f.value);
  }

  /**
   * Apply output forces, then copy output tags to the field. When the controller
   * is not running, field outputs are de-energized (Program / Faulted).
   */
  writeOutputs(running: boolean): void {
    if (this.forcesEnabled) for (const f of this.forces) if (f.connection === 'O') f.ref.set(f.value);
    for (const m of this.modules) {
      const out = m.outTag?.holder.value as any;
      // Outside Run the field gets the program-mode image (off / low end of range) with output forces on top
      // (forces act regardless of controller mode).
      const kind = m.entry.kind;
      const pm = running ? null : this.programModeImage(m);
      if (hasDigitalOutputs(kind)) {
        m.field.outputs = pm ? pm.bits : out ? out.Data & pointMask(m.entry.outputCount) : 0;
      }
      if (hasAnalogOutputs(kind)) {
        const inV = m.inTag?.holder.value as any;
        for (let c = 0; c < m.entry.outputCount; c++) {
          const eng = pm ? pm.eng[c] : out ? out[`Ch${c}Data`] : m.outChannels[c].lowEng;
          const s = scaleToSignal(m.outChannels[c], eng);
          m.field.analogOut[c] = s.value;
          if (inV) {
            inV[analogOutputFlagMember(kind, c, 'Underrange')] = running && s.under ? 1 : 0;
            inV[analogOutputFlagMember(kind, c, 'Overrange')] = running && s.over ? 1 : 0;
          }
        }
      }
    }
  }

  /** Field image of an output module outside Run: all off / low end of range, then output forces in list order. */
  private programModeImage(m: BoundModule): { bits: number; eng: number[] } {
    let bits = 0;
    const eng = m.outChannels.map((c) => c.lowEng);
    if (this.forcesEnabled && m.outTag) {
      for (const f of this.forces) {
        if (f.connection !== 'O' || f.ref.tag !== m.outTag) continue;
        const member = f.path.slice(f.path.indexOf('.') + 1); // 'Data', 'Data.4', 'Ch0Data'
        const bit = /^Data\.(\d+)$/i.exec(member);
        const ch = /^Ch(\d+)Data$/i.exec(member);
        if (bit) bits = f.value ? bits | (1 << Number(bit[1])) : bits & ~(1 << Number(bit[1]));
        else if (/^Data$/i.test(member)) bits = f.value | 0;
        else if (ch) eng[Number(ch[1])] = f.value;
      }
    }
    return { bits: bits & pointMask(m.entry.outputCount), eng };
  }

  /** Called when outputs must drop immediately (fault / program mode). */
  deenergize(): void {
    this.writeOutputs(false);
  }
}
