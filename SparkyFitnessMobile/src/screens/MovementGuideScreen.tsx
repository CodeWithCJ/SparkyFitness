import { useEffect, useState, useSyncExternalStore, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import Toast from 'react-native-toast-message';
import {
  MIN_GUIDE_REPS,
  summarizeCameraGuide,
  type DepthGoal,
  type MovementGuideResponse,
  resolveRepMovement,
} from '@workspace/shared';

import {
  isPoseTrackingAvailable,
  poseTracking,
  toPoseFrame,
} from '../../modules/pose-tracking';
import Button from '../components/ui/Button';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useMovementGuideMutations,
  useMovementGuides,
} from '../hooks/useMovementGuides';
import {
  heldRecording,
  subscribeRecording,
  deleteVideoCopy,
  holdRecording,
  releaseHeldVideo,
} from '../services/repRecordingHolder';
import { exportRepRecording } from '../services/exportRepRecording';
import { addLog } from '../services/LogService';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import {
  getFormCheckLabel,
  getFormSafetyNoticeCopy,
} from '../utils/formFeedbackCopy';
import { toLocalDateString } from '../utils/dateUtils';
import type { RootStackScreenProps } from '../types/navigation';

import { useExerciseMovementType } from '../hooks/useExerciseMovementType';
type Props = RootStackScreenProps<'MovementGuide'>;
const VIDEO_FPS = 15;

