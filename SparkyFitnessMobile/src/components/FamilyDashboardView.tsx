import React, { useCallback, useEffect, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import FamilyDashboardSummary from './FamilyDashboardSummary';
import StatusView from './StatusView';
import { useFamilyDailySummary } from '../hooks';
import { familyUsersQueryKey } from '../hooks/queryKeys';
import { ApiError } from '../services/api/errors';
import type { FamilyDiaryUser } from '../types/familyDiary';
import { familyDiaryUserName } from '../utils/familyDiary';
import { useNativeIOSTabsActive } from '../services/nativeTabBarPreference';
import { useVerticalBar } from '../hooks/useVerticalBar';

interface FamilyDashboardViewProps {
  familyUser: FamilyDiaryUser;
  /** The Dashboard's tab re-tap scrolls this to the top. */
  scrollRef?: React.Ref<ScrollViewInstance>;
  date: string;
  bottomPadding: number;
  /** Space reserved at the top for an overlaid `HideableHeader`. */
  topPadding?: number;
}

/**
 * The Dashboard tab's read-only view of a family member's day, shown in place
 * of the own cards while the profile toggle is on. It never changes the global
 * profile context: it only reads the member's daily summary.
 */
const FamilyDashboardView: React.FC<FamilyDashboardViewProps> = ({
  familyUser,
  scrollRef,
  date,
  bottomPadding,
  topPadding = 0,
}) => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const accentColor = useCSSVariable('--color-accent-primary') as string;
  const usesNativeTabs = useNativeIOSTabsActive();
  const verticalBar = useVerticalBar();
  const [refreshing, setRefreshing] = useState(false);
  const { data, error, isError, isLoading, refetch } = useFamilyDailySummary({
    familyUserId: familyUser.userId,
    date,
    refetchOnFocus: true,
  });
  const displayName = familyDiaryUserName(
    familyUser,
    t('familyDiary.unnamedMember', { defaultValue: 'Family member' })
  );

  // Revoked access: refresh the member list so the Dashboard drops the toggle.
  useEffect(() => {
    if (isError && error instanceof ApiError && error.statusCode === 403) {
      void queryClient.invalidateQueries({ queryKey: familyUsersQueryKey });
      // A denial holds for every day of this member, so drop the other cached
      // days instead of letting them show data access no longer allows.
      // Pending reads are cancelled first so a response authorized before the
      // revocation cannot land in the cache afterwards. The selected day keeps
      // its error so the screen stays on the denial instead of refetching.
      const otherDays = {
        queryKey: ['familyDailySummary', familyUser.userId],
        predicate: (query: { queryKey: readonly unknown[] }) =>
          query.queryKey[2] !== date,
      };
      void queryClient.cancelQueries(otherDays);
      queryClient.removeQueries(otherDays);
    }
  }, [error, isError, queryClient, familyUser.userId, date]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  if (isLoading) {
    return (
      <View
        className="flex-1"
        style={topPadding ? { paddingTop: topPadding } : undefined}
      >
        <StatusView
          loading
          title={t('familyDiary.loadingDashboard', {
            defaultValue: 'Loading family dashboard…',
          })}
        />
      </View>
    );
  }

  if (isError || !data) {
    return (
      <View
        className="flex-1"
        style={topPadding ? { paddingTop: topPadding } : undefined}
      >
        <StatusView
          icon="alert-circle"
          iconTone="danger"
          title={t('familyDiary.loadDashboardFailed', {
            defaultValue: 'Family dashboard unavailable',
          })}
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => void refetch(),
            variant: 'primary',
          }}
        />
      </View>
    );
  }

  return (
    <ScrollView
      ref={scrollRef}
      testID="family-dashboard-view"
      className="flex-1 bg-background"
      style={{ flex: 1 }}
      contentContainerStyle={{
        paddingHorizontal: 16,
        // Room under the large title when a side bar is present, or under an
        // overlaid HideableHeader on custom-tab platforms.
        paddingTop: (usesNativeTabs && verticalBar ? 12 : 0) + topPadding,
        paddingBottom: bottomPadding,
      }}
      showsVerticalScrollIndicator={false}
      contentInsetAdjustmentBehavior={usesNativeTabs ? 'automatic' : 'never'}
      automaticallyAdjustsScrollIndicatorInsets={usesNativeTabs}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          progressViewOffset={topPadding}
          tintColor={accentColor || '#3B82F6'}
        />
      }
    >
      <View className="mb-3 rounded-xl bg-surface px-4 py-3">
        <Text className="text-sm font-semibold text-text-primary">
          {t('familyDiary.viewingDashboard', {
            name: displayName,
            defaultValue: "Viewing {{name}}'s dashboard",
          })}
        </Text>
        <Text className="text-xs text-text-secondary">
          {t('familyDiary.viewingDashboardHint', {
            defaultValue: 'Read-only',
          })}
        </Text>
      </View>
      <FamilyDashboardSummary data={data} date={date} />
    </ScrollView>
  );
};

export default FamilyDashboardView;
