import React, { useState } from 'react';
import { Text, View } from 'react-native';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type {
  ApplyTrainingWeekResponse,
  TrainingWeekChange,
  TrainingWeekDay,
  TrainingWeekOption,
  TrainingWeekSuggestion,
} from '@workspace/shared';
import Button from '../ui/Button';
import { useTrainingPlanner } from '../../hooks/useTrainingPlanner';
import { formatLocalizedNumber } from '../../localization';
import { ApiError } from '../../services/api/errors';
import { weekdayLabel } from '../../utils/weekdayLabel';

function reasonText(t: TFunction, reason: TrainingWeekChange['reason']) {
  switch (reason) {
    case 'legsOnLongRun':
      return t('trainingCalendar.betterWeek.reason.legsOnLongRun', {
        defaultValue: 'Keeps heavy legs off the day of a long run.',
      });
    case 'legsBeforeLongRun':
      return t('trainingCalendar.betterWeek.reason.legsBeforeLongRun', {
        defaultValue: 'Keeps heavy legs off the day before a long run.',
      });
    case 'legsBeforeHardRun':
      return t('trainingCalendar.betterWeek.reason.legsBeforeHardRun', {
        defaultValue: 'Leaves more time between heavy legs and a hard run.',
      });
    case 'demandingDays':
      return t('trainingCalendar.betterWeek.reason.demandingDays', {
        defaultValue: 'Breaks up demanding days in a row.',
      });
    case 'noRestDay':
      return t('trainingCalendar.betterWeek.reason.noRestDay', {
        defaultValue: 'Leaves a rest day in the week.',
      });
    default:
      return t('trainingCalendar.betterWeek.reason.room', {
        defaultValue: 'Makes room for the other changes.',
      });
  }
}

function runText(t: TFunction, run: TrainingWeekDay['run']) {
  switch (run) {
    case 'longRun':
      return t('trainingCalendar.betterWeek.run.longRun', {
        defaultValue: 'Long run',
      });
    case 'hardRun':
      return t('trainingCalendar.betterWeek.run.hardRun', {
        defaultValue: 'Hard run',
      });
    case 'run':
      return t('trainingCalendar.betterWeek.run.run', { defaultValue: 'Run' });
    default:
      return null;
  }
}

