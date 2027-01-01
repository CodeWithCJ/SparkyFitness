import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AppState,
  DeviceEventEmitter,
  Modal,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import { getHealthMetricLabel } from '../HealthMetrics';
import { useServerConnection } from '../hooks/useServerConnection';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';
import {
  decideImportPrompt,
  pendingImportPrompt,
  type ImportPrompt,
} from '../services/shared/healthImportPrompt';
import SafeAreaModalBackdrop from './SafeAreaModalBackdrop';
import Button from './ui/Button';

export default function HealthImportConsent() {
  const { t } = useTranslation();
  const { isConnected } = useServerConnection();
  const generation = useSyncExternalStore(
    subscribeAccountChanged,
    accountGeneration
  );
  const [opening, setOpening] = useState(0);
  const [prompt, setPrompt] = useState<ImportPrompt | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const review = useRef(false);
  const busy = useRef(false);

  useEffect(() => {
    let background = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') background = true;
      if (state === 'active' && background) {
        background = false;
        setOpening((value) => value + 1);
      }
    });
    const request = DeviceEventEmitter.addListener(
      'reviewHealthImports',
      () => {
        review.current = true;
        setOpening((value) => value + 1);
      }
    );
    return () => {
      request.remove();
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!isConnected || busy.current) return;
    let active = true;
    const requested = review.current;
    review.current = false;
    void pendingImportPrompt(requested)
      .then((result) => {
        if (!active || busy.current) return;
        setPrompt(result);
        if (!result) setFailed(false);
      })
      .catch(() => {
        // Storage failures never grant consent. Try again on the next opening.
        if (!active || busy.current) return;
        setFailed(true);
        if (requested) {
          Toast.show({
            type: 'error',
            text1: t('syncScreen.importConsent.unavailable', {
              defaultValue:
                'Could not verify the account. Try again when connected.',
            }),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [isConnected, generation, opening, t]);

  if (!prompt || !prompt.current() || !isConnected) return null;
  const dismiss = () => {
    if (!busy.current) setPrompt(null);
  };
  const choose = async (allow: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      if (!(await decideImportPrompt(prompt, allow))) {
        review.current = true;
        setFailed(true);
        if (prompt.current()) setOpening((value) => value + 1);
        return;
      }
      setPrompt(null);
      setFailed(false);
      DeviceEventEmitter.emit('healthImportDecisionChanged');
      if (!allow) {
        Toast.show({
          type: 'info',
          text1: t('syncScreen.importConsent.off', {
            defaultValue: 'Health imports are off',
          }),
          text2: t('syncScreen.importConsent.hint', {
            defaultValue: 'You can turn them back on in Sync settings.',
          }),
        });
      }
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
      // A switch during confirmation may have fired while the dialog was busy.
      if (!prompt.current()) setOpening((value) => value + 1);
    }
  };
  return (
    <Modal
      transparent
      visible
      supportedOrientations={['portrait', 'landscape']}
      animationType="fade"
      onRequestClose={dismiss}
    >
      <SafeAreaModalBackdrop
        onPress={dismiss}
        accessibilityLabel={t('common.dismiss', { defaultValue: 'Dismiss' })}
      >
        <View className="bg-surface rounded-2xl w-full max-w-md self-center shrink">
          <ScrollView
            className="grow-0 shrink"
            contentContainerClassName="p-5 gap-3"
          >
            <Text className="text-xl font-semibold text-text-primary">
              {t('syncScreen.importConsent.title', {
                defaultValue: 'Send health data to this account?',
              })}
            </Text>
            <Text className="text-base text-text-primary font-semibold bg-raised rounded-xl p-3">
              {prompt.profileName}
              {'\n'}
              {prompt.server}
            </Text>
            <Text className="text-base text-text-secondary">
              {t('syncScreen.importConsent.message', {
                defaultValue:
                  'This phone will share the following data with this account.',
              })}
            </Text>
            {prompt.metrics.map((metric) => (
              <View key={metric.id}>
                <Text className="text-base text-text-primary">
                  {getHealthMetricLabel(t, metric)}
                </Text>
                {metric.recordType === 'ExerciseSession' && (
                  <Text className="text-sm text-text-secondary">
                    {t('syncScreen.importConsent.workouts', {
                      defaultValue:
                        'Workouts can include heart rate, GPS routes and other details when permitted.',
                    })}
                  </Text>
                )}
              </View>
            ))}
            <Text className="text-sm text-text-secondary">
              {t('syncScreen.importConsent.detail', {
                defaultValue:
                  'Your metric choices stay on this phone even if you turn imports off. You can change them in Sync settings.',
              })}
            </Text>
          </ScrollView>
          {/* Outside the list: with many metrics the buttons were below the
              fold, and closing the dialog without an answer asks again. */}
          <View className="p-5 pt-3 gap-3 border-t border-border-subtle">
            {failed && (
              <Text accessibilityRole="alert" className="text-icon-danger">
                {t('syncScreen.importConsent.error', {
                  defaultValue:
                    'Could not confirm your settings. Check the account and selections and try again.',
                })}
              </Text>
            )}
            <Button onPress={() => choose(true)} disabled={saving}>
              {t('syncScreen.importConsent.allow', {
                defaultValue: 'Allow imports',
              })}
            </Button>
            <Button
              variant="secondary"
              onPress={() => choose(false)}
              disabled={saving}
            >
              {t('syncScreen.importConsent.decline', {
                defaultValue: 'Turn off imports',
              })}
            </Button>
          </View>
        </View>
      </SafeAreaModalBackdrop>
    </Modal>
  );
}
