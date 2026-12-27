import {
  confirmLeavingServer,
  forgetServerOfflineData,
} from '../offline/leaveServerGuard';
import { clearBackgroundWater } from '../services/backgroundWater';
import {
  SettingsTarget,
  SettingsTargetScrollView,
} from '../components/SettingsTarget';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  View,
  Text,
  TouchableOpacity,
  Pressable,
  Alert,
  Platform,
  Linking,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import { useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import * as WebBrowser from 'expo-web-browser';

import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import ServerConfigModal from '../components/ServerConfigModal';
import SettingsRow from '../components/SettingsRow';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import {
  deleteServerConfig,
  getAllServerConfigs,
  setActiveServerConfig,
  type ServerConfig,
} from '../services/storage';
import { addLog } from '../services/LogService';
import {
  notifyIdentityChanged,
  notifyNoConfigs,
} from '../services/api/authService';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useServerConfigs, useServerConnection } from '../hooks';
import {
  serverConfigsQueryKey,
  serverConnectionQueryKey,
} from '../hooks/queryKeys';
import type { RootStackScreenProps } from '../types/navigation';

type ServerSettingsScreenProps = RootStackScreenProps<'ServerSettings'>;

const ServerSettingsScreen: React.FC<ServerSettingsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const [accentPrimary, textSecondary, textLink, success, danger] =
    useCSSVariable([
      '--color-accent-primary',
      '--color-text-secondary',
      '--color-text-link',
      '--color-icon-success',
      '--color-bg-danger',
    ]) as [string, string, string, string, string];

  const queryClient = useQueryClient();
  const {
    allConfigs,
    activeConfig,
    refetch: refetchServerConfigs,
  } = useServerConfigs();
  const { isConnected, refetch: refetchConnection } = useServerConnection();

  const [unifiedModalVisible, setUnifiedModalVisible] = useState(false);
  const [unifiedModalConfig, setUnifiedModalConfig] =
    useState<ServerConfig | null>(null);
  const [unifiedModalTab, setUnifiedModalTab] = useState<'signIn' | 'apiKey'>(
    'signIn'
  );
  const [isTesting, setIsTesting] = useState(false);

  const otherConfigs = allConfigs.filter((c) => c.id !== activeConfig?.id);

  const invalidateServerConfigs = () =>
    queryClient.invalidateQueries({ queryKey: serverConfigsQueryKey });

  const handleSetActiveConfig = async (configId: string): Promise<void> => {
    if (!__DEV__) {
      const config = allConfigs.find((c) => c.id === configId);
      if (config?.url.toLowerCase().startsWith('http://')) {
        Toast.show({
          type: 'error',
          text1: t('common.error', { defaultValue: 'Error' }),
          text2: t('auth.errors.httpsRequiredEdit', {
            defaultValue:
              'HTTPS is required for server connections. Please edit this configuration to use HTTPS.',
          }),
        });
        return;
      }
    }
    // Uploads waiting for the server being left stay on this phone.
    if (
      activeConfig?.id != null &&
      activeConfig.id !== configId &&
      !(await confirmLeavingServer(activeConfig.id, 'switch', t))
    ) {
      return;
    }
    try {
      await setActiveServerConfig(configId);
      await notifyIdentityChanged();
      await refetchServerConfigs();
      refetchConnection();
      Toast.show({
        type: 'success',
        text1: t('serverSettingsUi.activeServerChanged', {
          defaultValue: 'Active server changed',
        }),
      });
      addLog('Active server configuration changed.', 'INFO');
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      addLog(
        `Failed to set active server configuration: ${errorMessage}`,
        'ERROR'
      );
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('serverSettingsUi.setActiveFailed', {
          defaultValue: 'Failed to set active server configuration: {{error}}',
          error: errorMessage,
        }),
      });
    }
  };

  const handleDeleteConfig = async (configId: string): Promise<void> => {
    if (!(await confirmLeavingServer(configId, 'delete', t))) return;
    try {
      const wasActive = configId === activeConfig?.id;
      await deleteServerConfig(configId);
      await forgetServerOfflineData(configId);
      // The shortcut's copy of the login belongs to the server just removed.
      if (wasActive) await clearBackgroundWater();
      const remaining = await getAllServerConfigs();
      if (wasActive && remaining.length > 0) {
        await setActiveServerConfig(remaining[0].id);
      }
      // Deleting the active configuration moves the app to another account
      // just as the Set Active button does, so it has to drop the caches for
      // the same reason. With no configuration left there is nothing to read
      // the stale data, but it would still be there for the next one added.
      if (wasActive) {
        await notifyIdentityChanged();
      }
      await invalidateServerConfigs();
      refetchConnection();
      addLog('Server configuration deleted.', 'INFO');

      if (remaining.length === 0) {
        Alert.alert(
          t('common.success', { defaultValue: 'Success' }),
          t('serverSettingsUi.configurationDeleted', {
            defaultValue: 'Server configuration deleted.',
          }),
          [
            {
              text: t('common.ok', { defaultValue: 'OK' }),
              onPress: () => notifyNoConfigs(),
            },
          ]
        );
      } else {
        Toast.show({
          type: 'success',
          text1: t('serverSettingsUi.configurationDeletedToast', {
            defaultValue: 'Server configuration deleted',
          }),
        });
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('serverSettingsUi.deleteFailed', {
          defaultValue: 'Failed to delete server configuration: {{error}}',
          error: errorMessage,
        }),
      });
      addLog(`Failed to delete server configuration: ${errorMessage}`, 'ERROR');
    }
  };

  const handleConfigureServer = (config: ServerConfig): void => {
    setUnifiedModalConfig(config);
    setUnifiedModalTab(config.authType === 'apiKey' ? 'apiKey' : 'signIn');
    setUnifiedModalVisible(true);
  };

  const handleAddNewConfig = (): void => {
    setUnifiedModalConfig(null);
    setUnifiedModalTab('signIn');
    setUnifiedModalVisible(true);
  };

  const openWebDashboard = async (): Promise<void> => {
    try {
      if (!activeConfig || !activeConfig.url) {
        Alert.alert(
          t('serverSettingsUi.noServerConfiguredTitle', {
            defaultValue: 'No Server Configured',
          }),
          t('serverSettingsUi.noServerConfiguredMessage', {
            defaultValue: 'Please add a server first.',
          })
        );
        return;
      }

      const serverUrl = activeConfig.url.endsWith('/')
        ? activeConfig.url.slice(0, -1)
        : activeConfig.url;

      try {
        await WebBrowser.openBrowserAsync(serverUrl);
      } catch (inAppError) {
        addLog(
          `In-app browser failed, falling back to Linking: ${inAppError}`,
          'ERROR'
        );
        await Linking.openURL(serverUrl);
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      addLog(`Error opening web dashboard: ${errorMessage}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('serverSettingsUi.openDashboardFailed', {
          defaultValue: 'Could not open web dashboard: {{error}}',
          error: errorMessage,
        }),
      });
    }
  };

  const handleTestConnection = async (): Promise<void> => {
    setIsTesting(true);
    try {
      const result = await refetchConnection();
      Toast.show({
        type: result.data ? 'success' : 'error',
        text1: result.data
          ? t('serverSettingsUi.connected', { defaultValue: 'Connected' })
          : t('serverSettingsUi.connectionFailed', {
              defaultValue: 'Connection failed',
            }),
      });
    } finally {
      setIsTesting(false);
    }
  };

  const showConfigMenu = (item: ServerConfig) => {
    const isActive = item.id === activeConfig?.id;

    if (Platform.OS === 'android' && !isActive) {
      Alert.alert(
        item.url,
        t('serverSettingsUi.selectAction', {
          defaultValue: 'Select an action',
        }),
        [
          {
            text: t('serverSettingsUi.setActive', {
              defaultValue: 'Set Active',
            }),
            onPress: () => handleSetActiveConfig(item.id),
          },
          {
            text: t('serverSettingsUi.configure', {
              defaultValue: 'Configure',
            }),
            onPress: () => handleConfigureServer(item),
          },
          {
            text: t('common.delete', { defaultValue: 'Delete' }),
            style: 'destructive',
            onPress: () => handleDeleteConfig(item.id),
          },
        ],
        { cancelable: true }
      );
      return;
    }

    const buttons = [
      ...(!isActive
        ? [
            {
              text: t('serverSettingsUi.setActive', {
                defaultValue: 'Set Active',
              }),
              onPress: () => handleSetActiveConfig(item.id),
            },
          ]
        : []),
      {
        text: t('serverSettingsUi.configure', { defaultValue: 'Configure' }),
        onPress: () => handleConfigureServer(item),
      },
      {
        text: t('common.delete', { defaultValue: 'Delete' }),
        style: 'destructive' as const,
        onPress: () => handleDeleteConfig(item.id),
      },
      ...(Platform.OS === 'ios'
        ? [
            {
              text: t('common.cancel', { defaultValue: 'Cancel' }),
              style: 'cancel' as const,
            },
          ]
        : []),
    ];
    Alert.alert(
      item.url,
      isActive
        ? t('serverSettingsUi.activeConfiguration', {
            defaultValue: 'Active configuration',
          })
        : t('serverSettingsUi.selectAction', {
            defaultValue: 'Select an action',
          }),
      buttons,
      { cancelable: true }
    );
  };

  const header = useScreenHeader({
    title: t('screens.serverSettings', { defaultValue: 'Server Settings' }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <SettingsTargetScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        {activeConfig && (
          <>
            <Text className="text-text-secondary text-xs font-semibold uppercase px-2 mb-2">
              {t('serverSettingsUi.activeServer', {
                defaultValue: 'Active Server',
              })}
            </Text>
            <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
              <Pressable
                onPress={() => showConfigMenu(activeConfig)}
                accessibilityLabel={t('serverSettingsUi.optionsFor', {
                  defaultValue: 'Options for {{url}}',
                  url: activeConfig.url,
                })}
                accessibilityHint={
                  isConnected
                    ? t('serverSettingsUi.connected', {
                        defaultValue: 'Connected',
                      })
                    : t('serverSettingsUi.connectionFailed', {
                        defaultValue: 'Connection failed',
                      })
                }
                accessibilityRole="button"
                className="flex-row items-center"
              >
                <View
                  className="w-2.5 h-2.5 rounded-full mr-2"
                  style={{ backgroundColor: isConnected ? success : danger }}
                />
                <Text
                  className="text-base text-text-primary flex-1"
                  numberOfLines={1}
                  ellipsizeMode="middle"
                >
                  {activeConfig.url}
                </Text>
              </Pressable>
              <View className="flex-row gap-3 mt-4">
                <Button
                  variant="ghost"
                  onPress={openWebDashboard}
                  className="flex-1 flex-row"
                >
                  <Icon name="globe" size={18} color={accentPrimary} />
                  <Text className="text-base text-accent-primary font-semibold ml-2">
                    {t('serverSettingsUi.openWeb', {
                      defaultValue: 'Open Web',
                    })}
                  </Text>
                </Button>
                <Button
                  variant="ghost"
                  onPress={handleTestConnection}
                  disabled={isTesting}
                  className="flex-1 flex-row"
                >
                  {isTesting ? (
                    <ActivityIndicator size="small" />
                  ) : (
                    <>
                      <Icon name="wifi" size={18} color={accentPrimary} />
                      <Text className="text-base text-accent-primary font-semibold ml-2">
                        {t('serverSettingsUi.testConnection', {
                          defaultValue: 'Test Connection',
                        })}
                      </Text>
                    </>
                  )}
                </Button>
              </View>
            </View>
          </>
        )}

        {isConnected && activeConfig?.authType === 'session' && (
          <SettingsTarget id="passkeys" spaced>
            <SettingsRow
              icon="fingerprint"
              title={t('screens.passkeys', { defaultValue: 'Passkeys' })}
              onPress={() => navigation.navigate('PasskeySettings')}
              iconColor={accentPrimary}
            />
          </SettingsTarget>
        )}

        {/* Shown whether or not email & password login is enabled: the server
            accepts a password change from a session either way, but refuses
            account-level actions from API keys. */}
        {isConnected && activeConfig?.authType === 'session' && (
          <SettingsTarget id="changePassword" spaced>
            <SettingsRow
              icon="lock-closed"
              title={t('changePassword.title', {
                defaultValue: 'Change password',
              })}
              onPress={() => navigation.navigate('ChangePassword')}
              iconColor={accentPrimary}
            />
          </SettingsTarget>
        )}

        {otherConfigs.length > 0 && (
          <>
            <Text className="text-text-secondary text-xs font-semibold uppercase px-2 mb-2">
              {t('serverSettingsUi.otherServers', {
                defaultValue: 'Other Servers',
              })}
            </Text>
            <View className="bg-surface rounded-xl mb-4 shadow-sm">
              {otherConfigs.map((cfg, i) => (
                <TouchableOpacity
                  key={cfg.id}
                  onPress={() => showConfigMenu(cfg)}
                  className={`p-4 flex-row items-center justify-between${i > 0 ? ' border-t border-border-subtle' : ''}`}
                  accessibilityLabel={t('serverSettingsUi.optionsFor', {
                    defaultValue: 'Options for {{url}}',
                    url: cfg.url,
                  })}
                  accessibilityRole="button"
                >
                  <View className="flex-1 mr-3">
                    <Text
                      className="text-base text-text-primary"
                      numberOfLines={1}
                      ellipsizeMode="middle"
                    >
                      {cfg.url}
                    </Text>
                  </View>
                  <Icon
                    name="chevron-forward"
                    size={20}
                    color={textSecondary}
                  />
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}

        {allConfigs.length === 0 && (
          <View className="items-center py-8">
            <Text className="text-text-secondary mb-4">
              {t('serverSettingsUi.noServersConfigured', {
                defaultValue: 'No servers configured yet.',
              })}
            </Text>
          </View>
        )}

        <SettingsTarget id="addServer">
          <Button
            variant="ghost"
            onPress={handleAddNewConfig}
            accessibilityLabel={t('auth.addServer', {
              defaultValue: 'Add Server',
            })}
            className="self-center flex-row mt-2 py-1 px-0"
          >
            <Icon name="add" size={24} color={textLink} />
            <Text
              className="ml-2 text-base font-medium"
              style={{ color: textLink }}
            >
              {t('auth.addServer', { defaultValue: 'Add Server' })}
            </Text>
          </Button>
        </SettingsTarget>
      </SettingsTargetScrollView>

      <ServerConfigModal
        visible={unifiedModalVisible}
        editingConfig={unifiedModalConfig}
        defaultAuthTab={unifiedModalTab}
        onSuccess={() => {
          setUnifiedModalVisible(false);
          invalidateServerConfigs();
          queryClient.invalidateQueries({ queryKey: serverConnectionQueryKey });
          refetchConnection();
        }}
        onDismiss={() => setUnifiedModalVisible(false)}
      />
    </View>
  );
};

export default ServerSettingsScreen;
