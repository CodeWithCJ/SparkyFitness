import { useState } from 'react';
import { RecoveryCodeForm } from '@/pages/Auth/RecoveryCodeForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { usePreferences } from '@/contexts/PreferencesContext';
import { debug, info } from '@/utils/logging';
import { useRequestPasswordResetMutation } from '@/hooks/Auth/useAuth';
import { getErrorMessage } from '@/utils/api';

import { useTranslation } from 'react-i18next';
const ForgotPassword = () => {
  const { t } = useTranslation();
  const { loggingLevel } = usePreferences();
  debug(loggingLevel, 'ForgotPassword: Component rendered.');

  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [useCode, setUseCode] = useState(false);
  const { mutateAsync: requestPasswordReset } =
    useRequestPasswordResetMutation();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    info(loggingLevel, 'ForgotPassword: Attempting to request password reset.');
    setLoading(true);
    setMessage('');

    try {
      await requestPasswordReset(email);
      setMessage(
        'If an account with that email exists, a password reset link has been sent.'
      );
    } catch (err: unknown) {
      const message = getErrorMessage(err);
      setMessage(message || 'An unexpected error occurred.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 py-12 px-4 sm:px-6 lg:px-8">
      <Card className="w-full max-w-md dark:bg-gray-">
        <CardHeader className="text-center">
          <div className="flex items-center justify-center mb-4">
            <img
              src="/images/SparkyFitness.webp"
              alt={t(
                'auth.forgotPasswordPage.sparkyFitnessLogo',
                'SparkyFitness Logo'
              )}
              className="h-10 w-10 mr-2"
            />
            <CardTitle className="text-2xl font-bold text-gray-900 dark:text-gray-300">
              SparkyFitness
            </CardTitle>
          </div>
          <CardDescription>
            {t(
              'auth.forgotPasswordPage.enterYourEmailToReceive',
              'Enter your email to receive a password reset link.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button
            type="button"
            variant="link"
            className="w-full"
            onClick={() => setUseCode((value) => !value)}
          >
            {useCode
              ? t('account.recovery.useEmail', 'Email me a link instead')
              : t('account.recovery.haveCode', 'I have a recovery code')}
          </Button>
          {useCode && <RecoveryCodeForm />}
          <form
            onSubmit={handleSubmit}
            className={useCode ? 'hidden' : 'space-y-4'}
          >
            <div className="space-y-2">
              <Label htmlFor="email">
                {t('auth.forgotPasswordPage.email', 'Email')}
              </Label>
              <Input
                id="email"
                type="email"
                placeholder={t(
                  'auth.forgotPasswordPage.enterYourEmail',
                  'Enter your email'
                )}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading
                ? t('auth.forgotPasswordPage.sending', 'Sending...')
                : t('auth.forgotPasswordPage.sendResetLink', 'Send Reset Link')}
            </Button>
            {message && (
              <p className="text-center text-sm text-muted-foreground">
                {message}
              </p>
            )}
          </form>
          <div className="text-center text-sm">
            <a href="/" className="font-medium text-primary hover:underline">
              {t('auth.forgotPasswordPage.backToSignIn', 'Back to Sign In')}
            </a>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default ForgotPassword;
