import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Pressable, Text, View } from 'react-native';
import type { RunAhead, SessionAdjustmentChange } from '@workspace/shared';
import {
  useSessionAdjustment,
  type SessionAdjustmentTarget,
} from '../hooks/useSessionAdjustment';
import { localizeExerciseTaxonomyValue } from '../localization/exerciseTaxonomy';
import Button from './ui/Button';

const MINUTE_CHOICES = [20, 30, 45, 60] as const;

function runReasonText(t: TFunction, run: RunAhead): string {
  if (run.kind === 'long') {
    return run.days_ahead === 0
      ? t('sessionAdjustment.reasons.longRunToday', {
          defaultValue: "Keeps your legs fresh for today's long run",
        })
      : t('sessionAdjustment.reasons.longRunTomorrow', {
          defaultValue: "Keeps your legs fresh for tomorrow's long run",
        });
  }
  return run.days_ahead === 1
    ? t('sessionAdjustment.reasons.hardRunTomorrow', {
        defaultValue: "Keeps your legs fresh for tomorrow's hard run",
      })
    : t('sessionAdjustment.reasons.hardRunInTwoDays', {
        defaultValue: 'Keeps your legs fresh for the hard run in two days',
      });
}

function reasonText(t: TFunction, change: SessionAdjustmentChange): string {
  if (change.reason === 'short_on_time') {
    return t('sessionAdjustment.reasons.time', {
      defaultValue: 'To fit your time',
    });
  }
  if (change.run) return runReasonText(t, change.run);
  if (change.reason === 'low_readiness') {
    return t('sessionAdjustment.reasons.lowReadiness', {
      defaultValue: 'Your seven-night recovery trend is low',
    });
  }
  const muscle = localizeExerciseTaxonomyValue(
    t,
    'muscle',
    change.muscle ?? ''
  );
  if (change.cause === 'running') {
    return t('sessionAdjustment.reasons.tiredRunning', {
      defaultValue: '{{muscle}}: still tired from running',
      muscle,
    });
  }
  if (change.cause === 'lifting') {
    return t('sessionAdjustment.reasons.tiredLifting', {
      defaultValue: '{{muscle}}: still tired from lifting',
      muscle,
    });
  }
  return t('sessionAdjustment.reasons.tired', {
    defaultValue: '{{muscle}}: still tired',
    muscle,
  });
}

function changeText(t: TFunction, change: SessionAdjustmentChange): string {
  if (change.kind === 'fewer_sets') {
    return t('sessionAdjustment.fewerSets', {
      defaultValue: '{{name}}: {{sets}} sets instead of {{planned}}',
      name: change.exercise_name,
      sets: change.sets,
      planned: change.planned_sets,
    });
  }
  return change.replacement
    ? t('sessionAdjustment.replace', {
        defaultValue: '{{name}} → {{replacement}}',
        name: change.exercise_name,
        replacement: change.replacement.exercise_name,
      })
    : t('sessionAdjustment.skip', {
        defaultValue: 'Skip {{name}}',
        name: change.exercise_name,
      });
}

const TextAction: React.FC<{
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
}> = ({ label, accessibilityLabel, onPress }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityLabel={accessibilityLabel}
    hitSlop={8}
  >
    <Text className="text-xs font-semibold text-accent-primary">{label}</Text>
  </Pressable>
);

interface SessionAdjustmentCardProps {
  target: SessionAdjustmentTarget;
  /** Changes the workout will start with; owned by the screen that starts it. */
  accepted: readonly SessionAdjustmentChange[];
  onAcceptedChange: (changes: SessionAdjustmentChange[]) => void;
}

/**
 * Suggested changes to a planned workout before it starts: a reason for each,
 * and nothing happens until the person takes them. They apply to this workout
 * only. Shows nothing while there is nothing to suggest, apart from the way to
 * shorten the workout.
 */
