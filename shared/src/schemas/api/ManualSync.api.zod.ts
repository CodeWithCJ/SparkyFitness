import { z } from 'zod';

/**
 * A manual Garmin sync answers 200 even when phases failed; `failedPhases`
 * names them and `serviceUnreachable` says the Garmin microservice was down.
 */
export const garminManualSyncResponseSchema = z.object({
  health: z.record(z.string(), z.unknown()).nullable().optional(),
  activities: z.record(z.string(), z.unknown()).nullable().optional(),
  nutrition: z.record(z.string(), z.unknown()).nullable().optional(),
  failedPhases: z.array(z.string()).default([]),
  serviceUnreachable: z.boolean().default(false),
});
export type GarminManualSyncResponse = z.infer<
  typeof garminManualSyncResponseSchema
>;

/** What a ZeppBridge sync saved, and what it could not store. */
export const zeppBridgeSyncResultSchema = z.object({
  sleepImported: z.number().default(0),
  workoutsImported: z.number().default(0),
  workoutDetailsImported: z.number().default(0),
  workoutDetailsFailed: z.number().default(0),
  failed: z.number().default(0),
  metricDays: z.number().default(0),
  recordsSkipped: z.number().default(0),
});
export type ZeppBridgeSyncResult = z.infer<typeof zeppBridgeSyncResultSchema>;
