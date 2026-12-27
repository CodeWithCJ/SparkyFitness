import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { VitalsEntries } from '@workspace/shared';
import { DoctorReportButton } from '@/pages/Reports/DoctorReport/DoctorReportButton';
import {
  latestWeek,
  numberedChanges,
} from '@/pages/Reports/DoctorReport/doctorReportData';
import { timedBloodPressureReadings } from '@/utils/bloodPressureReadings';

const mockGetSince = jest.fn();
const mockShown = jest.fn();
const mockVitals = jest.fn();
let mockActing = false;

jest.mock('@/api/Reports/compareApi', () => ({
  getCompareSinceMedication: (query: unknown) => mockGetSince(query),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({ isShown: (key: string) => mockShown(key) }),
}));
jest.mock('@/hooks/CheckIn/useBloodPressure', () => ({
  useBloodPressureRange: (from: string, to: string) => mockVitals(from, to),
}));
const dose = (id: string, day: string, strength: number) => ({
  id: `${id}-${day}`,
  medication_id: id,
  schedule_id: null,
  entry_type: 'dose',
  status: 'taken',
  taken_at: `${day}T08:00:00Z`,
  entry_date: day,
  med_name_snapshot: 'Lisinopril',
  dose_amount_snapshot: 1,
  dose_unit_snapshot: 'tablet',
  strength_value_snapshot: strength,
  strength_unit_snapshot: 'mg',
});
const LISINOPRIL = {
  id: 'm1',
  name: 'Lisinopril',
  display_name: null,
  strength_value: 20,
  strength_unit: 'mg',
  dose_amount: 1,
  dose_unit: 'tablet',
  is_active: true,
  schedules: [] as object[],
};
let mockMedications: object[] = [LISINOPRIL];
jest.mock('@/hooks/useMedications', () => ({
  useMedications: () => ({ data: mockMedications }),
  useMedicationEntries: () => ({
    data: [
      dose('m1', '2026-06-01', 10),
      dose('m1', '2026-10-20', 10),
      dose('m1', '2026-11-01', 20),
      dose('m1', '2026-12-25', 20),
    ],
  }),
}));
jest.mock('@/hooks/useUserToday', () => ({ useUserToday: () => '2026-12-26' }));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { activeUserId: 'u1' } }),
}));
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({ data: { full_name: 'Test Person' } }),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'u1', isActingOnBehalf: mockActing }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timezone: 'UTC',
    formatDateInUserTimezone: (day: string) => day,
  }),
}));
jest.mock('@/pages/Reports/DoctorReport/DoctorReportChart', () => ({
  DoctorReportChart: ({ changes }: { changes: { number: number }[] }) => (
    <div data-testid="chart">{changes.map((c) => c.number).join(',')}</div>
  ),
}));

const vitals = (timestamp: string, systolic: number, diastolic: number) =>
  ({
    id: timestamp,
    timestamp,
    systolic_mmhg: systolic,
    diastolic_mmhg: diastolic,
    pulse_bpm: null,
  }) as unknown as VitalsEntries;
const READINGS = [
  vitals('2026-11-10T08:00:00Z', 150, 95),
  vitals('2026-12-24T08:00:00Z', 124, 82),
  vitals('2026-12-24T19:00:00Z', 120, 78),
];

const since = (mean: number, extra: object = {}) => ({
  result: {
    status: 'ok',
    before: { valueDays: 40, mean },
    since: { valueDays: 50, mean: mean - 14 },
    diff: -14,
    changed: true,
    alreadyChanging: false,
    ...extra,
  },
});

beforeEach(() => {
  mockActing = false;
  mockMedications = [LISINOPRIL];
  mockShown.mockReset().mockReturnValue(true);
  mockVitals.mockReset().mockReturnValue({ data: READINGS });
  mockGetSince
    .mockReset()
    .mockImplementation(({ b }: { b: string }) =>
      Promise.resolve(
        b === 'systolic' ? since(142) : since(90, { changed: false })
      )
    );
  window.print = jest.fn();
});

const show = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DoctorReportButton />
    </QueryClientProvider>
  );
const open = async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Doctor report' }));
  const dialog = within(screen.getByRole('dialog'));
  await dialog.findByText(
    'Self-reported data from SparkyFitness. Not a diagnosis.'
  );
  return dialog;
};