const SessionAdjustmentCard: React.FC<SessionAdjustmentCardProps> = ({
  target,
  accepted,
  onAcceptedChange,
}) => {
  const { t } = useTranslation();
  const [minutes, setMinutes] = useState<number | null>(null);
  const [choosingTime, setChoosingTime] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const { data } = useSessionAdjustment(target, minutes);

  const chooseMinutes = (next: number | null) => {
    setMinutes(next);
    setDismissed(false);
    onAcceptedChange([]);
  };

  const isAccepted = accepted.length > 0;
  // Another time keeps the picker up while its suggestions load, and accepted
  // changes stay in view: the workout still starts with them.
  if (!choosingTime && !isAccepted && !data?.available) return null;

  const shown = isAccepted ? accepted : dismissed ? [] : (data?.changes ?? []);
  // The estimate is for the whole proposal, so it is only shown while all of
  // it is in place: suggested and not turned down, or accepted in full.
  const estimateHolds = isAccepted
    ? accepted.length === (data?.changes.length ?? 0)
    : !dismissed;

  return (
    <View
      className="rounded-xl border border-border-subtle bg-raised p-3 mt-2"
      testID="session-adjustment-card"
    >
      {shown.length > 0 ? (
        <View className="mb-3">
          <Text className="text-sm font-semibold text-text-primary">
            {isAccepted
              ? t('sessionAdjustment.acceptedTitle', {
                  defaultValue: 'Changed for this workout',
                })
              : t('sessionAdjustment.title', {
                  defaultValue: 'Suggested for today',
                })}
          </Text>
          {shown.map((change) => (
            <View
              key={change.position}
              className="flex-row items-center justify-between gap-3 mt-2"
            >
              <View className="flex-1">
                <Text className="text-sm text-text-primary">
                  {changeText(t, change)}
                </Text>
                <Text className="text-xs text-text-secondary">
                  {reasonText(t, change)}
                </Text>
              </View>
              {isAccepted ? (
                <TextAction
                  label={t('common.undo', { defaultValue: 'Undo' })}
                  accessibilityLabel={t('sessionAdjustment.undoFor', {
                    defaultValue: 'Undo change to {{name}}',
                    name: change.exercise_name,
                  })}
                  onPress={() => {
                    const left = accepted.filter((c) => c !== change);
                    if (left.length === 0) setDismissed(true);
                    onAcceptedChange(left);
                  }}
                />
              ) : null}
            </View>
          ))}
          {isAccepted ? null : (
            <View className="flex-row gap-2 mt-3">
              <Button
                variant="primary"
                accessibilityRole="button"
                className="flex-1 py-2"
                onPress={() => onAcceptedChange([...shown])}
              >
                {t('sessionAdjustment.use', { defaultValue: 'Use this' })}
              </Button>
              <Button
                variant="secondary"
                accessibilityRole="button"
                className="flex-1 py-2"
                onPress={() => setDismissed(true)}
              >
                {t('sessionAdjustment.keep', {
                  defaultValue: 'Keep my plan',
                })}
              </Button>
            </View>
          )}
        </View>
      ) : null}

      {choosingTime ? (
        <View>
          <View className="flex-row flex-wrap gap-2">
            {MINUTE_CHOICES.map((choice) => (
              <Pressable
                key={choice}
                onPress={() => chooseMinutes(choice)}
                accessibilityRole="button"
                accessibilityState={{ selected: minutes === choice }}
                className={`rounded-full border px-3 py-1.5 ${
                  minutes === choice
                    ? 'border-accent-primary'
                    : 'border-border-subtle'
                }`}
              >
                <Text className="text-xs font-semibold text-text-primary">
                  {t('sessionAdjustment.minutes', {
                    count: choice,
                    defaultValue: '{{count}} min',
                    defaultValue_one: '{{count}} min',
                    defaultValue_other: '{{count}} min',
                  })}
                </Text>
              </Pressable>
            ))}
            <View className="justify-center px-1">
              <TextAction
                label={t('sessionAdjustment.fullTime', {
                  defaultValue: 'I have time',
                })}
                onPress={() => {
                  setChoosingTime(false);
                  chooseMinutes(null);
                }}
              />
            </View>
          </View>
          {minutes !== null && data && estimateHolds ? (
            <Text className="text-xs text-text-secondary mt-2">
              {data.fits_time === false
                ? t('sessionAdjustment.tooLong', {
                    defaultValue:
                      'Even shortened, this takes about {{minutes}} minutes.',
                    minutes: data.estimated_minutes ?? 0,
                  })
                : t('sessionAdjustment.fits', {
                    defaultValue: 'About {{minutes}} minutes with this plan.',
                    minutes: data.estimated_minutes ?? 0,
                  })}
            </Text>
          ) : null}
        </View>
      ) : (
        <TextAction
          label={t('sessionAdjustment.shortOnTime', {
            defaultValue: 'Short on time?',
          })}
          onPress={() => setChoosingTime(true)}
        />
      )}
    </View>
  );
};

export default SessionAdjustmentCard;
