import { useTranslation } from 'react-i18next';
import { useAccountHistory } from '@/hooks/Account/useAccount';

/** Who did what to this account over the last 12 months. */
export function AccountHistoryCard() {
  const { t, i18n } = useTranslation();
  const { data, isLoading } = useAccountHistory();

  const labels: Record<string, string> = {
    account_opened: t('account.history.opened', 'Opened your account'),
    admin_signed_in: t(
      'account.history.adminSignedIn',
      'An admin signed in as you'
    ),
    USER_STATUS_UPDATED: t(
      'account.history.status',
      'Enabled or disabled your account'
    ),
    USER_ROLE_UPDATED: t('account.history.role', 'Changed your role'),
    USER_FULL_NAME_UPDATED: t('account.history.name', 'Changed your name'),
    USER_PASSWORD_RESET_INITIATED: t(
      'account.history.passwordEmail',
      'Sent you a password reset email'
    ),
    USER_MFA_RESET: t('account.history.mfa', 'Reset your two-step sign-in'),
    USER_SAMPLE_DATA_SEEDED: t(
      'account.history.sampleDataAdded',
      'Replaced your data with sample data'
    ),
    USER_SAMPLE_DATA_REMOVED: t(
      'account.history.sampleDataRemoved',
      'Removed your data'
    ),
    requested: t('account.history.shareRequested', 'Asked to share data'),
    updated: t('account.history.shareUpdated', 'Changed a sharing rule'),
    removed: t('account.history.shareRemoved', 'Removed a sharing rule'),
    accepted: t('account.history.shareAccepted', 'Accepted a sharing request'),
    declined: t('account.history.shareDeclined', 'Declined a sharing request'),
    confirmed: t('account.history.shareConfirmed', 'Confirmed a person'),
    account_created: t('account.history.childCreated', 'Created this account'),
    parent_invited: t('account.history.parentInvited', 'Invited a parent'),
    parent_accepted: t('account.history.parentAccepted', 'Became your parent'),
    parent_declined: t(
      'account.history.parentDeclined',
      'Declined to be your parent'
    ),
    parent_confirmed: t(
      'account.history.parentConfirmed',
      'Confirmed a parent'
    ),
    parent_left: t('account.history.parentLeft', 'Stopped being your parent'),
    date_of_birth_changed: t(
      'account.history.dob',
      'Changed your date of birth'
    ),
    password_changed: t('account.history.password', 'Set a new password'),
    codes_created: t('account.history.codes', 'Created recovery codes'),
    code_used: t('account.history.codeUsed', 'A recovery code was used'),
    contact_chosen: t('account.history.contactChosen', 'Chose a contact'),
    contact_confirmed: t(
      'account.history.contactConfirmed',
      'Confirmed a trusted contact'
    ),
    contact_wait_changed: t(
      'account.history.contactWaitChanged',
      'Changed a waiting period'
    ),
    contact_removed: t('account.history.contactRemoved', 'Removed the contact'),
    contact_accepted: t(
      'account.history.contactAccepted',
      'Agreed to be your trusted contact'
    ),
    contact_declined: t(
      'account.history.contactDeclined',
      'Declined to be your trusted contact'
    ),
    reset_started: t('account.history.resetStarted', 'Started a reset'),
    reset_cancelled: t('account.history.resetCancelled', 'Cancelled a reset'),
    reset_link_issued: t('account.history.resetLink', 'Took the reset link'),
  };

  if (isLoading) return <p>{t('common.loading', 'Loading...')}</p>;
  if (!data?.events.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('account.history.empty', 'Nothing to show yet.')}
      </p>
    );
  }

  return (
    <ul className="divide-y text-sm">
      {data.events.map((event) => {
        const action =
          typeof event.details['action'] === 'string'
            ? event.details['action']
            : event.event_type;
        const email =
          typeof event.details['email'] === 'string'
            ? event.details['email']
            : null;
        return (
          <li
            key={event.id}
            className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between"
          >
            <span>
              <span className="font-medium">
                {labels[action] ??
                  t('account.history.other', 'Changed your account')}
              </span>
              {email ? ` · ${email}` : ''}
              <span className="text-muted-foreground">
                {' '}
                {event.actor_email
                  ? t('account.history.by', {
                      name: event.actor_name ?? event.actor_email,
                      defaultValue: 'by {{name}}',
                    })
                  : ''}
              </span>
            </span>
            <span className="text-muted-foreground shrink-0">
              {new Date(event.created_at).toLocaleString(
                i18n.resolvedLanguage || i18n.language
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
