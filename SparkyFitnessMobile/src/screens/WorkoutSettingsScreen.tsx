import {
  SettingsTarget,
  SettingsTargetScrollView,
} from '../components/SettingsTarget';
import React, { useRef } from 'react';
import { areSessionAdjustmentsOn } from '@workspace/shared';
import { useVariationSuggestions } from '../hooks/useVariationSuggestions';
import { useTranslation } from 'react-i18next';
import { View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import RestPeriodSheet, {
  type RestPeriodSheetRef,
} from '../components/RestPeriodSheet';
import BottomSheetPicker, {
  PickerTrigger,
} from '../components/BottomSheetPicker';
import { formatRestLabel } from '../components/RestPeriodChip';
import SettingsRow from '../components/SettingsRow';
import GuidedWorkoutSettingsSection from '../components/GuidedWorkoutSettingsSection';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import SegmentedControl from '../components/SegmentedControl';
import Switch from '../components/ui/Switch';
import LiveHeartRateModule from '../../modules/live-heart-rate';
import {
  useAppPreferencesStore,
  type ExerciseSearchLanguage,
} from '../stores/appPreferencesStore';
import { SHIPPED_LOCALES } from '../localization/localeRegistry';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  fetchWorkoutCoachingSettings,
  saveWorkoutCoachingSettings,
} from '../services/api/workoutCoachingApi';
import {
  sessionAdjustmentRootQueryKey,
  workoutCoachingSettingsQueryKey,
  workoutSuggestionsQueryKeyRoot,
} from '../hooks/queryKeys';
import type { RootStackScreenProps } from '../types/navigation';

type WorkoutSettingsScreenProps = RootStackScreenProps<'WorkoutSettings'>;

