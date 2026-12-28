import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  View,
  Text,
  TextInput,
  Image,
  Pressable,
  LayoutAnimation,
  Keyboard,
  type TextInputInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  KeyboardAwareScrollView,
  type KeyboardAwareScrollViewRef,
} from 'react-native-keyboard-controller';
import { useCSSVariable } from 'uniwind';

import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import FormInput, { UnfocusedInputEcho } from '../components/FormInput';
import SegmentedControl from '../components/SegmentedControl';
import MfaForm, {
  ErrorBanner,
  OidcProviderLogo,
  PrimaryButton,
} from '../components/MfaForm';
import {
  login,
  LoginError,
  clearAuthCookies,
  fetchMfaFactors,
  verifyTotp,
  sendEmailOtp,
  verifyEmailOtp,
  fetchAuthSettings,
  loginWithOidc,
  loginWithPasskey,
  setPendingProxyHeaders,
  clearPendingProxyHeaders,
  notifyIdentityChanged,
  type MfaFactors,
  type AuthSettings,
  type OidcProvider,
} from '../services/api/authService';
import {
  saveServerConfig,
  proxyHeadersToRecord,
  type ProxyHeader,
} from '../services/storage';
import { addLog } from '../services/LogService';
import { notifyNewCoachMessages } from '../services/coachNotificationService';
import {
  clientCertificateConnectionHint,
  isClientCertificateSupported,
  setPendingClientCertificateServer,
  shouldSuggestClientCertificate,
} from '../services/clientCertificate';
import ClientCertificateSection from '../components/ClientCertificateSection';
import ProxyHeadersEditor from '../components/ProxyHeadersEditor';
import { normalizeUrl, getInsecureUrlError } from '../utils/serverUrl';
import { pasteFromClipboard } from '../utils/keyboardFocus';
import {
  CONNECTION_CHECK_TIMEOUT_MS,
  TimeoutError,
  fetchWithTimeout,
} from '../utils/concurrency';
import { markCurrentVersionSeen } from '../services/whatsNewBanner';
import { queryClient, serverConnectionQueryKey } from '../hooks';
import type { RootStackScreenProps } from '../types/navigation';
import ForgotPasswordLink from '../components/ForgotPasswordLink';

type AuthTab = 'signIn' | 'apiKey';

const LEARN_MORE_SECTION_MIN_HEIGHT = 208;

