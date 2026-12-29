import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import {
  NotSearchable,
  SettingsTarget,
  SettingsTargetScrollView,
} from '../components/SettingsTarget';
import Switch from '../components/ui/Switch';
import { useScaleScan } from '../hooks/useScaleScan';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScaleStore } from '../stores/scaleStore';
import type { RootStackScreenProps } from '../types/navigation';

type KitchenScaleSettingsScreenProps =
  RootStackScreenProps<'KitchenScaleSettings'>;

const KitchenScaleSettingsScreen: React.FC<KitchenScaleSettingsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();

  const paired = useScaleStore((state) => state.paired);
  const enabled = useScaleStore((state) => state.enabled);
  const setPaired = useScaleStore((state) => state.setPaired);
  const forget = useScaleStore((state) => state.forget);
  const setEnabled = useScaleStore((state) => state.setEnabled);
  const scan = useScaleScan();

  const header = useScreenHeader({
    title: t('kitchenScale.title', { defaultValue: 'Kitchen scale' }),
    left: { kind: 'back' },
  });

  const scanSubtitle = scan.scanning
    ? t('kitchenScale.scanning', {
        defaultValue: 'Scanning. Wake your scale by pressing its button.',
      })
    : t('kitchenScale.scanSubtitle', {
        defaultValue:
          'Supported: Renpho Calibra+, Cosori Nutrition Scale. Close the vendor app first.',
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
        {Platform.OS === 'ios' && (
          <SettingsRowGroup>
            <NotSearchable reason="informational iOS status notice">
              <SettingsRow
                icon="scale"
                title={t('kitchenScale.experimentalIos', {
                  defaultValue: 'Experimental on iOS',
                })}
              />
            </NotSearchable>
          </SettingsRowGroup>
        )}

        {paired && (
          <SettingsRowGroup>
            <NotSearchable reason="paired device identity">
              <SettingsRow
                icon="scale"
                title={paired.name}
                subtitle={t('kitchenScale.pairedTitle', {
                  defaultValue: 'Your scale',
                })}
              />
            </NotSearchable>
            <SettingsTarget id="kitchenScaleUse">
              <SettingsRow
                title={t('kitchenScale.useScale', {
                  defaultValue: 'Use scale when adding food',
                })}
                subtitle={t('kitchenScale.useScaleSubtitle', {
                  defaultValue:
                    'Fills the quantity from the scale while you add a food.',
                })}
                subtitleNumberOfLines={0}
                rightAccessory={
                  <Switch
                    value={enabled}
                    onValueChange={setEnabled}
                    accessibilityLabel={t(
                      'kitchenScale.useScaleAccessibility',
                      {
                        defaultValue: 'Use scale when adding food',
                      }
                    )}
                  />
                }
              />
            </SettingsTarget>
            {paired.driverId === 'cosori-vsv3' && (
              <NotSearchable reason="shown only for a paired Cosori scale">
                <SettingsRow
                  icon="settings"
                  title={t('kitchenScale.cosori.manageTitle', {
                    defaultValue: 'Manage scale',
                  })}
                  subtitle={t('kitchenScale.cosori.manageSubtitle', {
                    defaultValue: 'Presets & offline weighings',
                  })}
                  onPress={() => navigation.navigate('CosoriScaleManage')}
                />
              </NotSearchable>
            )}
            <NotSearchable reason="shown only when a scale is paired">
              <SettingsRow
                title={t('kitchenScale.forget', {
                  defaultValue: 'Forget this scale',
                })}
                onPress={forget}
              />
            </NotSearchable>
          </SettingsRowGroup>
        )}

        <SettingsRowGroup>
          <SettingsTarget
            id="kitchenScaleScan"
            standsInFor={[!paired && 'kitchenScaleUse']}
          >
            <SettingsRow
              icon="scale"
              title={t('kitchenScale.scan', {
                defaultValue: 'Scan for scales',
              })}
              subtitle={scanSubtitle}
              subtitleNumberOfLines={0}
              onPress={() => {
                void scan.start();
              }}
            />
          </SettingsTarget>
        </SettingsRowGroup>

        {scan.access === 'bluetooth-off' && (
          <SettingsRowGroup>
            <NotSearchable reason="transient Bluetooth status message">
              <SettingsRow
                title={t('kitchenScale.bluetoothOff', {
                  defaultValue: 'Bluetooth is off. Turn it on and scan again.',
                })}
              />
            </NotSearchable>
          </SettingsRowGroup>
        )}
        {scan.access === 'permission-denied' && (
          <SettingsRowGroup>
            <NotSearchable reason="transient Bluetooth permission notice">
              <SettingsRow
                title={t('kitchenScale.permissionDenied', {
                  defaultValue:
                    'Bluetooth permission is needed to find your scale.',
                })}
              />
            </NotSearchable>
          </SettingsRowGroup>
        )}
        {scan.error && (
          <SettingsRowGroup>
            <NotSearchable reason="transient scan error message">
              <SettingsRow
                title={t('kitchenScale.scanError', {
                  defaultValue: 'Scan failed: {{message}}',
                  message: scan.error,
                })}
              />
            </NotSearchable>
          </SettingsRowGroup>
        )}

        {scan.results.length > 0 && (
          <SettingsRowGroup>
            {scan.results.map((result) => (
              <NotSearchable
                key={result.advertisement.deviceId}
                reason="transient discovered Bluetooth device"
              >
                <SettingsRow
                  icon="scale"
                  title={result.displayName}
                  subtitle={
                    result.advertisement.name ?? result.advertisement.deviceId
                  }
                  onPress={() => {
                    scan.stop();
                    setPaired({
                      driverId: result.driverId,
                      deviceId: result.advertisement.deviceId,
                      name: result.advertisement.name ?? result.displayName,
                      driverMetadata: result.driverMetadata,
                    });
                  }}
                />
              </NotSearchable>
            ))}
          </SettingsRowGroup>
        )}
      </SettingsTargetScrollView>
    </View>
  );
};

export default KitchenScaleSettingsScreen;
