import { z } from 'zod';
import { REP_EXERCISES } from './exerciseDefaults.ts';

/**
 * The file a person exports and shares themselves. It holds movement numbers
 * only: never video, a name, an email address or an account id.
 */
export const RECORDING_FORMAT = 'sparky-rep-recording';
export const RECORDING_MAX_FRAMES = 3600;
export const RECORDING_MAX_SAMPLES = 30_000;

const landmark = z.tuple([z.number(), z.number(), z.number(), z.number()]);

const head = {
  format: z.literal(RECORDING_FORMAT),
  version: z.literal(1),
  exercise_name: z.string().max(200),
  exercise: z.enum(REP_EXERCISES).nullable(),
  confirmed_reps: z.number().int().min(0).max(1000).nullable(),
  device_model: z.string().max(100),
  app_version: z.string().max(40),
};

export const repRecordingSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...head,
    kind: z.literal('camera'),
    frames: z
      .array(
        z.strictObject({
          t: z.number(),
          p: z.array(landmark).max(33),
          w: z.array(landmark).max(33).optional(),
        })
      )
      .max(RECORDING_MAX_FRAMES),
  }),
  z.strictObject({
    ...head,
    kind: z.literal('motion'),
    /** [timeMs, ax, ay, az, rx, ry, rz] */
    samples: z
      .array(
        z.tuple([
          z.number(),
          z.number(),
          z.number(),
          z.number(),
          z.number(),
          z.number(),
          z.number(),
        ])
      )
      .max(RECORDING_MAX_SAMPLES),
  }),
]);

export type RepRecording = z.infer<typeof repRecordingSchema>;

const round = (value: number) => Math.round(value * 10_000) / 10_000;

export function toRecordingPoint(point: {
  x: number;
  y: number;
  z: number;
  visibility: number;
}): [number, number, number, number] {
  return [
    round(point.x),
    round(point.y),
    round(point.z),
    round(point.visibility),
  ];
}
