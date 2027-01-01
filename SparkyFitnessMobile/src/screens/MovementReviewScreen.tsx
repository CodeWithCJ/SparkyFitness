import { formatLocalizedNumber } from '../localization/i18n';
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { VideoView, useVideoPlayer, type VideoPlayer } from 'expo-video';
import { useCSSVariable } from 'uniwind';
import Toast from 'react-native-toast-message';
import {
  addMark,
  analyzeRecording,
  MIN_GUIDE_REPS,
  buildCameraGuide,
  createFormReplay,
  type FormReadingsSnapshot,
  isWideStanceExercise,
  mergeCameraGuides,
  removeMark,
  splitByView,
  summarizeCameraGuide,
  type BodySide,
  type CameraGuide,
  type CameraView,
  type FormReplay,
  type FormReplayConfig,
  type FormSnapshot,
  type MovementGuideListResponse,
  type RepCounterSnapshot,
  type RepJoint,
  resolveRepMovement,
  replayJointReadings,
  onlySide,
  indexAtTime,
} from '@workspace/shared';

import FormHeightGraph, {
  type FormHeightPoint,
} from '../components/repCounting/FormHeightGraph';
import FormSafetyNoticeModal from '../components/repCounting/FormSafetyNoticeModal';
import PoseOverlay from '../components/repCounting/PoseOverlay';
import SegmentedControl from '../components/SegmentedControl';
import Button from '../components/ui/Button';
import { queryClient } from '../hooks/queryClient';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  movementGuidesQueryKey,
  useMovementGuideMutations,
} from '../hooks/useMovementGuides';
import {
  speakFormCue,
  speakFormRepCount,
  stopFormSpeech,
} from '../services/formSpeech';
import { useExerciseMovementType } from '../hooks/useExerciseMovementType';
import {
  heldRecording,
  releaseHeldVideo,
  holdRecording,
  subscribeRecording,
} from '../services/repRecordingHolder';
import { useBodyHeightCm } from '../hooks/useBodyHeightCm';
import { usePreferences } from '../hooks/usePreferences';
import FormReadingsPanel from '../components/repCounting/FormReadingsPanel';
import JointReadingsPanel from '../components/repCounting/JointReadingsPanel';
import { addLog } from '../services/LogService';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import {
  FORM_SAFETY_NOTICE_VERSION,
  getFormCheckLabel,
  getFormCueText,
  getFormPhaseLabels,
  getFormSafetyNoticeCopy,
  getFormViewLabel,
} from '../utils/formFeedbackCopy';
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
  const { exerciseId, mode, existingGuide } = route.params;
  const recording = useSyncExternalStore(subscribeRecording, heldRecording);
  const exerciseName =
    route.params.exerciseName ?? recording?.exerciseName ?? '';
  const movementType = useExerciseMovementType(exerciseId);
  const { formExercise, defaults } = resolveRepMovement(
    exerciseName,
    movementType
  );
  const safetyCopy = getFormSafetyNoticeCopy(t);
  const formDisabledChecksByExercise = useAppPreferencesStore(
    (s) => s.formDisabledChecksByExercise
  );
  const formDepthGoalByExercise = useAppPreferencesStore(
    (s) => s.formDepthGoalByExercise
  );
  const formSafetyNoticeVersion = useAppPreferencesStore(
    (s) => s.formSafetyNoticeVersion
  );
  const setFormSafetyNoticeVersion = useAppPreferencesStore(
    (s) => s.setFormSafetyNoticeVersion
  );
  const setFormCuesEnabled = useAppPreferencesStore(
    (s) => s.setFormCuesEnabled
  );
  const accent = useCSSVariable('--color-accent-primary') as string;

  const angleParts = useMemo(
    () =>
      splitByView(recording?.frames ?? [], recording?.aspectRatio ?? 0.5625),
    [recording]
  );
  const initialView: CameraView =
    (existingGuide?.view && existingGuide.view !== 'wrist'
      ? existingGuide.view
      : undefined) ??
    angleParts[0]?.suggestedView ??
    defaults.view;

  // Until one is picked, follow the movement, which may still be loading.
  const [pickedJoint, setJoint] = useState<RepJoint | null>(
    existingGuide?.guide.kind === 'camera' ? existingGuide.guide.joint : null
  );
  const joint = pickedJoint ?? defaults.joint;
  const [side, setSide] = useState<BodySide | 'clearer'>('clearer');
  const [view, setView] = useState<CameraView>(initialView);
  const [slowMotion, setSlowMotion] = useState(false);
  const [playAsLive, setPlayAsLive] = useState(false);
  const [safetyModalOpen, setSafetyModalOpen] = useState(false);
  const [selectedPartIdx, setSelectedPartIdx] = useState(0);
  const [savedNote, setSavedNote] = useState<{
    view: CameraView;
    nextIdx: number;
  } | null>(null);
  const [savedViews, setSavedViews] = useState<CameraView[]>([]);
  const activePart =
    angleParts.length > 1
      ? (angleParts[selectedPartIdx] ?? angleParts[0])
      : undefined;
  const activeFrames = useMemo(
    () =>
      activePart
        ? (recording?.frames ?? []).filter(
            (f) =>
              f.timeMs >= activePart.startMs && f.timeMs <= activePart.endMs
          )
        : (recording?.frames ?? []),
    [recording, activePart]
  );

  const analysis = useMemo(
    () =>
      analyzeRecording(activeFrames, {
        ...defaults,
        joint,
        side,
        aspectRatio: recording?.aspectRatio,
      }),
    [activeFrames, defaults, joint, side, recording?.aspectRatio]
  );
  const [edited, setEdited] = useState<number[] | null>(null);
  const marks = edited ?? analysis.marksMs;
  const [trueCount, setTrueCount] = useState<number | null>(null);
  const count =
    trueCount ?? recording?.confirmedReps ?? analysis.marksMs.length;

  const start = activeFrames[0]?.timeMs ?? 0;
  const end = activeFrames.at(-1)?.timeMs ?? 0;
  const length = Math.max(end - start, 1);
  const [playhead, setPlayhead] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [slow, setSlow] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const [livePlayback, setLivePlayback] = useState<{
    cSnap: RepCounterSnapshot | null;
    fSnap: FormSnapshot | null;
    points: FormHeightPoint[];
    /** Every point of the set, for the graph. */
    whole: FormHeightPoint[];
    readings: FormReadingsSnapshot | null;
  }>({ cSnap: null, fSnap: null, points: [], whole: [], readings: null });
  const heightCm = useBodyHeightCm();
  const { preferences } = usePreferences();
  const lengthUnit =
    preferences?.default_measurement_unit === 'inches' ? 'inches' : 'cm';
  const liveCounterSnap = livePlayback.cSnap;
  const liveFormSnap = livePlayback.fSnap;

  const replayRef = useRef<FormReplay | null>(null);
  const wholeRef = useRef<{ key: string; points: FormHeightPoint[] } | null>(
    null
  );

  const cachedList = exerciseId
    ? queryClient.getQueryData<MovementGuideListResponse>(
        movementGuidesQueryKey
      )
    : undefined;
  // The saved list first: the route's copy is stale once something was saved.
  const matchedGuide =
    cachedList?.guides.find(
      (g) =>
        g.exercise_id === exerciseId && g.source === 'camera' && g.view === view
    ) ?? (existingGuide?.view === view ? existingGuide : undefined);
  const sideFrames = useMemo(
    () => onlySide(activeFrames, joint, side),
    [activeFrames, joint, side]
  );
  const sideRule = side === 'clearer' ? defaults.sideRule : 'together';
  const simKey = `${activeFrames.length}:${activeFrames[0]?.timeMs ?? 0}:${view}:${joint}:${side}:${slowMotion}:${matchedGuide?.id ?? ''}:${matchedGuide?.updated_at ?? ''}:${heightCm ?? ''}`;

  const getReplayConfig = (): FormReplayConfig => {
    const savedForm =
      matchedGuide?.guide.kind === 'camera'
        ? matchedGuide.guide.form
        : undefined;
    return {
      key: simKey,
      frames: sideFrames,
      heightCm,
      counterOptions: {
        ...defaults,
        sideRule,
        joint,
        aspectRatio: recording?.aspectRatio ?? 0.5625,
      },
      engineOptions: formExercise
        ? {
            exercise: formExercise,
            view,
            aspectRatio: recording?.aspectRatio ?? 0.5625,
            references: savedForm
              ? [{ source: 'guide', value: savedForm }]
              : undefined,
            disabledChecks: formDisabledChecksByExercise[formExercise],
            depthGoal: formDepthGoalByExercise[formExercise],
            wideStance: isWideStanceExercise(exerciseName),
          }
        : null,
    };
  };

  const stepSimTo = (targetMs: number, speak: boolean) => {
    const cfg = getReplayConfig();
    if (!replayRef.current) {
      replayRef.current = createFormReplay(cfg);
    }
    // The whole set's graph is worked out once for each setting.
    if (wholeRef.current?.key !== cfg.key) {
      wholeRef.current = {
        key: cfg.key,
        points: createFormReplay(cfg).stepTo(Number.POSITIVE_INFINITY).points,
      };
    }
    const step = replayRef.current.stepTo(targetMs, cfg);
    if (speak) {
      for (const ev of step.newEvents) {
        if (ev.type === 'cue') {
          speakFormCue(getFormCueText(ev.id, t), Date.now(), false);
        } else {
          speakFormRepCount(ev.count, false);
        }
      }
    }
    if (step.advanced || step.reset) {
      setLivePlayback({
        cSnap: step.cSnap,
        fSnap: step.form,
        points: step.points,
        whole: wholeRef.current.points,
        readings: step.readings,
      });
    }
  };

  // A picked video, or a camera set the person chose to record.
  const videoUri = recording?.videoUri ?? null;
  const player = useVideoPlayer(videoUri, (created) => {
    created.muted = true;
  });

  // An effect event, so a new frame does not stop and restart the video.
  const followVideo = useEffectEvent(() => {
    const now = player.currentTime * 1000;
    const clamped = now >= end ? start : now;
    if (now >= end) {
      seekVideo(player, start);
      player.play();
    }
    setPlayhead(clamped);
    if (playAsLive) stepSimTo(clamped, true);
  });

  // With a video it keeps the time, so the dots and the graph follow it.
  useEffect(() => {
    if (!playing || !videoUri) return;
    playVideo(player, slow ? 0.5 : 1);
    const timer = setInterval(() => followVideo(), TICK_MS);
    return () => {
      clearInterval(timer);
      player.pause();
    };
  }, [playing, slow, player, videoUri]);

  useEffect(() => () => stopFormSpeech(), []);
  // A camera set's video was handed to this screen, so it goes when it closes.
  useEffect(
    () => () => {
      if (heldRecording()?.videoUri?.includes('pose-set-')) releaseHeldVideo();
    },
    []
  );

  useEffect(() => {
    if (!playAsLive) return;
    stepSimTo(playhead, false);
    // Re-simulate immediately when view, joint, side, slowMotion, part, or guide changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simKey, playAsLive]);

  const seek = (timeMs: number) => {
    const next = Math.min(Math.max(timeMs, start), end);
    setPlayhead(next);
    if (videoUri) seekVideo(player, next);
    if (playAsLive) stepSimTo(next, false);
  };

  const startLive = () => {
    seek(start);
    setPlayAsLive(true);
    replayRef.current?.reset(getReplayConfig());
    setPlaying(true);
  };

  const graphWidth = width - 32;
  const maxPanelHeight = 360;
  const panelWidth = graphWidth;
  // Where the picture sits inside its panel, so the dots land on the body.
  const aspect = recording?.aspectRatio ?? 0.5625;
  const pictureWidth = Math.min(panelWidth, maxPanelHeight * aspect);
  const pictureHeight = pictureWidth / aspect;
  // No taller than the picture, so a wide video leaves no blank space.
  const panelHeight = pictureHeight;
  const currentFrame = recording?.frames.find((f) => f.timeMs >= playhead);
  // Movements without written checks show their joint angles as it plays.
  const jointReplay = useMemo(
    () =>
      formExercise
        ? null
        : replayJointReadings(
            sideFrames,
            {
              ...defaults,
              sideRule,
              joint,
              aspectRatio: recording?.aspectRatio ?? 0.5625,
            },
            view,
            edited
          ),
    [
      formExercise,
      sideFrames,
      defaults,
      sideRule,
      joint,
      recording,
      view,
      edited,
    ]
  );
  const jointIndex = jointReplay
    ? indexAtTime(jointReplay.snapshots, playhead)
    : -1;
  const jointNow = jointReplay?.snapshots[jointIndex] ?? null;
  // One graph for the whole set: the movement, its speed and the rep marks.
  const speeds = jointReplay?.points ?? (playAsLive ? livePlayback.whole : []);
  const graphPoints = analysis.graph.map((point) => ({
    timeMs: point.timeMs,
    height: point.value,
    speed: speeds[indexAtTime(speeds, point.timeMs)]?.speed ?? null,
  }));
  const seekToTouch = (locationX: number) =>
    seek(start + (locationX / graphWidth) * length);

  const { save } = useMovementGuideMutations();
  const canSave = !!exerciseId && UUID.test(exerciseId);

  const commitGuide = async (guideToSave: CameraGuide) => {
    // Leaving and coming back keeps the number the person confirmed.
    if (recording) holdRecording({ ...recording, confirmedReps: count });
    try {
      const outcome = await save.mutateAsync({
        exercise_id: exerciseId as string,
        source: 'camera',
        view,
        guide: guideToSave,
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
      } else if (useAppPreferencesStore.getState().formGuideOutdatedBanner) {
        Toast.show({
          type: 'info',
          text1: t('repCounting.guide.serverOutdated', {
            defaultValue:
              'Saved for counting. Update your server to save form checks.',
          }),
        });
      } else if (formExercise && !guideToSave.form) {
        Toast.show({
          type: 'info',
          text1: t('repCounting.guide.savedCountingOnly', {
            defaultValue:
              'Saved for counting. Not enough clear reps for form checks.',
          }),
        });
      }
      // A video with another angle not saved yet stays open, so the same
      // video can save the next part without picking it again.
      const doneViews = [...savedViews, view];
      const nextIdx = angleParts.findIndex(
        (part, idx) =>
          idx !== selectedPartIdx && !doneViews.includes(part.suggestedView)
      );
      if (nextIdx === -1) {
        navigation.goBack();
        return;
      }
      setSavedViews(doneViews);
      setSavedNote({ view, nextIdx });
      if (recording) holdRecording({ ...recording, confirmedReps: null });
      return true;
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

  const partViewLabel = (v: CameraView) =>
    v === 'diagonal'
      ? t('repCounting.view.diagonal', { defaultValue: 'Diagonal' })
      : getFormViewLabel(v, t);

  const selectPart = (idx: number) => {
    const part = angleParts[idx];
    if (!part) return;
    setSelectedPartIdx(idx);
    setView(part.suggestedView);
    setEdited(null);
    setTrueCount(null);
    if (recording?.confirmedReps != null) {
      holdRecording({ ...recording, confirmedReps: null });
    }
    setPlayhead(part.startMs);
    if (videoUri) seekVideo(player, part.startMs);
  };

  const onSave = async () => {
    const result = buildCameraGuide(activeFrames, marks, {
      ...defaults,
      joint,
      view,
      side,
      aspectRatio: recording?.aspectRatio,
      formExercise: formExercise ?? undefined,
      wideStance: isWideStanceExercise(exerciseName),
      slowMotion,
    });
    if (!result.ok) {
      Toast.show({
        type: 'error',
        text1:
          result.problem === 'too_few_reps'
            ? t('repCounting.review.tooFewReps', {
                min: MIN_GUIDE_REPS,
                defaultValue: 'At least {{min}} clear reps are needed',
              })
            : t('repCounting.review.tooSmall', {
                defaultValue: 'That joint barely moved',
              }),
      });
      return;
    }

    // Add reps to the guide saved for the angle being written, which is not
    // always the one "Add reps" was opened from.
    const oldGuide =
      matchedGuide?.guide.kind === 'camera' ? matchedGuide.guide : null;
    if (mode === 'add' && existingGuide) {
      const viewLabel =
        view === 'diagonal'
          ? t('repCounting.view.diagonal', { defaultValue: 'Diagonal' })
          : getFormViewLabel(view, t);
      if (!oldGuide) {
        if (!(await commitGuide(result.guide))) return;
        Toast.show({
          type: 'info',
          text1: t('repCounting.review.savedAsNewAngle', {
            defaultValue: 'Saved as a new {{view}} guide',
            view: viewLabel,
          }),
        });
        return;
      }
      if (oldGuide.joint !== result.guide.joint) {
        Alert.alert(
          t('repCounting.review.jointDiffersTitle', {
            defaultValue: 'Different joint selected',
          }),
          t('repCounting.review.jointDiffersBody', {
            defaultValue:
              'This recording watches a different joint than your saved guide. Replace the old guide instead?',
          }),
          [
            {
              text: t('repCounting.review.replaceExisting', {
                defaultValue: 'Replace',
              }),
              onPress: () => void commitGuide(result.guide),
            },
            {
              text: t('common.cancel', { defaultValue: 'Cancel' }),
              style: 'cancel',
            },
          ]
        );
        return;
      }
      const merged = mergeCameraGuides(oldGuide, result.guide);
      if (merged.depthDiffers) {
        Alert.alert(
          t('repCounting.review.depthDiffersTitle', {
            defaultValue: 'Depth differs from your saved guide',
          }),
          t('repCounting.review.depthDiffersBody', {
            defaultValue:
              'These reps reach a different depth than your existing guide. Add them together or replace the old guide?',
          }),
          [
            {
              text: t('repCounting.review.addToExisting', {
                defaultValue: 'Add reps',
              }),
              onPress: () => void commitGuide(merged.guide),
            },
            {
              text: t('repCounting.review.replaceExisting', {
                defaultValue: 'Replace',
              }),
              onPress: () => void commitGuide(result.guide),
            },
            {
              text: t('common.cancel', { defaultValue: 'Cancel' }),
              style: 'cancel',
            },
          ]
        );
        return;
      }
      await commitGuide(merged.guide);
      return;
    }
    await commitGuide(result.guide);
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
      <FormSafetyNoticeModal
        visible={safetyModalOpen}
        onAcknowledge={() => {
          setFormSafetyNoticeVersion(FORM_SAFETY_NOTICE_VERSION);
          setSafetyModalOpen(false);
          startLive();
        }}
        onDecline={() => {
          setFormCuesEnabled(false);
          setSafetyModalOpen(false);
        }}
      />
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          gap: 12,
          paddingBottom: insets.bottom + 24,
        }}
      >
        {videoUri ? (
          <>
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
                    landmarks={
                      currentFrame
                        ? onlySide([currentFrame], joint, side)[0].landmarks
                        : []
                    }
                    joint={joint}
                    width={pictureWidth}
                    height={pictureHeight}
                    guides={playAsLive && formExercise ? view : undefined}
                    jointGuides={jointNow ? view : undefined}
                    offChecks={
                      playAsLive && liveFormSnap
                        ? liveFormSnap.checks
                            .filter((c) => c.state === 'off')
                            .map((c) => c.id)
                        : undefined
                    }
                  />
                </View>
              </View>
            </View>
            <View className="flex-row flex-wrap gap-2">
              <Button
                variant="secondary"
                className="px-5 py-2"
                onPress={() => setPlaying((p) => !p)}
              >
                {playing
                  ? t('repCounting.review.pause', { defaultValue: 'Pause' })
                  : t('repCounting.review.play', { defaultValue: 'Play' })}
              </Button>
              <Button
                variant="secondary"
                className="px-4 py-2"
                onPress={() => setSlow((s) => !s)}
              >
                {`${formatLocalizedNumber(slow ? 0.5 : 1)}×`}
              </Button>
              {formExercise && (
                <Button
                  variant="primary"
                  className="px-4 py-2"
                  onPress={() => {
                    if (playAsLive) {
                      setPlayAsLive(false);
                      setPlaying(false);
                      stopFormSpeech();
                      return;
                    }
                    if (formSafetyNoticeVersion < FORM_SAFETY_NOTICE_VERSION) {
                      setSafetyModalOpen(true);
                      return;
                    }
                    startLive();
                  }}
                >
                  {playAsLive
                    ? t('repCounting.review.stopLive', {
                        defaultValue: 'Stop live view',
                      })
                    : t('repCounting.review.playAsLive', {
                        defaultValue: 'Play as live',
                      })}
                </Button>
              )}
            </View>
          </>
        ) : null}

        {/* Outside the video: a camera set that was not recorded still needs
            the graph to seek before adding or removing a rep. */}
        <View
          onStartShouldSetResponder={() => true}
          onResponderGrant={(e) => seekToTouch(e.nativeEvent.locationX)}
          onResponderMove={(e) => seekToTouch(e.nativeEvent.locationX)}
        >
          <View pointerEvents="none">
            <FormHeightGraph
              points={graphPoints}
              marks={marks}
              unclear={analysis.unclear}
              cursorMs={playhead}
              width={graphWidth}
              height={72}
              strokeColor={accent}
            />
          </View>
        </View>

        {videoUri ? (
          <>
            {playAsLive && formExercise && liveFormSnap && (
              <View className="bg-raised rounded-2xl p-3 gap-2">
                <View className="flex-row justify-between gap-1">
                  {getFormPhaseLabels(formExercise, t).map((item) => {
                    const active = liveFormSnap.phase === item.key;
                    return (
                      <View
                        key={item.key}
                        className={`flex-1 py-1 rounded-full items-center ${
                          active ? 'bg-accent-fill' : 'bg-background'
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${
                            active ? 'text-on-accent' : 'text-text-secondary'
                          }`}
                        >
                          {item.label}
                        </Text>
                      </View>
                    );
                  })}
                </View>
                <View className="flex-row items-center justify-between">
                  <Text className="text-text-primary text-2xl font-bold">
                    {formatLocalizedNumber(liveCounterSnap?.count ?? 0)}{' '}
                    {t('repCounting.repsLabel', {
                      count: liveCounterSnap?.count ?? 0,
                      defaultValue: 'reps',
                      defaultValue_one: 'rep',
                      defaultValue_other: 'reps',
                    })}
                  </Text>
                </View>
                <View className="flex-row flex-wrap gap-1.5">
                  {liveFormSnap.checks.map((c) => (
                    <Text
                      key={c.id}
                      className={`text-xs px-2 py-0.5 rounded bg-background ${
                        c.state === 'off'
                          ? 'text-text-warning'
                          : c.state === 'ok'
                            ? 'text-text-success'
                            : 'text-text-secondary'
                      }`}
                    >
                      {getFormCheckLabel(c.id, t)}
                    </Text>
                  ))}
                </View>
                {/* Always there, so the page does not jump when a cue comes. */}
                <View
                  className={`rounded-xl px-3 py-2 ${
                    liveFormSnap.latestCue ? 'bg-bg-warning' : ''
                  }`}
                >
                  <Text className="text-text-warning text-base font-semibold">
                    {liveFormSnap.latestCue
                      ? getFormCueText(liveFormSnap.latestCue.id, t)
                      : ' '}
                  </Text>
                </View>
                {livePlayback.readings && (
                  <FormReadingsPanel
                    exercise={formExercise}
                    readings={livePlayback.readings}
                    reps={liveFormSnap.finishedReps}
                    unit={lengthUnit}
                  />
                )}
              </View>
            )}
          </>
        ) : null}

        {jointReplay && jointNow && (
          <View className="bg-raised rounded-2xl p-3 gap-3">
            <JointReadingsPanel joint={joint} readings={jointNow} />
          </View>
        )}

        {angleParts.length > 1 && (
          <View className="bg-raised rounded-xl p-3 gap-2">
            <Text className="text-text-primary text-sm font-semibold">
              {t('repCounting.review.twoAnglesTitle', {
                defaultValue:
                  'This video shows more than one camera angle. Pick one part to save:',
              })}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {angleParts.map((part, idx) => (
                <Pressable
                  key={part.startMs}
                  onPress={() => selectPart(idx)}
                  className={`px-3 py-1.5 rounded-full ${
                    selectedPartIdx === idx ? 'bg-accent-fill' : 'bg-background'
                  }`}
                >
                  <Text
                    className={`text-xs font-medium ${
                      selectedPartIdx === idx
                        ? 'text-on-accent'
                        : 'text-text-primary'
                    }`}
                  >
                    {t('repCounting.review.anglePart', {
                      defaultValue: 'Part {{num}} ({{view}})',
                      num: idx + 1,
                      view:
                        part.suggestedView === 'diagonal'
                          ? t('repCounting.view.diagonal', {
                              defaultValue: 'Diagonal',
                            })
                          : getFormViewLabel(part.suggestedView, t),
                    })}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        <View className="flex-row items-center justify-between bg-raised rounded-xl px-3 py-2">
          <Text className="text-text-primary text-sm">
            {t('repCounting.review.slowMotion', {
              defaultValue: 'Was this slow motion?',
            })}
          </Text>
          <Pressable
            onPress={() => setSlowMotion((v) => !v)}
            className={`px-3 py-1 rounded-full ${
              slowMotion ? 'bg-accent-fill' : 'bg-background'
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                slowMotion ? 'text-on-accent' : 'text-text-secondary'
              }`}
            >
              {slowMotion
                ? t('common.yes', { defaultValue: 'Yes' })
                : t('common.no', { defaultValue: 'No' })}
            </Text>
          </Pressable>
        </View>

        <Text className="text-text-primary text-lg font-bold">
          {t('repCounting.review.counted', {
            count: analysis.marksMs.length,
            defaultValue: 'We counted {{count}} reps. Is that right?',
            defaultValue_one: 'We counted {{count}} rep. Is that right?',
            defaultValue_other: 'We counted {{count}} reps. Is that right?',
          })}
        </Text>
        {stepper(
          t('repCounting.review.trueCount', { defaultValue: 'Reps you did' }),
          count,
          (next) => {
            setTrueCount(next);
            if (next !== marks.length) setAdjust(true);
          }
        )}
        {marks.length !== count ? (
          <Text className="text-text-warning">
            {t('repCounting.review.mismatch', {
              defaultValue:
                'You did {{done}} but {{marked}} are marked. Add or remove marks.',
              done: count,
              marked: marks.length,
            })}
          </Text>
        ) : null}
        <Button
          variant="ghost"
          className="self-start"
          accessibilityState={{ expanded: adjust }}
          onPress={() => setAdjust((open) => !open)}
        >
          {adjust
            ? t('repCounting.review.hideAdjust', {
                defaultValue: 'Hide adjustments',
              })
            : t('repCounting.review.adjust', { defaultValue: 'Adjust' })}
        </Button>

        {adjust ? (
          <>
            <View className="flex-row gap-3">
              <Button
                variant="secondary"
                className="flex-1 py-3"
                disabled={
                  !!activePart &&
                  (playhead < activePart.startMs || playhead > activePart.endMs)
                }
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
                  label: t('repCounting.joint.elbow', {
                    defaultValue: 'Elbow',
                  }),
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
          </>
        ) : null}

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

        {mode === 'replace' &&
          existingGuide?.guide.kind === 'camera' &&
          (() => {
            const oldFacts = summarizeCameraGuide(
              existingGuide.guide,
              existingGuide.reps_taught,
              existingGuide.updated_at
            );
            const newBuilt = buildCameraGuide(activeFrames, marks, {
              ...defaults,
              joint,
              view,
              side,
              aspectRatio: recording?.aspectRatio,
              formExercise: formExercise ?? undefined,
              wideStance: isWideStanceExercise(exerciseName),
              slowMotion,
            });
            const newFacts = newBuilt.ok
              ? summarizeCameraGuide(newBuilt.guide, marks.length, '')
              : null;
            return (
              <View className="bg-raised rounded-xl p-3 gap-2">
                <Text className="text-text-primary text-sm font-semibold">
                  {t('repCounting.review.replaceCompareTitle', {
                    defaultValue: 'Replacing saved guide',
                  })}
                </Text>
                <View className="flex-row gap-3">
                  <View className="flex-1 bg-background rounded-lg p-2.5 gap-1">
                    <Text className="text-text-secondary text-xs font-semibold">
                      {t('repCounting.review.oldGuide', {
                        defaultValue: 'Previous',
                      })}
                    </Text>
                    <Text className="text-text-primary text-xs">
                      {t('repCounting.guide.learned', {
                        count: oldFacts.repsTaught,
                        defaultValue: 'Learned from {{count}} reps',
                        defaultValue_one: 'Learned from {{count}} rep',
                        defaultValue_other: 'Learned from {{count}} reps',
                      })}
                    </Text>
                    {oldFacts.depth && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.factDepth', {
                          defaultValue:
                            'Depth: hips drop {{usual}}% of their standing height (varied by {{varied}}%)',
                          usual: oldFacts.depth.usualPct,
                          varied: oldFacts.depth.variedPct,
                        })}
                      </Text>
                    )}
                    {oldFacts.formPace && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.factPace', {
                          defaultValue: 'Pace: {{lower}}s down, {{lift}}s up',
                          lower: oldFacts.formPace.lowerSec,
                          lift: oldFacts.formPace.liftSec,
                        })}
                      </Text>
                    )}
                    {!oldFacts.hasForm && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.legacyFacts', {
                          defaultValue: 'Bend range: {{deg}}°{{pace}}',
                          deg: oldFacts.bendRangeDeg,
                          pace:
                            oldFacts.paceSec !== null
                              ? `, ${t('repCounting.guide.legacyPace', {
                                  defaultValue: '{{sec}}s per rep',
                                  sec: oldFacts.paceSec,
                                })}`
                              : '',
                        })}
                      </Text>
                    )}
                  </View>
                  <View className="flex-1 bg-background rounded-lg p-2.5 gap-1">
                    <Text className="text-text-secondary text-xs font-semibold">
                      {t('repCounting.review.newGuide', {
                        defaultValue: 'New',
                      })}
                    </Text>
                    <Text className="text-text-primary text-xs">
                      {t('repCounting.guide.learned', {
                        count: marks.length,
                        defaultValue: 'Learned from {{count}} reps',
                        defaultValue_one: 'Learned from {{count}} rep',
                        defaultValue_other: 'Learned from {{count}} reps',
                      })}
                    </Text>
                    {newFacts?.depth && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.factDepth', {
                          defaultValue:
                            'Depth: hips drop {{usual}}% of their standing height (varied by {{varied}}%)',
                          usual: newFacts.depth.usualPct,
                          varied: newFacts.depth.variedPct,
                        })}
                      </Text>
                    )}
                    {newFacts?.formPace && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.factPace', {
                          defaultValue: 'Pace: {{lower}}s down, {{lift}}s up',
                          lower: newFacts.formPace.lowerSec,
                          lift: newFacts.formPace.liftSec,
                        })}
                      </Text>
                    )}
                    {newFacts && !newFacts.hasForm && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.legacyFacts', {
                          defaultValue: 'Bend range: {{deg}}°{{pace}}',
                          deg: newFacts.bendRangeDeg,
                          pace:
                            newFacts.paceSec !== null
                              ? `, ${t('repCounting.guide.legacyPace', {
                                  defaultValue: '{{sec}}s per rep',
                                  sec: newFacts.paceSec,
                                })}`
                              : '',
                        })}
                      </Text>
                    )}
                  </View>
                </View>
              </View>
            );
          })()}
        {formExercise && (
          <Text className="text-text-secondary text-xs text-center">
            {safetyCopy.shortLine}
          </Text>
        )}
        {savedNote && (
          <View className="bg-raised border border-border rounded-xl p-3 gap-2">
            <Text className="text-text-success text-sm font-semibold">
              {t('repCounting.review.savedView', {
                defaultValue: 'Saved {{view}} guide.',
                view: partViewLabel(savedNote.view),
              })}
            </Text>
            {angleParts[savedNote.nextIdx] && (
              <Button
                variant="secondary"
                onPress={() => {
                  const idx = savedNote.nextIdx;
                  setSavedNote(null);
                  selectPart(idx);
                }}
              >
                {t('repCounting.review.nowSaveView', {
                  defaultValue: 'Now save {{view}}',
                  view: partViewLabel(
                    angleParts[savedNote.nextIdx]!.suggestedView
                  ),
                })}
              </Button>
            )}
          </View>
        )}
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
