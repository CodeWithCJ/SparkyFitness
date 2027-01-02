import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as labApi from '@/api/Labs/labResultsApi';
import { HttpApiError } from '@/api/api';
import Labs from '@/pages/Labs/Labs';
import { customMarker, first, result, wrapper } from './labsTestKit';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/api/Labs/labResultsApi');
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1' } }),
}));
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({ data: { gender: 'male' } }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ timezone: 'UTC' }),
}));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock('recharts', () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  return {
    ResponsiveContainer: Passthrough,
    LineChart: Passthrough,
    Line: () => null,
    CartesianGrid: () => null,
    ReferenceArea: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Tooltip: () => null,
  };
});

const api = jest.mocked(labApi);

const renderPage = () => {
  const { Wrapper } = wrapper();
  return render(<Labs />, { wrapper: Wrapper });
};

beforeEach(() => {
  jest.clearAllMocks();
  api.listLabMarkerAliases.mockResolvedValue([]);
  api.listLabMarkerNames.mockResolvedValue([]);
  api.listLabMarkers.mockResolvedValue([customMarker()]);
  api.listLatestLabResults.mockResolvedValue([
    result(),
    result({
      id: 'r2',
      marker_key: 'ldl',
      value_numeric: 160,
      unit: 'mg/dL',
      ref_range_low: null,
      ref_range_high: 99,
    }),
  ]);
  api.listLabResults.mockResolvedValue([
    result({ id: 'r0', entry_date: '2026-03-01', value_numeric: 5.4 }),
    result(),
  ]);
});

