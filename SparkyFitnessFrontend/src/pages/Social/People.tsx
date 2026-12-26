import LoadError from '@/pages/Challenges/LoadError';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useSocialMutation } from '@/hooks/Social/useSocial';
import { useDebounce } from '@/hooks/useDebounce';
import {
  socialActions,
  useSocialPeople,
  type SocialListPerson,
  type SocialPeopleList,
} from '@/hooks/Social/useSocialData';
import { SocialAvatar } from './SocialAvatar';

export const PersonRow = ({
  person,
  list,
  isChild = false,
}: {
  person: SocialListPerson;
  list: SocialPeopleList;
  /** Child accounts follow nobody, so they are not offered it. */
  isChild?: boolean;
}) => {
  const { t } = useTranslation();
  const act = useSocialMutation((work: () => Promise<unknown>) => work());
  const id = person.user_id;
  const button = (
    label: string,
    work: () => Promise<unknown>,
    variant: 'default' | 'outline' | 'ghost' = 'outline'
  ) => (
    <Button
      size="sm"
      variant={variant}
      disabled={act.isPending}
      onClick={() => act.mutate(work)}
    >
      {label}
    </Button>
  );
  return (
    <div className="flex items-center justify-between gap-2 py-2">
      <Link
        to={`/social/u/${person.handle}`}
        className="flex min-w-0 items-center gap-3"
      >
        <SocialAvatar person={person} className="h-9 w-9" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">
            {person.display_name}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            @{person.handle}
          </span>
        </span>
      </Link>
      <div className="flex shrink-0 gap-1">
        {list === 'requests' && (
          <>
            {button(
              t('social.accept', 'Accept'),
              () => socialActions.acceptFollower(id),
              'default'
            )}
            {button(
              t('social.decline', 'Decline'),
              () => socialActions.removeFollower(id),
              'ghost'
            )}
          </>
        )}
        {list === 'followers' &&
          button(t('social.remove', 'Remove'), () =>
            socialActions.removeFollower(id)
          )}
        {(list === 'search' || list === 'following') &&
          !(isChild && person.following === 'none') &&
          (person.following === 'none'
            ? button(
                t('social.follow', 'Follow'),
                () => socialActions.follow(id),
                'default'
              )
            : button(
                person.following === 'pending'
                  ? t('social.requested', 'Requested')
                  : t('social.unfollow', 'Unfollow'),
                () => socialActions.unfollow(id)
              ))}
        {list === 'blocked' &&
          button(t('social.unblock', 'Unblock'), () =>
            socialActions.setBlocked(id, 'block', false)
          )}
        {list === 'muted' &&
          button(t('social.unmute', 'Unmute'), () =>
            socialActions.setBlocked(id, 'mute', false)
          )}
      </div>
    </div>
  );
};

/** One list of people; renders nothing while empty unless told what to say. */
export const PeopleList = ({
  list,
  title,
  empty,
  search = '',
  isChild = false,
}: {
  list: SocialPeopleList;
  title?: string;
  empty?: string;
  search?: string;
  isChild?: boolean;
}) => {
  const { t } = useTranslation();
  const people = useSocialPeople(list, search);
  if (people.isError && !people.data) {
    return (
      <LoadError
        message={t('social.loadFailed', 'Could not load this.')}
        onRetry={() => void people.refetch()}
      />
    );
  }
  if (!people.data) {
    // Only the list that always shows says it is still coming.
    return empty ? (
      <p className="p-4 text-center text-sm text-muted-foreground">
        {t('common.loading', 'Loading...')}
      </p>
    ) : null;
  }
  if (people.data.length === 0 && !empty) return null;
  return (
    <Card>
      {title && (
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{title}</CardTitle>
        </CardHeader>
      )}
      <CardContent className={title ? 'divide-y' : 'divide-y pt-4'}>
        {people.data.length === 0 && (
          <p className="text-sm text-muted-foreground">{empty}</p>
        )}
        {people.data.map((person) => (
          <PersonRow
            key={person.user_id}
            person={person}
            list={list}
            isChild={isChild}
          />
        ))}
      </CardContent>
    </Card>
  );
};

export const People = ({ isChild = false }: { isChild?: boolean }) => {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const term = useDebounce(search, 300);
  return (
    <div className="space-y-3">
      <Input
        value={search}
        maxLength={60}
        aria-label={t('social.search', 'Search people by name or handle')}
        placeholder={t('social.search', 'Search people by name or handle')}
        onChange={(event) => setSearch(event.target.value)}
      />
      <PeopleList
        list="search"
        search={term}
        isChild={isChild}
        empty={t('social.noPeople', 'Nobody found.')}
      />
      <PeopleList
        list="requests"
        title={t('social.requests', 'Follow requests')}
      />
      <PeopleList
        list="following"
        title={t('social.following', 'Following')}
        isChild={isChild}
      />
      <PeopleList list="followers" title={t('social.followers', 'Followers')} />
      <PeopleList list="muted" title={t('social.muted', 'Muted')} />
      <PeopleList list="blocked" title={t('social.blocked', 'Blocked')} />
    </div>
  );
};
