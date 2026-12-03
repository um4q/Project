/**
 * Labels of field I/O points for the module view and the tablet (pure, no
 * React). A point the project aliases shows that tag; a point the machine is
 * wired to but the project has no tag for shows the device with "(no tag)"
 * (as the 3D station signs print it); only a point nothing is wired to is
 * "spare".
 */
import type { MachineDef, RackLayout } from '../../sim/types';

/** A machine point wired to the bay's rack. */
export interface WiredPoint {
  /** I/O address, e.g. 'Local:1:I.Data.9' */
  address: string;
  /** What is wired to it (the machine's I/O sheet description) */
  device: string;
  /** Tag name of the machine's I/O sheet (the starter project's alias) */
  ioTag: string;
}

const key = (address: string) => address.trim().toLowerCase();

/** The machine's points on the bay's rack, by address (lower case). */
export function wiredPoints(def: Pick<MachineDef, 'io'>, rack: Pick<RackLayout, 'slots'>): Map<string, WiredPoint> {
  const out = new Map<string, WiredPoint>();
  const { di, do: dout, ai, ao } = rack.slots;
  const add = (address: string, device: string, ioTag: string) => {
    if (!out.has(key(address))) out.set(key(address), { address, device, ioTag });
  };
  for (const p of def.io.inputs) add(`Local:${di}:I.Data.${p.point}`, p.description, p.tag);
  for (const p of def.io.outputs) add(`Local:${dout}:O.Data.${p.point}`, p.description, p.tag);
  if (ai !== undefined) for (const a of def.io.analogIn ?? []) add(`Local:${ai}:I.Ch${a.channel}Data`, a.description, a.tag);
  if (ao !== undefined) for (const a of def.io.analogOut ?? []) add(`Local:${ao}:O.Ch${a.channel}Data`, a.description, a.tag);
  return out;
}

export type PointLabel =
  /** The project aliases a tag to the point */
  | { kind: 'tag'; text: string; tag: string; device?: string }
  /** Wired to a device, but the project has no tag for it: "<device> (no tag)" */
  | { kind: 'noTag'; text: string; device: string }
  /** Nothing is wired to the point and the project has no tag for it */
  | { kind: 'spare'; text: 'spare' };

/**
 * Label of the point at `address`: the tag the project aliases to it (see
 * aliasesByAddress), else the wired device marked "(no tag)", else "spare".
 */
export function pointLabel(address: string, aliases: ReadonlyMap<string, string>, wired: ReadonlyMap<string, WiredPoint>): PointLabel {
  const k = key(address);
  const tag = aliases.get(k);
  const w = wired.get(k);
  if (tag) return w ? { kind: 'tag', text: tag, tag, device: w.device } : { kind: 'tag', text: tag, tag };
  if (w) return { kind: 'noTag', text: `${w.device} (no tag)`, device: w.device };
  return { kind: 'spare', text: 'spare' };
}
