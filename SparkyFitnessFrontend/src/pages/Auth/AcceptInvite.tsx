import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ACCOUNT_PASSWORD_MAX_LENGTH,
  ACCOUNT_PASSWORD_MIN_LENGTH,
} from '@workspace/shared';
import { useAcceptInvite, useFindInvite } from '@/hooks/Account/useAccount';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** Where an invite link lands: the person sets their own name and password. */
const AcceptInvite = () => {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const invite = useFindInvite(token);
  const accept = useAcceptInvite();

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">SparkyFitness</CardTitle>
          <CardDescription>
            {t('account.invite.title', 'Set up your account')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {invite.isError && (
            <p>
              {t(
                'account.invite.invalid',
                'This invite link is not valid any more. Ask for a new one.'
              )}
            </p>
          )}
          {accept.data && (
            <p>
              {accept.data.verificationRequired
                ? t(
                    'account.invite.verify',
                    'Account created. Check your email to verify your address, then sign in.'
                  )
                : t('account.invite.done', 'Account created. You can sign in.')}
            </p>
          )}
          {invite.data && !accept.data && (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                accept.mutate({ token, name, password });
              }}
            >
              <p className="text-muted-foreground">{invite.data.email}</p>
              <div className="space-y-1">
                <Label htmlFor="invite-name">
                  {t('account.child.name', 'Name')}
                </Label>
                <Input
                  id="invite-name"
                  required
                  autoComplete="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="invite-password">
                  {t('account.child.password', 'Password')}
                </Label>
                <Input
                  id="invite-password"
                  type="password"
                  required
                  autoComplete="new-password"
                  minLength={ACCOUNT_PASSWORD_MIN_LENGTH}
                  maxLength={ACCOUNT_PASSWORD_MAX_LENGTH}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <Button
                type="submit"
                className="w-full"
                disabled={accept.isPending}
              >
                {t('account.child.create', 'Create account')}
              </Button>
            </form>
          )}
          <div className="text-center">
            <Link to="/login" className="text-primary hover:underline">
              {t('auth.forgotPasswordPage.backToSignIn', 'Back to Sign In')}
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default AcceptInvite;
