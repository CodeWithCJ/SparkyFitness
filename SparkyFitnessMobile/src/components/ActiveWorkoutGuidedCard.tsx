import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import type { GuidedSetTarget } from '@workspace/shared';
import Icon from './Icon';
import FocusTimerRing from './FocusTimerRing';
import SafeImage from './SafeImage';
import type { GetImageSource } from '../hooks/useExerciseImageSource';
import {
  useGuidedWorkout,
  type GuidedSetView,
} from '../hooks/useGuidedWorkout';
import { useImageSlideshow } from '../hooks/useImageSlideshow';
import { withAlpha } from '../utils/colors';
import { formatRestCountdown } from '../utils/workoutSession';
import {
  setGuidedSpeechMuted,
  useGuidedCaption,
  useGuidedSpeechMuted,
} from '../services/speech';

interface Props {
  getImageSource: GetImageSource;
  onCompleteSet: (setId: string) => void;
}

/** Library exercise photos are landscape, roughly 3:2. */
const IMAGE_ASPECT_RATIO = 3 / 2;
/** The hold timer's dial, the same one the standard hold uses, a bit smaller. */
const RING_SIZE = 176;

/**
 * Guided mode (#1507) for standard workouts: one set at a time with the
 * exercise image (captioned with what is being said) and a DONE — NEXT button
 * for rep-based sets (a hold with no planned time shows a stopwatch instead).
 * Rest controls are the focus view's bottom rest card, not this card's. Pause
 * freezes the session; Replay reads the set and its instructions again; the
 * speaker mutes the voice for this workout while the captions carry on. Sits above the normal set list, which stays editable.
 * Mounted only while the guided-workout preference is on.
 */
