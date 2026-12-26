import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useAccountInvites,
  useCreateInvite,
  useRevokeInvite,
} from '@/hooks/Account/useAccount';

/** Invite someone by email. They choose their own name and password. */
export const AccountInvites = ({
  askPassword,
}: {
  askPassword: () => Promise<string | null>;
}) => {
  const { t, i18n } = useTranslation();
  const { data } = useAccountInvites();
  const [email, setEmail] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const create = useCreateInvite();
  const revoke = useRevokeInvite();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const currentPassword = await askPassword();
    if (currentPassword === null) return;
    setLink(null);
    create.mutate(
      { email, currentPassword },
      {
        onSuccess: (result) => {
          setLink(result.link);
          setEmail('');
        },
      }
    );
  };

  return (
    <div className="space-y-3 text-sm">
      <form className="flex items-end gap-2" onSubmit={submit}>
        <div className="flex-1 space-y-1">
          <Label htmlFor="invite-email">
            {t('admin.userManagement.inviteLabel', 'Invite someone by email')}
          </Label>
          <Input
            id="invite-email"
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <Button type="submit" size="sm" disabled={create.isPending}>
          {t('admin.userManagement.invite', 'Invite')}
        </Button>
      </form>
      {link && (
        <div className="space-y-2 rounded-md border p-3">
          <p>
            {t(
              'admin.userManagement.inviteLink',
              'Email is not set up, so send this link yourself. It works once, for 7 days.'
            )}
          </p>
          <p className="break-all font-mono">{link}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => navigator.clipboard?.writeText(link)}
          >
            {t('account.recovery.copy', 'Copy')}
          </Button>
        </div>
      )}
      {data?.invites.map((invite) => (
        <div key={invite.id} className="flex flex-wrap items-center gap-2">
          <span>{invite.email}</span>
          <span className="text-muted-foreground">
            {t('admin.userManagement.inviteExpires', {
              date: new Date(invite.expires_at).toLocaleDateString(
                i18n.resolvedLanguage || i18n.language
              ),
              defaultValue: 'expires {{date}}',
            })}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => revoke.mutate(invite.id)}
          >
            {t('admin.userManagement.revokeInvite', 'Revoke')}
          </Button>
        </div>
      ))}
    </div>
  );
};
