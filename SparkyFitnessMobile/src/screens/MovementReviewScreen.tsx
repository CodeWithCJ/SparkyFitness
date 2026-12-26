import { formatLocalizedNumber } from '../localization/i18n';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import { VideoView, useVideoPlayer, type VideoPlayer } from 'expo-video';
import { useCSSVariable } from 'uniwind';
import Toast from 'react-native-toast-message';
import {
  REP_EXERCISE_DEFAULTS,
  addMark,
  analyzeRecording,
  buildBodyPose,
  buildCameraGuide,
  removeMark,
  restingBodyPose,
  type BodyPose,
  type BodySide,
  type CameraView,
  type RepJoint,
} from '@workspace/shared';

import BodyFigure3D from '../components/repCounting/BodyFigure3D';
import PoseOverlay from '../components/repCounting/PoseOverlay';
import SegmentedControl from '../components/SegmentedControl';
import Button from '../components/ui/Button';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useMovementGuideMutations } from '../hooks/useMovementGuides';
import {
  heldRecording,
  holdRecording,
  subscribeRecording,
} from '../services/repRecordingHolder';
import { addLog } from '../services/LogService';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'MovementReview'>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TICK_MS = 66;

// The player is a native object that is driven by setting its properties.
function playVideo(player: VideoPlayer, rate: number) {
  player.playbackRate = rate;
  player.play();
}

function seekVideo(player: VideoPlayer, timeMs: number) {
  player.currentTime = timeMs / 1000;
}

