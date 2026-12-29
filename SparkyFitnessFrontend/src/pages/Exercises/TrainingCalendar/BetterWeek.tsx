import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type {
  ApplyTrainingWeekResponse,
  TrainingWeekChange,
  TrainingWeekDay,
  TrainingWeekOption,
  TrainingWeekSuggestion,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  isTrainingChanged,
  useTrainingPlanner,
} from '@/hooks/Exercises/useTrainingPlanner';
import { weekdayLabel } from '@/utils/runPrograms';

function reasonText(t: TFunction, reason: TrainingWeekChange['reason']) {
  switch (reason) {
    case 'legsOnLongRun':
      return t(
        'trainingCalendar.betterWeek.reason.legsOnLongRun',
        'Keeps heavy legs off the day of a long run.'
      );
    case 'legsBeforeLongRun':
      return t(
        'trainingCalendar.betterWeek.reason.legsBeforeLongRun',
        'Keeps heavy legs off the day before a long run.'
      );
    case 'legsBeforeHardRun':
      return t(
        'trainingCalendar.betterWeek.reason.legsBeforeHardRun',
        'Leaves more time between heavy legs and a hard run.'
      );
    case 'demandingDays':
      return t(
        'trainingCalendar.betterWeek.reason.demandingDays',
        'Breaks up demanding days in a row.'
      );
    case 'noRestDay':
      return t(
        'trainingCalendar.betterWeek.reason.noRestDay',
        'Leaves a rest day in the week.'
      );
    default:
      return t(
        'trainingCalendar.betterWeek.reason.room',
        'Makes room for the other changes.'
      );
  }
}

function runText(t: TFunction, run: TrainingWeekDay['run']) {
  switch (run) {
    case 'longRun':
      return t('trainingCalendar.betterWeek.run.longRun', 'Long run');
    case 'hardRun':
      return t('trainingCalendar.betterWeek.run.hardRun', 'Hard run');
    case 'run':
      return t('trainingCalendar.betterWeek.run.run', 'Run');
    default:
      return null;
  }
}

/** Why there is nothing to offer. */
function emptyText(t: TFunction, suggestion: TrainingWeekSuggestion | null) {
  switch (suggestion?.state) {
    case undefined:
      return t(
        'trainingCalendar.betterWeek.noPlan',
        'You have no active workout plan, so there are no lifting days to move.'
      );
    case 'clear':
      return t(
        'trainingCalendar.betterWeek.clear',
        'Nothing clashes in the next four weeks.'
      );
    case 'noTrainingDays':
      return t(
        'trainingCalendar.betterWeek.noTrainingDays',
        'Choose the training days of {{plan}} first, so there are days to move.',
        { plan: suggestion?.planName }
      );
    default:
      return suggestion?.runDaysMayHelp
        ? t(
            'trainingCalendar.betterWeek.tryRunDays',
            'No other lifting days would be better. Different run days might help: you can change them in your training program.'
          )
        : t(
            'trainingCalendar.betterWeek.noBetter',
            'No other lifting days would be better.'
          );
  }
}

const sessionsText = (day: TrainingWeekDay) =>
  day.sessions.map((s) => s.label).join(', ');

interface OptionProps {
  title: string | null;
  current: TrainingWeekSuggestion['current'];
  option: TrainingWeekOption;
  busy: boolean;
  onApply: () => void;
}

