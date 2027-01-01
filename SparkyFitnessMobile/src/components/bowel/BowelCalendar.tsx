import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, View } from 'react-native';
import {
  BOWEL_CONSISTENCIES,
  bowelCalendarDays,
  type BowelConsistency,
  type BowelHistoryResponse,
} from '@workspace/shared';
import { useBowelHistory } from '../../hooks/useBowelTracking';
import { usePreferences } from '../../hooks/usePreferences';
import { formatLocalizedNumber, getAppLocale } from '../../localization';
import { monthGrid, shiftMonth } from '../../utils/symptomReport';
import { BristolDrawing } from './BristolDrawing';
import { formatLocalizedTimeOfDay } from '../../utils/medicationScheduleLocalization';

interface Props {
  /** The day the screen shows, `YYYY-MM-DD`; its month is shown first. */
  selectedDate: string;
  onSelectDate: (day: string) => void;
}

const pad = (n: number) => String(n).padStart(2, '0');

const DOT_CLASS: Record<BowelConsistency, string> = {
  typical: 'bg-emerald-500',
  hard: 'bg-amber-500',
  loose: 'bg-sky-500',
};
const UNTYPED_DOT = 'bg-slate-400';
/** More movements than this show as a count beside the dots. */
const MAX_DOTS = 4;

