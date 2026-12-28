import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  useAccountRequests,
  useCancelRecovery,
} from '@/hooks/Account/useAccount';

/**
 * Shown on every page: a reset someone started on this account (with Cancel),
 * and requests waiting for an answer. The warning is about the signed-in
 * account, so it stays while acting for someone else.
 */
export function AccountNoticeBanner({
  showRequests,
}: {
  showRequests: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { data } = useAccountRequests();
  // Settings lists the requests themselves, so only the reset warning shows there.
  const { pathname } = useLocation();
  const listedBelow = !showRequests || pathname.startsWith('/settings');
  const cancel = useCancelRecovery(
    t('account.recovery.cancelled', 'The reset was cancelled.')
  );
  if (!data) return null;

  const waiting = listedBelow
    ? 0
    : (data.shares?.length ?? 0) +
      (data.parentRequests?.length ?? 0) +
      (data.recoveryContactRequests?.length ?? 0);
  const resets = data.recoveryRequests ?? [];
  if (waiting === 0 && resets.length === 0) return null;

  return (
    <div className="space-y-2 mb-4">
      {resets.map((reset) => (
        <div
          key={reset.id}
          role="alert"
          className="flex flex-col gap-2 rounded-md border border-destructive bg-destructive/10 p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="flex items-center gap-2 text-sm">
            <ShieldAlert className="h-4 w-4 shrink-0 text-destructive" />
            {t('account.banner.reset', {
              name: reset.contact_name ?? reset.contact_email,
              date: new Date(reset.available_at).toLocaleDateString(
                i18n.resolvedLanguage || i18n.language
              ),
              defaultValue:
                '{{name}} started a password reset for your account. They get the link on {{date}} unless you cancel.',
            })}
          </p>
          <Button
            size="sm"
            variant="destructive"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(reset.id)}
          >
            {t('account.banner.cancelReset', 'Cancel the reset')}
          </Button>
        </div>
      ))}
      {waiting > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 p-3 text-sm">
          <span>
            {t('account.banner.requests', {
              count: waiting,
              defaultValue: 'Requests waiting for your answer: {{count}}',
            })}
          </span>
          <Button asChild size="sm" variant="outline">
            <Link to="/settings">{t('account.banner.review', 'Review')}</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
