import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppState,
  Linking,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCameraPermissions } from 'expo-camera';
import { useFocusEffect } from '@react-navigation/native';
import { useKeepAwake } from 'expo-keep-awake';
import * as Speech from 'expo-speech';
import { Accelerometer } from 'expo-sensors';
import {
  checkFraming,
  compareWithGuide,
  createFormEngine,
  createReadingsTracker,
  createRepCounter,
  formCheckSetResultSchema,
  isWideStanceExercise,
  mirrorFrontCameraPose,
  type BodyAnchor,
  type CameraGuide,
  type FormCheckId,
  type FormReadingsSnapshot,
  type ReadingsTracker,
  type FormSetResult,
  type FormSnapshot,
  type FormTips,
  type FormView,
  type FramingReason,
  type PoseFrame,
  type RepCounter,
  type RepCounterSnapshot,
  resolveRepMovement,
  createJointReadingsTracker,
  jointGraphPoint,
  type JointReadingsSnapshot,
  type JointReadingsTracker,
  createPaceCoach,
  type PaceCoach,
  type PaceCueId,
} from '@workspace/shared';

import {
  PoseCameraView,
  type PoseCameraRef,
  isPoseTrackingAvailable,
  toPoseFrame,
  type RawPoseFrame,
} from '../../modules/pose-tracking';
import { addLog } from '../services/LogService';
import {
  speakFormCue,
  speakFormRepCount,
  stopFormSpeech,
} from '../services/formSpeech';
import { formatLocalizedNumber } from '../localization/i18n';
import Button from '../components/ui/Button';
import FormHeightGraph, {
  type FormHeightPoint,
} from '../components/repCounting/FormHeightGraph';
import FormSafetyNoticeModal from '../components/repCounting/FormSafetyNoticeModal';
import PoseOverlay from '../components/repCounting/PoseOverlay';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useBodyHeightCm } from '../hooks/useBodyHeightCm';
import { usePreferences } from '../hooks/usePreferences';
import FormReadingsPanel from '../components/repCounting/FormReadingsPanel';
import JointReadingsPanel from '../components/repCounting/JointReadingsPanel';
import { useExerciseMovementType } from '../hooks/useExerciseMovementType';
import { useMovementGuides } from '../hooks/useMovementGuides';
import {
  deleteVideoCopy,
  heldRecording,
  holdRecording,
  releaseHeldVideo,
} from '../services/repRecordingHolder';
import {
  resolveLiveSetId,
  useActiveWorkoutStore,
} from '../stores/activeWorkoutStore';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import {
  FORM_SAFETY_NOTICE_VERSION,
  formatFormSummaryLines,
  getFormCheckLabel,
  getFormCueText,
  getFormPhaseLabels,
  getFormReferenceLabel,
  getFormSafetyNoticeCopy,
  getFormViewLabel,
  getPaceCueText,
} from '../utils/formFeedbackCopy';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'RepCamera'>;
type Phase = 'check' | 'countdown' | 'counting' | 'confirm';
type FormEngine = ReturnType<typeof createFormEngine>;

const DARK_BELOW = 50;
/** Two minutes of frames; older ones are dropped from the review. */
const MAX_HELD_FRAMES = 1800;
const TABULAR = { fontVariant: ['tabular-nums' as const] };

