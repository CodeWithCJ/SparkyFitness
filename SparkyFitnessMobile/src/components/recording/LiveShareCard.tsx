import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { LIVE_SHARE_HOURS, type LiveShareActivity } from '@workspace/shared';
import { getAppLocale } from '../../localization';
import {
  cancelLiveShareCreation,
  useLiveShare,
  type LiveShare,
} from '../../services/liveShareService';
import {
  createLiveLink,
  openLiveLink,
  sendLiveLink,
  stopLiveLink,
} from '../../utils/liveShareActions';
import { isPrivateOrLocalHost } from '../../utils/serverUrl';
import SegmentedControl from '../SegmentedControl';
import Button from '../ui/Button';
import Switch from '../ui/Switch';

export interface LiveShareChoice {
  enabled: boolean;
  hours: (typeof LIVE_SHARE_HOURS)[number];
  showTrail: boolean;
}

/** The link that exists: until when it works, and what to do with it. */
const ActiveLink: React.FC<{ share: LiveShare; onStop?: () => void }> = ({
  share,
  onStop,
}) => {
  const { t } = useTranslation();
  if (share.ending) {
    return (
      <Text className="text-text-secondary text-xs mt-2">
        {t('recordActivity.liveShare.stopPendingHint', {
          defaultValue:
            'The server could not be reached, so the last position stays visible until it can.',
        })}
      </Text>
    );
  }
  return (
    <>
      <Text className="text-text-secondary text-xs mt-2">
        {t('recordActivity.liveShare.until', {
          defaultValue:
            'Anyone with the link can see where you are until you finish, or until {{time}} at the latest.',
          time: new Date(share.expiresAt).toLocaleTimeString(getAppLocale(), {
            hour: 'numeric',
            minute: '2-digit',
          }),
        })}
      </Text>
      {isPrivateOrLocalHost(share.url) ? (
        <Text className="text-text-primary text-xs mt-2">
          {t('recordActivity.liveShare.homeNetwork', {
            defaultValue:
              'This link uses a home network address, so people elsewhere cannot open it. Your server needs a public address for that.',
          })}
        </Text>
      ) : (
        <Text className="text-text-secondary text-xs mt-2">
          {t('recordActivity.liveShare.checkReach', {
            defaultValue:
              'The app cannot tell whether others can open it. To check, turn off Wi-Fi and open the link yourself.',
          })}
        </Text>
      )}
      <View className="flex-row flex-wrap mt-3">
        <Button
          variant="outline"
          className="mr-2 mb-2"
          onPress={() => sendLiveLink(t, share)}
        >
          {t('recordActivity.liveShare.send', { defaultValue: 'Share link' })}
        </Button>
        <Button
          variant="outline"
          className="mb-2"
          onPress={() => openLiveLink(share)}
        >
          {t('recordActivity.liveShare.openMyself', {
            defaultValue: 'Open the link myself',
          })}
        </Button>
      </View>
      <Button
        variant="destructive"
        testID="live-share-stop"
        onPress={() => (onStop ? onStop() : void stopLiveLink(t))}
      >
        {t('recordActivity.liveShare.stop', { defaultValue: 'Stop sharing' })}
      </Button>
    </>
  );
};

/** Off every time. Before Start: choose how long, and make the link. */
export const LiveShareSetupCard: React.FC<{
  activity: LiveShareActivity;
  choice: LiveShareChoice;
  onChange: (choice: LiveShareChoice) => void;
}> = ({ activity, choice, onChange }) => {
  const { t } = useTranslation();
  const share = useLiveShare();
  const [creating, setCreating] = useState(false);
  const title = t('recordActivity.liveShare.title', {
    defaultValue: 'Share live location',
  });
  const trailTitle = t('recordActivity.liveShare.trail', {
    defaultValue: 'Show the path so far',
  });
  const on = choice.enabled || share !== null;

  return (
    <View className="bg-surface rounded-xl p-4 mt-4" testID="live-share-setup">
      <View className="flex-row items-center justify-between">
        <View className="flex-1 mr-3">
          <Text className="text-text-primary text-sm font-semibold">
            {title}
          </Text>
          <Text className="text-text-secondary text-xs mt-0.5">
            {t('recordActivity.liveShare.description', {
              defaultValue:
                'Send someone a private link to see where you are until you finish.',
            })}
          </Text>
        </View>
        <Switch
          testID="live-share-switch"
          accessibilityLabel={title}
          value={on}
          onValueChange={(enabled) => {
            onChange({ ...choice, enabled });
            if (!enabled) {
              cancelLiveShareCreation();
              if (share) void stopLiveLink(t);
            }
          }}
        />
      </View>
      {on ? (
        <Text className="text-text-primary text-xs font-semibold mt-3">
          {t('recordActivity.liveShare.notEmergency', {
            defaultValue:
              'This is not an emergency service. Nobody is alerted if you stop moving or your phone loses signal.',
          })}
        </Text>
      ) : null}
      {share ? (
        <ActiveLink
          share={share}
          onStop={() => {
            // Start must not make another link.
            onChange({ ...choice, enabled: false });
            void stopLiveLink(t);
          }}
        />
      ) : null}
      {on && !share ? (
        <>
          <Text className="text-text-secondary text-xs mt-3 mb-2">
            {t('recordActivity.liveShare.limit', {
              defaultValue: 'The link stops when you finish, or after:',
            })}
          </Text>
          <SegmentedControl<string>
            segments={LIVE_SHARE_HOURS.map((hours) => ({
              key: String(hours),
              label: t('recordActivity.liveShare.hours', {
                defaultValue: '{{hours}} h',
                hours,
              }),
            }))}
            activeKey={String(choice.hours)}
            onSelect={(key) =>
              onChange({
                ...choice,
                hours:
                  LIVE_SHARE_HOURS.find((hours) => String(hours) === key) ??
                  choice.hours,
              })
            }
          />
          <View className="flex-row items-center justify-between mt-4">
            <View className="flex-1 mr-3">
              <Text className="text-text-primary text-sm">{trailTitle}</Text>
              <Text className="text-text-secondary text-xs mt-0.5">
                {t('recordActivity.liveShare.trailHint', {
                  defaultValue:
                    'Leaves out everything within 200 m of where you start.',
                })}
              </Text>
            </View>
            <Switch
              testID="live-share-trail-switch"
              accessibilityLabel={trailTitle}
              value={choice.showTrail}
              onValueChange={(showTrail) => onChange({ ...choice, showTrail })}
            />
          </View>
          <Button
            variant="outline"
            className="mt-4"
            loading={creating}
            onPress={() => {
              setCreating(true);
              void createLiveLink(t, {
                activity,
                hours: choice.hours,
                show_trail: choice.showTrail,
              }).then(() => setCreating(false));
            }}
          >
            {t('recordActivity.liveShare.create', {
              defaultValue: 'Make the link and share it',
            })}
          </Button>
        </>
      ) : null}
    </View>
  );
};

/** While recording: says that the location is shared, with a way to stop. */
export const LiveShareRunningCard: React.FC = () => {
  const { t } = useTranslation();
  const share = useLiveShare();
  if (!share) return null;
  return (
    <View
      className="bg-surface rounded-xl p-4 mb-4"
      testID="live-share-running"
    >
      <Text className="text-text-primary text-sm font-semibold">
        {share.ending
          ? t('recordActivity.liveShare.stopping', {
              defaultValue: 'Stopping live location',
            })
          : t('recordActivity.liveShare.sharing', {
              defaultValue: 'Sharing your live location',
            })}
      </Text>
      <ActiveLink share={share} />
    </View>
  );
};
