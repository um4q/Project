/**
 * Display names for machine stats keys (HUD, tablet): `ringsInChute` ->
 * "rings in chute", `flow_Lpm` -> "flow" with unit "L/min", `m1_rpm` -> "M1" / "rpm".
 */
const UNITS: Record<string, string> = {
  pct: '%',
  c: '°C',
  l: 'L',
  lpm: 'L/min',
  kpa: 'kPa',
  m: 'm',
  mm: 'mm',
  rpm: 'rpm',
  s: 's',
};
/** Short words shown in capitals */
const UPPER = /^(ns|ew|m\d+|pv|sp|io)$/i;

export function statLabel(key: string): { name: string; unit: string } {
  // a unit is the last underscore-separated part (flow_Lpm, pressure_kPa, level_m)
  const parts = key.split('_').filter(Boolean);
  let unit = '';
  if (parts.length > 1) {
    const u = UNITS[parts[parts.length - 1].toLowerCase()];
    if (u) {
      unit = u;
      parts.pop();
    }
  }
  const words = parts.flatMap((p) => p.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(' '));
  const name = words.map((w) => (UPPER.test(w) ? w.toUpperCase() : w.toLowerCase())).join(' ');
  return { name, unit };
}

/** A stat value for display: integers as they are, others with 2 decimals below 10, else 1. */
export function statValue(v: number): string {
  if (!Number.isFinite(v)) return '-';
  return Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) < 10 ? 2 : 1);
}
