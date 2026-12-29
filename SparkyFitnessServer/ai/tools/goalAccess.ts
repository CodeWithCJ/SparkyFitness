import { actorUserIdFor } from '../../db/poolManager.js';
import { canAccessUserData } from '../../utils/permissionUtils.js';

/**
 * Whether the signed-in user may read this account's goals and diary. Ask
 * before reading goals: without access the rows are hidden, which looks like no
 * goals set and comes back as the default goals.
 */
export function canReadGoals(userId: string): Promise<boolean> {
  return canAccessUserData(userId, 'goals', actorUserIdFor(userId));
}
