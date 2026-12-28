import React, { useRef, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  addDays,
  compareDays,
  utcToLocalDateTimeInput,
  type SharedCycleTestEntry,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../../../localization/i18n';
import { useCycleTests } from '../../../hooks/useCycleTests';
import { useCycleHistory } from '../../../hooks/useCycleHistory';
import { usePreferences } from '../../../hooks/usePreferences';
import { formatDate } from '../../../utils/dateUtils';
import { useToday } from '../../../hooks/useDeviceClock';
import { formatTimeLabel } from '../../../utils/entryTimeDisplay';
import Button from '../../ui/Button';
import TestDisclaimer from './TestDisclaimer';
import TestEntrySheet, { type TestEntrySheetRef } from './TestEntrySheet';
import { testResultLabel, testTypeLabel } from './testLabels';

interface CycleTestsSectionProps {
  date: string;
  onPositivePregnancyTest: (testDay: string) => void;
}

const CycleTestsSection: React.FC<CycleTestsSectionProps> = ({
  date,
  onPositivePregnancyTest,
}) => {
  const { t, i18n } = useTranslation();
  const dateLocale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';
  const { preferences } = usePreferences();
  const timezone =
    preferences?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const sheetRef = useRef<TestEntrySheetRef>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const today = useToday();

  const { cycles } = useCycleHistory();
  // The start of the cycle the selected day falls in, else the last 30 days.
  const cycleStart = cycles
    .map((c) => c.start_date)
    .filter((start) => compareDays(start, date) <= 0)
    .sort(compareDays)
    .pop();
  const { tests, isLoading, isError } = useCycleTests(
    cycleStart ?? addDays(date, -30),
    date
  );

  const dayEntries = tests.filter((e) => e.entry_date === date);
  const earlier = tests.filter((e) => e.entry_date !== date).reverse();
  const isFuture = compareDays(date, today) > 0;

  const row = (entry: SharedCycleTestEntry, withDate: boolean) => {
    const time = formatTimeLabel(
      utcToLocalDateTimeInput(entry.tested_at, timezone).slice(11),
      preferences?.time_format
    );
    const positive = entry.result === 'peak' || entry.result === 'positive';
    return (
      <TouchableOpacity
        key={entry.id}
        activeOpacity={0.7}
        onPress={() => sheetRef.current?.present(date, entry)}
        accessibilityRole="button"
        accessibilityHint={t('cycleTests.editTitle', {
          defaultValue: 'Edit test',
        })}
        className="border-t border-border-subtle py-2 gap-1"
      >
        <View className="flex-row items-center gap-2">
          <Text className="text-text-secondary text-xs">
            {withDate
              ? `${formatDate(entry.entry_date, dateLocale)}, ${time}`
              : time}
          </Text>
          <Text className="text-text-primary text-xs">
            {testTypeLabel(t, entry.test_type)}
          </Text>
          <View
            className={`rounded-full px-2 py-0.5 ${positive ? 'bg-accent-primary' : 'bg-raised'}`}
          >
            <Text
              className={`text-xs font-bold ${positive ? 'text-white' : 'text-text-primary'}`}
            >
              {testResultLabel(t, entry.result)}
            </Text>
          </View>
          {entry.tc_ratio != null && (
            <Text className="text-text-secondary text-xs">
              {t('cycleTests.ratioValue', {
                defaultValue: 'T/C {{ratio}}',
                ratio: formatLocalizedNumber(entry.tc_ratio, {
                  minimumFractionDigits: 2,
                }),
              })}
            </Text>
          )}
        </View>
        {!!entry.notes && (
          <Text className="text-text-secondary text-xs">{entry.notes}</Text>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <View className="bg-surface rounded-xl p-4 shadow-sm border-0 gap-2">
      <View className="flex-row items-center justify-between">
        <Text className="text-text-primary text-sm font-semibold">
          {t('cycleTests.title', { defaultValue: 'Tests' })}
        </Text>
        <Button
          variant="ghost"
          disabled={isFuture}
          onPress={() => sheetRef.current?.present(date)}
        >
          {t('cycleTests.addTitle', { defaultValue: 'Add test' })}
        </Button>
      </View>

      {dayEntries.length === 0 && (isLoading || isError) ? (
        <Text className="text-text-secondary text-sm">
          {isError
            ? t('cycleTests.loadError', {
                defaultValue: 'Could not load tests.',
              })
            : t('common.loading', { defaultValue: 'Loading...' })}
        </Text>
      ) : dayEntries.length === 0 ? (
        <Text className="text-text-secondary text-sm">
          {t('cycleTests.empty', { defaultValue: 'No tests logged.' })}
        </Text>
      ) : (
        <View>{dayEntries.map((e) => row(e, false))}</View>
      )}

      {earlier.length > 0 && (
        <View>
          <TouchableOpacity
            accessibilityRole="button"
            activeOpacity={0.7}
            accessibilityState={{ expanded: showEarlier }}
            onPress={() => setShowEarlier((v) => !v)}
            className="py-2"
          >
            <Text className="text-text-secondary text-sm">
              {cycleStart
                ? t('cycleTests.earlierCycle', {
                    defaultValue: 'Earlier this cycle ({{total}})',
                    total: earlier.length,
                  })
                : t('cycleTests.earlier', {
                    defaultValue: 'Earlier tests ({{total}})',
                    total: earlier.length,
                  })}
            </Text>
          </TouchableOpacity>
          {showEarlier && earlier.map((e) => row(e, true))}
        </View>
      )}

      <TestDisclaimer />

      <TestEntrySheet
        ref={sheetRef}
        onPositivePregnancyTest={onPositivePregnancyTest}
      />
    </View>
  );
};

export default CycleTestsSection;
