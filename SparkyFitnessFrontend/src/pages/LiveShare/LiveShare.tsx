import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  LIVE_SHARE_STALE_SECONDS,
  type LiveShareActivity,
  type LiveShareView,
} from '@workspace/shared';
import { useLiveShare } from '@/hooks/LiveShare/useLiveShare';
import { useNowTicker } from '@/hooks/useNowTicker';
import { LiveShareMap } from './LiveShareMap';

const METERS_PER_MILE = 1609.344;

const formatElapsed = (total: number): string => {
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0
    ? `${hours}:${two(minutes)}:${two(total % 60)}`
    : `${minutes}:${two(total % 60)}`;
};

/** Both units: the visitor has no account to take a preference from. */
const formatDistance = (meters: number, language: string): string => {
  const format = (value: number) =>
    value.toLocaleString(language, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  return `${format(meters / 1000)} km (${format(meters / METERS_PER_MILE)} mi)`;
};

function activityLabel(t: TFunction, activity: LiveShareActivity): string {
  switch (activity) {
    case 'walk':
      return t('liveShare.activity.walk', 'Walk');
    case 'ride':
      return t('liveShare.activity.ride', 'Ride');
    default:
      return t('liveShare.activity.run', 'Run');
  }
}

/** How old the position is. Never a word about whether the person is all right. */
function ageText(t: TFunction, seconds: number): string {
  if (seconds > LIVE_SHARE_STALE_SECONDS) {
    return t('liveShare.stale', {
      defaultValue:
        'No update for {{minutes}} min. The phone may have no signal.',
      minutes: Math.floor(seconds / 60),
    });
  }
  return t('liveShare.updated', {
    defaultValue_one: 'Updated {{count}} second ago',
    defaultValue_other: 'Updated {{count}} seconds ago',
    count: Math.max(0, Math.floor(seconds)),
  });
}

const Message = ({ children }: { children: ReactNode }) => (
  <main className="flex min-h-screen items-center justify-center bg-background p-6 text-center text-foreground">
    <p className="max-w-sm text-lg">{children}</p>
  </main>
);

const Live = ({
  view,
  receivedAt,
}: {
  view: Extract<LiveShareView, { status: 'live' }>;
  receivedAt: number;
}) => {
  const { t, i18n } = useTranslation();
  const now = useNowTicker(1000);
  // The server gave the age when it answered; this page adds its own wait, so
  // the number keeps growing when either phone has no connection.
  const age =
    view.seconds_since_update === null
      ? null
      : view.seconds_since_update + Math.max(0, now - receivedAt) / 1000;
  const stale = age !== null && age > LIVE_SHARE_STALE_SECONDS;

  return (
    <main className="flex h-[100dvh] flex-col bg-background text-foreground">
      <header className="space-y-2 border-b p-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-semibold">
            {activityLabel(t, view.activity)}
          </h1>
          {view.paused && (
            <span className="rounded-full bg-muted px-3 py-1 text-sm">
              {t('liveShare.paused', 'Paused')}
            </span>
          )}
        </div>
        {age !== null && (
          <p
            className={
              stale
                ? 'rounded-md border border-amber-500 bg-amber-50 p-2 text-sm text-amber-950'
                : 'text-sm text-muted-foreground'
            }
          >
            {ageText(t, age)}
          </p>
        )}
        {view.distance_meters !== null && view.elapsed_seconds !== null && (
          <dl className="flex gap-6">
            <div>
              <dt className="text-xs text-muted-foreground">
                {t('liveShare.distance', 'Distance')}
              </dt>
              <dd className="font-medium">
                {formatDistance(view.distance_meters, i18n.language)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {t('liveShare.time', 'Time')}
              </dt>
              <dd className="font-medium">
                {formatElapsed(view.elapsed_seconds)}
              </dd>
            </div>
          </dl>
        )}
      </header>
      <div className="min-h-0 flex-1">
        {view.position ? (
          <LiveShareMap position={view.position} trail={view.trail} />
        ) : (
          <p className="flex h-full items-center justify-center p-6 text-center">
            {t('liveShare.waiting', 'Waiting for the first position.')}
          </p>
        )}
      </div>
      <footer className="border-t p-3 text-center text-xs text-muted-foreground">
        {t(
          'liveShare.notEmergency',
          'This is not an emergency service. It only shows the last position the phone sent.'
        )}
      </footer>
    </main>
  );
};

/** `/live#<token>`: a public page that loads nothing about whoever is signed in. */
const LiveShare = () => {
  const { t } = useTranslation();
  const { hash } = useLocation();
  const { data, dataUpdatedAt, isError } = useLiveShare(hash.slice(1));

  useEffect(() => {
    const tags = [
      ['robots', 'noindex, nofollow'],
      ['referrer', 'no-referrer'],
    ].map(([name = '', content = '']) => {
      const tag = document.createElement('meta');
      tag.name = name;
      tag.content = content;
      document.head.append(tag);
      return tag;
    });
    return () => tags.forEach((tag) => tag.remove());
  }, []);

  if (data === undefined) {
    return (
      <Message>
        {isError
          ? t(
              'liveShare.unreachable',
              'Could not reach the server. Trying again.'
            )
          : t('liveShare.loading', 'Loading…')}
      </Message>
    );
  }
  if (data === null) {
    return (
      <Message>
        {t(
          'liveShare.notWorking',
          'This link does not work. It may have ended, or it may be incomplete.'
        )}
      </Message>
    );
  }
  if (data.status === 'finished') {
    return <Message>{t('liveShare.finished', 'Finished')}</Message>;
  }
  return <Live view={data} receivedAt={dataUpdatedAt} />;
};

export default LiveShare;
