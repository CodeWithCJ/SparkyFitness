import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';

import FocusPage from './FocusPage';
import Icon from './Icon';
import { formatRestLabel } from './RestPeriodChip';
import SettingsRow, { SettingsRowGroup } from './SettingsRow';
import Switch from './ui/Switch';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';

const REST_STEP_SEC = 15;
const MAX_REST_SEC = 60 * 60;

/** Two or more choices side by side, the chosen one filled. */
function SettingTabs<K extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  const [textPrimary, accent, onAccent] = useCSSVariable([
    '--color-text-primary',
    '--color-accent-primary',
    '--color-accent-text',
  ]) as [string, string, string];
  return (
    <View className="mt-3 flex-row rounded-xl bg-raised p-1">
      {options.map((option) => {
        const selected = value === option.key;
        return (
          <Pressable
            key={option.key}
            onPress={() => onChange(option.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            className="min-h-[44px] flex-1 items-center justify-center rounded-lg px-2"
            style={selected ? { backgroundColor: accent } : undefined}
          >
            <Text
              className="text-center text-sm font-bold"
              style={{ color: selected ? onAccent : textPrimary }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

interface FocusWorkoutSettingsPageProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * The focus view's Workout settings page (Phone-Settings board), opened from
 * the workout menu: the few device-local choices the focus view honours. The
 * full Workout Settings screen stays one tap away for everything else.
 */
function FocusWorkoutSettingsPage({
  visible,
  onClose,
}: FocusWorkoutSettingsPageProps) {
  const { t } = useTranslation();
  const textPrimary = String(useCSSVariable('--color-text-primary'));
  const accent = String(useCSSVariable('--color-accent-primary'));
  const askEffort = useAppPreferencesStore((s) => s.watchRpeEnabled);
  const setAskEffort = useAppPreferencesStore((s) => s.setWatchRpeEnabled);
  const defaultRestSec = useAppPreferencesStore((s) => s.defaultRestSec);
  const setDefaultRestSec = useAppPreferencesStore((s) => s.setDefaultRestSec);
  const nowBanner = useAppPreferencesStore((s) => s.focusNowBanner);
  const setNowBanner = useAppPreferencesStore((s) => s.setFocusNowBanner);
  const mediaDefault = useAppPreferencesStore((s) => s.focusMediaDefault);
  const setMediaDefault = useAppPreferencesStore((s) => s.setFocusMediaDefault);
  const holdAtZero = useAppPreferencesStore((s) => s.focusHoldAtZero);
  const setHoldAtZero = useAppPreferencesStore((s) => s.setFocusHoldAtZero);
  const setInput = useAppPreferencesStore((s) => s.focusSetInput);
  const setSetInput = useAppPreferencesStore((s) => s.setFocusSetInput);
  const showPrevious = useAppPreferencesStore((s) => s.focusShowPrevious);
  const setShowPrevious = useAppPreferencesStore((s) => s.setFocusShowPrevious);
  const celebrateRecords = useAppPreferencesStore(
    (s) => s.focusCelebrateRecords
  );
  const setCelebrateRecords = useAppPreferencesStore(
    (s) => s.setFocusCelebrateRecords
  );

  const restLabel = formatRestLabel(
    defaultRestSec,
    t('restPeriod.off', { defaultValue: 'Off' })
  );
  const stepRest = (delta: number) =>
    setDefaultRestSec(
      Math.min(MAX_REST_SEC, Math.max(0, defaultRestSec + delta))
    );

  return (
    <FocusPage
      visible={visible}
      onClose={onClose}
      title={t('activeWorkout.focus.settings.title', {
        defaultValue: 'Workout settings',
      })}
      doneTestID="focus-settings-done"
    >
      <SettingsRowGroup>
        <SettingsRow
          title={t('watchSettings.rpeTitle', {
            defaultValue: 'Ask for effort (RPE) after each set',
          })}
          subtitle={t('activeWorkout.focus.settings.askEffortSubtitle', {
            defaultValue:
              'Shows the effort sheet after Log set when the set has no effort yet, here and on the watch (the same setting as Watch settings). You can also type it next to Log set. Rest still starts at Log set. The metric column is chosen in the set table.',
          })}
          subtitleNumberOfLines={0}
          rightAccessory={
            <Switch
              trackColor={{ true: accent }}
              testID="focus-settings-ask-effort"
              value={askEffort}
              onValueChange={setAskEffort}
              accessibilityLabel={t('watchSettings.rpeTitle', {
                defaultValue: 'Ask for effort (RPE) after each set',
              })}
            />
          }
        />
        <SettingsRow
          title={t('activeWorkout.focus.settings.restTimer', {
            defaultValue: 'Rest timer',
          })}
          subtitle={t('activeWorkout.focus.settings.restTimerSubtitle', {
            defaultValue: 'Default length. ±15 s buttons on the rest bar.',
          })}
          subtitleNumberOfLines={0}
          rightAccessory={
            <View className="flex-row items-center gap-1.5">
              <Pressable
                onPress={() => stepRest(-REST_STEP_SEC)}
                disabled={defaultRestSec <= 0}
                accessibilityRole="button"
                accessibilityLabel={t(
                  'activeWorkout.focus.settings.restShorter',
                  { defaultValue: 'Shorter default rest' }
                )}
                className={`h-9 w-9 items-center justify-center rounded-full bg-raised active:opacity-70 ${defaultRestSec <= 0 ? 'opacity-40' : ''}`}
              >
                <Icon name="remove" size={18} color={textPrimary} />
              </Pressable>
              <Text
                testID="focus-settings-rest"
                className="min-w-12 text-center text-[16px] font-bold text-text-primary"
              >
                {restLabel}
              </Text>
              <Pressable
                onPress={() => stepRest(REST_STEP_SEC)}
                accessibilityRole="button"
                accessibilityLabel={t(
                  'activeWorkout.focus.settings.restLonger',
                  { defaultValue: 'Longer default rest' }
                )}
                className="h-9 w-9 items-center justify-center rounded-full bg-raised active:opacity-70"
              >
                <Icon name="add" size={18} color={textPrimary} />
              </Pressable>
            </View>
          }
        />
        <SettingsRow
          title={t('activeWorkout.focus.settings.nowCard', {
            defaultValue: 'Now banner',
          })}
          subtitle={t('activeWorkout.focus.settings.nowCardSubtitle', {
            defaultValue:
              'Shown only while you view another exercise. Tap it to return to the current one.',
          })}
          subtitleNumberOfLines={0}
          rightAccessory={
            <Switch
              trackColor={{ true: accent }}
              testID="focus-settings-now-card"
              value={nowBanner}
              onValueChange={setNowBanner}
              accessibilityLabel={t('activeWorkout.focus.settings.nowCard', {
                defaultValue: 'Now banner',
              })}
            />
          }
        />
        <SettingsRow
          title={t('activeWorkout.focus.settings.largeImage', {
            defaultValue: 'Large image on first set',
          })}
          subtitle={t('activeWorkout.focus.settings.largeImageSubtitle', {
            defaultValue:
              'Shows the demo big before set 1, then minimizes to the thumbnail. Tap the image to enlarge it any time.',
          })}
          subtitleNumberOfLines={0}
          rightAccessory={
            <Switch
              trackColor={{ true: accent }}
              testID="focus-settings-large-image"
              value={mediaDefault === 'expanded'}
              onValueChange={(on) =>
                setMediaDefault(on ? 'expanded' : 'minimized')
              }
              accessibilityLabel={t('activeWorkout.focus.settings.largeImage', {
                defaultValue: 'Large image on first set',
              })}
            />
          }
        />
        <View className="px-4 py-3" testID="focus-settings-set-input">
          <Text className="text-base font-medium text-text-primary">
            {t('activeWorkout.focus.settings.setInput', {
              defaultValue: 'Enter weight and reps with',
            })}
          </Text>
          <Text className="mt-0.5 text-sm text-text-secondary">
            {t('activeWorkout.focus.settings.setInputSubtitle', {
              defaultValue:
                'What opens when you tap the weight or reps of the current set. The wheels move in the same steps as the + and − buttons.',
            })}
          </Text>
          <SettingTabs
            options={[
              {
                key: 'keyboard',
                label: t('activeWorkout.focus.settings.setInputKeyboard', {
                  defaultValue: 'Keyboard',
                }),
              },
              {
                key: 'wheels',
                label: t('activeWorkout.focus.settings.setInputWheels', {
                  defaultValue: 'Wheels',
                }),
              },
            ]}
            value={setInput}
            onChange={setSetInput}
          />
        </View>
        <View className="px-4 py-3" testID="focus-settings-hold-at-zero">
          <Text className="text-base font-medium text-text-primary">
            {t('activeWorkout.focus.settings.holdAtZero', {
              defaultValue: 'Timed hold at zero',
            })}
          </Text>
          <Text className="mt-0.5 text-sm text-text-secondary">
            {t('activeWorkout.focus.settings.holdAtZeroSubtitle', {
              defaultValue:
                'Keep going: the timer counts up past zero so you can hold longer; tap to finish, or it stops by itself at 2× the plan time (a 45 s plan stops at 1:30). Log at zero: the hold ends and logs the plan time.',
            })}
          </Text>
          <SettingTabs
            options={[
              {
                key: 'keep',
                label: t('activeWorkout.focus.settings.holdKeep', {
                  defaultValue: 'Keep going',
                }),
              },
              {
                key: 'log',
                label: t('activeWorkout.focus.settings.holdLog', {
                  defaultValue: 'Log at zero',
                }),
              },
            ]}
            value={holdAtZero}
            onChange={setHoldAtZero}
          />
        </View>
        <SettingsRow
          title={t('activeWorkout.focus.settings.previousValues', {
            defaultValue: 'Previous values',
          })}
          subtitle={t('activeWorkout.focus.settings.previousValuesSubtitle', {
            defaultValue:
              "Last time's values in each row, and your recent sessions under the sets.",
          })}
          subtitleNumberOfLines={0}
          rightAccessory={
            <Switch
              trackColor={{ true: accent }}
              testID="focus-settings-previous"
              value={showPrevious}
              onValueChange={setShowPrevious}
              accessibilityLabel={t(
                'activeWorkout.focus.settings.previousValues',
                { defaultValue: 'Previous values' }
              )}
            />
          }
        />
        <SettingsRow
          title={t('activeWorkout.focus.settings.celebrateRecords', {
            defaultValue: 'Celebrate records',
          })}
          subtitle={t('activeWorkout.focus.settings.celebrateRecordsSubtitle', {
            defaultValue:
              'Shows the full-screen New PR card when a logged set beats your best. Records are still saved and shown on the workout summary when this is off.',
          })}
          subtitleNumberOfLines={0}
          rightAccessory={
            <Switch
              trackColor={{ true: accent }}
              testID="focus-settings-celebrate-records"
              value={celebrateRecords}
              onValueChange={setCelebrateRecords}
              accessibilityLabel={t(
                'activeWorkout.focus.settings.celebrateRecords',
                { defaultValue: 'Celebrate records' }
              )}
            />
          }
        />
      </SettingsRowGroup>
      <Text className="text-[14px] text-text-secondary">
        {t('activeWorkout.focus.settings.footnote', {
          defaultValue:
            'One exercise per screen. The strip on top moves between exercises.',
        })}
      </Text>
    </FocusPage>
  );
}

export default React.memo(FocusWorkoutSettingsPage);
