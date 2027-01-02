import { describe, expect, it } from 'vitest';
import {
  ownEquipmentText,
  PRESET_EQUIPMENT_TEXT_MAX,
  presetEquipmentFromValue,
  presetEquipmentValue,
  splitGymMachines,
} from '@workspace/shared';

describe('preset equipment choice', () => {
  it('reads back what it wrote, for a machine, own text and nothing', () => {
    for (const choice of [
      { machineId: 'm1', text: null },
      { machineId: null, text: 'Red band' },
      { machineId: null, text: 'machine:odd' },
      { machineId: null, text: null },
    ]) {
      expect(presetEquipmentFromValue(presetEquipmentValue(choice))).toEqual(
        choice
      );
    }
  });

  it('shows the machine of an older preset that also holds text', () => {
    expect(presetEquipmentValue({ machineId: 'm1', text: 'Hammer' })).toBe(
      presetEquipmentValue({ machineId: 'm1', text: null })
    );
  });

  it('offers typed text unless it is blank, too long or already listed', () => {
    expect(ownEquipmentText('  Red band ', ['Leg press'])).toBe('Red band');
    expect(ownEquipmentText('   ', [])).toBeNull();
    expect(ownEquipmentText('leg PRESS', ['Leg press'])).toBeNull();
    expect(
      ownEquipmentText('x'.repeat(PRESET_EQUIPMENT_TEXT_MAX + 1), [])
    ).toBeNull();
  });

  it('counts an entry without a kind as a machine', () => {
    const old = { id: 'a' };
    const rack = { id: 'b', kind: 'fixed_weight' };
    expect(
      splitGymMachines<{ id: string; kind?: string }>([old, rack])
    ).toEqual({ machines: [old], fixedWeights: [rack] });
  });
});
