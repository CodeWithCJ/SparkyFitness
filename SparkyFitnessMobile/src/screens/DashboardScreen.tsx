import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import { isShownByFeature } from '@workspace/shared';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  RefreshControl,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import {
  useHideTabBarOnScroll,
  useShowTabBarOnChange,
} from '../hooks/useHideTabBarOnScroll';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import ActionSheet, {
  type ActionSheetItem,
  type ActionSheetRef,
} from '../components/ActionSheet';
import DateNavigator from '../components/DateNavigator';
import HideableHeader, {
  DEFAULT_HIDEABLE_HEADER_HEIGHT,
} from '../components/HideableHeader';
import { useHideNativeHeaderOnScroll } from '../hooks/useHideNativeHeaderOnScroll';
import FamilyDashboardView from '../components/FamilyDashboardView';
import HydrationReminderReconciler from '../components/HydrationReminderReconciler';
import CustomWaterAmountSheet from '../components/CustomWaterAmountSheet';
import { useBackgroundWaterSync } from '../hooks/useBackgroundWaterSync';
import { oralCareQueryKeyRoot } from '../hooks/useOralCare';
import YearInReviewCard from '../components/YearInReviewCard';
import { routinesQueryKeyRoot } from '../hooks/useRoutines';
import { challengesQueryKeyRoot } from '../hooks/useChallenges';
import { DASHBOARD_TWO_COLUMN_MIN_WIDTH } from '../components/ReadableWidthLayout';
import StatusView from '../components/StatusView';
import { ServerStatusView } from '../components/ServerGate';
import { useVersionWarning } from '../hooks/useVersionWarning';
import VersionWarningBanner from '../components/VersionWarningBanner';
import AccountNoticeCard from '../components/AccountNoticeCard';
import OfflineBanner from '../components/OfflineBanner';
import {
  fastingRootQueryKey,
  medicationsRootQueryKey,
  useDailySummary,
  useFamilyUsers,
  useServerConnection,
  useWidgetSync,
} from '../hooks';
import { familyDiaryUserName } from '../utils/familyDiary';
import { useCheckInPhotoDates } from '../hooks/useCheckInPhotos';
import {
  cyclesQueryKey,
  fastingCurrentQueryKey,
  moodEntriesRootQueryKey,
  labLatestQueryKey,
  labMarkersQueryKey,
  pregnancyCurrentQueryKey,
  pregnancyOverviewQueryKey,
  trainingLoadRootQueryKey,
  waterContainersQueryKey,
  customReportsQueryKey,
  customReportDataQueryKeyRoot,
  familyUsersQueryKey,
  accountRequestsQueryKey,
  symptomEntriesRootQueryKey,
  symptomOngoingQueryKey,
  fitnessFatigueRootQueryKey,
  coachUnreadQueryKey,
  checkInPhotosRootQueryKey,
  externalProvidersQueryKey,
  bloodAlcoholRootQueryKey,
  dailySummaryQueryKey,
  bowelTrackingQueryKeyRoot,
} from '../hooks/queryKeys';
import { refreshCycleSettings } from '../hooks/useCycleSettings';
import { useDateColumnCollapsed } from '../hooks/useDateColumnCollapsed';
import { crossfadeHeaderColumn } from '../../modules/side-bar-metrics';
import { useHeaderActionColors } from '../hooks/useHeaderActionColors';
import { useNativeIOSTabsActive } from '../services/nativeTabBarPreference';
import { useVerticalBar } from '../hooks/useVerticalBar';
import {
  useAppPreferencesStore,
  whenPreferencesHydrated,
} from '../stores/appPreferencesStore';
import { useDiaryDateStore } from '../stores/diaryDateStore';
import { dashboardCardDefinition } from '../constants/dashboardCards';
import { openingDashboardPage } from '../utils/dashboardLayout';
import DashboardPageBar from '../components/dashboard/DashboardPageBar';
import DashboardGrid from '../components/dashboard/DashboardGrid';
import { refreshDashboardCards } from '../utils/refreshDashboardCards';
import { useToday } from '../hooks/useDeviceClock';
import Button from '../components/ui/Button';
import { cleanDashboardImages } from '../services/dashboardImages';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import type { RootStackParamList, TabParamList } from '../types/navigation';
import { formatDateLabel, getDateRelationToToday } from '../utils/dateUtils';
import { setNativeHeaderDatePickerOptions } from '../utils/nativeHeaderDatePicker';
import type { NativeHeaderNavigation } from '../utils/nativeHeaderItems';
import { useDashboardCards } from '../hooks/useDashboardCards';

