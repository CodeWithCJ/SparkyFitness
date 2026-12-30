import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import type {
  AchievementEvents,
  AchievementsOverview,
} from '@workspace/shared';
import AchievementNews from '../../src/components/achievements/AchievementNews';
import DashboardCardHost from '../../src/components/dashboard/DashboardCardHost';
import { initializeI18n } from '../../src/localization/i18n';
import AchievementsScreen from '../../src/screens/AchievementsScreen';
import * as api from '../../src/services/api/achievementsApi';
import { newDashboardCard } from '../../src/utils/dashboardLayout';
import { toAttachmentRequest } from '../../src/utils/socialAttachment';

jest.mock('../../src/services/api/achievementsApi');
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));
let mockFeatureOn = true;
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => mockFeatureOn }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({
    preferences: {
      default_distance_unit: 'km',
      default_weight_unit: 'kg',
      water_display_unit: 'liter',
    },
  }),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
  navigationRef: { isReady: () => true, navigate: jest.fn() },
}));
jest.mock('../../src/components/ServerGate', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../../src/components/ProgressRing', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../src/components/Icon', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const mocked = jest.mocked(api);
const navigation = { navigate: jest.fn() };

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
  streak: { weeks: 6, passes: 1 },
  badges: [
    {
      badge: 'workouts',
      tier: 1,
      source: 'live',
      year: null,
      earned_on: '2027-01-08',
      seen: true,
      event: null,
    },
  ],
  badge_progress: { workouts: 12 },
  leaderboard: { joined: false, handle: null, social_handle: null },
  ...over,
});

const events: AchievementEvents = {
  events: [
    {
      id: '2027-new-year',
      title: 'Fresh Start',
      description: 'Twelve active days in January.',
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

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: 0 } },
        })
      }
    >
      {ui}
    </QueryClientProvider>
  );
const renderScreen = () =>
  wrap(
    <AchievementsScreen navigation={navigation as never} route={{} as never} />
  );

describe('Achievements in the app', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFeatureOn = true;
    mocked.fetchAchievementsStatus.mockResolvedValue({ enabled: true });
    mocked.fetchAchievements.mockResolvedValue(overview());
    mocked.fetchAchievementHistory.mockResolvedValue({ days: [] });
    mocked.fetchAchievementEvents.mockResolvedValue(events);
    mocked.markAchievementsSeen.mockResolvedValue(undefined);
    mocked.joinAchievementLeaderboard.mockResolvedValue(undefined);
  });

  it('shows the level, what gave XP today, the quests and a running event', async () => {
    renderScreen();
    expect(await screen.findByText('Ember')).toBeTruthy();
    expect(screen.getByText('630 XP to level 13')).toBeTruthy();
    expect(screen.getByText('9,000 of 8,000')).toBeTruthy();
    expect(screen.getByText('2 L of 1.92 L')).toBeTruthy();
    expect(screen.getByText('Be active on 4 days')).toBeTruthy();
    expect(await screen.findByText('Fresh Start')).toBeTruthy();
    expect(screen.getByText('3 of 12 active days')).toBeTruthy();
  });

  it('shares the level through the share screen', async () => {
    renderScreen();
    fireEvent.press(await screen.findByLabelText('Share your level'));
    expect(navigation.navigate).toHaveBeenCalledWith('ShareCard', {
      request: { kind: 'award', award: 'level', overview: overview() },
    });
  });

  it('lists badges with the progress to the next tier', async () => {
    renderScreen();
    fireEvent.press(await screen.findByText('Badges'));
    expect(screen.getByText('Bronze')).toBeTruthy();
    expect(screen.getByText('12 / 50 workouts')).toBeTruthy();
    // Only for who has it: nobody can earn it now.
    expect(screen.queryByText('Early Supporter')).toBeNull();
  });

  it('asks for a handle before joining, and reads no board until then', async () => {
    renderScreen();
    fireEvent.press(await screen.findByText('Leaderboard'));
    fireEvent.changeText(screen.getByLabelText('Handle'), ' Alex ');
    fireEvent.press(screen.getByText('Join'));
    await waitFor(() =>
      expect(mocked.joinAchievementLeaderboard).toHaveBeenCalledWith('alex')
    );
    expect(mocked.fetchAchievementLeaderboard).not.toHaveBeenCalled();
  });

  it('says so when the server has it off, and reads nothing', async () => {
    mocked.fetchAchievementsStatus.mockResolvedValue({ enabled: false });
    renderScreen();
    expect(await screen.findByText('Achievements are off')).toBeTruthy();
    expect(mocked.fetchAchievements).not.toHaveBeenCalled();
  });

  it('reads nothing at all while the app switch is off', () => {
    mockFeatureOn = false;
    renderScreen();
    fireEvent.press(screen.getByText('Open Features'));
    expect(navigation.navigate).toHaveBeenCalledWith('FeatureSettings');
    expect(mocked.fetchAchievementsStatus).not.toHaveBeenCalled();
  });

  it('opens the screen from the Dashboard card', async () => {
    wrap(
      <DashboardCardHost
        card={newDashboardCard('achievements')}
        date="2027-01-09"
        isConnected
        navigation={navigation}
      />
    );
    fireEvent.press(await screen.findByText('65 XP today'));
    expect(navigation.navigate).toHaveBeenCalledWith('Achievements');
  });

  it('tells about a new level and badge once, and marks them as seen', async () => {
    mocked.fetchAchievements.mockResolvedValue(
      overview({
        last_seen_level: 11,
        badges: [{ ...overview().badges[0]!, seen: false }],
      })
    );
    wrap(<AchievementNews />);
    await waitFor(() =>
      expect(mocked.markAchievementsSeen).toHaveBeenCalledWith({
        level: 12,
        badges: [{ badge: 'workouts', tier: 1 }],
      })
    );
    expect(Toast.show).toHaveBeenCalledTimes(1);
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        text1: 'You reached level 12',
        text2: 'New badge: Bronze · Workouts',
      })
    );
  });

  it('names a shared award by its badge and tier', () => {
    const award = (id: string) =>
      toAttachmentRequest({ kind: 'award', id, label: '' }, {});
    expect(award('level')).toEqual({ kind: 'award' });
    expect(award('event:2027-new-year:1')).toEqual({
      kind: 'award',
      badge: 'event:2027-new-year',
      tier: 1,
    });
  });
});
