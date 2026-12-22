import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { MfaStatusResponse } from '@workspace/shared';
import { mfaStatusQueryKey } from '../hooks/queryKeys';
import { useMfaRequirement } from '../hooks/useMfaRequirement';
import MfaSetupScreen from '../screens/MfaSetupScreen';

/**
 * Wraps the app's navigator. While the server requires two-step sign-in and
 * the signed-in account has none, it shows only the setup screen, so no other
 * screen asks for data the server would refuse. Once the person has begun, the
 * screen stays until they press Continue (the recovery codes are shown there
 * once). Nothing is blocked while the state is unknown (loading, offline, an
 * older server), so the app still opens without a connection.
 */
export default function MfaRequirementGate({
  children,
}: {
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const { status, activeConfig } = useMfaRequirement();
  const configId = activeConfig?.id ?? null;
  const needsSetup = !!status?.required && !status.enrolled;

  // The server this person was held at, kept after they enrol until Continue.
  // The last status seen is kept with it, so losing the connection halfway
  // (status goes null) does not take the screen, and the recovery codes on
  // it, away.
  const [heldFor, setHeldFor] = useState<string | null>(null);
  const [heldStatus, setHeldStatus] = useState<MfaStatusResponse | null>(null);
  let held = heldFor;
  if (needsSetup && configId && held !== configId) {
    setHeldFor(configId);
    setHeldStatus(status);
    held = configId;
  } else if (held && (held !== configId || status?.required === false)) {
    // Another server took over, or the requirement was turned off.
    setHeldFor(null);
    setHeldStatus(null);
    held = null;
  } else if (held && status && status !== heldStatus) {
    setHeldStatus(status);
  }

  const shownStatus = status ?? heldStatus;
  if (!activeConfig || !shownStatus || !held || held !== configId) {
    return <>{children}</>;
  }
  return (
    <MfaSetupScreen
      status={shownStatus}
      serverConfig={activeConfig}
      onDone={() => {
        queryClient.setQueryData<MfaStatusResponse | null>(
          mfaStatusQueryKey,
          (old) => (old ? { ...old, enrolled: true } : old)
        );
        setHeldFor(null);
        setHeldStatus(null);
      }}
    />
  );
}
