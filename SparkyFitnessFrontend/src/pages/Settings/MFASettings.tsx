import { useState } from 'react';
import { useOnChange } from '@/hooks/useOnChange';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Card, CardContent } from '@/components/ui/card';
import { Eye, EyeOff, Copy, RefreshCw, Lock } from 'lucide-react';
import { authClient } from '@/lib/auth-client';
import { toast } from '@/hooks/use-toast';
import { log, type UserLoggingLevel } from '@/utils/logging';
import { getUserLoggingLevel } from '@/utils/userPreferences';
import QRCodeComponent from 'react-qr-code';

// Handle ESM/CJS interop where the default export might be an object
const QRCode =
  (QRCodeComponent as unknown as { default: typeof QRCodeComponent }).default ||
  QRCodeComponent;
import { useToggleEmailMfaMutation } from '@/hooks/Settings/useProfile';
import { getErrorMessage } from '@/utils/api';
import { BetterAuthUser } from '@/types/auth';

interface MFASettingsProps {
  /**
   * False when the server cannot send email: email codes are then not offered
   * (a code that never arrives would lock the person out). An account that
   * already has them on still sees the card, so it can turn them off.
   */
  emailCodesAvailable?: boolean;
  /**
   * The person's logging preference. The setup page shown before the app
   * loads has no preferences yet and uses the default.
   */
  loggingLevel?: UserLoggingLevel;
}

