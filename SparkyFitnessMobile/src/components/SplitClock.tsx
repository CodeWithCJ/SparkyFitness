import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  fillMinutesSeconds,
  filledSeconds,
  formatRaceTime,
  partDurations,
  splitPartKind,
  summarizeSessionSplits,
  targetDeltaSeconds,
  targetPartEnds,
} from '@workspace/shared';
import { useClockTick } from '../hooks/useClockTick';
import { useHybridRaceLastAttempt } from '../hooks/useHybridRace';
import { useRunLegGps } from '../hooks/useRunLegGps';
import {
  historyForExercise,
  resolveLiveAssumedSetValues,
} from '../utils/workoutSession';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import { fireSelectionHaptic } from '../services/haptics';
import { buildSplitParts, splitOriginMs } from '../utils/splitClock';

const EDIT_STEP_SEC = 5;

/**
 * The race clock of a For Time workout: the part under way, its time and the
 * total, one large button that ends it, and the finished splits.
 */
export default function SplitClock() {
  const { t } = useTranslation();
  const now = useClockTick();
  const session = useActiveWorkoutStore((s) => s.session);
  const steps = useActiveWorkoutStore((s) => s.steps);
  const completedSetIds = useActiveWorkoutStore((s) => s.completedSetIds);
  const setStartedAt = useActiveWorkoutStore((s) => s.setStartedAt);
  const startedAt = useActiveWorkoutStore((s) => s.startedAt);
  const intervalPhases = useActiveWorkoutStore((s) => s.intervalPhases);
  const transitions = useActiveWorkoutStore((s) => s.splitTransitions);
  const setTransitions = useActiveWorkoutStore((s) => s.setSplitTransitions);
  const completeSet = useActiveWorkoutStore((s) => s.completeSet);
  const startSet = useActiveWorkoutStore((s) => s.startSet);
  const undoSplit = useActiveWorkoutStore((s) => s.undoSplit);
  const adjustSplit = useActiveWorkoutStore((s) => s.adjustSplit);
  const target = useActiveWorkoutStore((s) => s.splitTargetSeconds);
  const setTarget = useActiveWorkoutStore((s) => s.setSplitTarget);
  const gpsRuns = useActiveWorkoutStore((s) => s.splitGpsRuns);
  const setGpsRuns = useActiveWorkoutStore((s) => s.setSplitGpsRuns);
  const previousSessionSets = useActiveWorkoutStore(
    (s) => s.previousSessionSets
  );
  const earlierSessionSets = useActiveWorkoutStore((s) => s.earlierSessionSets);
  const plannedSetValues = useActiveWorkoutStore((s) => s.plannedSetValues);
  const exerciseConfigs = useActiveWorkoutStore((s) => s.exerciseConfigs);
  const weightUnit = useActiveWorkoutStore((s) => s.weightUnit);
  const [targetText, setTargetText] = useState(() =>
    target ? formatRaceTime(target) : ''
  );
  // The store's steps are in race order, so their names identify the workout.
  const { data: lastData } = useHybridRaceLastAttempt(
    steps.map((s) => s.exerciseName),
    session?.id,
    true
  );

  // The run part under way, when GPS is to end it at its set distance.
  const stepIndex = steps.findIndex((s) => completedSetIds[s.setId] == null);
  const step = steps[stepIndex];
  const exercise = session?.exercises.find((e) => e.id === step?.exerciseId);
  // The planned distance is not on the set until it is completed, so read what
  // completing it would log.
  const setIndex =
    exercise?.sets.findIndex((s) => String(s.id) === step?.setId) ?? -1;
  const legKm =
    exercise?.sets[setIndex]?.distance ??
    (exercise && setIndex >= 0
      ? resolveLiveAssumedSetValues(
          exercise,
          historyForExercise(previousSessionSets, exercise.exercise_id),
          { plannedSetValues, exerciseConfigs, earlierSessionSets, weightUnit }
        )[setIndex]?.distance
      : null) ??
    0;
  const legMeters = legKm * 1000;
  const isRunLeg =
    step != null &&
    legMeters > 0 &&
    splitPartKind(
      exercise?.exercise_snapshot?.name,
      exercise?.exercise_snapshot?.category
    ) === 'run';
  // A part waiting for its Start tap is a transition, not yet a run.
  const underWay =
    step != null &&
    (!transitions || stepIndex === 0 || setStartedAt[step.setId] != null);
  const counting =
    now >= (splitOriginMs({ intervalPhases, startedAt, setStartedAt }) ?? 0);
  const gps = useRunLegGps(
    gpsRuns && isRunLeg && underWay && counting ? step.setId : null,
    legMeters,
    () => {
      if (step) completeSet(step.setId);
    }
  );

  const origin = splitOriginMs({ intervalPhases, startedAt, setStartedAt });
  if (origin == null) return null;

  const parts = buildSplitParts({
    session,
    steps,
    completedSetIds,
    setStartedAt,
  });
  const summary = summarizeSessionSplits(parts, origin);
  const index = summary.splits.length;
  const current = parts[index];
  const next = parts[index + 1];
  const previousEnd = index > 0 ? parts[index - 1]!.endedAtMs! : origin;
  const countdown = now < origin;
  // The first part starts with the clock, so only later ones wait for Start.
  const waiting =
    transitions && index > 0 && current != null && current.startedAtMs == null;
  const partStart = waiting
    ? previousEnd
    : (current?.startedAtMs ?? previousEnd);
  const clock = (ms: number) => formatRaceTime(Math.floor(ms / 1000));
  const total = summary.finished
    ? formatRaceTime(summary.totalSeconds)
    : clock(now - origin);

  const last = lastData?.attempt ?? null;
  const targetEnds = target
    ? targetPartEnds(
        target,
        parts.map((p) => p.kind),
        last ? partDurations(last.splits) : null
      )
    : [];
  const delta = targetDeltaSeconds(
    targetEnds,
    index,
    summary.totalSeconds,
    summary.finished
      ? summary.totalSeconds
      : Math.max(0, Math.floor((now - origin) / 1000))
  );

  const press = () => {
    const step = steps[index];
    if (!step) return;
    if (waiting) {
      fireSelectionHaptic();
      startSet(step.setId);
    } else {
      completeSet(step.setId);
    }
  };

  return (
    <View testID="split-clock">
      {current != null && (
        <View className="items-center mb-3">
          <Text className="text-xs font-semibold text-text-muted uppercase tracking-wider">
            {t('splitClock.partOfTotal', {
              defaultValue: 'Part {{current}} of {{total}}',
              current: index + 1,
              total: parts.length,
            })}
          </Text>
          <Text
            className="text-2xl font-bold text-text-primary text-center mt-1"
            numberOfLines={2}
          >
            {waiting
              ? t('splitClock.transition', { defaultValue: 'Transition' })
              : current.name}
          </Text>
          <Text className="text-6xl font-black text-text-primary tracking-tight font-mono">
            {clock(now - partStart)}
          </Text>
        </View>
      )}

      <View className="items-center mb-3">
        <Text className="text-xs text-text-muted">
          {t('splitClock.total', { defaultValue: 'Total' })}
        </Text>
        <Text className="text-2xl font-bold text-text-primary font-mono">
          {total}
        </Text>
        {current != null && (
          <Text className="text-sm text-text-secondary mt-1" numberOfLines={1}>
            {waiting
              ? t('splitClock.nextUp', {
                  defaultValue: 'Next: {{name}}',
                  name: current.name,
                })
              : next != null
                ? t('splitClock.nextUp', {
                    defaultValue: 'Next: {{name}}',
                    name: next.name,
                  })
                : t('splitClock.lastPart', { defaultValue: 'Last part' })}
          </Text>
        )}
      </View>

      {delta != null && (
        <Text
          testID="split-clock-target-delta"
          className={`text-center text-sm font-semibold mb-3 ${
            delta > 0 ? 'text-amber-500' : 'text-emerald-500'
          }`}
        >
          {delta > 0
            ? t('splitClock.behind', {
                defaultValue: '{{time}} behind target',
                time: formatRaceTime(delta),
              })
            : t('splitClock.ahead', {
                defaultValue: '{{time}} ahead of target',
                time: formatRaceTime(-delta),
              })}
        </Text>
      )}

      {index === 0 && (
        <View className="mb-3">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-text-secondary">
              {t('splitClock.target', { defaultValue: 'Target time' })}
            </Text>
            <TextInput
              testID="split-clock-target"
              accessibilityLabel={t('splitClock.target', {
                defaultValue: 'Target time',
              })}
              className="w-28 bg-raised rounded-lg px-3 py-2 text-right text-text-primary"
              keyboardType="number-pad"
              placeholder="1:15:00"
              value={targetText}
              onChangeText={(text) => {
                const filled = fillMinutesSeconds(text);
                setTargetText(filled);
                setTarget(filledSeconds(filled));
              }}
            />
          </View>
          {last != null && (
            <Text className="text-xs text-text-muted text-right mt-1">
              {t('splitClock.lastTotal', {
                defaultValue: 'Last time: {{time}}',
                time: formatRaceTime(last.totalSeconds),
              })}
            </Text>
          )}
        </View>
      )}

      {current != null && (
        <Pressable
          testID="split-clock-next"
          accessibilityRole="button"
          onPress={press}
          disabled={countdown}
          className={`rounded-3xl py-10 items-center justify-center bg-accent-primary active:opacity-70 ${
            countdown ? 'opacity-40' : ''
          }`}
        >
          <Text className="text-3xl font-black text-white">
            {waiting
              ? t('splitClock.start', { defaultValue: 'Start' })
              : next != null
                ? t('splitClock.next', { defaultValue: 'Next' })
                : t('splitClock.finish', { defaultValue: 'Finish' })}
          </Text>
        </Pressable>
      )}

      {isRunLeg && (
        <View className="mt-3">
          <Pressable
            testID="split-clock-gps"
            accessibilityRole="switch"
            accessibilityState={{ checked: gpsRuns }}
            onPress={() => setGpsRuns(!gpsRuns)}
            hitSlop={8}
            className={`rounded-lg px-4 py-2 items-center ${
              gpsRuns ? 'bg-accent-primary/20' : 'bg-raised'
            }`}
          >
            <Text className="text-sm font-semibold text-text-primary">
              {gpsRuns
                ? t('splitClock.gpsOn', {
                    defaultValue: 'GPS ends runs: on',
                  })
                : t('splitClock.gpsOff', {
                    defaultValue: 'GPS ends runs: off',
                  })}
            </Text>
          </Pressable>
          {gpsRuns && (
            <Text className="text-xs text-text-muted text-center mt-1">
              {gps.unavailable
                ? t('splitClock.gpsUnavailable', {
                    defaultValue: 'No GPS. Tap Next to end the run.',
                  })
                : t('splitClock.gpsProgress', {
                    defaultValue:
                      '{{done}} of {{total}} m. Keep this screen open.',
                    done: Math.floor(gps.meters),
                    total: Math.round(legMeters),
                  })}
            </Text>
          )}
        </View>
      )}

      <View className="flex-row items-center justify-between mt-3">
        {index > 0 ? (
          <Pressable
            testID="split-clock-undo"
            accessibilityRole="button"
            onPress={() => {
              fireSelectionHaptic();
              undoSplit();
            }}
            hitSlop={8}
            className="bg-raised rounded-lg px-4 py-2 active:opacity-70"
          >
            <Text className="text-sm font-semibold text-text-primary">
              {t('splitClock.undo', { defaultValue: 'Undo last tap' })}
            </Text>
          </Pressable>
        ) : (
          <View />
        )}
        <Pressable
          testID="split-clock-transitions"
          accessibilityRole="switch"
          accessibilityState={{ checked: transitions }}
          onPress={() => setTransitions(!transitions)}
          hitSlop={8}
          className={`rounded-lg px-4 py-2 ${
            transitions ? 'bg-accent-primary/20' : 'bg-raised'
          }`}
        >
          <Text className="text-sm font-semibold text-text-primary">
            {transitions
              ? t('splitClock.transitionsOn', {
                  defaultValue: 'Transitions on',
                })
              : t('splitClock.transitionsOff', {
                  defaultValue: 'Transitions off',
                })}
          </Text>
        </Pressable>
      </View>

      {summary.splits.length > 0 && (
        <View className="mt-3">
          {summary.splits.map((split) => (
            <View
              key={split.index}
              className="flex-row items-center justify-between py-1"
            >
              <Text
                className="flex-1 text-sm text-text-secondary"
                numberOfLines={1}
              >
                {split.index + 1}. {split.name}
              </Text>
              {([-EDIT_STEP_SEC, EDIT_STEP_SEC] as const).map((delta) => (
                <Pressable
                  key={delta}
                  accessibilityRole="button"
                  accessibilityLabel={
                    delta < 0
                      ? t('splitClock.shorten', {
                          defaultValue: 'Shorten {{name}} by 5 seconds',
                          name: split.name,
                        })
                      : t('splitClock.lengthen', {
                          defaultValue: 'Lengthen {{name}} by 5 seconds',
                          name: split.name,
                        })
                  }
                  onPress={() => adjustSplit(split.index, delta)}
                  hitSlop={4}
                  className="bg-raised rounded-md px-2 py-1 ml-1 active:opacity-70"
                >
                  <Text className="text-xs font-bold text-text-muted">
                    {delta < 0 ? '−5' : '+5'}
                  </Text>
                </Pressable>
              ))}
              <Text className="w-16 text-right text-sm font-semibold text-text-primary font-mono">
                {formatRaceTime(split.seconds)}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
