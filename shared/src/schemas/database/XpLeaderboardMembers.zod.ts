import { z } from 'zod';

/** `public.xp_leaderboard_members` (see the Achievements migration). */
export const xpLeaderboardMembersSchema = z.object({
  user_id: z.string(),
  display_name: z.string(),
  hidden: z.boolean(),
  joined_at: z.coerce.date(),
});

export const xpLeaderboardMembersInitializerSchema = z.object({
  user_id: z.string(),
  display_name: z.string(),
  hidden: z.boolean().optional(),
  joined_at: z.coerce.date().optional(),
});

export const xpLeaderboardMembersMutatorSchema =
  xpLeaderboardMembersInitializerSchema.partial();

export type XpLeaderboardMembers = z.infer<typeof xpLeaderboardMembersSchema>;
export type XpLeaderboardMembersInitializer = z.infer<
  typeof xpLeaderboardMembersInitializerSchema
>;
export type XpLeaderboardMembersMutator = z.infer<
  typeof xpLeaderboardMembersMutatorSchema
>;