const MFASettings = ({
  emailCodesAvailable = true,
  loggingLevel = getUserLoggingLevel(),
}: MFASettingsProps) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [totpLoading, setTotpLoading] = useState(false);
  const [emailLoading, setEmailLoading] = useState(false);
  const [backupLoading, setBackupLoading] = useState(false);
  const loading = totpLoading || emailLoading || backupLoading;
  const { data: session, refetch } = authClient.useSession();

  const { mutateAsync: toggleEmailMfa } = useToggleEmailMfaMutation();

  const [totpEnabled, setTotpEnabled] = useState(false);
  const [emailMfaEnabled, setEmailMfaEnabled] = useState(false);
  const [otpAuthUrl, setOtpAuthUrl] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [showRecoveryCodes, setShowRecoveryCodes] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswordPrompt, setShowPasswordPrompt] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    | 'enableTotp'
    | 'disableTotp'
    | 'enableEmail'
    | 'disableEmail'
    | 'generateBackup'
    | null
  >(null);

  useOnChange([session], () => {
    if (session?.user) {
      setTotpEnabled(!!(session.user as BetterAuthUser).mfaTotpEnabled);
      setEmailMfaEnabled(!!(session.user as BetterAuthUser).mfaEmailEnabled);
    }
  });

  const handlePasswordAction = async () => {
    // SSO-only accounts have no password; the server skips the check for them,
    // so turning email MFA off may go ahead with the field left blank.
    if (!confirmPassword && pendingAction !== 'disableEmail') {
      toast({
        title: t('common.error', 'Error'),
        description: t(
          'settings.mfaSettings.passwordIsRequired',
          'Password is required.'
        ),
        variant: 'destructive',
      });
      return;
    }

    if (pendingAction?.includes('Totp')) setTotpLoading(true);
    else if (pendingAction?.includes('Email')) setEmailLoading(true);
    else if (pendingAction === 'generateBackup') setBackupLoading(true);

    try {
      switch (pendingAction) {
        case 'enableTotp': {
          // `method` is required since Better Auth 1.7, and the response is a
          // union discriminated on it -- `totpURI`/`backupCodes` only exist on
          // the "totp" branch, so it has to be narrowed before they are read.
          const enableRes = await authClient.twoFactor.enable({
            password: confirmPassword,
            method: 'totp',
          });
          if (enableRes.error) throw enableRes.error;
          if (enableRes.data.method !== 'totp') {
            throw new Error('Expected a TOTP enrolment response.');
          }
          setOtpAuthUrl(enableRes.data.totpURI);
          setRecoveryCodes(enableRes.data.backupCodes);
          toast({
            title: t('common.success', 'Success'),
            description: t(
              'settings.mfaSettings.scanQRCodeToVerify',
              'Scan QR code to verify.'
            ),
          });
          await refetch();
          break;
        }
        case 'disableTotp': {
          const disableRes = await authClient.twoFactor.disable({
            password: confirmPassword,
          });
          if (disableRes.error) throw disableRes.error;

          toast({
            title: t('common.success', 'Success'),
            description: t(
              'settings.mfaSettings.totpDisabled',
              'TOTP disabled.'
            ),
          });
          await refetch();
          queryClient.invalidateQueries({ queryKey: ['users'] });
          queryClient.refetchQueries({ queryKey: ['users'], type: 'all' });
          break;
        }
        case 'disableEmail': {
          await toggleEmailMfa({
            enabled: false,
            currentPassword: confirmPassword || undefined,
          });
          toast({
            title: t('common.success', 'Success'),
            description: t(
              'settings.mfaSettings.emailMFADisabled',
              'Email MFA disabled.'
            ),
          });
          await refetch();
          break;
        }
        case 'generateBackup': {
          const backupRes = await authClient.twoFactor.generateBackupCodes({
            password: confirmPassword,
          });
          if (backupRes.error) throw backupRes.error;
          setRecoveryCodes(backupRes.data.backupCodes);
          setShowRecoveryCodes(true);
          toast({
            title: t('common.success', 'Success'),
            description: t(
              'settings.mfaSettings.backupCodesGenerated',
              'Backup codes generated.'
            ),
          });
          await refetch();
          break;
        }
      }
      setShowPasswordPrompt(false);
      setConfirmPassword(''); // Clear password after use
      setPendingAction(null);
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      log(loggingLevel, 'ERROR', 'MFA Action Error:', error);
      toast({
        title: t('common.error', 'Error'),
        description:
          message ||
          t(
            'settings.mfaSettings.failedToPerformAction',
            'Failed to perform action'
          ),
        variant: 'destructive',
      });
    } finally {
      setTotpLoading(false);
      setEmailLoading(false);
      setBackupLoading(false);
    }
  };

  const handleVerifyTotp = async () => {
    setTotpLoading(true);
    try {
      const { error } = await authClient.twoFactor.verifyTotp({
        code: totpCode,
      });
      if (error) throw error;

      toast({
        title: t('common.success', 'Success'),
        description: t(
          'settings.mfaSettings.totpVerifiedAndEnabled',
          'TOTP verified and enabled!'
        ),
      });
      await refetch();
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.refetchQueries({ queryKey: ['users'], type: 'all' });
      setOtpAuthUrl(null); // Clear OTP URL after successful verification
      setTotpCode(''); // Clear TOTP code after successful verification
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      log(loggingLevel, 'ERROR', 'Error verifying TOTP:', error);
      toast({
        title: t('common.error', 'Error'),
        description: t(
          'settings.mfaSettings.failedToVerifyTOTP',
          'Failed to verify TOTP: {{message}}',
          { message }
        ),
        variant: 'destructive',
      });
    } finally {
      setTotpLoading(false);
    }
  };

  const handleEnableEmailMfa = async () => {
    setEmailLoading(true);
    try {
      await toggleEmailMfa({ enabled: true });
      toast({
        title: t('common.success', 'Success'),
        description: t(
          'settings.mfaSettings.emailMFAEnabled',
          'Email MFA enabled!'
        ),
      });
      await refetch();
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      toast({
        title: t('common.error', 'Error'),
        description:
          message ||
          t(
            'settings.mfaSettings.failedToEnableEmailMFA',
            'Failed to enable Email MFA'
          ),
        variant: 'destructive',
      });
    } finally {
      setEmailLoading(false);
    }
  };

  const copyRecoveryCodes = () => {
    navigator.clipboard.writeText(recoveryCodes.join('\n'));
    toast({
      title: t('settings.mfaSettings.copied', 'Copied'),
      description: t(
        'settings.mfaSettings.recoveryCodesCopiedToClipboard',
        'Recovery codes copied to clipboard.'
      ),
    });
  };

  return (
    <div className="space-y-6">
      <h3 id="multi-factor-authentication" className="text-lg font-medium">
        {t('settings.mfa.title', 'Multi-Factor Authentication (MFA)')}
      </h3>

      {/* Password Confirmation Modal */}
      {showPasswordPrompt && (
        <Card className="border-primary">
          <CardContent className="p-4 space-y-4">
            <div className="flex items-center gap-2 text-primary font-medium">
              <Lock className="h-4 w-4" />
              <span>
                {t(
                  'settings.mfa.confirmPassword',
                  'Confirm Password to Continue'
                )}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              {t(
                'settings.mfa.passwordRequired',
                'Please enter your account password to modify security settings.'
              )}
              {pendingAction === 'disableEmail' &&
                ` ${t(
                  'settings.mfa.passwordSsoHint',
                  'Leave blank if you sign in with SSO.'
                )}`}
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handlePasswordAction();
              }}
              className="flex gap-2"
            >
              <Input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={t('settings.mfa.enterPassword', 'Enter password')}
                autoComplete="current-password"
                data-lpignore="true"
                data-bitwarden-ignore="true"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck="false"
              />
              <Button type="submit" disabled={loading}>
                {confirmPassword && loading ? (
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                ) : null}
                {t('common.confirm', 'Confirm')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setShowPasswordPrompt(false);
                  setPendingAction(null);
                  if (pendingAction === 'enableTotp') {
                    setOtpAuthUrl(null); // Clear OTP URL if TOTP enablement was cancelled
                  }
                }}
              >
                {t('common.cancel', 'Cancel')}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {/* TOTP MFA Section */}
      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="flex justify-between items-center">
            <Label>{t('settings.mfa.totp', 'Authenticator App (TOTP)')}</Label>
            {totpEnabled ? (
              <Button
                variant="destructive"
                onClick={() => {
                  setPendingAction('disableTotp');
                  setShowPasswordPrompt(true);
                }}
                disabled={totpLoading || showPasswordPrompt}
              >
                {totpLoading && pendingAction === 'disableTotp' ? (
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                ) : null}
                {t('settings.mfa.disable', 'Disable')}
              </Button>
            ) : (
              <Button
                onClick={() => {
                  setPendingAction('enableTotp');
                  setShowPasswordPrompt(true);
                }}
                disabled={
                  totpLoading || showPasswordPrompt || otpAuthUrl !== null
                }
              >
                {totpLoading && pendingAction === 'enableTotp' ? (
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                ) : null}
                {t('settings.mfa.enable', 'Enable')}
              </Button>
            )}
          </div>
          {otpAuthUrl ? (
            <div className="space-y-4 border-t pt-4">
              <p className="text-sm text-muted-foreground">
                {t(
                  'settings.mfa.scanQr',
                  'Scan the QR code with your authenticator app and enter the generated code to verify.'
                )}
              </p>
              <div className="flex justify-center p-4 bg-white rounded-md">
                <QRCode value={otpAuthUrl} size={128} level="H" />
              </div>
              <div>
                <Label htmlFor="totp-code">
                  {t('settings.mfa.verificationCode', 'Verification Code')}
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="totp-code"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder={t(
                      'settings.mfa.enterCode',
                      'Enter 6-digit code'
                    )}
                    maxLength={6}
                    autoComplete="one-time-code"
                    data-lpignore="true"
                    data-bitwarden-ignore="true"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck="false"
                  />
                  <Button
                    onClick={handleVerifyTotp}
                    disabled={totpLoading || totpCode.length !== 6}
                  >
                    {totpLoading ? (
                      <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    ) : null}
                    {t('settings.mfa.verify', 'Verify & Enable')}
                  </Button>
                </div>
              </div>
            </div>
          ) : totpEnabled ? (
            <p className="text-sm text-success">
              {t(
                'settings.mfa.totpEnabled',
                'Authenticator App is currently enabled.'
              )}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t(
                'settings.mfa.totpDisabled',
                'Authenticator App is currently disabled.'
              )}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Email MFA Section */}
      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="flex justify-between items-center">
            <Label>{t('settings.mfa.emailCode', 'Email Code MFA')}</Label>
            <div className="flex gap-2">
              {emailMfaEnabled ? (
                <Button
                  variant="destructive"
                  onClick={() => {
                    setPendingAction('disableEmail');
                    setShowPasswordPrompt(true);
                  }}
                  disabled={emailLoading || showPasswordPrompt}
                >
                  {emailLoading ? (
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                  ) : null}
                  {t('settings.mfa.disable', 'Disable')}
                </Button>
              ) : (
                <Button
                  onClick={handleEnableEmailMfa}
                  disabled={emailLoading || !emailCodesAvailable}
                >
                  {emailLoading ? (
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                  ) : null}
                  {t('settings.mfa.enable', 'Enable')}
                </Button>
              )}
            </div>
          </div>
          {emailMfaEnabled ? (
            <p className="text-sm text-success">
              {t(
                'settings.mfa.emailEnabled',
                'Email Code MFA is currently enabled.'
              )}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {emailCodesAvailable
                ? t(
                    'settings.mfa.emailDisabled',
                    'Email Code MFA is currently disabled.'
                  )
                : t(
                    'settings.mfa.emailUnavailable',
                    "Email codes aren't available: this server can't send email. Its admin needs to set the email host, user and password."
                  )}
            </p>
          )}
        </CardContent>
      </Card>

      <Separator />

      {/* Recovery Codes Section */}
      <h3 className="text-lg font-medium">
        {t('settings.mfa.recoveryCodesTitle', 'Recovery Codes')}
      </h3>
      <Card>
        <CardContent className="p-4 space-y-4">
          <p className="text-sm text-muted-foreground">
            {t(
              'settings.mfa.recoveryCodesInfo',
              'Recovery codes can be used to access your account if you lose access to your primary MFA methods.'
            )}
          </p>
          <Button
            onClick={() => {
              setPendingAction('generateBackup');
              setShowPasswordPrompt(true);
            }}
            disabled={backupLoading || showPasswordPrompt}
          >
            {backupLoading ? (
              <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            {t('settings.mfa.generateNewCodes', 'Generate New Recovery Codes')}
          </Button>
          {recoveryCodes.length > 0 && (
            <div className="space-y-2 border-t pt-4">
              <div className="flex items-center space-x-2">
                <Label>
                  {t('settings.mfa.yourRecoveryCodes', 'Your Recovery Codes')}
                </Label>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowRecoveryCodes(!showRecoveryCodes)}
                  className="h-auto p-1"
                  type="button"
                >
                  {showRecoveryCodes ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={copyRecoveryCodes}
                  className="h-auto p-1"
                  type="button"
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
              <div className="border rounded-md p-3 bg-muted font-mono text-sm">
                {showRecoveryCodes ? (
                  <div className="grid grid-cols-2 gap-1">
                    {recoveryCodes.map((code, index) => (
                      <p key={index}>{code}</p>
                    ))}
                  </div>
                ) : (
                  <p>********************</p>
                )}
              </div>
              <p className="text-sm text-red-500 font-medium">
                {t(
                  'settings.mfa.saveCodesWarning',
                  'IMPORTANT: Save these codes in a safe place. They will not be shown again.'
                )}
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default MFASettings;