const DashboardCardGallery = __DEV__
  ? React.lazy(
      async () =>
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
        require('../components/dashboard/DashboardCardGallery') as typeof import('../components/dashboard/DashboardCardGallery')
    )
  : null;

type DashboardScreenProps = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Dashboard'>,
  NativeStackScreenProps<RootStackParamList>
>;

const DashboardScreen: React.FC<DashboardScreenProps> = ({ navigation }) => {
  const { t, i18n: translationI18n } = useTranslation();
  const dateLocale = translationI18n.language.startsWith('pl')
    ? 'pl-PL'
    : 'en-US';
  const queryClient = useQueryClient();
  const selectedDate = useDiaryDateStore((s) => s.selectedDate);
  const setSelectedDate = useDiaryDateStore((s) => s.setSelectedDate);
  const goToPreviousDay = useDiaryDateStore((s) => s.goToPreviousDay);
  const goToNextDay = useDiaryDateStore((s) => s.goToNextDay);
  const goToToday = useDiaryDateStore((s) => s.goToToday);
  const syncTodayRollover = useDiaryDateStore((s) => s.syncTodayRollover);
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const calendarRef = useRef<CalendarSheetRef>(null);

  // Only reset to today when the calendar day has actually changed (midnight rollover)
  useFocusEffect(
    useCallback(() => {
      syncTodayRollover();
    }, [syncTodayRollover])
  );

  // Re-tapping the active Dashboard tab acts as a quick return to
  // today's summary and the top of the screen.
  useEffect(() => {
    return navigation.addListener('tabPress', () => {
      if (navigation.isFocused()) {
        goToToday();
        scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      }
    });
  }, [navigation, goToToday]);
  // The photo-day markers are fetched on first calendar open rather than at
  // mount: a user who never opens the picker should not pay a request for it.
  const [calendarOpened, setCalendarOpened] = useState(false);
  const { dates: photoDates } = useCheckInPhotoDates(calendarOpened);
  const openCalendar = useCallback(() => {
    setCalendarOpened(true);
    calendarRef.current?.present();
  }, []);
  const handleCalendarSelect = useCallback(
    (date: string) => setSelectedDate(date),
    [setSelectedDate]
  );
  const usesNativeTabs = useNativeIOSTabsActive();
  const { width: windowWidth } = useWindowDimensions();
  const twoColumnCards = windowWidth >= DASHBOARD_TWO_COLUMN_MIN_WIDTH;
  const insets = useSafeAreaInsets();
  // The system's own vertical bar, not just side insets: a notched iPhone in
  // landscape has insets and keeps horizontal bars.
  const verticalBar = useVerticalBar();
  // A live activity lengthens the status cluster in a side-bar pose and can
  // push the date buttons onto the Add button; then only the calendar stays.
  const dateColumnCollapsed = useDateColumnCollapsed(verticalBar);
  const lastDateCollapsedRef = useRef<boolean | null>(null);
  const { defaultColor: nativeHeaderActionColor } = useHeaderActionColors();
  const datePastColor =
    (useCSSVariable('--color-date-past') as string) || '#f97316';
  const dateFutureColor =
    (useCSSVariable('--color-date-future') as string) || '#0ea5e9';

  const {
    isConnected,
    isLoading: isConnectionLoading,
    status: connectionStatus,
    refetch: recheckConnection,
    connectedServer,
  } = useServerConnection();
  // Keep the version check mounted while switching days and loading summaries.
  const versionNotice = useVersionWarning(connectedServer);
  // With the server away the Dashboard shows what the phone holds: the day's
  // totals (the last copy plus what is waiting to upload) and the water card.
  const isOffline = !isConnectionLoading && connectionStatus === 'unreachable';
  const familySheetRef = useRef<ActionSheetRef>(null);
  const [viewingFamilyUserId, setViewingFamilyUserId] = useState<string | null>(
    null
  );
  const { data: familyUsers = [] } = useFamilyUsers({
    enabled: isConnected,
    refetchOnFocus: true,
  });
  const hasFamilyUsers = isConnected && familyUsers.length > 0;
  // Derived from the live member list, so a member whose access was revoked
  // drops out of the toggle without an effect.
  const viewingFamilyUser =
    (isConnected &&
      familyUsers.find((user) => user.userId === viewingFamilyUserId)) ||
    null;
  const unnamedMember = t('familyDiary.unnamedMember', {
    defaultValue: 'Family member',
  });
  const familyToggleLabel = viewingFamilyUser
    ? t('dashboard.showMyDashboard', { defaultValue: 'Show my dashboard' })
    : t('dashboard.showFamilyDashboard', {
        defaultValue: 'Show family dashboard',
      });
  const familySheetItems: ActionSheetItem[] = [
    {
      key: 'self',
      label: t('dashboard.myDashboard', { defaultValue: 'My dashboard' }),
      onPress: () => setViewingFamilyUserId(null),
    },
    ...familyUsers.map((user) => ({
      key: user.userId,
      label: familyDiaryUserName(user, unnamedMember),
      icon: 'people' as const,
      onPress: () => setViewingFamilyUserId(user.userId),
    })),
  ];
  // One member: the button toggles straight between you and them, like the
  // web. Several: it asks which profile to show.
  const toggleFamilyDashboard = useCallback(() => {
    if (viewingFamilyUser) {
      setViewingFamilyUserId(null);
    } else if (familyUsers.length === 1) {
      setViewingFamilyUserId(familyUsers[0].userId);
    } else {
      familySheetRef.current?.present();
    }
  }, [familyUsers, viewingFamilyUser]);

  const syncNativeHeaderDatePicker = useCallback(() => {
    if (!usesNativeTabs) return;
    // Beside a vertical bar, wait for the first measurement: setting all three
    // date buttons and collapsing a moment later makes the pill jump.
    if (dateColumnCollapsed === null) return;
    // The system swaps native bar items with no animation: when the group
    // changes under an already-visible pill, dissolve it instead of popping.
    // Only on the screen being looked at: the screen under a pushed one still
    // follows the live activity (so its buttons are right on return), and the
    // column on show then belongs to the screen on top.
    if (
      lastDateCollapsedRef.current !== null &&
      lastDateCollapsedRef.current !== dateColumnCollapsed &&
      navigation.isFocused()
    ) {
      crossfadeHeaderColumn();
    }
    lastDateCollapsedRef.current = dateColumnCollapsed;

    const relation = getDateRelationToToday(selectedDate);
    const dateTintColor =
      relation === 'past'
        ? datePastColor
        : relation === 'future'
          ? dateFutureColor
          : nativeHeaderActionColor;

    setNativeHeaderDatePickerOptions(
      navigation as unknown as NativeHeaderNavigation,
      {
        selectedDate,
        onPreviousDate: goToPreviousDay,
        onDatePress: openCalendar,
        onNextDate: goToNextDay,
        tintColor: nativeHeaderActionColor,
        dateTintColor,
        compactCalendarButton: verticalBar,
        collapseToCalendar: dateColumnCollapsed ?? false,
        accessibilityLabel: t('dashboard.chooseDate', {
          defaultValue: 'Choose dashboard date',
        }),
        previousDayLabel: t('common.previousDay', {
          defaultValue: ': previous day',
        }),
        nextDayLabel: t('common.nextDay', { defaultValue: ': next day' }),
        dateLabel: `${formatDateLabel(selectedDate, t, dateLocale)} ▾`,
        t,
        locale: dateLocale,
        leadingAction: hasFamilyUsers
          ? {
              sfSymbol: viewingFamilyUser
                ? 'person.2.circle.fill'
                : 'person.2.fill',
              onPress: toggleFamilyDashboard,
              accessibilityLabel: familyToggleLabel,
              identifier: 'family-dashboard',
            }
          : undefined,
      }
    );
  }, [
    familyToggleLabel,
    hasFamilyUsers,
    toggleFamilyDashboard,
    viewingFamilyUser,
    dateFutureColor,
    dateLocale,
    datePastColor,
    goToNextDay,
    goToPreviousDay,
    nativeHeaderActionColor,
    navigation,
    openCalendar,
    selectedDate,
    t,
    usesNativeTabs,
    verticalBar,
    dateColumnCollapsed,
  ]);

  const layout = useAppPreferencesStore((state) => state.dashboardLayout);
  const updateLayout = useAppPreferencesStore(
    (state) => state.updateDashboardLayout
  );
  const [selectedPageId, setSelectedPageId] = useState<string>();
  const [cardGalleryOpen, setCardGalleryOpen] = useState(false);
  const activePage =
    layout.pages.find((page) => page.id === selectedPageId) ??
    layout.pages.find((page) => page.id === openingDashboardPage(layout)) ??
    layout.pages[0];
  const { isEnabled: isFeatureOn, isExplicitlyOn } = useMobileFeatures();
  const routinesExplicitlyOn = isExplicitlyOn('routines');
  const activeCards = activePage.cards.filter(
    (card) =>
      !viewingFamilyUser &&
      isShownByFeature(
        dashboardCardDefinition(card.cardKey).feature,
        isFeatureOn
      )
  );
  const selectPage = (id: string) => {
    setSelectedPageId(id);
    void updateLayout((current) => ({ ...current, lastUsedPageId: id })).catch(
      () => {}
    );
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
  };
  useEffect(() => {
    let mounted = true;
    void whenPreferencesHydrated().then(() => {
      if (mounted && useAppPreferencesStore.persist.hasHydrated()) {
        cleanDashboardImages(
          useAppPreferencesStore.getState().dashboardLayout.pages
        );
      }
    });
    return () => {
      mounted = false;
    };
  }, []);
  const editPage = (pageId: string) =>
    navigation.navigate('DashboardPageEditor', { pageId });
  const showCardGallery = __DEV__ && cardGalleryOpen && !viewingFamilyUser;
  const showPageBar =
    !showCardGallery && !viewingFamilyUser && layout.pages.length > 1;
  const nativePageTopPadding =
    usesNativeTabs && verticalBar ? (showPageBar ? 6 : 12) : 0;
  const pageBar = (
    <>
      {showPageBar && (
        <DashboardPageBar
          pages={layout.pages}
          selectedId={activePage.id}
          onSelect={selectPage}
          onEdit={editPage}
        />
      )}
      {__DEV__ && !viewingFamilyUser && (
        <Button
          accessibilityRole="button"
          variant="ghost"
          className="self-start mx-4"
          onPress={() => {
            setCardGalleryOpen(!showCardGallery);
            scrollViewRef.current?.scrollTo({ y: 0, animated: false });
          }}
        >
          {showCardGallery
            ? t('dashboardCardGallery.exit', {
                defaultValue: 'Back to Dashboard',
              })
            : t('dashboardCardGallery.title', {
                defaultValue: 'Inspect cards (dev)',
              })}
        </Button>
      )}
    </>
  );
  const emptyPage = (
    <View className="items-center gap-3 p-4">
      <Text className="text-text-secondary">
        {t('dashboardPages.empty', {
          defaultValue: 'No visible cards on this page',
        })}
      </Text>
      <Button
        accessibilityRole="button"
        onPress={() => editPage(activePage.id)}
      >
        {t('dashboardPages.edit', { defaultValue: 'Edit page' })}
      </Button>
    </View>
  );
  const {
    renderCard,
    hasCard,
    dependencies,
    summary,
    isLoading,
    isError,
    refetch,
    isPreferencesLoading,
    isPreferencesError,
    refetchPreferences,
    refetchTrends,
    refetchCustomNutrients,
    refetchNutrientPrefs,
    refetchCaffeine,
    activeWaterContainer,
    servingVolume,
    waterDisplayUnit,
    logCustomWaterAmount,
    customAmountSheetRef,
  } = useDashboardCards({
    cards: activeCards,
    selectedDate,
    isConnected,
    isOffline,
    isFeatureOn,
    routinesExplicitlyOn,
    navigation,
    keepWaterContainersLoaded: true,
  });

  // Widgets and background actions need today's data even on a page without nutrition.
  const today = useToday();
  const { summary: widgetSummary } = useDailySummary({
    date: today,
    enabled:
      (isConnected || isOffline) &&
      !(today === selectedDate && dependencies.has('summary')),
  });
  useBackgroundWaterSync(activeWaterContainer);
  useWidgetSync(
    today === selectedDate ? (summary ?? widgetSummary) : widgetSummary,
    { drinkMl: servingVolume, unit: waterDisplayUnit, canLog: true }
  );

  const accentColor = useCSSVariable('--color-accent-primary') as string;
  const [refreshing, setRefreshing] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(
    DEFAULT_HIDEABLE_HEADER_HEIGHT
  );
  const showHideableHeader =
    !usesNativeTabs &&
    (showCardGallery || (!isConnectionLoading && (isConnected || isOffline)));
  const topHeaderOffset = showHideableHeader ? headerHeight : 0;
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding();
  const onTabBarScroll = useHideTabBarOnScroll(topHeaderOffset);

  useLayoutEffect(() => {
    syncNativeHeaderDatePicker();
  }, [syncNativeHeaderDatePicker]);

  useFocusEffect(
    useCallback(() => {
      syncNativeHeaderDatePicker();
    }, [syncNativeHeaderDatePicker])
  );

  // The running fast is read again each time the Dashboard is shown, as when
  // the goal alert reconciler was mounted here: with the Fasting card hidden
  // nothing else re-reads it, and a fast ended or changed elsewhere moves its
  // alert. Only reads that are on are repeated (none while Fasting is off), and
  // one already running is reused.
  useFocusEffect(
    useCallback(() => {
      void queryClient.refetchQueries(
        { queryKey: fastingCurrentQueryKey, type: 'active' },
        { cancelRefetch: false }
      );
    }, [queryClient])
  );

  const needSummary = dependencies.has('summary');
  const needPreferences = dependencies.has('preferences');
  const refetchRequiredQueries = () =>
    Promise.all([
      needSummary && refetch(),
      needPreferences && refetchPreferences(),
    ]);

  const onRefresh = async () => {
    setRefreshing(true);
    const invalidate = (...keys: readonly (readonly unknown[])[]) =>
      Promise.all(
        keys.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey, type: 'active' })
        )
      );
    try {
      const summaryKeys = [dailySummaryQueryKey(today)];
      if (needSummary) summaryKeys.push(dailySummaryQueryKey(selectedDate));
      await Promise.all([
        needPreferences && refetchPreferences(),
        refreshDashboardCards(
          activeCards,
          selectedDate,
          queryClient,
          summaryKeys
        ),
        invalidate(
          familyUsersQueryKey,
          accountRequestsQueryKey,
          externalProvidersQueryKey
        ),
        dependencies.has('trends') &&
          Promise.all([
            refetchTrends(),
            invalidate(customReportsQueryKey, customReportDataQueryKeyRoot, [
              'measurementsRange',
            ]),
          ]),
        dependencies.has('nutrition') &&
          Promise.all([refetchCustomNutrients(), refetchNutrientPrefs()]),
        hasCard('caffeine') && refetchCaffeine(),
        hasCard('bloodAlcohol') && invalidate(bloodAlcoholRootQueryKey),
        (isConnected || isOffline) && invalidate(waterContainersQueryKey),
        hasCard('fasting') && invalidate(fastingRootQueryKey),
        hasCard('medications') && invalidate(medicationsRootQueryKey),
        hasCard('mindfulness') && invalidate(['mindfulness']),
        hasCard('mood') && invalidate(moodEntriesRootQueryKey),
        hasCard('symptoms') &&
          invalidate(symptomEntriesRootQueryKey, symptomOngoingQueryKey),
        hasCard('labResults') &&
          invalidate(labMarkersQueryKey, labLatestQueryKey),
        hasCard('oralCare') && invalidate(oralCareQueryKeyRoot),
        hasCard('bowel') && invalidate(bowelTrackingQueryKeyRoot),
        hasCard('routines') && invalidate(routinesQueryKeyRoot),
        activePage.cards.some(({ cardKey }) => cardKey === 'cycle') &&
          refreshCycleSettings(queryClient),
        hasCard('cycle') &&
          invalidate(
            cyclesQueryKey,
            pregnancyCurrentQueryKey,
            pregnancyOverviewQueryKey
          ),
        hasCard('challenges') && invalidate(challengesQueryKeyRoot),
        hasCard('trainingLoad') &&
          invalidate(trainingLoadRootQueryKey, fitnessFatigueRootQueryKey),
        hasCard('progressPhotos') && invalidate(checkInPhotosRootQueryKey),
        hasCard('askSparky') && invalidate(coachUnreadQueryKey),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const renderOfflineDashboard = () => {
    return (
      <ScrollView
        className="flex-1 bg-background"
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: nativePageTopPadding + topHeaderOffset,
          paddingBottom: 80 + activeWorkoutBarPadding,
        }}
        showsVerticalScrollIndicator={false}
        contentInsetAdjustmentBehavior={usesNativeTabs ? 'automatic' : 'never'}
        automaticallyAdjustsScrollIndicatorInsets={usesNativeTabs}
        onScroll={onTabBarScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={false}
            onRefresh={() => void recheckConnection()}
            progressViewOffset={topHeaderOffset}
            tintColor={accentColor || '#3B82F6'}
          />
        }
      >
        {usesNativeTabs && pageBar}
        <OfflineBanner />
        <DashboardGrid
          empty={emptyPage}
          cards={activePage.cards}
          wide={twoColumnCards}
          renderCard={(card) =>
            hasCard(card.cardKey) ? renderCard(card) : null
          }
        />
      </ScrollView>
    );
  };

  // Render content based on state
  const dashboardView = `${selectedDate}|${connectionStatus}|${showCardGallery}|${viewingFamilyUser?.userId ?? activePage.id}`;
  useHideNativeHeaderOnScroll({
    active: usesNativeTabs && !verticalBar,
    enabled: true,
    view: dashboardView,
  });
  useShowTabBarOnChange(dashboardView);

  const renderContent = () => {
    if (showCardGallery && DashboardCardGallery) {
      return (
        <ScrollView
          ref={scrollViewRef}
          className="flex-1 bg-background"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: nativePageTopPadding + topHeaderOffset,
            paddingBottom: 80 + activeWorkoutBarPadding,
          }}
          onScroll={onTabBarScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior={
            usesNativeTabs ? 'automatic' : 'never'
          }
          automaticallyAdjustsScrollIndicatorInsets={usesNativeTabs}
        >
          {usesNativeTabs && pageBar}
          <React.Suspense fallback={null}>
            <DashboardCardGallery
              date={selectedDate}
              isConnected={isConnected}
              isOffline={isOffline}
              isFeatureOn={isFeatureOn}
              routinesExplicitlyOn={routinesExplicitlyOn}
              navigation={navigation}
            />
          </React.Suspense>
        </ScrollView>
      );
    }

    // The server is away but the phone holds the day: show what it can.
    // Without a saved summary there are no totals: only the water card shows.
    // No server configured
    if (!isConnectionLoading && !isConnected && !isOffline) {
      return (
        <View className="flex-1">
          {!usesNativeTabs && (
            <View className="px-4 pb-5" style={{ paddingTop: insets.top + 16 }}>
              <Text className="text-2xl font-bold text-text-primary">
                {t('navigation.dashboard', { defaultValue: 'Dashboard' })}
              </Text>
            </View>
          )}
          {pageBar}
          <ServerStatusView />
          {activeCards.length === 0 && emptyPage}
        </View>
      );
    }

    if (viewingFamilyUser) {
      return (
        <FamilyDashboardView
          familyUser={viewingFamilyUser}
          scrollRef={scrollViewRef}
          date={selectedDate}
          bottomPadding={80 + activeWorkoutBarPadding}
          topPadding={topHeaderOffset}
        />
      );
    }

    if (isOffline) return renderOfflineDashboard();

    // Loading state
    if (
      (needSummary && isLoading) ||
      isConnectionLoading ||
      (needPreferences && isPreferencesLoading)
    ) {
      return (
        <ScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior={
            usesNativeTabs ? 'automatic' : 'never'
          }
          contentContainerStyle={{
            flexGrow: 1,
            paddingTop: nativePageTopPadding + topHeaderOffset,
          }}
        >
          {usesNativeTabs && pageBar}
          <AccountNoticeCard />
          {versionNotice && <VersionWarningBanner warning={versionNotice} />}
          <StatusView
            loading
            title={t('dashboard.loadingSummary', {
              defaultValue: 'Loading summary...',
            })}
          />
        </ScrollView>
      );
    }

    // Error state
    if ((needSummary && isError) || (needPreferences && isPreferencesError)) {
      return (
        <ScrollView
          className="flex-1 px-4"
          contentContainerStyle={{
            flexGrow: 1,
            paddingTop: nativePageTopPadding + topHeaderOffset,
            paddingBottom: 80 + activeWorkoutBarPadding,
          }}
          contentInsetAdjustmentBehavior={
            usesNativeTabs ? 'automatic' : 'never'
          }
          automaticallyAdjustsScrollIndicatorInsets={usesNativeTabs}
        >
          {usesNativeTabs && pageBar}
          <View className="grow justify-center">
            <StatusView
              inline
              icon="alert-circle"
              iconTone="danger"
              iconSize={64}
              title={t('dashboard.loadFailed', {
                defaultValue: 'Failed to load summary',
              })}
              subtitle={t('dashboard.checkConnection', {
                defaultValue: 'Please check your connection and try again.',
              })}
              action={{
                label: t('common.retry', { defaultValue: 'Retry' }),
                onPress: () => void refetchRequiredQueries(),
                variant: 'primary',
              }}
            />
          </View>
          <AccountNoticeCard />
          {versionNotice && <VersionWarningBanner warning={versionNotice} />}
          <YearInReviewCard />
        </ScrollView>
      );
    }

    return (
      <ScrollView
        ref={scrollViewRef}
        className="flex-1 bg-background"
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: 16,
          // Reserve space for the title and page controls.
          paddingTop: nativePageTopPadding + topHeaderOffset,
          paddingBottom: 80 + activeWorkoutBarPadding,
        }}
        showsVerticalScrollIndicator={false}
        onScroll={onTabBarScroll}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior={usesNativeTabs ? 'automatic' : 'never'}
        automaticallyAdjustsScrollIndicatorInsets={usesNativeTabs}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            progressViewOffset={topHeaderOffset}
            tintColor={accentColor || '#3B82F6'}
          />
        }
      >
        {usesNativeTabs && pageBar}
        <AccountNoticeCard />
        {versionNotice && <VersionWarningBanner warning={versionNotice} />}
        <YearInReviewCard />
        <DashboardGrid
          empty={emptyPage}
          wide={twoColumnCards}
          cards={activePage.cards}
          renderCard={(card) =>
            hasCard(card.cardKey) ? renderCard(card) : null
          }
        />
      </ScrollView>
    );
  };

  const renderedContent = renderContent();

  if (usesNativeTabs) {
    return (
      <>
        {/* Outside `renderContent` on purpose: the no-server, loading, and
            error branches return early, and a reconciler that is not mounted
            cannot cancel a chain when reminders are switched off. It owns its
            own queries, so it needs nothing from the rendered state. */}
        <HydrationReminderReconciler />
        {renderedContent}
        <ActionSheet
          ref={familySheetRef}
          title={t('dashboard.chooseProfile', {
            defaultValue: 'Choose dashboard',
          })}
          items={familySheetItems}
        />
        <CalendarSheet
          ref={calendarRef}
          selectedDate={selectedDate}
          onSelectDate={handleCalendarSelect}
          markedDates={photoDates}
        />
        <CustomWaterAmountSheet
          ref={customAmountSheetRef}
          unit={waterDisplayUnit}
          onSubmit={(waterMl) => logCustomWaterAmount(waterMl)}
        />
      </>
    );
  }

  return (
    <View className="flex-1 bg-background">
      <HydrationReminderReconciler />
      <HideableHeader
        header={
          showHideableHeader ? (
            <>
              <DateNavigator
                skipTopInset
                reduceBottomPadding={showPageBar}
                title={t('navigation.dashboard', { defaultValue: 'Dashboard' })}
                selectedDate={selectedDate}
                onPreviousDay={goToPreviousDay}
                onNextDay={goToNextDay}
                onToday={goToToday}
                onDatePress={openCalendar}
                action={
                  hasFamilyUsers
                    ? {
                        icon: 'people',
                        accessibilityLabel: familyToggleLabel,
                        onPress: toggleFamilyDashboard,
                      }
                    : undefined
                }
              />
              {pageBar}
            </>
          ) : null
        }
        onHeightChange={setHeaderHeight}
      >
        {renderedContent}
      </HideableHeader>
      <ActionSheet
        ref={familySheetRef}
        title={t('dashboard.chooseProfile', {
          defaultValue: 'Choose dashboard',
        })}
        items={familySheetItems}
      />
      <CalendarSheet
        ref={calendarRef}
        selectedDate={selectedDate}
        onSelectDate={handleCalendarSelect}
        markedDates={photoDates}
      />
      <CustomWaterAmountSheet
        ref={customAmountSheetRef}
        unit={waterDisplayUnit}
        onSubmit={(waterMl) => logCustomWaterAmount(waterMl)}
      />
    </View>
  );
};

export default DashboardScreen;