describe('Labs page', () => {
  it('explains the shared collection fields on a manual report and omits them on save', async () => {
    const linked = result({
      report_id: 'report',
      report_revision: 3,
      report_origin: 'manual',
      source: 'report',
      lab_name: 'Lab A',
    });
    api.listLabResults.mockResolvedValue([linked]);
    api.listLatestLabResults.mockResolvedValue([linked]);
    api.updateLabResult.mockResolvedValue(linked);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Edit' }))
    );
    expect(screen.getByLabelText('Date of test')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('Lab')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('Lab')).toHaveAccessibleDescription(
      /shared by all measurements/
    );
    fireEvent.change(screen.getByLabelText('Result', { exact: true }), {
      target: { value: '5.6' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
    const body = first(api.updateLabResult.mock.calls)[1];
    expect(body.value_numeric).toBe(5.6);
    expect(body.report_revision).toBe(3);
    expect(body).not.toHaveProperty('entry_date');
    expect(body).not.toHaveProperty('lab_name');
  });

  it.each(['imported', 'csv', undefined] as const)(
    'can correct the date and lab of an imported result (origin %s)',
    async (report_origin) => {
      const linked = result({
        report_id: 'report',
        report_origin,
        report_revision: report_origin ? 3 : undefined,
        source: 'report',
        lab_name: 'Original',
      });
      api.listLabResults.mockResolvedValue([linked]);
      api.listLatestLabResults.mockResolvedValue([linked]);
      api.updateLabResult.mockResolvedValue(linked);
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
      fireEvent.click(
        first(await screen.findAllByRole('button', { name: 'Edit' }))
      );
      const date = screen.getByLabelText('Date of test');
      const lab = screen.getByLabelText('Lab');
      expect(date).not.toHaveAttribute('readonly');
      expect(lab).not.toHaveAttribute('readonly');
      fireEvent.change(date, { target: { value: '2999-06-10' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(
        await screen.findByText('The test date cannot be in the future.')
      ).toBeInTheDocument();
      expect(api.updateLabResult).not.toHaveBeenCalled();
      fireEvent.change(date, { target: { value: '2026-06-10' } });
      fireEvent.change(lab, { target: { value: 'Corrected' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
      const body = first(api.updateLabResult.mock.calls)[1];
      expect(body).toMatchObject({
        entry_date: '2026-06-10',
        lab_name: 'Corrected',
      });
      if (report_origin) expect(body.report_revision).toBe(3);
      else expect(body).not.toHaveProperty('report_revision');
    }
  );

  it('clears only the imported lab without resubmitting a future date or qualifier', async () => {
    const linked = result({
      report_id: 'report',
      report_origin: 'imported',
      report_revision: 4,
      source: 'report',
      entry_date: '2999-06-10',
      value_numeric: 2,
      value_text: '<2',
      lab_name: 'Original',
    });
    api.listLabResults.mockResolvedValue([linked]);
    api.listLatestLabResults.mockResolvedValue([linked]);
    api.updateLabResult.mockResolvedValue(linked);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Edit' }))
    );
    fireEvent.change(screen.getByLabelText('Lab'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
    const body = first(api.updateLabResult.mock.calls)[1];
    expect(body).toMatchObject({ lab_name: null, report_revision: 4 });
    expect(body).not.toHaveProperty('entry_date');
    expect(body).not.toHaveProperty('value_text');
  });

  it('keeps a stale edit open and refreshes the linked result before reopening', async () => {
    const linked = result({ report_id: 'report', report_revision: 1 });
    const corrected = { ...linked, report_revision: 2, value_numeric: 5.8 };
    api.listLabResults.mockResolvedValue([linked]);
    api.listLatestLabResults.mockResolvedValue([linked]);
    api.updateLabResult.mockRejectedValueOnce(
      new HttpApiError('Report changed', 409)
    );
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    const edit = async () =>
      fireEvent.click(
        first(await screen.findAllByRole('button', { name: 'Edit' }))
      );
    await edit();
    api.listLabResults.mockResolvedValue([corrected]);
    api.listLatestLabResults.mockResolvedValue([corrected]);
    fireEvent.change(screen.getByLabelText('Notes'), {
      target: { value: 'My edit' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This report changed'
    );
    expect(screen.getByLabelText('Notes')).toHaveValue('My edit');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(first(api.updateLabResult.mock.calls)[1]).toMatchObject({
      report_revision: 1,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await edit();
    expect(screen.getByLabelText('Result', { exact: true })).toHaveValue('5.8');
    api.updateLabResult.mockResolvedValueOnce(corrected);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateLabResult).toHaveBeenLastCalledWith(
        linked.id,
        expect.objectContaining({ report_revision: 2, value_numeric: 5.8 })
      )
    );
  });

  it('lists the markers with their latest result and range status', async () => {
    renderPage();

    expect(await screen.findByText('HbA1c')).toBeInTheDocument();
    expect(screen.getByText('5.1 %')).toBeInTheDocument();
    expect(screen.getByText('In range')).toBeInTheDocument();
    // LDL 160 is over its own printed range of 99.
    expect(screen.getByText('160 mg/dL')).toBeInTheDocument();
    expect(screen.getByText('High')).toBeInTheDocument();
    // A custom marker with no result still appears.
    expect(screen.getByText('Homocysteine')).toBeInTheDocument();
    expect(screen.getByText('No results')).toBeInTheDocument();
  });

  it('shows an empty state with no markers or results', async () => {
    api.listLabMarkers.mockResolvedValue([]);
    api.listLatestLabResults.mockResolvedValue([]);
    renderPage();

    expect(await screen.findByText(/No lab results yet/)).toBeInTheDocument();
  });

  it('opens a marker with its history and reference range', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));

    await waitFor(() =>
      expect(api.listLabResults).toHaveBeenCalledWith({
        markerKey: 'hba1c',
        limit: 5000,
      })
    );
    expect(
      await screen.findByText('Reference range: 4 - 5.6 %')
    ).toBeInTheDocument();
    expect(screen.getByTestId('lab-marker-chart')).toBeInTheDocument();
    expect(screen.getByText('2026-03-01')).toBeInTheDocument();
  });

  it('charts a unitless custom marker against its own range without a missing-unit warning', async () => {
    const marker = customMarker({
      name: 'pH',
      unit: '',
      ref_range_low: 6,
      ref_range_high: 8,
    });
    const ph = result({
      marker_key: null,
      custom_marker_id: marker.id,
      unit: '',
      value_numeric: 7,
      ref_range_low: null,
      ref_range_high: null,
    });
    api.listLabMarkers.mockResolvedValue([marker]);
    api.listLatestLabResults.mockResolvedValue([ph]);
    api.listLabResults.mockResolvedValue([
      ph,
      { ...ph, id: 'r0', entry_date: '2026-03-01', value_numeric: 6.5 },
    ]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /pH/ }));
    expect(
      await screen.findByText('Reference range: 6 - 8')
    ).toBeInTheDocument();
    expect(screen.getByTestId('lab-marker-chart')).toBeInTheDocument();
    expect(screen.queryByText('Unit missing')).toBeNull();
    expect(screen.queryByText(/not plotted/)).toBeNull();
  });

  it('uses a known historical unit when the latest unit is missing', async () => {
    const missing = result({
      unit: '',
      ref_range_low: null,
      ref_range_high: null,
    });
    api.listLatestLabResults.mockResolvedValue([missing]);
    api.listLabResults.mockResolvedValue([
      missing,
      result({
        id: 'r0',
        entry_date: '2026-03-01',
        value_numeric: 34,
        unit: 'mmol/mol',
        ref_range_low: 20,
        ref_range_high: 42,
      }),
    ]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    expect(
      await screen.findByText(/1 result with a missing or different unit/)
    ).toBeInTheDocument();
    expect(screen.getByText(/20 - 42 mmol\/mol/)).toBeInTheDocument();
    expect(screen.queryByText(/4 - 5.6 %/)).toBeNull();
  });

  it('leaves unqualified results in history without copying their range to another result', async () => {
    const missing = result({ unit: '', ref_range_low: 1, ref_range_high: 9 });
    api.listLatestLabResults.mockResolvedValue([missing]);
    api.listLabResults.mockResolvedValue([missing]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    expect(
      await screen.findByText(/1 result with a missing or different unit/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/Reference range:/)).toBeNull();
    expect(screen.getByText('Unit missing')).toBeInTheDocument();
    expect(screen.queryByText('No results yet')).toBeNull();
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Add lab result' }).at(-1)!
    );
    expect(screen.getByLabelText('Unit')).toHaveValue('');
    expect(screen.getByLabelText('Low')).toHaveValue('');
    expect(screen.getByLabelText('High')).toHaveValue('');
  });

  it('deletes a result after confirming', async () => {
    api.deleteLabResult.mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    const buttons = await screen.findAllByRole('button', {
      name: 'Delete result',
    });
    fireEvent.click(first(buttons));

    expect(screen.getByText('Delete this lab result?')).toBeInTheDocument();
    expect(api.deleteLabResult).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(api.deleteLabResult).toHaveBeenCalledTimes(1));
  });

  it('deletes a built-in marker by key and a custom one by id', async () => {
    api.deleteBuiltinMarkerResults.mockResolvedValue({ results: 2 });
    api.deleteLabMarker.mockResolvedValue(undefined);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Delete marker and all results',
      })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(api.deleteBuiltinMarkerResults).toHaveBeenCalledWith('hba1c')
    );

    fireEvent.click(
      await screen.findByRole('button', { name: /Homocysteine/ })
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Delete marker and all results',
      })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(api.deleteLabMarker).toHaveBeenCalledWith(customMarker().id)
    );
  });

  it('adds a result for a built-in marker, prefilled from its preset', async () => {
    api.listLatestLabResults.mockResolvedValue([]);
    api.listLabMarkers.mockResolvedValue([]);
    api.createLabResult.mockResolvedValue(result());
    renderPage();

    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Add lab result' }))
    );
    fireEvent.change(screen.getByLabelText('Search markers'), {
      target: { value: 'hba1c' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'HbA1c' }));

    expect(screen.getByLabelText('Unit')).toHaveValue('%');
    fireEvent.change(screen.getByLabelText('Result'), {
      target: { value: '5,2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.createLabResult).toHaveBeenCalledTimes(1));
    expect(first(api.createLabResult.mock.calls)[0]).toMatchObject({
      marker_key: 'hba1c',
      value_numeric: 5.2,
      unit: '%',
      ref_range_low: 4,
      ref_range_high: 5.6,
      source: 'manual',
    });
  });

  it('rejects a future date and a reversed range without saving', async () => {
    api.listLatestLabResults.mockResolvedValue([]);
    api.listLabMarkers.mockResolvedValue([]);
    renderPage();

    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Add lab result' }))
    );
    fireEvent.change(screen.getByLabelText('Search markers'), {
      target: { value: 'hba1c' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'HbA1c' }));
    fireEvent.change(screen.getByLabelText('Result'), {
      target: { value: '5' },
    });
    fireEvent.change(screen.getByLabelText('Low'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /low value not above/
    );

    fireEvent.change(screen.getByLabelText('Low'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Date of test'), {
      target: { value: '2999-01-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /cannot be in the future/
    );
    expect(api.createLabResult).not.toHaveBeenCalled();
  });

  it('deletes imported results after confirming', async () => {
    api.deleteLabImports.mockResolvedValue({
      reports: 1,
      results: 3,
      markers: 0,
    });
    renderPage();
    await screen.findByText('HbA1c');

    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'More actions' }),
      {
        button: 0,
        ctrlKey: false,
      }
    );
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Delete imported results' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(api.deleteLabImports).toHaveBeenCalledTimes(1));
  });

  it('shows the load error, not an empty chart, when a history fails', async () => {
    api.listLabResults.mockRejectedValue(new Error('boom'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load your lab results.'
    );
    expect(screen.queryByText('No results yet')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lab-marker-chart')).not.toBeInTheDocument();
  });

  it('creates a new marker with its result in one request, and retries the same request', async () => {
    api.listLatestLabResults.mockResolvedValue([]);
    api.listLabMarkers.mockResolvedValue([]);
    api.createLabResult
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(result());
    renderPage();

    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Add lab result' }))
    );
    fireEvent.change(screen.getByLabelText('Search markers'), {
      target: { value: 'Zzz Marker' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add "Zzz Marker"/ }));
    fireEvent.change(screen.getByLabelText('Result', { exact: true }), {
      target: { value: '90' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.createLabResult).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.createLabResult).toHaveBeenCalledTimes(2));

    // The marker is named in the result request; there is no separate
    // marker request that could leave an empty marker behind.
    for (const [body] of api.createLabResult.mock.calls) {
      expect(body).toMatchObject({ custom_marker_name: 'Zzz Marker' });
      expect(body).not.toHaveProperty('custom_marker_id');
    }
  });

  it('warns across a blank unit without prefilling a unit or bounds', async () => {
    api.listLatestLabResults.mockResolvedValue([
      result({ unit: '', latest_numeric_unit: 'mmol/mol' }),
    ]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    const buttons = await screen.findAllByRole('button', {
      name: 'Add lab result',
    });
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
    expect(screen.getByLabelText('Unit')).toHaveValue('');
    expect(screen.getByLabelText('Low')).toHaveValue('');
    expect(screen.getByLabelText('High')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: '%' } });
    expect(screen.getByText(/Previous unit: mmol\/mol.*%/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Unit'), {
      target: { value: 'mmol/mol' },
    });
    expect(screen.queryByText(/Previous unit:/)).toBeNull();
  });

  it('drops preset bounds when the merged destination distinguishes the units', async () => {
    const customId = customMarker().id;
    api.listLabMarkerAliases.mockResolvedValue([
      {
        id: 'alias',
        alias_name: null,
        alias_marker_key: 'sodium',
        marker_key: null,
        custom_marker_id: customId,
        created_at: '2026-06-12T00:00:00Z',
      },
    ]);
    api.listLatestLabResults.mockResolvedValue([
      result({ marker_key: null, custom_marker_id: customId, unit: 'mmol/L' }),
    ]);
    api.createLabResult.mockResolvedValue(result());
    renderPage();
    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Add lab result' }))
    );
    fireEvent.change(screen.getByLabelText('Search markers'), {
      target: { value: 'Sodium' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sodium' }));
    expect(screen.getByLabelText('Low')).toHaveValue('135');
    fireEvent.change(screen.getByLabelText('Unit'), {
      target: { value: 'mEq/L' },
    });
    expect(
      await screen.findByText(/Previous unit: mmol\/L.*mEq\/L/)
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Low')).toHaveValue('');
    expect(screen.getByLabelText('High')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Result', { exact: true }), {
      target: { value: '140' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.createLabResult).toHaveBeenCalledTimes(1));
    expect(first(api.createLabResult.mock.calls)[0]).toMatchObject({
      unit: 'mEq/L',
      ref_range_low: null,
      ref_range_high: null,
    });
  });

  it.each(['pending', 'failed', 'unmerged'])(
    'uses marker-specific unit equivalence only after resolving aliases (%s)',
    async (state) => {
      api.listLatestLabResults.mockResolvedValue([
        result({
          marker_key: 'sodium',
          unit: 'mmol/L',
          ref_range_low: 135,
          ref_range_high: 145,
        }),
      ]);
      if (state === 'pending') {
        api.listLabMarkerAliases.mockReturnValue(new Promise(() => {}));
      } else if (state === 'failed') {
        api.listLabMarkerAliases.mockRejectedValue(new Error('offline'));
      }
      api.createLabResult.mockResolvedValue(result());
      renderPage();
      fireEvent.click(
        first(await screen.findAllByRole('button', { name: 'Add lab result' }))
      );
      fireEvent.change(screen.getByLabelText('Search markers'), {
        target: { value: 'Sodium' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Sodium' }));
      fireEvent.change(screen.getByLabelText('Unit'), {
        target: { value: 'mEq/L' },
      });
      const resolved = state === 'unmerged';
      await waitFor(() =>
        expect(screen.getByLabelText('Low')).toHaveValue(resolved ? '135' : '')
      );
      const warning = /Previous unit: mmol\/L.*mEq\/L/;
      if (resolved) expect(screen.queryByText(warning)).toBeNull();
      else expect(await screen.findByText(warning)).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Result', { exact: true }), {
        target: { value: '140' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(api.createLabResult).toHaveBeenCalledTimes(1));
      expect(first(api.createLabResult.mock.calls)[0]).toMatchObject({
        unit: 'mEq/L',
        ref_range_low: resolved ? 135 : null,
        ref_range_high: resolved ? 145 : null,
      });
    }
  );

  it('warns against the destination history when a preset was merged', async () => {
    api.listLatestLabResults.mockResolvedValue([
      result({ marker_key: 'glucose', unit: 'mmol/L' }),
    ]);
    api.listLabMarkerAliases.mockResolvedValue([
      {
        id: 'alias',
        alias_name: null,
        alias_marker_key: 'fasting_glucose',
        marker_key: 'glucose',
        custom_marker_id: null,
        created_at: '2026-06-12T00:00:00Z',
      },
    ]);
    renderPage();
    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Add lab result' }))
    );
    fireEvent.change(screen.getByLabelText('Search markers'), {
      target: { value: 'fasting glucose' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Fasting Glucose' }));
    expect(
      await screen.findByText(/Previous unit: mmol\/L.*mg\/dL/)
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Unit'), {
      target: { value: 'mmol/L' },
    });
    expect(screen.queryByText(/Previous unit:/)).toBeNull();
  });

  it.each([false, true])(
    'binds saved bounds on the first completed unit (switch again: %s)',
    async (changeAgain) => {
      const missing = result({
        unit: '',
        ref_range_low: 20,
        ref_range_high: 42,
        value_numeric: 34,
      });
      api.listLabResults.mockResolvedValue([missing]);
      api.listLatestLabResults.mockResolvedValue([missing]);
      api.updateLabResult.mockResolvedValue(missing);
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
      fireEvent.click(
        first(await screen.findAllByRole('button', { name: 'Edit' }))
      );
      fireEvent.change(screen.getByLabelText('Unit'), {
        target: { value: 'm' },
      });
      fireEvent.change(screen.getByLabelText('Unit'), {
        target: { value: 'mmol/mol' },
      });
      expect(screen.getByLabelText('Low')).toHaveValue('20');
      expect(screen.getByLabelText('High')).toHaveValue('42');
      fireEvent.blur(screen.getByLabelText('Unit'));
      if (changeAgain) {
        fireEvent.change(screen.getByLabelText('Unit'), {
          target: { value: '%' },
        });
        expect(screen.getByLabelText('Low')).toHaveValue('');
        expect(screen.getByLabelText('High')).toHaveValue('');
      }
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
      expect(first(api.updateLabResult.mock.calls)[1]).toMatchObject({
        unit: changeAgain ? '%' : 'mmol/mol',
        ref_range_low: changeAgain ? null : 20,
        ref_range_high: changeAgain ? null : 42,
      });
    }
  );

  it('drops the saved range when only the unit of a saved result is changed', async () => {
    api.updateLabResult.mockResolvedValue(result());
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Edit' }))
    );

    fireEvent.change(screen.getByLabelText('Unit'), {
      target: { value: 'mmol/mol' },
    });
    expect(screen.getByLabelText('Low')).toHaveValue('');
    expect(screen.getByLabelText('High')).toHaveValue('');
    expect(screen.getByText(/Previous unit: %.*mmol\/mol/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
    expect(first(api.updateLabResult.mock.calls)[1]).toMatchObject({
      unit: 'mmol/mol',
      ref_range_low: null,
      ref_range_high: null,
    });
  });

  it('keeps an edited range when the unit changes too', async () => {
    api.updateLabResult.mockResolvedValue(result());
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Edit' }))
    );

    fireEvent.change(screen.getByLabelText('Unit'), {
      target: { value: 'mmol/mol' },
    });
    fireEvent.change(screen.getByLabelText('Low'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('High'), {
      target: { value: '38' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
    expect(first(api.updateLabResult.mock.calls)[1]).toMatchObject({
      unit: 'mmol/mol',
      ref_range_low: 20,
      ref_range_high: 38,
    });
  });

  it('shows a load error, not the empty state, when the markers fail to load', async () => {
    api.listLabMarkers.mockRejectedValue(new Error('boom'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load your lab results.'
    );
    expect(screen.queryByText(/No lab results yet/)).not.toBeInTheDocument();
  });

  it('shows a load error when the latest results fail to load', async () => {
    api.listLatestLabResults.mockRejectedValue(new Error('boom'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load your lab results.'
    );
    expect(screen.queryByText('Homocysteine')).not.toBeInTheDocument();
  });

  it('saves an untouched value and range of an edited result exactly', async () => {
    const precise = 5.123456789012346;
    api.listLabResults.mockResolvedValue([
      result({
        value_numeric: precise,
        ref_range_low: 3.900000000000001,
        ref_range_high: 5.600000000000001,
      }),
    ]);
    api.updateLabResult.mockResolvedValue(result());
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Edit' }))
    );

    fireEvent.change(screen.getByLabelText('Notes'), {
      target: { value: 'fasting' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
    expect(first(api.updateLabResult.mock.calls)[1]).toMatchObject({
      value_numeric: precise,
      ref_range_low: 3.900000000000001,
      ref_range_high: 5.600000000000001,
      notes: 'fasting',
    });
  });

  it('asks for a date instead of saving a result without one', async () => {
    api.listLatestLabResults.mockResolvedValue([]);
    api.listLabMarkers.mockResolvedValue([]);
    renderPage();

    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Add lab result' }))
    );
    fireEvent.change(screen.getByLabelText('Search markers'), {
      target: { value: 'hba1c' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'HbA1c' }));
    fireEvent.change(screen.getByLabelText('Result', { exact: true }), {
      target: { value: '5' },
    });
    fireEvent.change(screen.getByLabelText('Date of test'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter the date of the test.'
    );
    expect(api.createLabResult).not.toHaveBeenCalled();
  });

  it('preserves a numeric result’s text qualifier on a notes-only edit', async () => {
    const linked = result({
      report_id: 'report',
      value_numeric: 2,
      value_text: '<',
    });
    api.listLabResults.mockResolvedValue([linked]);
    api.listLatestLabResults.mockResolvedValue([linked]);
    api.updateLabResult.mockResolvedValue(linked);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Edit' }))
    );
    fireEvent.change(screen.getByLabelText('Notes'), {
      target: { value: 'Repeat draw' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
    const body = first(api.updateLabResult.mock.calls)[1];
    expect(body).toMatchObject({ value_numeric: 2, notes: 'Repeat draw' });
    expect(body).not.toHaveProperty('value_text');
    expect(body).not.toHaveProperty('report_revision');
  });

  it.each([
    { final: '5', clear: true },
    { final: '2', clear: false },
  ])(
    'updates a qualified number from 2 to 5 and finishes at $final',
    async ({ final, clear }) => {
      const linked = result({
        report_id: 'report',
        report_revision: 3,
        value_numeric: 2,
        value_text: '<',
      });
      api.listLabResults.mockResolvedValue([linked]);
      api.listLatestLabResults.mockResolvedValue([linked]);
      api.updateLabResult.mockResolvedValue(linked);
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
      fireEvent.click(
        first(await screen.findAllByRole('button', { name: 'Edit' }))
      );
      const field = screen.getByLabelText('Result', { exact: true });
      fireEvent.change(field, { target: { value: '5' } });
      fireEvent.change(field, { target: { value: final } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
      const body = first(api.updateLabResult.mock.calls)[1];
      expect(body).toMatchObject({
        value_numeric: Number(final),
        report_revision: 3,
      });
      if (clear) expect(body).toHaveProperty('value_text', null);
      else expect(body).not.toHaveProperty('value_text');
    }
  );

  it('edits the notes of a text-only result and keeps its text', async () => {
    api.listLabResults.mockResolvedValue([
      result({ value_numeric: null, value_text: 'Negative', unit: '' }),
    ]);
    api.updateLabResult.mockResolvedValue(result());
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Edit' }))
    );

    fireEvent.change(screen.getByLabelText('Notes'), {
      target: { value: 'checked twice' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
    const body = first(api.updateLabResult.mock.calls)[1];
    expect(body).toMatchObject({ notes: 'checked twice' });
    expect(body).not.toHaveProperty('value_numeric');
  });

  it('clears the text of a text-only result when a number replaces it', async () => {
    api.listLabResults.mockResolvedValue([
      result({ value_numeric: null, value_text: 'Negative', unit: '' }),
    ]);
    api.updateLabResult.mockResolvedValue(result());
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    fireEvent.click(
      first(await screen.findAllByRole('button', { name: 'Edit' }))
    );

    fireEvent.change(screen.getByLabelText('Result', { exact: true }), {
      target: { value: '0.2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.updateLabResult).toHaveBeenCalledTimes(1));
    expect(first(api.updateLabResult.mock.calls)[1]).toMatchObject({
      value_numeric: 0.2,
      value_text: null,
    });
  });

  it('prefills the unit and range when Add is opened from a marker', async () => {
    // A latest result that differs from the HbA1c preset (% with 4 - 5.6), so
    // the test fails if the dialog seeds from the preset instead.
    api.listLatestLabResults.mockResolvedValue([
      result({
        value_numeric: 36,
        unit: 'mmol/mol',
        ref_range_low: 20,
        ref_range_high: 42,
      }),
    ]);
    api.createLabResult.mockResolvedValue(result());
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));
    // The marker view's own Add button (the page header has one too).
    const addButtons = await screen.findAllByRole('button', {
      name: 'Add lab result',
    });
    fireEvent.click(addButtons[addButtons.length - 1] as HTMLElement);

    expect(screen.getByLabelText('Unit')).toHaveValue('mmol/mol');
    expect(screen.getByLabelText('Low')).toHaveValue('20');
    expect(screen.getByLabelText('High')).toHaveValue('42');
    fireEvent.change(screen.getByLabelText('Result', { exact: true }), {
      target: { value: '34' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.createLabResult).toHaveBeenCalledTimes(1));
    expect(first(api.createLabResult.mock.calls)[0]).toMatchObject({
      marker_key: 'hba1c',
      value_numeric: 34,
      unit: 'mmol/mol',
      ref_range_low: 20,
      ref_range_high: 42,
    });
  });
});
