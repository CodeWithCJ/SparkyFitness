import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useLocation } from 'react-router-dom';
import CheckIn from '@/pages/CheckIn/CheckIn';
import { setWebFeatureChoices } from '@/tests/mocks/webFeatures';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock(
  '@/hooks/Settings/useFeatureChoices',
  () => jest.requireActual('@/tests/mocks/webFeatures').featureChoicesModule
);
jest.mock(
  '@/hooks/useCycle',
  () => jest.requireActual('@/tests/mocks/webFeatures').cycleModule
);
let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    activeUserId: 'user-1',
    isActingOnBehalf: mockActingOnBehalf,
  }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    convertWeight: (value: number) => value,
    convertMeasurement: (value: number) => value,
  }),
}));
jest.mock('@/hooks/CheckIn/useCheckInLogic', () => ({
  useCheckInLogic: () => ({
    recentMeasurements: [],
    selectedDate: '2026-11-01',
    setSelectedDate: () => {},
    moodCheckins: [],
  }),
}));
jest.mock('@/hooks/CheckIn/useCheckInPhotos', () => ({
  useCheckInPhotoDates: () => [],
}));
jest.mock('@/hooks/Fasting/useFasting', () => ({
  useUpdateFastMutation: () => ({ mutateAsync: jest.fn() }),
  useAddManualFastMutation: () => ({ mutateAsync: jest.fn() }),
}));

// The page's sections, reduced to what this test looks for.
jest.mock('@/components/DayNavigator', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/CheckIn/CheckInForm', () => ({ CheckInForm: () => null }));
jest.mock('@/pages/CheckIn/RecentActivity', () => ({
  RecentActivity: ({ title }: { title?: string }) => <p>{title}</p>,
}));
jest.mock('@/pages/CheckIn/CheckInTopRow', () => ({
  CheckInTopRow: ({ showFasting }: { showFasting: boolean }) => (
    <p>{showFasting ? 'Check-ins and fasting timer' : 'Check-ins only'}</p>
  ),
}));
jest.mock('@/pages/CheckIn/CheckInPhotos', () => ({
  CheckInPhotos: () => null,
}));
jest.mock('@/pages/CheckIn/SleepEntrySection', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Symptoms/SymptomsPanel', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Fasting/EditFastDialog', () => ({
  EditFastDialog: ({ mode }: { mode?: string }) =>
    mode === 'create' ? null : <p>Edit fast dialog</p>,
}));
jest.mock('@/pages/CheckIn/MindfulnessSection', () => ({
  MindfulnessSection: () => null,
}));
jest.mock('@/pages/CheckIn/OralCareSection', () => ({
  OralCareSection: () => null,
}));

function CurrentSearch() {
  return <p data-testid="search">{useLocation().search}</p>;
}

function renderCheckIn(tab = 'fasting') {
  return render(
    <MemoryRouter initialEntries={[`/checkin?tab=${tab}`]}>
      <CheckIn />
      <CurrentSearch />
    </MemoryRouter>
  );
}

const fastingTab = () =>
  screen.queryByRole('button', { name: 'Fasting & Mood' });
const moodTab = () => screen.queryByRole('button', { name: 'Mood' });

describe('Check-In > Fasting & Mood', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
  });

  it('names the tab Fasting & Mood while fasting is on (or its choice is loading), and Mood while it is off', () => {
    const { unmount } = renderCheckIn('measurements');
    expect(fastingTab()).toBeInTheDocument();
    expect(moodTab()).not.toBeInTheDocument();
    unmount();

    setWebFeatureChoices(undefined);
    const loading = renderCheckIn('measurements');
    expect(fastingTab()).toBeInTheDocument();
    loading.unmount();

    setWebFeatureChoices({ fasting: false });
    renderCheckIn('measurements');
    expect(fastingTab()).not.toBeInTheDocument();
    expect(moodTab()).toBeInTheDocument();
  });

  it('shows the fasting timer, Recent Fasts and the edit dialog while fasting is on', () => {
    renderCheckIn();
    expect(screen.getByText('Check-ins and fasting timer')).toBeInTheDocument();
    expect(screen.getByText('Recent Fasts')).toBeInTheDocument();
    expect(screen.getByText('Edit fast dialog')).toBeInTheDocument();
  });

  it('keeps only the check-ins while fasting is off, at the same address and with no turned-off notice', () => {
    setWebFeatureChoices({ fasting: false });
    renderCheckIn();
    expect(screen.getByText('Check-ins only')).toBeInTheDocument();
    expect(screen.queryByText('Recent Fasts')).not.toBeInTheDocument();
    expect(screen.queryByText('Edit fast dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('Fasting is turned off')).not.toBeInTheDocument();
    expect(screen.getByTestId('search')).toHaveTextContent('tab=fasting');
  });

  it("shows the tab as Fasting & Mood, with the fasting cards, to someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ fasting: false });
    mockActingOnBehalf = true;
    renderCheckIn();
    expect(fastingTab()).toBeInTheDocument();
    expect(screen.getByText('Check-ins and fasting timer')).toBeInTheDocument();
    expect(screen.getByText('Recent Fasts')).toBeInTheDocument();
    expect(screen.getByText('Edit fast dialog')).toBeInTheDocument();
  });
});
