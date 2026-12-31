import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppState,
  Linking,
  Pressable,
  ScrollView,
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
  REP_EXERCISE_DEFAULTS,
  checkFraming,
  compareWithGuide,
  createFormEngine,
  createRepCounter,
  formCheckSetResultSchema,
  formExerciseFor,
  guessRepExercise,
  isWideStanceExercise,
  mirrorFrontCameraPose,
  type BodyAnchor,
  type CameraGuide,
  type FormCheckId,
  type FormSetResult,
  type FormSnapshot,
  type FormTips,
  type FormView,
  type FramingReason,
  type PoseFrame,
  type RepCounter,
  type RepCounterSnapshot,
} from '@workspace/shared';

import {
  PoseCameraView,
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
import { useMovementGuides } from '../hooks/useMovementGuides';
import { heldRecording, holdRecording } from '../services/repRecordingHolder';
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

  const exercise = guessRepExercise(exerciseName);
  const formExercise = formExerciseFor(exerciseName);
  const defaults = REP_EXERCISE_DEFAULTS[exercise ?? 'squat'];
  const { guides } = useMovementGuides(exerciseId);
  const guide = guides.find((g) => g.source === 'camera')?.guide as
    CameraGuide | undefined;
  const joint = guide?.joint ?? defaults.joint;

  const formCuesEnabled = useAppPreferencesStore((s) => s.formCuesEnabled);
  const formSpokenCuesEnabled = useAppPreferencesStore(
    (s) => s.formSpokenCuesEnabled
  );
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

  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [view, setView] = useState<FormView>(
    formExercise ? (formLastViewByExercise[formExercise] ?? 'front') : 'front'
  );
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
  const viewGuide = formExercise
    ? (guides.find((g) => g.source === 'camera' && g.view === view)?.guide as
        CameraGuide | undefined)
    : undefined;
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
      if (
        formExercise &&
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
        } catch (error) {
          addLog(`Failed to start form engine: ${String(error)}`, 'ERROR');
        }
      }

      frames.current = [];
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
      setPhase('counting');
    }, 1000);
    return () => clearTimeout(timer);
  }, [phase, countdown]);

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
      if (phase !== 'counting' || !counter.current) return;
      frames.current.push(next);
      if (frames.current.length > MAX_HELD_FRAMES) frames.current.shift();
      const state = counter.current.update(next);
      setSnapshot(state);

      let nextFormSnap: FormSnapshot | null = null;
      if (formEngine.current) {
        try {
          nextFormSnap = formEngine.current.update(next, state);
          formGraphPoints.current.push({
            timeMs: next.timeMs,
            height: nextFormSnap.height,
          });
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

      if (state.count > spoken.current) {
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

  const finish = () => {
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
    holdRecording({
      exerciseId,
      exerciseName,
      exercise,
      frames: frames.current,
      aspectRatio,
      confirmedReps: null,
    });
    if (teach) {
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
              />
            )}
          </View>
        </View>
      )}

      <View className="flex-1 px-5 pt-4 justify-between">
        {cameraError && (
          <Text className="text-text-danger-subtle text-center">
            {cameraError}
          </Text>
        )}
        {phase === 'check' && (
          <>
            {!exercise && !guide && (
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
                {t('repCounting.check.privacy', {
                  defaultValue:
                    'Nothing is recorded or uploaded. Please do not film other people.',
                })}
              </Text>
              {formExercise && formCuesEnabled && (
                <View className="mt-3 gap-2">
                  <View className="flex-row items-center gap-2">
                    <Text className="text-text-secondary text-sm">
                      {t('repCounting.form.viewLabel', {
                        defaultValue: 'Camera angle:',
                      })}
                    </Text>
                    {(['front', 'side'] as const).map((option) => (
                      <Pressable
                        key={option}
                        onPress={() => {
                          setView(option);
                          setFormLastView(formExercise, option);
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
                          : t('repCounting.counting', {
                              defaultValue: 'reps',
                            }))}
                    </Text>
                  </View>
                  <FormHeightGraph points={formGraph} />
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
                              ? `${pct > 0 ? '+' : ''}${pct}%`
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
      </View>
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
