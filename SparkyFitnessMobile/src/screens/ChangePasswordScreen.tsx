import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';

import Button from '../components/ui/Button';
import FormInput from '../components/FormInput';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { serverConfigsQueryKey } from '../hooks/queryKeys';
import { useSideInsets } from '../hooks/useVerticalBar';
import {
  PasswordChangedSessionNotSavedError,
  changePassword,
  notifySessionExpired,
} from '../services/api/authService';
import { getActiveServerConfig } from '../services/storage';
import type { RootStackScreenProps } from '../types/navigation';

type ChangePasswordScreenProps = RootStackScreenProps<'ChangePassword'>;

/** Same minimum as the server (`minPasswordLength` in auth.ts) and the web form. */
export const MIN_PASSWORD_LENGTH = 8;

const ChangePasswordScreen: React.FC<ChangePasswordScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const side = useSideInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const queryClient = useQueryClient();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const header = useScreenHeader({
    title: t('changePassword.title', { defaultValue: 'Change password' }),
    left: { kind: 'back' },
  });

  const errorFor = (message: string): string => {
    if (message.includes('INVALID_PASSWORD')) {
      return t('changePassword.wrongCurrent', {
        defaultValue: 'The current password is not correct.',
      });
    }
    if (message.includes('CREDENTIAL_ACCOUNT_NOT_FOUND')) {
      return t('changePassword.noPassword', {
        defaultValue:
          'This account has no password yet. It signs in another way, for example with SSO or a passkey.',
      });
    }
    return t('changePassword.failed', {
      defaultValue: 'The password could not be changed. Please try again.',
    });
  };

  const handleSave = async () => {
    if (!currentPassword) {
      setError(
        t('changePassword.currentRequired', {
          defaultValue: 'Please enter your current password.',
        })
      );
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setError(
        t('changePassword.tooShort', {
          defaultValue: 'The new password must be at least {{min}} characters.',
          min: MIN_PASSWORD_LENGTH,
        })
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(
        t('changePassword.mismatch', {
          defaultValue: 'The new passwords do not match.',
        })
      );
      return;
    }

    setError(null);
    setSaving(true);
    let configId: string | null = null;
    try {
      const config = await getActiveServerConfig();
      if (!config) {
        throw new Error('Server configuration not found.');
      }
      configId = config.id;
      await changePassword(config, currentPassword, newPassword);
      // The cached server list still holds the revoked token.
      queryClient.invalidateQueries({ queryKey: serverConfigsQueryKey });
      Toast.show({
        type: 'success',
        text1: t('changePassword.success', {
          defaultValue: 'Password changed',
        }),
      });
      navigation.goBack();
    } catch (err) {
      if (err instanceof PasswordChangedSessionNotSavedError) {
        // The password did change; only this device lost its session. Asking
        // to try again would fail with the old password, so ask to sign in.
        Toast.show({
          type: 'success',
          text1: t('changePassword.success', {
            defaultValue: 'Password changed',
          }),
          text2: t('changePassword.signInAgain', {
            defaultValue: 'Please sign in again with the new password.',
          }),
        });
        navigation.goBack();
        if (configId) {
          notifySessionExpired(configId);
        }
        return;
      }
      setError(errorFor(err instanceof Error ? err.message : String(err)));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingLeft: 16 + side.left,
          paddingRight: 16 + side.right,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
        keyboardShouldPersistTaps="handled"
      >
        <View className="mb-3">
          <Text className="text-sm mb-2 text-text-secondary">
            {t('changePassword.current', {
              defaultValue: 'Current password',
            })}
          </Text>
          <FormInput
            value={currentPassword}
            onChangeText={setCurrentPassword}
            secureTextEntry
            autoComplete="current-password"
            accessibilityLabel={t('changePassword.current', {
              defaultValue: 'Current password',
            })}
          />
        </View>
        <View className="mb-3">
          <Text className="text-sm mb-2 text-text-secondary">
            {t('changePassword.new', { defaultValue: 'New password' })}
          </Text>
          <FormInput
            value={newPassword}
            onChangeText={setNewPassword}
            secureTextEntry
            autoComplete="new-password"
            accessibilityLabel={t('changePassword.new', {
              defaultValue: 'New password',
            })}
          />
        </View>
        <View className="mb-3">
          <Text className="text-sm mb-2 text-text-secondary">
            {t('changePassword.confirm', {
              defaultValue: 'Confirm new password',
            })}
          </Text>
          <FormInput
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            secureTextEntry
            autoComplete="new-password"
            accessibilityLabel={t('changePassword.confirm', {
              defaultValue: 'Confirm new password',
            })}
          />
        </View>

        {error && (
          <View className="mt-1 p-3 rounded-lg bg-bg-danger">
            <Text
              className="text-sm text-text-danger"
              accessibilityRole="alert"
            >
              {error}
            </Text>
          </View>
        )}

        <Button
          variant="primary"
          onPress={handleSave}
          loading={saving}
          className="mt-6"
        >
          {t('changePassword.save', { defaultValue: 'Change password' })}
        </Button>
      </ScrollView>
    </View>
  );
};

export default ChangePasswordScreen;
