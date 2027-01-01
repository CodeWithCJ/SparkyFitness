import React from 'react';
import { Alert } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ListRacesResponse, Race } from '@workspace/shared';
import { initializeI18n } from '../../src/localization/i18n';
import RaceDetailScreen from '../../src/screens/RaceDetailScreen';
import RacesScreen from '../../src/screens/RacesScreen';
import * as api from '../../src/services/api/racesApi';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';

jest.mock('../../src/services/api/racesApi');
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));
let mockGender: string | null = 'female';
jest.mock('../../src/hooks/useProfile', () => ({
  useProfile: () => ({
    profile: { date_of_birth: '1991-01-01', gender: mockGender },
  }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { default_distance_unit: 'km' } }),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/hooks/useOpenDiaryRun', () => ({
  useOpenDiaryRun: () => ({ openRun: jest.fn(), opening: false }),
}));
jest.mock('../../src/services/routeService', () => ({
  useRoutes: () => ({ routes: mockRoutes }),
  useRoute: () => ({ route: null }),
}));
let mockRoutes: { id: string; name: string; distanceM: number }[] = [];
jest.mock('../../src/components/CalendarSheet', () => ({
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
const navigation = { navigate: jest.fn(), goBack: jest.fn() };

const race = (over: Partial<Race>): Race => ({
  id: 'past',
  name: 'City 10K',
  race_date: '2027-03-01',
  distance_km: 10,
  surface: 'road',
  goal_seconds: 2880,
  official_seconds: 2872,
  place: 142,
  field_size: 1105,
  category: null,
  notes: null,
  exercise_entry_id: null,
  run: null,
  is_countdown: false,
  ...over,
});

const coming = race({
  id: 'coming',
  name: 'Spring Half',
  race_date: '2027-05-01',
  distance_km: 21.0975,
  goal_seconds: null,
  official_seconds: null,
  place: null,
  field_size: null,
  is_countdown: true,
});

const log = (over: Partial<ListRacesResponse> = {}): ListRacesResponse => ({
  today: '2027-03-03',
  races: [coming, race({})],
  result_prompt: null,
  ...over,
});

const wrap = (node: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false, gcTime: Infinity },
            mutations: { retry: false, gcTime: Infinity },
          },
        })
      }
    >
      {node}
    </QueryClientProvider>
  );

const showList = () =>
  wrap(
    <RacesScreen
      navigation={navigation as never}
      route={{ key: 'r', name: 'Races', params: undefined }}
    />
  );

const showDetail = (params: {
  raceId?: string;
  edit?: boolean;
  runId?: string;
}) =>
  wrap(
    <RaceDetailScreen
      navigation={navigation as never}
      route={{ key: 'd', name: 'RaceDetail', params }}
    />
  );

beforeAll(async () => {
  await initializeI18n();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGender = 'female';
  mockRoutes = [];
  useAppPreferencesStore.setState({
    showRaceAgeGrade: false,
    paceReferenceRace: null,
  });
  mocked.fetchRaces.mockResolvedValue(log());
  mocked.fetchRaceRuns.mockResolvedValue([]);
});

describe('RacesScreen', () => {
  it('lists coming and past races with the best for the distance', async () => {
    showList();

    expect(await screen.findByText('Spring Half')).toBeTruthy();
    expect(screen.getByText('10K best')).toBeTruthy();
    expect(screen.getByText('City 10K')).toBeTruthy();
    expect(screen.queryByText(/Age grade \d+%/)).toBeNull();
  });

  it('links the race counted down to with the training plan', async () => {
    showList();

    fireEvent.press(await screen.findByText('Training plan'));

    expect(navigation.navigate).toHaveBeenCalledWith('RunPrograms');
  });

  it('shows age grades in the list once switched on', async () => {
    showList();

    fireEvent(
      await screen.findByLabelText('Show age grade in the list'),
      'valueChange',
      true
    );

    expect(await screen.findByText(/Age grade \d+%/)).toBeTruthy();
    expect(useAppPreferencesStore.getState().showRaceAgeGrade).toBe(true);
  });

  it('offers no age grade switch when the profile has no sex', async () => {
    mockGender = null;
    showList();

    await screen.findByText('City 10K');

    expect(screen.queryByLabelText('Show age grade in the list')).toBeNull();
  });

  it('asks for a result once the race has passed', async () => {
    mocked.fetchRaces.mockResolvedValue(
      log({
        races: [race({ official_seconds: null })],
        result_prompt: { race_id: 'past', run: null },
      })
    );
    mocked.dismissRacePrompt.mockResolvedValue(undefined);
    showList();

    fireEvent.press(await screen.findByText('Add result'));
    expect(navigation.navigate).toHaveBeenCalledWith('RaceDetail', {
      raceId: 'past',
      edit: true,
      runId: undefined,
    });

    fireEvent.press(screen.getByText('Not now'));
    await waitFor(() =>
      expect(mocked.dismissRacePrompt.mock.calls[0]?.[0]).toBe('past')
    );
  });
});