it('leads with the latest week, then compares each change and claims no cause', async () => {
  const dialog = await open();
  expect(await dialog.findByText('142 → 128')).toBeInTheDocument();
  const week = dialog.getByRole('row', { name: /Latest 7 days/ });
  expect(within(week).getByText('122/80')).toBeInTheDocument();
  expect(within(week).getByText('124/82')).toBeInTheDocument();
  expect(within(week).getByText('120/78')).toBeInTheDocument();
  expect(dialog.getByText('no clear change')).toBeInTheDocument();
  expect(
    dialog.getByText(/doesn't show that the medication caused/)
  ).toBeInTheDocument();
  // The start in June is before these 90 days; only the November change is in them.
  expect(dialog.getByTestId('chart')).toHaveTextContent(/^1$/);
  expect(mockGetSince).toHaveBeenCalledWith({
    mode: 'sinceMedication',
    medicationId: 'm1',
    b: 'systolic',
    habitStart: '2026-11-01',
  });
});

it('prints only the report while it is open', async () => {
  const dialog = await open();
  await dialog.findByText('142 → 128');
  expect(document.body).toHaveClass('printing-doctor-report');
  expect(
    document.body.querySelector(':scope > .doctor-report-print')
  ).toHaveTextContent('Health report for a doctor visit');
  fireEvent.click(dialog.getByRole('button', { name: 'Print or save as PDF' }));
  expect(window.print).toHaveBeenCalledTimes(1);
  fireEvent.click(dialog.getByRole('button', { name: /close/i }));
  expect(document.body).not.toHaveClass('printing-doctor-report');
  expect(document.querySelector('.doctor-report-print')).toBeNull();
});

it('covers the days and sections picked, and asks nothing for a section left out', async () => {
  const dialog = await open();
  fireEvent.click(dialog.getByRole('button', { name: '30 days' }));
  expect(mockVitals).toHaveBeenLastCalledWith('2026-11-27', '2026-12-26');
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Blood pressure' }));
  expect(mockVitals).toHaveBeenLastCalledWith('', '');
  expect(dialog.queryByTestId('chart')).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Medications' }));
  fireEvent.click(
    dialog.getByRole('checkbox', { name: 'Before and after each change' })
  );
  expect(
    dialog.getByRole('button', { name: 'Print or save as PDF' })
  ).toBeDisabled();
});

it('blocks printing when a before-and-after answer could not load', async () => {
  mockGetSince.mockRejectedValue(new Error('offline'));
  const dialog = await open();
  expect(
    await dialog.findByText(/Couldn't load everything for this report/)
  ).toBeInTheDocument();
  expect(
    dialog.getByRole('button', { name: 'Print or save as PDF' })
  ).toBeDisabled();
});

it('offers only the sections of features that are on', async () => {
  mockShown.mockImplementation((key: string) => key === 'bloodPressure');
  const dialog = await open();
  expect(dialog.getAllByRole('checkbox')).toHaveLength(1);
  expect(mockGetSince).not.toHaveBeenCalled();
});

it('is not offered to someone acting for the person, or with both features off', () => {
  mockActing = true;
  const { unmount } = show();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  unmount();
  mockActing = false;
  mockShown.mockReturnValue(false);
  show();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('numbers every change in the range and takes the week from the last reading', () => {
  const change = (medicationId: string) => ({
    medicationId,
    name: medicationId,
    kind: 'start' as const,
    dose: null,
  });
  expect(
    numberedChanges(
      [
        { date: '2026-01-01', changes: [change('a')] },
        { date: '2026-02-01', changes: [change('b'), change('c')] },
      ],
      '2026-01-15',
      '2026-02-01'
    ).map((c) => [c.number, c.name, c.date])
  ).toEqual([
    [1, 'b', '2026-02-01'],
    [2, 'c', '2026-02-01'],
  ]);
  expect(
    latestWeek(timedBloodPressureReadings(READINGS, 'UTC')).map((r) => r.date)
  ).toEqual(['2026-12-24', '2026-12-24']);
});

it("shows each current schedule's own dose, not the medication default", async () => {
  mockMedications = [
    {
      ...LISINOPRIL,
      schedules: [
        { id: 's1', dose_amount: 2, end_date: null },
        { id: 's2', dose_amount: null, end_date: '2026-12-01' },
        { id: 's3', dose_amount: 3, end_date: '2026-12-20' },
        { id: 's4', dose_amount: 4, end_date: null, active: false },
        { id: 's5', dose_amount: 5, start_date: '2027-01-05', end_date: null },
      ],
    },
  ];
  const dialog = await open();
  const row = await dialog.findByRole('row', { name: /^Lisinopril 20 mg/ });
  // s1 overrides the default of 1; ended, disabled and future ones are not current.
  expect(within(row).getByText('2 tablet (40 mg)')).toBeInTheDocument();
  expect(within(row).queryByText(/1 tablet/)).not.toBeInTheDocument();
});

it('falls back to the default dose when a current schedule has none', async () => {
  mockMedications = [
    { ...LISINOPRIL, schedules: [{ id: 's1', dose_amount: null }] },
  ];
  const dialog = await open();
  const row = await dialog.findByRole('row', { name: /^Lisinopril 20 mg/ });
  expect(within(row).getByText('1 tablet (20 mg)')).toBeInTheDocument();
});

it('leaves a finished course out of Taking now, though it is still switched on', async () => {
  mockMedications = [
    {
      ...LISINOPRIL,
      schedules: [{ id: 's1', dose_amount: 1, end_date: '2026-12-10' }],
    },
  ];
  const dialog = await open();
  expect(
    dialog.queryByRole('columnheader', { name: 'Taking now' })
  ).not.toBeInTheDocument();
  expect(dialog.queryByRole('row', { name: /^Lisinopril 20 mg/ })).toBeNull();
});

it('shows no dose when every schedule is off or not started', async () => {
  mockMedications = [
    {
      ...LISINOPRIL,
      schedules: [{ id: 's1', dose_amount: 2, start_date: '2027-01-05' }],
    },
  ];
  const dialog = await open();
  const row = await dialog.findByRole('row', { name: /^Lisinopril 20 mg/ });
  expect(within(row).queryByText(/tablet/)).not.toBeInTheDocument();
});
