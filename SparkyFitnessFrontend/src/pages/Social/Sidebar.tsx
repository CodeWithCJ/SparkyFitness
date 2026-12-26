import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { challengeStateNow, type SocialOwnProfile } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  useChallenges,
  useChallengesAvailable,
} from '@/hooks/Challenges/useChallenges';
import { useSocialPeople } from '@/hooks/Social/useSocialData';
import ChallengeStandingsCard from '@/pages/Diary/ChallengeStandingsCard';
import { PeopleList, PersonRow } from './People';
import { SocialAvatar } from './SocialAvatar';

const SUGGESTIONS_SHOWN = 5;

const ProfileSummary = ({ profile }: { profile: SocialOwnProfile }) => {
  const { t } = useTranslation();
  const page = `/social/u/${profile.handle}`;
  const counts = [
    [
      page,
      profile.post_count,
      t('social.postCount', {
        count: profile.post_count,
        defaultValue_one: 'Post',
        defaultValue_other: 'Posts',
      }),
    ],
    [
      '/social/people',
      profile.follower_count,
      t('social.followerCount', {
        count: profile.follower_count,
        defaultValue_one: 'Follower',
        defaultValue_other: 'Followers',
      }),
    ],
    [
      '/social/people',
      profile.following_count,
      t('social.following', 'Following'),
    ],
  ] as const;
  return (
    <Card>
      <CardContent className="space-y-4 pt-4">
        <Link to={page} className="flex items-center gap-3">
          <SocialAvatar person={profile} className="h-12 w-12" />
          <span className="min-w-0">
            <span className="block truncate font-semibold">
              {profile.display_name}
            </span>
            <span className="block truncate text-sm text-muted-foreground">
              @{profile.handle}
            </span>
          </span>
        </Link>
        <div className="grid grid-cols-3 text-center">
          {counts.map(([to, count, label]) => (
            <Link key={label} to={to} className="rounded py-1 hover:bg-accent">
              <span className="block font-semibold tabular-nums">{count}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {label}
              </span>
            </Link>
          ))}
        </div>
      </CardContent>
    </Card>
  );
};

/** People the reader does not follow yet. */
const Suggestions = () => {
  const { t } = useTranslation();
  const people = useSocialPeople('search', '');
  if (!people.data) return null;
  const shown = people.data
    .filter((person) => person.following === 'none')
    .slice(0, SUGGESTIONS_SHOWN);
  const findPeople = (
    <Button asChild variant="outline" size="sm" className="w-full">
      <Link to="/social/people">{t('social.findPeople', 'Find people')}</Link>
    </Button>
  );
  // Everyone listed is followed already.
  if (people.data.length > 0 && shown.length === 0) return findPeople;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">
          {t('social.suggestions', 'People on this server')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {people.data.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t(
              'social.nobodyElse',
              'Nobody else has joined yet. People appear here once they join Social.'
            )}
          </p>
        )}
        {shown.length > 0 && (
          <div className="divide-y">
            {shown.map((person) => (
              <PersonRow key={person.user_id} person={person} list="search" />
            ))}
          </div>
        )}
        {findPeople}
      </CardContent>
    </Card>
  );
};

const Challenges = () => {
  const { available } = useChallengesAvailable();
  const { data } = useChallenges(available);
  const current = available
    ? (data ?? []).filter(
        (challenge) => challengeStateNow(challenge) !== 'ended'
      )
    : [];
  return current.length > 0 ? (
    <ChallengeStandingsCard challenges={current} />
  ) : null;
};

/** Beside the feed on wide screens. Leaves out what the page itself shows. */
export const Sidebar = ({
  profile,
  isChild,
  view,
}: {
  profile: SocialOwnProfile;
  isChild: boolean;
  view: 'feed' | 'people' | 'notifications' | 'profile' | 'post';
}) => {
  const { t } = useTranslation();
  return (
    <aside className="hidden space-y-3 self-start lg:sticky lg:top-4 lg:block">
      {view !== 'profile' && <ProfileSummary profile={profile} />}
      {view !== 'people' && (
        <>
          <PeopleList
            list="requests"
            title={t('social.requests', 'Follow requests')}
          />
          {/* Child accounts cannot follow anyone. */}
          {!isChild && <Suggestions />}
        </>
      )}
      <Challenges />
    </aside>
  );
};
