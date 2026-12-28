import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatRaceTime } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import type { WorkoutPlaybackDraft } from '@/utils/workoutPlayback';
import {
  adjustSplit,
  buildDraftSplitParts,
  draftSplitSummary,
  isSplitClockOn,
  isWaitingForStart,
  splitOriginMs,
  startSplitClock,
  tapSplit,
  undoSplit,
} from '@/utils/workoutSplitClock';

const EDIT_STEP_SEC = 5;

interface WorkoutPlaybackSplitClockProps {
  draft: WorkoutPlaybackDraft;
  updateDraft: (
    updater: (current: WorkoutPlaybackDraft) => WorkoutPlaybackDraft
  ) => void;
}

/**
 * The race clock of a For Time workout: the part under way, its time and the
 * total, one large button that ends it, and the finished splits.
 */
export default function WorkoutPlaybackSplitClock({
  draft,
  updateDraft,
}: WorkoutPlaybackSplitClockProps) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(interval);
  }, []);

  const on = isSplitClockOn(draft);
  const origin = splitOriginMs(draft);
  const parts = buildDraftSplitParts(draft);
  const summary = draftSplitSummary(draft);
  const index = summary?.splits.length ?? 0;
  const current = parts[index];
  const next = parts[index + 1];
  const waiting = isWaitingForStart(draft);
  const previousEnd = index > 0 ? parts[index - 1]!.endedAtMs : origin;
  const partStart = waiting
    ? previousEnd
    : (current?.startedAtMs ?? previousEnd);
  const clock = (from: number | null) =>
    formatRaceTime(from == null ? 0 : Math.max(0, (now - from) / 1000) | 0);

  return (
    <div className="rounded-2xl border bg-card p-5" data-testid="split-clock">
      <label className="flex items-center justify-between gap-3 text-sm font-semibold">
        {t('splitClock.title', 'Split clock')}
        <Switch
          checked={on}
          onCheckedChange={(checked) =>
            updateDraft((d) => ({ ...d, split_clock: checked }))
          }
        />
      </label>

      {on && (
        <div className="mt-4">
          {current != null && (
            <div className="text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t('splitClock.partOfTotal', 'Part {{current}} of {{total}}', {
                  current: index + 1,
                  total: parts.length,
                })}
              </p>
              <p className="mt-1 text-2xl font-bold">
                {waiting
                  ? t('splitClock.transition', 'Transition')
                  : current.name}
              </p>
              <p className="font-mono text-6xl font-black tracking-tight">
                {origin == null ? '0:00' : clock(partStart)}
              </p>
            </div>
          )}

          <div className="my-3 text-center">
            <p className="text-xs text-muted-foreground">
              {t('splitClock.total', 'Total')}
            </p>
            <p className="font-mono text-2xl font-bold">
              {summary?.finished
                ? formatRaceTime(summary.totalSeconds)
                : clock(origin)}
            </p>
            {current != null && (
              <p className="mt-1 text-sm text-muted-foreground">
                {waiting
                  ? t('splitClock.nextUp', 'Next: {{name}}', {
                      name: current.name,
                    })
                  : next != null
                    ? t('splitClock.nextUp', 'Next: {{name}}', {
                        name: next.name,
                      })
                    : t('splitClock.lastPart', 'Last part')}
              </p>
            )}
          </div>

          {current != null && (
            <Button
              type="button"
              className="h-auto w-full rounded-3xl py-8 text-3xl font-black"
              onClick={() => {
                const tappedAt = Date.now();
                updateDraft((d) =>
                  splitOriginMs(d) == null
                    ? startSplitClock(d, tappedAt)
                    : tapSplit(d, tappedAt)
                );
              }}
            >
              {origin == null || waiting
                ? t('splitClock.start', 'Start')
                : next != null
                  ? t('splitClock.next', 'Next')
                  : t('splitClock.finish', 'Finish')}
            </Button>
          )}

          <div className="mt-3 flex items-center justify-between gap-3">
            {index > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => updateDraft(undoSplit)}
              >
                {t('splitClock.undo', 'Undo last tap')}
              </Button>
            ) : (
              <span />
            )}
            <Button
              type="button"
              variant={draft.split_transitions ? 'secondary' : 'outline'}
              size="sm"
              aria-pressed={draft.split_transitions === true}
              onClick={() =>
                updateDraft((d) => ({
                  ...d,
                  split_transitions: !d.split_transitions,
                }))
              }
            >
              {draft.split_transitions
                ? t('splitClock.transitionsOn', 'Transitions on')
                : t('splitClock.transitionsOff', 'Transitions off')}
            </Button>
          </div>

          {summary != null && summary.splits.length > 0 && (
            <ul className="mt-3 space-y-1">
              {summary.splits.map((split) => (
                <li
                  key={split.index}
                  className="flex items-center gap-2 text-sm"
                >
                  <span className="flex-1 truncate text-muted-foreground">
                    {split.index + 1}. {split.name}
                  </span>
                  {[-EDIT_STEP_SEC, EDIT_STEP_SEC].map((delta) => (
                    <Button
                      key={delta}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      aria-label={
                        delta < 0
                          ? t(
                              'splitClock.shorten',
                              'Shorten {{name}} by 5 seconds',
                              { name: split.name }
                            )
                          : t(
                              'splitClock.lengthen',
                              'Lengthen {{name}} by 5 seconds',
                              { name: split.name }
                            )
                      }
                      onClick={() =>
                        updateDraft((d) =>
                          adjustSplit(d, split.index, delta, Date.now())
                        )
                      }
                    >
                      {delta < 0 ? '−5' : '+5'}
                    </Button>
                  ))}
                  <span className="w-16 text-right font-mono font-semibold">
                    {formatRaceTime(split.seconds)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
