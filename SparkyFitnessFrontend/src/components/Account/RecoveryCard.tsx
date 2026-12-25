import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_RECOVERY_WAIT_DAYS,
  RECOVERY_WAIT_DAYS,
} from '@workspace/shared';
import { usePasswordConfirm } from '@/components/Account/PasswordConfirmDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import {
  useAddRecoveryContact,
  useChildAccounts,
  useClaimedLink,
  useClaimRecovery,
  useConfirmRecoveryContact,
  useGenerateRecoveryCodes,
  useRecoveryStatus,
  useRemoveRecoveryContact,
  useStartRecovery,
  useUpdateRecoveryContact,
} from '@/hooks/Account/useAccount';

const MAX_RECOVERY_CONTACTS = 3;

/** Ways back in without email or an admin: codes and trusted contacts. */
export function RecoveryCard() {
  const { t, i18n } = useTranslation();
  const { data } = useRecoveryStatus();
  const isChild = useChildAccounts().data?.isChild;
  const { askPassword, passwordDialog } = usePasswordConfirm();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [email, setEmail] = useState('');
  const [waitDays, setWaitDays] = useState<number>(DEFAULT_RECOVERY_WAIT_DAYS);
  const { data: link } = useClaimedLink();

  const generate = useGenerateRecoveryCodes();
  const addContact = useAddRecoveryContact(
    t('account.recovery.requestSent', 'Request sent.')
  );
  const updateContact = useUpdateRecoveryContact(
    t('account.recovery.waitSaved', 'Waiting period saved.')
  );
  const removeContact = useRemoveRecoveryContact();
  const confirmContact = useConfirmRecoveryContact();
  const startReset = useStartRecovery(
    t('account.recovery.started', 'Started. They have been told.')
  );
  const claim = useClaimRecovery();

  const handleGenerate = async () => {
    const password = await askPassword();
    if (password === null) return;
    const result = await generate.mutateAsync(password).catch(() => null);
    if (result) setCodes(result.codes);
  };

  const handleAddContact = async (event: React.FormEvent) => {
    event.preventDefault();
    const password = await askPassword();
    if (password === null) return;
    addContact.mutate(
      { email, waitDays, password },
      { onSuccess: () => setEmail('') }
    );
  };

  const handleWaitChange = async (id: string, days: number) => {
    const password = await askPassword();
    if (password !== null) {
      updateContact.mutate({ id, waitDays: days, password });
    }
  };

  const handleConfirmContact = async (id: string) => {
    const password = await askPassword();
    if (password !== null) confirmContact.mutate({ id, password });
  };

  const date = (value: string) =>
    new Date(value).toLocaleString(i18n.resolvedLanguage || i18n.language);

  const waitOptions = RECOVERY_WAIT_DAYS.map((days) => (
    <option key={days} value={days}>
      {t('account.recovery.days', {
        count: days,
        defaultValue: '{{count}} days',
      })}
    </option>
  ));

  return (
    <div className="space-y-4 text-sm">
      {passwordDialog}

      <div className="space-y-2">
        <h4 className="font-medium">
          {t('account.recovery.codesTitle', 'Recovery codes')}
        </h4>
        <p className="text-muted-foreground">
          {t(
            'account.recovery.codesHelp',
            'Each code works once: at the two-factor step, or to reset a forgotten password. Resetting a password with a code cancels the rest. New codes replace the old ones.'
          )}
        </p>
        <p>
          {t('account.recovery.remaining', {
            count: data?.codesRemaining ?? 0,
            defaultValue: 'Unused codes: {{count}}',
          })}
        </p>
        {codes && (
          <div className="space-y-2 rounded-md border p-3">
            <p>
              {t(
                'account.recovery.shownOnce',
                'Copy these now. They are not shown again.'
              )}
            </p>
            <pre className="font-mono whitespace-pre-wrap">
              {codes.join('\n')}
            </pre>
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}
            >
              {t('account.recovery.copy', 'Copy')}
            </Button>
          </div>
        )}
        <Button
          size="sm"
          onClick={handleGenerate}
          disabled={generate.isPending}
        >
          {t('account.recovery.newCodes', 'Create new codes')}
        </Button>
      </div>

      {!isChild && (
        <>
          <Separator />
          <div className="space-y-2">
            <h4 className="font-medium">
              {t('account.recovery.contactTitle', 'Trusted contacts')}
            </h4>
            <p className="text-muted-foreground">
              {t(
                'account.recovery.contactHelp',
                'Up to three people. Any one of them can start a password reset for you; after their waiting period they get a link, unless you cancel. They could take over your account, so choose people you trust completely; a coach is a poor choice. They never see your data this way.'
              )}
            </p>
            {data?.contacts.map((contact) => (
              <div
                key={contact.id}
                className="flex flex-wrap items-center gap-2"
              >
                <span>
                  {contact.email}
                  {contact.status === 'pending' &&
                    ` · ${t('account.recovery.pending', 'Pending')}`}
                  {contact.status === 'accepted' &&
                    ` · ${t('account.child.toConfirm', 'Waiting for you to confirm')}`}
                </span>
                <select
                  aria-label={t('account.recovery.waitFor', {
                    email: contact.email,
                    defaultValue: 'Waiting period for {{email}}',
                  })}
                  className="h-9 rounded-md border bg-background px-2"
                  value={contact.wait_days}
                  disabled={updateContact.isPending}
                  onChange={(event) =>
                    handleWaitChange(contact.id, Number(event.target.value))
                  }
                >
                  {waitOptions}
                </select>
                {contact.status === 'accepted' && (
                  <Button
                    size="sm"
                    onClick={() => handleConfirmContact(contact.id)}
                  >
                    {t('account.child.confirm', 'Confirm')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => removeContact.mutate(contact.id)}
                >
                  {t('account.recovery.remove', 'Remove')}
                </Button>
              </div>
            ))}
            {(data?.contacts.length ?? 0) < MAX_RECOVERY_CONTACTS && (
              <form
                className="flex flex-col gap-2 sm:flex-row sm:items-end"
                onSubmit={handleAddContact}
              >
                <div className="flex-1 space-y-1">
                  <Label htmlFor="recovery-email">
                    {t('account.recovery.email', 'Their email')}
                  </Label>
                  <Input
                    id="recovery-email"
                    type="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="recovery-wait">
                    {t('account.recovery.waitLabel', 'Waiting period')}
                  </Label>
                  <select
                    id="recovery-wait"
                    className="h-10 rounded-md border bg-background px-3"
                    value={waitDays}
                    onChange={(event) =>
                      setWaitDays(Number(event.target.value))
                    }
                  >
                    {waitOptions}
                  </select>
                </div>
                <Button type="submit" disabled={addContact.isPending}>
                  {t('account.recovery.ask', 'Ask them')}
                </Button>
              </form>
            )}
          </div>
        </>
      )}

      {!!data?.trustedBy.length && (
        <>
          <Separator />
          <div className="space-y-2">
            <h4 className="font-medium">
              {t('account.recovery.trustedBy', 'People who trust you')}
            </h4>
            {data.trustedBy.map((person) => (
              <div
                key={person.user_id}
                className="flex flex-wrap items-center gap-2"
              >
                <span>{person.name ?? person.email}</span>
                {!person.request && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (
                        window.confirm(
                          t('account.recovery.startConfirm', {
                            name: person.name ?? person.email,
                            defaultValue:
                              'Start a password reset for {{name}}? Do this only if they asked you to.',
                          })
                        )
                      ) {
                        startReset.mutate(person.user_id);
                      }
                    }}
                  >
                    {t('account.recovery.start', 'Start a reset')}
                  </Button>
                )}
                {person.request &&
                  new Date(person.request.available_at) > new Date() && (
                    <span className="text-muted-foreground">
                      {t('account.recovery.availableAt', {
                        date: date(person.request.available_at),
                        defaultValue: 'Link available {{date}}',
                      })}
                    </span>
                  )}
                {person.request &&
                  new Date(person.request.available_at) <= new Date() && (
                    <Button
                      size="sm"
                      onClick={() => claim.mutate(person.request?.id ?? '')}
                    >
                      {t('account.recovery.getLink', 'Get the link')}
                    </Button>
                  )}
              </div>
            ))}
            {link && (
              <div className="space-y-2 rounded-md border p-3">
                <p>
                  {t(
                    'account.recovery.linkHelp',
                    'Send this link to them. It works once, for 24 hours.'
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
          </div>
        </>
      )}
    </div>
  );
}
