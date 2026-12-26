import React, { useState, useEffect, useRef } from 'react';
import { NotSearchable } from '../components/SettingsTarget';
import { useTranslation } from 'react-i18next';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import Toast from 'react-native-toast-message';

import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import FormInput from '../components/FormInput';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useServerConfigs } from '../hooks';
import {
  getPasskeys,
  addPasskey,
  fetchAuthSettings,
  deletePasskey,
  LoginError,
  setPendingProxyHeaders,
  clearPendingProxyHeaders,
  type MobilePasskeyRecord,
} from '../services/api/authService';
import ReauthModal from '../components/ReauthModal';
import {
  getActiveServerConfig,
  proxyHeadersToRecord,
  type ProxyHeader,
} from '../services/storage';
import { getAppLocale } from '../localization';

import type { RootStackScreenProps } from '../types/navigation';
import { useSideInsets } from '../hooks/useVerticalBar';

type PasskeySettingsScreenProps = RootStackScreenProps<'PasskeySettings'>;

async function loadPasskeyList(
  url: string,
  sessionToken: string,
  handlers: {
    proxyHeaders: Record<string, string>;
    onLoginEnabled: (enabled: boolean) => void;
    onList: (list: MobilePasskeyRecord[]) => void;
    onError: (message: string) => void;
    onSettled: () => void;
  }
) {
  // Unknown settings leave adding available; the server still has the final say.
  fetchAuthSettings(url, handlers.proxyHeaders)
    .then((settings) =>
      handlers.onLoginEnabled(settings.passkey?.enabled !== false)
    )
    .catch(() => handlers.onLoginEnabled(true));
  try {
    const list = await getPasskeys(url, sessionToken);
    // Sort newest first
    list.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    handlers.onList(list);
  } catch (err) {
    handlers.onError(err instanceof Error ? err.message : String(err));
  }
  handlers.onSettled();
}

