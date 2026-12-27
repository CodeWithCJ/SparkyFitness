import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useRecoverWithCode } from '@/hooks/Account/useAccount';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** A forgotten password without email: one recovery code opens the reset page. */
export const RecoveryCodeForm = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const recover = useRecoverWithCode();

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        recover.mutate(
          { email, code },
          {
            onSuccess: ({ token }) =>
              navigate(`/reset-password?token=${encodeURIComponent(token)}`),
          }
        );
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="recovery-code-email">
          {t('auth.forgotPasswordPage.email', 'Email')}
        </Label>
        <Input
          id="recovery-code-email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="recovery-code">
          {t('account.recovery.code', 'Recovery code')}
        </Label>
        <Input
          id="recovery-code"
          required
          autoComplete="off"
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      </div>
      <Button type="submit" className="w-full" disabled={recover.isPending}>
        {t('account.recovery.useCode', 'Reset with this code')}
      </Button>
    </form>
  );
};
