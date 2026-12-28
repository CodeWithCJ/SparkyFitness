import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { CustomReportResponse, FeatureKey } from '@workspace/shared';
import { HttpApiError } from '@/api/api';
import { CustomReportBuilderDialog } from '@/pages/Reports/CustomReports/CustomReportBuilderDialog';
import { renderWithClient } from '../test-utils';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ weightUnit: 'kg' }),
}));
let mockOff = new Set<FeatureKey>();
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({
    isShown: (key: FeatureKey) => !mockOff.has(key),
    hiddenCustomCategories: new Set<string>(),
  }),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'u1', isActingOnBehalf: false }),
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useCustomCategories: () => ({
    data: [
      {
        id: '7b0f3c52-1d3e-4c1f-8a51-5a1a53c0a111',
        name: 'Peak flow',
        display_name: null,
        measurement_type: 'L/min',
        data_type: 'numeric',
      },
      {
        id: '7b0f3c52-1d3e-4c1f-8a51-5a1a53c0a112',
        name: 'Diary note',
        display_name: null,
        measurement_type: 'text',
        data_type: 'text',
      },
      {
        id: '7b0f3c52-1d3e-4c1f-8a51-5a1a53c0a113',
        name: 'Old weight',
        display_name: null,
        measurement_type: 'lbs',
        data_type: 'numeric',
      },
    ],
  }),
}));
jest.mock('@/hooks/useMedications', () => ({
  useMedications: () => ({
    data: [
      {
        id: '46741981-1314-482b-9ef2-222bce625d5c',
        name: 'Lisinopril',
        display_name: null,
      },
      {
        id: '96f8482d-3dad-4e35-931c-d4d6172a99fd',
        name: 'amlodipine besylate',
        display_name: 'Amlodipine',
      },
    ],
  }),
}));
const mutateAsync = jest.fn();
jest.mock('@/hooks/Reports/useCustomReports', () => ({
  ...jest.requireActual('@/hooks/Reports/useCustomReports'),
  useSaveCustomReport: () => ({ mutateAsync, isPending: false }),
}));

const saved: CustomReportResponse = {
  id: '3f1f2a54-6d6e-4a55-9a0e-0d3a8f1b2c3d',
  name: 'Intake against estimated expenditure',
  config: {
    version: 1,
    bucket: 'week',
    series: [
      {
        id: 'calories',
        label: 'Calories eaten',
        source: { kind: 'metric', metric: 'calories' },
        axis: 'left',
        chart: 'line',
        color: 2,
        smoothing: 'none',
      },
    ],
  },
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
};

const onOpenChange = jest.fn();
const onSaved = jest.fn();
const renderDialog = (report: CustomReportResponse | null = null) =>
  renderWithClient(
    <CustomReportBuilderDialog
      open
      onOpenChange={onOpenChange}
      report={report}
      onSaved={onSaved}
    />
  );

const save = () => screen.getByRole('button', { name: 'Save' });
const pickTemplate = (name: RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));
const seriesRows = () => screen.getAllByTestId(/^custom-report-series-\d+$/);

beforeEach(() => {
  jest.clearAllMocks();
  mockOff = new Set();
  mutateAsync.mockResolvedValue(saved);
});

