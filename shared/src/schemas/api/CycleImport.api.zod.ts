import { z } from 'zod';
import { BUILT_IN_MOODS } from '../../mood/index.ts';
import {
  BUILT_IN_CYCLE_SYMPTOMS,
  CERVICAL_MUCUS_TYPES,
  OPK_RESULTS,
  PREGNANCY_TEST_RESULTS,
  UNUSUAL_DISCHARGE_FLAGS,
} from '../../cycle/constants.ts';
import {
  CYCLE_IMPORT_FLOW_LEVELS,
  CYCLE_IMPORT_FORMATS,
  CYCLE_IMPORT_MAX_DAYS,
  CYCLE_IMPORT_MAX_NOTE_LENGTH,
  CYCLE_IMPORT_MAX_SYMPTOMS,
  CYCLE_IMPORT_MAX_UNMATCHED_LENGTH,
  CYCLE_IMPORT_MAX_UNMATCHED_PER_DAY,
} from '../../cycle/import.ts';
import { calendarDaySchema } from './calendarDay.zod.ts';

const symptomNames = BUILT_IN_CYCLE_SYMPTOMS.map((s) => s.name) as [
  string,
  ...string[],
];
const moodNames = BUILT_IN_MOODS.map((m) => m.name) as [string, ...string[]];
const mucusValues = CERVICAL_MUCUS_TYPES.map((m) => m.value) as [
  string,
  ...string[],
];

/** One day of an import (#1819), as `parseFloExport` / `parseCycleCsv` read it. */
export const cycleImportDaySchema = z.object({
  date: calendarDaySchema,
  flow: z.enum(CYCLE_IMPORT_FLOW_LEVELS).optional(),
  symptoms: z.array(z.enum(symptomNames)).max(60),
  moods: z.array(z.enum(moodNames)).max(20),
  cervicalMucus: z.enum(mucusValues).optional(),
  discharge: z.array(z.enum(UNUSUAL_DISCHARGE_FLAGS)).max(10).optional(),
  libido: z.number().int().min(1).max(5).optional(),
  opk: z.enum(OPK_RESULTS).optional(),
  pregnancyTest: z.enum(PREGNANCY_TEST_RESULTS).optional(),
  intercourse: z.object({ protected: z.boolean().nullable() }).optional(),
  note: z.string().max(CYCLE_IMPORT_MAX_NOTE_LENGTH).optional(),
  unmatched: z
    .array(z.string().max(CYCLE_IMPORT_MAX_UNMATCHED_LENGTH))
    .max(CYCLE_IMPORT_MAX_UNMATCHED_PER_DAY),
});
export type CycleImportDayInput = z.infer<typeof cycleImportDaySchema>;

/** `POST /api/v2/cycle/import`. */
export const cycleImportRequestSchema = z.object({
  format: z.enum(CYCLE_IMPORT_FORMATS),
  /** Keep what had no place here in the day's note. */
  keepUnmatchedAsNotes: z.boolean(),
  days: z
    .array(cycleImportDaySchema)
    .min(1)
    .max(CYCLE_IMPORT_MAX_DAYS)
    .refine(
      (days) =>
        days.reduce((sum, day) => sum + new Set(day.symptoms).size, 0) <=
        CYCLE_IMPORT_MAX_SYMPTOMS,
      `an import may add at most ${CYCLE_IMPORT_MAX_SYMPTOMS} symptoms`
    ),
});
export type CycleImportRequest = z.infer<typeof cycleImportRequestSchema>;

/** What an import saved; days already logged keep their values. */
export const cycleImportResponseSchema = z.object({
  /** Days whose flow was set (days that already had flow kept it). */
  flowDays: z.number().int(),
  symptoms: z.number().int(),
  moods: z.number().int(),
  tests: z.number().int(),
  intercourse: z.number().int(),
  /** Discharge and sex-drive values added to the daily log. */
  bodySigns: z.number().int(),
  notes: z.number().int(),
  /** Values left alone because the day already had one. */
  keptExisting: z.number().int(),
});
export type CycleImportResponse = z.infer<typeof cycleImportResponseSchema>;
