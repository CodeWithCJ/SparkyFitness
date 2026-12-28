import {
  SettingsTarget,
  SettingsTargetScrollView,
  NotSearchable,
} from '../components/SettingsTarget';
import Button from '../components/ui/Button';
import AiServicesSection from '../components/AiServicesSection';
import { useChatMcpServers } from '../hooks/useChatMcpServers';
import ChatWriteModeSettings from '../components/ChatWriteModeSettings';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Platform, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import Switch from '../components/ui/Switch';
import { useActiveAiServiceSetting } from '../hooks/useActiveAiServiceSetting';
import { useOnDeviceLabelScanStatus } from '../hooks/useOnDeviceLabelScanStatus';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { formatLocalizedNumber } from '../localization/i18n';
import type { RootStackScreenProps } from '../types/navigation';

type AiSettingsScreenProps = RootStackScreenProps<'AiSettings'>;

function ToggleCard({
  title,
  description,
  value,
  onValueChange,
  testID,
}: {
  title: string;
  description: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  testID: string;
}) {
  return (
    <View className="bg-surface rounded-xl p-3 mb-4 shadow-sm">
      <View className="flex-row justify-between items-center">
        <Text className="text-base font-semibold text-text-primary flex-shrink">
          {title}
        </Text>
        <NotSearchable reason="your own MCP servers and switch parts">
          <Switch
            testID={testID}
            accessibilityLabel={title}
            onValueChange={onValueChange}
            value={value}
          />
        </NotSearchable>
      </View>
      <Text className="text-text-secondary text-sm mt-4">{description}</Text>
    </View>
  );
}

