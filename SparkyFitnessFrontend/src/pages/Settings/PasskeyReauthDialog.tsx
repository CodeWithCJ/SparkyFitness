import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useReauthWithPasskeyMutation,
  useReauthWithPasswordMutation,
  type ReauthResult,
} from '@/hooks/Settings/usePasskeys';
import { getErrorMessage } from '@/utils/api';

interface PasskeyReauthDialogProps {
  open: boolean;
  email: string;
  hasPasskeys: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called once the session is fresh again, so the caller can retry. */
  onReauthenticated: () => void;
  onSignOut: () => void;
}

/**
 * Adding a passkey needs a sign-in from the last 24 hours. This asks for the
 * password (or an existing passkey) again, then lets the caller retry.
 */
export const PasskeyReauthDialog = ({
  open,
  email,
  hasPasskeys,
  onOpenChange,
  onReauthenticated,
  onSignOut,
}: PasskeyReauthDialogProps) => {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const { mutateAsync: reauthWithPassword } = useReauthWithPasswordMutation();
  const { mutateAsync: reauthWithPasskey } = useReauthWithPasskeyMutation();
  const [errorText, setErrorText] = useState<string | null>(null);

  const finish = (result: ReauthResult) => {
    if (result === 'needs_full_sign_in') {
      setErrorText(
        t(
          'settings.passkey.reauth.needsFullSignIn',
          'Your account uses two-factor sign-in. Sign out and sign in again, then add the passkey.'
        )
      );
      return;
    }
    setPassword('');
    setErrorText(null);
    onReauthenticated();
  };

  const run = async (action: () => Promise<ReauthResult>) => {
    setBusy(true);
    setErrorText(null);
    try {
      finish(await action());
    } catch (err) {
      setErrorText(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t(
              'settings.passkey.reauth.title',
              'Sign in again to add a passkey'
            )}
          </DialogTitle>
          <DialogDescription>
            {t(
              'settings.passkey.reauth.description',
              'For security, adding a passkey needs a sign-in from the last 24 hours.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (password) {
              void run(() => reauthWithPassword({ email, password }));
            }
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="passkey-reauth-password">
              {t('settings.passkey.reauth.password', 'Password')}
            </Label>
            <Input
              id="passkey-reauth-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </div>
          {errorText && (
            <p role="alert" className="text-sm text-destructive">
              {errorText}
            </p>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            {hasPasskeys && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void run(() => reauthWithPasskey())}
              >
                {t('settings.passkey.reauth.usePasskey', 'Use a passkey')}
              </Button>
            )}
            <Button type="submit" disabled={busy || !password}>
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {t('settings.passkey.reauth.continue', 'Continue')}
            </Button>
          </DialogFooter>
        </form>
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.passkey.reauth.ssoHint',
            'No password because you sign in with SSO?'
          )}{' '}
          <button type="button" className="underline" onClick={onSignOut}>
            {t('settings.passkey.reauth.signOut', 'Sign out and sign in again')}
          </button>
        </p>
      </DialogContent>
    </Dialog>
  );
};