const PasskeySettingsScreen: React.FC<PasskeySettingsScreenProps> = () => {
  const { t } = useTranslation();
  const passkeyAuthMethods =
    Platform.OS === 'ios'
      ? t('passkeySettings.iosAuthMethods', {
          defaultValue: 'Face ID, Touch ID, or your device PIN',
        })
      : t('passkeySettings.androidAuthMethods', {
          defaultValue: 'your fingerprint, face unlock, or device PIN',
        });
  const passkeyNameExample =
    Platform.OS === 'ios'
      ? t('passkeySettings.iosNameExample', { defaultValue: 'My iPhone' })
      : t('passkeySettings.androidNameExample', {
          defaultValue: 'My Android Phone',
        });
  const insets = useSafeAreaInsets();
  const side = useSideInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();

  const [accentPrimary, textMuted] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];

  const { activeConfig } = useServerConfigs();

  const [passkeys, setPasskeys] = useState<MobilePasskeyRecord[]>([]);
  const [passkeyLoginEnabled, setPasskeyLoginEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);

  // New Passkey Modal State
  const [modalVisible, setModalVisible] = useState(false);
  const [newPasskeyName, setNewPasskeyName] = useState('');
  const [reauthVisible, setReauthVisible] = useState(false);
  const pendingPasskeyName = useRef<string | null>(null);

  const canFetchList =
    !!activeConfig &&
    activeConfig.authType === 'session' &&
    !!activeConfig.sessionToken;

  // A new account starts loading again; one that cannot list passkeys is done.
  const [listedConfig, setListedConfig] = useState(activeConfig);
  if (listedConfig !== activeConfig) {
    setListedConfig(activeConfig);
    setLoading(canFetchList);
  } else if (!canFetchList && loading) {
    setLoading(false);
  }

  const loadList = React.useCallback(async () => {
    if (
      !activeConfig ||
      activeConfig.authType !== 'session' ||
      !activeConfig.sessionToken
    ) {
      return;
    }
    setPendingProxyHeaders(proxyHeadersToRecord(activeConfig.proxyHeaders));
    try {
      await loadPasskeyList(activeConfig.url, activeConfig.sessionToken, {
        proxyHeaders: proxyHeadersToRecord(activeConfig.proxyHeaders),
        onLoginEnabled: setPasskeyLoginEnabled,
        onList: setPasskeys,
        onError: (msg) =>
          Toast.show({
            type: 'error',
            text1: t('common.error', { defaultValue: 'Error' }),
            text2: t('passkeySettings.loadFailed', {
              defaultValue: 'Failed to load passkeys: {{error}}',
              error: msg,
            }),
          }),
        onSettled: () => setLoading(false),
      });
    } finally {
      clearPendingProxyHeaders();
    }
  }, [activeConfig, t]);

  const fetchList = React.useCallback(async () => {
    if (!canFetchList) {
      setLoading(false);
      return;
    }
    setLoading(true);
    await loadList();
  }, [canFetchList, loadList]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const registerPasskeyWithConfig = async (
    url: string,
    token: string,
    name: string,
    proxyHeaders: ProxyHeader[] | undefined
  ) => {
    setPendingProxyHeaders(proxyHeadersToRecord(proxyHeaders));
    try {
      await addPasskey(url, token, name);
      Toast.show({
        type: 'success',
        text1: t('common.success', { defaultValue: 'Success' }),
        text2: t('passkeySettings.registered', {
          defaultValue: 'Passkey registered successfully!',
        }),
      });
      setNewPasskeyName('');
      await fetchList();
    } finally {
      clearPendingProxyHeaders();
    }
  };

  const reportAddError = (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('cancelled') || msg.includes('cancel')) {
      Toast.show({
        type: 'info',
        text1: t('passkeySettings.cancelledTitle', {
          defaultValue: 'Cancelled',
        }),
        text2: t('passkeySettings.cancelledMessage', {
          defaultValue: 'Passkey registration was cancelled.',
        }),
      });
    } else {
      Alert.alert(
        t('passkeySettings.registrationFailedTitle', {
          defaultValue: 'Registration Failed',
        }),
        msg
      );
    }
  };

  const handleAddPasskey = async () => {
    if (!activeConfig || !activeConfig.sessionToken) return;
    const name = newPasskeyName.trim();
    if (!name) {
      Alert.alert(
        t('passkeySettings.requiredTitle', { defaultValue: 'Required' }),
        t('passkeySettings.nameRequired', {
          defaultValue: 'Please enter a name for this passkey.',
        })
      );
      return;
    }
    if (
      passkeys.some(
        (p) => (p.name ?? '').trim().toLowerCase() === name.toLowerCase()
      )
    ) {
      Alert.alert(
        t('passkeySettings.nameAlreadyUsedTitle', {
          defaultValue: 'Name Already Used',
        }),
        t('passkeySettings.nameAlreadyUsedMessage', {
          defaultValue:
            'You already have a passkey named \"{{name}}\". Please choose a different name.',
          name,
        })
      );
      return;
    }

    setModalVisible(false);
    setActionLoading(true);

    try {
      await registerPasskeyWithConfig(
        activeConfig.url,
        activeConfig.sessionToken,
        name,
        activeConfig.proxyHeaders
      );
    } catch (err) {
      // Adding a credential requires a fresh session; on a stale one the server
      // returns SESSION_NOT_FRESH — re-authenticate, then retry once.
      if (err instanceof LoginError && err.message === 'SESSION_NOT_FRESH') {
        pendingPasskeyName.current = name;
        setReauthVisible(true);
        return;
      }
      reportAddError(err);
    } finally {
      setActionLoading(false);
    }
  };

  const handleReauthSuccess = async () => {
    setReauthVisible(false);
    const name = pendingPasskeyName.current;
    pendingPasskeyName.current = null;
    if (!name) return;

    setActionLoading(true);
    try {
      // Re-read the config so we use the freshly-minted session token.
      const fresh = await getActiveServerConfig();
      if (!fresh || !fresh.sessionToken) {
        throw new Error(
          t('passkeySettings.noActiveSession', {
            defaultValue: 'No active session. Please sign in again.',
          })
        );
      }
      await registerPasskeyWithConfig(
        fresh.url,
        fresh.sessionToken,
        name,
        fresh.proxyHeaders
      );
    } catch (err) {
      reportAddError(err);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeletePasskey = (id: string, name: string | null) => {
    Alert.alert(
      t('passkeySettings.deleteTitle', { defaultValue: 'Delete Passkey' }),
      t('passkeySettings.deleteMessage', {
        defaultValue: 'Are you sure you want to delete \"{{name}}\"?',
        name:
          name ||
          t('passkeySettings.unnamed', { defaultValue: 'Unnamed Passkey' }),
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: async () => {
            if (!activeConfig || !activeConfig.sessionToken) return;
            setActionLoading(true);
            setPendingProxyHeaders(
              proxyHeadersToRecord(activeConfig.proxyHeaders)
            );
            try {
              await deletePasskey(
                activeConfig.url,
                activeConfig.sessionToken,
                id
              );
              Toast.show({
                type: 'success',
                text1: t('passkeySettings.deletedTitle', {
                  defaultValue: 'Deleted',
                }),
                text2: t('passkeySettings.deletedMessage', {
                  defaultValue: 'Passkey was removed.',
                }),
              });
              await fetchList();
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              Alert.alert(
                t('common.error', { defaultValue: 'Error' }),
                t('passkeySettings.deleteFailed', {
                  defaultValue: 'Failed to delete passkey: {{error}}',
                  error: msg,
                })
              );
            } finally {
              clearPendingProxyHeaders();
              setActionLoading(false);
            }
          },
        },
      ]
    );
  };

  const header = useScreenHeader({
    title: t('screens.passkeys', { defaultValue: 'Passkeys' }),
    left: { kind: 'back' },
  });

  const isSessionAuth = activeConfig && activeConfig.authType === 'session';

  return (
    <View className="flex-1 bg-background">
      {header}

      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        {!isSessionAuth ? (
          <View className="bg-surface rounded-xl p-6 items-center shadow-sm border border-border-subtle">
            <Icon name="lock-closed" size={48} color={textMuted} />
            <Text className="text-base text-text-primary text-center mt-4">
              {t('passkeySettings.sessionOnly', {
                defaultValue:
                  'Passkeys are only supported on servers using session-based authentication.',
              })}
            </Text>
            <Text className="text-sm text-text-muted text-center mt-2">
              {t('passkeySettings.apiKeyUnsupported', {
                defaultValue:
                  'If you connect via an API Key, passkeys cannot be used.',
              })}
            </Text>
          </View>
        ) : (
          <>
            <View className="mb-4">
              <Text
                className="text-base font-semibold text-text-primary"
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {activeConfig?.url}
              </Text>
            </View>

            {loading ? (
              <View className="py-10 items-center justify-center">
                <ActivityIndicator size="large" color={accentPrimary} />
              </View>
            ) : passkeys.length === 0 ? (
              <View className="bg-surface rounded-xl p-6 items-center shadow-sm border border-border-subtle mb-6">
                <View style={{ marginBottom: 12 }}>
                  <Icon name="fingerprint" size={40} color={textMuted} />
                </View>
                <Text className="text-base font-semibold text-text-primary text-center">
                  {t('passkeySettings.noneRegistered', {
                    defaultValue: 'No Passkeys Registered',
                  })}
                </Text>
                <Text className="text-sm text-text-muted text-center mt-2">
                  {passkeyLoginEnabled
                    ? t('passkeySettings.noneHint', {
                        defaultValue:
                          'Add this device or biometric credentials to sign in quickly next time.',
                      })
                    : t('passkeySettings.disabledHint', {
                        defaultValue:
                          'Passkey sign-in is turned off on this server.',
                      })}
                </Text>
              </View>
            ) : (
              <NotSearchable reason="your own passkeys">
                <SettingsRowGroup>
                  {passkeys.map((passkey) => (
                    <SettingsRow
                      key={passkey.id}
                      icon="fingerprint"
                      iconColor={accentPrimary}
                      title={
                        passkey.name ||
                        t('passkeySettings.unnamed', {
                          defaultValue: 'Unnamed Passkey',
                        })
                      }
                      subtitle={t('passkeySettings.registeredOn', {
                        defaultValue: 'Registered {{date}}',
                        date: new Date(passkey.createdAt).toLocaleDateString(
                          getAppLocale()
                        ),
                      })}
                      rightAccessory={
                        <TouchableOpacity
                          onPress={() =>
                            handleDeletePasskey(passkey.id, passkey.name)
                          }
                          disabled={actionLoading}
                          accessibilityLabel={t(
                            'passkeySettings.deleteAccessibility',
                            { defaultValue: 'Delete passkey' }
                          )}
                          className="p-2"
                        >
                          <Icon
                            name="remove-circle"
                            size={20}
                            color="#ef4444"
                          />
                        </TouchableOpacity>
                      }
                    />
                  ))}
                </SettingsRowGroup>
              </NotSearchable>
            )}

            {passkeyLoginEnabled && (
              <Button
                variant="primary"
                disabled={loading || actionLoading}
                onPress={() => {
                  setNewPasskeyName('');
                  setModalVisible(true);
                }}
                className="w-full flex-row items-center justify-center"
              >
                {actionLoading ? (
                  <ActivityIndicator
                    size="small"
                    color="#fff"
                    style={{ marginRight: 8 }}
                  />
                ) : (
                  <View style={{ marginRight: 8 }}>
                    <Icon name="fingerprint" size={20} color="#fff" />
                  </View>
                )}
                <Text className="text-base font-semibold text-white">
                  {t('passkeySettings.add', { defaultValue: 'Add Passkey' })}
                </Text>
              </Button>
            )}

            <Text className="text-xs text-text-muted mt-4">
              {t('passkeySettings.securityHint', {
                defaultValue:
                  'Passkeys allow you to sign in securely using {{methods}} without entering your password.',
                methods: passkeyAuthMethods,
              })}
            </Text>
          </>
        )}
      </ScrollView>

      {/* Name Passkey Modal */}
      <Modal
        supportedOrientations={['portrait', 'landscape']}
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          className="flex-1"
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View
            className="flex-1 justify-center items-center p-6"
            style={{
              backgroundColor: 'rgba(0, 0, 0, 0.5)',
              paddingLeft: 24 + side.left,
              paddingRight: 24 + side.right,
            }}
          >
            <View className="w-full max-w-90 rounded-2xl p-6 bg-surface shadow-sm border border-border-subtle">
              <Text className="text-[20px] font-bold text-center text-text-primary mb-4">
                {t('passkeySettings.registerTitle', {
                  defaultValue: 'Register Passkey',
                })}
              </Text>
              <Text className="text-sm text-text-secondary mb-4">
                {t('passkeySettings.nameHint', {
                  defaultValue:
                    'Give this passkey a friendly name to identify it later (e.g. {{example}}).',
                  example: passkeyNameExample,
                })}
              </Text>

              <NotSearchable reason="your own passkeys">
                <FormInput
                  placeholder={t('passkeySettings.namePlaceholder', {
                    defaultValue: 'e.g. {{example}}',
                    example: passkeyNameExample,
                  })}
                  value={newPasskeyName}
                  onChangeText={setNewPasskeyName}
                  autoCapitalize="sentences"
                  autoFocus
                />
              </NotSearchable>

              <View className="flex-row gap-3 mt-5">
                <Button
                  variant="ghost"
                  onPress={() => setModalVisible(false)}
                  className="flex-1 py-2.5"
                >
                  {t('common.cancel', { defaultValue: 'Cancel' })}
                </Button>
                <Button
                  variant="primary"
                  onPress={handleAddPasskey}
                  className="flex-1 py-2.5"
                >
                  {t('common.continue', { defaultValue: 'Continue' })}
                </Button>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <ReauthModal
        visible={reauthVisible}
        expiredConfigId={activeConfig?.id ?? null}
        onLoginSuccess={handleReauthSuccess}
        onDismiss={() => {
          pendingPasskeyName.current = null;
          setReauthVisible(false);
        }}
      />
    </View>
  );
};

export default PasskeySettingsScreen;