/** One way to change the week: before and after, a reason per change. */
const Option = ({ title, current, option, busy, onApply }: OptionProps) => {
  const { t } = useTranslation();
  const locale = t('i18n.locale', 'en-US');
  const long = (day: number) => weekdayLabel(day, locale, 'long');
  const rest = t('trainingCalendar.betterWeek.nothing', 'Rest');
  const cell = (day: TrainingWeekDay) =>
    sessionsText(day) || (day.run ? '–' : rest);
  return (
    <section className="space-y-3">
      {title ? <h3 className="text-sm font-semibold">{title}</h3> : null}
      <table className="w-full table-fixed text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-3 font-medium">
              {t('trainingCalendar.betterWeek.day', 'Day')}
            </th>
            <th className="py-1 pr-3 font-medium">
              {t('trainingCalendar.betterWeek.now', 'Now')}
            </th>
            <th className="py-1 font-medium">
              {t('trainingCalendar.betterWeek.after', 'After')}
            </th>
          </tr>
        </thead>
        <tbody>
          {current.week.map((before, i) => {
            const after = option.week[i] ?? before;
            const changed = sessionsText(before) !== sessionsText(after);
            return (
              <tr key={before.dayOfWeek} className="border-t align-top">
                <th scope="row" className="py-2 pr-3 font-medium">
                  {weekdayLabel(before.dayOfWeek, locale)}
                  {before.run ? (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {runText(t, before.run)}
                    </span>
                  ) : null}
                </th>
                <td className="break-words py-2 pr-3 text-muted-foreground">
                  {cell(before)}
                </td>
                <td
                  className={`break-words py-2 ${changed ? 'font-semibold' : 'text-muted-foreground'}`}
                >
                  {cell(after)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <ul className="space-y-2">
        {option.changes.map((change) => (
          <li key={change.from} className="text-sm">
            <span className="font-medium">
              {change.to === null
                ? t(
                    'trainingCalendar.betterWeek.change.drop',
                    'No lifting on {{from}}',
                    { from: long(change.from) }
                  )
                : t(
                    'trainingCalendar.betterWeek.change.move',
                    'Move {{from}} to {{to}}',
                    { from: long(change.from), to: long(change.to) }
                  )}
            </span>
            <span className="block text-xs text-muted-foreground">
              {reasonText(t, change.reason)}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {t(
          'trainingCalendar.betterWeek.clashes',
          'Clashes in the next four weeks: {{before}} now, {{after}} after.',
          {
            before: current.warnings + current.suggestions,
            after: option.warnings + option.suggestions,
          }
        )}
      </p>
      <Button size="sm" disabled={busy} onClick={onApply}>
        {t('trainingCalendar.betterWeek.apply', 'Apply')}
      </Button>
    </section>
  );
};

type View =
  | { kind: 'idle' }
  | { kind: 'preview' }
  | {
      kind: 'applied';
      moves: TrainingWeekOption['changes'];
      result: ApplyTrainingWeekResponse;
      undone?: boolean;
    };

/**
 * Offers better lifting days when something on the calendar clashes. Nothing
 * changes before the person applies it, and it can be undone from here.
 */
const BetterWeek = ({ hasTips }: { hasTips: boolean }) => {
  const { t } = useTranslation();
  const [view, setView] = useState<View>({ kind: 'idle' });
  const { suggest, apply, undo } = useTrainingPlanner();
  const suggestion = suggest.data?.suggestion ?? null;
  const busy = apply.isPending || undo.isPending;
  const failure = [suggest, apply, undo].find((m) => m.isError)?.error;

  const look = () => {
    apply.reset();
    undo.reset();
    suggest.mutate(undefined, {
      onSuccess: () => setView({ kind: 'preview' }),
    });
  };
  const close = () => {
    suggest.reset();
    apply.reset();
    undo.reset();
    setView({ kind: 'idle' });
  };
  const applyOption = (option: TrainingWeekOption) => {
    if (!suggestion) return;
    const { planId, updatedAt } = suggestion;
    const moves = option.changes;
    apply.mutate(
      { planId, updatedAt, moves },
      { onSuccess: (result) => setView({ kind: 'applied', moves, result }) }
    );
  };

  if (view.kind === 'idle' && !hasTips && !suggest.isPending) return null;

  const changedSince = isTrainingChanged(failure);
  const failureText = !failure ? null : (
    <p role="alert" className="text-sm text-destructive">
      {changedSince
        ? t(
            'trainingCalendar.betterWeek.changed',
            'Your training has changed since. Look for a better week again.'
          )
        : t(
            'trainingCalendar.betterWeek.failed',
            'That did not work. Please try again.'
          )}
    </p>
  );
  const lookButton = (
    <Button size="sm" disabled={suggest.isPending} onClick={look}>
      {suggest.isPending
        ? t(
            'trainingCalendar.betterWeek.loading',
            'Trying other lifting days...'
          )
        : t('trainingCalendar.betterWeek.suggest', 'Suggest a better week')}
    </Button>
  );

  if (view.kind === 'idle') {
    return (
      <Card data-testid="better-week">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
          <div>
            <p className="text-sm font-medium">
              {t(
                'trainingCalendar.betterWeek.title',
                'Some days work against each other'
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                'trainingCalendar.betterWeek.intro',
                'Sparky can look for better lifting days in the next four weeks. Your runs stay where they are.'
              )}
            </p>
            {failureText}
          </div>
          {lookButton}
        </CardContent>
      </Card>
    );
  }

  if (view.kind === 'applied') {
    const { moves, result, undone } = view;
    return (
      <Card data-testid="better-week">
        <CardContent className="space-y-3 pt-6">
          <p role="status" className="text-sm font-medium">
            {undone
              ? t(
                  'trainingCalendar.betterWeek.undone',
                  'Your lifting days are back as they were.'
                )
              : t(
                  'trainingCalendar.betterWeek.applied',
                  'Your lifting days have changed.'
                )}
          </p>
          {result.regenerationFailed ? (
            <p className="text-sm text-muted-foreground">
              {t(
                'trainingCalendar.betterWeek.regenerationFailed',
                'Some planned Diary entries could not be updated. Save the plan again to fix that.'
              )}
            </p>
          ) : null}
          {failureText}
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={close}>
              {t('trainingCalendar.betterWeek.done', 'Done')}
            </Button>
            {changedSince || undone ? null : (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  undo.mutate(
                    {
                      planId: result.planId,
                      updatedAt: result.updatedAt,
                      moves,
                    },
                    {
                      // A failed Diary refresh needs the warning, so keep
                      // the card open for it.
                      onSuccess: (undoResult) =>
                        undoResult.regenerationFailed
                          ? setView({
                              kind: 'applied',
                              moves,
                              result: undoResult,
                              undone: true,
                            })
                          : close(),
                    }
                  )
                }
              >
                {t('trainingCalendar.betterWeek.undo', 'Undo')}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  const { move = null, fewer = null } = suggestion ?? {};
  const plan = suggestion?.planName;
  return (
    <Card data-testid="better-week">
      <CardHeader className="pb-2">
        <CardTitle className="text-lg">
          {move
            ? t(
                'trainingCalendar.betterWeek.previewTitle',
                'A better week for {{plan}}',
                { plan }
              )
            : fewer
              ? t(
                  'trainingCalendar.betterWeek.fewerOnlyTitle',
                  'Lift one day less a week in {{plan}}',
                  { plan }
                )
              : t(
                  'trainingCalendar.betterWeek.suggest',
                  'Suggest a better week'
                )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {suggestion && move ? (
          <Option
            title={null}
            current={suggestion.current}
            option={move}
            busy={busy || changedSince}
            onApply={() => applyOption(move)}
          />
        ) : null}
        {suggestion && fewer ? (
          <Option
            title={
              move
                ? t(
                    'trainingCalendar.betterWeek.fewerTitle',
                    'Or lift one day less a week'
                  )
                : null
            }
            current={suggestion.current}
            option={fewer}
            busy={busy || changedSince}
            onApply={() => applyOption(fewer)}
          />
        ) : null}
        {move || fewer ? (
          <p className="text-xs text-muted-foreground">
            {[
              t(
                'trainingCalendar.betterWeek.keeps',
                'Exercises, sets and weights stay the same.'
              ),
              suggestion?.scheduleType === 'weekly'
                ? t(
                    'trainingCalendar.betterWeek.pastWeeks',
                    'Past weeks on this calendar will show the new days too.'
                  )
                : t(
                    'trainingCalendar.betterWeek.rotates',
                    'This plan runs its sessions in order, so each one lands on different weekdays over time.'
                  ),
            ].join(' ')}
          </p>
        ) : (
          <p className="text-sm">{emptyText(t, suggestion)}</p>
        )}
        {failureText}
        <div className="flex gap-2">
          {changedSince ? lookButton : null}
          <Button size="sm" variant="outline" disabled={busy} onClick={close}>
            {move || fewer
              ? t('trainingCalendar.betterWeek.notNow', 'Not now')
              : t('trainingCalendar.betterWeek.done', 'Done')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

export default BetterWeek;
