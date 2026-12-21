import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, View, Text, Pressable } from 'react-native';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated from 'react-native-reanimated';
import { useCSSVariable } from 'uniwind';
import { DeleteRowAction } from './SwipeableDeleteRow';
import { useRowCollapse } from '../hooks/useRowCollapse';
import type { ExerciseSessionResponse } from '@workspace/shared';
import { canEditGroupedWorkout } from '@workspace/shared';
import Icon from './Icon';
import SafeImage from './SafeImage';
import {
  getWorkoutIcon,
  getSourceLabel,
  getWorkoutSummary,
  getFirstImage,
  isSessionCalorieExcluded,
  buildSessionSubtitle,
  getWorkoutSessionStatusLabel,
} from '../utils/workoutSession';
import type { GetImageSource } from '../hooks/useExerciseImageSource';
import {
  useDeleteExerciseEntry,
  useDeleteWorkout,
} from '../hooks/useExerciseMutations';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import Toast from 'react-native-toast-message';
import { discardWaitingRun } from '../offline/waitingRuns';

/**
 * Derived lifecycle status of a session (#1995 phase 1), as a badge color.
 * Only the actionable statuses badge the diary row; completed is the
 * default state of a logged session.
 */
const SESSION_STATUS_COLORS: Record<string, string> = {
  planned: '#64748B',
  in_progress: '#2563EB',
  partial: '#D97706',
};

interface SwipeableExerciseRowProps {
  session: ExerciseSessionResponse;
  entryDate: string;
  onPress?: () => void;
  getImageSource?: GetImageSource;
  weightUnit?: 'kg' | 'lbs';
  distanceUnit?: 'km' | 'miles';
  /** Logged on this phone and not on the server yet (#1983). */
  waitingToUpload?: boolean;
}

