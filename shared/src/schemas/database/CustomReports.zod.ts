import { z } from 'zod';
import { customReportConfigSchema } from '../api/CustomReports.api.zod.ts';

export const customReportsIdSchema = z.string();

export const customReportsSchema = z.object({
  id: customReportsIdSchema,
  user_id: z.string(),
  name: z.string(),
  config: customReportConfigSchema,
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});
