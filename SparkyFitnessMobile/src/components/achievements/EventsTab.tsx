import React from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Text, View } from 'react-native';
import { daysBetween } from '@workspace/shared';
import { useAchievementEvents } from '../../hooks/useAchievements';
import { getAppLocale } from '../../localization';
import { formatDate } from '../../utils/dateUtils';
import BadgeArt from './BadgeArt';
import EventBanner from './EventBanner';
import { LoadFailed, Note, Rows, Section } from './Section';

const EventsTab: React.FC<{ today: string }> = ({ today }) => {
  const { t } = useTranslation();
  const { data, isLoading, refetch } = useAchievementEvents();
  const date = (day: string) => formatDate(day, getAppLocale());
  if (isLoading) return <ActivityIndicator className="mt-8" />;
  if (!data) return <LoadFailed onRetry={() => void refetch()} />;
  const of = (state: string) => data.events.filter((e) => e.state === state);
  const running = of('running');
  const upcoming = of('upcoming');
  const ended = of('ended');
  return (
    <>
      <Text className="mb-4 text-sm text-text-secondary">
        {t('achievements.events.intro', {
          defaultValue:
            'Events run for a short time and give a badge, not XP. Reach the goal between the two dates and the badge is yours for good.',
        })}
      </Text>
      {running.map((event) => (
        <EventBanner key={event.id} event={event} today={today} />
      ))}
      {running.length + upcoming.length === 0 ? (
        <View className="mb-5">
          <Rows>
            <Note>
              {t('achievements.events.none', {
                defaultValue: 'No event is planned right now.',
              })}
            </Note>
          </Rows>
        </View>
      ) : null}
      {upcoming.length > 0 ? (
        <Section
          title={t('achievements.events.upcoming', {
            defaultValue: 'Coming up',
          })}
        >
          <Rows>
            {upcoming.map((event) => (
              <View key={event.id} className="flex-row items-center gap-3 py-3">
                <BadgeArt
                  badge={event.id}
                  tier={1}
                  event={event}
                  locked
                  size={52}
                />
                <View className="flex-1">
                  <Text className="text-base font-medium text-text-primary">
                    {event.title}
                  </Text>
                  <Text className="text-sm text-text-secondary">
                    {event.description}
                  </Text>
                  <Text className="text-sm text-text-muted">
                    {date(event.starts)} – {date(event.ends)}
                    {' · '}
                    {t('achievements.events.startsIn', {
                      count: daysBetween(today, event.starts),
                      defaultValue: 'In {{count}} days',
                      defaultValue_one: 'In {{count}} day',
                      defaultValue_other: 'In {{count}} days',
                    })}
                  </Text>
                </View>
              </View>
            ))}
          </Rows>
        </Section>
      ) : null}
      {ended.length > 0 ? (
        <Section
          title={t('achievements.events.past', { defaultValue: 'Past events' })}
        >
          <Rows>
            {ended.map((event) => (
              <View key={event.id} className="flex-row items-center gap-3 py-3">
                <BadgeArt
                  badge={event.id}
                  tier={1}
                  event={event}
                  locked={event.earned_on === null}
                  size={52}
                />
                <View className="flex-1">
                  <Text className="text-base font-medium text-text-primary">
                    {event.title}
                  </Text>
                  <Text className="text-sm text-text-secondary">
                    {event.earned_on
                      ? t('achievements.badges.earnedOn', {
                          defaultValue: 'Earned {{date}}',
                          date: date(event.earned_on),
                        })
                      : t('achievements.events.missed', {
                          defaultValue: 'Ended',
                        })}
                  </Text>
                </View>
              </View>
            ))}
          </Rows>
        </Section>
      ) : null}
    </>
  );
};

export default EventsTab;
