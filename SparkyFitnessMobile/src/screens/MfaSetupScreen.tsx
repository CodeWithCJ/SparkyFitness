import { useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import type { MfaStatusResponse } from '@workspace/shared';
import Button from '../components/ui/Button';
import FormInput from '../components/FormInput';
import Icon from '../components/Icon';
import { ErrorBanner } from '../components/MfaForm';
import {
  MfaSessionNotSavedError,
  enableEmailCodes,
  fetchMfaStatus,
  finishTotpSetup,
  startTotpSetup,
  type TotpSetup,
} from '../services/api/mfaSetupApi';
import { getApiErrorMessage } from '../services/api/errors';
import type { ServerConfig } from '../services/storage';
import { normalizeUrl } from '../utils/serverUrl';

type Step = 'start' | 'authenticator' | 'recovery';

interface MfaSetupScreenProps {
  status: MfaStatusResponse;
  serverConfig: ServerConfig;
  /** The person pressed Continue after setting it up. */
  onDone: () => void;
}

const MONOSPACE = Platform.select({ ios: 'Menlo', default: 'monospace' });

/**
 * Shown in place of the app while the server requires two-step sign-in and
 * this account has none (see MfaRequirementGate). Sets up an authenticator app
 * (opening the `otpauth://` link in the installed app, with the key to type in
 * as a fallback), or email codes when the server can send email.
 */
export default function MfaSetupScreen({
  status,
  serverConfig,
  onDone,
}: MfaSetupScreenProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];

  const [step, setStep] = useState<Step>('start');
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sessionNotSaved, setSessionNotSaved] = useState(false);

  const messageOf = (e: unknown): string =>
    getApiErrorMessage(e) ??
    (e instanceof Error && e.message
      ? e.message
      : t('mfaSetup.failed', {
          defaultValue: 'Something went wrong. Please try again.',
        }));

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  const handleStart = () =>
    run(async () => {
      const next = await startTotpSetup(password, serverConfig);
      setSetup(next);
      setPassword('');
      setStep('authenticator');
    });

  const handleEmailCodes = () =>
    run(async () => {
      await enableEmailCodes(serverConfig);
      onDone();
    });

  // After setting it up on the website: ask the server and carry on if so.
  const handleRecheck = () =>
    run(async () => {
      const latest = await fetchMfaStatus();
      if (latest?.enrolled) {
        onDone();
        return;
      }
      setError(
        t('mfaSetup.notSetUpYet', {
          defaultValue: 'Two-step sign-in is not set up on this account yet.',
        })
      );
    });

  const handleVerify = () =>
    run(async () => {
      try {
        await finishTotpSetup(code, serverConfig);
      } catch (e) {
        if (!(e instanceof MfaSessionNotSavedError)) throw e;
        // It is on; the new sign-in just was not kept. Show the recovery
        // codes anyway: the next request asks the person to sign in again.
        setSessionNotSaved(true);
      }
      setCode('');
      setStep('recovery');
    });

  const openAuthenticator = () => {
    if (!setup) return;
    Linking.openURL(setup.uri).catch(() => {
      Toast.show({
        type: 'error',
        text1: t('mfaSetup.noAuthenticatorApp', {
          defaultValue:
            'No authenticator app was found. Copy the key and add it by hand.',
        }),
      });
    });
  };

  const copy = (text: string, message: string) => {
    Clipboard.setString(text);
    Toast.show({ type: 'success', text1: message });
  };

  const openWebsite = () => {
    Linking.openURL(normalizeUrl(serverConfig.url)).catch(() => {
      Toast.show({
        type: 'error',
        text1: t('mfaSetup.couldNotOpenWebsite', {
          defaultValue: 'Could not open the website.',
        }),
      });
    });
  };

  return (
    <View className="flex-1 bg-background">
      <KeyboardAwareScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: 20,
          rowGap: 16,
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
        }}
      >
        <View className="items-center" style={{ rowGap: 8 }}>
          <Icon name="shield-checkmark" size={40} color={accent} />
          <Text className="text-2xl font-bold text-text-primary text-center">
            {t('mfaSetup.title', { defaultValue: 'Set up two-step sign-in' })}
          </Text>
        </View>

        {step === 'start' && (
          <>
            <Text className="text-base text-text-secondary text-center">
              {t('mfaSetup.startIntro', {
                defaultValue:
                  'Your server requires two-step sign-in for every account. Set up an authenticator app to continue.',
              })}
            </Text>
            <FormInput
              className="text-base text-text-primary rounded-lg"
              placeholder={t('mfaSetup.passwordPlaceholder', {
                defaultValue: 'Your account password',
              })}
              placeholderTextColor={textMuted}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="password"
              accessibilityLabel={t('mfaSetup.passwordLabel', {
                defaultValue: 'Account password',
              })}
            />
            <ErrorBanner message={error} />
            <Button
              variant="primary"
              onPress={handleStart}
              disabled={busy || password.length === 0}
              loading={busy}
              textClassName="text-[17px]"
            >
              {t('mfaSetup.setUpAuthenticator', {
                defaultValue: 'Set up an authenticator app',
              })}
            </Button>
            {status.emailCodesAvailable && (
              <Button
                variant="outline"
                onPress={handleEmailCodes}
                disabled={busy}
              >
                {t('mfaSetup.useEmailCodes', {
                  defaultValue: 'Use email codes instead',
                })}
              </Button>
            )}
            <Button variant="ghost" onPress={openWebsite}>
              {t('mfaSetup.openWebsite', {
                defaultValue: 'Set it up on the website instead',
              })}
            </Button>
            <Button variant="ghost" onPress={handleRecheck} disabled={busy}>
              {t('mfaSetup.recheck', {
                defaultValue: "I've set it up on the website",
              })}
            </Button>
          </>
        )}

        {step === 'authenticator' && setup && (
          <>
            <Text className="text-base text-text-secondary">
              {t('mfaSetup.authenticatorIntro', {
                defaultValue:
                  'Add this account to an authenticator app, then enter the 6-digit code it shows.',
              })}
            </Text>
            <Button variant="primary" onPress={openAuthenticator}>
              {t('mfaSetup.openAuthenticator', {
                defaultValue: 'Open authenticator app',
              })}
            </Button>
            <Text className="text-sm text-text-secondary">
              {t('mfaSetup.keyHint', {
                defaultValue:
                  'No app opened? Copy this key and add it by hand:',
              })}
            </Text>
            <View className="bg-raised rounded-lg p-3">
              <Text
                selectable
                className="text-base text-text-primary"
                style={{ fontFamily: MONOSPACE }}
              >
                {setup.secret}
              </Text>
            </View>
            <Button
              variant="outline"
              onPress={() =>
                copy(
                  setup.secret,
                  t('mfaSetup.keyCopied', { defaultValue: 'Key copied' })
                )
              }
            >
              {t('mfaSetup.copyKey', { defaultValue: 'Copy key' })}
            </Button>
            <FormInput
              className="text-base text-text-primary rounded-lg text-center tracking-[8px]"
              placeholder="000000"
              placeholderTextColor={textMuted}
              value={code}
              onChangeText={(text) =>
                setCode(text.replace(/[^0-9]/g, '').slice(0, 6))
              }
              keyboardType="number-pad"
              maxLength={6}
              accessibilityLabel={t('mfaSetup.codeLabel', {
                defaultValue: '6-digit code',
              })}
            />
            <ErrorBanner message={error} />
            <Button
              variant="primary"
              onPress={handleVerify}
              disabled={busy || code.length < 6}
              loading={busy}
              textClassName="text-[17px]"
            >
              {t('mfaSetup.verify', { defaultValue: 'Verify and turn on' })}
            </Button>
          </>
        )}

        {step === 'recovery' && setup && (
          <>
            <Text className="text-base text-text-primary text-center">
              {setup.recoveryCodes.length > 0
                ? t('mfaSetup.doneIntro', {
                    defaultValue:
                      'Two-step sign-in is on. Save your recovery codes: they are shown only once.',
                  })
                : t('mfaSetup.doneNoCodes', {
                    defaultValue:
                      'Two-step sign-in is on. Create recovery codes on the website under Account Security, so you can still sign in if you lose your authenticator.',
                  })}
            </Text>
            {sessionNotSaved && (
              <ErrorBanner
                message={t('mfaSetup.sessionNotSaved', {
                  defaultValue:
                    'The app could not keep your sign-in. You will be asked to sign in again with a code.',
                })}
              />
            )}
            {setup.recoveryCodes.length > 0 && (
              <>
                <View
                  className="bg-raised rounded-lg p-3"
                  style={{ rowGap: 4 }}
                >
                  {setup.recoveryCodes.map((recoveryCode) => (
                    <Text
                      key={recoveryCode}
                      selectable
                      className="text-base text-text-primary"
                      style={{ fontFamily: MONOSPACE }}
                    >
                      {recoveryCode}
                    </Text>
                  ))}
                </View>
                <Button
                  variant="outline"
                  onPress={() =>
                    copy(
                      setup.recoveryCodes.join('\n'),
                      t('mfaSetup.codesCopied', {
                        defaultValue: 'Recovery codes copied',
                      })
                    )
                  }
                >
                  {t('mfaSetup.copyCodes', {
                    defaultValue: 'Copy recovery codes',
                  })}
                </Button>
              </>
            )}
            <Button
              variant="primary"
              onPress={onDone}
              textClassName="text-[17px]"
            >
              {t('mfaSetup.continue', { defaultValue: 'Continue' })}
            </Button>
          </>
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}
