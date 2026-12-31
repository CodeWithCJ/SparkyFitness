import React, { useState } from 'react';
import { useDeviceTimezone } from '../hooks/useDeviceClock';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  needsBowelWarning,
  todayInZone,
  type BowelMovementResponse,
  type BristolType,
} from '@workspace/shared';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { formatTooltipDate } from '../components/charts/chartFormatting';
import FeatureOffView from '../components/FeatureOffView';
import SegmentedControl from '../components/SegmentedControl';
import StatusView from '../components/StatusView';
import Button from '../components/ui/Button';
import { BowelCalendar } from '../components/bowel/BowelCalendar';
import { BowelEntryRow } from '../components/bowel/BowelEntryRow';
import { BowelWarning } from '../components/bowel/BowelWarning';
import { BowelWeekRow } from '../components/bowel/BowelWeekRow';
import { BristolPicker } from '../components/bowel/BristolPicker';
import {
  useBowelContext,
  useBowelDay,
  useBowelMutations,
} from '../hooks/useBowelTracking';
import { useSetMobileFeatureChoice } from '../hooks/useFeatureChoices';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useDiaryDateStore } from '../stores/diaryDateStore';
import type { RootStackScreenProps } from '../types/navigation';
import { bowelDateTime, bowelTime, bowelTypeTitle } from '../utils/bowel';
import { formatLocalizedNumber } from '../localization';

type Props = RootStackScreenProps<'Bowel'>;