const MonthInsights = ({ history }: { history: BowelHistoryResponse }) => {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  const { summary, usual_time: usual } = history;
  if (summary.logged_days === 0) {
    return (
      <Text className="text-sm text-text-muted mt-3">
        {t('bowel.calendar.empty', {
          defaultValue: 'Nothing logged this month.',
        })}
      </Text>
    );
  }
  const share = (count: number) =>
    summary.typed_movements
      ? formatLocalizedNumber(count / summary.typed_movements, {
          style: 'percent',
          maximumFractionDigits: 0,
        })
      : '-';
  const clock = (hour: number) =>
    formatLocalizedTimeOfDay(
      `${pad(hour)}:00`,
      undefined,
      preferences?.time_format
    );
  const stats = [
    {
      label: t('bowel.calendar.loggedDays', { defaultValue: 'Days logged' }),
      value: formatLocalizedNumber(summary.logged_days),
    },
    {
      label: t('bowel.calendar.movements', { defaultValue: 'Movements' }),
      value: formatLocalizedNumber(summary.movements),
    },
    {
      label: t('bowel.calendar.perDay', { defaultValue: 'Per logged day' }),
      value:
        summary.per_day === null
          ? '-'
          : formatLocalizedNumber(summary.per_day, {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            }),
    },
    {
      label: t('bowel.consistency.typical', { defaultValue: 'Typical (3-4)' }),
      value: share(summary.consistency.typical),
    },
    {
      label: t('bowel.consistency.hard', { defaultValue: 'Hard (1-2)' }),
      value: share(summary.consistency.hard),
    },
    {
      label: t('bowel.consistency.loose', { defaultValue: 'Loose (5-7)' }),
      value: share(summary.consistency.loose),
    },
    {
      label: t('bowel.calendar.noMovementDays', {
        defaultValue: 'No-movement days',
      }),
      value: formatLocalizedNumber(summary.no_movement_days),
    },
    {
      label: t('bowel.calendar.usualTime', { defaultValue: 'Usual time' }),
      value: usual
        ? `${clock(usual.start_hour)} - ${clock(usual.end_hour)}`
        : '-',
    },
  ];
  return (
    <View className="flex-row flex-wrap mt-3 -mx-1">
      {stats.map((stat) => (
        <View key={stat.label} className="w-1/2 p-1">
          <View className="rounded-lg border border-border-subtle p-2">
            <Text className="text-xs text-text-muted">{stat.label}</Text>
            <Text className="text-base font-semibold text-text-primary">
              {stat.value}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
};

/**
 * A month of bowel movements with what it adds up to. A day with nothing
 * logged is left blank: it is unknown, not a day without a movement.
 */
export const BowelCalendar = ({ selectedDate, onSelectDate }: Props) => {
  const { t } = useTranslation();
  const [year, setYear] = useState(() => Number(selectedDate.slice(0, 4)));
  const [month, setMonth] = useState(() => Number(selectedDate.slice(5, 7)));
  const { offset, count, first, last } = monthGrid(year, month);
  const { data: history, isError } = useBowelHistory(first, last);
  const marks = bowelCalendarDays(history?.entries ?? []);
  const days = new Map(history?.days.map((day) => [day.date, day]));

  const groupLabels: Record<BowelConsistency, string> = {
    hard: t('bowel.consistency.hard', { defaultValue: 'Hard (1-2)' }),
    typical: t('bowel.consistency.typical', { defaultValue: 'Typical (3-4)' }),
    loose: t('bowel.consistency.loose', { defaultValue: 'Loose (5-7)' }),
  };
  const untypedLabel = t('bowel.calendar.noType', { defaultValue: 'No type' });
  const noMovementLabel = t('bowel.stats.noMovement', {
    defaultValue: 'No movement',
  });

  const shift = (delta: number) => {
    const next = shiftMonth(year, month, delta);
    setYear(next.year);
    setMonth(next.month);
  };
  const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
    date.toLocaleDateString(getAppLocale(), { ...options, timeZone: 'UTC' });

  const cells: (number | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: count }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const rows = Array.from({ length: cells.length / 7 }, (_, r) =>
    cells.slice(r * 7, r * 7 + 7)
  );

  return (
    <View className="bg-surface rounded-xl p-3 mb-4 shadow-sm">
      <View className="flex-row items-center justify-between mb-2">
        <Text className="text-base font-bold text-text-primary">
          {format(new Date(Date.UTC(year, month - 1, 1)), {
            month: 'long',
            year: 'numeric',
          })}
        </Text>
        <View className="flex-row">
          <TouchableOpacity
            onPress={() => shift(-1)}
            activeOpacity={0.7}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('bowel.calendar.previous', {
              defaultValue: 'Previous month',
            })}
            className="px-3 py-1"
          >
            <Text className="text-lg text-text-primary">‹</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => shift(1)}
            activeOpacity={0.7}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('bowel.calendar.next', {
              defaultValue: 'Next month',
            })}
            className="px-3 py-1"
          >
            <Text className="text-lg text-text-primary">›</Text>
          </TouchableOpacity>
        </View>
      </View>

      {isError && (
        <Text className="text-sm text-text-muted mb-2">
          {t('bowel.calendar.error', {
            defaultValue: 'Could not load this month.',
          })}
        </Text>
      )}

      <View className="flex-row mb-1">
        {Array.from({ length: 7 }, (_, i) => (
          <Text
            key={i}
            className="flex-1 text-center text-[11px] text-text-muted"
          >
            {/* 1 January 2024 was a Monday. */}
            {format(new Date(Date.UTC(2024, 0, 1 + i)), { weekday: 'narrow' })}
          </Text>
        ))}
      </View>

      {rows.map((row, r) => (
        <View key={r} className="flex-row">
          {row.map((dayNum, c) => {
            if (dayNum == null)
              return <View key={c} className="flex-1 p-0.5" />;
            const date = `${year}-${pad(month)}-${pad(dayNum)}`;
            const mark = marks.get(date);
            const marked = days.get(date)?.no_movement === true;
            const selected = date === selectedDate;
            return (
              <View key={c} className="flex-1 p-0.5">
                <TouchableOpacity
                  onPress={() => onSelectDate(date)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={[
                    date,
                    marked ? noMovementLabel : null,
                    ...(mark?.groups.map((group) =>
                      group ? groupLabels[group] : untypedLabel
                    ) ?? []),
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  testID={`bowel-day-${date}`}
                  className={`h-16 items-center justify-between rounded-md py-1 ${
                    mark ? 'bg-raised' : ''
                  } ${marked ? 'border border-dashed border-border' : ''} ${
                    selected ? 'border-2 border-accent-primary' : ''
                  }`}
                >
                  <Text className="text-xs text-text-secondary">{dayNum}</Text>
                  {mark?.icon != null && (
                    <BristolDrawing type={mark.icon} width={38} />
                  )}
                  {marked && (
                    <Text className="text-base font-bold text-text-primary">
                      0
                    </Text>
                  )}
                  <View className="flex-row items-center h-2 gap-0.5">
                    {mark?.groups.slice(0, MAX_DOTS).map((group, index) => (
                      <View
                        key={index}
                        className={`w-1.5 h-1.5 rounded-full ${
                          group ? DOT_CLASS[group] : UNTYPED_DOT
                        }`}
                      />
                    ))}
                    {mark && mark.groups.length > MAX_DOTS && (
                      <Text className="text-[9px] text-text-muted">
                        +{mark.groups.length - MAX_DOTS}
                      </Text>
                    )}
                  </View>
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      ))}

      <Text className="text-[11px] text-text-muted mt-2 mb-1">
        {t('bowel.calendar.legend', {
          defaultValue:
            'The picture is the most unusual type of the day. Each dot is one movement.',
        })}
      </Text>
      <View className="flex-row flex-wrap">
        {BOWEL_CONSISTENCIES.map((group) => (
          <View key={group} className="flex-row items-center mr-4 mb-1">
            <View
              className={`w-2 h-2 rounded-full mr-1.5 ${DOT_CLASS[group]}`}
            />
            <Text className="text-[11px] text-text-muted">
              {groupLabels[group]}
            </Text>
          </View>
        ))}
        <View className="flex-row items-center mr-4 mb-1">
          <View className={`w-2 h-2 rounded-full mr-1.5 ${UNTYPED_DOT}`} />
          <Text className="text-[11px] text-text-muted">{untypedLabel}</Text>
        </View>
        <View className="flex-row items-center mb-1">
          <View className="w-2.5 h-2.5 rounded-sm mr-1.5 border border-dashed border-border" />
          <Text className="text-[11px] text-text-muted">{noMovementLabel}</Text>
        </View>
      </View>

      {history && <MonthInsights history={history} />}
    </View>
  );
};