describe('CustomReportBuilderDialog', () => {
  it("plots one of the person's own measurements, usable in a formula", async () => {
    renderDialog(saved);
    fireEvent.click(screen.getByLabelText('Metric'));
    expect(screen.getByText('Your measurements')).toBeInTheDocument();
    expect(screen.queryByText('Diary note')).not.toBeInTheDocument();
    expect(screen.queryByText('Old weight')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Peak flow' }));
    fireEvent.click(save());
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync.mock.calls[0][0].body.config.series[0]).toMatchObject({
      id: 'peak_flow',
      label: 'Calories eaten',
      source: {
        kind: 'category',
        categoryId: '7b0f3c52-1d3e-4c1f-8a51-5a1a53c0a111',
      },
    });
  });

  it('cannot be saved until the report has a name', () => {
    renderDialog();
    expect(save()).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Report name'), {
      target: { value: 'My report' },
    });
    expect(save()).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Report name'), {
      target: { value: '   ' },
    });
    expect(save()).toBeDisabled();
  });

  it('fills the form from an example, including its formula', () => {
    renderDialog();
    pickTemplate(/Intake against estimated expenditure/);
    expect(screen.getByLabelText('Report name')).toHaveValue(
      'Intake against estimated expenditure'
    );
    expect(seriesRows()).toHaveLength(3);
    expect(
      screen.getByDisplayValue('calories - expenditure')
    ).toBeInTheDocument();
    expect(save()).toBeEnabled();
  });

  it('refuses a formula that names neither a metric nor a series', () => {
    renderDialog();
    pickTemplate(/Intake against estimated expenditure/);
    fireEvent.change(screen.getByDisplayValue('calories - expenditure'), {
      target: { value: 'calories - bitcoin' },
    });
    expect(
      screen.getByText(
        '"bitcoin" is not a metric or one of your series. Pick one from Insert a metric.'
      )
    ).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it('refuses a formula that does not read, and one that uses no series', () => {
    renderDialog();
    pickTemplate(/Intake against estimated expenditure/);
    const field = screen.getByDisplayValue('calories - expenditure');
    fireEvent.change(field, { target: { value: 'calories -' } });
    expect(screen.getByText('The formula ends too soon')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: '2 + 2' } });
    expect(
      screen.getByText('A formula must use at least one metric.')
    ).toBeInTheDocument();
    expect(save()).toBeDisabled();
    fireEvent.change(field, { target: { value: 'process.exit(1)' } });
    expect(save()).toBeDisabled();
    fireEvent.change(field, { target: { value: 'calories / expenditure' } });
    expect(save()).toBeEnabled();
  });

  it('refuses a series name that is not usable in a formula', () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText('Name in formulas'), {
      target: { value: 'Weight!' },
    });
    expect(
      screen.getByText(/Use lower case letters, digits and underscores/)
    ).toBeInTheDocument();
    expect(save()).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name in formulas'), {
      target: { value: 'min' },
    });
    expect(
      screen.getByText('"min" is the name of a formula function.')
    ).toBeInTheDocument();
  });

  it('refuses two series with the same name in formulas', () => {
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Add a series' }));
    const ids = screen.getAllByLabelText('Name in formulas');
    fireEvent.change(ids[1]!, { target: { value: 'weight' } });
    // Both series that share the name say so.
    expect(
      screen.getAllByText('Two series are both called "weight".')
    ).toHaveLength(2);
    expect(save()).toBeDisabled();
  });

  it('keeps at least one series and at most six', () => {
    renderDialog();
    const removeButtons = () =>
      screen.getAllByRole('button', { name: 'Remove this series' });
    expect(removeButtons()[0]).toBeDisabled();
    for (let i = 0; i < 5; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'Add a series' }));
    }
    expect(seriesRows()).toHaveLength(6);
    expect(screen.getByRole('button', { name: 'Add a series' })).toBeDisabled();
    fireEvent.click(removeButtons()[5]!);
    expect(seriesRows()).toHaveLength(5);
  });

  it('saves the definition and hands back the saved report', async () => {
    renderDialog();
    pickTemplate(/Protein per body weight/);
    fireEvent.click(save());
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    const call = mutateAsync.mock.calls[0]![0] as {
      body: { name: string; config: CustomReportResponse['config'] };
      id?: string;
    };
    expect(call.id).toBeUndefined();
    expect(call.body.name).toBe('Protein per body weight');
    expect(call.body.config.version).toBe(1);
    expect(call.body.config.bucket).toBe('week');
    expect(call.body.config.series.map((s) => s.id)).toEqual([
      'protein',
      'weight',
      'protein_per_weight',
    ]);
    expect(call.body.config.series[2]?.source).toEqual({
      kind: 'formula',
      expression: 'protein / weight',
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows a name that is already taken beside the name and stays open', async () => {
    mutateAsync.mockRejectedValue(
      new HttpApiError('exists', 409, 'REPORT_NAME_TAKEN')
    );
    renderDialog();
    fireEvent.change(screen.getByLabelText('Report name'), {
      target: { value: 'Mine' },
    });
    fireEvent.click(save());
    expect(
      await screen.findByText('You already have a report with this name.')
    ).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    fireEvent.change(screen.getByLabelText('Report name'), {
      target: { value: 'Mine too' },
    });
    expect(
      screen.queryByText('You already have a report with this name.')
    ).not.toBeInTheDocument();
  });

  it('says when the limit is reached and when saving fails for another reason', async () => {
    mutateAsync.mockRejectedValueOnce(
      new HttpApiError('limit', 409, 'REPORT_LIMIT')
    );
    renderDialog();
    fireEvent.change(screen.getByLabelText('Report name'), {
      target: { value: 'Mine' },
    });
    fireEvent.click(save());
    expect(
      await screen.findByText(/You can save up to 50 reports/)
    ).toBeInTheDocument();

    mutateAsync.mockRejectedValueOnce(new Error('network'));
    fireEvent.click(save());
    expect(
      await screen.findByText("Couldn't save this report.")
    ).toBeInTheDocument();
  });

  it('edits an existing report: prefilled, no examples, and saved over the same id', async () => {
    renderDialog(saved);
    expect(screen.getByLabelText('Report name')).toHaveValue(saved.name);
    expect(
      screen.queryByRole('button', { name: /Protein per body weight/ })
    ).not.toBeInTheDocument();
    expect(screen.getByText('Edit report')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Report name'), {
      target: { value: 'Renamed' },
    });
    fireEvent.click(save());
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        id: saved.id,
        body: expect.objectContaining({ name: 'Renamed' }),
      })
    );
    // The stored definition was copied, not edited in place.
    expect(saved.name).toBe('Intake against estimated expenditure');
  });

  it('shows formulas their own series names to use, in the order they are listed', () => {
    renderDialog();
    pickTemplate(/Protein per body weight/);
    const rows = seriesRows();
    expect(
      within(rows[2]!).getByDisplayValue('protein / weight')
    ).toBeInTheDocument();
    expect(
      within(rows[2]!).getByText(/It is worked out for each day, week or month/)
    ).toBeInTheDocument();
  });

  it('takes a metric typed straight into a formula, and adds a name when clicked', () => {
    renderDialog();
    pickTemplate(/Intake against estimated expenditure/);
    const field = screen.getByDisplayValue(
      'calories - expenditure'
    ) as HTMLInputElement;
    // Steps is not a series of this report.
    fireEvent.change(field, { target: { value: 'calories / steps' } });
    expect(save()).toBeEnabled();
    fireEvent.change(field, { target: { value: 'calories /' } });
    fireEvent.click(screen.getByRole('button', { name: 'expenditure' }));
    expect(field.value).toBe('calories / expenditure');
    expect(
      screen.getByRole('combobox', { name: 'Insert a metric' })
    ).toBeInTheDocument();
  });

  const symptomsPlacement = () =>
    screen.queryByRole('checkbox', { name: 'Symptoms' });
  // Typing a word into the formula lists the metrics whose names match it.
  const suggestFor = (word: string) => {
    pickTemplate(/Intake against estimated expenditure/);
    fireEvent.change(screen.getByDisplayValue('calories - expenditure'), {
      target: { value: `calories - ${word}` },
    });
  };
  const symptomSeverityOption = () =>
    screen.queryByRole('option', { name: /Symptom severity/ });

  it('offers the Symptoms tab and the symptom metrics while symptoms is on', () => {
    renderDialog();
    expect(symptomsPlacement()).toBeInTheDocument();
    suggestFor('symptom');
    expect(symptomSeverityOption()).toBeInTheDocument();
  });

  it('leaves out the Symptoms tab and the symptom metrics while symptoms is off', () => {
    mockOff = new Set<FeatureKey>(['symptoms']);
    renderDialog();
    expect(symptomsPlacement()).not.toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: 'Medications' })
    ).toBeInTheDocument();
    suggestFor('symptom');
    expect(symptomSeverityOption()).not.toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: /symptom/i })
    ).not.toBeInTheDocument();
  });

  it('saves the medications to mark, and an empty list when they are unticked', async () => {
    const chosen = {
      ...saved,
      config: {
        ...saved.config,
        medicationIds: ['46741981-1314-482b-9ef2-222bce625d5c'],
      },
    };
    renderDialog(chosen);
    expect(screen.getByLabelText('Lisinopril')).toBeChecked();
    expect(screen.getByLabelText('Amlodipine')).not.toBeChecked();
    fireEvent.click(screen.getByLabelText('Lisinopril'));
    fireEvent.click(save());
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync.mock.calls[0][0].body.config.medicationIds).toEqual([]);
  });

  it('hides the medications while the feature is off and keeps the choice', async () => {
    mockOff = new Set<FeatureKey>(['medications']);
    const medicationIds = ['46741981-1314-482b-9ef2-222bce625d5c'];
    renderDialog({ ...saved, config: { ...saved.config, medicationIds } });
    expect(screen.queryByLabelText('Lisinopril')).not.toBeInTheDocument();
    fireEvent.click(save());
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync.mock.calls[0][0].body.config.medicationIds).toEqual(
      medicationIds
    );
  });
});
