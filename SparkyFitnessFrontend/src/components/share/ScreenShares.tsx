/** The Share menus of the Diary and Reports headers. */
import { useTranslation } from 'react-i18next';
import { DayShare, WeekShare } from './DiaryShares';
import { ProgressShare, StreakShare } from './ProgressShares';
import { ShareMenu } from './ShareMenu';

export function DiaryShareMenu({ date }: { date: string }) {
  const { t } = useTranslation();
  return (
    <ShareMenu
      choices={[
        {
          id: 'day',
          label: t('share.menu.day', 'This day'),
          render: (close) => <DayShare date={date} onClose={close} />,
        },
        {
          id: 'streak',
          label: t('share.menu.streak', 'Logging streak'),
          render: (close) => <StreakShare onClose={close} />,
        },
      ]}
    />
  );
}

export function ReportsShareMenu() {
  const { t } = useTranslation();
  return (
    <ShareMenu
      choices={[
        {
          id: 'progress',
          label: t('share.menu.progress', 'My progress'),
          render: (close) => <ProgressShare onClose={close} />,
        },
        {
          id: 'week',
          label: t('share.menu.week', 'Last 7 days'),
          render: (close) => <WeekShare onClose={close} />,
        },
        {
          id: 'streak',
          label: t('share.menu.streak', 'Logging streak'),
          render: (close) => <StreakShare onClose={close} />,
        },
      ]}
    />
  );
}
