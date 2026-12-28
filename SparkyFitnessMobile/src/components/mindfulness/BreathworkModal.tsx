import React, { useState, useEffect, useCallback } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Alert,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import {
  advanceBreath,
  BUILTIN_BREATHING_PATTERN_KEYS,
  CUSTOM_BREATHING_PATTERN_KEY,
  formatBreathTiming,
  isBuiltinBreathingPatternKey,
  resolveBreathingPattern,
  startBreath,
  type BreathTiming,
  type ResolvedBreathingPattern,
  type SessionBreathPattern,
} from '@workspace/shared';
import FullScreenModalBody from '../FullScreenModalBody';
import Icon from '../Icon';
import { CustomBreathForm } from './CustomBreathForm';
import { useBreathingPatterns } from '../../hooks/useBreathingPatterns';
import { useSaveOncePerRun } from '../../hooks/useSaveOncePerRun';
import {
  breathingPatternName,
  breathPhasePrompt,
  builtinPatternDescription,
  builtinPatternName,
} from '../../utils/breathingPatterns';

interface BreathworkModalProps {
  visible: boolean;
  onClose: () => void;
  onSave: (
    durationSeconds: number,
    sessionType: string,
    breathPattern: SessionBreathPattern
  ) => void | Promise<unknown>;
}

