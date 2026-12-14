import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authClient } from '@/lib/auth-client';

export default function VerifyEmail() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token');
  const errorParam = searchParams.get('error');
  const [status, setStatus] = useState<'verifying' | 'success' | 'error'>(
    errorParam ? 'error' : 'verifying'
  );
  const [errorMessage, setErrorMessage] = useState<string>(() => {
    if (!errorParam) return '';
    if (errorParam === 'token_expired' || errorParam === 'invalid_token') {
      return t(
        'auth.verifyEmailFailed',
        'Verification link is invalid or expired.'
      );
    }
    return errorParam;
  });
  const [resendEmail, setResendEmail] = useState('');
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);

  useEffect(() => {
    if (errorParam) return;

    let cancelled = false;
    (async () => {
      if (!token) {
        try {
          const session = await authClient.getSession();
          if (cancelled) return;
          if (session?.data?.user?.emailVerified) {
            setStatus('success');
          } else {
            setStatus('error');
            setErrorMessage(
              t('auth.missingVerificationToken', 'Missing verification token.')
            );
          }
        } catch {
          if (cancelled) return;
          setStatus('error');
          setErrorMessage(
            t('auth.missingVerificationToken', 'Missing verification token.')
          );
        }
        return;
      }

      try {
        const res = await authClient.verifyEmail({
          query: { token },
        });
        if (cancelled) return;
        if (res?.error) {
          setStatus('error');
          setErrorMessage(
            res.error.message ||
              t(
                'auth.verifyEmailFailed',
                'Verification link is invalid or expired.'
              )
          );
        } else {
          setStatus('success');
        }
      } catch (err) {
        if (cancelled) return;
        setStatus('error');
        setErrorMessage(
          err instanceof Error
            ? err.message
            : t(
                'auth.verifyEmailFailed',
                'Verification link is invalid or expired.'
              )
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, errorParam, t]);

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>
            {t('auth.verifyEmailTitle', 'Email Verification')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {status === 'verifying' && (
            <p className="text-sm text-muted-foreground">
              {t('auth.verifyingEmail', 'Verifying your email address...')}
            </p>
          )}
          {status === 'success' && (
            <>
              <p className="text-sm text-green-600 dark:text-green-400">
                {t(
                  'auth.verifyEmailSuccess',
                  'Your email address has been verified.'
                )}
              </p>
              <Button onClick={() => navigate('/')} className="w-full">
                {t('auth.continueToApp', 'Continue to SparkyFitness')}
              </Button>
            </>
          )}
          {status === 'error' && (
            <>
              <p className="text-sm text-destructive">{errorMessage}</p>
              <div className="space-y-2 border-t pt-3">
                <Label htmlFor="resend-email" className="text-xs">
                  {t('auth.email', 'Email')}
                </Label>
                <Input
                  id="resend-email"
                  type="email"
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="you@example.com"
                />
                <Button
                  type="button"
                  className="w-full"
                  disabled={resending || !resendEmail.trim()}
                  onClick={async () => {
                    setResending(true);
                    setResendSuccess(false);
                    try {
                      const res = await authClient.sendVerificationEmail({
                        email: resendEmail.trim(),
                        callbackURL: '/verify-email',
                      });
                      if (res?.error) {
                        setErrorMessage(
                          res.error.message ||
                            t(
                              'auth.resendVerificationFailed',
                              'Could not send verification email.'
                            )
                        );
                      } else {
                        setResendSuccess(true);
                      }
                    } catch (err) {
                      setErrorMessage(
                        err instanceof Error
                          ? err.message
                          : t(
                              'auth.resendVerificationFailed',
                              'Could not send verification email.'
                            )
                      );
                    } finally {
                      setResending(false);
                    }
                  }}
                >
                  {resending
                    ? t('auth.resendingVerification', 'Sending...')
                    : t(
                        'auth.resendVerificationEmail',
                        'Resend verification email'
                      )}
                </Button>
                {resendSuccess && (
                  <p className="text-xs text-green-600 dark:text-green-400">
                    {t(
                      'auth.verificationEmailResent',
                      'Verification email sent. Please check your inbox.'
                    )}
                  </p>
                )}
              </div>
              <Button
                variant="outline"
                onClick={() => navigate('/auth')}
                className="w-full"
              >
                {t('auth.backToLogin', 'Back to Sign In')}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
