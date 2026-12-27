import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Button from './ui/Button';
import { useAccountNotices } from '../hooks/useAccountNotices';
import { useServerConfigs } from '../hooks/useServerConfigs';
import type { AccountRequestKind } from '../services/api/accountApi';

interface Item {
  kind: AccountRequestKind;
  id: string;
  text: string;
  details?: string;
}

/** Shows nothing unless something is waiting for the signed-in person. */
export default function AccountNoticeCard() {
  const { t, i18n } = useTranslation();
  const { data, answer, cancelRecovery } = useAccountNotices();
  // The server takes an answer only from a signed-in session, not an API key.
  const apiKeyOnly = useServerConfigs().activeConfig?.authType === 'apiKey';

  const resets = data?.recoveryRequests ?? [];

  const permissionLabels: Record<string, string> = {
    can_manage_diary: t('account.permission.diary', {
      defaultValue: 'Manages Diary',
    }),
    can_manage_checkin: t('account.permission.checkin', {
      defaultValue: 'Manages Check-in',
    }),
    can_manage_medications: t('account.permission.medications', {
      defaultValue: 'Manages Medications',
    }),
    can_manage_symptoms: t('account.permission.symptoms', {
      defaultValue: 'Manages Symptoms',
    }),
    can_view_reports: t('account.permission.reports', {
      defaultValue: 'Views Reports',
    }),
    can_view_social: t('account.permission.social', {
      defaultValue: 'Sees family posts',
    }),
    can_view_food_library: t('account.permission.foodLibrary', {
      defaultValue: 'Food Library',
    }),
    can_view_exercise_library: t('account.permission.exerciseLibrary', {
      defaultValue: 'Exercise Library',
    }),
    share_external_providers: t('account.permission.externalProviders', {
      defaultValue: 'Shares External Providers',
    }),
  };

  const shareDetails = (
    permissions: Record<string, boolean>,
    endDate: string | null
  ) => {
    const list = Object.entries(permissionLabels)
      .filter(([key]) => permissions[key])
      .map(([, label]) => label)
      .join(', ');
    const ends = endDate
      ? t('account.shareUntil', {
          defaultValue: 'Ends on {{date}}',
          date: new Date(endDate).toLocaleDateString(i18n.language),
        })
      : t('account.shareNoEnd', { defaultValue: 'No end date' });
    return `${t('account.sharePermissions', {
      defaultValue: 'You would get: {{list}}',
      list,
    })}\n${ends}`;
  };
  const items: Item[] = [
    ...(data?.shares ?? []).map((share) => ({
      kind: 'share' as const,
      id: share.id,
      text: t('account.shareRequest', {
        defaultValue: '{{name}} ({{email}}) wants to share data with you.',
        name: share.from_name ?? share.from_email,
        email: share.from_email,
      }),
      details: shareDetails(share.access_permissions, share.access_end_date),
    })),
    ...(data?.parentRequests ?? []).map((request) => ({
      kind: 'parent' as const,
      id: request.id,
      text: t('account.parentRequest', {
        defaultValue:
          'You are asked to be a parent of {{name}} ({{email}}). You would be able to see and manage their data until they turn 18.',
        name: request.child_name ?? request.child_email,
        email: request.child_email,
      }),
    })),
    ...(data?.recoveryContactRequests ?? []).map((request) => ({
      kind: 'recovery-contact' as const,
      id: request.user_id,
      text: t('account.contactRequest', {
        defaultValue:
          '{{name}} ({{email}}) asks you to be their trusted contact, to help them back in if they are locked out.',
        name: request.name ?? request.email,
        email: request.email,
      }),
    })),
  ];

  if (items.length === 0 && resets.length === 0) return null;

  return (
    <View className="mb-3">
      {resets.map((reset) => (
        <View
          key={reset.id}
          className="mb-2 rounded-2xl bg-bg-danger p-4"
          accessibilityRole="alert"
        >
          <Text className="text-sm text-text-danger mb-3">
            {t('account.resetStarted', {
              defaultValue:
                '{{name}} started a password reset for your account. They get the link on {{date}} unless you cancel.',
              name: reset.contact_name ?? reset.contact_email,
              date: new Date(reset.available_at).toLocaleDateString(
                i18n.language
              ),
            })}
          </Text>
          <Button
            variant="primary"
            loading={cancelRecovery.isPending}
            onPress={() => cancelRecovery.mutate(reset.id)}
          >
            {t('account.cancelReset', { defaultValue: 'Cancel the reset' })}
          </Button>
        </View>
      ))}
      {items.map((item) => (
        <View
          key={`${item.kind}-${item.id}`}
          className="mb-2 rounded-2xl border border-accent-primary bg-accent-primary/10 p-4"
        >
          <Text className="text-sm text-text-primary mb-2">{item.text}</Text>
          {item.details ? (
            <Text className="text-sm text-text-secondary mb-2">
              {item.details}
            </Text>
          ) : null}
          {apiKeyOnly ? (
            <Text className="text-sm text-text-secondary">
              {t('account.useWebsite', {
                defaultValue:
                  "You are connected with an API key. Answer this on your server's website.",
              })}
            </Text>
          ) : (
            <View className="flex-row justify-end">
              <Button
                variant="link"
                disabled={answer.isPending}
                onPress={() =>
                  answer.mutate({ kind: item.kind, id: item.id, accept: false })
                }
              >
                {t('account.decline', { defaultValue: 'Decline' })}
              </Button>
              <Button
                variant="primary"
                disabled={answer.isPending}
                onPress={() =>
                  answer.mutate({ kind: item.kind, id: item.id, accept: true })
                }
                className="ml-3 py-2"
              >
                {t('account.accept', { defaultValue: 'Accept' })}
              </Button>
            </View>
          )}
        </View>
      ))}
    </View>
  );
}