export const BreathworkModal: React.FC<BreathworkModalProps> = ({
  visible,
  onClose,
  onSave,
}) => {
  const { t } = useTranslation();
  const [textPrimary] = useCSSVariable(['--color-text-primary']) as [string];
  const { patterns, canSave, savePattern, deletePattern, isSaving } =
    useBreathingPatterns({ enabled: visible });

  // A built-in pattern's key, a saved pattern's id, or `custom`.
  const [choice, setChoice] = useState<string>('box');
  const [customTiming, setCustomTiming] = useState<BreathTiming>({
    inhale: 4,
    hold_in: 0,
    exhale: 6,
    hold_out: 0,
  });
  const [customName, setCustomName] = useState('');
  const isCustom = choice === CUSTOM_BREATHING_PATTERN_KEY;
  const savedPattern = patterns.find(({ id }) => id === choice);

  // The pattern of the run in progress, held so nothing can change it midway.
  const [runPattern, setRunPattern] = useState<ResolvedBreathingPattern | null>(
    null
  );
  const pattern =
    runPattern ?? resolveBreathingPattern(choice, patterns, customTiming);

  const [isActive, setIsActive] = useState(false);
  const [breath, setBreath] = useState(() => startBreath(pattern));
  const { phase } = breath;
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const scale = useSharedValue(1);
  const opacity = useSharedValue(0.7);

  const triggerHaptic = useCallback((style: Haptics.ImpactFeedbackStyle) => {
    try {
      Haptics.impactAsync(style);
    } catch {
      // Haptics not supported on device
    }
  }, []);

  const resetState = () => {
    setIsActive(false);
    setRunPattern(null);
    setElapsedSeconds(0);
  };

  // Declarative animation driven by breathing phase
  useEffect(() => {
    if (!isActive || !runPattern) {
      scale.value = withTiming(1, { duration: 300 });
      opacity.value = withTiming(0.7, { duration: 300 });
      return;
    }

    if (phase === 'inhale') {
      scale.value = withTiming(1.6, {
        duration: runPattern.inhale * 1000,
        easing: Easing.inOut(Easing.ease),
      });
      opacity.value = withTiming(1, { duration: runPattern.inhale * 1000 });
      triggerHaptic(Haptics.ImpactFeedbackStyle.Heavy);
    } else if (phase === 'exhale') {
      scale.value = withTiming(1, {
        duration: runPattern.exhale * 1000,
        easing: Easing.inOut(Easing.ease),
      });
      opacity.value = withTiming(0.6, { duration: runPattern.exhale * 1000 });
      triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    } else {
      triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    }
  }, [phase, isActive, runPattern, triggerHaptic, scale, opacity]);

  useEffect(() => {
    if (!isActive || !runPattern) return;
    const timer = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
      setBreath((prev) => advanceBreath(runPattern, prev));
    }, 1000);
    return () => clearInterval(timer);
  }, [isActive, runPattern]);

  const startSession = () => {
    setRunPattern(pattern);
    // Resuming begins a new breath and keeps the ones already counted.
    setBreath((prev) => startBreath(pattern, runPattern ? prev.cycles : 0));
    setIsActive(true);
  };

  const pauseSession = () => {
    setIsActive(false);
  };

  const canFinish = elapsedSeconds > 0;
  // Finish stays on screen while the save runs: one run is logged once.
  const saveRunOnce = useSaveOncePerRun(canFinish);
  const handleFinish = () =>
    saveRunOnce(
      () => onSave(elapsedSeconds, 'breathwork', pattern),
      () => {
        resetState();
        onClose();
      }
    );

  const handleClose = () => {
    resetState();
    onClose();
  };

  const circleAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: opacity.value,
  }));

  // An alert, since a toast would show behind this full-screen modal.
  const showError = () =>
    Alert.alert(
      t('common.error', { defaultValue: 'Error' }),
      t('common.tryAgain', { defaultValue: 'Please try again.' })
    );

  const handleSavePattern = async () => {
    try {
      const saved = await savePattern({
        name: customName.trim(),
        ...customTiming,
      });
      // Null: another account took over while it saved, so it is not theirs.
      if (saved) setChoice(saved.id);
    } catch {
      showError();
    }
  };

  const handleEditSaved = () => {
    if (!savedPattern) return;
    const { name, inhale, hold_in, exhale, hold_out } = savedPattern;
    setCustomTiming({ inhale, hold_in, exhale, hold_out });
    setCustomName(name);
    setChoice(CUSTOM_BREATHING_PATTERN_KEY);
  };

  const handleDeleteSaved = () => {
    if (!savedPattern) return;
    const { id, name } = savedPattern;
    Alert.alert(
      t('mindfulness.breathwork.deletePatternTitle', {
        name,
        defaultValue: 'Delete “{{name}}”?',
      }),
      t('mindfulness.breathwork.deletePatternDescription', {
        defaultValue: 'Sessions you already logged with it stay as they are.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () => {
            deletePattern(id).then(
              () => setChoice((current) => (current === id ? 'box' : current)),
              showError
            );
          },
        },
      ]
    );
  };

  const choices = [
    ...BUILTIN_BREATHING_PATTERN_KEYS.map((key) => ({
      id: key as string,
      label: builtinPatternName(key, t),
    })),
    ...patterns.map(({ id, name }) => ({ id, label: name })),
    {
      id: CUSTOM_BREATHING_PATTERN_KEY,
      label: t('mindfulness.breathwork.customName', { defaultValue: 'Custom' }),
    },
  ];
  // A run that has started is frozen, so its pattern is not picked again.
  const isPicking = !isActive && elapsedSeconds === 0 && runPattern === null;

  const formatMinutesSeconds = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  return (
    <Modal
      supportedOrientations={['portrait', 'landscape']}
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={handleClose}
    >
      <FullScreenModalBody className="justify-between px-6">
        {/* Header */}
        <View className="flex-row justify-between items-center">
          <View className="flex-1 mr-3">
            <Text className="text-text-primary text-xl font-bold">
              {t('mindfulness.breathwork.title', {
                defaultValue: 'Breathwork',
              })}
            </Text>
            <Text className="text-text-secondary text-xs mt-0.5">
              {breathingPatternName(pattern, t)} •{' '}
              {isBuiltinBreathingPatternKey(pattern.key)
                ? builtinPatternDescription(pattern.key, t)
                : formatBreathTiming(pattern)}
            </Text>
          </View>
          <TouchableOpacity
            onPress={handleClose}
            className="p-2 rounded-full bg-surface border border-border-subtle"
            accessibilityRole="button"
            accessibilityLabel={t('common.close', { defaultValue: 'Close' })}
          >
            <Icon name="close" size={20} color={textPrimary} />
          </TouchableOpacity>
        </View>

        {/* Scrolls in a short landscape window, so the actions stay reachable. */}
        <KeyboardAwareScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          bottomOffset={16}
          contentContainerClassName="flex-grow justify-center"
          showsVerticalScrollIndicator={false}
        >
          {/* Pattern picker (only before a run) */}
          {isPicking && (
            <View className="flex-row flex-wrap justify-center gap-2 my-2">
              {choices.map(({ id, label }) => {
                const isSelected = id === choice;
                return (
                  <TouchableOpacity
                    key={id}
                    onPress={() => setChoice(id)}
                    className={`max-w-full px-3 py-1.5 rounded-full border ${
                      isSelected
                        ? 'bg-blue-500/20 border-blue-500'
                        : 'bg-surface border-border-subtle'
                    }`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <Text
                      numberOfLines={1}
                      className={`text-xs font-semibold ${
                        isSelected
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-text-secondary'
                      }`}
                    >
                      {label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {isPicking && savedPattern && (
            <View className="flex-row justify-center gap-6">
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={handleEditSaved}
                className="flex-row items-center gap-1.5 p-2"
                accessibilityRole="button"
              >
                <Icon name="pencil" size={14} color={textPrimary} />
                <Text className="text-text-primary text-sm">
                  {t('mindfulness.breathwork.editPattern', {
                    defaultValue: 'Edit pattern',
                  })}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={handleDeleteSaved}
                className="flex-row items-center gap-1.5 p-2"
                accessibilityRole="button"
              >
                <Icon name="trash" size={14} color="#EF4444" />
                <Text className="text-red-500 text-sm">
                  {t('mindfulness.breathwork.deletePattern', {
                    defaultValue: 'Delete pattern',
                  })}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {isPicking && isCustom && (
            <CustomBreathForm
              timing={customTiming}
              onChangeTiming={setCustomTiming}
              name={customName}
              onChangeName={setCustomName}
              onSave={canSave ? handleSavePattern : undefined}
              isSaving={isSaving}
            />
          )}

          {/* Central Animated Breathing Bubble */}
          <View className="items-center justify-center my-auto">
            <Animated.View
              style={[styles.breathingCircle, circleAnimatedStyle]}
            >
              <View style={styles.breathingInnerCircle} />
            </Animated.View>

            <View className="absolute items-center">
              <Text className="text-text-primary text-3xl font-extrabold tracking-wider">
                {isActive
                  ? breathPhasePrompt(phase, t)
                  : t('mindfulness.breathwork.ready', {
                      defaultValue: 'Ready',
                    })}
              </Text>
              {isActive && (
                <Text className="text-blue-600 dark:text-blue-400 text-4xl font-bold mt-2">
                  {breath.secondsLeft}
                </Text>
              )}
            </View>
          </View>

          {/* Stats Bar */}
          <View className="flex-row justify-around py-3 bg-surface rounded-2xl border border-border-subtle">
            <View className="items-center">
              <Text className="text-text-secondary text-xs">
                {t('mindfulness.breathwork.time', { defaultValue: 'Time' })}
              </Text>
              <Text className="text-text-primary text-base font-semibold mt-0.5">
                {formatMinutesSeconds(elapsedSeconds)}
              </Text>
            </View>
            <View className="items-center">
              <Text className="text-text-secondary text-xs">
                {t('mindfulness.breathwork.cycles', { defaultValue: 'Cycles' })}
              </Text>
              <Text className="text-text-primary text-base font-semibold mt-0.5">
                {runPattern ? breath.cycles : 0}
              </Text>
            </View>
          </View>
        </KeyboardAwareScrollView>

        {/* Actions */}
        <View className="flex-row gap-3 mt-4">
          {!isActive ? (
            <TouchableOpacity
              onPress={startSession}
              className="flex-1 bg-blue-600 py-4 rounded-2xl items-center"
              accessibilityRole="button"
            >
              <Text className="text-white font-bold text-base">
                {elapsedSeconds > 0
                  ? t('mindfulness.breathwork.resume', {
                      defaultValue: 'Resume',
                    })
                  : t('mindfulness.breathwork.start', {
                      defaultValue: 'Start Breathing',
                    })}
              </Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={pauseSession}
              className="flex-1 bg-amber-600 py-4 rounded-2xl items-center"
              accessibilityRole="button"
            >
              <Text className="text-white font-bold text-base">
                {t('mindfulness.breathwork.pause', { defaultValue: 'Pause' })}
              </Text>
            </TouchableOpacity>
          )}

          {canFinish && (
            <TouchableOpacity
              onPress={handleFinish}
              className="flex-1 bg-emerald-600 py-4 rounded-2xl items-center"
              accessibilityRole="button"
            >
              <Text className="text-white font-bold text-base">
                {t('mindfulness.breathwork.finishAndSave', {
                  defaultValue: 'Finish & Save',
                })}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </FullScreenModalBody>
    </Modal>
  );
};

const styles = StyleSheet.create({
  breathingCircle: {
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(59, 130, 246, 0.25)',
    borderWidth: 2,
    borderColor: 'rgba(96, 165, 250, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#60A5FA',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 25,
  },
  breathingInnerCircle: {
    width: 170,
    height: 170,
    borderRadius: 85,
    backgroundColor: 'rgba(59, 130, 246, 0.15)',
  },
});
