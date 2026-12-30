import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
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
// A plain list of buttons in place of the Radix select, which jsdom cannot open.
jest.mock('@/components/ui/select', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const SelectContext = React.createContext<(value: string) => void>(() => {});
  return {
    Select: ({
      children,
      onValueChange,
    }: {
      children: React.ReactNode;
      onValueChange?: (value: string) => void;
    }) => (
      <SelectContext.Provider value={onValueChange ?? (() => {})}>
        {children}
      </SelectContext.Provider>
    ),
    SelectContent: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="select-options">{children}</div>
    ),
    SelectItem: ({
      children,
      value,
    }: {
      children: React.ReactNode;
      value: string;
    }) => {
      const onValueChange = React.useContext(SelectContext);
      return (
        <button type="button" onClick={() => onValueChange(value)}>
          {children}
        </button>
      );
    },
    SelectTrigger: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    SelectValue: () => <span />,
  };
});

const api = jest.mocked(labApi);
const OLD_ID = '22222222-2222-4222-8222-222222222222';

const renderPage = () => {
  const { Wrapper } = wrapper();
  return render(<Labs />, { wrapper: Wrapper });
};

beforeEach(() => {
  jest.clearAllMocks();
  api.listLabMarkers.mockResolvedValue([
    customMarker({ id: OLD_ID, name: 'F CHOLESTEROL, TOTAL', unit: 'mg/dL' }),
  ]);
  api.listLatestLabResults.mockResolvedValue([
    result({
      id: 'tc',
      marker_key: 'total_cholesterol',
      value_numeric: 180,
      unit: 'mg/dL',
      ref_range_low: null,
      ref_range_high: 200,
      entry_date: '2026-03-01',
    }),
    result({
      id: 'old',
      marker_key: null,
      custom_marker_id: OLD_ID,
      value_numeric: 190,
      unit: 'mg/dL',
      ref_range_low: null,
      ref_range_high: 200,
      entry_date: '2024-03-01',
    }),
  ]);
  api.listLabMarkerAliases.mockResolvedValue([]);
  api.listLabMarkerNames.mockResolvedValue([]);
});

