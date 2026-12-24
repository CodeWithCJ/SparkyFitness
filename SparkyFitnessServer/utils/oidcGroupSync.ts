import { decodeJwt } from 'jose';
import { log } from '../config/logging.js';

interface QueryablePool {
  query: (
    text: string,
    values?: unknown[]
  ) => Promise<{ rows: Record<string, unknown>[] }>;
}

interface RoleRepository {
  getUserRole: (userId: string) => Promise<string | null | undefined>;
  updateUserRole: (userId: string, role: string) => Promise<unknown>;
}

interface ProviderLookup {
  getOidcProviderById: (
    id: string
  ) => Promise<{ userInfoEndpoint?: string | null } | null | undefined>;
}

export interface GroupSyncDeps {
  pool: QueryablePool;
  userRepository: RoleRepository;
  oidcProviderRepository?: ProviderLookup;
}

/** One linked provider to check: the account's own provider id and the admin group set on that provider. */
export interface ProviderAdminCheck {
  accountProviderId: string;
  adminGroup: string;
}

/**
 * What one provider says about the admin group: `grants` when its own groups
 * contain it, `denies` when it answered without it, `unknown` when it gave no
 * usable answer (no account, no token, expired token, failed lookup).
 */
export type AdminGrant = 'grants' | 'denies' | 'unknown';

function groupsFromClaim(claim: unknown): string[] {
  if (Array.isArray(claim)) {
    return claim.filter(
      (group): group is string => typeof group === 'string' && group !== ''
    );
  }
  // A single group may arrive as a string. Compare it whole, never as a substring.
  return typeof claim === 'string' && claim !== '' ? [claim] : [];
}

/**
 * Reads the admin group answer of one provider, from that provider's own
 * linked account only. Another provider's account, token or groups are never
 * used, so a group name on one provider cannot satisfy another provider's rule.
 */
export async function readProviderAdminGrant(
  deps: GroupSyncDeps,
  userId: string,
  check: ProviderAdminCheck
): Promise<AdminGrant> {
  const { pool, oidcProviderRepository } = deps;
  const { accountProviderId, adminGroup } = check;
  if (!adminGroup || !accountProviderId) return 'unknown';
  const { rows } = await pool.query(
    'SELECT id_token, access_token FROM "account" WHERE user_id = $1 AND provider_id = $2 ORDER BY updated_at DESC LIMIT 1',
    [userId, accountProviderId]
  );
  const account = rows[0];
  if (!account) {
    log(
      'info',
      `[AUTH] OIDC Sync: No ${accountProviderId} account for user ${userId}. Skipping.`
    );
    return 'unknown';
  }
  const idToken =
    typeof account.id_token === 'string' ? account.id_token : null;
  const accessToken =
    typeof account.access_token === 'string' ? account.access_token : null;

  let groups: string[] = [];
  let answered = false;
  if (idToken) {
    try {
      const payload = decodeJwt(idToken);
      const now = Math.floor(Date.now() / 1000);
      if (payload.exp && payload.exp < now) {
        log(
          'info',
          `[AUTH] OIDC Sync: ${accountProviderId} token expired for user ${userId}. Skipping.`
        );
        return 'unknown';
      }
      groups = groupsFromClaim(payload.groups);
      answered = true;
    } catch (error) {
      log(
        'error',
        `[AUTH] OIDC Sync: Failed to decode ${accountProviderId} id_token for user ${userId}:`,
        error
      );
    }
  }

  // No groups in the id_token: ask this provider's own UserInfo endpoint with
  // this provider's own access token.
  if (groups.length === 0 && accessToken && oidcProviderRepository) {
    try {
      const provider =
        await oidcProviderRepository.getOidcProviderById(accountProviderId);
      if (provider?.userInfoEndpoint) {
        const response = await fetch(provider.userInfoEndpoint, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (response.ok) {
          const userInfo = (await response.json()) as { groups?: unknown };
          groups = groupsFromClaim(userInfo.groups);
          answered = true;
        }
      }
    } catch (error) {
      log(
        'error',
        `[AUTH] OIDC Sync: ${accountProviderId} UserInfo fetch failed:`,
        error
      );
    }
  }

  if (!answered) return 'unknown';
  return groups.includes(adminGroup) ? 'grants' : 'denies';
}

/**
 * Sets the user's role from the admin group answers of every linked provider
 * that has an admin group: admin when any provider grants it; back to user
 * only when at least one provider answered and none grants it; unchanged when
 * none gave a usable answer.
 */
export async function syncUserGroups(
  deps: GroupSyncDeps,
  userId: string,
  checks: ProviderAdminCheck[]
): Promise<void> {
  if (checks.length === 0) return;
  try {
    const grants: AdminGrant[] = [];
    for (const check of checks) {
      grants.push(await readProviderAdminGrant(deps, userId, check));
    }
    const granted = grants.includes('grants');
    const denied = !granted && grants.includes('denies');
    if (!granted && !denied) return;

    const currentRole = await deps.userRepository.getUserRole(userId);
    if (granted && currentRole !== 'admin') {
      log('info', `[AUTH] OIDC Sync: Promoting user ${userId} to admin`);
      await deps.userRepository.updateUserRole(userId, 'admin');
    } else if (denied && currentRole === 'admin') {
      log(
        'info',
        `[AUTH] OIDC Sync: Revoking admin from user ${userId} (no provider grants the admin group)`
      );
      await deps.userRepository.updateUserRole(userId, 'user');
    }
  } catch (error) {
    log('error', `[AUTH] OIDC Group Sync Error for user ${userId}:`, error);
  }
}
