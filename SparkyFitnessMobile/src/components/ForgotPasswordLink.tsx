import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useCSSVariable } from 'uniwind';

import Button from './ui/Button';
import FormInput from './FormInput';
import FullScreenModalBody from './FullScreenModalBody';
import Icon from './Icon';
import { requestPasswordReset } from '../services/api/authService';
import { addLog } from '../services/LogService';
import { getErrorMessage } from '../utils/errors';

interface ForgotPasswordLinkProps {
  /** Server the reset request goes to. The link is hidden without one. */
  serverUrl: string;
  /** Pre-fills the email field with what the sign-in form already has. */
  initialEmail?: string;
  /** Proxy headers for this server, from the form or the saved config. */
  proxyHeaders?: Record<string, string>;
}

const NO_PROXY_HEADERS: Record<string, string> = {};

type Status = 'idle' | 'sending' | 'sent';

/**
 * "Forgot password?" under a sign-in form's password field, and the screen it
 * opens: the person enters their email and the server sends a reset link. The
 * link in that email opens the web app's reset page. Callers render this only
 * when the server has email & password login enabled.
 */
const ForgotPasswordLink: React.FC<ForgotPasswordLinkProps> = ({
  serverUrl,
  initialEmail = '',
  proxyHeaders = NO_PROXY_HEADERS,
}) => {
  const { t } = useTranslation();
  const [textSecondary] = useCSSVariable(['--color-text-secondary']) as [
    string,
  ];
  const [visible, setVisible] = useState(false);
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState('');
  // Bumped on every open and close, so a request started before the screen
  // was closed cannot update the form of a later opening.
  const requestGeneration = useRef(0);

  if (!serverUrl.trim()) {
    return null;
  }

  const open = () => {
    requestGeneration.current += 1;
    setEmail(initialEmail.trim());
    setStatus('idle');
    setError(null);
    setVisible(true);
  };

  const close = () => {
    requestGeneration.current += 1;
    setVisible(false);
  };

  const handleSend = async () => {
    const trimmed = email.trim();
    if (!trimmed) {
      setError(
        t('auth.forgotPasswordScreen.emailRequired', {
          defaultValue: 'Please enter your email address.',
        })
      );
      return;
    }
    setError(null);
    setStatus('sending');
    const generation = requestGeneration.current;
    try {
      await requestPasswordReset(serverUrl, trimmed, proxyHeaders);
      if (generation !== requestGeneration.current) return;
      setSentTo(trimmed);
      setStatus('sent');
    } catch (err) {
      if (generation !== requestGeneration.current) return;
      addLog(
        `[ForgotPassword] Reset request failed: ${getErrorMessage(err)}`,
        'ERROR'
      );
      setError(
        t('auth.forgotPasswordScreen.sendFailed', {
          defaultValue:
            'The reset link could not be sent. Check the server address and try again.',
        })
      );
      setStatus('idle');
    }
  };

  return (
    <>
      <View className="items-end -mt-2 mb-4">
        <Button
          variant="link"
          onPress={open}
          className="py-1 px-0"
          textClassName="text-sm"
        >
          {t('auth.forgotPassword', { defaultValue: 'Forgot password?' })}
        </Button>
      </View>

      <Modal
        supportedOrientations={['portrait', 'landscape']}
        visible={visible}
        animationType="slide"
        onRequestClose={close}
      >
        <KeyboardAvoidingView
          className="flex-1 bg-background"
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <FullScreenModalBody>
            <View className="flex-row items-center px-2 border-b border-border-subtle">
              <Button
                variant="ghost"
                onPress={close}
                accessibilityLabel={t('common.back', { defaultValue: 'Back' })}
                className="p-2"
              >
                <Icon name="chevron-back" size={24} color={textSecondary} />
              </Button>
              <Text
                className="flex-1 text-lg font-semibold text-text-primary"
                accessibilityRole="header"
              >
                {t('auth.forgotPasswordScreen.title', {
                  defaultValue: 'Reset password',
                })}
              </Text>
            </View>

            <ScrollView
              contentContainerStyle={{
                padding: 16,
              }}
              keyboardShouldPersistTaps="handled"
            >
              {status === 'sent' ? (
                <>
                  <Text className="text-base text-text-primary mb-6">
                    {t('auth.forgotPasswordScreen.sent', {
                      defaultValue:
                        'If an account exists for {{email}}, we sent a link to reset the password. Open it, set a new password, then sign in here with it.',
                      email: sentTo,
                    })}
                  </Text>
                  <Button variant="primary" onPress={close}>
                    {t('auth.forgotPasswordScreen.backToSignIn', {
                      defaultValue: 'Back to sign in',
                    })}
                  </Button>
                </>
              ) : (
                <>
                  <Text className="text-sm text-text-secondary mb-4">
                    {t('auth.forgotPasswordScreen.intro', {
                      defaultValue:
                        "Enter the email address of your account. We'll send you a link to set a new password.",
                    })}
                  </Text>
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
                    autoFocus={!initialEmail.trim()}
                  />
                  {error && (
                    <View className="mt-3 p-3 rounded-lg bg-bg-danger">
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
                    onPress={handleSend}
                    loading={status === 'sending'}
                    className="mt-6"
                  >
                    {t('auth.forgotPasswordScreen.send', {
                      defaultValue: 'Send reset link',
                    })}
                  </Button>
                  <Text className="text-sm text-text-secondary mt-4">
                    {t('auth.forgotPasswordScreen.recoveryCode', {
                      defaultValue:
                        'Have a recovery code? Use "Forgot password" on your server\'s website.',
                    })}
                  </Text>
                </>
              )}
            </ScrollView>
          </FullScreenModalBody>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
};

export default ForgotPasswordLink;
