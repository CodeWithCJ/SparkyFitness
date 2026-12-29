import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  compareSplits,
  formatRaceTime,
  type SessionSplitSummary,
} from '@workspace/shared';
import { useHybridRaceLastAttempt } from '../hooks/useHybridRace';

/** Where the time went: each kind's share, a bar per part and the run fade. */
export default function SplitResultCard({
  summary,
  sessionId,
  targetSeconds,
}: {
  summary: SessionSplitSummary;
  /** The saved workout, compared with the attempt before it. */
  sessionId?: string;
  targetSeconds?: number | null;
}) {
  const { t } = useTranslation();
  const { splits, totalSeconds, runFadePercent, slowestStation } = summary;
  // An unfinished workout has no full set of parts to compare.
  const { data } = useHybridRaceLastAttempt(
    splits.map((s) => s.name),
    sessionId,
    summary.finished && sessionId !== undefined
  );
  const last = data?.attempt ?? null;
  const deltas = last ? compareSplits(splits, last.splits) : [];
  if (splits.length === 0 || totalSeconds <= 0) return null;

  const signed = (seconds: number) =>
    `${seconds > 0 ? '+' : seconds < 0 ? '−' : ''}${formatRaceTime(
      Math.abs(seconds)
    )}`;

  const longest = Math.max(1, ...splits.map((s) => s.seconds));
  const groups = [
    {
      key: 'running',
      label: t('splitClock.running', { defaultValue: 'Running' }),
      seconds: summary.runningSeconds,
    },
    {
      key: 'stations',
      label: t('splitClock.stations', { defaultValue: 'Stations' }),
      seconds: summary.stationSeconds,
    },
    {
      key: 'transitions',
      label: t('splitClock.transitions', { defaultValue: 'Transitions' }),
      seconds: summary.transitionSeconds,
    },
  ].filter((group) => group.seconds > 0);
  const fade = runFadePercent == null ? null : Math.round(runFadePercent);

  return (
    <View
      testID="split-result-card"
      className="bg-surface rounded-xl shadow-sm px-3.5 py-3 mb-2 border border-border/40"
    >
      <Text className="text-xs font-semibold uppercase text-text-muted mb-1">
        {t('splitClock.splits', { defaultValue: 'Splits' })}
      </Text>
      {!summary.finished && (
        <Text className="text-sm font-semibold text-amber-500 mb-1">
          {t('splitClock.unfinished', {
            defaultValue: 'Unfinished: {{done}} of {{total}} parts',
            done: splits.length,
            total: summary.totalParts,
          })}
        </Text>
      )}

      {targetSeconds != null && summary.finished && (
        <Text className="text-sm text-text-primary mb-1">
          {t('splitClock.targetResult', {
            defaultValue: 'Target {{target}}: {{delta}}',
            target: formatRaceTime(targetSeconds),
            delta: signed(totalSeconds - targetSeconds),
          })}
        </Text>
      )}
      {last != null && (
        <Text className="text-sm text-text-primary mb-1">
          {t('splitClock.lastResult', {
            defaultValue: 'Last time ({{date}}): {{delta}}',
            date: last.entryDate,
            delta: signed(totalSeconds - last.totalSeconds),
          })}
        </Text>
      )}

      <View className="flex-row justify-between mb-2">
        {groups.map((group) => (
          <View key={group.key}>
            <Text className="text-xs text-text-muted">{group.label}</Text>
            <Text className="text-base font-bold text-text-primary">
              {formatRaceTime(group.seconds)}
            </Text>
            <Text className="text-xs text-text-muted">
              {Math.round((group.seconds / totalSeconds) * 100)}%
            </Text>
          </View>
        ))}
      </View>

      {splits.map((split, i) => (
        <View key={split.index} className="mb-1.5">
          <View className="flex-row justify-between">
            <Text
              className="flex-1 text-sm text-text-secondary"
              numberOfLines={1}
            >
              {split.name}
            </Text>
            {deltas[i] != null && (
              <Text
                className={`text-xs font-mono mr-2 ${
                  deltas[i]! > 0 ? 'text-amber-500' : 'text-emerald-500'
                }`}
              >
                {signed(deltas[i]!)}
              </Text>
            )}
            <Text className="text-sm font-semibold text-text-primary font-mono">
              {formatRaceTime(split.seconds)}
            </Text>
          </View>
          <View className="h-1.5 bg-raised rounded-full overflow-hidden">
            <View
              className={`h-full rounded-full ${
                split.kind === 'run' ? 'bg-sky-500' : 'bg-accent-primary'
              }`}
              style={{ width: `${(split.seconds / longest) * 100}%` }}
            />
          </View>
        </View>
      ))}

      {fade != null && (
        <Text className="text-sm text-text-primary mt-1">
          {fade > 0
            ? t('splitClock.runsSlowed', {
                defaultValue: 'Your runs slowed {{percent}}%.',
                percent: fade,
              })
            : fade < 0
              ? t('splitClock.runsSpedUp', {
                  defaultValue: 'Your runs sped up {{percent}}%.',
                  percent: -fade,
                })
              : t('splitClock.runsSteady', {
                  defaultValue: 'Your runs held steady.',
                })}
        </Text>
      )}
      {slowestStation != null && (
        <Text className="text-sm text-text-primary">
          {t('splitClock.slowestStation', {
            defaultValue: '{{name}} took the longest of the stations.',
            name: slowestStation.name,
          })}
        </Text>
      )}
    </View>
  );
}
