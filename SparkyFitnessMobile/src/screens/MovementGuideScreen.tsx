import { useEffect, useState, useSyncExternalStore, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import Toast from 'react-native-toast-message';
import { guessRepExercise } from '@workspace/shared';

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
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'MovementGuide'>;
const VIDEO_FPS = 15;

export default function MovementGuideScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { exerciseId, exerciseName } = route.params;
  const { guides } = useMovementGuides(exerciseId);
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

  const pickVideo = async () => {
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
        exercise: guessRepExercise(exerciseName),
        frames,
        aspectRatio: result.frames[0]?.aspectRatio ?? 0.5625,
        confirmedReps: null,
        videoUri: uri,
      });
      kept = true;
      navigation.navigate('MovementReview', { exerciseId, exerciseName });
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

  const camera = guides.find((g) => g.source === 'camera');
  const saved = camera?.guide.kind === 'camera' ? camera.guide : null;
  const jointName = {
    knee: t('repCounting.joint.knee', { defaultValue: 'Knee' }),
    hip: t('repCounting.joint.hip', { defaultValue: 'Hip' }),
    elbow: t('repCounting.joint.elbow', { defaultValue: 'Elbow' }),
    shoulder: t('repCounting.joint.shoulder', { defaultValue: 'Shoulder' }),
  };
  const viewName = {
    front: t('repCounting.view.front', { defaultValue: 'Front' }),
    diagonal: t('repCounting.view.diagonal', { defaultValue: 'Diagonal' }),
    side: t('repCounting.view.side', { defaultValue: 'Side' }),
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
            {camera
              ? t('repCounting.guide.learned', {
                  count: camera.reps_taught,
                  defaultValue: 'Learned from {{count}} reps',
                  defaultValue_one: 'Learned from {{count}} rep',
                  defaultValue_other: 'Learned from {{count}} reps',
                })
              : t('repCounting.guide.notTaught', {
                  defaultValue:
                    'Not taught yet. Record or pick a video of about 10 reps.',
                })}
          </Text>
          {saved ? (
            <Text className="text-text-secondary">
              {t('repCounting.guide.summary', {
                defaultValue: 'Joint: {{joint}}. Filmed from: {{view}}.',
                joint: jointName[saved.joint],
                view: viewName[saved.view],
              })}
            </Text>
          ) : null}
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