export default function MovementGuideScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { exerciseId, exerciseName } = route.params;
  const { guides } = useMovementGuides(exerciseId);
  const movementType = useExerciseMovementType(exerciseId);
  const movement = resolveRepMovement(exerciseName, movementType);
  const { remove } = useMovementGuideMutations();
  const [progress, setProgress] = useState<number | null>(null);
  const recording = useSyncExternalStore(subscribeRecording, heldRecording);
  const left = useRef(false);
  const hasRecording = recording?.exerciseId === exerciseId;

  useEffect(() => {
    left.current = false;
    const subscription = poseTracking?.addListener(
      'onProgress',
      ({ done, total }) => setProgress(total > 0 ? done / total : 0)
    );
    return () => {
      left.current = true;
      subscription?.remove();
      poseTracking?.cancelAnalysis();
      releaseHeldVideo();
    };
  }, []);

  const pickVideo = async (
    mode?: 'add' | 'replace',
    existingGuide?: MovementGuideResponse
  ) => {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
    });
    const uri = picked.canceled ? null : picked.assets[0]?.uri;
    if (!uri || !poseTracking) return;
    setProgress(0);
    // The picker's copy is ours to delete unless the holder takes it.
    let kept = false;
    try {
      const result = await poseTracking.analyzeVideo(uri, VIDEO_FPS);
      if (left.current) return;
      const frames = result.frames.map(toPoseFrame);
      if (!frames.some((frame) => frame.landmarks.length > 0)) {
        Alert.alert(
          t('repCounting.video.noPerson', {
            defaultValue: 'No person was found in that video',
          })
        );
        return;
      }
      holdRecording({
        exerciseId,
        exerciseName,
        exercise: movement.exercise,
        frames,
        aspectRatio: result.frames[0]?.aspectRatio ?? 0.5625,
        confirmedReps: null,
        videoUri: uri,
      });
      kept = true;
      navigation.navigate('MovementReview', {
        exerciseId,
        exerciseName,
        mode,
        existingGuide,
      });
    } catch (error) {
      const message = String(error);
      if (message.includes('cancelled')) return;
      addLog(`Reading a video failed: ${message}`, 'ERROR');
      Alert.alert(
        message.includes('too_long')
          ? t('repCounting.video.tooLong', {
              defaultValue: 'Trim the video to 2 minutes or less',
            })
          : t('repCounting.video.failed', {
              defaultValue: 'That video could not be read',
            })
      );
    } finally {
      if (!kept) deleteVideoCopy(uri);
      setProgress(null);
    }
  };

  const reset = () =>
    Alert.alert(
      t('repCounting.guide.reset', { defaultValue: 'Reset to default' }),
      t('repCounting.guide.resetConfirm', {
        defaultValue: 'This removes your saved guides for this exercise.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('repCounting.guide.reset', {
            defaultValue: 'Reset to default',
          }),
          style: 'destructive',
          onPress: () => remove.mutate(guides),
        },
      ]
    );

  const share = async () => {
    if (!recording) return;
    try {
      await exportRepRecording(recording);
    } catch (error) {
      addLog(`Exporting a rep recording failed: ${String(error)}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('repCounting.export.failed', {
          defaultValue: 'Could not export',
        }),
      });
    }
  };

  const header = useScreenHeader({
    title: t('repCounting.guide.title', { defaultValue: 'Movement guide' }),
    left: { kind: 'back' },
  });

  const { formExercise } = movement;
  const safetyCopy = getFormSafetyNoticeCopy(t);
  const formCuesEnabled = useAppPreferencesStore((s) => s.formCuesEnabled);
  const formSpokenCuesEnabled = useAppPreferencesStore(
    (s) => s.formSpokenCuesEnabled
  );
  const formDepthGoalByExercise = useAppPreferencesStore(
    (s) => s.formDepthGoalByExercise
  );
  const formDisabledChecksByExercise = useAppPreferencesStore(
    (s) => s.formDisabledChecksByExercise
  );
  const formGuideOutdatedBanner = useAppPreferencesStore(
    (s) => s.formGuideOutdatedBanner
  );
  const setFormCuesEnabled = useAppPreferencesStore(
    (s) => s.setFormCuesEnabled
  );
  const setFormSpokenCuesEnabled = useAppPreferencesStore(
    (s) => s.setFormSpokenCuesEnabled
  );
  const setFormDepthGoal = useAppPreferencesStore((s) => s.setFormDepthGoal);
  const setFormCheckDisabled = useAppPreferencesStore(
    (s) => s.setFormCheckDisabled
  );
  const setFormGuideOutdatedBanner = useAppPreferencesStore(
    (s) => s.setFormGuideOutdatedBanner
  );
  const disabledChecks = formExercise
    ? (formDisabledChecksByExercise[formExercise] ?? [])
    : [];
  const depthGoal: DepthGoal = formExercise
    ? (formDepthGoalByExercise[formExercise] ?? 'usual')
    : 'usual';

  const cameraGuides = guides.filter((g) => g.source === 'camera');
  const hasLegacyGuide = cameraGuides.some(
    (g) => g.guide.kind === 'camera' && !g.guide.form
  );
  const jointName = {
    knee: t('repCounting.joint.knee', { defaultValue: 'Knee' }),
    hip: t('repCounting.joint.hip', { defaultValue: 'Hip' }),
    elbow: t('repCounting.joint.elbow', { defaultValue: 'Elbow' }),
    shoulder: t('repCounting.joint.shoulder', { defaultValue: 'Shoulder' }),
  };
  const viewName: Record<string, string> = {
    front: t('repCounting.view.front', { defaultValue: 'Front' }),
    diagonal: t('repCounting.view.diagonal', { defaultValue: 'Diagonal' }),
    side: t('repCounting.view.side', { defaultValue: 'Side' }),
    wrist: t('repCounting.view.wrist', { defaultValue: 'Wrist' }),
  };

  const confirmDeleteAngle = (guide: (typeof cameraGuides)[number]) => {
    const angleLabel = viewName[guide.view];
    Alert.alert(
      t('repCounting.guide.deleteAngleTitle', {
        defaultValue: 'Remove {{angle}} guide?',
        angle: angleLabel,
      }),
      t('repCounting.guide.deleteAngleConfirm', {
        defaultValue: 'This removes the saved {{angle}} movement guide.',
        angle: angleLabel,
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () => remove.mutate([guide]),
        },
      ]
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          gap: 14,
          paddingBottom: insets.bottom + 24,
        }}
      >
        <Text className="text-text-primary text-2xl font-bold">
          {exerciseName}
        </Text>
        <View className="bg-raised rounded-2xl p-4 gap-3">
          <Text className="text-text-primary text-lg font-bold">
            {t('repCounting.guide.camera', { defaultValue: 'Camera guide' })}
          </Text>
          <Text className="text-text-secondary">
            {cameraGuides.length > 0
              ? t('repCounting.guide.anglesCount', {
                  defaultValue: '{{count}} angle guides saved',
                  defaultValue_one: '{{count}} angle guide saved',
                  defaultValue_other: '{{count}} angle guides saved',
                  count: cameraGuides.length,
                })
              : t('repCounting.guide.notTaughtYet', {
                  min: MIN_GUIDE_REPS,
                  defaultValue:
                    'Not taught yet. {{min}} clear reps per angle are enough to start. 5 to 10 is better.',
                })}
          </Text>
          {formGuideOutdatedBanner && (
            <View className="bg-bg-warning border border-border rounded-xl p-3 flex-row items-center justify-between gap-2">
              <Text className="text-text-warning text-xs flex-1">
                {t('repCounting.guide.serverOutdated', {
                  defaultValue:
                    'Saved for counting. Update your server to save form checks.',
                })}
              </Text>
              <Pressable onPress={() => setFormGuideOutdatedBanner(false)}>
                <Text className="text-text-secondary text-xs font-semibold">
                  {t('common.dismiss', { defaultValue: 'Dismiss' })}
                </Text>
              </Pressable>
            </View>
          )}
          {hasLegacyGuide && formExercise && (
            <Text className="text-text-secondary text-xs">
              {t('repCounting.guide.legacyPrompt', {
                defaultValue:
                  'This guide was saved before form tracking. Record or pick a new video to add form reference checks.',
              })}
            </Text>
          )}
          {cameraGuides.map((entry) => {
            const saved = entry.guide.kind === 'camera' ? entry.guide : null;
            if (!saved) return null;
            const facts = summarizeCameraGuide(
              saved,
              entry.reps_taught,
              entry.updated_at
            );
            const dateText = entry.updated_at
              ? toLocalDateString(entry.updated_at)
              : '';
            return (
              <View
                key={entry.id}
                className="bg-background rounded-xl p-3 gap-2"
              >
                <View className="flex-row items-center justify-between">
                  <Text className="text-text-primary font-semibold">
                    {viewName[saved.view]}
                  </Text>
                  <Text className="text-text-secondary text-xs">
                    {t('repCounting.guide.learned', {
                      count: entry.reps_taught,
                      defaultValue: 'Learned from {{count}} reps',
                      defaultValue_one: 'Learned from {{count}} rep',
                      defaultValue_other: 'Learned from {{count}} reps',
                    })}
                    {dateText ? ` · ${dateText}` : ''}
                  </Text>
                </View>
                <Text className="text-text-secondary text-xs">
                  {t('repCounting.guide.summary', {
                    defaultValue: 'Joint: {{joint}}. Filmed from: {{view}}.',
                    joint: jointName[saved.joint],
                    view: viewName[saved.view],
                  })}
                  {facts.hasForm
                    ? ` · ${t('repCounting.guide.formIncluded', {
                        defaultValue: 'Form checks included',
                      })}`
                    : ''}
                </Text>
                {facts.hasForm ? (
                  <View className="gap-0.5">
                    {facts.depth && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.factDepth', {
                          defaultValue:
                            'Depth: hips drop {{usual}}% of their standing height (varied by {{varied}}%)',
                          usual: facts.depth.usualPct,
                          varied: facts.depth.variedPct,
                        })}
                      </Text>
                    )}
                    {facts.formPace && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.factPace', {
                          defaultValue: 'Pace: {{lower}}s down, {{lift}}s up',
                          lower: facts.formPace.lowerSec,
                          lift: facts.formPace.liftSec,
                        })}
                      </Text>
                    )}
                    {facts.lean && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.factLean', {
                          defaultValue:
                            'Lean: {{usual}}° (varied by {{varied}}°)',
                          usual: facts.lean.usualDeg,
                          varied: facts.lean.variedDeg,
                        })}
                      </Text>
                    )}
                    {facts.heels && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.factHeels', {
                          defaultValue:
                            'Heels: {{usual}}° lift (varied by {{varied}}°)',
                          usual: facts.heels.usualDeg,
                          varied: facts.heels.variedDeg,
                        })}
                      </Text>
                    )}
                    {facts.straight && (
                      <Text className="text-text-secondary text-xs">
                        {t('repCounting.guide.factStraight', {
                          defaultValue:
                            'Standing straight: {{usual}}° (varied by {{varied}}°)',
                          usual: facts.straight.usualDeg,
                          varied: facts.straight.variedDeg,
                        })}
                      </Text>
                    )}
                  </View>
                ) : (
                  <Text className="text-text-secondary text-xs">
                    {t('repCounting.guide.legacyFacts', {
                      defaultValue: 'Bend range: {{deg}}°{{pace}}',
                      deg: facts.bendRangeDeg,
                      pace:
                        facts.paceSec !== null
                          ? `, ${t('repCounting.guide.legacyPace', {
                              defaultValue: '{{sec}}s per rep',
                              sec: facts.paceSec,
                            })}`
                          : '',
                    })}
                  </Text>
                )}
                <View className="flex-row gap-2">
                  <Button
                    variant="secondary"
                    className="flex-1 py-2"
                    onPress={() => void pickVideo('add', entry)}
                  >
                    {t('repCounting.guide.addReps', {
                      defaultValue: 'Add reps',
                    })}
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1 py-2"
                    onPress={() => void pickVideo('replace', entry)}
                  >
                    {t('repCounting.guide.replace', {
                      defaultValue: 'Replace',
                    })}
                  </Button>
                  <Button
                    variant="ghost"
                    className="px-3 py-2"
                    onPress={() => confirmDeleteAngle(entry)}
                  >
                    {t('common.delete', { defaultValue: 'Delete' })}
                  </Button>
                </View>
                {entry.reps_taught < 5 && (
                  <Text className="text-text-secondary text-xs">
                    {t('repCounting.guide.lowRepsHint', {
                      reps: entry.reps_taught,
                      defaultValue:
                        'Learned from only {{reps}} reps. Add reps to make it more reliable.',
                    })}
                  </Text>
                )}
              </View>
            );
          })}
          {!isPoseTrackingAvailable ? (
            <Text className="text-text-warning">
              {t('repCounting.unavailable', {
                defaultValue:
                  'This build of the app cannot count with the camera yet.',
              })}
            </Text>
          ) : progress !== null ? (
            <View className="flex-row items-center justify-between">
              <Text className="text-text-primary">
                {t('repCounting.video.reading', {
                  defaultValue: 'Reading video… {{percent}}%',
                  percent: Math.round(progress * 100),
                })}
              </Text>
              <Button
                variant="ghost"
                onPress={() => poseTracking?.cancelAnalysis()}
              >
                {t('common.cancel', { defaultValue: 'Cancel' })}
              </Button>
            </View>
          ) : (
            <View className="flex-row gap-3">
              <Button
                variant="outline"
                className="flex-1 py-3"
                onPress={() =>
                  navigation.navigate('RepCamera', {
                    exerciseId,
                    exerciseName,
                    teach: true,
                  })
                }
              >
                {t('repCounting.guide.record', { defaultValue: 'Record' })}
              </Button>
              <Button
                variant="outline"
                className="flex-1 py-3"
                onPress={() => void pickVideo()}
              >
                {t('repCounting.guide.pickVideo', {
                  defaultValue: 'Pick video',
                })}
              </Button>
            </View>
          )}
        </View>
        {(formExercise || guides.some((g) => g.source === 'camera')) && (
          <View className="bg-raised rounded-2xl p-4 gap-3">
            <Text className="text-text-primary text-base font-bold">
              {t('repCounting.form.settingsTitle', {
                defaultValue: 'Form feedback settings',
              })}
            </Text>
            <View className="flex-row items-center justify-between">
              <Text className="text-text-primary text-sm">
                {t('repCounting.form.enableCues', {
                  defaultValue: 'Live form cues',
                })}
              </Text>
              <Switch
                value={formCuesEnabled}
                onValueChange={setFormCuesEnabled}
              />
            </View>
            <View className="flex-row items-center justify-between">
              <Text className="text-text-primary text-sm">
                {t('repCounting.form.enableSpokenCues', {
                  defaultValue: 'Spoken form cues',
                })}
              </Text>
              <Switch
                value={formSpokenCuesEnabled}
                onValueChange={setFormSpokenCuesEnabled}
              />
            </View>
            {formExercise && (
              <View className="gap-1.5">
                <Text className="text-text-secondary text-xs">
                  {t('repCounting.form.depthGoalLabel', {
                    defaultValue: 'Depth goal',
                  })}
                </Text>
                <View className="flex-row gap-2">
                  {(['usual', 'parallel', 'deeper'] as const).map((goal) => (
                    <Pressable
                      key={goal}
                      onPress={() => setFormDepthGoal(formExercise, goal)}
                      className={`flex-1 py-1.5 rounded-full items-center ${
                        depthGoal === goal ? 'bg-accent-fill' : 'bg-background'
                      }`}
                    >
                      <Text
                        className={`text-xs font-medium ${
                          depthGoal === goal
                            ? 'text-on-accent'
                            : 'text-text-primary'
                        }`}
                      >
                        {goal === 'usual'
                          ? t('repCounting.form.depthUsual', {
                              defaultValue: 'Usual',
                            })
                          : goal === 'parallel'
                            ? t('repCounting.form.depthParallel', {
                                defaultValue: 'Parallel',
                              })
                            : t('repCounting.form.depthDeeper', {
                                defaultValue: 'Deeper',
                              })}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}
            {disabledChecks.length > 0 && (
              <View className="gap-1.5">
                <Text className="text-text-secondary text-xs">
                  {t('repCounting.form.disabledChecksLabel', {
                    defaultValue: 'Turned off checks (tap to turn back on)',
                  })}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {disabledChecks.map((checkId) => (
                    <Pressable
                      key={checkId}
                      onPress={() => {
                        if (formExercise) {
                          setFormCheckDisabled(formExercise, checkId, false);
                        }
                      }}
                      className="bg-background px-3 py-1 rounded-full"
                    >
                      <Text className="text-text-primary text-xs">
                        {getFormCheckLabel(checkId, t)} ×
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}
            <Text className="text-text-secondary text-xs">
              {safetyCopy.shortLine}
            </Text>
          </View>
        )}
        <SettingsRowGroup>
          <SettingsRow
            title={t('repCounting.export.title', {
              defaultValue: 'Export recording',
            })}
            subtitle={
              hasRecording
                ? t('repCounting.export.contents', {
                    defaultValue:
                      'Body points, rep count, exercise name and phone type. No video or personal details.',
                  })
                : t('repCounting.export.none', {
                    defaultValue: 'Record or pick a video first',
                  })
            }
            onPress={hasRecording ? () => void share() : undefined}
          />
          <SettingsRow
            title={t('repCounting.guide.reset', {
              defaultValue: 'Reset to default',
            })}
            onPress={guides.length > 0 ? reset : undefined}
          />
        </SettingsRowGroup>
        <Text className="text-text-secondary text-sm">
          {t('repCounting.guide.privacy', {
            defaultValue:
              'Videos stay on this phone and are not kept by SparkyFitness. Only the movement guide is saved. Only use videos you may use.',
          })}
        </Text>
      </ScrollView>
    </View>
  );
}
