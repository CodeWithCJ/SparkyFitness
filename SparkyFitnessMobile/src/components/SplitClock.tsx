import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { formatRaceTime, summarizeSessionSplits } from '@workspace/shared';
import { useClockTick } from '../hooks/useClockTick';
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

  const origin = splitOriginMs({ intervalPhases, startedAt });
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
