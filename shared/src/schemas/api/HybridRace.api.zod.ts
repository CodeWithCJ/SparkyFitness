import { z } from 'zod';
import {
  HYBRID_RACE_DIVISIONS,
  HYBRID_RACE_STATION_IDS,
  HYBRID_RACE_TEMPLATE_IDS,
} from '../../constants/hybridRaceTemplates.ts';

/** Making a workout preset from a race template. */
export const addHybridRaceTemplateRequestSchema = z.object({
  template: z.enum(HYBRID_RACE_TEMPLATE_IDS),
  division: z.enum(HYBRID_RACE_DIVISIONS),
  /** The station of the one-station template. */
  station: z.enum(HYBRID_RACE_STATION_IDS).optional(),
  /** The preset's name, in the person's language. */
  name: z.string().trim().min(1).max(200),
});

export type AddHybridRaceTemplateRequest = z.infer<
  typeof addHybridRaceTemplateRequestSchema
>;

export const addHybridRaceTemplateResponseSchema = z.object({
  presetId: z.number().int(),
});

export type AddHybridRaceTemplateResponse = z.infer<
  typeof addHybridRaceTemplateResponseSchema
>;

/** Asks for the last finished split-clock workout with these parts. */
export const hybridRaceLastAttemptRequestSchema = z.object({
  partNames: z.array(z.string().max(200)).min(1).max(100),
  /** The saved workout being looked at: only older ones are considered. */
  beforeSessionId: z.string().max(100).optional(),
});

export type HybridRaceLastAttemptRequest = z.infer<
  typeof hybridRaceLastAttemptRequestSchema
>;

export const hybridRaceLastAttemptResponseSchema = z.object({
  attempt: z
    .object({
      entryDate: z.string(),
      totalSeconds: z.number().int(),
      splits: z.array(
        z.object({
          seconds: z.number().int(),
          transitionSeconds: z.number().int(),
        })
      ),
    })
    .nullable(),
});

export type HybridRaceLastAttemptResponse = z.infer<
  typeof hybridRaceLastAttemptResponseSchema
>;
