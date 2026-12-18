import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import MedicationLogCalendar from '@/pages/Medications/MedicationLogCalendar';
import type { Medication, MedicationEntry } from '@/types/medications';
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
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ firstDayOfWeek: 0, timezone: 'UTC' }),
}));

const mockTakenEntry: MedicationEntry = {
  id: 'entry-1',
  medication_id: 'med-1',
  schedule_id: null,
  user_id: 'user-1',
  status: 'taken',
  taken_at: '2026-11-10T08:00:00.000Z',
  scheduled_for: null,
  entry_date: '2026-11-10',
  med_name_snapshot: 'Vitamin D',
  dose_amount_snapshot: 1,
  dose_unit_snapshot: 'tablet',
  notes: null,
  source: 'manual',
  custom_fields: {},
  created_at: '2026-11-10T08:00:00.000Z',
  updated_at: '2026-11-10T08:00:00.000Z',
};
jest.mock('@/hooks/useMedications', () => ({
  useMedicationEntries: () => ({ data: [mockTakenEntry] }),
}));

// A symptom with no medication: a general symptom on the selected day. The
// mock answers even while the read is disabled, as a cached query would.
const mockUseSymptomEntries = jest.fn((..._args: unknown[]) => ({
  data: [
    {
      id: 'symptom-1',
      entry_date: '2026-11-10',
      medication_id: null,
      symptom_name_snapshot: 'Headache',
      source: 'manual',
    },
  ],
}));
jest.mock('@/hooks/useSymptoms', () => ({
  useSymptomEntries: (...args: unknown[]) => mockUseSymptomEntries(...args),
}));

const medication: Medication = {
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
};

function renderCalendar() {
  return render(
    <MedicationLogCalendar
      medications={[medication]}
      selectedDate="2026-11-10"
      onSelectDate={() => {}}
    />
  );
}

const symptomLegendRows = () => [
  screen.queryByText('Side-effect symptom'),
  screen.queryByText('General symptom'),
];
// The day with the dose; its title breaks the day down.
const doseDay = () => screen.getByTitle(/^1 taken/);
// The day's symptom dot is the only coloured span inside its cell.
const symptomDot = () => doseDay().querySelector('span[style]');

function expectSymptomsShown() {
  for (const row of symptomLegendRows()) {
    expect(row).toBeInTheDocument();
  }
  expect(doseDay()).toHaveAttribute('title', '1 taken · Symptoms: Headache');
  expect(symptomDot()).toBeInTheDocument();
}

describe('MedicationLogCalendar symptoms', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
  });

  it('marks symptom days while symptoms is on', () => {
    renderCalendar();

    expectSymptomsShown();
    expect(mockUseSymptomEntries).toHaveBeenCalledWith(expect.anything(), {
      enabled: true,
    });
  });

  it('marks symptom days while the feature choices load', () => {
    setWebFeatureChoices(undefined);
    renderCalendar();

    expectSymptomsShown();
  });

  it('leaves out the symptom dots, the day title part and the legend rows while symptoms is off', () => {
    setWebFeatureChoices({ symptoms: false });
    renderCalendar();

    for (const row of symptomLegendRows()) {
      expect(row).not.toBeInTheDocument();
    }
    expect(screen.getByText('All doses taken')).toBeInTheDocument();
    expect(doseDay()).toHaveAttribute('title', '1 taken');
    expect(screen.queryByTitle(/Symptoms:/)).not.toBeInTheDocument();
    expect(symptomDot()).not.toBeInTheDocument();
    expect(mockUseSymptomEntries).toHaveBeenCalledWith(expect.anything(), {
      enabled: false,
    });
    expect(mockUseSymptomEntries).not.toHaveBeenCalledWith(expect.anything(), {
      enabled: true,
    });
  });

  it("marks symptom days for someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ symptoms: false });
    mockActingOnBehalf = true;
    renderCalendar();

    expectSymptomsShown();
    expect(mockUseSymptomEntries).toHaveBeenCalledWith(expect.anything(), {
      enabled: true,
    });
  });
});
