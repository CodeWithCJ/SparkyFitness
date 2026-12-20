import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import MedicationLogTable from '@/pages/Reports/MedicationLogTable';
import type { Medication, MedicationEntry } from '@/types/medications';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatTime: () => '08:00',
  }),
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

const takenEntry: MedicationEntry = {
  id: 'entry-1',
  medication_id: 'med-1',
  schedule_id: null,
  user_id: 'user-1',
  status: 'taken',
  taken_at: '2026-08-01T08:00:00.000Z',
  scheduled_for: null,
  entry_date: '2026-08-01',
  med_name_snapshot: 'Vitamin D',
  dose_amount_snapshot: 1,
  dose_unit_snapshot: 'tablet',
  notes: null,
  source: 'manual',
  custom_fields: {},
  created_at: '2026-08-01T08:00:00.000Z',
  updated_at: '2026-08-01T08:00:00.000Z',
};

const renderTable = (showSymptoms?: boolean) =>
  render(
    <MedicationLogTable
      medications={[medication]}
      medicationEntries={[takenEntry]}
      injections={[]}
      symptomEntries={[
        {
          id: 'symptom-1',
          entry_date: '2026-08-01',
          medication_id: 'med-1',
          symptom_name_snapshot: 'nausea',
          severity: 4,
        },
      ]}
      startDate="2026-08-01"
      endDate="2026-08-01"
      showSymptoms={showSymptoms}
    />
  );

describe('MedicationLogTable symptoms column', () => {
  it('shows same-day symptoms in a Symptoms column by default', () => {
    renderTable();

    expect(
      screen.getByRole('columnheader', { name: 'Symptoms' })
    ).toBeInTheDocument();
    expect(screen.getByText('nausea')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Per-day dose counts and times for 2026-08-01–2026-08-01, including same-day symptoms.'
      )
    ).toBeInTheDocument();
  });

  it('leaves out the Symptoms column and its badges while symptoms is off', () => {
    renderTable(false);

    expect(
      screen.queryByRole('columnheader', { name: 'Symptoms' })
    ).not.toBeInTheDocument();
    expect(screen.queryByText('nausea')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Per-day dose counts and times for 2026-08-01–2026-08-01.'
      )
    ).toBeInTheDocument();

    // The doses are still listed.
    expect(screen.getByText('Vitamin D — 1 doses logged')).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Doses taken' })
    ).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '1' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '08:00' })).toBeInTheDocument();
  });
});