const checkReachability = async (
  url: string,
  headers: Record<string, string>
): Promise<boolean> => {
  try {
    const response = await fetchWithTimeout(
      `${normalizeUrl(url)}/api/auth/settings`,
      {
        cache: 'no-store', // skip native HTTP cache to avoid 304 empty bodies (#1353)
        headers,
      },
      CONNECTION_CHECK_TIMEOUT_MS
    );
    return response.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[Onboarding] Reachability check failed for ${url}: ${message}`,
      'WARNING'
    );
    return false;
  }
};

type Props = RootStackScreenProps<'Onboarding'>;

const newConfigId = () => Date.now().toString();

export default function OnboardingScreen({ navigation }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [textMuted, textSecondary, accentPrimary, borderSubtle] =
    useCSSVariable([
      '--color-text-muted',
      '--color-text-secondary',
      '--color-accent-primary',
      '--color-border-subtle',
    ]) as [string, string, string, string];

  // Page state
  const [page, setPage] = useState<1 | 2>(1);
  const [learnMoreExpanded, setLearnMoreExpanded] = useState(false);
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const [proxyHeaders, setProxyHeaders] = useState<ProxyHeader[]>([]);
  const cleanedHeaders = () =>
    proxyHeaders.filter((h) => h.name.trim() && h.value.trim());

  // Shared state
  const [serverUrl, setServerUrl] = useState('');
  const [error, setError] = useState('');
  const [checkingUrl, setCheckingUrl] = useState(false);

  // Auth state (page 2)
  const [authTab, setAuthTab] = useState<AuthTab>('signIn');
  const [authSettings, setAuthSettings] = useState<AuthSettings | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [loading, setLoading] = useState(false);

  // MFA state
  const [step, setStep] = useState<'auth' | 'mfa'>('auth');
  const [mfaFactors, setMfaFactors] = useState<MfaFactors>({
    mfaTotpEnabled: false,
    mfaEmailEnabled: false,
  });
  const [mfaMethod, setMfaMethod] = useState<'totp' | 'email'>('totp');
  const [mfaCode, setMfaCode] = useState('');
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const [isServerUrlFocused, setIsServerUrlFocused] = useState(false);
  const [isApiKeyFocused, setIsApiKeyFocused] = useState(false);
  const scrollViewRef = useRef<KeyboardAwareScrollViewRef>(null);
  const serverUrlInputRef = useRef<TextInputInstance>(null);
  const apiKeyInputRef = useRef<TextInputInstance>(null);

  // Page changes unmount the focused input without firing onBlur, which would
  // leave a stale focus flag suppressing the URL echo and keeping the focused
  // border highlight.
  const [focusResetPage, setFocusResetPage] = useState(page);
  if (focusResetPage !== page) {
    setFocusResetPage(page);
    setIsServerUrlFocused(false);
    setIsApiKeyFocused(false);
  }

  // On small screens the error banner can push the primary action below the
  // fold; scroll the bottom of the form back into view once the banner has
  // laid out.
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 100);
    return () => clearTimeout(timer);
  }, [error]);

  useEffect(() => {
    const showSubscription = Keyboard.addListener('keyboardDidShow', () => {
      setIsKeyboardVisible(true);
    });
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      setIsKeyboardVisible(false);
    });

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  // The server being connected to stops being a pending host once this
  // screen is gone; by then it is either saved or abandoned.
  useEffect(
    () => () => {
      void setPendingClientCertificateServer(null);
      clearPendingProxyHeaders();
    },
    []
  );

  // --- Navigation helpers ---

  const finishOnboarding = () => {
    void markCurrentVersionSeen();
    navigation.replace('Tabs', { screen: 'Settings' });
  };

  const finishWithConnection = () => {
    void markCurrentVersionSeen();
    queryClient.invalidateQueries({ queryKey: serverConnectionQueryKey });
    void notifyNewCoachMessages();
    navigation.replace('Tabs', { screen: 'Dashboard' });
  };

  // --- Page 1: Next handler ---

  const handleNext = async () => {
    const url = normalizeUrl(serverUrl);
    if (!url) {
      setError(
        t('onboarding.errors.validFrontendUrl', {
          defaultValue: 'Enter a valid Frontend URL',
        })
      );
      return;
    }

    const validationError = getInsecureUrlError(
      url,
      t('auth.errors.httpsRequired', {
        defaultValue: 'HTTPS is required for server connections.',
      })
    );
    if (validationError) {
      setError(validationError);
      return;
    }

    setCheckingUrl(true);
    setError('');

    try {
      setPendingProxyHeaders(proxyHeadersToRecord(cleanedHeaders()));
      // Not saved yet, but it may require the TLS client certificate, so it
      // has to be an allowed host before the first request.
      await setPendingClientCertificateServer(url);
      const settings = await fetchAuthSettings(
        url,
        proxyHeadersToRecord(cleanedHeaders())
      );
      setAuthSettings(settings);

      // Passkey sign-in is always offered once settings load, so the Sign In
      // tab is always the sensible default here.
      setAuthTab('signIn');

      setError('');
      setPage(2);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      addLog(
        `[Onboarding] Settings fetch failed for ${url}: ${message}. Trying fallback reachability...`,
        'WARNING'
      );

      // A timeout means the host silently drops packets (#1767) — the
      // fallback would probe the same host and just add 10s of spinner. Fast
      // HTTP errors (typo'd URL) go through the fallback as before.
      const reachable =
        err instanceof TimeoutError
          ? false
          : await checkReachability(
              url,
              proxyHeadersToRecord(cleanedHeaders())
            );
      if (reachable) {
        setAuthSettings({
          trusted_origin: null,
          email: { enabled: true },
          oidc: { enabled: false, providers: [] },
          signup_disabled: false,
        });
        setError('');
        setPage(2);
      } else {
        const unreachable = t('onboarding.errors.serverUnreachable', {
          defaultValue: 'Could not reach server. Check the URL and try again.',
        });
        // A proxy that wants a client certificate drops the connection, which
        // looks the same as an unreachable server.
        setError(
          shouldSuggestClientCertificate()
            ? `${unreachable} ${clientCertificateConnectionHint(t)}`
            : unreachable
        );
      }
    } finally {
      setCheckingUrl(false);
    }
  };

  // --- Page 2: Auth handlers ---

  const getConfigId = newConfigId;

  const saveConfig = async (
    url: string,
    overrides: Record<string, unknown>
  ) => {
    await saveServerConfig({
      id: getConfigId(),
      url,
      apiKey: '',
      proxyHeaders: cleanedHeaders(),
      ...overrides,
    });
    // saveServerConfig makes it the active server, as in ServerConfigModal.
    // Onboarding also opens when the active server could not be read, so
    // what the phone kept for an earlier account (reminders, symptom nudges,
    // saved copies) is dropped here too.
    await notifyIdentityChanged();
  };

  const handleSignIn = async () => {
    const url = normalizeUrl(serverUrl);
    if (!email.trim()) {
      setError(
        t('auth.errors.emailRequired', {
          defaultValue: 'Please enter your email.',
        })
      );
      return;
    }
    if (!password) {
      setError(
        t('auth.errors.passwordRequired', {
          defaultValue: 'Please enter your password.',
        })
      );
      return;
    }

    setLoading(true);
    setError('');
    setPendingProxyHeaders(proxyHeadersToRecord(cleanedHeaders()));

    try {
      const result = await login(url, email.trim(), password);

      if (result.type === 'mfa_required') {
        let factors: MfaFactors = {
          mfaTotpEnabled: true,
          mfaEmailEnabled: false,
        };
        try {
          factors = await fetchMfaFactors(url, email.trim());
        } catch (err) {
          // Fallback: assume TOTP only
          const message = err instanceof Error ? err.message : String(err);
          addLog(
            `[Onboarding] Failed to fetch MFA factors, falling back to TOTP: ${message}`,
            'WARNING'
          );
        }
        setMfaFactors(factors);
        setMfaMethod(factors.mfaTotpEnabled ? 'totp' : 'email');
        setMfaCode('');
        setEmailOtpSent(false);
        setStep('mfa');
        return;
      }

      await saveConfig(url, {
        authType: 'session',
        sessionToken: result.sessionToken,
      });
      clearPendingProxyHeaders();

      addLog('Connected via sign in.', 'INFO');
      await finishWithConnection();
    } catch (err) {
      if (err instanceof LoginError) {
        setError(err.message);
      } else {
        setError(
          t('auth.errors.connectionFailed', {
            defaultValue:
              'Could not connect to server. Check the URL and try again.',
          })
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleOidcLogin = async (providerId: string) => {
    const url = normalizeUrl(serverUrl);
    setLoading(true);
    setError('');
    setPendingProxyHeaders(proxyHeadersToRecord(cleanedHeaders()));

    try {
      const result = await loginWithOidc(url, providerId);

      if (result.type === 'success') {
        await saveConfig(url, {
          authType: 'session',
          sessionToken: result.sessionToken,
        });
        clearPendingProxyHeaders();

        addLog(`Connected via OIDC provider ${providerId}.`, 'INFO');
        await finishWithConnection();
      }
    } catch (err) {
      if (err instanceof Error) {
        setError(
          t('auth.errors.generic', {
            defaultValue: 'Authentication failed. Please try again.',
          })
        );
      } else {
        setError(
          t('auth.errors.generic', {
            defaultValue: 'Authentication failed. Please try again.',
          })
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePasskeyLogin = async () => {
    const url = normalizeUrl(serverUrl);
    setLoading(true);
    setError('');
    setPendingProxyHeaders(proxyHeadersToRecord(cleanedHeaders()));

    try {
      const result = await loginWithPasskey(url);

      if (result.type === 'success') {
        await saveConfig(url, {
          authType: 'session',
          sessionToken: result.sessionToken,
        });
        clearPendingProxyHeaders();

        addLog('Connected via Passkey.', 'INFO');
        await finishWithConnection();
      }
    } catch (err) {
      if (err instanceof Error) {
        setError(
          t('auth.errors.generic', {
            defaultValue: 'Authentication failed. Please try again.',
          })
        );
      } else {
        setError(
          t('auth.errors.generic', {
            defaultValue: 'Authentication failed. Please try again.',
          })
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleConnectApiKey = async () => {
    const url = normalizeUrl(serverUrl);
    if (!apiKey.trim()) {
      setError(
        t('auth.errors.apiKeyRequired', {
          defaultValue: 'Please enter an API key.',
        })
      );
      return;
    }

    setLoading(true);
    setError('');

    try {
      const response = await fetchWithTimeout(
        `${url}/api/identity/user`,
        {
          method: 'GET',
          cache: 'no-store', // skip native HTTP cache to avoid 304 empty bodies (#1353)
          headers: {
            ...proxyHeadersToRecord(cleanedHeaders()),
            Authorization: `Bearer ${apiKey.trim()}`,
          },
        },
        CONNECTION_CHECK_TIMEOUT_MS
      );

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        if (response.status === 401) {
          setError(
            t('auth.errors.invalidApiKey', {
              defaultValue: 'Invalid API key. Please check and try again.',
            })
          );
        } else {
          setError(
            t('auth.errors.connectionStatus', {
              defaultValue: 'Connection failed ({{status}}): {{message}}',
              status: response.status,
              message:
                errorText ||
                t('auth.errors.unknown', { defaultValue: 'Unknown error' }),
            })
          );
        }
        return;
      }

      await saveConfig(url, {
        apiKey: apiKey.trim(),
        authType: 'apiKey',
        sessionToken: '',
      });

      addLog('Connected with API key.', 'INFO');
      await finishWithConnection();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(
        t('auth.errors.connectionWithMessage', {
          defaultValue: 'Could not connect to server: {{message}}',
          message,
        })
      );
    } finally {
      setLoading(false);
    }
  };

  const handleConnect = () => {
    if (authTab === 'signIn') {
      handleSignIn();
    } else {
      handleConnectApiKey();
    }
  };

  // --- MFA handlers ---

  const handleVerifyMfa = async () => {
    const code = mfaCode.trim();
    if (!code) {
      setError(
        t('auth.errors.verificationCodeRequired', {
          defaultValue: 'Please enter the verification code.',
        })
      );
      return;
    }

    const url = normalizeUrl(serverUrl);
    setLoading(true);
    setError('');

    try {
      const result =
        mfaMethod === 'totp'
          ? await verifyTotp(url, code)
          : await verifyEmailOtp(url, code);

      await saveConfig(url, {
        authType: 'session',
        sessionToken: result.sessionToken,
      });

      addLog('Connected via sign in with MFA.', 'INFO');
      await finishWithConnection();
    } catch (err) {
      if (err instanceof LoginError) {
        if (err.statusCode === 429) {
          setError(
            t('auth.errors.tooManyAttempts', {
              defaultValue:
                'Too many attempts. Please wait a moment and try again.',
            })
          );
        } else if (err.message.toLowerCase().includes('invalid code')) {
          setError(
            t('auth.errors.invalidVerificationCode', {
              defaultValue: 'Invalid verification code. Please try again.',
            })
          );
        } else if (
          err.message.includes('INVALID_TWO_FACTOR_COOKIE') ||
          err.message.toLowerCase().includes('invalid two factor cookie') ||
          err.message.includes('expired')
        ) {
          await clearAuthCookies();
          setError(
            t('auth.errors.sessionExpired', {
              defaultValue: 'Your session has expired. Please sign in again.',
            })
          );
          setStep('auth');
        } else {
          setError(
            t('auth.errors.generic', {
              defaultValue: 'Authentication failed. Please try again.',
            })
          );
        }
      } else {
        setError(
          t('auth.errors.verificationFailed', {
            defaultValue: 'Verification failed. Please try again.',
          })
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSendEmailOtp = async () => {
    const url = normalizeUrl(serverUrl);
    setLoading(true);
    setError('');

    try {
      await sendEmailOtp(url);
      setEmailOtpSent(true);
    } catch (err) {
      if (err instanceof LoginError) {
        setError(err.message);
      } else {
        setError(
          t('auth.errors.sendEmailCodeFailed', {
            defaultValue: 'Failed to send email code. Please try again.',
          })
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleBackToAuth = async () => {
    await clearAuthCookies();
    setStep('auth');
    setMfaCode('');
    setEmailOtpSent(false);
    setError('');
  };

  const handleMfaMethodChange = (method: 'totp' | 'email') => {
    setMfaMethod(method);
    setMfaCode('');
    setError('');
  };

  // --- Page 1: Learn more toggle ---

  const toggleLearnMore = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setLearnMoreExpanded((prev) => !prev);
  };

  const toggleAdvanced = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setAdvancedExpanded((prev) => !prev);
  };

  // --- Render ---

  const renderPage1 = () => (
    <>
      {/* Logo and welcome */}
      <View className="items-center mb-6">
        <Image
          source={require('../../assets/images/logo.png')}
          className="w-20 h-20 mb-4"
          resizeMode="contain"
        />
        <Text className="text-3xl font-bold text-text-primary">
          SparkyFitness
        </Text>
        <Text className="text-base text-text-secondary mt-1">
          {t('onboarding.subtitle', {
            defaultValue: 'Your self-hosted fitness tracker',
          })}
        </Text>
      </View>

      {/* Server URL input */}
      <View className="mb-6">
        <Text className="text-sm mb-2 text-text-secondary">
          {t('auth.frontendUrl', { defaultValue: 'Frontend URL' })}
        </Text>
        <View
          className="flex-row items-center rounded-lg pr-2.5 bg-raised"
          style={{
            borderWidth: 1,
            borderColor: isServerUrlFocused ? accentPrimary : borderSubtle,
          }}
        >
          <View className="flex-1">
            {/* While unfocused, the input's own text is transparent and
                UnfocusedInputEcho renders the value on top; see FormInput.tsx. */}
            <TextInput
              ref={serverUrlInputRef}
              className="p-2.5 text-base text-text-primary"
              style={[
                { lineHeight: 20 },
                !isServerUrlFocused && !!serverUrl && { color: 'transparent' },
              ]}
              placeholder="https://your-sparky-app.com"
              placeholderTextColor={textMuted}
              value={serverUrl}
              onChangeText={(text) => {
                setServerUrl(text);
                if (error) setError('');
              }}
              onFocus={() => setIsServerUrlFocused(true)}
              onBlur={() => setIsServerUrlFocused(false)}
              autoCapitalize="none"
              keyboardType="url"
              autoCorrect={false}
            />
            <UnfocusedInputEcho
              focused={isServerUrlFocused}
              value={serverUrl}
              style={{ padding: 10 }}
            />
          </View>
          <Button
            variant="ghost"
            onPress={() => pasteFromClipboard(serverUrlInputRef, setServerUrl)}
            accessibilityLabel={t('auth.pasteUrl', {
              defaultValue: 'Paste URL from clipboard',
            })}
            className="p-2 py-2 px-2 rounded-lg"
          >
            <Icon name="paste" size={20} color={textSecondary} />
          </Button>
        </View>
      </View>

      <ErrorBanner message={error} />

      {/* Actions */}
      <View className="mt-2">
        <PrimaryButton
          label={t('common.next', { defaultValue: 'Next' })}
          onPress={handleNext}
          loading={checkingUrl}
        />
      </View>

      {/* Advanced: only what a server can need before the first connection. */}
      <View className="mt-4">
        <Pressable
          onPress={toggleAdvanced}
          className="flex-row items-center self-start"
          accessibilityRole="button"
          accessibilityState={{ expanded: advancedExpanded }}
        >
          <Icon
            name={advancedExpanded ? 'chevron-down' : 'chevron-forward'}
            size={14}
            color={textMuted}
          />
          <Text className="text-sm ml-1 text-text-muted">
            {t('auth.advancedOptions', {
              defaultValue: 'Advanced options',
            })}
          </Text>
        </Pressable>
        {advancedExpanded && (
          <>
            <ProxyHeadersEditor
              headers={proxyHeaders}
              onHeadersChange={setProxyHeaders}
            />
            {isClientCertificateSupported() && <ClientCertificateSection />}
          </>
        )}
      </View>

      {/* Learn more */}
      <View
        className="mt-4"
        style={{ minHeight: LEARN_MORE_SECTION_MIN_HEIGHT }}
      >
        <Pressable
          onPress={toggleLearnMore}
          className="flex-row items-center self-start"
          accessibilityRole="button"
          accessibilityState={{ expanded: learnMoreExpanded }}
        >
          <Icon
            name={learnMoreExpanded ? 'chevron-down' : 'chevron-forward'}
            size={14}
            color={accentPrimary}
          />
          <Text className="text-sm ml-1" style={{ color: accentPrimary }}>
            {t('onboarding.learnMoreTitle', {
              defaultValue: 'Learn more about SparkyFitness',
            })}
          </Text>
        </Pressable>
        {learnMoreExpanded && (
          <View className="mt-4 rounded-2xl bg-raised p-4 shadow-sm">
            <Text className="text-sm text-text-secondary leading-relaxed">
              {t('onboarding.learnMoreBody', {
                defaultValue:
                  'SparkyFitness helps you track your food, workouts, and health data in one place.',
              })}
            </Text>
            <Text className="mt-2 text-sm text-text-secondary leading-relaxed">
              {t('onboarding.learnMorePrivacy', {
                defaultValue:
                  'It runs on your own server so your data stays private.',
              })}
            </Text>
          </View>
        )}
      </View>
    </>
  );

  const getSegments = () => {
    const segments = [];
    const hasEmail = !authSettings || authSettings.email.enabled;
    const hasOidc =
      authSettings?.oidc.enabled && authSettings.oidc.providers.length > 0;

    if (hasEmail) {
      segments.push({
        key: 'signIn' as const,
        label: t('auth.signIn', { defaultValue: 'Sign In' }),
      });
    } else if (hasOidc) {
      segments.push({
        key: 'signIn' as const,
        label: t('auth.sso', { defaultValue: 'SSO' }),
      });
    } else if (authSettings) {
      segments.push({
        key: 'signIn' as const,
        label:
          authSettings.passkey?.enabled !== false
            ? t('auth.passkey', { defaultValue: 'Passkey' })
            : t('auth.signIn', { defaultValue: 'Sign In' }),
      });
    }

    segments.push({
      key: 'apiKey' as const,
      label: t('auth.apiKey', { defaultValue: 'API Key' }),
    });
    return segments;
  };

  const renderPage2Auth = () => {
    const hasEmail = !authSettings || authSettings.email.enabled;
    const hasOidc =
      authSettings?.oidc.enabled && authSettings.oidc.providers.length > 0;

    return (
      <>
        {/* Header with server URL */}
        <View className="items-center mb-5">
          <Text className="text-2xl font-bold text-text-primary">
            {t('auth.connectTitle', {
              defaultValue: 'Connect to SparkyFitness',
            })}
          </Text>
          <Text
            className="text-base text-text-secondary mt-1"
            numberOfLines={1}
          >
            {normalizeUrl(serverUrl)}
          </Text>
        </View>

        {/* Auth type toggle */}
        {getSegments().length > 1 && (
          <View className="mb-3">
            <SegmentedControl
              segments={getSegments()}
              activeKey={authTab}
              onSelect={setAuthTab}
            />
          </View>
        )}

        {/* Sign In fields */}
        {authTab === 'signIn' && (
          <>
            {hasEmail && (
              <>
                <View className="mb-3">
                  <Text className="text-sm mb-2 text-text-secondary">
                    {t('auth.email', { defaultValue: 'Email' })}
                  </Text>
                  <FormInput
                    // i18n-audit-ignore-next-line hardcoded-ui-text -- email format example is language-neutral technical input guidance.
                    placeholder="email@example.com"
                    value={email}
                    onChangeText={setEmail}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    autoComplete="email"
                  />
                </View>
                <View className="mb-4">
                  <Text className="text-sm mb-2 text-text-secondary">
                    {t('auth.password', { defaultValue: 'Password' })}
                  </Text>
                  <FormInput
                    placeholder={t('auth.passwordPlaceholder', {
                      defaultValue: 'Password',
                    })}
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry
                    autoComplete="password"
                  />
                </View>
                {authSettings?.email.enabled === true && (
                  <ForgotPasswordLink
                    serverUrl={serverUrl}
                    initialEmail={email}
                    proxyHeaders={proxyHeadersToRecord(cleanedHeaders())}
                  />
                )}
              </>
            )}

            {hasOidc && hasEmail && (
              <View className="flex-row items-center mb-4">
                <View
                  className="flex-1"
                  style={{ height: 1, backgroundColor: borderSubtle }}
                />
                <Text
                  className="mx-3 text-xs text-text-muted uppercase"
                  style={{ marginHorizontal: 12 }}
                >
                  {t('auth.orSignInWith', { defaultValue: 'Or sign in with' })}
                </Text>
                <View
                  className="flex-1"
                  style={{ height: 1, backgroundColor: borderSubtle }}
                />
              </View>
            )}

            {authSettings && (
              <View className="gap-4">
                {hasOidc &&
                  authSettings.oidc.providers.map((provider: OidcProvider) => (
                    <Button
                      key={provider.id}
                      variant="outline"
                      onPress={() => handleOidcLogin(provider.id)}
                      disabled={loading}
                      className="w-full flex-row items-center justify-center p-2.5 rounded-lg border bg-raised"
                      style={{
                        borderWidth: 1,
                        borderColor: borderSubtle,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <View
                        style={{ flexDirection: 'row', alignItems: 'center' }}
                      >
                        <OidcProviderLogo
                          logoUrl={provider.logo_url}
                          serverUrl={serverUrl}
                        />
                        <Text className="text-base font-semibold text-text-primary">
                          {provider.display_name ||
                            t('auth.signInWithProvider', {
                              defaultValue: 'Sign in with {{provider}}',
                              provider: provider.id,
                            })}
                        </Text>
                      </View>
                    </Button>
                  ))}
                {authSettings.passkey?.enabled !== false && (
                  <Button
                    variant="outline"
                    onPress={handlePasskeyLogin}
                    disabled={loading}
                    className="w-full flex-row items-center justify-center p-2.5 rounded-lg border bg-raised"
                    style={{
                      borderWidth: 1,
                      borderColor: borderSubtle,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <View
                      style={{ flexDirection: 'row', alignItems: 'center' }}
                    >
                      <View style={{ marginRight: 8 }}>
                        <Icon
                          name="fingerprint"
                          size={20}
                          color={accentPrimary}
                        />
                      </View>
                      <Text className="text-base font-semibold text-text-primary">
                        {t('auth.signInWithPasskey', {
                          defaultValue: 'Sign in with Passkey',
                        })}
                      </Text>
                    </View>
                  </Button>
                )}
              </View>
            )}

            {authSettings && !hasEmail && !hasOidc && (
              <View
                className="py-6 px-4 items-center bg-raised rounded-lg border"
                style={{ borderWidth: 1, borderColor: borderSubtle }}
              >
                <Text className="text-center text-sm text-text-secondary">
                  {t('auth.noMethods', {
                    defaultValue:
                      'No standard sign-in methods are currently enabled on this server. Please use an API Key or contact an administrator.',
                  })}
                </Text>
              </View>
            )}
          </>
        )}

        {/* API Key field */}
        {authTab === 'apiKey' && (
          <View className="mb-4">
            <Text className="text-sm mb-2 text-text-secondary">
              {t('auth.apiKey', { defaultValue: 'API Key' })}
            </Text>
            <View
              className="flex-row items-center rounded-lg pr-2.5 bg-raised"
              style={{
                borderWidth: 1,
                borderColor: isApiKeyFocused ? accentPrimary : borderSubtle,
              }}
            >
              <View className="flex-1">
                <TextInput
                  ref={apiKeyInputRef}
                  className="p-2.5 text-base text-text-primary"
                  style={{ lineHeight: 20 }}
                  // i18n-audit-ignore-next-line hardcoded-ui-text -- API key example is an opaque technical format, not translatable UI.
                  placeholder="Uds3d8i..."
                  placeholderTextColor={textMuted}
                  value={apiKey}
                  onChangeText={setApiKey}
                  onFocus={() => setIsApiKeyFocused(true)}
                  onBlur={() => setIsApiKeyFocused(false)}
                  secureTextEntry
                />
              </View>
              <Button
                variant="ghost"
                onPress={() => pasteFromClipboard(apiKeyInputRef, setApiKey)}
                accessibilityLabel={t('auth.pasteApiKey', {
                  defaultValue: 'Paste API key from clipboard',
                })}
                className="p-2 py-2 px-2 rounded-lg"
              >
                <Icon name="paste" size={20} color={textSecondary} />
              </Button>
            </View>
          </View>
        )}

        {/* Actions */}
        {(authTab === 'apiKey' || hasEmail || !!error) && (
          <View className="mt-4">
            {/* ErrorBanner's own mb-4 is the banner→button gap. */}
            <ErrorBanner message={error} />
            {(authTab === 'apiKey' || hasEmail) && (
              <PrimaryButton
                label={t('auth.connect', { defaultValue: 'Connect' })}
                onPress={handleConnect}
                loading={loading}
              />
            )}
          </View>
        )}
      </>
    );
  };

  const renderPage2Mfa = () => (
    <>
      <View className="items-center mb-5">
        <Text className="text-2xl font-bold text-text-primary">
          {t('auth.twoFactorTitle', {
            defaultValue: 'Two-Factor Authentication',
          })}
        </Text>
      </View>

      <MfaForm
        mfaFactors={mfaFactors}
        mfaMethod={mfaMethod}
        onMfaMethodChange={handleMfaMethodChange}
        mfaCode={mfaCode}
        onMfaCodeChange={setMfaCode}
        emailOtpSent={emailOtpSent}
        error={error}
        loading={loading}
        onVerify={handleVerifyMfa}
        onSendEmailOtp={handleSendEmailOtp}
        onBack={handleBackToAuth}
        textMuted={textMuted}
      />
    </>
  );

  const renderPage2 = () => {
    if (step === 'mfa') return renderPage2Mfa();
    return renderPage2Auth();
  };

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="h-11 flex-row items-center justify-between px-4">
        {page === 2 ? (
          <Pressable
            onPress={() => {
              if (step === 'mfa') {
                void handleBackToAuth();
              } else {
                setError('');
                setPage(1);
              }
            }}
            className="flex-row items-center gap-1 py-2 px-2"
          >
            <Icon name="chevron-back" size={18} color={accentPrimary} />
            <Text className="text-base text-accent-primary font-semibold">
              {t('common.back', { defaultValue: 'Back' })}
            </Text>
          </Pressable>
        ) : (
          <View />
        )}
        {step === 'auth' && (
          <Button
            variant="header"
            onPress={finishOnboarding}
            className="py-2 px-2"
          >
            {t('common.later', { defaultValue: 'Later' })}
          </Button>
        )}
      </View>
      <KeyboardAwareScrollView
        ref={scrollViewRef}
        className="flex-1"
        contentContainerStyle={{
          flexGrow: 1,
          padding: 24,
          paddingBottom: Math.max(insets.bottom, 24),
        }}
        bottomOffset={32}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        bounces={false}
      >
        <View
          style={{
            flexGrow: 1,
            justifyContent:
              page === 1 && !isKeyboardVisible ? 'center' : 'flex-start',
          }}
        >
          <View className="w-full max-w-sm self-center">
            {page === 1 ? renderPage1() : renderPage2()}
          </View>
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}
