import { Alert, Linking } from 'react-native';
import { MFA_ENROLLMENT_REQUIRED_CODE } from '@workspace/shared';
import i18n from '../localization/i18n';
import { ApiError } from './api/errors';
import { getActiveServerConfig } from './storage';
import { normalizeUrl } from '../utils/serverUrl';

// One notice at a time: every screen's queries fail together while the
// requirement applies, and repeating the alert for each would bury the app.
const NOTICE_INTERVAL_MS = 10 * 60 * 1000;
// Kept per saved server, so a notice for one account never hides another's.
const lastNoticeAt = new Map<string, number>();

/**
 * True for the 403 the server answers while "Enforce MFA for all users" is
 * on and this account has not set up two-step sign-in yet.
 */
export function isMfaEnrollmentRequiredError(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.statusCode !== 403) return false;
  if (!error.body) return false;
  try {
    const parsed: unknown = JSON.parse(error.body);
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as { code?: unknown }).code === MFA_ENROLLMENT_REQUIRED_CODE
    );
  } catch {
    return false;
  }
}

/**
 * A request was refused because this account must set up two-step sign-in.
 * An account signed in with a session sets it up in the app: the setup screen
 * (MfaRequirementGate) takes over once `refreshStatus` has the server asked
 * again. An API key cannot set it up, so that account gets one alert (at most
 * every ten minutes) pointing to the website.
 */
export function handleMfaEnrollmentRequired(
  error: unknown,
  refreshStatus: () => void
): void {
  if (!isMfaEnrollmentRequiredError(error)) return;
  void (async () => {
    const config = await getActiveServerConfig().catch(() => null);
    if (config?.authType === 'session') {
      refreshStatus();
      return;
    }
    const now = Date.now();
    const noticeKey = config?.id ?? '';
    if (now - (lastNoticeAt.get(noticeKey) ?? -Infinity) < NOTICE_INTERVAL_MS) {
      return;
    }
    lastNoticeAt.set(noticeKey, now);
    const url = config?.url ? normalizeUrl(config.url) : null;
    Alert.alert(
      i18n.t('mfaRequirement.title', {
        defaultValue: 'Two-step sign-in required',
      }),
      i18n.t('mfaRequirement.keyBody', {
        defaultValue:
          'Your server requires two-step sign-in, and an API key cannot set it up. Set it up on the website: this key works again once you have.',
      }),
      [
        ...(url
          ? [
              {
                text: i18n.t('mfaRequirement.openWebsite', {
                  defaultValue: 'Open website',
                }),
                onPress: () => {
                  void Linking.openURL(url).catch(() => undefined);
                },
              },
            ]
          : []),
        { text: i18n.t('common.ok', { defaultValue: 'OK' }) },
      ]
    );
  })();
}

/** Lets the next requirement show its notice again (tests). */
export function resetMfaEnrollmentNotice(): void {
  lastNoticeAt.clear();
}