describe('RaceDetailScreen', () => {
  it('shows the result against the goal, with its age grade', async () => {
    showDetail({ raceId: 'past' });

    expect(await screen.findByText('47:52')).toBeTruthy();
    expect(screen.getByText('142 of 1105')).toBeTruthy();
    expect(screen.getByText('0:08 under')).toBeTruthy();
    expect(screen.getByText(/Age grade \d+%/)).toBeTruthy();
    expect(screen.getByText(/1 easy week before/)).toBeTruthy();
  });

  it('lets the person choose the standards when the profile has no sex', async () => {
    mockGender = null;
    showDetail({ raceId: 'past' });

    fireEvent.press(await screen.findByText('Female standards'));

    expect(screen.getByText(/Age grade \d+%/)).toBeTruthy();
  });

  it('uses a result for training paces only after a yes', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    showDetail({ raceId: 'past' });

    fireEvent.press(await screen.findByText('Use for training paces'));
    expect(useAppPreferencesStore.getState().paceReferenceRace).toBeNull();

    alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
    expect(useAppPreferencesStore.getState().paceReferenceRace).toEqual({
      distanceKm: 10,
      seconds: 2872,
    });
  });

  it('adds a race', async () => {
    mocked.createRace.mockResolvedValue(race({}));
    showDetail({});

    fireEvent.changeText(await screen.findByLabelText('Name'), 'Parkland');
    fireEvent.press(screen.getByText('Save'));

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    expect(mocked.createRace).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Parkland',
        race_date: '2027-03-03',
        distance_km: 10,
        surface: 'road',
      })
    );
  });

  it('saves a typed official time', async () => {
    mocked.updateRace.mockResolvedValue(race({}));
    showDetail({ raceId: 'past', edit: true });

    fireEvent.changeText(await screen.findByLabelText('Official time'), '4630');
    fireEvent.press(screen.getByText('Save'));

    await waitFor(() =>
      expect(mocked.updateRace).toHaveBeenCalledWith(
        'past',
        expect.objectContaining({ official_seconds: 2790 })
      )
    );
  });
});

describe('the pacing plan', () => {
  const paced = race({
    ...coming,
    distance_km: 10,
    goal_seconds: 3000,
    pacing_strategy: null,
    pacing_route_id: null,
  });

  it('lists every split and opens the recorder with the pacer on', async () => {
    mocked.fetchRaces.mockResolvedValue(log({ races: [paced] }));
    showDetail({ raceId: 'coming' });

    expect(await screen.findByText('Pacing plan')).toBeTruthy();
    expect(screen.getByText('25:00')).toBeTruthy();
    expect(screen.getAllByText('50:00').length).toBeGreaterThan(0);

    fireEvent.press(screen.getByText('Record with the pacer'));
    expect(navigation.navigate).toHaveBeenCalledWith('RecordActivity', {
      raceId: 'coming',
    });
  });

  it('saves the way to run it', async () => {
    mocked.fetchRaces.mockResolvedValue(log({ races: [paced] }));
    mocked.updateRace.mockResolvedValue(paced);
    showDetail({ raceId: 'coming' });

    fireEvent.press(await screen.findByText('Faster finish'));
    await waitFor(() =>
      expect(mocked.updateRace).toHaveBeenCalledWith('coming', {
        pacing_strategy: 'faster_finish',
      })
    );
  });

  it('hides the choices an older server cannot keep', async () => {
    const { pacing_strategy: _s, pacing_route_id: _r, ...old } = paced;
    mocked.fetchRaces.mockResolvedValue(log({ races: [old] }));
    showDetail({ raceId: 'coming' });

    expect(await screen.findByText('Pacing plan')).toBeTruthy();
    expect(screen.queryByText('Faster finish')).toBeNull();
    expect(screen.getByText('25:00')).toBeTruthy();
  });

  it('asks for a goal time, and is gone once the race is run', async () => {
    showDetail({ raceId: 'coming' });
    expect(
      await screen.findByText(/Add a distance and a goal time/)
    ).toBeTruthy();
    screen.unmount();

    showDetail({ raceId: 'past' });
    await screen.findByText('City 10K');
    expect(screen.queryByText('Pacing plan')).toBeNull();
  });
});
