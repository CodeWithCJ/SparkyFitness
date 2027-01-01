import { Text, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';

import Icon from './Icon';
import ProgressRing from './ProgressRing';
import { formatLocalizedNumber } from '../localization';
import {
  DAILY_SCORE_HIGHLIGHT_VARS,
  type DailyScoreTone,
} from '../utils/dailyScoreCopy';

interface Props {
  title: string;
  value: number | null;
  status: string;
  color: string;
  tone: DailyScoreTone;
  large?: boolean;
  vertical?: boolean;
  navigable?: boolean;
}

/** A single score uses the same ring and status hierarchy on the Dashboard and in details. */
export default function DailyScoreSummary({
  title,
  value,
  status,
  color,
  tone,
  large = false,
  vertical = false,
  navigable = false,
}: Props) {
  const { t } = useTranslation();
  const track = useCSSVariable('--color-progress-track') as string;
  const muted = useCSSVariable('--color-text-muted') as string;
  const highlight = useCSSVariable(DAILY_SCORE_HIGHLIGHT_VARS[tone]) as string;
  const { width, fontScale } = useWindowDimensions();
  const centered = vertical || width / fontScale < 185;
  const size = Math.round(
    (large ? 72 : vertical ? 66 : 54) * Math.max(1, fontScale)
  );

  return (
    <View
      className={
        centered ? 'items-center gap-1.5' : 'flex-row items-center gap-3'
      }
    >
      <View
        className="items-center justify-center"
        style={{ width: size, height: size }}
      >
        <ProgressRing
          progress={value === null ? 0 : value / 100}
          size={size}
          strokeWidth={large || vertical ? 6 : 5}
          color={color}
          highlight={highlight}
          backgroundColor={track}
        />
        <Text
          className={`absolute font-bold tabular-nums text-text-primary ${large ? 'text-2xl' : 'text-lg'}`}
          accessibilityLabel={
            value === null
              ? t('dailyScores.noData', { defaultValue: 'No data' })
              : t('dailyScores.scoreOutOf100', {
                  defaultValue: '{{score}} out of 100',
                  score: formatLocalizedNumber(Math.round(value)),
                })
          }
        >
          {value === null ? '–' : formatLocalizedNumber(Math.round(value))}
        </Text>
      </View>
      <View className={centered ? 'w-full gap-0.5' : 'min-w-0 flex-1 gap-0.5'}>
        <Text
          className={`font-semibold text-text-primary ${centered ? 'text-center text-sm' : ''}`}
          accessibilityRole="header"
        >
          {title}
        </Text>
        <Text
          className={`text-xs leading-snug text-text-secondary ${centered ? 'text-center' : ''}`}
        >
          {status}
        </Text>
      </View>
      {navigable && !centered ? (
        <Icon name="chevron-forward" size={15} color={muted} />
      ) : null}
    </View>
  );
}
