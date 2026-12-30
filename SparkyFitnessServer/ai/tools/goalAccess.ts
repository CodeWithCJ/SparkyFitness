import { actorUserIdFor } from '../../db/poolManager.js';
import { canAccessUserData } from '../../utils/permissionUtils.js';

/**
 * Whether the signed-in user may read this account's goals and diary. Ask
 * before reading goals: without access the rows are hidden, which looks like no
 * goals set and comes back as the default goals.
 */
export async function canReadGoals(userId: string): Promise<boolean> {
  // The same grants as has_diary_read_access in rls_policies.sql. The 'goals'
  // permission also passes for old grants that leave the rows hidden.
  const actor = actorUserIdFor(userId);
  return (
    (await canAccessUserData(userId, 'can_manage_diary', actor)) ||
    (await canAccessUserData(userId, 'can_view_reports', actor))
  );
}
