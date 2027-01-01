import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import { addDays } from '@workspace/shared';
import Icon from '../Icon';
import Button from '../ui/Button';
import { useRefetchOnFocus } from '../../hooks/useRefetchOnFocus';
import {
  useTrainingBreakMutation,
  useTrainingBreaks,
} from '../../hooks/useTrainingBreaks';
import { useRunProgram } from '../../services/runProgramService';
import type { RootStackParamList } from '../../types/navigation';
import { formatDayLabel } from '../../utils/dayLabel';
import { reasonLabel, returnPlanLines } from '../../utils/timeOffText';

/** A gap long enough that starting a new plan is a fair choice. */
const NEW_PLAN_AFTER_DAYS = 28;
/** The last workout day "Taking a break?" was closed for. */
const ASK_DISMISSED_KEY = '@TimeOff:askDismissedFor';

interface Action {
  key: string;
  label: string;
  onPress: () => void;
  primary?: boolean;
}

/**
 * Time off from training, from starting it to the way back: one quiet line on
 * the Diary (`diary`), and with past time off on the program page and the
 * training calendar (`page`). Shows nothing on a server without it.
 */
const TimeOffCard: React.FC<{
  variant: 'diary' | 'page';
  /** Whether to show the button that starts time off. */
  offerStart?: boolean;
}> = ({ variant, offerStart = true }) => {
  const { t } = useTranslation();
  const accent = useCSSVariable('--color-accent-primary') as string;
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { data, refetch } = useTrainingBreaks();
  useRefetchOnFocus(refetch, true);
  const { program } = useRunProgram();
  const change = useTrainingBreakMutation();
  // Undefined until read, so a closed question never flashes.
  const [dismissed, setDismissed] = useState<string | null | undefined>();
  useEffect(() => {
    AsyncStorage.getItem(ASK_DISMISSED_KEY).then(
      (value) => setDismissed(value),
      () => setDismissed(null)
    );
  }, []);
  const dismiss = useCallback((day: string) => {
    setDismissed(day);
    AsyncStorage.setItem(ASK_DISMISSED_KEY, day).catch(() => undefined);
  }, []);

  if (!data) return null;
  const { today, status, breaks } = data;
  const current = breaks.find((item) => item.id === status.break_id);
  const day = (value: string) => formatDayLabel(value);
  const running =
    program !== null &&
    program.enabled &&
    program.next_index < program.workouts.length;
  const checkIn = (id: string, stillOff: boolean) =>
    change.mutate({ type: 'checkIn', id, stillOff });

  let text: string | null = null;
  let details: string[] = [];
  let actions: Action[] = [];

  if (current && status.phase === 'off') {
    text = status.check_due
      ? t('timeOff.line.stillOff', { defaultValue: 'Still taking time off?' })
      : current.end_date
        ? t('timeOff.line.until', {
            date: day(current.end_date),
            defaultValue: 'Time off until {{date}}',
          })
        : t('timeOff.line.since', {
            date: day(current.start_date),
            defaultValue: 'Time off since {{date}}',
          });
    if (current.activity === 'easy') {
      details = [
        t('timeOff.line.easy', {
          defaultValue: 'Easy training only, when you feel like it.',
        }),
      ];
    }
    actions = [
      {
        key: 'back',
        label: t('timeOff.actions.back', { defaultValue: "I'm back" }),
        onPress: () => checkIn(current.id, false),
      },
      status.check_due
        ? {
            key: 'still-off',
            label: t('timeOff.actions.stillOff', { defaultValue: 'Still off' }),
            onPress: () => checkIn(current.id, true),
          }
        : {
            key: 'extend',
            label: current.end_date
              ? t('timeOff.actions.extend', { defaultValue: 'Extend' })
              : t('timeOff.actions.change', { defaultValue: 'Change' }),
            onPress: () =>
              navigation.navigate('TimeOff', { breakId: current.id }),
          },
    ];
  } else if (current && status.phase === 'askBetter') {
    text = t('timeOff.line.better', {
      defaultValue: 'No fever for a day, and feeling better?',
    });
    actions = [
      {
        key: 'better',
        label: t('timeOff.actions.better', {
          defaultValue: 'Yes, feeling better',
        }),
        onPress: () => checkIn(current.id, false),
      },
      {
        key: 'not-yet',
        label: t('timeOff.actions.notYet', { defaultValue: 'Not yet' }),
        onPress: () => checkIn(current.id, true),
      },
    ];
  } else if (current && status.phase === 'choose' && status.plan) {
    text = t('timeOff.line.welcome', {
      defaultValue: 'Welcome back. Take it gently at first?',
    });
    details = returnPlanLines(t, status.plan, running);
    actions = [
      {
        key: 'ease',
        primary: true,
        label: t('timeOff.actions.ease', { defaultValue: 'Come back gently' }),
        onPress: () =>
          change.mutate({ type: 'return', id: current.id, choice: 'ease' }),
      },
      {
        key: 'skip',
        label: t('timeOff.actions.skip', {
          defaultValue: 'Carry on as planned',
        }),
        onPress: () =>
          change.mutate({ type: 'return', id: current.id, choice: 'skip' }),
      },
    ];
    if (running && status.plan.days >= NEW_PLAN_AFTER_DAYS) {
      actions.push({
        key: 'new-plan',
        label: t('timeOff.line.newPlan', {
          defaultValue: 'Or start a new plan',
        }),
        onPress: () => navigation.navigate('RunProgramBrowse'),
      });
    }
  } else if (status.phase === 'returning') {
    text = t('timeOff.line.returning', {
      defaultValue: 'Easing back into training',
    });
    if (status.lift_ease) {
      details = [
        t('timeOff.line.liftsUntil', {
          date: day(status.lift_ease.until),
          defaultValue: 'Lighter strength sessions until {{date}}.',
        }),
      ];
    }
  } else if (current && status.phase === 'planned') {
    text = current.end_date
      ? t('timeOff.line.planned', {
          from: day(current.start_date),
          until: day(current.end_date),
          defaultValue: 'Time off planned: {{from}} to {{until}}',
        })
      : t('timeOff.line.plannedFrom', {
          from: day(current.start_date),
          defaultValue: 'Time off planned from {{from}}',
        });
    actions = [
      {
        key: 'change',
        label: t('timeOff.actions.change', { defaultValue: 'Change' }),
        onPress: () => navigation.navigate('TimeOff', { breakId: current.id }),
      },
      {
        key: 'cancel',
        label: t('timeOff.actions.cancel', {
          defaultValue: 'Cancel time off',
        }),
        onPress: () => change.mutate({ type: 'delete', id: current.id }),
      },
    ];
  } else if (
    data.ask_break_for &&
    dismissed !== undefined &&
    dismissed !== data.ask_break_for
  ) {
    const askedFor = data.ask_break_for;
    text = t('timeOff.line.ask', { defaultValue: 'Taking a break?' });
    actions = [
      {
        key: 'take',
        label: t('timeOff.actions.take', { defaultValue: 'Take time off' }),
        onPress: () =>
          navigation.navigate('TimeOff', { startDay: addDays(askedFor, 1) }),
      },
      {
        key: 'no',
        label: t('timeOff.actions.no', { defaultValue: 'No' }),
        onPress: () => dismiss(askedFor),
      },
    ];
  }

  const past =
    variant === 'page'
      ? breaks
          .filter(
            (item) =>
              item.id !== current?.id &&
              item.end_date !== null &&
              item.end_date < today
          )
          .slice(-5)
          .reverse()
      : [];
  // Time off that has not started yet, other than the one the line above is
  // about: it stays changeable while another break is active.
  const upcoming =
    variant === 'page'
      ? breaks.filter(
          (item) => item.id !== current?.id && item.start_date > today
        )
      : [];
  // Another stretch can be added once the current one is settled, and on the
  // way back, for someone who falls ill again. The dates are checked for overlap.
  const showStart = offerStart && (!text || status.phase === 'returning');
  if (!text && !showStart && upcoming.length === 0 && past.length === 0) {
    return null;
  }

  return (
    <View testID="time-off-card" className={variant === 'page' ? 'mb-4' : ''}>
      {text ? (
        <View className="bg-surface rounded-xl p-4 mb-2 shadow-sm">
          <View className="flex-row items-center gap-1.5">
            <Icon name="time-off" size={16} color={accent} />
            <Text className="text-sm font-semibold text-text-primary flex-1">
              {text}
            </Text>
          </View>
          {details.map((line) => (
            <Text key={line} className="text-xs text-text-secondary mt-1">
              {line}
            </Text>
          ))}
          {actions.length > 0 ? (
            <View className="flex-row flex-wrap gap-2 mt-3">
              {actions.map((action) => (
                <Button
                  key={action.key}
                  variant={action.primary ? 'primary' : 'outline'}
                  onPress={action.onPress}
                  disabled={change.isPending}
                  className="py-2 px-3"
                  testID={`time-off-${action.key}`}
                >
                  {action.label}
                </Button>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
      {showStart ? (
        <Pressable
          accessibilityRole="button"
          testID="time-off-start"
          onPress={() => navigation.navigate('TimeOff')}
          className="flex-row items-center self-start gap-1.5 py-2 px-1"
        >
          <Icon name="time-off" size={14} color={accent} />
          <Text className="text-sm text-text-secondary">
            {t('timeOff.actions.take', { defaultValue: 'Take time off' })}
          </Text>
        </Pressable>
      ) : null}
      {upcoming.length > 0 ? (
        <View className="bg-surface rounded-xl px-4 py-1 mb-2 shadow-sm">
          {upcoming.map((item) => (
            <View
              key={item.id}
              className="flex-row items-center justify-between py-2"
            >
              <Text className="text-sm text-text-secondary flex-1">
                {item.end_date
                  ? t('timeOff.line.planned', {
                      from: day(item.start_date),
                      until: day(item.end_date),
                      defaultValue: 'Time off planned: {{from}} to {{until}}',
                    })
                  : t('timeOff.line.plannedFrom', {
                      from: day(item.start_date),
                      defaultValue: 'Time off planned from {{from}}',
                    })}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={change.isPending}
                hitSlop={8}
                onPress={() =>
                  navigation.navigate('TimeOff', { breakId: item.id })
                }
                className="px-2"
              >
                <Text className="text-sm text-text-secondary">
                  {t('timeOff.actions.change', { defaultValue: 'Change' })}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('timeOff.actions.cancel', {
                  defaultValue: 'Cancel time off',
                })}
                disabled={change.isPending}
                hitSlop={8}
                onPress={() => change.mutate({ type: 'delete', id: item.id })}
              >
                <Icon name="trash" size={18} color={accent} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      {past.length > 0 ? (
        <View className="bg-surface rounded-xl px-4 py-1 shadow-sm">
          {past.map((item) => (
            <View
              key={item.id}
              className="flex-row items-center justify-between py-2"
            >
              <Text className="text-sm text-text-secondary flex-1">
                {t('timeOff.past.row', {
                  from: day(item.start_date),
                  until: day(item.end_date ?? item.start_date),
                  reason: reasonLabel(t, item.reason),
                  defaultValue: '{{from}} to {{until}} · {{reason}}',
                })}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('timeOff.past.remove', {
                  defaultValue: 'Remove this time off',
                })}
                disabled={change.isPending}
                hitSlop={8}
                onPress={() => change.mutate({ type: 'delete', id: item.id })}
              >
                <Icon name="trash" size={18} color={accent} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
};

export default TimeOffCard;
