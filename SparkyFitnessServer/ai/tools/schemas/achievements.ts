import { z } from 'zod';

export const GetAchievementsSchema = z.object({}).strict();
export type GetAchievementsInput = z.infer<typeof GetAchievementsSchema>;
