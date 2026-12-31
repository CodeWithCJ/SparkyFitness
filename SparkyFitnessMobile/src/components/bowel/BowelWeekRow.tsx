import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import {
  bowelCalendarDays,
  knownBowelCount,
  type BowelDay,
  type BowelMovementResponse,
} from '@workspace/shared';
import { useBowelHistory } from '../../hooks/useBowelTracking';
import { weekdayLabel } from '../../utils/weekdayLabel';
import { BristolDrawing } from './BristolDrawing';
import { formatLocalizedNumber } from '../../localization';

interface Props {
  week: BowelDay[];
  /** The last day's movements, which include any still waiting to upload. */
  entries: BowelMovementResponse[];
  /** Made-up earlier days for an example; the account's are then not read. */
  sampleHistory?: BowelMovementResponse[];
}

/**
 * The last seven days as tiles: the drawing of the day's most unusual type
 * with the count under it, "0" for a day marked "no movement", and an empty
 * tile for a day with nothing logged, which is unknown rather than zero.
 */
export const BowelWeekRow: React.FC<Props> = ({
  week,
  entries,
  sampleHistory,
}) => {
  const { t } = useTranslation();
  const last = week[week.length - 1]?.date ?? '';
  // Only for the drawings: without a connection the tiles show counts alone.
  const { data: history } = useBowelHistory(
    week[0]?.date ?? '',
    last,
    sampleHistory === undefined
  );
  const weekCount = week.reduce((sum, day) => sum + day.count, 0);
  const marks = bowelCalendarDays([
    ...(sampleHistory ?? history?.entries ?? []).filter(
      (entry) => entry.entry_date !== last
    ),
    ...entries,
  ]);
  return (
    <View
      className="flex-row gap-1"
      accessibilityLabel={t('bowel.weekA11y', {
        defaultValue: '{{formattedCount}} movements in the last 7 days',
        count: weekCount,
        formattedCount: formatLocalizedNumber(weekCount),
      })}
    >
      {week.map((day) => {
        const count = knownBowelCount(day);
        const icon = marks.get(day.date)?.icon;
        return (
          <View key={day.date} className="flex-1 items-center gap-1">
            <Text
              className={`text-xs ${
                day.date === last
                  ? 'font-bold text-text-primary'
                  : 'text-text-muted'
              }`}
            >
              {weekdayLabel(
                new Date(`${day.date}T12:00:00`).getDay(),
                'narrow'
              )}
            </Text>
            <View
              className={`w-full h-14 items-center justify-center rounded-lg ${
                count === null
                  ? 'border border-dashed border-border-subtle'
                  : 'bg-raised'
              } ${day.date === last ? 'border border-accent-primary' : ''}`}
            >
              {icon != null && <BristolDrawing type={icon} width={34} />}
              {count !== null && (
                <Text className="text-xs font-bold text-text-primary">
                  {formatLocalizedNumber(count)}
                </Text>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
};
