import { Alert, Linking, Share } from 'react-native';
import Toast from 'react-native-toast-message';
import type { TFunction } from 'i18next';
import type { CreateLiveShareBody } from '@workspace/shared';
import {
  LiveShareCancelled,
  startLiveShare,
  stopLiveShare,
  type LiveShare,
} from '../services/liveShareService';
import { isPrivateOrLocalHost } from './serverUrl';

/** Nothing here logs an error: its text could hold the link. */
const ignore = () => undefined;

export function openLiveLink(share: LiveShare): void {
  Linking.openURL(share.url).catch(ignore);
}

const openShareSheet = (t: TFunction, share: LiveShare): Promise<unknown> =>
  Share.share({
    message: t('recordActivity.liveShare.message', {
      defaultValue: 'Follow my live location: {{url}}',
      url: share.url,
    }),
  }).catch(ignore);

/** Opens the phone's share sheet, after a warning when others cannot reach the link. */
export function sendLiveLink(t: TFunction, share: LiveShare): void {
  if (!isPrivateOrLocalHost(share.url)) {
    void openShareSheet(t, share);
    return;
  }
  Alert.alert(
    t('recordActivity.liveShare.homeNetworkTitle', {
      defaultValue: 'Only works on your home network',
    }),
    t('recordActivity.liveShare.homeNetwork', {
      defaultValue:
        'This link uses a home network address, so people elsewhere cannot open it. Your server needs a public address for that.',
    }),
    [
      { text: t('common.cancel', { defaultValue: 'Cancel' }), style: 'cancel' },
      {
        text: t('recordActivity.liveShare.openMyself', {
          defaultValue: 'Open the link myself',
        }),
        onPress: () => openLiveLink(share),
      },
      {
        text: t('recordActivity.liveShare.shareAnyway', {
          defaultValue: 'Share anyway',
        }),
        onPress: () => void openShareSheet(t, share),
      },
    ]
  );
}

/** Makes a link and offers it. Never rejects: a recording may be running. */
export async function createLiveLink(
  t: TFunction,
  body: CreateLiveShareBody
): Promise<void> {
  try {
    sendLiveLink(t, await startLiveShare(body));
  } catch (error) {
    // Switched off or discarded meanwhile: nothing to offer, nothing failed.
    if (error instanceof LiveShareCancelled) return;
    Toast.show({
      type: 'error',
      text1: t('recordActivity.liveShare.createFailed', {
        defaultValue: 'Your location is not being shared',
      }),
      text2: t('recordActivity.liveShare.createFailedHint', {
        defaultValue: 'The link could not be made. Recording is not affected.',
      }),
    });
  }
}

export async function stopLiveLink(t: TFunction): Promise<void> {
  if (await stopLiveShare()) return;
  Toast.show({
    type: 'info',
    text1: t('recordActivity.liveShare.stopPending', {
      defaultValue: 'No new positions are sent',
    }),
    text2: t('recordActivity.liveShare.stopPendingHint', {
      defaultValue:
        'The server could not be reached, so the last position stays visible until it can.',
    }),
  });
}