/** A day of bowel movements: quick log, the last week and the day's entries. */
const BowelScreen: React.FC<Props> = ({ route, navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const { preferences } = usePreferences();
  const timezone = useDeviceTimezone();

  const [date, setDate] = useState(
    () => route.params?.date ?? useDiaryDateStore.getState().selectedDate
  );
  const [tab, setTab] = useState<'log' | 'history'>('log');
  const [openContext, setOpenContext] = useState<string | null>(null);
  const { isEnabled: isFeatureOn } = useMobileFeatures();
  const featureChoice = useSetMobileFeatureChoice();
  const isOff = !isFeatureOn('bowelTracking');
  const dayQuery = useBowelDay(date, !isOff);
  const contextQuery = useBowelContext(openContext ? [openContext] : []);
  const { logMovement, deleteMovement, setNoMovement, isLogging } =
    useBowelMutations();

  const header = useScreenHeader({ left: { kind: 'back' } });
  const day = dayQuery.data;

  const showError = (text1: string) => Toast.show({ type: 'error', text1 });
  const saveError = () =>
    showError(
      t('bowel.errors.save', { defaultValue: 'Could not save the entry.' })
    );
  const deleteError = () =>
    showError(
      t('bowel.errors.delete', { defaultValue: 'Could not delete the entry.' })
    );

  const quickLog = async (type: BristolType | null) => {
    try {
      const entry = await logMovement({
        entry_date: date,
        bristol_type: type,
        // A past day has no "now": noon is as good a guess as any.
        ...(date !== todayInZone(timezone) && {
          occurred_at: bowelDateTime(date, '12:00', timezone),
        }),
      });
      Toast.show({
        type: 'success',
        text1:
          type === null
            ? t('bowel.toast.saved', { defaultValue: 'Movement saved' })
            : bowelTypeTitle(type, t),
        text2: t('bowel.toast.tapUndo', { defaultValue: 'Tap to undo' }),
        props: {
          onPress: () => {
            Toast.hide();
            deleteMovement(entry).catch(deleteError);
          },
        },
      });
    } catch {
      saveError();
    }
  };

  const confirmDelete = (entry: BowelMovementResponse) => {
    Alert.alert(
      t('bowel.deleteTitle', { defaultValue: 'Delete this entry?' }),
      undefined,
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () => {
            deleteMovement(entry).catch(deleteError);
          },
        },
      ]
    );
  };

  const renderContent = () => {
    if (isOff) {
      return (
        <FeatureOffView
          title={t('featureSettings.off.title', {
            defaultValue: '{{name}} is turned off',
            name: t('bowel.title', { defaultValue: 'Bowel movements' }),
          })}
          turnOnDisabled={
            featureChoice.state !== 'ready' || featureChoice.isPending
          }
          onTurnOn={() => featureChoice.setFeatureOn('bowelTracking', true)}
          onOpenFeatures={() => navigation.navigate('FeatureSettings')}
        />
      );
    }
    if (dayQuery.isLoading) {
      return (
        <StatusView
          loading
          title={t('bowel.loading', { defaultValue: 'Loading...' })}
        />
      );
    }
    // A saved copy still shows when a refresh fails.
    if (!day) {
      return (
        <StatusView
          icon="bowel"
          iconTone="danger"
          iconSize={64}
          title={t('bowel.loadError', {
            defaultValue: 'Failed to load this day.',
          })}
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => void dayQuery.refetch(),
            variant: 'primary',
          }}
        />
      );
    }
    const lastText = day.last
      ? day.last.entry_date === date
        ? bowelTime(day.last.occurred_at, timezone, preferences?.time_format)
        : t('bowel.stats.daysAgo', {
            defaultValue: '{{formattedCount}} days ago',
            count: day.days_since_last ?? 0,
            formattedCount: formatLocalizedNumber(day.days_since_last ?? 0),
          })
      : t('bowel.stats.none', { defaultValue: 'None yet' });
    return (
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        <Text className="text-2xl font-bold text-text-primary mb-3">
          {t('bowel.title', { defaultValue: 'Bowel movements' })}
        </Text>

        <View className="mb-3">
          <SegmentedControl
            segments={[
              {
                key: 'log',
                label: t('bowel.tabs.log', { defaultValue: 'Log' }),
              },
              {
                key: 'history',
                label: t('bowel.tabs.history', { defaultValue: 'History' }),
              },
            ]}
            activeKey={tab}
            onSelect={setTab}
          />
        </View>

        {tab === 'history' ? (
          <>
            <BowelCalendar
              key={date.slice(0, 7)}
              selectedDate={date}
              onSelectDate={(day) => {
                // A tapped day opens with its entries, ready to add to.
                setDate(day);
                setOpenContext(null);
                setTab('log');
              }}
            />
            <Button
              variant="secondary"
              onPress={() => navigation.navigate('BowelReport')}
            >
              {t('bowel.seeReport', { defaultValue: 'See report' })}
            </Button>
          </>
        ) : (
          <>
            <View className="bg-surface rounded-xl p-4 mb-3 shadow-sm gap-3">
              <View className="flex-row justify-between">
                <View>
                  <Text className="text-xs text-text-muted">
                    {date === todayInZone(timezone)
                      ? t('bowel.stats.thisDay', { defaultValue: 'This day' })
                      : formatTooltipDate(date)}
                  </Text>
                  <Text className="text-2xl font-bold text-text-primary">
                    {day.no_movement
                      ? t('bowel.stats.noMovement', {
                          defaultValue: 'No movement',
                        })
                      : day.count > 0
                        ? formatLocalizedNumber(day.count)
                        : t('bowel.stats.notLogged', {
                            defaultValue: 'Not logged',
                          })}
                  </Text>
                </View>
                <View className="items-end">
                  <Text className="text-xs text-text-muted">
                    {t('bowel.stats.last', { defaultValue: 'Last one' })}
                  </Text>
                  <Text className="text-2xl font-bold text-text-primary">
                    {lastText}
                  </Text>
                </View>
              </View>
              <BowelWeekRow week={day.week} entries={day.entries} />
            </View>

            <Text className="text-xs font-semibold uppercase text-text-secondary mb-2">
              {t('bowel.quickLog', { defaultValue: 'Quick log' })}
            </Text>
            <BristolPicker
              value={null}
              disabled={isLogging}
              onPick={(type) => void quickLog(type)}
            />
            <View className="flex-row gap-3 mt-2 mb-3">
              <View className="flex-1">
                <Button
                  variant="secondary"
                  disabled={isLogging}
                  onPress={() => void quickLog(null)}
                >
                  {t('bowel.notSure', { defaultValue: 'Save without a type' })}
                </Button>
              </View>
              <View className="flex-1">
                <Button
                  variant="primary"
                  onPress={() => navigation.navigate('BowelLog', { date })}
                >
                  {t('bowel.logDetails', { defaultValue: 'Log with details' })}
                </Button>
              </View>
            </View>
            {day.count === 0 && (
              <View className="mb-3">
                <Button
                  variant="secondary"
                  onPress={() => {
                    setNoMovement(date, !day.no_movement).catch(saveError);
                  }}
                >
                  {day.no_movement
                    ? t('bowel.undoNoMovement', {
                        defaultValue: 'Remove the no movement mark',
                      })
                    : t('bowel.noMovementDay', {
                        defaultValue: 'No movement this day',
                      })}
                </Button>
              </View>
            )}

            {day.entries.some(needsBowelWarning) && (
              <View className="mb-3">
                <BowelWarning />
              </View>
            )}

            <Text className="text-xs font-semibold uppercase text-text-secondary mb-2">
              {t('bowel.entries', { defaultValue: 'Entries' })}
            </Text>
            <View className="bg-surface rounded-xl mb-4 overflow-hidden">
              {day.entries.length === 0 ? (
                <Text className="text-sm text-text-muted p-4">
                  {day.no_movement
                    ? t('bowel.emptyMarked', {
                        defaultValue: 'Marked as no movement',
                      })
                    : t('bowel.empty', {
                        defaultValue: 'Nothing logged for this day',
                      })}
                </Text>
              ) : (
                day.entries.map((entry, index) => (
                  <View
                    key={entry.id}
                    className={index > 0 ? 'border-t border-border-subtle' : ''}
                  >
                    <BowelEntryRow
                      entry={entry}
                      timezone={timezone}
                      timeFormat={preferences?.time_format}
                      onEdit={() => navigation.navigate('BowelLog', { entry })}
                      onDelete={() => confirmDelete(entry)}
                      expanded={openContext === entry.id}
                      context={contextQuery.data?.find(
                        (item) => item.entry_id === entry.id
                      )}
                      contextStatus={
                        contextQuery.isError
                          ? 'error'
                          : contextQuery.isLoading
                            ? 'loading'
                            : undefined
                      }
                      onRetryContext={() => void contextQuery.refetch()}
                      onToggleContext={() =>
                        setOpenContext(
                          openContext === entry.id ? null : entry.id
                        )
                      }
                    />
                  </View>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      {renderContent()}
    </View>
  );
};

export default BowelScreen;
