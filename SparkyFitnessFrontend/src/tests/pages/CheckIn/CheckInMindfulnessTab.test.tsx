import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useLocation } from 'react-router-dom';
import CheckIn from '@/pages/CheckIn/CheckIn';
import {
  setWebFeatureChoices,
  setWebFeatureOn,
} from '@/tests/mocks/webFeatures';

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
  RecentActivity: () => null,
}));
jest.mock('@/pages/CheckIn/CheckInTopRow', () => ({
  CheckInTopRow: () => null,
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
  EditFastDialog: () => null,
}));
jest.mock('@/pages/CheckIn/MindfulnessSection', () => ({
  MindfulnessSection: () => <p>Mindfulness section</p>,
}));
jest.mock('@/pages/CheckIn/OralCareSection', () => ({
  OralCareSection: () => null,
}));

function CurrentSearch() {
  return <p data-testid="search">{useLocation().search}</p>;
}

function renderCheckIn(tab = 'measurements') {
  return render(
    <MemoryRouter initialEntries={[`/checkin?tab=${tab}`]}>
      <CheckIn />
      <CurrentSearch />
    </MemoryRouter>
  );
}

const mindfulnessTab = () =>
  screen.queryByRole('button', { name: 'Mindfulness' });

describe('Check-In > Mindfulness (#3487)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
  });

  it('shows the Mindfulness tab only while mindfulness is on (or its choice is loading)', () => {
    const { unmount } = renderCheckIn();
    expect(mindfulnessTab()).toBeInTheDocument();
    unmount();

    setWebFeatureChoices(undefined);
    const loading = renderCheckIn();
    expect(mindfulnessTab()).toBeInTheDocument();
    loading.unmount();

    setWebFeatureChoices({ mindfulness: false });
    renderCheckIn();
    expect(mindfulnessTab()).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Oral care' })
    ).toBeInTheDocument();
  });

  it("shows the Mindfulness tab to someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ mindfulness: false });
    mockActingOnBehalf = true;
    renderCheckIn();
    expect(mindfulnessTab()).toBeInTheDocument();
  });

  it('shows the section by address while mindfulness is on', () => {
    renderCheckIn('mindfulness');
    expect(screen.getByText('Mindfulness section')).toBeInTheDocument();
  });

  it('says mindfulness is off instead of the section, and keeps the tab in the address', () => {
    setWebFeatureChoices({ mindfulness: false });
    renderCheckIn('mindfulness');
    expect(screen.queryByText('Mindfulness section')).not.toBeInTheDocument();
    expect(screen.getByText('Mindfulness is turned off')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Features' })).toHaveAttribute(
      'href',
      '/settings?section=features'
    );
    expect(screen.getByTestId('search')).toHaveTextContent('tab=mindfulness');
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(setWebFeatureOn).toHaveBeenCalledWith('mindfulness', true);
  });

  it("shows the section to someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ mindfulness: false });
    mockActingOnBehalf = true;
    renderCheckIn('mindfulness');
    expect(screen.getByText('Mindfulness section')).toBeInTheDocument();
  });
});