/** Why there is nothing to offer. */
function emptyText(t: TFunction, suggestion: TrainingWeekSuggestion | null) {
  switch (suggestion?.state) {
    case undefined:
      return t('trainingCalendar.betterWeek.noPlan', {
        defaultValue:
          'You have no active workout plan, so there are no lifting days to move.',
      });
    case 'clear':
      return t('trainingCalendar.betterWeek.clear', {
        defaultValue: 'Nothing clashes in the next four weeks.',
      });
    case 'noTrainingDays':
      return t('trainingCalendar.betterWeek.noTrainingDays', {
        plan: suggestion?.planName,
        defaultValue:
          'Choose the training days of {{plan}} first, so there are days to move.',
      });
    default:
      return suggestion?.runDaysMayHelp
        ? t('trainingCalendar.betterWeek.tryRunDays', {
            defaultValue:
              'No other lifting days would be better. Different run days might help: you can change them in your training program.',
          })
        : t('trainingCalendar.betterWeek.noBetter', {
            defaultValue: 'No other lifting days would be better.',
          });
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
const Option: React.FC<OptionProps> = ({
  title,
  current,
  option,
  busy,
  onApply,
}) => {
  const { t } = useTranslation();
  const now = t('trainingCalendar.betterWeek.now', { defaultValue: 'Now' });
  const later = t('trainingCalendar.betterWeek.after', {
    defaultValue: 'After',
  });
  const cell = (day: TrainingWeekDay) =>
    sessionsText(day) ||
    (day.run
      ? '–'
      : t('trainingCalendar.betterWeek.nothing', { defaultValue: 'Rest' }));
  return (
    <View className="mt-3">
      {title ? (
        <Text className="text-text-primary text-base font-semibold mb-1">
          {title}
        </Text>
      ) : null}
      <View
        className="flex-row py-1"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Text className="flex-1 text-text-muted text-xs font-semibold">
          {t('trainingCalendar.betterWeek.day', { defaultValue: 'Day' })}
        </Text>
        <Text className="flex-1 text-text-muted text-xs font-semibold px-2">
          {now}
        </Text>
        <Text className="flex-1 text-text-muted text-xs font-semibold">
          {later}
        </Text>
      </View>
      {current.week.map((before, i) => {
        const after = option.week[i] ?? before;
        const changed = sessionsText(before) !== sessionsText(after);
        const run = runText(t, before.run);
        return (
          <View
            key={before.dayOfWeek}
            testID={`better-week-day-${before.dayOfWeek}`}
            accessible
            accessibilityLabel={[
              weekdayLabel(before.dayOfWeek, 'long'),
              run,
              `${now}: ${cell(before)}`,
              `${later}: ${cell(after)}`,
            ]
              .filter(Boolean)
              .join(', ')}
            className="flex-row py-2 border-t border-border-subtle"
          >
            <View className="flex-1">
              <Text className="text-text-primary text-sm font-medium">
                {weekdayLabel(before.dayOfWeek, 'short')}
              </Text>
              {run ? (
                <Text className="text-text-muted text-xs">{run}</Text>
              ) : null}
            </View>
            <Text className="flex-1 text-text-secondary text-sm px-2">
              {cell(before)}
            </Text>
            <Text
              className={`flex-1 text-sm ${
                changed
                  ? 'text-text-primary font-semibold'
                  : 'text-text-secondary'
              }`}
            >
              {cell(after)}
            </Text>
          </View>
        );
      })}
      {option.changes.map((change) => (
        <View key={change.from} className="mt-2">
          <Text className="text-text-primary text-sm font-semibold">
            {change.to === null
              ? t('trainingCalendar.betterWeek.change.drop', {
                  from: weekdayLabel(change.from, 'long'),
                  defaultValue: 'No lifting on {{from}}',
                })
              : t('trainingCalendar.betterWeek.change.move', {
                  from: weekdayLabel(change.from, 'long'),
                  to: weekdayLabel(change.to, 'long'),
                  defaultValue: 'Move {{from}} to {{to}}',
                })}
          </Text>
          <Text className="text-text-secondary text-xs mt-0.5">
            {reasonText(t, change.reason)}
          </Text>
        </View>
      ))}
      <Text className="text-text-muted text-xs mt-3 mb-3">
        {t('trainingCalendar.betterWeek.clashes', {
          before: formatLocalizedNumber(current.warnings + current.suggestions),
          after: formatLocalizedNumber(option.warnings + option.suggestions),
          defaultValue:
            'Clashes in the next four weeks: {{before}} now, {{after}} after.',
        })}
      </Text>
      <Button disabled={busy} onPress={onApply}>
        {t('trainingCalendar.betterWeek.apply', { defaultValue: 'Apply' })}
      </Button>
    </View>
  );
};

type Preview =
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
const BetterWeek: React.FC<{ hasTips: boolean }> = ({ hasTips }) => {
  const { t } = useTranslation();
  const [view, setView] = useState<Preview>({ kind: 'idle' });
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

  const changedSince =
    failure instanceof ApiError && failure.statusCode === 409;
  const failureText = failure ? (
    <Text accessibilityRole="alert" className="text-text-danger text-sm mt-2">
      {changedSince
        ? t('trainingCalendar.betterWeek.changed', {
            defaultValue:
              'Your training has changed since. Look for a better week again.',
          })
        : t('trainingCalendar.betterWeek.failed', {
            defaultValue: 'That did not work. Please try again.',
          })}
    </Text>
  ) : null;
  const suggestLabel = t('trainingCalendar.betterWeek.suggest', {
    defaultValue: 'Suggest a better week',
  });
  const lookButton = (
    <Button
      variant="secondary"
      className="mt-3"
      loading={suggest.isPending}
      accessibilityLabel={
        suggest.isPending
          ? t('trainingCalendar.betterWeek.loading', {
              defaultValue: 'Trying other lifting days...',
            })
          : suggestLabel
      }
      onPress={look}
    >
      {suggestLabel}
    </Button>
  );
  const doneLabel = t('trainingCalendar.betterWeek.done', {
    defaultValue: 'Done',
  });

  const { move = null, fewer = null } = suggestion ?? {};
  const plan = suggestion?.planName;
  const heading = () => {
    if (view.kind === 'idle') {
      return t('trainingCalendar.betterWeek.title', {
        defaultValue: 'Some days work against each other',
      });
    }
    if (view.kind === 'applied') {
      return view.undone
        ? t('trainingCalendar.betterWeek.undone', {
            defaultValue: 'Your lifting days are back as they were.',
          })
        : t('trainingCalendar.betterWeek.applied', {
            defaultValue: 'Your lifting days have changed.',
          });
    }
    if (move) {
      return t('trainingCalendar.betterWeek.previewTitle', {
        plan,
        defaultValue: 'A better week for {{plan}}',
      });
    }
    return fewer
      ? t('trainingCalendar.betterWeek.fewerOnlyTitle', {
          plan,
          defaultValue: 'Lift one day less a week in {{plan}}',
        })
      : suggestLabel;
  };

  const body = () => {
    if (view.kind === 'idle') {
      return (
        <>
          <Text className="text-text-secondary text-sm mt-1">
            {t('trainingCalendar.betterWeek.intro', {
              defaultValue:
                'Sparky can look for better lifting days in the next four weeks. Your runs stay where they are.',
            })}
          </Text>
          {failureText}
          {lookButton}
        </>
      );
    }
    if (view.kind === 'applied') {
      const { moves, result } = view;
      return (
        <>
          {result.regenerationFailed ? (
            <Text className="text-text-secondary text-sm mt-1">
              {t('trainingCalendar.betterWeek.regenerationFailed', {
                defaultValue:
                  'Some planned Diary entries could not be updated. Save the plan again to fix that.',
              })}
            </Text>
          ) : null}
          {failureText}
          <Button className="mt-3" disabled={busy} onPress={close}>
            {doneLabel}
          </Button>
          {changedSince || view.undone ? null : (
            <Button
              variant="secondary"
              className="mt-2"
              loading={undo.isPending}
              onPress={() =>
                undo.mutate(
                  {
                    planId: result.planId,
                    updatedAt: result.updatedAt,
                    moves,
                  },
                  {
                    // A failed Diary refresh needs the warning, so keep the
                    // card open for it.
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
              {t('trainingCalendar.betterWeek.undo', { defaultValue: 'Undo' })}
            </Button>
          )}
        </>
      );
    }
    return (
      <>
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
                ? t('trainingCalendar.betterWeek.fewerTitle', {
                    defaultValue: 'Or lift one day less a week',
                  })
                : null
            }
            current={suggestion.current}
            option={fewer}
            busy={busy || changedSince}
            onApply={() => applyOption(fewer)}
          />
        ) : null}
        <Text className="text-text-secondary text-xs mt-3">
          {move || fewer
            ? [
                t('trainingCalendar.betterWeek.keeps', {
                  defaultValue: 'Exercises, sets and weights stay the same.',
                }),
                suggestion?.scheduleType === 'weekly'
                  ? t('trainingCalendar.betterWeek.pastWeeks', {
                      defaultValue:
                        'Past weeks on this calendar will show the new days too.',
                    })
                  : t('trainingCalendar.betterWeek.rotates', {
                      defaultValue:
                        'This plan runs its sessions in order, so each one lands on different weekdays over time.',
                    }),
              ].join(' ')
            : emptyText(t, suggestion)}
        </Text>
        {failureText}
        {changedSince ? lookButton : null}
        <Button
          variant="secondary"
          className="mt-3"
          disabled={busy}
          onPress={close}
        >
          {move || fewer
            ? t('trainingCalendar.betterWeek.notNow', {
                defaultValue: 'Not now',
              })
            : doneLabel}
        </Button>
      </>
    );
  };

  return (
    <View
      testID="better-week"
      className="bg-surface rounded-xl p-4 mb-4 shadow-sm"
    >
      <Text
        accessibilityLiveRegion="polite"
        className="text-text-primary text-lg font-bold"
      >
        {heading()}
      </Text>
      {body()}
    </View>
  );
};

export default BetterWeek;