const WorkoutSettingsScreen: React.FC<WorkoutSettingsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();

  const { data: coachingSettings, isLoading: coachingLoading } = useQuery({
    queryKey: workoutCoachingSettingsQueryKey,
    queryFn: fetchWorkoutCoachingSettings,
  });

  const variationSuggestions = useVariationSuggestions();
  const { mutate: updateCoachingSettings, isPending: isUpdatingCoaching } =
    useMutation({
      mutationFn: saveWorkoutCoachingSettings,
      onSuccess: (saved) => {
        queryClient.setQueryData(workoutCoachingSettingsQueryKey, saved);
        queryClient.invalidateQueries({
          queryKey: workoutSuggestionsQueryKeyRoot,
        });
        queryClient.invalidateQueries({
          queryKey: sessionAdjustmentRootQueryKey,
        });
      },
    });

  const defaultRestSec = useAppPreferencesStore((s) => s.defaultRestSec);
  const setDefaultRestSec = useAppPreferencesStore((s) => s.setDefaultRestSec);
  const liveEvents = useAppPreferencesStore((s) => s.liveWorkoutEvents);
  const setLiveEvents = useAppPreferencesStore((s) => s.setLiveWorkoutEvents);
  const liveEventsTitle = t('workoutSettings.liveEvents', {
    defaultValue: 'Live workout webhooks',
  });
  const restTimerSoundEnabled = useAppPreferencesStore(
    (s) => s.restTimerSoundEnabled
  );
  const restChimeThroughSilent = useAppPreferencesStore(
    (s) => s.restChimeThroughSilent
  );
  const setRestChimeThroughSilent = useAppPreferencesStore(
    (s) => s.setRestChimeThroughSilent
  );
  const duckMusicDuringCues = useAppPreferencesStore(
    (s) => s.duckMusicDuringCues
  );
  const setDuckMusicDuringCues = useAppPreferencesStore(
    (s) => s.setDuckMusicDuringCues
  );
  const phoneHeartRateEnabled = useAppPreferencesStore(
    (s) => s.phoneHeartRateEnabled
  );
  const setPhoneHeartRateEnabled = useAppPreferencesStore(
    (s) => s.setPhoneHeartRateEnabled
  );
  const setRestTimerSoundEnabled = useAppPreferencesStore(
    (s) => s.setRestTimerSoundEnabled
  );
  const workoutKeepAwakeEnabled = useAppPreferencesStore(
    (s) => s.workoutKeepAwakeEnabled
  );
  const setWorkoutKeepAwakeEnabled = useAppPreferencesStore(
    (s) => s.setWorkoutKeepAwakeEnabled
  );
  const focusNextSetOnRestEnd = useAppPreferencesStore(
    (s) => s.focusNextSetOnRestEnd
  );
  const setFocusNextSetOnRestEnd = useAppPreferencesStore(
    (s) => s.setFocusNextSetOnRestEnd
  );
  const plannedValuesAsPlaceholders = useAppPreferencesStore(
    (s) => s.plannedValuesAsPlaceholders
  );
  const setPlannedValuesAsPlaceholders = useAppPreferencesStore(
    (s) => s.setPlannedValuesAsPlaceholders
  );
  const focusMedia = useAppPreferencesStore((s) => s.focusMediaDefault);
  const setFocusMedia = useAppPreferencesStore((s) => s.setFocusMediaDefault);
  const exerciseSearchLanguage = useAppPreferencesStore(
    (s) => s.exerciseSearchLanguage
  );
  const setExerciseSearchLanguage = useAppPreferencesStore(
    (s) => s.setExerciseSearchLanguage
  );
  const exerciseSearchLanguageOptions = [
    {
      label: t('workoutSettings.exerciseSearchLanguageApp', {
        defaultValue: 'Same as app',
      }),
      value: 'app' as ExerciseSearchLanguage,
    },
    ...Object.entries(SHIPPED_LOCALES).map(([value, metadata]) => ({
      // i18n-audit-ignore-next-line dynamic-i18n-key -- registry metadata is a bounded static translation-key map
      label: t(metadata.displayNameKey, metadata.defaultDisplayName),
      value: value as ExerciseSearchLanguage,
    })),
  ];
  const restSheetRef = useRef<RestPeriodSheetRef>(null);
  const header = useScreenHeader({
    title: t('workoutSettings.title', { defaultValue: 'Workout Settings' }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <SettingsTargetScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        <SettingsTarget id="defaultRest" spaced>
          <SettingsRow
            title={t('workoutSettings.defaultRest', {
              defaultValue: 'Default rest period',
            })}
            subtitle={t('workoutSettings.defaultRestSubtitle', {
              defaultValue: 'Rest between sets for newly added exercises.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <PickerTrigger
                label={formatRestLabel(
                  defaultRestSec,
                  t('restPeriod.off', { defaultValue: 'Off' })
                )}
                onPress={() => restSheetRef.current?.present(defaultRestSec)}
                accessibilityLabel={t(
                  'workoutSettings.defaultRestAccessibility',
                  {
                    defaultValue: 'Default rest period, {{duration}}',
                    duration: formatRestLabel(
                      defaultRestSec,
                      t('restPeriod.off', { defaultValue: 'Off' })
                    ),
                  }
                )}
                containerStyle={{ width: 110 }}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget
          id="restSound"
          spaced
          standsInFor={[!restTimerSoundEnabled && 'restSoundSilent']}
        >
          <SettingsRow
            title={t('workoutSettings.restSound', {
              defaultValue: 'Rest timer sound',
            })}
            subtitle={t('workoutSettings.restSoundSubtitle', {
              defaultValue:
                'Play a sound when the rest timer ends while the app is open.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                value={restTimerSoundEnabled}
                onValueChange={setRestTimerSoundEnabled}
                accessibilityLabel={t(
                  'workoutSettings.restSoundAccessibility',
                  {
                    defaultValue: 'Rest timer sound',
                  }
                )}
              />
            }
          />
        </SettingsTarget>

        {restTimerSoundEnabled ? (
          <SettingsTarget id="restSoundSilent">
            <SettingsRow
              title={t('workoutSettings.restSoundSilent', {
                defaultValue: 'Play through silent mode',
              })}
              subtitle={
                Platform.OS === 'ios'
                  ? t('workoutSettings.restSoundSilentSubtitleIos', {
                      defaultValue:
                        'Play the rest chime even when your phone is on silent, including with the app in the background or the screen locked.',
                    })
                  : t('workoutSettings.restSoundSilentSubtitle', {
                      defaultValue:
                        'Play the rest chime even when your phone is on silent or vibrate.',
                    })
              }
              subtitleNumberOfLines={0}
              rightAccessory={
                <Switch
                  value={restChimeThroughSilent}
                  onValueChange={setRestChimeThroughSilent}
                  accessibilityLabel={t(
                    'workoutSettings.restSoundSilentAccessibility',
                    {
                      defaultValue: 'Play rest timer sound through silent mode',
                    }
                  )}
                />
              }
            />
          </SettingsTarget>
        ) : null}

        <SettingsTarget id="liveEvents" spaced>
          <SettingsRow
            title={liveEventsTitle}
            subtitle={t('workoutSettings.liveEventsHint', {
              defaultValue:
                'Send workout, set and rest timer events to your server for subscribed webhooks. Requires a connection.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                value={liveEvents}
                onValueChange={setLiveEvents}
                accessibilityLabel={liveEventsTitle}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget id="duckMusic" spaced>
          <SettingsRow
            title={t('workoutSettings.duckMusic', {
              defaultValue: 'Lower music during cues',
            })}
            subtitle={t('workoutSettings.duckMusicSubtitle', {
              defaultValue:
                'Briefly turn down music from other apps while a workout beep or spoken cue plays.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                value={duckMusicDuringCues}
                onValueChange={setDuckMusicDuringCues}
                accessibilityLabel={t(
                  'workoutSettings.duckMusicAccessibility',
                  {
                    defaultValue: 'Lower music during cues',
                  }
                )}
              />
            }
          />
        </SettingsTarget>

        {LiveHeartRateModule?.isAvailable() ? (
          <SettingsTarget id="headphoneHeartRate" spaced>
            <SettingsRow
              title={t('workoutSettings.headphoneHeartRate', {
                defaultValue: 'Headphone heart rate',
              })}
              subtitle={t('workoutSettings.headphoneHeartRateSubtitle', {
                defaultValue:
                  'Show heart rate from AirPods Pro 3 during a strength workout. Opens a workout session on your iPhone; with an Apple Watch paired it only starts if the watch sends nothing.',
              })}
              subtitleNumberOfLines={0}
              rightAccessory={
                <Switch
                  value={phoneHeartRateEnabled}
                  onValueChange={setPhoneHeartRateEnabled}
                  accessibilityLabel={t(
                    'workoutSettings.headphoneHeartRateAccessibility',
                    { defaultValue: 'Headphone heart rate' }
                  )}
                />
              }
            />
          </SettingsTarget>
        ) : null}

        <SettingsTarget id="keepAwake" spaced>
          <SettingsRow
            title={t('workoutSettings.keepAwake', {
              defaultValue: 'Keep screen awake',
            })}
            subtitle={t('workoutSettings.keepAwakeSubtitle', {
              defaultValue:
                'Prevent the screen from sleeping while a workout is active.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                value={workoutKeepAwakeEnabled}
                onValueChange={setWorkoutKeepAwakeEnabled}
                accessibilityLabel={t(
                  'workoutSettings.keepAwakeAccessibility',
                  {
                    defaultValue: 'Keep screen awake',
                  }
                )}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget id="restEndFocus" spaced>
          <SettingsRow
            title={t('workoutSettings.restEndFocus', {
              defaultValue: 'Focus the next set when a rest ends',
            })}
            subtitle={t('workoutSettings.restEndFocusSubtitle', {
              defaultValue:
                "When a rest timer runs out on its own, put the cursor in the next set's first value and open the keyboard.",
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                value={focusNextSetOnRestEnd}
                onValueChange={setFocusNextSetOnRestEnd}
                accessibilityLabel={t(
                  'workoutSettings.restEndFocusAccessibility',
                  {
                    defaultValue: 'Focus the next set when a rest ends',
                  }
                )}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget id="plannedPlaceholders" spaced>
          <SettingsRow
            title={t('workoutSettings.plannedPlaceholders', {
              defaultValue: 'Use planned values as placeholders',
            })}
            subtitle={t('workoutSettings.plannedPlaceholdersSubtitle', {
              defaultValue:
                "Workouts started from a plan or saved workout suggest its planned weight and reps instead of last session's. Applies from the next workout you start.",
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                value={plannedValuesAsPlaceholders}
                onValueChange={setPlannedValuesAsPlaceholders}
                accessibilityLabel={t(
                  'workoutSettings.plannedPlaceholdersAccessibility',
                  { defaultValue: 'Use planned values as placeholders' }
                )}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget id="exercisePhoto" spaced>
          <SettingsRow
            title={t('workoutSettings.focusMedia', {
              defaultValue: 'Exercise photo',
            })}
            subtitle={t('workoutSettings.focusMediaSubtitle', {
              defaultValue:
                'Show the exercise photo large or as a small thumbnail. You can change it during the workout.',
            })}
            subtitleNumberOfLines={0}
            testID="focus-media-picker"
            rightAccessory={
              <View style={{ width: 150 }}>
                <SegmentedControl
                  segments={[
                    {
                      key: 'expanded',
                      label: t('workoutSettings.focusMediaLarge', {
                        defaultValue: 'Large',
                      }),
                    },
                    {
                      key: 'minimized',
                      label: t('workoutSettings.focusMediaSmall', {
                        defaultValue: 'Small',
                      }),
                    },
                  ]}
                  activeKey={focusMedia}
                  onSelect={setFocusMedia}
                />
              </View>
            }
          />
        </SettingsTarget>

        <SettingsTarget id="exerciseSearchLanguage" spaced>
          <SettingsRow
            title={t('workoutSettings.exerciseSearchLanguage', {
              defaultValue: 'Exercise search language',
            })}
            subtitle={t('workoutSettings.exerciseSearchLanguageSubtitle', {
              defaultValue:
                'Search online exercise databases that support languages, and name the exercises you add from them, in this language. Free Exercise DB keeps its catalog names.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <BottomSheetPicker
                value={exerciseSearchLanguage}
                options={exerciseSearchLanguageOptions}
                onSelect={setExerciseSearchLanguage}
                title={t('workoutSettings.exerciseSearchLanguage', {
                  defaultValue: 'Exercise search language',
                })}
                containerStyle={{ flex: 1, maxWidth: 200 }}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget id="warmup" spaced>
          <SettingsRow
            title={t('workoutSettings.warmupCalculator', {
              defaultValue: 'Warm-up calculator',
            })}
            subtitle={t('workoutSettings.warmupCalculatorSubtitle', {
              defaultValue:
                'The ramp, and the weights it rounds to, for warm-up sets you add to an exercise.',
            })}
            subtitleNumberOfLines={0}
            onPress={() => navigation.navigate('WarmupSettings')}
          />
        </SettingsTarget>

        <SettingsTarget id="treadmill" spaced>
          <SettingsRow
            title={t('workoutSettings.treadmillStride', {
              defaultValue: 'Treadmill & stride',
            })}
            subtitle={t('workoutSettings.treadmillStrideSubtitle', {
              defaultValue:
                'See and set the stride used to estimate indoor distance, and correct a treadmill that reads long or short.',
            })}
            subtitleNumberOfLines={0}
            onPress={() => navigation.navigate('TreadmillSettings')}
          />
        </SettingsTarget>

        <SettingsTarget id="runWindow" spaced>
          <SettingsRow
            title={t('workoutSettings.runWindow', {
              defaultValue: 'Best time to run',
            })}
            subtitle={t('workoutSettings.runWindowSubtitle', {
              defaultValue:
                'When you can run, the dark, and your area. Needs a weather provider.',
            })}
            subtitleNumberOfLines={0}
            onPress={() => navigation.navigate('RunWindowSettings')}
          />
        </SettingsTarget>

        <SettingsTarget id="adaptiveCoaching" spaced>
          <SettingsRow
            title={t('workoutSettings.adaptiveCoaching', {
              defaultValue: 'Adaptive suggestions',
            })}
            subtitle={t('workoutSettings.adaptiveCoachingSubtitle', {
              defaultValue:
                "Adapts upcoming sets and exercise suggestions based on your logged session feedback. Also needed for suggested changes to today's workout.",
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                value={coachingSettings?.adaptive_suggestions ?? true}
                disabled={coachingLoading || isUpdatingCoaching}
                onValueChange={(value) =>
                  updateCoachingSettings({ adaptive_suggestions: value })
                }
                accessibilityLabel={t(
                  'workoutSettings.adaptiveCoachingAccessibility',
                  {
                    defaultValue: 'Adaptive suggestions',
                  }
                )}
              />
            }
          />
        </SettingsTarget>

        {/* Left out for a server that has no such switch. */}
        {coachingSettings?.session_adjustments !== undefined && (
          <SettingsTarget id="sessionAdjustments" spaced>
            <SettingsRow
              title={t('workoutSettings.sessionAdjustments', {
                defaultValue: "Suggest changes to today's workout",
              })}
              subtitle={t('workoutSettings.sessionAdjustmentsSubtitle', {
                defaultValue:
                  'Before a planned workout, suggests swaps or fewer sets for tired muscles, upcoming runs or a short day.',
              })}
              subtitleNumberOfLines={0}
              rightAccessory={
                <Switch
                  value={areSessionAdjustmentsOn(coachingSettings)}
                  disabled={
                    isUpdatingCoaching || !coachingSettings.adaptive_suggestions
                  }
                  onValueChange={(value) =>
                    updateCoachingSettings({ session_adjustments: value })
                  }
                  accessibilityLabel={t('workoutSettings.sessionAdjustments', {
                    defaultValue: "Suggest changes to today's workout",
                  })}
                />
              }
            />
          </SettingsTarget>
        )}

        <SettingsTarget id="variations" spaced>
          <SettingsRow
            title={t('workoutSettings.variationSuggestions', {
              defaultValue: 'Variation suggestions',
            })}
            subtitle={t('workoutSettings.variationSuggestionsSubtitle', {
              defaultValue:
                'Suggests swapping an exercise you have done in most recent workouts.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                value={variationSuggestions.enabled}
                disabled={
                  variationSuggestions.isLoading ||
                  variationSuggestions.isUpdating
                }
                onValueChange={variationSuggestions.setEnabled}
                accessibilityLabel={t(
                  'workoutSettings.variationSuggestionsAccessibility',
                  { defaultValue: 'Variation suggestions' }
                )}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget id="heartRateZones" spaced>
          <SettingsRow
            title={t('settings.rows.heartRateZones', {
              defaultValue: 'Heart Rate Zones',
            })}
            subtitle={t('settings.rows.heartRateZonesSubtitle', {
              defaultValue: 'Max and resting heart rate, zone method',
            })}
            subtitleNumberOfLines={0}
            onPress={() => navigation.navigate('HeartRateZonesSettings')}
          />
        </SettingsTarget>

        <SettingsTarget id="guidedWorkout">
          <GuidedWorkoutSettingsSection />
        </SettingsTarget>
      </SettingsTargetScrollView>

      <RestPeriodSheet ref={restSheetRef} onChange={setDefaultRestSec} />
    </View>
  );
};

export default WorkoutSettingsScreen;
