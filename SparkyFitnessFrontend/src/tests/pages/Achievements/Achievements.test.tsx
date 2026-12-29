import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { renderWithClient } from '@/tests/test-utils';
import { MemoryRouter } from 'react-router-dom';
import type {
  AchievementEvents,
  AchievementsOverview,
} from '@workspace/shared';
import { HttpApiError } from '@/api/api';
import * as api from '@/api/Achievements/achievementsApi';
import { AchievementNews } from '@/components/Achievements/AchievementNews';
import { toast } from '@/hooks/use-toast';
import Achievements from '@/pages/Achievements/Achievements';
import { entryFor } from '@/pages/Social/shareDraft';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/api/Achievements/achievementsApi');
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { fullName: 'Alex Example' } }),
}));
const active = { isActingOnBehalf: false };
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => active,
}));
let featureOn = true;
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({ isEnabled: () => featureOn }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    weightUnit: 'kg',
    distanceUnit: 'km',
    water_display_unit: 'liter',
    timezone: 'UTC',
    convertWeight: (n: number) => n,
    convertDistance: (n: number) => n,
    formatDate: (d: string) => `on ${d}`,
  }),
}));
const shareDialog = jest.fn();
jest.mock('@/components/share/ShareDialog', () => ({
  ShareDialog: (props: unknown) => {
    shareDialog(props);
    return <div>share dialog</div>;
  },
}));

const mocked = jest.mocked(api);

const overview = (
  over: Partial<AchievementsOverview> = {}
): AchievementsOverview => ({
  start_day: '2027-01-01',
  total_xp: 8010,
  level: { level: 12, rank: 'ember', stars: 0, startXp: 7260, nextXp: 8640 },
  last_seen_level: 12,
  today: {
    day: '2027-01-09',
    xp: 65,
    quest_xp: 0,
    capped: false,
    parts: [
      { rule: 'workout', xp: 45, value: 45 },
      { rule: 'steps', xp: 10, value: 9000, target: 8000 },
      { rule: 'water', xp: 5, value: 2000, target: 1920 },
      { rule: 'mood', xp: 5 },
    ],
  },
  week: {
    week_start: '2027-01-04',
    active_days: 3,
    active_on: ['2027-01-04', '2027-01-06', '2027-01-09'],
    quests: [
      {
        kind: 'active_days',
        target: 4,
        xp: 50,
        progress: 3,
        completedOn: null,
      },
    ],
  },
  streak: { weeks: 9, passes: 1 },
  badges: [
    {
      badge: 'workouts',
      tier: 1,
      source: 'live',
      year: null,
      earned_on: '2027-01-05',
      seen: true,
      event: null,
    },
  ],
  badge_progress: { workouts: 46 },
  leaderboard: { joined: false, handle: null, social_handle: null },
  ...over,
});

const events: AchievementEvents = {
  events: [
    {
      id: '2027-new-year',
      title: 'New Year 2027',
      description: 'Start the year moving.',
      starts: '2027-01-04',
      ends: '2027-01-31',
      goal: 'active_days',
      target: 12,
      icon: 'sparkles',
      color: 'blue',
      state: 'running',
      progress: 3,
      earned_on: null,
    },
  ],
};

const renderPage = (ui = <Achievements />) =>
  renderWithClient(<MemoryRouter>{ui}</MemoryRouter>);
const openTab = async (name: string) =>
  fireEvent.mouseDown(await screen.findByRole('tab', { name }), { button: 0 });

beforeEach(() => {
  jest.clearAllMocks();
  active.isActingOnBehalf = false;
  featureOn = true;
  mocked.getAchievementsStatus.mockResolvedValue({ enabled: true });
  mocked.getAchievements.mockResolvedValue(overview());
  mocked.getAchievementHistory.mockResolvedValue({ days: [] });
  mocked.getAchievementEvents.mockResolvedValue(events);
  mocked.markAchievementsSeen.mockResolvedValue(undefined);
  mocked.joinAchievementLeaderboard.mockResolvedValue(undefined);
  mocked.leaveAchievementLeaderboard.mockResolvedValue(undefined);
});

