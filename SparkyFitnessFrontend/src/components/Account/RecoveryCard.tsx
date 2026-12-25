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
  useChildAccounts,
  useClaimRecovery,
  useConfirmRecoveryContact,
  useGenerateRecoveryCodes,
  useRecoveryStatus,
  useRemoveRecoveryContact,
  useSetRecoveryContact,
  useStartRecovery,
} from '@/hooks/Account/useAccount';

/** Ways back in without email or an admin: codes and a trusted contact. */
export function RecoveryCard() {
  const { t, i18n } = useTranslation();
  const { data } = useRecoveryStatus();
  const isChild = useChildAccounts().data?.isChild;
  const { askPassword, passwordDialog } = usePasswordConfirm();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [email, setEmail] = useState('');
  const [waitDays, setWaitDays] = useState<number>(DEFAULT_RECOVERY_WAIT_DAYS);
  const [link, setLink] = useState<string | null>(null);

  const generate = useGenerateRecoveryCodes();
  const setContact = useSetRecoveryContact(
    t('account.recovery.requestSent', 'Request sent.')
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

  const handleSetContact = async (event: React.FormEvent) => {
    event.preventDefault();
    const password = await askPassword();
    if (password === null) return;
    setContact.mutate(
      { email, waitDays, password },
      { onSuccess: () => setEmail('') }
    );
  };

  const handleConfirmContact = async () => {
    const password = await askPassword();
    if (password !== null) confirmContact.mutate(password);
  };

  const date = (value: string) =>
    new Date(value).toLocaleString(i18n.resolvedLanguage || i18n.language);

  return (
    <div className="space-y-4 text-sm">
      {passwordDialog}

      {isChild ? (
        <p className="text-muted-foreground">
          {t(
            'account.recovery.childNote',
            'This is a child account. A parent resets the password.'
          )}
        </p>
      ) : (
        <>
          <div className="space-y-2">
            <h4 className="font-medium">
              {t('account.recovery.codesTitle', 'Recovery codes')}
            </h4>
            <p className="text-muted-foreground">
              {t(
                'account.recovery.codesHelp',
                'Each code resets a forgotten password once. Keep them somewhere safe. New codes replace the old ones.'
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
                  onClick={() =>
                    navigator.clipboard?.writeText(codes.join('\n'))
                  }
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

          <Separator />

          <div className="space-y-2">
            <h4 className="font-medium">
              {t('account.recovery.contactTitle', 'Trusted contact')}
            </h4>
            <p className="text-muted-foreground">
              {t(
                'account.recovery.contactHelp',
                'This person can start a password reset for you. After the waiting period they get a link, unless you cancel. They could take over your account, so choose someone you trust completely; a coach is a poor choice. They never see your data this way.'
              )}
            </p>
            {data?.contact ? (
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  {data.contact.email} ·{' '}
                  {t('account.recovery.wait', {
                    count: data.contact.wait_days,
                    defaultValue: 'waits {{count}} days',
                  })}
                  {data.contact.status === 'pending' &&
                    ` · ${t('account.recovery.pending', 'Pending')}`}
                  {data.contact.status === 'accepted' &&
                    ` · ${t('account.child.toConfirm', 'Waiting for you to confirm')}`}
                </span>
                {data.contact.status === 'accepted' && (
                  <Button size="sm" onClick={handleConfirmContact}>
                    {t('account.child.confirm', 'Confirm')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => removeContact.mutate()}
                >
                  {t('account.recovery.remove', 'Remove')}
                </Button>
              </div>
            ) : (
              <form
                className="flex flex-col gap-2 sm:flex-row sm:items-end"
                onSubmit={handleSetContact}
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
                    {RECOVERY_WAIT_DAYS.map((days) => (
                      <option key={days} value={days}>
                        {t('account.recovery.days', {
                          count: days,
                          defaultValue: '{{count}} days',
                        })}
                      </option>
                    ))}
                  </select>
                </div>
                <Button type="submit" disabled={setContact.isPending}>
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
                      onClick={async () => {
                        const result = await claim
                          .mutateAsync(person.request?.id ?? '')
                          .catch(() => null);
                        if (result) setLink(result.link);
                      }}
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
