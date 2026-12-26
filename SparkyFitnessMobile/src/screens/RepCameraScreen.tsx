import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppState,
  Linking,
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
  createRepCounter,
  guessRepExercise,
  type BodyAnchor,
  type CameraGuide,
  type FramingReason,
  type FormTips,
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
import { formatLocalizedNumber } from '../localization/i18n';
import Button from '../components/ui/Button';
import PoseOverlay from '../components/repCounting/PoseOverlay';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useMovementGuides } from '../hooks/useMovementGuides';
import { heldRecording, holdRecording } from '../services/repRecordingHolder';
import {
  resolveLiveSetId,
  useActiveWorkoutStore,
} from '../stores/activeWorkoutStore';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'RepCamera'>;
type Phase = 'check' | 'countdown' | 'counting' | 'confirm';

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
  const defaults = REP_EXERCISE_DEFAULTS[exercise ?? 'squat'];
  const { guides } = useMovementGuides(exerciseId);
  const guide = guides.find((g) => g.source === 'camera')?.guide as
    CameraGuide | undefined;
  const joint = guide?.joint ?? defaults.joint;

  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [phase, setPhase] = useState<Phase>('check');
  const [countdown, setCountdown] = useState(3);
  const [foreground, setForeground] = useState(true);
  const [frame, setFrame] = useState<PoseFrame | null>(null);
  const [aspectRatio, setAspectRatio] = useState(0.75);
  const [reasons, setReasons] = useState<FramingReason[]>(['no_person']);
  const [dark, setDark] = useState(false);
  const [snapshot, setSnapshot] = useState<RepCounterSnapshot | null>(null);
  const [reps, setReps] = useState(0);
  const [tips, setTips] = useState<FormTips | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const counter = useRef<RepCounter | null>(null);
  const frames = useRef<PoseFrame[]>([]);
  const readySince = useRef<number | null>(null);
  const anchor = useRef<BodyAnchor | null>(null);
  const roll = useRef<number | undefined>(undefined);
  const spoken = useRef(0);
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
      if (state !== 'active') counter.current?.pause();
      else counter.current?.unpause();
    });
    return () => subscription.remove();
  }, []);

  const beginCountdown = useCallback(
    (ready: boolean) => {
      counter.current = createRepCounter({
        ...(guide ?? defaults),
        aspectRatio,
        range: guide?.range,
      });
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
    [guide, defaults, aspectRatio, entryId]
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
      const next = toPoseFrame(nativeEvent);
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
      if (state.count > spoken.current) {
        spoken.current = state.count;
        Speech.speak(String(state.count));
      }
    },
    [phase, defaults, guide, joint, beginCountdown]
  );

  const finish = () => {
    const result = counter.current?.finish();
    const count = result?.count ?? 0;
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

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingBottom: insets.bottom + 12 }}
    >
      {header}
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
          <>
            <View className="bg-raised rounded-2xl p-6 items-center gap-3">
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
              {tips && (
                <Text className="text-text-secondary text-center">
                  {tipText(tips)}
                </Text>
              )}
            </View>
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
          </>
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