const AiSettingsScreen: React.FC<AiSettingsScreenProps> = ({ navigation }) => {
  const { t } = useTranslation();
  const {
    servers,
    savingServerIds,
    save,
    isError: serversError,
    isLoading: serversLoading,
    refetch,
  } = useChatMcpServers();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const {
    data: provider,
    isLoading,
    isError,
  } = useActiveAiServiceSetting({
    throwOnFailure: true,
  });

  const onDeviceLabelScanEnabled = useAppPreferencesStore(
    (s) => s.onDeviceLabelScanEnabled
  );
  const setOnDeviceLabelScanEnabled = useAppPreferencesStore(
    (s) => s.setOnDeviceLabelScanEnabled
  );
  const chatTimestampsVisible = useAppPreferencesStore(
    (s) => s.chatTimestampsVisible
  );
  const setChatTimestampsVisible = useAppPreferencesStore(
    (s) => s.setChatTimestampsVisible
  );
  const {
    status: onDeviceStatus,
    isChecking: onDeviceChecking,
    downloadProgress,
    downloadModel,
  } = useOnDeviceLabelScanStatus();
  const isIOS = Platform.OS === 'ios';
  const hasDownloadTotal =
    typeof downloadProgress?.totalBytesToDownload === 'number' &&
    downloadProgress.totalBytesToDownload > 0 &&
    typeof downloadProgress?.bytesDownloaded === 'number';
  const downloadPercent = hasDownloadTotal
    ? Math.min(
        100,
        Math.max(
          0,
          Math.round(
            (downloadProgress.bytesDownloaded! /
              downloadProgress.totalBytesToDownload!) *
              100
          )
        )
      )
    : null;
  const header = useScreenHeader({
    title: t('screens.aiSettings', { defaultValue: 'AI' }),
    left: { kind: 'back' },
  });

  const providerText = isLoading
    ? t('aiSettings.server.loading', { defaultValue: 'Checking…' })
    : isError
      ? t('aiSettings.server.error', {
          defaultValue: 'Could not check the AI provider.',
        })
      : provider
        ? `${provider.service_name}${provider.model_name ? ` · ${provider.model_name}` : ''}`
        : t('aiSettings.server.none', {
            defaultValue: 'No AI provider is configured',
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
        <ChatWriteModeSettings />
        <SettingsTarget id="chatTimestamps">
          <ToggleCard
            testID="chat-timestamps-switch"
            title={t('aiSettings.chatTimestamps.title', {
              defaultValue: 'Show message timestamps',
            })}
            description={t('aiSettings.chatTimestamps.description', {
              defaultValue:
                'Display the date and time on Sparky chat and coach messages.',
            })}
            value={chatTimestampsVisible}
            onValueChange={setChatTimestampsVisible}
          />
        </SettingsTarget>
        {serversLoading && (
          <Text className="text-text-secondary text-sm">
            {t('aiSettings.chatMcp.loading', {
              defaultValue: 'Loading outside tools…',
            })}
          </Text>
        )}
        {serversError && (
          <View className="mb-4 gap-3">
            <Text
              accessibilityRole="alert"
              className="text-icon-danger text-sm"
            >
              {t('aiSettings.chatMcp.loadError', {
                defaultValue: 'Could not load outside tools.',
              })}
            </Text>
            <Button onPress={() => void refetch()}>
              {t('aiSettings.chatMcp.retry', {
                defaultValue: 'Try again',
              })}
            </Button>
          </View>
        )}
        {servers.length > 0 && (
          <NotSearchable reason="your own MCP servers and switch parts">
            <View testID="chat-mcp-servers-section" className="mb-6">
              <Text className="text-text-primary text-base font-semibold mb-1">
                {t('aiSettings.chatMcp.title', {
                  defaultValue: 'Outside tools',
                })}
              </Text>
              <Text className="text-text-secondary text-sm mb-3">
                {t('aiSettings.chatMcp.description', {
                  defaultValue:
                    'Your admin added these services from outside SparkyFitness. When one is on, Sparky can send it parts of your chat and read what it sends back. Each is off until you turn it on.',
                })}
              </Text>
              {servers.map((server) => {
                const label = t('aiSettings.chatMcp.allow', {
                  defaultValue: 'Let Sparky use {{name}}',
                  name: server.name,
                });
                return (
                  <View
                    key={server.id}
                    className="bg-surface rounded-xl p-3 mb-2 flex-row justify-between items-center"
                  >
                    <View className="flex-shrink">
                      <Text className="text-text-primary text-base">
                        {label}
                      </Text>
                      {server.send_user_id && (
                        <Text className="text-text-secondary text-sm">
                          {t('aiSettings.chatMcp.accountId', {
                            defaultValue: 'Sees your account ID.',
                          })}
                        </Text>
                      )}
                    </View>
                    <Switch
                      testID={`chat-mcp-server-switch-${server.id}`}
                      accessibilityLabel={label}
                      value={server.enabled}
                      disabled={savingServerIds.includes(server.id)}
                      onValueChange={(enabled) =>
                        save({
                          server_id: server.id,
                          enabled,
                          send_user_id: server.send_user_id,
                        })
                      }
                    />
                  </View>
                );
              })}
            </View>
          </NotSearchable>
        )}
        <Text className="text-text-primary text-base font-semibold mb-1">
          {t('aiSettings.server.inUseTitle', { defaultValue: 'In use now' })}
        </Text>
        <View className="bg-surface rounded-xl p-3 mb-6 shadow-sm">
          <Text
            testID="ai-settings-provider"
            className="text-text-primary text-base"
          >
            {providerText}
          </Text>
          <Text className="text-text-secondary text-sm mt-2">
            {t('aiSettings.server.inUseDescription', {
              defaultValue:
                'The service your chat and other text AI features use right now. Photos and labels can use a different one, chosen above. Label scans can run on this phone instead, below.',
            })}
          </Text>
        </View>

        <AiServicesSection
          onAdd={() => navigation.navigate('AiServiceForm')}
          onEdit={(serviceId) =>
            navigation.navigate('AiServiceForm', { serviceId })
          }
        />

        <SettingsTarget id="onDeviceScan">
          <Text className="text-text-primary text-base font-semibold mb-1">
            {isIOS
              ? t('aiSettings.onDevice.title', {
                  defaultValue: 'On-device (Apple Intelligence)',
                })
              : t('aiSettings.onDevice.androidTitle', {
                  defaultValue: 'On-device (Gemini Nano)',
                })}
          </Text>
          {onDeviceStatus === 'available' ? (
            <>
              <Text className="text-text-secondary text-sm mb-3">
                {t('aiSettings.onDevice.description', {
                  defaultValue:
                    'These run on this phone. Anything the on-device model cannot handle falls back to the server provider.',
                })}
              </Text>
              <ToggleCard
                testID="ai-label-scan-switch"
                title={t('aiSettings.onDevice.labelScan.title', {
                  defaultValue: 'Scan Labels On Device',
                })}
                description={
                  isIOS
                    ? t('aiSettings.onDevice.labelScan.description', {
                        defaultValue:
                          'Read nutrition labels with Apple Intelligence on this device. If it cannot read a label, the server AI provider is used instead.',
                      })
                    : t('aiSettings.onDevice.labelScan.androidDescription', {
                        defaultValue:
                          'Read nutrition labels with Gemini Nano on this device. If it cannot read a label, the server AI provider is used instead.',
                      })
                }
                value={onDeviceLabelScanEnabled}
                onValueChange={setOnDeviceLabelScanEnabled}
              />
            </>
          ) : onDeviceStatus === 'downloadable' ? (
            <View className="bg-surface rounded-xl p-3 mb-4 shadow-sm">
              <Text className="text-base font-semibold text-text-primary">
                {t('aiSettings.onDevice.downloadable.title', {
                  defaultValue: 'Model download required',
                })}
              </Text>
              <Text className="text-text-secondary text-sm mt-2">
                {t('aiSettings.onDevice.downloadable.description', {
                  defaultValue:
                    'Download Gemini Nano to read nutrition and supplement labels on this device. Until it is ready, label scans use the server AI provider.',
                })}
              </Text>
              <Button
                testID="ai-on-device-download-button"
                className="mt-3"
                onPress={() => void downloadModel()}
              >
                {t('aiSettings.onDevice.downloadable.action', {
                  defaultValue: 'Download model',
                })}
              </Button>
            </View>
          ) : onDeviceStatus === 'downloading' ? (
            <View
              testID="ai-on-device-downloading-card"
              className="bg-surface rounded-xl p-3 mb-4 shadow-sm"
            >
              <View className="flex-row items-center gap-2">
                <ActivityIndicator size="small" />
                <Text className="text-base font-semibold text-text-primary flex-shrink">
                  {t('aiSettings.onDevice.downloading.title', {
                    defaultValue: 'Downloading Gemini Nano…',
                  })}
                </Text>
              </View>
              <Text className="text-text-secondary text-sm mt-2">
                {hasDownloadTotal && downloadPercent !== null
                  ? t('aiSettings.onDevice.downloading.progress', {
                      defaultValue:
                        '{{percent}}% ({{downloadedMb}} / {{totalMb}} MB)',
                      percent: formatLocalizedNumber(downloadPercent),
                      downloadedMb: formatLocalizedNumber(
                        downloadProgress.bytesDownloaded! / (1024 * 1024),
                        { maximumFractionDigits: 1 }
                      ),
                      totalMb: formatLocalizedNumber(
                        downloadProgress.totalBytesToDownload! / (1024 * 1024),
                        { maximumFractionDigits: 1 }
                      ),
                    })
                  : t('aiSettings.onDevice.downloading.indeterminate', {
                      defaultValue:
                        'Downloading the on-device model. Label scans will use the server AI provider until this finishes.',
                    })}
              </Text>
              {downloadPercent !== null && (
                <View className="h-1.5 bg-raised rounded-full overflow-hidden mt-3">
                  <View
                    className="h-full bg-accent-primary rounded-full"
                    style={{ width: `${downloadPercent}%` }}
                  />
                </View>
              )}
              <Button
                testID="ai-on-device-download-button"
                className="mt-3"
                disabled
                loading
              >
                {t('aiSettings.onDevice.downloading.action', {
                  defaultValue: 'Downloading…',
                })}
              </Button>
            </View>
          ) : onDeviceChecking ? (
            <Text className="text-text-secondary text-sm">
              {t('aiSettings.onDevice.checking', {
                defaultValue: 'Checking on-device AI availability…',
              })}
            </Text>
          ) : (
            <Text className="text-text-secondary text-sm">
              {isIOS
                ? t('aiSettings.onDevice.unavailable', {
                    defaultValue:
                      'Not available on this device. It needs iOS 27 or later with Apple Intelligence turned on and ready.',
                  })
                : t('aiSettings.onDevice.androidUnavailable', {
                    defaultValue:
                      'Not available on this device. It needs a supported Android device with Android AICore and Gemini Nano.',
                  })}
            </Text>
          )}
        </SettingsTarget>
      </SettingsTargetScrollView>
    </View>
  );
};

export default AiSettingsScreen;
