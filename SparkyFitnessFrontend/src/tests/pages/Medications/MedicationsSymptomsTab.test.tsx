import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import Medications from '@/pages/Medications/Medications';
import type { MedicationDetail } from '@/types/medications';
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
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ timezone: 'UTC', timeFormat: 'HH:mm' }),
}));

const vitaminD: MedicationDetail = {
  id: 'med-1',
  user_id: 'user-1',
  name: 'Vitamin D',
  display_name: null,
  type_id: 'pill',
  route_id: null,
  strength_value: null,
  strength_unit: null,
  dose_amount: 1,
  dose_unit: 'tablet',
  reason_text: null,
  effectiveness_rating: null,
  color: null,
  icon: null,
  photo_path: null,
  is_active: true,
  is_quick: false,
  is_glp1: false,
  is_supplement: false,
  nutrients: {},
  notes: null,
  source: 'manual',
  custom_fields: {},
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  schedules: [],
};

// Data hooks: one medication and no symptom logs, unless a test says otherwise.
let mockMeds: MedicationDetail[] = [];
let mockSymptomEntries: readonly { id: string }[] = [];
jest.mock('@/hooks/useMedications', () => ({
  useMedications: () => ({ data: mockMeds, isLoading: false }),
  useMedicationEntries: () => ({ data: [], isLoading: false }),
  useDeleteMedicationMutation: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock('@/hooks/useSymptoms', () => ({
  useSymptomEntries: () => ({ data: mockSymptomEntries, isLoading: false }),
}));

// The page's sections, reduced to what this test looks for.
jest.mock('@/components/DayNavigator', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Medications/TodayMedications', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Medications/Glp1Coach', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Medications/AddMedicationDialog', () => ({
  __esModule: true,
  default: () => null,
  MedTypeIcon: () => null,
}));
jest.mock('@/pages/Medications/ScheduleManager', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Medications/MedicationDisclaimer', () => ({
  __esModule: true,
  default: () => <p>Disclaimer</p>,
}));
jest.mock('@/pages/Symptoms/SymptomsHub', () => ({
  __esModule: true,
  default: () => <p>Symptoms hub</p>,
}));

function page() {
  return (
    <MemoryRouter initialEntries={['/medications']}>
      <Medications />
    </MemoryRouter>
  );
}

const symptomsTab = () => screen.queryByRole('button', { name: 'Symptoms' });

describe('Medications > Symptoms', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockActingOnBehalf = false;
    mockMeds = [vitaminD];
    mockSymptomEntries = [];
    setWebFeatureChoices({});
  });

  it('shows the Symptoms tab only while symptoms is on (or its choice is loading)', () => {
    const { unmount } = render(page());
    expect(symptomsTab()).toBeInTheDocument();
    unmount();

    setWebFeatureChoices(undefined);
    const loading = render(page());
    expect(symptomsTab()).toBeInTheDocument();
    loading.unmount();

    setWebFeatureChoices({ symptoms: false });
    render(page());
    expect(symptomsTab()).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cabinet' })).toBeInTheDocument();
  });

  it("shows the Symptoms tab to someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ symptoms: false });
    mockActingOnBehalf = true;
    render(page());
    expect(symptomsTab()).toBeInTheDocument();
  });

  it('says symptoms is off instead of the hub when it is turned off while the tab is open', () => {
    const { rerender } = render(page());
    fireEvent.click(screen.getByRole('button', { name: 'Symptoms' }));
    expect(screen.getByText('Symptoms hub')).toBeInTheDocument();

    setWebFeatureChoices({ symptoms: false });
    rerender(page());
    expect(screen.queryByText('Symptoms hub')).not.toBeInTheDocument();
    expect(screen.getByText('Symptoms is turned off')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(setWebFeatureOn).toHaveBeenCalledWith('symptoms', true);
  });

  it('keeps the disclaimer away for someone with only symptom logs while symptoms is off', () => {
    mockMeds = [];
    mockSymptomEntries = [{ id: 'symptom-1' }];
    setWebFeatureChoices({ symptoms: false });
    render(page());
    expect(screen.queryByText('Disclaimer')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log' })).toBeInTheDocument();
  });

  it('shows the disclaimer to someone with no medications and no symptom logs', () => {
    mockMeds = [];
    render(page());
    expect(screen.getByText('Disclaimer')).toBeInTheDocument();
  });
});
