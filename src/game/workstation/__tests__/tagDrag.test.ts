import { describe, expect, it } from 'vitest';
import { operandFromTagPath } from '../tagDrag';

describe('operandFromTagPath', () => {
  it('strips the Program: prefix inside that program only', () => {
    expect(operandFromTagPath('Program:Line2.Count.ACC', 'line2')).toBe('Count.ACC');
    expect(operandFromTagPath('Program:Line2.Count', 'MainProgram')).toBe('Program:Line2.Count');
    expect(operandFromTagPath(' Running ', 'MainProgram')).toBe('Running');
  });
});
