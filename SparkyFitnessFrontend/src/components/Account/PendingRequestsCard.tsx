import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from '@/hooks/use-toast';
import {
  useAccountRequests,
  useAnswerRequest,
} from '@/hooks/Account/useAccount';

interface Item {
  kind: 'share' | 'parent' | 'recovery-contact';
  id: string;
  text: string;
  details?: string[];
}

/** Requests other people sent this account. Nothing starts until accepted. */
export function PendingRequestsCard() {
  const { t, i18n } = useTranslation();
  const { data } = useAccountRequests();
  const answer = useAnswerRequest();

  const permissionLabels: Record<string, string> = {
    can_manage_diary: t('settings.familyAccess.managesDiary', 'Manages Diary'),
    can_manage_checkin: t(
      'settings.familyAccess.managesCheckin',
      'Manages Check-in'
    ),
    can_manage_medications: t(
      'settings.familyAccess.managesMedications',
      'Manages Medications'
    ),
    can_manage_symptoms: t(
      'settings.familyAccess.managesSymptoms',
      'Manages Symptoms'
    ),
    can_view_reports: t('settings.familyAccess.viewsReports', 'Views Reports'),
    can_view_social: t('settings.familyAccess.seesSocial', 'Sees family posts'),
    can_view_food_library: t(
      'settings.familyAccess.foodLibrary',
      'Food Library'
    ),
    can_view_exercise_library: t(
      'settings.familyAccess.exerciseLibrary',
      'Exercise Library'
    ),
    share_external_providers: t(
      'settings.familyAccess.sharesExternalProviders',
      'Shares External Providers'
    ),
  };

  const shareDetails = (
    permissions: Record<string, boolean>,
    endDate: string | null
  ) => [
    t('account.requests.permissions', {
      list: Object.entries(permissionLabels)
        .filter(([key]) => permissions[key])
        .map(([, label]) => label)
        .join(', '),
      defaultValue: 'You would get: {{list}}',
    }),
    endDate
      ? t('account.requests.until', {
          date: new Date(endDate).toLocaleDateString(
            i18n.resolvedLanguage || i18n.language
          ),
          defaultValue: 'Ends on {{date}}',
        })
      : t('account.requests.noEnd', 'No end date'),
  ];

  const items: Item[] = [
    ...(data?.shares ?? []).map((share) => ({
      kind: 'share' as const,
      id: share.id,
      text: t('account.requests.share', {
        name: share.from_name ?? share.from_email,
        email: share.from_email,
        defaultValue: '{{name}} ({{email}}) wants to share data with you.',
      }),
      details: shareDetails(share.access_permissions, share.access_end_date),
    })),
    ...(data?.parentRequests ?? []).map((request) => ({
      kind: 'parent' as const,
      id: request.id,
      text: t('account.requests.parent', {
        name: request.child_name ?? request.child_email,
        email: request.child_email,
        defaultValue:
          'You are asked to be a parent of {{name}} ({{email}}). You would be able to see and manage their data until they turn 18.',
      }),
    })),
    ...(data?.recoveryContactRequests ?? []).map((request) => ({
      kind: 'recovery-contact' as const,
      id: request.user_id,
      text: t('account.requests.recoveryContact', {
        name: request.name ?? request.email,
        email: request.email,
        defaultValue:
          '{{name}} ({{email}}) asks you to be their trusted contact, to help them back in if they are locked out.',
      }),
    })),
  ];

  const respond = (item: Item, accept: boolean) =>
    answer.mutate(
      { kind: item.kind, id: item.id, accept },
      {
        onSuccess: (result) => {
          if (result?.needsConfirmation) {
            toast({
              description: t(
                'account.requests.needsConfirmation',
                'Accepted. It starts once they confirm it is you.'
              ),
            });
          }
        },
      }
    );

  if (items.length === 0) return null;

  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle className="text-lg">
          {t('account.requests.title', 'Waiting for your answer')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {items.map((item) => (
          <div
            key={`${item.kind}-${item.id}`}
            className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="text-sm">
              <p>{item.text}</p>
              {item.details?.map((line) => (
                <p key={line} className="text-muted-foreground">
                  {line}
                </p>
              ))}
            </div>
            <div className="flex gap-2 shrink-0">
              <Button
                size="sm"
                disabled={answer.isPending}
                onClick={() => respond(item, true)}
              >
                {t('account.requests.accept', 'Accept')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={answer.isPending}
                onClick={() => respond(item, false)}
              >
                {t('account.requests.decline', 'Decline')}
              </Button>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
