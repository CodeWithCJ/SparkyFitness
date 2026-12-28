import { useQuery } from '@tanstack/react-query';
import type { MfaStatusResponse } from '@workspace/shared';
import { fetchMfaStatus } from '../services/api/mfaSetupApi';
import type { ServerConfig } from '../services/storage';
import { mfaStatusQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { useRefetchOnForeground } from './useRefetchOnForeground';
import { useServerConfigs } from './useServerConfigs';
import { useServerConnection } from './useServerConnection';

/**
 * Whether the active server requires two-step sign-in ("Enforce MFA for all
 * users") and whether this account has it. Read only for an account signed in
 * with a session: an API key cannot set up two-step sign-in, so nothing is
 * asked for one. `status` is null while it loads, offline, on a server older
 * than the requirement and after a failed read, so none of those blocks the
 * app.
 */
export function useMfaRequirement(): {
  status: MfaStatusResponse | null;
  activeConfig: ServerConfig | null;
} {
  const { activeConfig } = useServerConfigs();
  const { isConnected } = useServerConnection();
  const enabled = isConnected && activeConfig?.authType === 'session';
  const query = useQuery({
    queryKey: mfaStatusQueryKey,
    queryFn: fetchMfaStatus,
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);
  // Returning to the app (an admin may have switched the requirement off, or
  // the person enrolled on the website) asks again; navigation focus does not.
  useRefetchOnForeground(query.refetch, enabled);
  return { status: enabled ? (query.data ?? null) : null, activeConfig };
}
