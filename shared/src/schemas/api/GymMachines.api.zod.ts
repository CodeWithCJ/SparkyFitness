import { z } from 'zod';

// Column sizes in gym_machines.
export const GYM_MACHINE_NAME_MAX = 120;
export const GYM_MACHINE_LABEL_MAX = 30;
export const GYM_MACHINE_BRAND_MAX = 120;
export const GYM_MACHINE_NOTES_MAX = 1000;

/** Blank optional text is stored as null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value === '' ? null : value));

export const createGymMachineBodySchema = z.object({
  name: z.string().trim().min(1).max(GYM_MACHINE_NAME_MAX),
  /** The number or code on the machine, e.g. "R04". */
  label: optionalText(GYM_MACHINE_LABEL_MAX),
  brand: optionalText(GYM_MACHINE_BRAND_MAX),
  /** The person's settings: seat height, pads, grip. */
  notes: optionalText(GYM_MACHINE_NOTES_MAX),
});
/** What a client sends; the server stores the parsed (trimmed) form. */
export type CreateGymMachineBody = z.input<typeof createGymMachineBodySchema>;

export const updateGymMachineBodySchema = createGymMachineBodySchema.partial();
export type UpdateGymMachineBody = z.input<typeof updateGymMachineBodySchema>;

export const gymMachineResponseSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  name: z.string(),
  label: z.string().nullable(),
  brand: z.string().nullable(),
  notes: z.string().nullable(),
  /** Web path of the machine's photo, or null when it has none. */
  image_url: z.string().nullable(),
  /** Workout presets with at least one exercise linked to this machine. */
  preset_count: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type GymMachineResponse = z.infer<typeof gymMachineResponseSchema>;

export const gymMachineListResponseSchema = z.array(gymMachineResponseSchema);
export type GymMachineListResponse = z.infer<
  typeof gymMachineListResponseSchema
>;

/**
 * The machine a preset exercise is linked to, as the preset read returns it,
 * so a workout started offline still shows the machine and its settings.
 */
export const presetExerciseMachineSchema = z.object({
  id: z.string(),
  name: z.string(),
  label: z.string().nullable(),
  brand: z.string().nullable(),
  notes: z.string().nullable(),
  /** Optional so a preset cached before photos existed still parses. */
  image_url: z.string().nullable().optional(),
});
export type PresetExerciseMachine = z.infer<typeof presetExerciseMachineSchema>;

/** One line naming a machine: "R04 · Chest press". */
export function gymMachineTitle(machine: {
  name: string;
  label?: string | null;
}): string {
  const label = machine.label?.trim();
  return label ? `${label} · ${machine.name}` : machine.name;
}