describe('Achievements page', () => {
  it('shows the level, why today earned XP, the quests and a running event', async () => {
    renderPage();
    expect(await screen.findByText('Ember')).toBeInTheDocument();
    expect(screen.getByText('630 XP to level 13')).toBeInTheDocument();
    expect(screen.getByText('+45 XP')).toBeInTheDocument();
    expect(screen.getByText('9,000 of 8,000')).toBeInTheDocument();
    expect(screen.getByText('2 L of 1.9 L')).toBeInTheDocument();
    expect(screen.getByText('Be active on 4 days')).toBeInTheDocument();
    expect(await screen.findByText('New Year 2027')).toBeInTheDocument();
    expect(screen.getByText('3 of 12 active days')).toBeInTheDocument();
  });

  it('shows an earlier day from the history', async () => {
    mocked.getAchievementHistory.mockResolvedValue({
      days: [
        {
          day: '2027-01-08',
          xp: 10,
          quest_xp: 0,
          capped: false,
          parts: [{ rule: 'food', xp: 10 }],
        },
      ],
    });
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Previous day' })
    );
    expect(await screen.findByText('Food logged')).toBeInTheDocument();
    expect(screen.queryByText('+45 XP')).not.toBeInTheDocument();
  });

  it('opens a badge and shares only a tier that is earned', async () => {
    renderPage();
    await openTab('Badges');
    fireEvent.click(await screen.findByRole('button', { name: /^Workouts/ }));
    const share = await screen.findAllByRole('button', { name: /^Share / });
    expect(share).toHaveLength(1);
    fireEvent.click(share[0]!);
    expect(await screen.findByText('share dialog')).toBeInTheDocument();
    expect(shareDialog).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'award',
        social: expect.objectContaining({ id: 'workouts:1' }),
      })
    );
  });

  it('asks before joining the leaderboard, and lists nobody until then', async () => {
    renderPage();
    await openTab('Leaderboard');
    const name = await screen.findByLabelText('Handle');
    expect(name).toHaveValue('alex');
    expect(mocked.getAchievementLeaderboard).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: 'lee_runs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() =>
      expect(mocked.joinAchievementLeaderboard.mock.calls[0]?.[0]).toBe(
        'lee_runs'
      )
    );
  });

  it('joins with the Social handle without asking for one', async () => {
    mocked.getAchievements.mockResolvedValue(
      overview({
        leaderboard: { joined: false, handle: null, social_handle: 'lee' },
      })
    );
    renderPage();
    await openTab('Leaderboard');
    expect(
      await screen.findByText('You will appear as @lee, your Social handle.')
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Handle')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() =>
      expect(mocked.joinAchievementLeaderboard).toHaveBeenCalled()
    );
    expect(
      mocked.joinAchievementLeaderboard.mock.calls[0]?.[0]
    ).toBeUndefined();
  });

  it('says so when a child account may not join', async () => {
    mocked.joinAchievementLeaderboard.mockRejectedValue(
      new HttpApiError('no', 403, 'CHILD_ACCOUNT')
    );
    renderPage();
    await openTab('Leaderboard');
    fireEvent.click(await screen.findByRole('button', { name: 'Join' }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'A child account cannot join the leaderboard.',
        })
      )
    );
  });

  it('shows the board to a member, who can leave', async () => {
    mocked.getAchievements.mockResolvedValue(
      overview({
        leaderboard: { joined: true, handle: 'lee', social_handle: null },
      })
    );
    mocked.getAchievementLeaderboard.mockResolvedValue({
      period: 'week',
      from: '2027-01-04',
      to: '2027-01-10',
      rows: [
        {
          rank: 1,
          handle: 'lee',
          level: 12,
          stars: 0,
          xp: 412,
          is_me: true,
        },
      ],
    });
    renderPage();
    await openTab('Leaderboard');
    expect(await screen.findByText('@lee (you)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Leave leaderboard' }));
    await waitFor(() =>
      expect(mocked.leaveAchievementLeaderboard).toHaveBeenCalled()
    );
  });

  it('reads nothing while acting for someone else', () => {
    active.isActingOnBehalf = true;
    renderPage();
    expect(screen.getByText(/Achievements are personal/)).toBeInTheDocument();
    expect(mocked.getAchievementsStatus).not.toHaveBeenCalled();
    expect(mocked.getAchievements).not.toHaveBeenCalled();
  });

  it('says when the admin has it off', async () => {
    mocked.getAchievementsStatus.mockResolvedValue({ enabled: false });
    renderPage();
    expect(
      await screen.findByText(/turned off on this server/)
    ).toBeInTheDocument();
    expect(mocked.getAchievements).not.toHaveBeenCalled();
  });
});

describe('AchievementNews', () => {
  const unseen = () =>
    overview({
      last_seen_level: 11,
      badges: [{ ...overview().badges[0]!, seen: false }],
    });

  it('says a new level and badge once and marks them seen', async () => {
    mocked.getAchievements.mockResolvedValue(unseen());
    renderPage(<AchievementNews />);
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'You reached level 12',
        description: 'New badge: Bronze · Workouts',
      })
    );
    expect(mocked.markAchievementsSeen.mock.calls[0]?.[0]).toEqual({
      level: 12,
      badges: [{ badge: 'workouts', tier: 1 }],
    });
  });

  it('stays silent with nothing new, and reads nothing while the feature is off', async () => {
    renderPage(<AchievementNews />);
    await waitFor(() => expect(mocked.getAchievements).toHaveBeenCalled());
    expect(toast).not.toHaveBeenCalled();
    mocked.getAchievements.mockClear();
    featureOn = false;
    renderPage(<AchievementNews />);
    await waitFor(() =>
      expect(mocked.getAchievementsStatus).toHaveBeenCalledTimes(2)
    );
    expect(mocked.getAchievements).not.toHaveBeenCalled();
  });
});

describe('sharing an award to Social', () => {
  it('names the badge and tier, an event badge or the level', () => {
    expect(entryFor('award', 'workouts:3', 'x')?.request).toEqual({
      kind: 'award',
      badge: 'workouts',
      tier: 3,
    });
    expect(entryFor('award', 'event:2027-new-year:1', 'x')?.request).toEqual({
      kind: 'award',
      badge: 'event:2027-new-year',
      tier: 1,
    });
    expect(entryFor('award', 'level', 'x')?.request).toEqual({ kind: 'award' });
    expect(entryFor('award', 'nonsense', 'x')).toBeNull();
  });
});
