import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import MFASettings from '@/pages/Settings/MFASettings';

interface MfaSetupRequiredProps {
  emailCodesAvailable: boolean;
  /** Two-step sign-in is on now; the page waits for Continue so the person reads where to create recovery codes. */
  done: boolean;
  onContinue: () => void;
  onSignOut: () => void;
}

/**
 * Shown in place of the app while "Enforce MFA for all users" is on and the
 * signed-in person has no second factor yet. Only MFA setup and sign out are
 * offered; the app opens as soon as setup is finished.
 */
const MfaSetupRequired = ({
  emailCodesAvailable,
  done,
  onContinue,
  onSignOut,
}: MfaSetupRequiredProps) => {
  const { t } = useTranslation();
  return (
    <div className="min-h-screen flex items-start justify-center p-4 sm:p-8">
      <Card className="w-full max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            {t('auth.mfaSetupRequired.title', 'Set up two-step sign-in')}
          </CardTitle>
          <CardDescription>
            {t(
              'auth.mfaSetupRequired.description',
              'Your server requires two-step sign-in for every account. Set up an authenticator app or email codes below to continue.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {done && (
            <p
              role="status"
              className="rounded-md border p-3 text-sm text-success"
            >
              {t(
                'auth.mfaSetupRequired.doneCreateCodes',
                'Two-step sign-in is on. Press Continue, then create recovery codes in Settings under Account Security.'
              )}
            </p>
          )}
          <MFASettings emailCodesAvailable={emailCodesAvailable} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onSignOut}>
              {t('auth.mfaSetupRequired.signOut', 'Sign out')}
            </Button>
            {done && (
              <Button onClick={onContinue}>
                {t('auth.mfaSetupRequired.continue', 'Continue')}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default MfaSetupRequired;