export default function ActiveWorkoutGuidedCard({
  getImageSource,
  onCompleteSet,
}: Props) {
  const { t } = useTranslation();
  const { height: windowHeight } = useWindowDimensions();
  const [textMuted, textPrimary, restColor, holdColor, holdText] =
    useCSSVariable([
      '--color-text-muted',
      '--color-text-primary',
      '--color-rest',
      '--color-hold',
      '--color-hold-text',
    ]) as [string, string, string, string, string];
  const { phase, finish, paused, pause, resume, replay } =
    useGuidedWorkout(onCompleteSet);
  const muted = useGuidedSpeechMuted();
  const caption = useGuidedCaption();
  const phaseSet =
    phase.kind === 'done'
      ? null
      : phase.kind === 'rest'
        ? phase.next
        : phase.set;
  const images = phaseSet?.images ?? [];
  const imageIndex = useImageSlideshow(images.length);

  const describeTarget = (target: GuidedSetTarget): string | null => {
    if (target.kind === 'reps') {
      return t('guidedWorkout.card.targetReps', {
        defaultValue: '{{count}} reps',
        count: target.reps,
      });
    }
    if (target.kind === 'time') {
      return t('guidedWorkout.card.targetSeconds', {
        defaultValue: '{{count}} seconds',
        count: target.seconds,
      });
    }
    return null;
  };

  if (phase.kind === 'done') {
    return (
      <View className="bg-surface rounded-2xl p-4 mb-3 border border-border/40 items-center">
        <Icon name="checkmark" size={28} color={textMuted} />
        <Text className="text-base font-semibold text-text-primary mt-2">
          {t('guidedWorkout.card.done', {
            defaultValue: 'All sets done. End the workout to save it.',
          })}
        </Text>
      </View>
    );
  }

  const set: GuidedSetView | null = phaseSet;

  let label: string;
  if (phase.kind === 'starting' || phase.kind === 'getReady') {
    label = t('guidedWorkout.card.getReady', { defaultValue: 'Get ready' });
  } else if (phase.kind === 'rest') {
    label = t('guidedWorkout.card.rest', { defaultValue: 'Rest' });
  } else {
    label = t('guidedWorkout.card.setOfTotal', {
      defaultValue: 'Set {{current}} of {{total}}',
      current: phase.set.setNumber,
      total: phase.set.totalSets,
    });
  }
  if (paused) {
    label = t('guidedWorkout.card.paused', { defaultValue: 'Paused' });
  }

  const target = set ? describeTarget(set.target) : null;
  const image = images[imageIndex];
  const imageSource = image ? getImageSource(image) : null;
  const captionBand =
    caption != null ? (
      <Text
        testID="guided-caption"
        accessibilityLiveRegion="polite"
        className="text-sm font-medium text-white text-center"
        numberOfLines={3}
      >
        {caption}
      </Text>
    ) : null;

  return (
    <View
      testID="guided-workout-card"
      className="bg-surface rounded-2xl p-3 mb-3 border border-border/40"
    >
      <View className="flex-row items-center justify-between mb-2 gap-2">
        <View className="bg-accent-primary/15 px-2 py-0.5 rounded-md">
          <Text className="text-xs font-bold text-accent-primary tracking-wide">
            {t('guidedWorkout.card.badge', { defaultValue: 'GUIDED' })}
          </Text>
        </View>
        <Text
          className="flex-1 text-sm font-medium text-text-secondary"
          numberOfLines={1}
        >
          {label}
        </Text>
        <Pressable
          onPress={replay}
          disabled={paused}
          accessibilityRole="button"
          accessibilityLabel={t('guidedWorkout.card.replay', {
            defaultValue: 'Replay instructions',
          })}
          hitSlop={8}
          className={`w-9 h-9 rounded-full bg-raised items-center justify-center active:opacity-70 ${
            paused ? 'opacity-40' : ''
          }`}
        >
          <Icon name="replay" size={17} color={textPrimary} />
        </Pressable>
        <Pressable
          onPress={() => setGuidedSpeechMuted(!muted)}
          accessibilityRole="button"
          accessibilityLabel={
            muted
              ? t('guidedWorkout.card.unmute', { defaultValue: 'Unmute voice' })
              : t('guidedWorkout.card.mute', { defaultValue: 'Mute voice' })
          }
          hitSlop={8}
          className="w-9 h-9 rounded-full bg-raised items-center justify-center active:opacity-70"
        >
          <Icon
            name={muted ? 'volume-off' : 'volume-on'}
            size={18}
            color={muted ? textMuted : textPrimary}
          />
        </Pressable>
        <Pressable
          onPress={paused ? resume : pause}
          accessibilityRole="button"
          accessibilityLabel={
            paused
              ? t('guidedWorkout.card.resume', { defaultValue: 'Resume' })
              : t('guidedWorkout.card.pause', { defaultValue: 'Pause' })
          }
          hitSlop={8}
          className={`w-9 h-9 rounded-full items-center justify-center active:opacity-70 ${
            paused ? 'bg-accent-primary' : 'bg-raised'
          }`}
        >
          <Icon
            name={paused ? 'play' : 'pause'}
            size={16}
            color={paused ? '#ffffff' : textPrimary}
          />
        </Pressable>
      </View>

      {imageSource != null ? (
        <View
          className="w-full rounded-xl overflow-hidden bg-raised"
          // Never more than half of a short (landscape) window, so the set and
          // its timer stay near.
          style={{
            aspectRatio: IMAGE_ASPECT_RATIO,
            maxWidth: windowHeight * 0.5 * IMAGE_ASPECT_RATIO,
            alignSelf: 'center',
          }}
        >
          <SafeImage
            source={imageSource}
            style={{ width: '100%', height: '100%' }}
            contentFit="contain"
            // The demo is the point here (the issue asks for the exercise GIF).
            autoplay
            fallback={null}
          />
          {captionBand != null && (
            <View className="absolute left-0 right-0 bottom-0 bg-black/60 px-3 py-2">
              {captionBand}
            </View>
          )}
        </View>
      ) : (
        captionBand != null && (
          <View className="rounded-xl bg-black/70 px-3 py-2">
            {captionBand}
          </View>
        )
      )}

      {set != null && (
        <View className="items-center mt-2">
          {phase.kind === 'rest' && (
            <Text
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: restColor }}
            >
              {t('guidedWorkout.card.nextUp', { defaultValue: 'Next up' })}
            </Text>
          )}
          <Text
            className="text-xl font-bold text-text-primary text-center"
            numberOfLines={2}
          >
            {set.exerciseName}
          </Text>
          {target != null && (
            <Text className="text-base text-text-secondary">{target}</Text>
          )}
          {target != null && set.fromHistory && (
            <Text
              testID="guided-from-history"
              className="text-xs text-text-muted text-center"
            >
              {t('guidedWorkout.card.fromHistory', {
                defaultValue:
                  'From your last workout. Plan values need "Use planned values as placeholders" in Workout settings.',
              })}
            </Text>
          )}
        </View>
      )}

      {(phase.kind === 'timed' || phase.kind === 'stopwatch') && (
        <View className="items-center mt-3">
          <FocusTimerRing
            size={RING_SIZE}
            strokeWidth={12}
            progress={
              phase.kind === 'timed'
                ? phase.overtimeSec > 0
                  ? 1
                  : phase.totalSec > 0
                    ? phase.remainingSec / phase.totalSec
                    : 0
                : 1
            }
            color={holdColor}
            trackColor={withAlpha(holdColor, 0.22)}
          >
            <Text
              testID={
                phase.kind === 'timed' ? 'guided-countdown' : 'guided-stopwatch'
              }
              accessibilityRole="timer"
              className="text-5xl font-bold"
              style={{ color: holdText, fontVariant: ['tabular-nums'] }}
            >
              {phase.kind === 'stopwatch'
                ? formatRestCountdown(phase.elapsedSec * 1000)
                : phase.overtimeSec > 0
                  ? `+${formatRestCountdown(phase.overtimeSec * 1000)}`
                  : formatRestCountdown(phase.remainingSec * 1000)}
            </Text>
            <Text className="text-sm text-text-secondary">
              {phase.kind === 'stopwatch'
                ? t('activeWorkout.focus.hold.stopwatch', {
                    defaultValue: 'stopwatch',
                  })
                : phase.overtimeSec > 0
                  ? t('activeWorkout.focus.hold.held', {
                      defaultValue: 'held',
                    })
                  : t('activeWorkout.focus.hold.left', {
                      defaultValue: 'left',
                    })}
            </Text>
          </FocusTimerRing>
        </View>
      )}

      {(phase.kind === 'reps' ||
        phase.kind === 'stopwatch' ||
        (phase.kind === 'timed' && phase.set.hold)) && (
        <>
          <Text className="text-sm text-text-secondary text-center mt-3">
            {phase.kind === 'reps' && phase.set.target.kind === 'reps'
              ? t('guidedWorkout.card.doneHintReps', {
                  defaultValue: "Tap when you've done {{count}} reps",
                  count: phase.set.target.reps,
                })
              : t('guidedWorkout.card.doneHint', {
                  defaultValue: "Tap when you're done",
                })}
          </Text>
          <Pressable
            onPress={finish}
            accessibilityRole="button"
            accessibilityLabel={t('guidedWorkout.card.doneNext', {
              defaultValue: 'DONE — NEXT',
            })}
            className="mt-2 bg-accent-primary rounded-2xl py-4 items-center active:opacity-80"
          >
            <Text className="text-xl font-black text-white tracking-wider">
              {t('guidedWorkout.card.doneNext', {
                defaultValue: 'DONE — NEXT',
              })}
            </Text>
          </Pressable>
        </>
      )}
    </View>
  );
}
