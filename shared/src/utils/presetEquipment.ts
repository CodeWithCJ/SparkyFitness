import { isFixedWeight } from './plateCalculator.ts';

/**
 * The one "Equipment" field of a workout preset's exercise: a gym machine or
 * a set of fixed weights (both saved as `machine_id`), or the person's own
 * text (saved as `equipment_brand`). Picking one replaces the other.
 */

/** workout_preset_exercises.equipment_brand is VARCHAR(100). */
export const PRESET_EQUIPMENT_TEXT_MAX = 100;

export interface PresetEquipment {
  machineId: string | null;
  text: string | null;
}

const NONE = 'none';
const MACHINE_PREFIX = 'machine:';
const TEXT_PREFIX = 'text:';

/**
 * The choice as one picker value. A linked machine comes before the text, as
 * the workout shows it: presets saved before the two were one field can hold
 * both.
 */
export function presetEquipmentValue(choice: PresetEquipment): string {
  if (choice.machineId) return `${MACHINE_PREFIX}${choice.machineId}`;
  const text = choice.text?.trim();
  return text ? `${TEXT_PREFIX}${text}` : NONE;
}

/** The choice a picker value stands for. */
export function presetEquipmentFromValue(value: string): PresetEquipment {
  if (value.startsWith(MACHINE_PREFIX)) {
    return { machineId: value.slice(MACHINE_PREFIX.length), text: null };
  }
  if (value.startsWith(TEXT_PREFIX)) {
    return { machineId: null, text: value.slice(TEXT_PREFIX.length) };
  }
  return { machineId: null, text: null };
}

/**
 * Typed text that can be saved as the person's own equipment, or null when
 * it is blank, too long, or already the name of a listed entry.
 */
export function ownEquipmentText(
  typed: string,
  listed: readonly string[]
): string | null {
  const text = typed.trim();
  if (!text || text.length > PRESET_EQUIPMENT_TEXT_MAX) return null;
  const same = text.toLowerCase();
  return listed.some((name) => name.toLowerCase() === same) ? null : text;
}

/** Machines and fixed weights apart, each in the order given. */
export function splitGymMachines<T extends { kind?: string | null }>(
  items: readonly T[]
): { machines: T[]; fixedWeights: T[] } {
  return {
    machines: items.filter((item) => !isFixedWeight(item)),
    fixedWeights: items.filter((item) => isFixedWeight(item)),
  };
}
