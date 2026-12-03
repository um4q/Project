import { describe, it, expect } from 'vitest';
import { statLabel, statValue } from '../statLabel';

describe('machine stat labels (HUD, tablet)', () => {
  it('splits camelCase and snake_case keys and pulls out the unit', () => {
    expect(statLabel('ringsInChute')).toEqual({ name: 'rings in chute', unit: '' });
    expect(statLabel('flow_Lpm')).toEqual({ name: 'flow', unit: 'L/min' });
    expect(statLabel('pressure_kPa')).toEqual({ name: 'pressure', unit: 'kPa' });
    expect(statLabel('temp_C')).toEqual({ name: 'temp', unit: '°C' });
    expect(statLabel('level_pct')).toEqual({ name: 'level', unit: '%' });
    expect(statLabel('last_batch_m')).toEqual({ name: 'last batch', unit: 'm' });
    expect(statLabel('total_L')).toEqual({ name: 'total', unit: 'L' });
  });

  it('keeps short codes in capitals and does not take a lone word for a unit', () => {
    expect(statLabel('m1_rpm')).toEqual({ name: 'M1', unit: 'rpm' });
    expect(statLabel('m2_starts')).toEqual({ name: 'M2 starts', unit: '' });
    expect(statLabel('ns_passed')).toEqual({ name: 'NS passed', unit: '' });
    expect(statLabel('pulses')).toEqual({ name: 'pulses', unit: '' });
    expect(statLabel('m')).toEqual({ name: 'm', unit: '' });
  });

  it('formats values compactly', () => {
    expect(statValue(12)).toBe('12');
    expect(statValue(0.456)).toBe('0.46');
    expect(statValue(26.34)).toBe('26.3');
    expect(statValue(Number.NaN)).toBe('-');
  });
});
