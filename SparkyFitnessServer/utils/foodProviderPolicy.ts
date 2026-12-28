import { resolveIsAdminByUserId } from './adminCheck.js';
import { resolveFoodProviderNetworkPolicy } from './outboundUrlPolicy.js';

/**
 * The outbound network policy for a self-hosted food provider (Mealie, Tandoor,
 * Norish) called on behalf of `userId`. Non-admins get a guarded outbound fetch
 * (blocks redirect-to-internal and private-resolving hostnames) unless the
 * operator allows private food providers; admins keep LAN access. Resolved per
 * call from the acting user so it reflects their current role. Provider
 * searches and the recipe picture route use the same rule.
 */
export async function foodProviderPolicyFor(userId: string) {
  return resolveFoodProviderNetworkPolicy(await resolveIsAdminByUserId(userId));
}
