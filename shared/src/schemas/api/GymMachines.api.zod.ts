import { z } from 'zod';
import {
  isBuiltInEquipmentName,
  isValidPlateWeight,
  LOADING_POINTS_MAX,
} from '../../utils/plateCalculator.ts';
import {
  isMachineStackRangeAligned,
  isValidMachineStackWeight,
  MACHINE_STACK_ADD_ONS_MAX,
  MACHINE_STACK_DECIMALS,
  MACHINE_STACK_POSITIONS_MAX,
  MACHINE_STACK_RANGES_MAX,
  MACHINE_STACK_STEP_MIN,
  MACHINE_STACK_WEIGHT_MAX,
  machineStackOverlap,
  machineStackPositionCount,
  type MachineWeightStack,
} from '../../utils/machineWeightStack.ts';

// Column sizes in gym_machines.
export const GYM_MACHINE_NAME_MAX = 120;
export const GYM_MACHINE_LABEL_MAX = 30;
export const GYM_MACHINE_BRAND_MAX = 120;
export const GYM_MACHINE_NOTES_MAX = 1000;
/** gym_machines.base_weight_kg CHECK: 0 to 1000 kg. */
export const GYM_MACHINE_BASE_WEIGHT_MAX_KG = 1000;

/** Blank optional text is stored as null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value === '' ? null : value));

const stackWeightSchema = (min: number) =>
  z
    .number()
    .min(min)
    .max(MACHINE_STACK_WEIGHT_MAX)
    .refine(isValidMachineStackWeight, {
      message: `at most ${MACHINE_STACK_DECIMALS} decimals`,
    });

export const machineStackRangeSchema = z
  .object({
    from: stackWeightSchema(MACHINE_STACK_STEP_MIN),
    step: stackWeightSchema(MACHINE_STACK_STEP_MIN),
    to: stackWeightSchema(MACHINE_STACK_STEP_MIN),
  })
  .refine((range) => range.to >= range.from, {
    message: 'A range must not end below where it starts',
    path: ['to'],
  })
  .refine(isMachineStackRangeAligned, {
    message: 'A range must end on one of its steps (start plus whole steps)',
    path: ['to'],
  });

/**
 * A machine's weight stack (#3990, stage 3), in the unit printed on the
 * machine. See `shared/src/utils/machineWeightStack.ts`.
 */
export const machineWeightStackSchema: z.ZodType<
  MachineWeightStack,
  MachineWeightStack
> = z
  .object({
    unit: z.enum(['kg', 'lbs']),
    ranges: z
      .array(machineStackRangeSchema)
      .min(1)
      .max(MACHINE_STACK_RANGES_MAX),
    add_ons: z
      .array(stackWeightSchema(MACHINE_STACK_STEP_MIN))
      .max(MACHINE_STACK_ADD_ONS_MAX),
  })
  .refine((stack) => machineStackOverlap(stack.ranges) == null, {
    message: 'Ranges must not overlap',
    path: ['ranges'],
  })
  .refine(
    (stack) =>
      machineStackPositionCount(stack.ranges) <= MACHINE_STACK_POSITIONS_MAX,
    {
      message: `A stack can have at most ${MACHINE_STACK_POSITIONS_MAX} positions`,
      path: ['ranges'],
    }
  );

/**
 * A stored stack read back: the stack when it still parses, else null, so a
 * damaged or future-shaped value never breaks a machine or preset read.
 */
export function parseMachineWeightStack(
  value: unknown
): MachineWeightStack | null {
  const parsed = machineWeightStackSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const gymMachineFieldsSchema = z.object({
  name: z.string().trim().min(1).max(GYM_MACHINE_NAME_MAX),
  /** The number or code on the machine, e.g. "R04". */
  label: optionalText(GYM_MACHINE_LABEL_MAX),
  brand: optionalText(GYM_MACHINE_BRAND_MAX),
  /** The person's settings: seat height, pads, grip. */
  notes: optionalText(GYM_MACHINE_NOTES_MAX),
  /** Loaded with plates: the plate calculator then uses this machine. */
  plate_loaded: z.boolean().optional(),
  /** Starting resistance (sled or carriage) in kg; null for none. */
  base_weight_kg: z
    .number()
    .min(0)
    .max(GYM_MACHINE_BASE_WEIGHT_MAX_KG)
    .refine(isValidPlateWeight, { message: 'at most 3 decimals' })
    .nullable()
    .optional(),
  /** Weight horns plates are loaded on (the ones used, not storage horns). */
  weight_horns: z.number().int().min(1).max(LOADING_POINTS_MAX).optional(),
  /** The weight stack; null clears it. */
  weight_stack: machineWeightStackSchema.nullable().optional(),
});

/**
 * A plate-loaded machine's name is offered as an equipment tag, so it may not
 * be built-in equipment ("Smith machine"), which every exercise uses as a
 * generic tag.
 */
export function plateLoadedMachineNameProblem(machine: {
  name: string;
  plate_loaded?: boolean | null;
}): boolean {
  return Boolean(machine.plate_loaded) && isBuiltInEquipmentName(machine.name);
}

export const createGymMachineBodySchema = gymMachineFieldsSchema.superRefine(
  (value, ctx) => {
    if (plateLoadedMachineNameProblem(value)) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message:
          'A plate-loaded machine cannot be named after built-in equipment',
      });
    }
  }
);
/** What a client sends; the server stores the parsed (trimmed) form. */
export type CreateGymMachineBody = z.input<typeof createGymMachineBodySchema>;

/**
 * Only the fields sent change, so the name rule is checked against the saved
 * machine after the update (`updateGymMachine`).
 */
export const updateGymMachineBodySchema = gymMachineFieldsSchema.partial();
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
  plate_loaded: z.boolean(),
  base_weight_kg: z.number().nullable(),
  weight_horns: z.number(),
  /** The weight stack, or null when none is set. */
  weight_stack: machineWeightStackSchema.nullable(),
  /** Workout presets with at least one exercise linked to this machine. */
  preset_count: z.number(),
  /** On an update: exercises whose equipment tag followed a rename. */
  exercises_renamed: z.number().int().min(0).optional(),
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
  /** Optional so a preset cached before plate-loaded machines still parses. */
  plate_loaded: z.boolean().optional(),
  base_weight_kg: z.number().nullable().optional(),
  weight_horns: z.number().optional(),
  /** Optional so a preset cached before weight stacks existed still parses. */
  weight_stack: machineWeightStackSchema.nullable().optional(),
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
