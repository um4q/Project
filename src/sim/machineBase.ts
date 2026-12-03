/**
 * Base class for machines: owns panel controls and drives their input points.
 * Subclasses implement update() (physics), reset() and state.
 */
import type { FieldIO, Indicator, Machine, PanelControl } from './types';

export abstract class BaseMachine implements Machine {
  readonly controls: PanelControl[];
  readonly indicators: Indicator[] = [];
  alarms: string[] = [];
  stats: Record<string, number> = {};
  abstract readonly state: unknown;

  constructor(controls: PanelControl[] = []) {
    this.controls = controls;
  }

  control(id: string): PanelControl | undefined {
    return this.controls.find((c) => c.id === id);
  }

  /**
   * momentary: value is the pressed state (1 down / 0 up)
   * latching / estop: a press (value 1) toggles; a release (0) is ignored
   * selector / slider: value is the new position (sliders are clamped)
   */
  setControl(id: string, value: number): void {
    const c = this.control(id);
    if (!c) return;
    switch (c.kind) {
      case 'momentary':
        c.value = value ? 1 : 0;
        break;
      case 'latching':
      case 'estop':
        if (value) c.value = c.value ? 0 : 1;
        break;
      case 'selector':
        c.value = Math.round(value);
        break;
      case 'slider': {
        const lo = c.min ?? 0;
        const hi = c.max ?? 1;
        c.value = Math.min(hi, Math.max(lo, value));
        break;
      }
    }
  }

  /** Drive the input points wired to panel controls. NC contacts open when operated. */
  protected writeControls(io: FieldIO): void {
    for (const c of this.controls) {
      if (c.point === undefined || c.kind === 'slider') continue;
      const operated = c.value !== 0;
      const nc = c.kind === 'estop' || c.contact === 'NC';
      io.setInput(c.point, nc ? !operated : operated);
    }
  }

  step(dt: number, io: FieldIO): void {
    this.writeControls(io);
    this.update(dt, io);
  }

  protected abstract update(dt: number, io: FieldIO): void;
  abstract reset(): void;
}

/** Small deterministic PRNG (mulberry32) for reproducible part mixes. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
