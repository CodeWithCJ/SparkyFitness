import {
  SettingsTarget,
  SettingsTargetScrollView,
  NotSearchable,
} from '../components/SettingsTarget';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import DashboardNutrientPicker from '../components/DashboardNutrientPicker';
import FeaturesOffNotice from '../components/FeaturesOffNotice';
import { ReorderSwitchRow } from '../components/ReorderSwitchRow';
import {
  computeReorderTargetIndex,
  resetReorderDragPreview,
  useReorderRowGeometry,
} from '../components/WorkoutReorderList';
import { isShownByFeature } from '@workspace/shared';
import {
  DASHBOARD_CARD_FEATURES,
  DASHBOARD_CARD_SUBTITLES,
  DASHBOARD_CARD_TITLES,
  type DashboardCardKey,
} from '../constants/dashboardCards';
import { useServerConnection } from '../hooks';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useDiscreetMode } from '../hooks/useDiscreetMode';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackScreenProps } from '../types/navigation';
import { resolveDashboardCardOrder } from '../utils/dashboardCardPreferences';
import { mergeSubsetOrder, moveItem } from '../utils/reorderUtils';

type DashboardSettingsScreenProps = RootStackScreenProps<'DashboardSettings'>;

const DASHBOARD_CARD_ROW_HEIGHT = 72;