export default function RepCameraScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const { entryId, exerciseId, exerciseName, teach } = route.params;
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  useKeepAwake();

  const movementType = useExerciseMovementType(exerciseId);
  const { exercise, formExercise, defaults, known } = resolveRepMovement(
    exerciseName,
    movementType
  );
  const { guides } = useMovementGuides(exerciseId);

  const formCuesEnabled = useAppPreferencesStore((s) => s.formCuesEnabled);
  const formSpokenCuesEnabled = useAppPreferencesStore(
    (s) => s.formSpokenCuesEnabled
  );
  const heightCm = useBodyHeightCm();
  const { preferences } = usePreferences();
  const lengthUnit =
    preferences?.default_measurement_unit === 'inches' ? 'inches' : 'cm';
  const readingsTracker = useRef<ReadingsTracker | null>(null);
  const markedReps = useRef(0);
  const jointTracker = useRef<JointReadingsTracker | null>(null);
  const jointDone = useRef(0);
  const paceCoach = useRef<PaceCoach | null>(null);
  const [paceCue, setPaceCue] = useState<PaceCueId | null>(null);
  const [jointReadings, setJointReadings] =
    useState<JointReadingsSnapshot | null>(null);
  const [readings, setReadings] = useState<FormReadingsSnapshot | null>(null);
  const recordSet = useAppPreferencesStore((s) => s.recordRepSet);
  const setRecordSet = useAppPreferencesStore((s) => s.setRecordRepSet);
  const cameraRef = useRef<PoseCameraRef>(null);
  const videoUri = useRef<string | undefined>(undefined);
  const finishing = useRef(false);
  const handedToReview = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const formSafetyNoticeVersion = useAppPreferencesStore(
    (s) => s.formSafetyNoticeVersion
  );
  const formDisabledChecksByExercise = useAppPreferencesStore(
    (s) => s.formDisabledChecksByExercise
  );
  const formDepthGoalByExercise = useAppPreferencesStore(
    (s) => s.formDepthGoalByExercise
  );
  const formLastViewByExercise = useAppPreferencesStore(
    (s) => s.formLastViewByExercise
  );
  const setFormSafetyNoticeVersion = useAppPreferencesStore(
    (s) => s.setFormSafetyNoticeVersion
  );
  const setFormCuesEnabled = useAppPreferencesStore(
    (s) => s.setFormCuesEnabled
  );
  const setFormCheckDisabled = useAppPreferencesStore(
    (s) => s.setFormCheckDisabled
  );
  const setFormLastView = useAppPreferencesStore((s) => s.setFormLastView);

  const [pickedView, setChosenView] = useState<FormView | null>(null);
  // The movement, and so the remembered angle, may only be known after a read.
  const chosenView =
    pickedView ??
    (formExercise ? (formLastViewByExercise[formExercise] ?? null) : null);
  // Until an angle is picked, open on one that was taught, so the person's own
  // guide is used. A video from in front is often read as diagonal.
  const view: FormView =
    chosenView ??
    (['front', 'diagonal', 'side'] as const).find((option) =>
      guides.some((g) => g.source === 'camera' && g.view === option)
    ) ??
    (formExercise ? 'front' : defaults.view);
  // One guide for the angle being filmed, for counting, readings and cues.
  const guide = guides.find((g) => g.source === 'camera' && g.view === view)
    ?.guide as CameraGuide | undefined;
  const joint = guide?.joint ?? defaults.joint;

  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [safetyModalOpen, setSafetyModalOpen] = useState(
    Boolean(
      formExercise &&
      formCuesEnabled &&
      formSafetyNoticeVersion < FORM_SAFETY_NOTICE_VERSION
    )
  );
  const [phase, setPhase] = useState<Phase>('check');
  const [countdown, setCountdown] = useState(3);
  const [foreground, setForeground] = useState(true);
  const [frame, setFrame] = useState<PoseFrame | null>(null);
  const [aspectRatio, setAspectRatio] = useState(0.75);
  const [reasons, setReasons] = useState<FramingReason[]>(['no_person']);
  const [dark, setDark] = useState(false);
  const [snapshot, setSnapshot] = useState<RepCounterSnapshot | null>(null);
  const [formSnapshot, setFormSnapshot] = useState<FormSnapshot | null>(null);
  const [formGraph, setFormGraph] = useState<FormHeightPoint[]>([]);
  const [formResult, setFormResult] = useState<FormSetResult | null>(null);
  const [confirmedGraph, setConfirmedGraph] = useState<FormHeightPoint[]>([]);
  const [dismissedCueIds, setDismissedCueIds] = useState<FormCheckId[]>([]);
  const [reps, setReps] = useState(0);
  const [tips, setTips] = useState<FormTips | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const counter = useRef<RepCounter | null>(null);
  const formEngine = useRef<FormEngine | null>(null);
  const viewGuide = formExercise ? guide : undefined;
  const frames = useRef<PoseFrame[]>([]);
  const formGraphPoints = useRef<FormHeightPoint[]>([]);
  const readySince = useRef<number | null>(null);
  const anchor = useRef<BodyAnchor | null>(null);
  const roll = useRef<number | undefined>(undefined);
  const spoken = useRef(0);
  const lastSpokenCueKey = useRef<string | null>(null);
  const lastGraphUpdateMs = useRef(0);
  const targetSet = useRef<string | null>(null);

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [permission, requestPermission]);

  useEffect(() => {
    Accelerometer.setUpdateInterval(500);
    const subscription = Accelerometer.addListener(({ x, y, z }) => {
      // Lying flat says nothing about lean.
      roll.current =
        Math.abs(z) > 0.8 ? undefined : (Math.atan2(x, y) * 180) / Math.PI;
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setForeground(state === 'active');
      if (state !== 'active') {
        counter.current?.pause();
        stopFormSpeech();
      } else {
        counter.current?.unpause();
      }
    });
    return () => {
      subscription.remove();
      stopFormSpeech();
    };
  }, []);

  const beginCountdown = useCallback(
    (ready: boolean) => {
      // Counting waits for the exercise's chosen movement.
      if (movementType === undefined) return;
      if (
        (formExercise || (guide && !teach)) &&
        formCuesEnabled &&
        formSafetyNoticeVersion < FORM_SAFETY_NOTICE_VERSION
      ) {
        setSafetyModalOpen(true);
        return;
      }
      counter.current = createRepCounter({
        ...defaults,
        ...guide,
        aspectRatio,
        range: guide?.range,
      });
      formEngine.current = null;
      readingsTracker.current = null;
      jointTracker.current = null;
      jointDone.current = 0;
      setJointReadings(null);
      paceCoach.current = null;
      setPaceCue(null);
      markedReps.current = 0;
      setReadings(null);
      formGraphPoints.current = [];
      setFormSnapshot(null);
      setFormGraph([]);
      setFormResult(null);
      setConfirmedGraph([]);
      setDismissedCueIds([]);
      lastSpokenCueKey.current = null;
      lastGraphUpdateMs.current = 0;

      if (formExercise && formCuesEnabled) {
        try {
          formEngine.current = createFormEngine({
            exercise: formExercise,
            view,
            aspectRatio,
            references: viewGuide?.form
              ? [{ source: 'guide', value: viewGuide.form }]
              : undefined,
            disabledChecks: formDisabledChecksByExercise[formExercise],
            wideStance: isWideStanceExercise(exerciseName),
            depthGoal: formDepthGoalByExercise[formExercise],
          });
          readingsTracker.current = createReadingsTracker({
            exercise: formExercise,
            view,
            heightCm,
          });
        } catch (error) {
          addLog(`Failed to start form engine: ${String(error)}`, 'ERROR');
        }
      }

      // Movements without written checks show their joint angles instead.
      if (!formEngine.current && (known || guide)) {
        jointTracker.current = createJointReadingsTracker({
          joint,
          view,
          aspectRatio,
        });
        // Cues compare with a saved guide, so not while one is being recorded.
        if (guide && !teach && formCuesEnabled) {
          paceCoach.current = createPaceCoach(guide);
        }
      }

      frames.current = [];
      // An earlier set's video goes as soon as a new set begins.
      releaseHeldVideo();
      videoUri.current = undefined;
      finishing.current = false;
      spoken.current = 0;
      // The set being counted now; the watch may complete it before saving.
      const store = useActiveWorkoutStore.getState();
      const open = store.session?.exercises
        .find((e) => e.id === entryId)
        ?.sets.find((s) => store.completedSetIds[String(s.id)] == null);
      targetSet.current = open ? String(open.id) : null;
      readySince.current = ready ? 1 : null;
      setCountdown(3);
      setPhase('countdown');
    },
    [
      guide,
      viewGuide,
      defaults,
      aspectRatio,
      entryId,
      formExercise,
      formCuesEnabled,
      formSafetyNoticeVersion,
      view,
      formDisabledChecksByExercise,
      exerciseName,
      formDepthGoalByExercise,
      heightCm,
      known,
      joint,
      teach,
      movementType,
    ]
  );

  useEffect(() => {
    if (phase !== 'countdown') return;
    const timer = setTimeout(() => {
      if (countdown > 1) {
        setCountdown(countdown - 1);
        return;
      }
      counter.current?.start({ ready: readySince.current !== null });
      if (recordSet) {
        cameraRef.current?.startRecording?.().catch((error: unknown) => {
          addLog(`Recording the set failed: ${String(error)}`, 'WARNING');
        });
      }
      setPhase('counting');
    }, 1000);
    return () => clearTimeout(timer);
  }, [phase, countdown, recordSet]);

  const onPose = useCallback(
    ({ nativeEvent }: { nativeEvent: RawPoseFrame }) => {
      const raw = toPoseFrame(nativeEvent);
      const next = facing === 'front' ? mirrorFrontCameraPose(raw) : raw;
      setFrame(next);
      setAspectRatio(nativeEvent.aspectRatio);
      setDark(nativeEvent.brightness < DARK_BELOW);
      if (phase === 'check') {
        const framing = checkFraming(next, {
          joint,
          sideRule: guide?.sideRule ?? defaults.sideRule,
          aspectRatio: nativeEvent.aspectRatio,
          deviceRollDegrees: roll.current,
        });
        anchor.current = framing.anchor;
        setReasons(framing.reasons);
        if (!framing.ok) readySince.current = null;
        else if (readySince.current === null) {
          readySince.current = next.timeMs;
        } else if (next.timeMs - readySince.current >= 1000) {
          beginCountdown(true);
        }
        return;
      }
      if (phase !== 'counting' || !counter.current || finishing.current) return;
      frames.current.push(next);
      if (frames.current.length > MAX_HELD_FRAMES) frames.current.shift();
      const state = counter.current.update(next);
      setSnapshot(state);

      let spokenPace: string | null = null;
      if (jointTracker.current) {
        const numbers = jointTracker.current.update(next, state.count);
        formGraphPoints.current.push(
          jointGraphPoint(numbers, jointDone.current)
        );
        const newRep = numbers.reps.length > jointDone.current;
        jointDone.current = numbers.reps.length;
        const cue = paceCoach.current?.update(numbers, state.shortReps);
        if (cue) {
          setPaceCue(cue);
          spokenPace = getPaceCueText(cue, t);
        } else if (newRep) {
          setPaceCue(null);
        }
        const nowMs = Date.now();
        if (nowMs - lastGraphUpdateMs.current >= 200) {
          lastGraphUpdateMs.current = nowMs;
          setFormGraph([...formGraphPoints.current]);
          setJointReadings(numbers);
        }
      }

      let nextFormSnap: FormSnapshot | null = null;
      if (formEngine.current) {
        try {
          nextFormSnap = formEngine.current.update(next, state);
          const numbers = readingsTracker.current?.update(next, nextFormSnap);
          const done = nextFormSnap.finishedReps.length;
          formGraphPoints.current.push({
            timeMs: next.timeMs,
            height: nextFormSnap.height,
            speed: numbers?.speed ?? null,
            ...(done > markedReps.current ? { rep: done } : {}),
          });
          markedReps.current = done;
          if (nextFormSnap.latestCue) {
            const cueKey = `${nextFormSnap.latestCue.rep}:${nextFormSnap.latestCue.id}`;
            if (cueKey !== lastSpokenCueKey.current) {
              lastSpokenCueKey.current = cueKey;
              if (formSpokenCuesEnabled) {
                speakFormCue(
                  getFormCueText(nextFormSnap.latestCue.id, t),
                  Date.now(),
                  voiceMuted
                );
              }
            }
          }
          const nowMs = Date.now();
          if (nowMs - lastGraphUpdateMs.current >= 200) {
            lastGraphUpdateMs.current = nowMs;
            setFormGraph([...formGraphPoints.current]);
            setReadings(numbers ?? null);
          }
          const lastRepSpeed =
            nextFormSnap.finishedReps.at(-1)?.speedVsFirst ?? null;
          setFormSnapshot((prev) => {
            const prevLastSpeed =
              prev?.finishedReps.at(-1)?.speedVsFirst ?? null;
            if (
              prev &&
              prev.phase === nextFormSnap!.phase &&
              prev.latestCue?.id === nextFormSnap!.latestCue?.id &&
              prev.latestCue?.rep === nextFormSnap!.latestCue?.rep &&
              prevLastSpeed === lastRepSpeed &&
              prev.referenceSource === nextFormSnap!.referenceSource &&
              prev.cameraMoved === nextFormSnap!.cameraMoved &&
              prev.checks.length === nextFormSnap!.checks.length &&
              prev.checks.every(
                (c, idx) =>
                  c.id === nextFormSnap!.checks[idx]?.id &&
                  c.state === nextFormSnap!.checks[idx]?.state
              )
            ) {
              return prev;
            }
            return nextFormSnap;
          });
        } catch (error) {
          addLog(`Form engine update failed: ${String(error)}`, 'ERROR');
          formEngine.current = null;
        }
      }

      const countedNow = state.count > spoken.current;
      if (spokenPace && formSpokenCuesEnabled && !voiceMuted) {
        // One sentence, so the cue does not cut off the count.
        speakFormCue(
          countedNow ? `${state.count}. ${spokenPace}` : spokenPace,
          Date.now(),
          voiceMuted
        );
        spoken.current = state.count;
      } else if (countedNow) {
        spoken.current = state.count;
        if (formExercise && formCuesEnabled) {
          speakFormRepCount(state.count, voiceMuted);
        } else {
          Speech.speak(String(state.count));
        }
      }
    },
    [
      phase,
      facing,
      defaults,
      guide,
      joint,
      beginCountdown,
      formExercise,
      formCuesEnabled,
      formSpokenCuesEnabled,
      voiceMuted,
      t,
    ]
  );

  // The video is only for this screen and its review.
  useEffect(
    () => () => {
      const kept = videoUri.current;
      if (
        kept &&
        !handedToReview.current &&
        heldRecording()?.videoUri === kept
      ) {
        releaseHeldVideo();
      }
    },
    []
  );

  const finish = async () => {
    if (finishing.current) return;
    finishing.current = true;
    stopFormSpeech();
    const result = counter.current?.finish();
    const count = result?.count ?? 0;
    let nextFormResult: FormSetResult | null = null;
    if (formEngine.current) {
      try {
        nextFormResult = formEngine.current.finish();
      } catch (error) {
        addLog(`Form engine finish failed: ${String(error)}`, 'ERROR');
      }
    }
    setConfirmedGraph([...formGraphPoints.current]);
    setFormResult(nextFormResult);
    setSnapshot(result ?? null);
    setReps(count);
    setTips(result && guide ? compareWithGuide(result.reps, guide) : null);
    const video = recordSet
      ? await cameraRef.current?.stopRecording?.().catch((error: unknown) => {
          addLog(`Saving the set's video failed: ${String(error)}`, 'WARNING');
          return null;
        })
      : null;
    // Closed while the video was being written: nothing will ever show it.
    if (!mounted.current) {
      if (video) deleteVideoCopy(video.uri);
      return;
    }
    if (video) {
      // The review plays the video from zero, so the points start there too.
      frames.current = frames.current
        .map((f) => ({ ...f, timeMs: f.timeMs - video.startMs }))
        .filter((f) => f.timeMs >= 0);
      videoUri.current = video.uri;
    }
    holdRecording({
      exerciseId,
      exerciseName,
      exercise,
      frames: frames.current,
      aspectRatio,
      confirmedReps: null,
      videoUri: videoUri.current,
    });
    if (teach) {
      handedToReview.current = true;
      navigation.replace('MovementReview', { exerciseId, exerciseName });
      return;
    }
    setPhase('confirm');
  };

  // A count corrected in the movement review comes back here.
  useFocusEffect(
    useCallback(() => {
      const corrected = heldRecording()?.confirmedReps;
      if (corrected != null) setReps(corrected);
    }, [])
  );

  const holdConfirmed = () =>
    holdRecording({
      exerciseId,
      exerciseName,
      exercise,
      frames: frames.current,
      aspectRatio,
      confirmedReps: reps,
      // The review may have released the video; do not bring it back.
      videoUri: heldRecording()?.videoUri,
    });

  const saveSet = () => {
    holdConfirmed();
    const store = useActiveWorkoutStore.getState();
    // A temporary id may have been swapped for the server's since counting.
    const setId =
      targetSet.current && resolveLiveSetId(store, targetSet.current);
    if (setId && reps > 0) {
      store.updateSetField(setId, { reps });
      if (store.completedSetIds[setId] == null) store.completeSet(setId);
      if (formResult && formExercise) {
        try {
          const candidate = {
            set_id:
              Number.isInteger(Number(setId)) && Number(setId) > 0
                ? Number(setId)
                : null,
            set_number: 1,
            reference: formResult.referenceSource,
            reps: formResult.reps.map((r) => ({
              lower_ms:
                r.lowerMs !== null
                  ? Math.max(1, Math.min(60_000, Math.round(r.lowerMs)))
                  : null,
              lift_ms:
                r.liftMs !== null
                  ? Math.max(1, Math.min(60_000, Math.round(r.liftMs)))
                  : null,
              depth: r.depth != null ? Math.max(0, Math.min(1, r.depth)) : null,
              speed_vs_first:
                r.speedVsFirst != null
                  ? Math.max(0, Math.min(20, r.speedVsFirst))
                  : null,
              off: r.off,
            })),
            cues: formResult.cues.map((c) => ({ rep: c.rep, id: c.id })),
          };
          const parsed = formCheckSetResultSchema.safeParse(candidate);
          if (parsed.success) {
            store.setFormCheckForSet(setId, {
              exercise: formExercise,
              view: formResult.view,
              setResult: {
                reference: parsed.data.reference,
                reps: parsed.data.reps,
                cues: parsed.data.cues,
              },
            });
          } else {
            addLog('Skipping invalid form check result before save');
          }
        } catch (error) {
          addLog(
            `Failed to attach form check result: ${String(error)}`,
            'ERROR'
          );
        }
      }
    }
    navigation.goBack();
  };

  const header = useScreenHeader({
    title: exerciseName,
    left: { kind: 'dismiss', onPress: () => navigation.goBack() },
  });

  const boxHeight = Math.min(window.height * 0.48, window.width / aspectRatio);
  const boxWidth = boxHeight * aspectRatio;

  const problem = dark
    ? t('repCounting.check.dark', {
        defaultValue: 'Too dark. Turn on a light.',
      })
    : reasonText(reasons[0]);

  function reasonText(reason: FramingReason | undefined): string {
    switch (reason) {
      case 'no_person':
        return t('repCounting.check.noPerson', {
          defaultValue: 'Step into the picture',
        });
      case 'cut_off':
        return t('repCounting.check.cutOff', {
          defaultValue: 'Move back so your whole body shows',
        });
      case 'joint_hidden':
        return t('repCounting.check.jointHidden', {
          defaultValue: 'Turn slightly to the side',
        });
      case 'too_close':
        return t('repCounting.check.tooClose', { defaultValue: 'Step back' });
      case 'too_far':
        return t('repCounting.check.tooFar', { defaultValue: 'Come closer' });
      case 'tilted':
        return t('repCounting.check.tilted', {
          defaultValue: 'Stand the phone straight',
        });
      case 'person_changed':
        return t('repCounting.check.personChanged', {
          defaultValue: 'Only one person in the picture, please',
        });
      default:
        return t('repCounting.check.ready', { defaultValue: 'Hold still…' });
    }
  }

  const pausedText =
    snapshot?.state !== 'paused'
      ? null
      : snapshot.pauseReason === 'no_person'
        ? t('repCounting.paused.noPerson', {
            defaultValue: 'Step back into the picture',
          })
        : snapshot.pauseReason === 'joint_hidden'
          ? t('repCounting.paused.hidden', {
              defaultValue: 'Part of you is hidden',
            })
          : t('repCounting.paused.settle', {
              defaultValue: 'Hold still a moment',
            });

  if (!isPoseTrackingAvailable || !PoseCameraView) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <Text className="text-text-secondary text-base p-6 text-center">
          {t('repCounting.unavailable', {
            defaultValue:
              'This build of the app cannot count with the camera yet.',
          })}
        </Text>
      </View>
    );
  }

  if (permission && !permission.granted) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <View className="p-6 gap-4">
          <Text className="text-text-primary text-base text-center">
            {t('repCounting.permission', {
              defaultValue:
                'Camera access is needed to count reps. You can still log reps by hand.',
            })}
          </Text>
          <Button variant="primary" onPress={() => void Linking.openSettings()}>
            {t('repCounting.openSettings', { defaultValue: 'Open Settings' })}
          </Button>
        </View>
      </View>
    );
  }

  const offChecks =
    phase === 'counting' && formSnapshot
      ? formSnapshot.checks.filter((c) => c.state === 'off').map((c) => c.id)
      : undefined;

  const safetyCopy = getFormSafetyNoticeCopy(t);
  const phaseLabels = formExercise ? getFormPhaseLabels(formExercise, t) : null;
  const lastFinishedRep = formSnapshot?.finishedReps.at(-1);
  const refBadge =
    formSnapshot && formExercise
      ? getFormReferenceLabel(formSnapshot.referenceSource, view, t)
      : null;

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingBottom: insets.bottom + 12 }}
    >
      {header}
      <FormSafetyNoticeModal
        visible={safetyModalOpen}
        onAcknowledge={() => {
          setFormSafetyNoticeVersion(FORM_SAFETY_NOTICE_VERSION);
          setSafetyModalOpen(false);
        }}
        onDecline={() => {
          setFormCuesEnabled(false);
          setSafetyModalOpen(false);
        }}
      />
      {phase !== 'confirm' && (
        <View
          className="self-center overflow-hidden bg-black"
          style={{ width: boxWidth, height: boxHeight }}
        >
          <PoseCameraView
            ref={cameraRef}
            recordVideo={recordSet}
            style={{ width: boxWidth, height: boxHeight }}
            active={foreground}
            facing={facing}
            onPose={onPose}
            onCameraError={({ nativeEvent }) => {
              addLog(`Camera tracking failed: ${nativeEvent.message}`, 'ERROR');
              setCameraError(
                t('repCounting.cameraFailed', {
                  defaultValue: 'The camera could not start',
                })
              );
            }}
          />
          <View className="absolute inset-0" pointerEvents="none">
            {frame && (
              <PoseOverlay
                landmarks={frame.landmarks}
                joint={joint}
                width={boxWidth}
                height={boxHeight}
                offChecks={offChecks}
                guides={
                  formExercise && formCuesEnabled && phase === 'counting'
                    ? view
                    : undefined
                }
                jointGuides={
                  phase === 'counting' && jointReadings ? view : undefined
                }
              />
            )}
          </View>
        </View>
      )}

      <ScrollView
        className="flex-1"
        contentContainerClassName="grow px-5 pt-4 justify-between gap-3"
        showsVerticalScrollIndicator={false}
      >
        {cameraError && (
          <Text className="text-text-danger-subtle text-center">
            {cameraError}
          </Text>
        )}
        {phase === 'check' && (
          <>
            {!known && !guide && (
              <Text className="text-text-secondary text-center text-sm">
                {t('repCounting.unknownExercise', {
                  defaultValue:
                    'This exercise is not one the camera knows, so it watches your knees. Save a movement guide to choose the joint.',
                })}
              </Text>
            )}
            <View>
              <Text className="text-text-primary text-2xl font-bold">
                {problem}
              </Text>
              <Text className="text-text-secondary mt-1">
                {recordSet
                  ? t('repCounting.check.privacyRecording', {
                      defaultValue:
                        'The video stays on this phone and is deleted when you leave the camera or the movement review. It is never uploaded. Please do not film other people.',
                    })
                  : t('repCounting.check.privacy', {
                      defaultValue:
                        'Nothing is recorded or uploaded. Please do not film other people.',
                    })}
              </Text>
              <View className="flex-row items-center justify-between mt-3">
                <Text className="text-text-primary flex-1 mr-3">
                  {t('repCounting.check.recordSet', {
                    defaultValue: 'Record my set to check the count',
                  })}
                </Text>
                <Switch
                  value={recordSet}
                  onValueChange={setRecordSet}
                  accessibilityLabel={t('repCounting.check.recordSet', {
                    defaultValue: 'Record my set to check the count',
                  })}
                />
              </View>
              {(formExercise ? formCuesEnabled : known || guide) && (
                <View className="mt-3 gap-2">
                  <View className="flex-row items-center gap-2">
                    <Text className="text-text-secondary text-sm">
                      {t('repCounting.form.viewLabel', {
                        defaultValue: 'Camera angle:',
                      })}
                    </Text>
                    {(['front', 'diagonal', 'side'] as const).map((option) => (
                      <Pressable
                        key={option}
                        onPress={() => {
                          setChosenView(option);
                          if (formExercise) {
                            setFormLastView(formExercise, option);
                          }
                        }}
                        className={`px-3 py-1.5 rounded-full ${
                          view === option ? 'bg-accent-fill' : 'bg-raised'
                        }`}
                      >
                        <Text
                          className={`text-sm font-medium ${
                            view === option
                              ? 'text-on-accent'
                              : 'text-text-primary'
                          }`}
                        >
                          {getFormViewLabel(option, t)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <Text className="text-text-secondary text-xs">
                    {safetyCopy.shortLine}
                  </Text>
                </View>
              )}
            </View>
            <View className="flex-row gap-3">
              <Button
                variant="secondary"
                className="flex-1 py-3"
                onPress={() =>
                  setFacing((f) => (f === 'front' ? 'back' : 'front'))
                }
              >
                {t('repCounting.switchCamera', {
                  defaultValue: 'Switch camera',
                })}
              </Button>
              <Button
                variant="secondary"
                className="flex-1 py-3"
                onPress={() => beginCountdown(false)}
              >
                {t('repCounting.startAnyway', {
                  defaultValue: 'Start anyway',
                })}
              </Button>
            </View>
          </>
        )}
        {phase === 'countdown' && (
          <Text
            className="text-text-primary text-center font-bold text-8xl"
            style={TABULAR}
          >
            {formatLocalizedNumber(countdown)}
          </Text>
        )}
        {phase === 'counting' && (
          <>
            {jointReadings && (
              <View className="bg-raised rounded-2xl p-3 gap-3">
                {paceCue && (
                  <View className="bg-bg-warning rounded-xl px-3 py-2">
                    <Text className="text-text-warning text-lg font-bold text-center">
                      {getPaceCueText(paceCue, t)}
                    </Text>
                  </View>
                )}
                <View className="items-center">
                  <FormHeightGraph points={formGraph} width={280} height={72} />
                </View>
                <JointReadingsPanel joint={joint} readings={jointReadings} />
              </View>
            )}
            {formExercise && formCuesEnabled && formSnapshot ? (
              <View className="gap-2">
                {phaseLabels && (
                  <View className="flex-row justify-between gap-1.5">
                    {phaseLabels.map((item) => {
                      const active = formSnapshot.phase === item.key;
                      return (
                        <View
                          key={item.key}
                          className={`flex-1 py-1 rounded-full items-center ${
                            active ? 'bg-accent-fill' : 'bg-raised'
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
                )}

                <View className="flex-row items-center justify-between gap-3">
                  <View>
                    <Text
                      className="text-text-primary font-bold text-7xl"
                      style={TABULAR}
                    >
                      {formatLocalizedNumber(snapshot?.count ?? 0)}
                    </Text>
                    <Text className="text-text-secondary text-xs">
                      {pausedText ??
                        (lastFinishedRep?.speedVsFirst != null
                          ? t('repCounting.form.speedVsRep1', {
                              defaultValue: '{{percent}}% vs rep 1',
                              percent: `${Math.round((lastFinishedRep.speedVsFirst - 1) * 100) > 0 ? '+' : ''}${formatLocalizedNumber(Math.round((lastFinishedRep.speedVsFirst - 1) * 100))}`,
                            })
                          : t('repCounting.repsLabel', {
                              count: snapshot?.count ?? 0,
                              defaultValue: 'reps',
                              defaultValue_one: 'rep',
                              defaultValue_other: 'reps',
                            }))}
                    </Text>
                  </View>
                  <FormHeightGraph points={formGraph} width={200} height={72} />
                </View>

                <View className="flex-row flex-wrap gap-1.5">
                  {formSnapshot.checks.map((c) => {
                    const color =
                      c.state === 'ok'
                        ? 'text-text-success'
                        : c.state === 'off'
                          ? 'text-text-warning'
                          : 'text-text-secondary';
                    return (
                      <View
                        key={c.id}
                        className="bg-raised px-2.5 py-1 rounded-lg flex-row items-center gap-1"
                      >
                        <Text className={`text-xs font-semibold ${color}`}>
                          {c.state === 'ok'
                            ? '✓'
                            : c.state === 'off'
                              ? '!'
                              : '·'}
                        </Text>
                        <Text className="text-text-primary text-xs">
                          {getFormCheckLabel(c.id, t)}
                        </Text>
                      </View>
                    );
                  })}
                </View>

                {formSnapshot.latestCue && (
                  <View className="bg-bg-warning border border-border rounded-xl px-3 py-2">
                    <Text className="text-text-warning font-semibold text-sm text-center">
                      {getFormCueText(formSnapshot.latestCue.id, t)}
                    </Text>
                  </View>
                )}

                {readings && formSnapshot && (
                  <View className="bg-raised rounded-2xl p-3">
                    <FormReadingsPanel
                      exercise={formExercise}
                      readings={readings}
                      reps={formSnapshot.finishedReps}
                      unit={lengthUnit}
                    />
                  </View>
                )}

                <View className="flex-row items-center justify-between">
                  <Pressable
                    onPress={() => {
                      const nextMuted = !voiceMuted;
                      setVoiceMuted(nextMuted);
                      if (nextMuted) stopFormSpeech();
                    }}
                    className="bg-raised px-3 py-1 rounded-full"
                  >
                    <Text className="text-text-primary text-xs">
                      {voiceMuted
                        ? t('repCounting.form.unmuteVoice', {
                            defaultValue: 'Unmute voice',
                          })
                        : t('repCounting.form.muteVoice', {
                            defaultValue: 'Mute voice',
                          })}
                    </Text>
                  </Pressable>
                  {refBadge && (
                    <Text className="text-text-secondary text-xs">
                      {refBadge}
                    </Text>
                  )}
                </View>
                <Text className="text-text-secondary text-xs text-center">
                  {safetyCopy.shortLine}
                </Text>
              </View>
            ) : (
              <View className="items-center">
                <Text
                  className="text-text-primary font-bold text-9xl"
                  style={TABULAR}
                >
                  {formatLocalizedNumber(snapshot?.count ?? 0)}
                </Text>
                <Text className="text-text-secondary text-lg">
                  {pausedText ??
                    (snapshot?.shortReps
                      ? t('repCounting.shortReps', {
                          count: snapshot.shortReps,
                          defaultValue: '{{count}} short, not counted',
                          defaultValue_one: '{{count}} short, not counted',
                          defaultValue_other: '{{count}} short, not counted',
                        })
                      : t('repCounting.counting', { defaultValue: 'reps' }))}
                </Text>
              </View>
            )}
            {snapshot?.pauseReason === 'person_changed' && (
              <Button
                variant="secondary"
                className="py-3"
                onPress={() => counter.current?.relock()}
              >
                {t('repCounting.paused.thatIsMe', {
                  defaultValue: 'Continue with me',
                })}
              </Button>
            )}
            <Button variant="primary" className="py-3" onPress={finish}>
              {t('repCounting.finish', { defaultValue: 'Finish set' })}
            </Button>
          </>
        )}
        {phase === 'confirm' && (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerClassName="gap-3 pb-4"
          >
            <View className="bg-raised rounded-2xl p-5 items-center gap-3">
              <Text className="text-text-secondary">
                {snapshot?.certain
                  ? t('repCounting.confirm.counted', {
                      defaultValue: 'The camera counted about',
                    })
                  : t('repCounting.confirm.unsure', {
                      defaultValue: 'Not sure. Please check the number.',
                    })}
              </Text>
              <View className="flex-row items-center gap-6">
                <Button
                  variant="secondary"
                  className="w-14 h-14"
                  accessibilityLabel={t('repCounting.confirm.less', {
                    defaultValue: 'One rep less',
                  })}
                  onPress={() => setReps((n) => Math.max(0, n - 1))}
                >
                  −
                </Button>
                <Text
                  className="text-text-primary font-bold text-8xl"
                  style={TABULAR}
                >
                  {formatLocalizedNumber(reps)}
                </Text>
                <Button
                  variant="secondary"
                  className="w-14 h-14"
                  accessibilityLabel={t('repCounting.confirm.more', {
                    defaultValue: 'One rep more',
                  })}
                  onPress={() => setReps((n) => n + 1)}
                >
                  +
                </Button>
              </View>
              {tips && !formResult && (
                <Text className="text-text-secondary text-center">
                  {tipText(tips)}
                </Text>
              )}
            </View>

            {formResult && formExercise && (
              <View className="bg-raised rounded-2xl p-4 gap-3">
                <View className="items-center">
                  <FormHeightGraph
                    points={confirmedGraph}
                    width={Math.min(280, window.width - 72)}
                    height={64}
                  />
                </View>

                {formResult.reps.length > 0 && (
                  <View className="gap-1">
                    <View className="flex-row border-b border-border pb-1">
                      <Text className="flex-1 text-text-secondary text-xs font-semibold">
                        {t('repCounting.form.table.rep', {
                          defaultValue: 'Rep',
                        })}
                      </Text>
                      <Text className="flex-1 text-text-secondary text-xs font-semibold text-right">
                        {t('repCounting.form.table.lift', {
                          defaultValue: 'Lift',
                        })}
                      </Text>
                      <Text className="flex-1 text-text-secondary text-xs font-semibold text-right">
                        {t('repCounting.form.table.lower', {
                          defaultValue: 'Lower',
                        })}
                      </Text>
                      <Text className="flex-1 text-text-secondary text-xs font-semibold text-right">
                        {t('repCounting.form.table.speed', {
                          defaultValue: 'Vs 1',
                        })}
                      </Text>
                      <Text className="flex-1 text-text-secondary text-xs font-semibold text-right">
                        {t('repCounting.form.table.checks', {
                          defaultValue: 'Checks',
                        })}
                      </Text>
                    </View>
                    {formResult.reps.map((r) => {
                      const pct =
                        r.speedVsFirst !== null
                          ? Math.round((r.speedVsFirst - 1) * 100)
                          : null;
                      return (
                        <View key={r.rep} className="flex-row py-1">
                          <Text
                            className="flex-1 text-text-primary text-xs"
                            style={TABULAR}
                          >
                            {formatLocalizedNumber(r.rep)}
                          </Text>
                          <Text
                            className="flex-1 text-text-primary text-xs text-right"
                            style={TABULAR}
                          >
                            {r.liftMs !== null
                              ? t('repCounting.form.secondsShort', {
                                  defaultValue: '{{sec}}s',
                                  sec: formatLocalizedNumber(r.liftMs / 1000, {
                                    minimumFractionDigits: 1,
                                    maximumFractionDigits: 1,
                                  }),
                                })
                              : '—'}
                          </Text>
                          <Text
                            className="flex-1 text-text-primary text-xs text-right"
                            style={TABULAR}
                          >
                            {r.lowerMs !== null
                              ? t('repCounting.form.secondsShort', {
                                  defaultValue: '{{sec}}s',
                                  sec: formatLocalizedNumber(r.lowerMs / 1000, {
                                    minimumFractionDigits: 1,
                                    maximumFractionDigits: 1,
                                  }),
                                })
                              : '—'}
                          </Text>
                          <Text
                            className="flex-1 text-text-primary text-xs text-right"
                            style={TABULAR}
                          >
                            {pct !== null
                              ? `${pct > 0 ? '+' : ''}${formatLocalizedNumber(pct)}%`
                              : '—'}
                          </Text>
                          <Text className="flex-1 text-text-primary text-xs text-right">
                            {r.off.length === 0
                              ? '✓'
                              : r.off
                                  .map((id) => getFormCheckLabel(id, t))
                                  .join(', ')}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                )}

                <View className="gap-1">
                  {formatFormSummaryLines(formResult, t).map((line, idx) => (
                    <Text key={idx} className="text-text-primary text-xs">
                      {line}
                    </Text>
                  ))}
                </View>

                {formResult.cues.length > 0 && (
                  <View className="gap-1.5 pt-1">
                    {Array.from(new Set(formResult.cues.map((c) => c.id)))
                      .filter((id) => !dismissedCueIds.includes(id))
                      .map((cueId) => (
                        <Pressable
                          key={cueId}
                          onPress={() => {
                            setFormCheckDisabled(formExercise, cueId, true);
                            setDismissedCueIds((prev) => [...prev, cueId]);
                          }}
                          className="bg-background px-3 py-2 rounded-lg"
                        >
                          <Text className="text-text-secondary text-xs text-center">
                            {t('repCounting.form.cueWrong', {
                              defaultValue:
                                'This cue was wrong ({{check}}) — turn off for {{exercise}}',
                              check: getFormCheckLabel(cueId, t),
                              exercise: exerciseName,
                            })}
                          </Text>
                        </Pressable>
                      ))}
                  </View>
                )}

                <Text className="text-text-secondary text-xs text-center">
                  {safetyCopy.shortLine}
                </Text>
              </View>
            )}

            <View className="gap-3">
              <Button
                variant="secondary"
                className="py-3"
                onPress={() => {
                  holdConfirmed();
                  navigation.navigate('MovementReview', {
                    exerciseId,
                    exerciseName,
                  });
                }}
              >
                {t('repCounting.confirm.review', {
                  defaultValue: 'Review movement',
                })}
              </Button>
              <Button variant="primary" className="py-3" onPress={saveSet}>
                {entryId
                  ? t('repCounting.confirm.save', { defaultValue: 'Save set' })
                  : t('repCounting.confirm.done', { defaultValue: 'Done' })}
              </Button>
            </View>
          </ScrollView>
        )}
      </ScrollView>
    </View>
  );

  function tipText(value: FormTips): string {
    const depth = {
      shallower: t('repCounting.tips.shallower', {
        defaultValue: 'Not as deep as your guide',
      }),
      same: t('repCounting.tips.sameDepth', {
        defaultValue: 'Depth about the same',
      }),
      deeper: t('repCounting.tips.deeper', {
        defaultValue: 'Deeper than your guide',
      }),
    }[value.depth];
    const speed = {
      faster: t('repCounting.tips.faster', {
        defaultValue: 'faster than usual',
      }),
      same: t('repCounting.tips.sameSpeed', { defaultValue: 'usual speed' }),
      slower: t('repCounting.tips.slower', {
        defaultValue: 'slower than usual',
      }),
      slowing: t('repCounting.tips.slowing', {
        defaultValue: 'last reps slower',
      }),
    }[value.speed];
    return `${depth} · ${speed}`;
  }
}