const SwipeableExerciseRow: React.FC<SwipeableExerciseRowProps> = ({
  session,
  entryDate,
  onPress,
  getImageSource,
  weightUnit = 'kg',
  distanceUnit = 'km',
  waitingToUpload = false,
}) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const swipeableRef = useRef<SwipeableMethods | null>(null);
  const invalidateCacheRef = useRef<() => void>(() => {});
  const { collapse, handleLayout, animatedStyle } = useRowCollapse(() =>
    invalidateCacheRef.current()
  );

  const [accentPrimary, textMuted, textSecondary] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
    '--color-text-secondary',
  ]) as [string, string, string];

  const onDeleteSuccess = () => {
    swipeableRef.current?.close();
    collapse();
  };

  const workoutDelete = useDeleteWorkout({
    sessionId: session.type === 'preset' ? session.id : '',
    entryDate,
    onSuccess: onDeleteSuccess,
  });
  const exerciseDelete = useDeleteExerciseEntry({
    entryId: session.type === 'individual' ? session.id : '',
    entryDate,
    onSuccess: onDeleteSuccess,
  });

  const {
    confirmAndDelete: confirmAndDeleteSaved,
    deleteEntry: deleteSavedEntry,
    invalidateCache,
  } = session.type === 'preset' ? workoutDelete : exerciseDelete;

  // A run saved on the phone is not on the server yet: removing it drops it
  // from the upload queue instead of deleting an entry the server lacks.
  const isWaitingRun = waitingToUpload && session.type === 'individual';
  const discardRun = () => {
    void discardWaitingRun(session.id)
      .then((removed) => {
        if (removed) {
          onDeleteSuccess();
        } else {
          // It finished uploading meanwhile, so it is an ordinary entry now.
          Toast.show({
            type: 'info',
            text1: t('offline.discardRun.notNow', {
              defaultValue: 'Already uploaded',
            }),
            text2: t('offline.discardRun.notNowHint', {
              defaultValue: 'Delete it again to remove it.',
            }),
          });
        }
      })
      .catch(() => {
        // The row stays, so the user can try again.
        Toast.show({
          type: 'error',
          text1: t('exerciseMutations.errors.deleteFailed', {
            defaultValue: 'Failed to delete',
          }),
          text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
        });
      });
  };
  const confirmDiscardRun = () => {
    Alert.alert(
      session.type === 'individual'
        ? (session.name ?? session.exercise_snapshot?.name ?? '')
        : '',
      t('offline.discardRun.message', {
        defaultValue:
          'Removing this run deletes it for good. If it has already reached your server it is deleted there too.',
      }),
      [
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: discardRun,
        },
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
      ]
    );
  };
  // The swipe action asks first; the long-press menu already has.
  const confirmAndDelete = isWaitingRun
    ? confirmDiscardRun
    : confirmAndDeleteSaved;
  const deleteEntry = isWaitingRun ? discardRun : deleteSavedEntry;

  // Keep the latest invalidateCache in a ref so the post-collapse callback
  // (run via runOnJS after the delete) always invokes the current one. Written
  // in an effect rather than during render so the value stays mutable to
  // React's compiler.
  useEffect(() => {
    invalidateCacheRef.current = invalidateCache;
  }, [invalidateCache]);

  const renderRightActions = () => (
    <DeleteRowAction
      onPress={confirmAndDelete}
      accessibilityLabel={t('exerciseRow.deleteExercise', {
        defaultValue: 'Delete exercise',
      })}
    />
  );

  const { name, duration, calories } = getWorkoutSummary(session, t);
  const sourceLabel = getSourceLabel(session.source);
  const calorieExcluded = isSessionCalorieExcluded(session);
  const canEdit = canEditGroupedWorkout(session.source);
  const iconName = getWorkoutIcon(session);
  const firstImage = getFirstImage(session);
  const imageSource =
    firstImage && getImageSource ? getImageSource(firstImage) : null;
  const subtitle = buildSessionSubtitle(
    session,
    duration,
    calories,
    t,
    weightUnit,
    distanceUnit,
    energyUnit
  );

  const handleLongPress = () => {
    Alert.alert(name, undefined, [
      {
        text: t('common.delete', { defaultValue: 'Delete' }),
        style: 'destructive',
        onPress: deleteEntry,
      },
      { text: t('common.cancel', { defaultValue: 'Cancel' }), style: 'cancel' },
    ]);
  };

  return (
    <Animated.View style={animatedStyle} onLayout={handleLayout}>
      <ReanimatedSwipeable
        ref={swipeableRef}
        renderRightActions={renderRightActions}
        overshootRight={false}
        rightThreshold={40}
      >
        <Pressable
          className="py-2.5 bg-surface"
          onPress={onPress}
          onLongPress={handleLongPress}
        >
          <View className="flex-row items-center">
            {/* Kept in step with the food row's thumbnail so the two diary
                row types line up rather than differing by a few pixels. */}
            <View
              className="mr-3 items-center justify-center"
              style={{ width: 56, height: 56 }}
            >
              <SafeImage
                source={imageSource}
                style={{ width: 56, height: 56, borderRadius: 8 }}
                fallback={
                  <Icon name={iconName} size={28} color={accentPrimary} />
                }
              />
            </View>
            <View className="flex-1">
              <View className="flex-row items-center justify-between">
                <Text
                  className="text-base font-semibold text-text-primary flex-1 mr-2"
                  numberOfLines={1}
                >
                  {name}
                </Text>
                <View className="flex-row items-center gap-2">
                  {waitingToUpload && (
                    <View
                      testID="waiting-to-upload-pill"
                      className="rounded-full px-1.5 py-0.5"
                      style={{ backgroundColor: `${textMuted}20` }}
                    >
                      <Text
                        className="text-xs font-medium"
                        style={{ color: textMuted }}
                      >
                        {t('offline.status.pending', {
                          defaultValue: 'Waiting to upload',
                        })}
                      </Text>
                    </View>
                  )}
                  {calorieExcluded && (
                    <View
                      testID="calorie-not-counted-pill"
                      className="rounded-full px-1.5 py-0.5"
                      style={{ backgroundColor: `${textMuted}20` }}
                    >
                      <Text
                        className="text-xs font-medium"
                        style={{ color: textMuted }}
                      >
                        {t('exerciseRow.notCounted', {
                          defaultValue: 'Not counted',
                        })}
                      </Text>
                    </View>
                  )}
                  {session.type === 'preset' &&
                    session.status != null &&
                    session.status !== 'completed' &&
                    SESSION_STATUS_COLORS[session.status] != null && (
                      <View
                        className="rounded-full px-1.5 py-0.5"
                        style={{
                          backgroundColor: `${SESSION_STATUS_COLORS[session.status]}20`,
                        }}
                      >
                        <Text
                          className="text-xs font-medium"
                          style={{
                            color: SESSION_STATUS_COLORS[session.status],
                          }}
                        >
                          {getWorkoutSessionStatusLabel(t, session.status)}
                        </Text>
                      </View>
                    )}
                  <View
                    className="rounded-full px-1.5 py-0.5"
                    style={{
                      backgroundColor: canEdit
                        ? `${accentPrimary}20`
                        : `${textMuted}20`,
                    }}
                  >
                    <Text
                      className="text-xs font-medium"
                      style={{ color: canEdit ? accentPrimary : textSecondary }}
                    >
                      {sourceLabel}
                    </Text>
                  </View>
                  <Icon name="chevron-forward" size={14} color={textMuted} />
                </View>
              </View>
              <Text
                className="text-sm text-text-secondary mt-0.5"
                numberOfLines={1}
              >
                {subtitle}
              </Text>
              {session.type === 'preset' && session.location ? (
                <View className="flex-row items-center mt-0.5">
                  <Icon name="location" size={12} color={textMuted} />
                  <Text
                    className="text-xs text-text-muted ml-1 flex-1"
                    numberOfLines={1}
                    accessibilityLabel={t('workoutDetail.labels.location', {
                      defaultValue: 'Gym / Location',
                    })}
                  >
                    {session.location}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </Pressable>
      </ReanimatedSwipeable>
    </Animated.View>
  );
};

export default SwipeableExerciseRow;
