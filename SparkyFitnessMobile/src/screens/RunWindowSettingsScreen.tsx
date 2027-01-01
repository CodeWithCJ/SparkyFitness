import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import BottomSheetPicker from '../components/BottomSheetPicker';
import FormInput from '../components/FormInput';
import SettingsRow from '../components/SettingsRow';
import {
  SettingsTarget,
  SettingsTargetScrollView,
} from '../components/SettingsTarget';
import Button from '../components/ui/Button';
import Switch from '../components/ui/Switch';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import {
  findRunWindowArea,
  RunWindowPermissionError,
} from '../services/runWindowArea';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { formatHourLabel } from '../utils/entryTimeDisplay';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'RunWindowSettings'>;

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

const RunWindowSettingsScreen: React.FC<Props> = () => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const { preferences } = usePreferences();

  const earliest = useAppPreferencesStore((s) => s.runWindowEarliestHour);
  const latest = useAppPreferencesStore((s) => s.runWindowLatestHour);
  const setHours = useAppPreferencesStore((s) => s.setRunWindowHours);
  const avoidDark = useAppPreferencesStore((s) => s.runWindowAvoidDark);
  const setAvoidDark = useAppPreferencesStore((s) => s.setRunWindowAvoidDark);
  const area = useAppPreferencesStore((s) => s.runWindowArea);
  const setArea = useAppPreferencesStore((s) => s.setRunWindowArea);

  const [typed, setTyped] = useState(area?.label ?? '');
  const [finding, setFinding] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [needsPermission, setNeedsPermission] = useState(false);

  const header = useScreenHeader({
    title: t('runWindowSettings.title', {
      defaultValue: 'Best time to run',
    }),
    left: { kind: 'back' },
  });

  const hourLabel = (hour: number) =>
    formatHourLabel(hour % 24, preferences?.time_format);
  const earliestTitle = t('runWindowSettings.earliest', {
    defaultValue: 'Earliest I can run',
  });
  const latestTitle = t('runWindowSettings.latest', {
    defaultValue: 'Done running by',
  });

  const saveArea = async () => {
    if (!typed.trim()) {
      setArea(null);
      setNotFound(false);
      return;
    }
    setFinding(true);
    let found: Awaited<ReturnType<typeof findRunWindowArea>> = null;
    let denied = false;
    try {
      found = await findRunWindowArea(typed);
    } catch (error) {
      denied = error instanceof RunWindowPermissionError;
    }
    setFinding(false);
    setNeedsPermission(denied);
    setNotFound(found === null && !denied);
    if (found) setArea(found);
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <SettingsTargetScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        <Text className="text-text-secondary text-sm mb-4">
          {t('runWindowSettings.description', {
            defaultValue:
              'On a run day, the Diary and the Record screen say when the weather is best. It needs a weather provider, added on the web under Settings.',
          })}
        </Text>

        <SettingsTarget id="runWindowEarliest" spaced>
          <SettingsRow
            title={earliestTitle}
            rightAccessory={
              <BottomSheetPicker
                value={earliest}
                options={HOURS.filter((hour) => hour < latest).map((hour) => ({
                  label: hourLabel(hour),
                  value: hour,
                }))}
                onSelect={(hour) => setHours(hour, latest)}
                title={earliestTitle}
                containerStyle={{ width: 130 }}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget id="runWindowLatest" spaced>
          <SettingsRow
            title={latestTitle}
            rightAccessory={
              <BottomSheetPicker
                value={latest}
                options={HOURS.map((hour) => hour + 1)
                  .filter((hour) => hour > earliest)
                  .map((hour) => ({ label: hourLabel(hour), value: hour }))}
                onSelect={(hour) => setHours(earliest, hour)}
                title={latestTitle}
                containerStyle={{ width: 130 }}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget id="runWindowAvoidDark" spaced>
          <SettingsRow
            title={t('runWindowSettings.avoidDark', {
              defaultValue: 'Avoid the dark',
            })}
            subtitle={t('runWindowSettings.avoidDarkSubtitle', {
              defaultValue: 'Offers daylight hours when there are any.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              <Switch
                value={avoidDark}
                onValueChange={setAvoidDark}
                accessibilityLabel={t('runWindowSettings.avoidDark', {
                  defaultValue: 'Avoid the dark',
                })}
              />
            }
          />
        </SettingsTarget>

        <SettingsTarget id="runWindowArea" spaced>
          <View className="bg-surface rounded-xl p-4">
            <Text className="text-text-primary text-base font-medium">
              {t('runWindowSettings.area', { defaultValue: 'My area' })}
            </Text>
            <Text className="text-text-secondary text-sm mt-1 mb-3">
              {t('runWindowSettings.areaSubtitle', {
                defaultValue:
                  'Used when the phone has no last known place. A town, postcode or "latitude, longitude". Coordinates stay on this phone; a town or postcode is looked up by the map service on the phone. Only the rounded place goes to your weather provider.',
              })}
            </Text>
            <FormInput
              testID="run-window-area"
              accessibilityLabel={t('runWindowSettings.area', {
                defaultValue: 'My area',
              })}
              value={typed}
              onChangeText={(text) => {
                setTyped(text);
                setNotFound(false);
                setNeedsPermission(false);
              }}
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => void saveArea()}
            />
            {notFound ? (
              <Text className="text-icon-danger text-sm mt-2">
                {t('runWindowSettings.areaNotFound', {
                  defaultValue:
                    'That place was not found. Try a town or coordinates.',
                })}
              </Text>
            ) : null}
            {needsPermission ? (
              <Text className="text-icon-danger text-sm mt-2">
                {t('runWindowSettings.areaNeedsPermission', {
                  defaultValue:
                    'Looking up a town needs location access. Allow location for this app, or type coordinates.',
                })}
              </Text>
            ) : null}
            <Button
              variant="outline"
              className="mt-3"
              disabled={finding}
              onPress={() => void saveArea()}
            >
              {t('runWindowSettings.saveArea', { defaultValue: 'Save area' })}
            </Button>
          </View>
        </SettingsTarget>
      </SettingsTargetScrollView>
    </View>
  );
};

export default RunWindowSettingsScreen;
