import { z } from 'zod';

export const labReportScanJobStatusValues = [
  'running',
  'done',
  'failed',
] as const;

/** One lab report scan running (or finished) on the server for one person. */
export const labReportScanJobsSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  status: z.enum(labReportScanJobStatusValues),
  /** The reviewable report once `done`; deleted with the job. */
  result: z.unknown().nullable(),
  http_status: z.number().int().nullable(),
  error: z.string().nullable(),
  created_at: z.coerce.date(),
  expires_at: z.coerce.date(),
});

export type LabReportScanJobs = z.infer<typeof labReportScanJobsSchema>;
