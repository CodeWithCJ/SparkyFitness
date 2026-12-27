import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/useAuth';
import { useOnChange } from '@/hooks/useOnChange';
import { useMfaStatusQuery } from '@/hooks/Auth/useAuth';
import MfaSetupRequired from '@/pages/Auth/MfaSetupRequired';
import { MFA_ENROLLMENT_REQUIRED_EVENT } from '@/utils/mfaRequirement';

/**
 * Sits above the app's data providers: while "Enforce MFA for all users" is
 * on and the signed-in person has no second factor, it shows only the setup
 * page, so nothing else asks the server for data that it would refuse. A
 * server without the status route (older) or a failed read lets the app open
 * as before; the server still refuses what it must.
 */
const MfaRequirementGate = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation();
  const { user, signOut } = useAuth();
  const { data, isPending, refetch } = useMfaStatusQuery(user?.id);
  // Once this person has been held at the setup page, it stays up after they
  // enrol until they press Continue: the recovery codes are shown there once.
  const [heldFor, setHeldFor] = useState<string | null>(null);
  const needsSetup = !!user && !!data?.required && !data.enrolled;
  const userId = user?.id;
  useOnChange([needsSetup, userId], () => {
    if (needsSetup && userId) setHeldFor(userId);
  });

  // Read again when setup changes the person's factors, and when any call
  // reports the requirement (the switch was turned on after this loaded).
  const twoFactorEnabled = user?.twoFactorEnabled;
  const mfaEmailEnabled = user?.mfaEmailEnabled;
  useEffect(() => {
    if (user?.id) void refetch();
  }, [user?.id, twoFactorEnabled, mfaEmailEnabled, refetch]);
  useEffect(() => {
    const onRequired = () => void refetch();
    window.addEventListener(MFA_ENROLLMENT_REQUIRED_EVENT, onRequired);
    return () =>
      window.removeEventListener(MFA_ENROLLMENT_REQUIRED_EVENT, onRequired);
  }, [refetch]);

  if (user && isPending) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        {t('common.loading', 'Loading...')}
      </div>
    );
  }
  if (user && data?.required && (needsSetup || heldFor === user.id)) {
    return (
      <MfaSetupRequired
        emailCodesAvailable={data.emailCodesAvailable}
        done={!needsSetup}
        onContinue={() => setHeldFor(null)}
        onSignOut={() => void signOut()}
      />
    );
  }
  return <>{children}</>;
};

export default MfaRequirementGate;
