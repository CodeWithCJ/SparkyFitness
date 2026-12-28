import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native';
import { getLocales } from 'expo-localization';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import { useCSSVariable } from 'uniwind';
import { Easing, useSharedValue, withTiming } from 'react-native-reanimated';
import {
  FOOD_ESTIMATE_TEXT_MAX_LENGTH,
  type FoodPhotoEstimateResponse,
} from '@workspace/shared';
import Button from '../components/ui/Button';
import FormInput from '../components/FormInput';
import ServerGate from '../components/ServerGate';
import Icon from '../components/Icon';
import SegmentedControl, { type Segment } from '../components/SegmentedControl';
import VoiceWaveform from '../components/chat/VoiceWaveform';
import { useEstimateFoodPhoto } from '../hooks/useEstimateFoodPhoto';
import { usePreferences } from '../hooks/usePreferences';
import { useHeaderActionColors } from '../hooks/useHeaderActionColors';
import { activeAiServiceSettingQueryKey } from '../hooks/queryKeys';
import {
  useVoiceInputLifecycle,
  type VoiceCancellationReason,
} from '../hooks/useVoiceInputLifecycle';
import { addLog } from '../services/LogService';
import { parseDecimalInput, DECIMAL_INPUT_REGEX } from '../utils/numericInput';
import { mapEstimateError } from '../utils/foodPhotoEstimate';
import { resolveSpeechLocale } from '../utils/speechLocale';
import { formatLocalizedNumber } from '../localization';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type {
  FoodPhotoFlowScreenProps,
  RootStackParamList,
} from '../types/navigation';
import { closeFoodPhotoFlow } from '../utils/closeFoodPhotoFlow';
import { createDuplicatePressGuard } from '../utils/duplicatePress';

type Props = FoodPhotoFlowScreenProps<'Describe'>;

const MAX_DESCRIPTION = FOOD_ESTIMATE_TEXT_MAX_LENGTH;

const FoodDescribeScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [accentPrimary, textPrimary, raised, dangerColor] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-primary',
    '--color-raised',
    '--color-text-danger-subtle',
  ]) as [string, string, string, string];
  const { backColor } = useHeaderActionColors();

  const { date, mealTypeId } = route.params;

  const [description, setDescription] = useState(
    route.params.initialDescription ?? ''
  );
  const [totalWeight, setTotalWeight] = useState(
    route.params.initialTotalWeight ?? ''
  );
  const [weightUnit, setWeightUnit] = useState<'g' | 'oz'>(
    route.params.initialWeightUnit ?? 'g'
  );

  const mutation = useEstimateFoodPhoto();
  const { preferences } = usePreferences();
  const voiceInputEnabled =
    !!preferences && preferences.voice_input_enabled !== false;

  const recognitionAvailable = useMemo(() => {
    try {
      return ExpoSpeechRecognitionModule.isRecognitionAvailable();
    } catch {
      return false;
    }
  }, []);
  const showVoiceInput = voiceInputEnabled && recognitionAvailable;

  const weightUnits: Segment<'g' | 'oz'>[] = [
    { key: 'g', label: t('foodPhotoImprove.grams', { defaultValue: 'grams' }) },
    {
      key: 'oz',
      label: t('foodPhotoImprove.ounces', { defaultValue: 'ounces' }),
    },
  ];

  const [recording, setRecording] = useState(false);
  const voiceLevel = useSharedValue(0);
  const handleVoiceVolume = useCallback(
    (volume: number) => {
      const normalized = Number.isFinite(volume)
        ? Math.max(0, Math.min(1, volume))
        : 0;
      const target = Math.max(0, (normalized - 0.08) / 0.92);
      // Reanimated shared values are intentionally mutable outside React renders.
      // eslint-disable-next-line react-hooks/immutability
      voiceLevel.value = withTiming(target, {
        duration: target > voiceLevel.value ? 100 : 280,
        easing: Easing.out(Easing.cubic),
      });
    },
    [voiceLevel]
  );

  const activeRef = useRef(false);
  const baseTextRef = useRef('');
  const finalTranscriptRef = useRef('');
  // Bumped whenever dictation is cancelled, so a start still waiting on the
  // permission prompt never begins after the screen was left.
  const dictationSessionRef = useRef(0);
  const descriptionRef = useRef(description);
  useEffect(() => {
    descriptionRef.current = description;
  }, [description]);

  const finishDictation = useCallback(() => {
    activeRef.current = false;
    setRecording(false);
    // eslint-disable-next-line react-hooks/immutability
    voiceLevel.value = 0;
  }, [voiceLevel]);

  const cancelDictation = useCallback(
    (reason: VoiceCancellationReason) => {
      dictationSessionRef.current += 1;
      activeRef.current = false;
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        // Recognition may already be released on unmount.
      }
      if (reason !== 'unmount') finishDictation();
    },
    [finishDictation]
  );
  useVoiceInputLifecycle(cancelDictation);

  useSpeechRecognitionEvent('result', (event) => {
    if (!activeRef.current) return;
    const transcript = event.results[0]?.transcript?.trim() ?? '';
    if (!transcript) return;
    if (event.isFinal) {
      finalTranscriptRef.current = [finalTranscriptRef.current, transcript]
        .filter(Boolean)
        .join(' ');
    }
    const recognized = event.isFinal
      ? finalTranscriptRef.current
      : [finalTranscriptRef.current, transcript].filter(Boolean).join(' ');
    setDescription(
      [baseTextRef.current, recognized]
        .filter(Boolean)
        .join(' ')
        .slice(0, MAX_DESCRIPTION)
    );
  });

  useSpeechRecognitionEvent('volumechange', (event) => {
    if (activeRef.current) {
      handleVoiceVolume(Math.max(0, Math.min(1, (event.value + 2) / 12)));
    }
  });

  useSpeechRecognitionEvent('nomatch', () => {
    if (!activeRef.current) return;
    finishDictation();
    Toast.show({
      type: 'info',
      text1: t('chat.voice.noSpeechTitle', {
        defaultValue: 'No speech detected',
      }),
      text2: t('chat.voice.noSpeechMessage', {
        defaultValue: 'Try again and speak closer to the microphone.',
      }),
    });
  });

  useSpeechRecognitionEvent('error', (event) => {
    if (!activeRef.current) return;
    finishDictation();
    if (event.error === 'aborted') return;
    const noSpeech =
      event.error === 'no-speech' || event.error === 'speech-timeout';
    Toast.show({
      type: noSpeech ? 'info' : 'error',
      text1: noSpeech
        ? t('chat.voice.noSpeechTitle', { defaultValue: 'No speech detected' })
        : t('chat.voice.errorTitle', { defaultValue: 'Voice input failed' }),
      text2: noSpeech
        ? t('chat.voice.noSpeechMessage', {
            defaultValue: 'Try again and speak closer to the microphone.',
          })
        : event.message,
    });
  });

  useSpeechRecognitionEvent('end', () => {
    if (activeRef.current) finishDictation();
  });

  const toggleDictation = useCallback(async () => {
    if (!showVoiceInput) return;
    if (activeRef.current) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        finishDictation();
      }
      return;
    }
    const session = dictationSessionRef.current;
    try {
      const currentPermission =
        await ExpoSpeechRecognitionModule.getPermissionsAsync();
      if (session !== dictationSessionRef.current) return;
      const permission = currentPermission.granted
        ? currentPermission
        : await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (session !== dictationSessionRef.current) return;
      if (!permission.granted) {
        Alert.alert(
          t('chat.voice.permissionTitle', {
            defaultValue: 'Voice input needs the microphone',
          }),
          t('chat.voice.permissionMessage', {
            defaultValue:
              'Allow microphone and speech recognition in system settings to dictate messages.',
          })
        );
        return;
      }
      baseTextRef.current = descriptionRef.current.trim();
      finalTranscriptRef.current = '';
      activeRef.current = true;
      ExpoSpeechRecognitionModule.start({
        lang: resolveSpeechLocale(
          i18n.language,
          getLocales().map((locale) => locale.languageTag)
        ),
        interimResults: true,
        maxAlternatives: 1,
        continuous: false,
        addsPunctuation: true,
        volumeChangeEventOptions: { enabled: true, intervalMillis: 80 },
        ...(Platform.OS === 'android'
          ? {
              androidIntentOptions: {
                EXTRA_ENABLE_LANGUAGE_SWITCH: 'balanced' as const,
              },
            }
          : {}),
      });
      setRecording(true);
      handleVoiceVolume(0);
    } catch (error) {
      finishDictation();
      addLog(
        'foodDescribe.voice.start',
        'ERROR',
        error instanceof Error ? [error.message] : [String(error)]
      );
      Toast.show({
        type: 'error',
        text1: t('chat.voice.errorTitle', {
          defaultValue: 'Voice input failed',
        }),
      });
    }
  }, [finishDictation, handleVoiceVolume, i18n.language, showVoiceInput, t]);

  const cancelledRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const allowEstimatePress = useRef(createDuplicatePressGuard()).current;
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleWeightChange = (text: string) => {
    if (text === '' || DECIMAL_INPUT_REGEX.test(text)) {
      setTotalWeight(text);
    }
  };

  const trimmedDescription = description.trim();
  const canEstimate =
    trimmedDescription.length > 0 &&
    trimmedDescription.length <= MAX_DESCRIPTION &&
    !mutation.isPending;

  const parsedWeight = useMemo(() => {
    if (totalWeight.trim() === '') return null;
    const value = parseDecimalInput(totalWeight);
    if (!Number.isFinite(value) || value <= 0) return NaN;
    return value;
  }, [totalWeight]);

  const submit = useCallback(() => {
    if (mutation.isPending) return;
    const descriptionText = description.trim();
    if (!descriptionText) return;
    if (descriptionText.length > MAX_DESCRIPTION) {
      Toast.show({
        type: 'error',
        text1: t('foodDescribe.descriptionTooLong', {
          defaultValue: 'Description too long',
        }),
        text2: t('foodPhotoImprove.descriptionTooLongMessage', {
          defaultValue: 'Keep it under {{max}} characters.',
          max: MAX_DESCRIPTION,
        }),
      });
      return;
    }

    let payloadWeight: number | undefined;
    if (parsedWeight !== null) {
      if (Number.isNaN(parsedWeight)) {
        Toast.show({
          type: 'error',
          text1: t('foodPhotoImprove.invalidWeight', {
            defaultValue: 'Invalid weight',
          }),
          text2: t('foodPhotoImprove.invalidWeightMessage', {
            defaultValue: 'Total weight must be a positive number.',
          }),
        });
        return;
      }
      payloadWeight = parsedWeight;
    }

    if (!allowEstimatePress('estimate')) return;
    cancelledRef.current = false;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    mutation.mutate(
      {
        description: descriptionText,
        totalWeight: payloadWeight,
        weightUnit: payloadWeight !== undefined ? weightUnit : undefined,
        signal: controller.signal,
      },
      {
        onSuccess: (estimate: FoodPhotoEstimateResponse) => {
          abortControllerRef.current = null;
          navigation.navigate('EstimateReview', {
            date,
            estimate,
            photoUris: undefined,
            request: {
              description: descriptionText,
              totalWeight: payloadWeight,
              weightUnit: payloadWeight !== undefined ? weightUnit : undefined,
            },
            mealTypeId: mealTypeId ?? undefined,
          });
        },
        onError: (error) => {
          abortControllerRef.current = null;
          if (cancelledRef.current) return;
          const copy = mapEstimateError(error.code);
          let title = copy.titleDefaultValue;
          let message = copy.messageDefaultValue;
          switch (copy.titleKey) {
            case 'aiNotConfiguredTitle':
              title = t('foodPhotoImprove.aiNotConfiguredTitle', {
                defaultValue: 'AI not configured',
              });
              message = t('foodPhotoImprove.aiNotConfiguredMessage', {
                defaultValue:
                  'Configure an AI provider in the web app to use photo estimates.',
              });
              break;
            case 'photoTooLargeTitle':
              title = t('foodPhotoImprove.photoTooLargeTitle', {
                defaultValue: 'Photo too large',
              });
              message = t('foodPhotoImprove.photoTooLargeMessage', {
                defaultValue:
                  'The image is too large for AI analysis. Please try another photo.',
              });
              break;
            case 'unexpectedImageFormatTitle':
              title = t('foodPhotoImprove.unexpectedImageFormatTitle', {
                defaultValue: 'Unexpected image format',
              });
              message = t('foodPhotoImprove.unexpectedImageFormatMessage', {
                defaultValue: 'Retake the photo.',
              });
              break;
            case 'couldNotProcessPhotoTitle':
              // This screen has no photo: a blocked request is the text.
              title = t('foodDescribe.blockedTitle', {
                defaultValue: 'Could not estimate this meal',
              });
              message = t('foodDescribe.blockedMessage', {
                defaultValue:
                  'The AI provider declined this description. Reword it and try again.',
              });
              break;
            case 'providerTimedOutTitle':
              title = t('foodPhotoImprove.providerTimedOutTitle', {
                defaultValue: 'AI provider timed out',
              });
              message = t('foodPhotoImprove.providerTimedOutMessage', {
                defaultValue:
                  'The estimate took too long. Try again, or log this food manually.',
              });
              break;
            case 'providerNotAllowedTitle':
              title = t('foodPhotoImprove.providerNotAllowedTitle', {
                defaultValue: 'AI provider not allowed',
              });
              message = t('foodPhotoImprove.providerNotAllowedMessage', {
                defaultValue:
                  'This AI provider points to a private network address. Ask an admin to configure it globally.',
              });
              break;
            case 'providerUnreachableTitle':
              title = t('foodPhotoImprove.providerUnreachableTitle', {
                defaultValue: "Couldn't reach AI provider",
              });
              message = t('foodPhotoImprove.providerUnreachableMessage', {
                defaultValue: 'Try again, or log this food manually.',
              });
              break;
          }
          Toast.show({ type: 'error', text1: title, text2: message });
          if (copy.invalidateAiSettings) {
            queryClient.invalidateQueries({
              queryKey: activeAiServiceSettingQueryKey,
            });
          }
          if (!copy.stayOnForm) {
            closeFoodPhotoFlow(
              navigation.getParent<
                NativeStackNavigationProp<RootStackParamList>
              >()
            );
          }
        },
      }
    );
  }, [
    allowEstimatePress,
    date,
    description,
    mealTypeId,
    mutation,
    navigation,
    parsedWeight,
    queryClient,
    t,
    weightUnit,
  ]);

  const cancel = () => {
    cancelledRef.current = true;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    mutation.reset();
  };

  const close = () =>
    closeFoodPhotoFlow(
      navigation.getParent<NativeStackNavigationProp<RootStackParamList>>()
    );

  return (
    <View
      className="flex-1 bg-background"
      style={Platform.OS === 'android' ? { paddingTop: insets.top } : undefined}
    >
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border-subtle">
        <Button
          variant="ghost"
          onPress={close}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          className="z-10 p-0"
          accessibilityLabel={t('foodDescribe.cancel', {
            defaultValue: 'Cancel',
          })}
          disabled={mutation.isPending}
        >
          <Icon name="close" size={22} color={backColor} />
        </Button>
        <Text className="absolute left-0 right-0 text-center text-text-primary text-lg font-semibold">
          {t('foodDescribe.title', { defaultValue: 'Describe meal' })}
        </Text>
        {mutation.isPending ? (
          <View className="z-10 px-2">
            <ActivityIndicator size="small" color={accentPrimary} />
          </View>
        ) : (
          <Pressable
            onPress={submit}
            disabled={!canEstimate}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel={t('foodDescribe.estimate', {
              defaultValue: 'Estimate',
            })}
            accessibilityState={{ disabled: !canEstimate }}
            className="z-10"
            style={{ opacity: canEstimate ? 1 : 0.4 }}
          >
            <Text
              className="text-base font-semibold"
              style={{ color: accentPrimary }}
            >
              {t('foodDescribe.estimate', { defaultValue: 'Estimate' })}
            </Text>
          </Pressable>
        )}
      </View>

      {mutation.isPending ? (
        <View className="flex-1 items-center justify-center px-4 py-10">
          <ActivityIndicator size="large" color={accentPrimary} />
          <Text className="text-text-primary text-base font-semibold mt-4 text-center">
            {t('foodDescribe.estimating', {
              defaultValue: 'Estimating your meal…',
            })}
          </Text>
          <Button variant="outline" onPress={cancel} className="mt-6">
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
        </View>
      ) : (
        <ServerGate>
          <KeyboardAwareScrollView
            contentContainerClassName="px-4 pt-4 pb-8"
            bottomOffset={80}
            keyboardShouldPersistTaps="handled"
          >
            <>
              <Text className="text-text-primary text-base font-semibold mb-2">
                {t('foodDescribe.descriptionLabel', {
                  defaultValue: 'What did you eat?',
                })}
              </Text>
              <Text className="text-text-secondary text-sm mb-2 leading-5">
                {t('foodDescribe.descriptionHint', {
                  defaultValue:
                    'e.g. ½ grilled chicken breast, a handful of greens, a slice of cheddar',
                })}
              </Text>
              <FormInput
                value={description}
                onChangeText={setDescription}
                multiline
                numberOfLines={5}
                maxLength={MAX_DESCRIPTION}
                placeholder={t('foodDescribe.placeholder', {
                  defaultValue: 'Type or dictate your meal…',
                })}
                style={{ minHeight: 120, textAlignVertical: 'top' }}
                accessibilityLabel={t('foodDescribe.inputLabel', {
                  defaultValue: 'Meal description',
                })}
              />
              <View className="flex-row items-center justify-between mt-1 mb-4">
                <Text
                  className="text-xs"
                  style={{
                    color:
                      description.length > MAX_DESCRIPTION
                        ? dangerColor
                        : textPrimary,
                    opacity: description.length > MAX_DESCRIPTION ? 1 : 0.6,
                  }}
                >
                  {formatLocalizedNumber(description.length)}/
                  {formatLocalizedNumber(MAX_DESCRIPTION)}
                </Text>
                {showVoiceInput ? (
                  <Pressable
                    onPress={() => {
                      void toggleDictation();
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityRole="button"
                    accessibilityLabel={
                      recording
                        ? t('chat.voice.stop', {
                            defaultValue: 'Stop dictation',
                          })
                        : t('foodDescribe.dictate', {
                            defaultValue: 'Dictate meal',
                          })
                    }
                    accessibilityState={{ selected: recording }}
                    className="rounded-full w-10 h-10 items-center justify-center"
                    style={{
                      backgroundColor: recording ? raised : 'transparent',
                    }}
                  >
                    <Icon
                      name={recording ? 'stop' : 'microphone'}
                      size={recording ? 17 : 20}
                      color={textPrimary}
                    />
                  </Pressable>
                ) : null}
              </View>

              {recording ? (
                <View className="mb-6">
                  <VoiceWaveform
                    level={voiceLevel}
                    raised={raised}
                    accent={accentPrimary}
                  />
                </View>
              ) : (
                <View className="mb-6" />
              )}

              <Text className="text-text-primary text-base font-semibold mb-2">
                {t('foodPhotoImprove.totalWeightOptional', {
                  defaultValue: 'Total weight (optional)',
                })}
              </Text>
              <FormInput
                className="mb-2"
                placeholder={t('foodPhotoImprove.weightPlaceholder', {
                  defaultValue: 'e.g. 350',
                })}
                keyboardType="decimal-pad"
                value={totalWeight}
                onChangeText={handleWeightChange}
                returnKeyType="done"
                accessibilityLabel={t('foodPhotoImprove.totalWeightOptional', {
                  defaultValue: 'Total weight (optional)',
                })}
              />
              <SegmentedControl
                segments={weightUnits}
                activeKey={weightUnit}
                onSelect={setWeightUnit}
              />
            </>
          </KeyboardAwareScrollView>
        </ServerGate>
      )}
    </View>
  );
};

export default FoodDescribeScreen;
