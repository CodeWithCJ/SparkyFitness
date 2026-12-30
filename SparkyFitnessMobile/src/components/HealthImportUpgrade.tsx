import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AppState,
  DeviceEventEmitter,
  Modal,
  Pressable,
  ScrollView,
  Text,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useServerConnection } from '../hooks/useServerConnection';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';
import {
  decideImportUpgrade,
  pendingImportUpgrade,
  type ImportUpgrade,
} from '../services/shared/healthImportUpgrade';
import SafeAreaModalBackdrop from './SafeAreaModalBackdrop';
import Button from './ui/Button';

export default function HealthImportUpgrade() {
  const { t } = useTranslation();
  const { isConnected } = useServerConnection();
  const generation = useSyncExternalStore(
    subscribeAccountChanged,
    accountGeneration
  );
  const [opening, setOpening] = useState(0);
  const [prompt, setPrompt] = useState<ImportUpgrade | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const dismissed = useRef(false);
  const busy = useRef(false);

  useEffect(() => {
    let background = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') background = true;
      if (state === 'active' && background) {
        background = false;
        dismissed.current = false;
        setOpening((value) => value + 1);
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!isConnected || dismissed.current || busy.current) return;
    let active = true;
    void pendingImportUpgrade()
      .then((result) => {
        if (!active || dismissed.current || busy.current) return;
        setPrompt(result);
        setFailed(false);
      })
      .catch(() => {
        // A storage failure is not a decision. Try again on the next opening.
      });
    return () => {
      active = false;
    };
  }, [isConnected, generation, opening]);

  if (!prompt || !prompt.current() || !isConnected) return null;
  const dismiss = () => {
    if (busy.current) return;
    dismissed.current = true;
    setPrompt(null);
  };
  const choose = async (restore: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      if (!(await decideImportUpgrade(prompt, restore))) {
        setFailed(true);
        return;
      }
      setPrompt(null);
      if (restore) DeviceEventEmitter.emit('healthImportsRestored');
    } catch {
      // A storage failure may have left a partially completed restore.
      // Starting fresh at that point would leave some switches enabled.
      if (restore) setPrompt({ ...prompt, retry: true });
      setFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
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
        <Pressable
          accessible={false}
          onPress={() => {}}
          className="bg-surface rounded-2xl w-full max-w-md self-center"
        >
          <ScrollView contentContainerClassName="p-5 gap-3">
            <Text className="text-xl font-semibold text-text-primary">
              {t('syncScreen.importUpgrade.title', {
                defaultValue: 'Restore health imports?',
              })}
            </Text>
            <Text className="text-base text-text-primary">
              {t('syncScreen.importUpgrade.message', {
                defaultValue:
                  'Continue sending your previously enabled health data to this account?',
              })}
            </Text>
            <Text className="text-base text-text-primary font-semibold bg-raised rounded-xl p-3">
              {prompt.profileName}
              {'\n'}
              {prompt.server}
            </Text>
            <Text className="text-sm text-text-secondary">
              {t('syncScreen.importUpgrade.detail', {
                defaultValue:
                  'Restoring keeps your last sync time and any saved history progress for this connection. You can change imports in Sync settings.',
              })}
            </Text>
            {failed && (
              <Text accessibilityRole="alert" className="text-icon-danger">
                {t('syncScreen.importUpgrade.error', {
                  defaultValue:
                    'Could not confirm your settings. Check your connection and try again.',
                })}
              </Text>
            )}
            <Button onPress={() => choose(true)} disabled={saving}>
              {t('syncScreen.importUpgrade.restore', {
                defaultValue: 'Restore settings',
              })}
            </Button>
            {!prompt.retry && (
              <Button
                variant="secondary"
                onPress={() => choose(false)}
                disabled={saving}
              >
                {t('syncScreen.importUpgrade.fresh', {
                  defaultValue: 'Start fresh',
                })}
              </Button>
            )}
            <Button variant="ghost" onPress={dismiss} disabled={saving}>
              {t('syncScreen.importUpgrade.later', {
                defaultValue: 'Ask me next time',
              })}
            </Button>
          </ScrollView>
        </Pressable>
      </SafeAreaModalBackdrop>
    </Modal>
  );
}