export default function MovementReviewScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { exerciseId } = route.params;
  const recording = useSyncExternalStore(subscribeRecording, heldRecording);
  const defaults = REP_EXERCISE_DEFAULTS[recording?.exercise ?? 'squat'];
  const [accent, warning, text] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-warning',
    '--color-text-primary',
  ]) as string[];

  const [joint, setJoint] = useState<RepJoint>(defaults.joint);
  const [side, setSide] = useState<BodySide | 'clearer'>('clearer');
  const [view, setView] = useState<CameraView>(defaults.view);
  const analysis = useMemo(
    () =>
      analyzeRecording(recording?.frames ?? [], {
        ...defaults,
        joint,
        side,
        aspectRatio: recording?.aspectRatio,
      }),
    [recording, defaults, joint, side]
  );
  const [edited, setEdited] = useState<number[] | null>(null);
  const marks = edited ?? analysis.marksMs;
  const [trueCount, setTrueCount] = useState<number | null>(null);
  const count =
    trueCount ?? recording?.confirmedReps ?? analysis.marksMs.length;

  // Every frame's figure is built once, so scrubbing backwards is smooth too.
  const poses = useMemo(() => {
    const built: { timeMs: number; pose: BodyPose }[] = [];
    for (const frame of recording?.frames ?? []) {
      const pose = buildBodyPose(frame, built.at(-1)?.pose ?? null);
      built.push({ timeMs: frame.timeMs, pose: pose ?? restingBodyPose() });
    }
    return built;
  }, [recording]);

  const start = poses[0]?.timeMs ?? 0;
  const end = poses.at(-1)?.timeMs ?? 0;
  const length = Math.max(end - start, 1);
  const [playhead, setPlayhead] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [slow, setSlow] = useState(false);

  // Only a picked video can be watched back: camera sets are never recorded.
  const videoUri = recording?.videoUri ?? null;
  const player = useVideoPlayer(videoUri, (created) => {
    created.muted = true;
  });

  // With a video it keeps the time, so the figure and the graph follow it.
  useEffect(() => {
    if (!playing) return;
    if (videoUri) {
      playVideo(player, slow ? 0.5 : 1);
    }
    const timer = setInterval(() => {
      if (!videoUri) {
        setPlayhead((now) => {
          const next = now + TICK_MS * (slow ? 0.5 : 1);
          return next > end ? start : next;
        });
        return;
      }
      const now = player.currentTime * 1000;
      if (now >= end) {
        seekVideo(player, start);
        player.play();
      }
      setPlayhead(now >= end ? start : now);
    }, TICK_MS);
    return () => {
      clearInterval(timer);
      if (videoUri) player.pause();
    };
  }, [playing, slow, start, end, player, videoUri]);

  const seek = (timeMs: number) => {
    const next = Math.min(Math.max(timeMs, start), end);
    setPlayhead(next);
    if (videoUri) seekVideo(player, next);
  };

  const current =
    poses.find((p) => p.timeMs >= playhead)?.pose ?? restingBodyPose();

  const graphWidth = width - 32;
  const graphHeight = 56;
  const panelHeight = 260;
  const panelWidth = videoUri ? (graphWidth - 8) / 2 : graphWidth;
  // Where the picture sits inside its panel, so the dots land on the body.
  const aspect = recording?.aspectRatio ?? 0.5625;
  const pictureWidth = Math.min(panelWidth, panelHeight * aspect);
  const pictureHeight = pictureWidth / aspect;
  const currentFrame = recording?.frames.find((f) => f.timeMs >= playhead);
  const x = (timeMs: number) => ((timeMs - start) / length) * graphWidth;
  const path = analysis.graph
    .map(
      (point, i) =>
        `${i === 0 ? 'M' : 'L'}${x(point.timeMs).toFixed(1)} ${(
          graphHeight -
          4 -
          point.value * (graphHeight - 8)
        ).toFixed(1)}`
    )
    .join('');

  const { save } = useMovementGuideMutations();
  const canSave = !!exerciseId && UUID.test(exerciseId);

  const onSave = async () => {
    const result = buildCameraGuide(recording?.frames ?? [], marks, {
      ...defaults,
      joint,
      view,
      side,
      aspectRatio: recording?.aspectRatio,
    });
    if (!result.ok) {
      Toast.show({
        type: 'error',
        text1:
          result.problem === 'too_few_reps'
            ? t('repCounting.review.tooFew', {
                defaultValue: 'At least 5 clear reps are needed',
              })
            : t('repCounting.review.tooSmall', {
                defaultValue: 'That joint barely moved',
              }),
      });
      return;
    }
    // Leaving and coming back keeps the number the person confirmed.
    if (recording) holdRecording({ ...recording, confirmedReps: count });
    try {
      const outcome = await save.mutateAsync({
        exercise_id: exerciseId as string,
        source: 'camera',
        view,
        guide: result.guide,
      });
      if (outcome === 'kept') {
        Toast.show({
          type: 'info',
          text1: t('repCounting.review.savedOffline', {
            defaultValue: 'Saved on this phone',
          }),
          text2: t('repCounting.review.uploadsLater', {
            defaultValue: 'It uploads when your server can be reached.',
          }),
        });
      }
      navigation.goBack();
    } catch (error) {
      addLog(`Saving a movement guide failed: ${String(error)}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('repCounting.review.saveFailed', {
          defaultValue: 'Could not save. Try again.',
        }),
      });
    }
  };

  const header = useScreenHeader({
    title: t('repCounting.review.title', { defaultValue: 'Review movement' }),
    left: { kind: 'back' },
  });

  const stepper = (
    label: string,
    value: number,
    onChange: (next: number) => void
  ) => (
    <View className="flex-row items-center justify-between">
      <Text className="text-text-primary font-semibold">{label}</Text>
      <View className="flex-row items-center gap-3">
        <Button
          variant="secondary"
          className="w-11 h-11"
          accessibilityLabel={t('repCounting.confirm.less', {
            defaultValue: 'One rep less',
          })}
          onPress={() => onChange(Math.max(1, value - 1))}
        >
          −
        </Button>
        <Text className="text-text-primary text-2xl font-bold">{value}</Text>
        <Button
          variant="secondary"
          className="w-11 h-11"
          accessibilityLabel={t('repCounting.confirm.more', {
            defaultValue: 'One rep more',
          })}
          onPress={() => onChange(value + 1)}
        >
          +
        </Button>
      </View>
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          gap: 12,
          paddingBottom: insets.bottom + 24,
        }}
      >
        <View className="flex-row gap-2">
          {videoUri ? (
            <View
              className="bg-raised rounded-2xl overflow-hidden items-center justify-center"
              style={{ width: panelWidth, height: panelHeight }}
              accessible
              accessibilityLabel={t('repCounting.review.yourVideo', {
                defaultValue: 'Your video',
              })}
            >
              <View style={{ width: pictureWidth, height: pictureHeight }}>
                <VideoView
                  player={player}
                  style={{ width: pictureWidth, height: pictureHeight }}
                  contentFit="contain"
                  nativeControls={false}
                />
                <View className="absolute top-0 left-0">
                  <PoseOverlay
                    landmarks={currentFrame?.landmarks ?? []}
                    joint={joint}
                    width={pictureWidth}
                    height={pictureHeight}
                  />
                </View>
              </View>
            </View>
          ) : null}
          <View className="bg-raised rounded-2xl overflow-hidden">
            <BodyFigure3D
              pose={current}
              joint={joint}
              width={panelWidth}
              height={panelHeight}
              label={t('repCounting.review.figure', {
                defaultValue:
                  '3D figure repeating your movement. Drag to turn.',
              })}
            />
          </View>
        </View>
        <Text className="text-text-secondary text-sm px-1">
          {t('repCounting.review.approximate', {
            defaultValue: 'Approximate movement · drag to turn',
          })}
        </Text>

        <View className="flex-row gap-3">
          <Button
            variant="primary"
            className="px-6 py-2"
            onPress={() => setPlaying((p) => !p)}
          >
            {playing
              ? t('repCounting.review.pause', { defaultValue: 'Pause' })
              : t('repCounting.review.play', { defaultValue: 'Play' })}
          </Button>
          <Button
            variant="secondary"
            className="px-5 py-2"
            onPress={() => setSlow((s) => !s)}
          >
            {`${formatLocalizedNumber(slow ? 0.5 : 1)}×`}
          </Button>
        </View>

        <View
          onStartShouldSetResponder={() => true}
          onResponderGrant={(e) =>
            seek(start + (e.nativeEvent.locationX / graphWidth) * length)
          }
          onResponderMove={(e) =>
            seek(start + (e.nativeEvent.locationX / graphWidth) * length)
          }
        >
          <Svg width={graphWidth} height={graphHeight} pointerEvents="none">
            {analysis.unclear.map((range) => (
              <Rect
                key={range.fromMs}
                x={x(range.fromMs)}
                y={0}
                width={x(range.toMs) - x(range.fromMs)}
                height={graphHeight}
                fill={warning}
                opacity={0.18}
              />
            ))}
            <Path d={path} stroke={accent} strokeWidth={2} fill="none" />
            {marks.map((mark) => (
              <Line
                key={mark}
                x1={x(mark)}
                y1={graphHeight - 14}
                x2={x(mark)}
                y2={graphHeight}
                stroke={accent}
                strokeWidth={5}
              />
            ))}
            <Line
              x1={x(playhead)}
              y1={0}
              x2={x(playhead)}
              y2={graphHeight}
              stroke={text}
              strokeWidth={2}
            />
          </Svg>
        </View>

        <View className="flex-row gap-3">
          <Button
            variant="secondary"
            className="flex-1 py-3"
            onPress={() => setEdited(addMark(marks, playhead))}
          >
            {t('repCounting.review.add', { defaultValue: 'Add rep' })}
          </Button>
          <Button
            variant="secondary"
            className="flex-1 py-3"
            onPress={() => setEdited(removeMark(marks, playhead))}
          >
            {t('repCounting.review.remove', { defaultValue: 'Remove rep' })}
          </Button>
        </View>

        <SegmentedControl<RepJoint>
          segments={[
            {
              key: 'knee',
              label: t('repCounting.joint.knee', { defaultValue: 'Knee' }),
            },
            {
              key: 'hip',
              label: t('repCounting.joint.hip', { defaultValue: 'Hip' }),
            },
            {
              key: 'elbow',
              label: t('repCounting.joint.elbow', { defaultValue: 'Elbow' }),
            },
            {
              key: 'shoulder',
              label: t('repCounting.joint.shoulder', {
                defaultValue: 'Shoulder',
              }),
            },
          ]}
          activeKey={joint}
          onSelect={(key) => {
            setJoint(key);
            setEdited(null);
          }}
        />
        <SegmentedControl<BodySide | 'clearer'>
          segments={[
            {
              key: 'clearer',
              label: t('repCounting.side.clearer', {
                defaultValue: 'Clearer side',
              }),
            },
            {
              key: 'left',
              label: t('repCounting.side.left', { defaultValue: 'Left' }),
            },
            {
              key: 'right',
              label: t('repCounting.side.right', { defaultValue: 'Right' }),
            },
          ]}
          activeKey={side}
          onSelect={setSide}
        />
        <SegmentedControl<CameraView>
          segments={[
            {
              key: 'front',
              label: t('repCounting.view.front', { defaultValue: 'Front' }),
            },
            {
              key: 'diagonal',
              label: t('repCounting.view.diagonal', {
                defaultValue: 'Diagonal',
              }),
            },
            {
              key: 'side',
              label: t('repCounting.view.side', { defaultValue: 'Side' }),
            },
          ]}
          activeKey={view}
          onSelect={setView}
        />

        {stepper(
          t('repCounting.review.trueCount', { defaultValue: 'Reps you did' }),
          count,
          setTrueCount
        )}
        <Text
          className={
            marks.length === count ? 'text-text-success' : 'text-text-warning'
          }
        >
          {marks.length === count
            ? t('repCounting.review.match', {
                defaultValue: 'The marks match your count.',
              })
            : t('repCounting.review.mismatch', {
                defaultValue:
                  'You did {{done}} but {{marked}} are marked. Add or remove marks.',
                done: count,
                marked: marks.length,
              })}
        </Text>
        <Button
          variant="primary"
          className="py-3"
          disabled={!canSave || marks.length !== count || save.isPending}
          onPress={() => void onSave()}
        >
          {t('repCounting.review.save', { defaultValue: 'Save as my guide' })}
        </Button>
      </ScrollView>
    </View>
  );
}
