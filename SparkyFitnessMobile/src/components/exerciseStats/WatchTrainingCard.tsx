import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { formatLocalizedNumber } from '../../localization';
import {
  INTENSITY_WEEKLY_GOAL,
  type WatchScore,
  type WatchTrainingSummary,
} from '../../utils/watchTraining';

interface WatchTrainingCardProps {
  summary: WatchTrainingSummary | null;
}

interface Tile {
  key: string;
  label: string;
  value: string;
  detail: string;
  /** 0 to 1, drawn as a bar under the detail. */
  progress?: number;
}

/**
 * The figures a Garmin watch works out for itself and the app saves on each
 * sync: recovery time, endurance score, hill score and intensity minutes.
 * Nothing is drawn until the account has one of them, so people without such
 * a watch are not shown an empty card.
 */
const WatchTrainingCard: React.FC<WatchTrainingCardProps> = ({ summary }) => {
  const { t } = useTranslation();
  if (!summary) return null;

  const changeText = (score: WatchScore) => {
    if (score.change == null) {
      return t('exerciseStatistics.watch.noComparison', {
        defaultValue: 'Not enough history to compare',
      });
    }
    if (score.change === 0) {
      return t('exerciseStatistics.watch.noChange', {
        defaultValue: 'No change in 4 weeks',
      });
    }
    const amount = formatLocalizedNumber(Math.abs(Math.round(score.change)));
    return score.change > 0
      ? t('exerciseStatistics.watch.up', {
          defaultValue: 'Up {{value}} in 4 weeks',
          value: amount,
        })
      : t('exerciseStatistics.watch.down', {
          defaultValue: 'Down {{value}} in 4 weeks',
          value: amount,
        });
  };

  const tiles: Tile[] = [];
  if (summary.recoveryHours != null) {
    const hours = Math.round(summary.recoveryHours);
    tiles.push({
      key: 'recovery',
      label: t('exerciseStatistics.watch.recovery', {
        defaultValue: 'Recovery time',
      }),
      value:
        hours > 0
          ? t('exerciseStatistics.watch.hours', {
              defaultValue: '{{value}} h',
              value: formatLocalizedNumber(hours),
            })
          : t('exerciseStatistics.watch.recovered', {
              defaultValue: 'Recovered',
            }),
      detail:
        hours > 0
          ? t('exerciseStatistics.watch.recoveryDetail', {
              defaultValue: 'Until fully recovered, as of the last sync',
            })
          : t('exerciseStatistics.watch.recoveredDetail', {
              defaultValue: 'Ready for a hard session',
            }),
    });
  }
  if (summary.enduranceScore) {
    tiles.push({
      key: 'endurance',
      label: t('exerciseStatistics.watch.endurance', {
        defaultValue: 'Endurance score',
      }),
      value: formatLocalizedNumber(Math.round(summary.enduranceScore.value)),
      detail: changeText(summary.enduranceScore),
    });
  }
  if (summary.hillScore) {
    tiles.push({
      key: 'hill',
      label: t('exerciseStatistics.watch.hill', {
        defaultValue: 'Hill score',
      }),
      value: formatLocalizedNumber(Math.round(summary.hillScore.value)),
      detail: changeText(summary.hillScore),
    });
  }
  if (summary.intensityMinutes != null) {
    tiles.push({
      key: 'intensity',
      label: t('exerciseStatistics.watch.intensity', {
        defaultValue: 'Intensity minutes',
      }),
      value: formatLocalizedNumber(Math.round(summary.intensityMinutes)),
      detail: t('exerciseStatistics.watch.intensityDetail', {
        defaultValue: 'Last 7 days, goal {{goal}}',
        goal: formatLocalizedNumber(INTENSITY_WEEKLY_GOAL),
      }),
      progress: Math.min(1, summary.intensityMinutes / INTENSITY_WEEKLY_GOAL),
    });
  }

  return (
    <View
      className="bg-surface rounded-xl p-4 mb-4 shadow-sm"
      testID="watch-training-card"
    >
      <Text className="text-text-primary text-base font-bold">
        {t('exerciseStatistics.watch.title', {
          defaultValue: 'From your watch',
        })}
      </Text>
      <Text className="text-text-secondary text-xs mt-0.5 mb-3">
        {t('exerciseStatistics.watch.subtitle', {
          defaultValue:
            'Worked out by your Garmin watch and saved when it syncs. Vigorous minutes count twice towards intensity minutes.',
        })}
      </Text>
      <View className="flex-row flex-wrap" style={{ marginHorizontal: -6 }}>
        {tiles.map((tile) => (
          <View
            key={tile.key}
            testID={`watch-training-${tile.key}`}
            style={{ width: '50%', paddingHorizontal: 6, marginBottom: 12 }}
          >
            <Text className="text-text-secondary text-xs">{tile.label}</Text>
            <Text className="text-text-primary text-2xl font-bold">
              {tile.value}
            </Text>
            <Text className="text-text-muted text-xs">{tile.detail}</Text>
            {tile.progress != null ? (
              <View className="h-1.5 rounded-full bg-progress-track mt-1.5 overflow-hidden">
                <View
                  testID={`watch-training-${tile.key}-progress`}
                  className="h-1.5 rounded-full bg-exercise"
                  style={{ width: `${Math.round(tile.progress * 100)}%` }}
                />
              </View>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
};

export default WatchTrainingCard;