const DashboardSettingsScreen: React.FC<DashboardSettingsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const { isEnabled: isFeatureOn } = useMobileFeatures();
  const { discreetMode } = useDiscreetMode();

  const calorieRingCardVisible = useAppPreferencesStore(
    (s) => s.calorieRingCardVisible
  );
  const setCalorieRingCardVisible = useAppPreferencesStore(
    (s) => s.setCalorieRingCardVisible
  );
  const macrosCardVisible = useAppPreferencesStore((s) => s.macrosCardVisible);
  const setMacrosCardVisible = useAppPreferencesStore(
    (s) => s.setMacrosCardVisible
  );
  const exerciseCardVisible = useAppPreferencesStore(
    (s) => s.exerciseCardVisible
  );
  const setExerciseCardVisible = useAppPreferencesStore(
    (s) => s.setExerciseCardVisible
  );
  const fastingCardVisible = useAppPreferencesStore(
    (s) => s.fastingCardVisible
  );
  const setFastingCardVisible = useAppPreferencesStore(
    (s) => s.setFastingCardVisible
  );
  const cycleCardVisible = useAppPreferencesStore((s) => s.cycleCardVisible);
  const setCycleCardVisible = useAppPreferencesStore(
    (s) => s.setCycleCardVisible
  );
  const hydrationCardVisible = useAppPreferencesStore(
    (s) => s.hydrationCardVisible
  );
  const setHydrationCardVisible = useAppPreferencesStore(
    (s) => s.setHydrationCardVisible
  );
  const caffeineCardVisible = useAppPreferencesStore(
    (s) => s.caffeineCardVisible
  );
  const setCaffeineCardVisible = useAppPreferencesStore(
    (s) => s.setCaffeineCardVisible
  );
  const bloodAlcoholCardVisible = useAppPreferencesStore(
    (s) => s.bloodAlcoholCardVisible
  );
  const setBloodAlcoholCardVisible = useAppPreferencesStore(
    (s) => s.setBloodAlcoholCardVisible
  );
  const askSparkyVisible = useAppPreferencesStore((s) => s.askSparkyVisible);
  const setAskSparkyVisible = useAppPreferencesStore(
    (s) => s.setAskSparkyVisible
  );
  const medicationsCardVisible = useAppPreferencesStore(
    (s) => s.medicationsCardVisible
  );
  const setMedicationsCardVisible = useAppPreferencesStore(
    (s) => s.setMedicationsCardVisible
  );
  const symptomsCardVisible = useAppPreferencesStore(
    (s) => s.symptomsCardVisible
  );
  const setSymptomsCardVisible = useAppPreferencesStore(
    (s) => s.setSymptomsCardVisible
  );
  const moodCardVisible = useAppPreferencesStore((s) => s.moodCardVisible);
  const setMoodCardVisible = useAppPreferencesStore(
    (s) => s.setMoodCardVisible
  );
  const progressPhotosCardVisible = useAppPreferencesStore(
    (s) => s.progressPhotosCardVisible
  );
  const setProgressPhotosCardVisible = useAppPreferencesStore(
    (s) => s.setProgressPhotosCardVisible
  );
  const healthTrendsCardVisible = useAppPreferencesStore(
    (s) => s.healthTrendsCardVisible
  );
  const setHealthTrendsCardVisible = useAppPreferencesStore(
    (s) => s.setHealthTrendsCardVisible
  );
  const mindfulnessCardVisible = useAppPreferencesStore(
    (s) => s.mindfulnessCardVisible
  );
  const setMindfulnessCardVisible = useAppPreferencesStore(
    (s) => s.setMindfulnessCardVisible
  );
  const oralCareCardVisible = useAppPreferencesStore(
    (s) => s.oralCareCardVisible
  );
  const setOralCareCardVisible = useAppPreferencesStore(
    (s) => s.setOralCareCardVisible
  );
  const bowelCardVisible = useAppPreferencesStore((s) => s.bowelCardVisible);
  const setBowelCardVisible = useAppPreferencesStore(
    (s) => s.setBowelCardVisible
  );
  const routinesCardVisible = useAppPreferencesStore(
    (s) => s.routinesCardVisible
  );
  const setRoutinesCardVisible = useAppPreferencesStore(
    (s) => s.setRoutinesCardVisible
  );
  const labResultsCardVisible = useAppPreferencesStore(
    (s) => s.labResultsCardVisible
  );
  const setLabResultsCardVisible = useAppPreferencesStore(
    (s) => s.setLabResultsCardVisible
  );
  const achievementsCardVisible = useAppPreferencesStore(
    (s) => s.achievementsCardVisible
  );
  const setAchievementsCardVisible = useAppPreferencesStore(
    (s) => s.setAchievementsCardVisible
  );
  const challengesCardVisible = useAppPreferencesStore(
    (s) => s.challengesCardVisible
  );
  const setChallengesCardVisible = useAppPreferencesStore(
    (s) => s.setChallengesCardVisible
  );
  const trainingLoadCardVisible = useAppPreferencesStore(
    (s) => s.trainingLoadCardVisible
  );
  const setTrainingLoadCardVisible = useAppPreferencesStore(
    (s) => s.setTrainingLoadCardVisible
  );
  const dailyScoresCardVisible = useAppPreferencesStore(
    (s) => s.dailyScoresCardVisible
  );
  const setDailyScoresCardVisible = useAppPreferencesStore(
    (s) => s.setDailyScoresCardVisible
  );
  const bodyBatteryStressCardVisible = useAppPreferencesStore(
    (s) => s.bodyBatteryStressCardVisible
  );
  const setBodyBatteryStressCardVisible = useAppPreferencesStore(
    (s) => s.setBodyBatteryStressCardVisible
  );

  const dashboardCardOrder = useAppPreferencesStore(
    (s) => s.dashboardCardOrder
  );
  const setDashboardCardOrder = useAppPreferencesStore(
    (s) => s.setDashboardCardOrder
  );

  const orderedCards = useMemo(
    () => resolveDashboardCardOrder(dashboardCardOrder),
    [dashboardCardOrder]
  );
  // The cards of features turned off in Settings → Features are left out, as
  // the Dashboard leaves them out; their place and switch are kept for when
  // the feature comes back.
  const visibleCards = useMemo(
    () =>
      orderedCards.filter((key) =>
        isShownByFeature(DASHBOARD_CARD_FEATURES[key], isFeatureOn)
      ),
    [orderedCards, isFeatureOn]
  );

  const cardVisibilityMap: Record<DashboardCardKey, boolean> = {
    calorieRing: calorieRingCardVisible,
    askSparky: askSparkyVisible,
    macros: macrosCardVisible,
    exercise: exerciseCardVisible,
    hydration: hydrationCardVisible,
    caffeine: caffeineCardVisible,
    bloodAlcohol: bloodAlcoholCardVisible,
    fasting: fastingCardVisible,
    cycle: cycleCardVisible,
    medications: medicationsCardVisible,
    symptoms: symptomsCardVisible,
    mood: moodCardVisible,
    progressPhotos: progressPhotosCardVisible,
    healthTrends: healthTrendsCardVisible,
    mindfulness: mindfulnessCardVisible,
    oralCare: oralCareCardVisible,
    bowel: bowelCardVisible,
    routines: routinesCardVisible,
    labResults: labResultsCardVisible,
    challenges: challengesCardVisible,
    achievements: achievementsCardVisible,
    trainingLoad: trainingLoadCardVisible,
    dailyScores: dailyScoresCardVisible,
    bodyBatteryStress: bodyBatteryStressCardVisible,
  };

  const setCardVisibility = useCallback(
    (key: DashboardCardKey, isVisible: boolean) => {
      switch (key) {
        case 'calorieRing':
          setCalorieRingCardVisible(isVisible);
          break;
        case 'askSparky':
          setAskSparkyVisible(isVisible);
          break;
        case 'macros':
          setMacrosCardVisible(isVisible);
          break;
        case 'exercise':
          setExerciseCardVisible(isVisible);
          break;
        case 'hydration':
          setHydrationCardVisible(isVisible);
          break;
        case 'caffeine':
          setCaffeineCardVisible(isVisible);
          break;
        case 'bloodAlcohol':
          setBloodAlcoholCardVisible(isVisible);
          break;
        case 'fasting':
          setFastingCardVisible(isVisible);
          break;
        case 'cycle':
          setCycleCardVisible(isVisible);
          break;
        case 'medications':
          setMedicationsCardVisible(isVisible);
          break;
        case 'symptoms':
          setSymptomsCardVisible(isVisible);
          break;
        case 'mood':
          setMoodCardVisible(isVisible);
          break;
        case 'progressPhotos':
          setProgressPhotosCardVisible(isVisible);
          break;
        case 'healthTrends':
          setHealthTrendsCardVisible(isVisible);
          break;
        case 'mindfulness':
          setMindfulnessCardVisible(isVisible);
          break;
        case 'oralCare':
          setOralCareCardVisible(isVisible);
          break;
        case 'bowel':
          setBowelCardVisible(isVisible);
          break;
        case 'routines':
          setRoutinesCardVisible(isVisible);
          break;
        case 'labResults':
          setLabResultsCardVisible(isVisible);
          break;
        case 'achievements':
          setAchievementsCardVisible(isVisible);
          break;
        case 'challenges':
          setChallengesCardVisible(isVisible);
          break;
        case 'trainingLoad':
          setTrainingLoadCardVisible(isVisible);
          break;
        case 'dailyScores':
          setDailyScoresCardVisible(isVisible);
          break;
        case 'bodyBatteryStress':
          setBodyBatteryStressCardVisible(isVisible);
          break;
      }
    },
    [
      setCalorieRingCardVisible,
      setAskSparkyVisible,
      setMacrosCardVisible,
      setExerciseCardVisible,
      setHydrationCardVisible,
      setCaffeineCardVisible,
      setBloodAlcoholCardVisible,
      setFastingCardVisible,
      setCycleCardVisible,
      setMedicationsCardVisible,
      setSymptomsCardVisible,
      setMoodCardVisible,
      setProgressPhotosCardVisible,
      setHealthTrendsCardVisible,
      setMindfulnessCardVisible,
      setOralCareCardVisible,
      setBowelCardVisible,
      setRoutinesCardVisible,
      setLabResultsCardVisible,
      setChallengesCardVisible,
      setAchievementsCardVisible,
      setTrainingLoadCardVisible,
      setDailyScoresCardVisible,
      setBodyBatteryStressCardVisible,
    ]
  );

  const { strides, offsets } = useReorderRowGeometry(
    visibleCards.length,
    DASHBOARD_CARD_ROW_HEIGHT
  );

  const activeDragIndex = useSharedValue(-1);
  const panY = useSharedValue(0);
  const committingTranslate = useSharedValue(0);
  const pendingDragResetRef = useRef(false);

  const targetIndex = useDerivedValue(() =>
    activeDragIndex.value < 0
      ? -1
      : computeReorderTargetIndex(
          strides,
          offsets,
          activeDragIndex.value,
          panY.value
        )
  );

  const handleMove = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      const newOrder = mergeSubsetOrder(
        orderedCards,
        moveItem(visibleCards, fromIndex, toIndex)
      );
      pendingDragResetRef.current = true;
      setDashboardCardOrder(newOrder);
    },
    [orderedCards, visibleCards, setDashboardCardOrder]
  );

  // Release the floating transform only once the reordered rows have rendered, so
  // clearing it is a visual no-op instead of a one-frame snap-back.
  useEffect(() => {
    if (!pendingDragResetRef.current) return;
    pendingDragResetRef.current = false;
    resetReorderDragPreview(activeDragIndex, panY, committingTranslate);
  }, [visibleCards, committingTranslate, activeDragIndex, panY]);

  const { isConnected } = useServerConnection();

  const header = useScreenHeader({
    title: t('dashboardSettings.title', { defaultValue: 'Dashboard Settings' }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <SettingsTargetScrollView
        contentContainerStyle={{
          padding: 16,
          paddingTop: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        <Text className="text-text-secondary text-sm mb-4">
          {t('dashboardSettings.description', {
            defaultValue:
              'Drag a card by its handle to reorder your Dashboard. Toggle off to hide cards you do not use.',
          })}
        </Text>

        <NotSearchable reason="the cards of the dashboard layout">
          <View className="bg-surface rounded-xl overflow-hidden shadow-sm mb-6">
            {visibleCards.map((cardKey, index) => {
              // Discreet mode (assumed until the cycle settings load) never
              // names cycle.
              const title =
                cardKey === 'cycle' && discreetMode
                  ? t('dashboardSettings.wellness', {
                      defaultValue: 'Wellness',
                    })
                  : DASHBOARD_CARD_TITLES[cardKey](t);
              const subtitle = DASHBOARD_CARD_SUBTITLES[cardKey](t);
              return (
                <ReorderSwitchRow
                  key={cardKey}
                  testID={`dashboard-card-row-${cardKey}`}
                  dragHandleTestID={`dashboard-card-drag-handle-${cardKey}`}
                  switchTestID={`dashboard-card-switch-${cardKey}`}
                  index={index}
                  lastIndex={visibleCards.length - 1}
                  title={title}
                  subtitle={subtitle}
                  isEnabled={cardVisibilityMap[cardKey]}
                  onToggle={(enabled) => setCardVisibility(cardKey, enabled)}
                  onMove={handleMove}
                  onConfigure={
                    cardKey === 'healthTrends'
                      ? () => navigation.navigate('HealthTrendsSettings')
                      : undefined
                  }
                  configureTestID={`dashboard-card-configure-${cardKey}`}
                  configureA11yLabel={t('dashboardSettings.configureCard', {
                    defaultValue: 'Configure {{name}}',
                    name: title,
                  })}
                  rowHeight={DASHBOARD_CARD_ROW_HEIGHT}
                  reorderA11yLabel={t('dashboardSettings.reorder', {
                    defaultValue: 'Reorder {{name}}',
                    name: title,
                  })}
                  reorderA11yHint={t('dashboardSettings.reorderHint', {
                    defaultValue: 'Reorder this card on your Dashboard',
                  })}
                  activeDragIndex={activeDragIndex}
                  panY={panY}
                  committingTranslate={committingTranslate}
                  targetIndex={targetIndex}
                  strides={strides}
                />
              );
            })}
          </View>
        </NotSearchable>
        {visibleCards.length < orderedCards.length && (
          <FeaturesOffNotice
            className="-mt-3 mb-6"
            onManage={
              isConnected
                ? () => navigation.navigate('FeatureSettings')
                : undefined
            }
          />
        )}

        <SettingsTarget id="dashboardNutrients" spaced>
          <Text className="text-base font-semibold text-text-primary mb-1">
            {t('dashboardSettings.nutrientsHeading', {
              defaultValue: 'Dashboard Nutrients',
            })}
          </Text>
          <Text className="text-text-secondary text-sm mb-4">
            {t('dashboardSettings.nutrientsDescription', {
              defaultValue:
                'Choose which nutrients show on the Nutrients card. Tap one on the Dashboard to see where the day’s amount came from.',
            })}
          </Text>
        </SettingsTarget>

        <DashboardNutrientPicker />
      </SettingsTargetScrollView>
    </View>
  );
};

export default DashboardSettingsScreen;
