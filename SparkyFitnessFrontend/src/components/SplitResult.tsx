import { useTranslation } from 'react-i18next';
import {
  compareSplits,
  formatRaceTime,
  type SessionSplitSummary,
} from '@workspace/shared';
import { useHybridRaceLastAttempt } from '@/hooks/Exercises/useHybridRace';
import { signedRaceTime } from '@/utils/workoutSplitClock';

/** Where the time went: each kind's share, a bar per part and the run fade. */
export default function SplitResult({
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

  const longest = Math.max(1, ...splits.map((s) => s.seconds));
  const groups = [
    {
      key: 'running',
      label: t('splitClock.running', 'Running'),
      seconds: summary.runningSeconds,
    },
    {
      key: 'stations',
      label: t('splitClock.stations', 'Stations'),
      seconds: summary.stationSeconds,
    },
    {
      key: 'transitions',
      label: t('splitClock.transitions', 'Transitions'),
      seconds: summary.transitionSeconds,
    },
  ].filter((group) => group.seconds > 0);
  const fade = runFadePercent == null ? null : Math.round(runFadePercent);

  return (
    <div data-testid="split-result" className="text-left">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold uppercase text-muted-foreground">
          {t('splitClock.splits', 'Splits')}
        </span>
        <span className="font-mono text-lg font-bold">
          {formatRaceTime(totalSeconds)}
        </span>
      </div>
      {!summary.finished && (
        <p className="mb-2 text-sm font-semibold text-amber-600">
          {t(
            'splitClock.unfinished',
            'Unfinished: {{done}} of {{total}} parts',
            {
              done: splits.length,
              total: summary.totalParts,
            }
          )}
        </p>
      )}

      {targetSeconds != null && summary.finished && (
        <p className="mb-2 text-sm">
          {t('splitClock.targetResult', 'Target {{target}}: {{delta}}', {
            target: formatRaceTime(targetSeconds),
            delta: signedRaceTime(totalSeconds - targetSeconds),
          })}
        </p>
      )}
      {last != null && (
        <p className="mb-2 text-sm">
          {t('splitClock.lastResult', 'Last time ({{date}}): {{delta}}', {
            date: last.entryDate,
            delta: signedRaceTime(totalSeconds - last.totalSeconds),
          })}
        </p>
      )}

      <div className="mb-3 flex flex-wrap gap-6">
        {groups.map((group) => (
          <div key={group.key}>
            <p className="text-xs text-muted-foreground">{group.label}</p>
            <p className="font-mono font-bold">
              {formatRaceTime(group.seconds)}
            </p>
            <p className="text-xs text-muted-foreground">
              {Math.round((group.seconds / totalSeconds) * 100)}%
            </p>
          </div>
        ))}
      </div>

      <ul className="space-y-1.5">
        {splits.map((split, i) => (
          <li key={split.index}>
            <div className="flex justify-between gap-2 text-sm">
              <span className="truncate">
                {split.index + 1}. {split.name}
              </span>
              <span className="font-mono font-semibold">
                {deltas[i] != null && (
                  <span
                    className={`mr-2 text-xs ${
                      deltas[i]! > 0 ? 'text-amber-600' : 'text-emerald-600'
                    }`}
                  >
                    {signedRaceTime(deltas[i]!)}
                  </span>
                )}
                {formatRaceTime(split.seconds)}
                {split.heartRate != null && (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {t('splitClock.bpm', '{{bpm}} bpm', {
                      bpm: split.heartRate,
                    })}
                  </span>
                )}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full rounded-full ${
                  split.kind === 'run' ? 'bg-sky-500' : 'bg-blue-700'
                }`}
                style={{ width: `${(split.seconds / longest) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>

      {fade != null && (
        <p className="mt-3 text-sm">
          {fade > 0
            ? t('splitClock.runsSlowed', 'Your runs slowed {{percent}}%.', {
                percent: fade,
              })
            : fade < 0
              ? t('splitClock.runsSpedUp', 'Your runs sped up {{percent}}%.', {
                  percent: -fade,
                })
              : t('splitClock.runsSteady', 'Your runs held steady.')}
        </p>
      )}
      {slowestStation != null && (
        <p className="text-sm">
          {t(
            'splitClock.slowestStation',
            '{{name}} took the longest of the stations.',
            { name: slowestStation.name }
          )}
        </p>
      )}
    </div>
  );
}
