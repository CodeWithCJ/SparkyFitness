import type { MachineWeightStack } from '@workspace/shared';
import { machineStackStepper } from '../../src/utils/focusView';
import { storedWeightInUnit } from '../../src/utils/unitConversions';

// 4, 8 and 12 kg.
const stack: MachineWeightStack = {
  unit: 'kg',
  ranges: [{ from: 4, step: 4, to: 12 }],
  add_ons: [],
};

describe('machineStackStepper (#3990)', () => {
  it('is undefined without a usable stack', () => {
    expect(machineStackStepper(null, 'kg')).toBeUndefined();
  });

  it('steps one position at a time in kg', () => {
    const step = machineStackStepper(stack, 'kg')!;
    expect(step(8, 1)).toBe(12);
    expect(step(12, -1)).toBe(8);
    expect(step(12, 1)).toBeNull();
  });

  it('recognises a position shown rounded in pounds', () => {
    const step = machineStackStepper(stack, 'lbs')!;
    const twelve = storedWeightInUnit(12, 'lbs');
    expect(step(storedWeightInUnit(8, 'lbs'), 1)).toBe(twelve);
    // 12 kg shows as 26.5 lb, which reads back as 12.02 kg: still 12 kg.
    expect(step(twelve, -1)).toBe(storedWeightInUnit(8, 'lbs'));
    expect(step(storedWeightInUnit(8, 'lbs'), -1)).toBe(
      storedWeightInUnit(4, 'lbs')
    );
  });

  it('treats positions that show as the same value as one step', () => {
    // 8, 8.1, 8.13 and 8.23 kg: 8.1 and 8.13 both show as 17.9 lb.
    const close: MachineWeightStack = {
      unit: 'kg',
      ranges: [{ from: 8, step: 4, to: 8 }],
      add_ons: [0.1, 0.13],
    };
    const step = machineStackStepper(close, 'lbs')!;
    const shown = storedWeightInUnit(8.1, 'lbs');
    expect(storedWeightInUnit(8.13, 'lbs')).toBe(shown);
    expect(step(shown, 1)).toBe(storedWeightInUnit(8.23, 'lbs'));
    expect(step(shown, -1)).toBe(storedWeightInUnit(8, 'lbs'));
  });
});