describe('Labs clean-up (#4045)', () => {
  it('lists every result of a picked test day', async () => {
    api.listAllLabResults.mockResolvedValue([
      result({ id: 'a', entry_date: '2026-03-01', fasting: true }),
      result({
        id: 'b',
        marker_key: 'total_cholesterol',
        entry_date: '2026-03-01',
        value_numeric: 180,
        unit: 'mg/dL',
        ref_range_low: null,
        ref_range_high: 200,
      }),
      result({ id: 'c', entry_date: '2025-01-01', value_numeric: 5.6 }),
    ]);
    renderPage();
    fireEvent.mouseDown(await screen.findByRole('tab', { name: 'By date' }));
    fireEvent.click(screen.getByRole('tab', { name: 'By date' }));

    const day = await screen.findByRole('list', {
      name: 'Results on 2026-03-01',
    });
    expect(within(day).getByText('HbA1c')).toBeInTheDocument();
    expect(within(day).getByText('Total Cholesterol')).toBeInTheDocument();
    expect(within(day).getByText('Fasting')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /2025-01-01/ }));
    const older = await screen.findByRole('list', {
      name: 'Results on 2025-01-01',
    });
    expect(within(older).getAllByRole('listitem')).toHaveLength(1);
  });

  it('renames a custom marker and offers a merge when the name is taken', async () => {
    api.listLabResults.mockResolvedValue([]);
    api.updateLabMarker
      .mockRejectedValueOnce(new HttpApiError('taken', 409))
      .mockResolvedValueOnce(customMarker({ id: OLD_ID, name: 'Cholesterol' }));
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: /F CHOLESTEROL, TOTAL/ })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Rename marker' })
    );
    const field = screen.getByLabelText('Name');
    fireEvent.change(field, { target: { value: 'Total Cholesterol' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('You already have a marker with that name.')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Merge them instead' })
    ).toBeInTheDocument();

    fireEvent.change(field, { target: { value: 'Cholesterol' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateLabMarker).toHaveBeenLastCalledWith(OLD_ID, {
        name: 'Cholesterol',
      })
    );
  });

  it('previews a merge, then merges into the kept marker', async () => {
    api.listLabResults.mockResolvedValue([]);
    api.mergeLabMarkers
      .mockResolvedValueOnce({
        dry_run: true,
        moved: 1,
        deleted_markers: 1,
        unit_conflicts: [],
        same_day: [],
      })
      .mockResolvedValueOnce({
        dry_run: false,
        moved: 1,
        deleted_markers: 1,
        unit_conflicts: [],
        same_day: [],
      });
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: /F CHOLESTEROL, TOTAL/ })
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Merge this marker into another',
      })
    );
    const options = screen.getByTestId('select-options');
    fireEvent.click(within(options).getByText('Total Cholesterol'));
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

    expect(
      await screen.findByText('1 result will move to Total Cholesterol.')
    ).toBeInTheDocument();
    expect(api.mergeLabMarkers).toHaveBeenLastCalledWith({
      target: { marker_key: 'total_cholesterol' },
      sources: [{ custom_marker_id: OLD_ID }],
      dry_run: true,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    await waitFor(() =>
      expect(api.mergeLabMarkers).toHaveBeenLastCalledWith({
        target: { marker_key: 'total_cholesterol' },
        sources: [{ custom_marker_id: OLD_ID }],
        dry_run: false,
      })
    );
  });

  it('filters a marker by fasting and saves the flag on an edit', async () => {
    api.listLabResults.mockResolvedValue([
      result({ id: 'f', entry_date: '2026-01-01', fasting: true }),
      result({ id: 'n', entry_date: '2026-02-01', fasting: false }),
      result({ id: 'u', entry_date: '2026-03-01' }),
    ]);
    api.updateLabResult.mockResolvedValue(result());
    api.listLatestLabResults.mockResolvedValue([result()]);
    api.listLabMarkers.mockResolvedValue([]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /HbA1c/ }));

    expect(await screen.findByText('2026-03-01')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not fasting' }));
    expect(screen.queryByText('2026-03-01')).not.toBeInTheDocument();
    expect(screen.queryByText('2026-01-01')).not.toBeInTheDocument();
    expect(screen.getByText('2026-02-01')).toBeInTheDocument();

    fireEvent.click(first(screen.getAllByRole('button', { name: 'Edit' })));
    fireEvent.click(await screen.findByRole('radio', { name: 'Fasting' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateLabResult).toHaveBeenCalledWith(
        'n',
        expect.objectContaining({ fasting: true })
      )
    );
  });

  it('renames a built-in marker and can go back to its catalog name', async () => {
    api.listLabResults.mockResolvedValue([]);
    api.listLabMarkerNames.mockResolvedValue([
      {
        marker_key: 'total_cholesterol',
        display_name: 'Cholesterol (Quest)',
        updated_at: '2026-12-08T00:00:00.000Z',
      },
    ]);
    api.setLabMarkerName.mockResolvedValue({
      marker_key: 'total_cholesterol',
      display_name: 'TC',
      updated_at: '2026-12-08T00:00:00.000Z',
    });
    api.deleteLabMarkerName.mockResolvedValue(undefined);
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: /Cholesterol \(Quest\)/ })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Rename marker' })
    );
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'TC' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.setLabMarkerName).toHaveBeenCalledWith(
        'total_cholesterol',
        'TC'
      )
    );

    fireEvent.click(
      await screen.findByRole('button', { name: 'Rename marker' })
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Use "Total Cholesterol"' })
    );
    await waitFor(() =>
      expect(api.deleteLabMarkerName).toHaveBeenCalledWith('total_cholesterol')
    );
  });

  it('moves one result to another marker', async () => {
    api.listLabResults.mockResolvedValue([
      result({
        id: 'misfiled',
        marker_key: 'total_cholesterol',
        value_numeric: 180,
        unit: 'mg/dL',
        entry_date: '2026-03-01',
      }),
    ]);
    api.moveLabResult.mockResolvedValue(result());
    renderPage();

    fireEvent.click(
      await screen.findByRole('button', { name: /Total Cholesterol/ })
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Move result' }));
    const options = screen.getByTestId('select-options');
    expect(
      within(options).queryByText('Total Cholesterol')
    ).not.toBeInTheDocument();
    fireEvent.click(within(options).getByText('LDL Cholesterol'));
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() =>
      expect(api.moveLabResult).toHaveBeenCalledWith('misfiled', {
        marker_key: 'ldl',
      })
    );
  });
});
