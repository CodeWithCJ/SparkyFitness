import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import LabResultDetailScreen from '../../src/screens/LabResultDetailScreen';
import {
  useDeleteLabMarker,
  useDeleteLabResult,
  useLabHistory,
  useLabMarkers,
  useMergeLabMarkers,
  useMoveLabResult,
  useRenameBuiltinLabMarker,
  useRenameLabMarker,
} from '../../src/hooks/useLabResults';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));
type MenuItem = { label: string; onPress: () => void };
const mockHeaders: { right?: { kind: string; items?: MenuItem[] }[] }[] = [];
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: (config: (typeof mockHeaders)[number]) => {
    mockHeaders.push(config);
    return null;
  },
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/components/labs/LabHistoryChart', () => 'LabHistoryChart');
jest.mock('../../src/hooks/useLabResults', () => ({
  useDeleteLabMarker: jest.fn(),
  useDeleteLabResult: jest.fn(),
  useLabHistory: jest.fn(),
  useLabMarkers: jest.fn(),
  useMergeLabMarkers: jest.fn(),
  useRenameLabMarker: jest.fn(),
  useRenameBuiltinLabMarker: jest.fn(),
  useMoveLabResult: jest.fn(),
  labMarkerNameTaken: jest.fn(),
}));

const marker = {
  id: 'builtin:hba1c',
  markerKey: 'hba1c',
  markerId: null,
  name: 'HbA1c',
  unit: '%',
  ref_range_unit: '%',
  ref_range_low: 4,
  ref_range_high: 5.6,
  latest: null,
};

// The shape GET /api/v2/lab-results/entries answers with, newest first.
const result = (overrides: Record<string, unknown>) => ({
  id: 'e1',
  user_id: 'u1',
  marker_key: 'hba1c',
  custom_marker_id: null,
  entry_date: '2026-03-01',
  value_numeric: 5.1,
  value_text: null,
  unit: '%',
  ref_range_low: null,
  ref_range_high: null,
  lab_name: null,
  notes: null,
  source: 'manual',
  ...overrides,
});

const rows = [
  result({
    id: 'e2',
    entry_date: '2026-09-12',
    value_numeric: 6.1,
    notes: 'fasting',
  }),
  result({ id: 'e1' }),
];

const navigation = { navigate: jest.fn(), goBack: jest.fn() } as never;
const route = { params: { marker: 'builtin:hba1c' } } as never;
const mutate = jest.fn();

describe('LabResultDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useLabMarkers).mockReturnValue({ markers: [marker] } as never);
    jest.mocked(useLabHistory).mockReturnValue({
      data: rows,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as never);
    jest.mocked(useDeleteLabResult).mockReturnValue({ mutate } as never);
    jest
      .mocked(useDeleteLabMarker)
      .mockReturnValue({ mutate: jest.fn() } as never);
  });

  it('shows the latest result, its status and every result', () => {
    const { getAllByText, getByText } = render(
      <LabResultDetailScreen navigation={navigation} route={route} />
    );

    // The latest value shows in the summary and again in the list.
    expect(getAllByText('6.1 %', { exact: false })).toHaveLength(2);
    expect(getAllByText('High')).toHaveLength(2);
    expect(getByText('5.1 %')).toBeTruthy();
    expect(getByText(/fasting/)).toBeTruthy();
  });

  it('says how many results are left off the chart for being in another unit', () => {
    jest.mocked(useLabHistory).mockReturnValue({
      data: [
        result({ id: 'n1', entry_date: '2026-09-12', value_numeric: 6.1 }),
        result({
          id: 'n2',
          entry_date: '2026-06-01',
          value_numeric: 43,
          unit: 'mmol/mol',
        }),
      ],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as never);
    const { getByText } = render(
      <LabResultDetailScreen navigation={navigation} route={route} />
    );
    expect(
      getByText('1 result with a missing or different unit is not plotted.')
    ).toBeTruthy();
  });

  it('draws the reference band from the newest plotted result, not an excluded latest', () => {
    jest.mocked(useLabMarkers).mockReturnValue({
      markers: [
        {
          ...marker,
          unit: 'mg/dL',
          ref_range_low: 70,
          ref_range_high: 99,
          ref_range_unit: 'mg/dL',
        },
      ],
    } as never);
    jest.mocked(useLabHistory).mockReturnValue({
      data: [
        // Newest: no unit, with bounds in a unit nobody recorded.
        result({
          id: 'n1',
          entry_date: '2026-09-12',
          value_numeric: 2.6,
          unit: '',
          ref_range_low: 1,
          ref_range_high: 3,
        }),
        result({
          id: 'n2',
          entry_date: '2026-06-01',
          value_numeric: 90,
          unit: 'mg/dL',
        }),
        result({
          id: 'n3',
          entry_date: '2026-03-01',
          value_numeric: 95,
          unit: 'mg/dL',
        }),
      ],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as never);
    const { UNSAFE_root } = render(
      <LabResultDetailScreen navigation={navigation} route={route} />
    );
    const chart = UNSAFE_root.findByType('LabHistoryChart' as never);
    expect(chart.props.refRangeLow).toBe(70);
    expect(chart.props.refRangeHigh).toBe(99);
  });

  it('does not label a blank result with the preset or use it as the chart scale', () => {
    jest.mocked(useLabHistory).mockReturnValue({
      data: [
        result({
          id: 'new',
          entry_date: '2026-09-12',
          value_numeric: 5,
          unit: '',
          ref_range_low: 3,
          ref_range_high: 6,
        }),
        result({
          id: 'old',
          entry_date: '2026-06-01',
          value_numeric: 38,
          unit: 'mmol/mol',
        }),
      ],
      isLoading: false,
      isError: false,
    } as never);
    const { getAllByText, queryByText, UNSAFE_root } = render(
      <LabResultDetailScreen navigation={navigation} route={route} />
    );
    expect(getAllByText('5')).toHaveLength(2);
    expect(queryByText('5 %')).toBeNull();
    expect(queryByText(/3 - 6 %/)).toBeNull();
    const chart = UNSAFE_root.findByType('LabHistoryChart' as never);
    expect(chart.props.points).toEqual([
      expect.objectContaining({ value: 38 }),
    ]);
    expect(chart.props.refRangeLow).toBeNull();
  });

  it('shows history and the exclusion note without an empty chart when every point lacks a unit', () => {
    jest.mocked(useLabMarkers).mockReturnValue({
      markers: [{ ...marker, unit: 'mg/dL', ref_range_unit: 'mg/dL' }],
    } as never);
    jest.mocked(useLabHistory).mockReturnValue({
      data: [
        result({
          id: 'n1',
          entry_date: '2026-09-12',
          value_numeric: 2.6,
          unit: '',
          ref_range_low: 1,
          ref_range_high: 3,
        }),
      ],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as never);
    const { UNSAFE_root, getByText, getAllByText } = render(
      <LabResultDetailScreen navigation={navigation} route={route} />
    );
    expect(UNSAFE_root.findAllByType('LabHistoryChart' as never)).toHaveLength(
      0
    );
    expect(getAllByText('2.6')).toHaveLength(2);
    expect(getByText(/1 result with a missing or different unit/)).toBeTruthy();
  });

  it('says nothing when every result shares the unit', () => {
    const { queryByText } = render(
      <LabResultDetailScreen navigation={navigation} route={route} />
    );
    expect(queryByText(/not plotted/)).toBeNull();
  });

  it('confirms before deleting a result by its id', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getAllByLabelText } = render(
      <LabResultDetailScreen navigation={navigation} route={route} />
    );

    fireEvent.press(getAllByLabelText('Delete')[0]);
    const buttons = alert.mock.calls[0][2]!;
    buttons.find((b) => b.style === 'destructive')!.onPress!();

    // Newest first, so the first Delete is the 2026-09-12 result.
    expect(mutate).toHaveBeenCalledWith('e2', expect.anything());
  });

  it('filters the results by fasting once any result has the flag', () => {
    jest.mocked(useLabHistory).mockReturnValue({
      data: [
        result({ id: 'f', entry_date: '2026-09-12', fasting: true }),
        result({ id: 'n', entry_date: '2026-06-01', fasting: false }),
        result({ id: 'u', entry_date: '2026-03-01', value_numeric: 4.4 }),
      ],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as never);
    const screen = render(
      <LabResultDetailScreen navigation={navigation} route={route} />
    );
    expect(screen.getByText('4.4 %')).toBeTruthy();

    fireEvent.press(screen.getByText('Fasting'));
    expect(screen.queryByText('4.4 %')).toBeNull();
    expect(screen.getAllByText(/· Fasting/)).toHaveLength(1);
  });

  it('previews and merges this marker into another one', async () => {
    const mutateAsync = jest
      .fn()
      .mockResolvedValueOnce({
        dry_run: true,
        moved: 2,
        deleted_markers: 0,
        unit_conflicts: [],
        same_day: [],
      })
      .mockResolvedValueOnce({
        dry_run: false,
        moved: 2,
        deleted_markers: 0,
        unit_conflicts: [],
        same_day: [],
      });
    jest
      .mocked(useMergeLabMarkers)
      .mockReturnValue({ mutateAsync, isPending: false } as never);
    const mine = {
      ...marker,
      id: 'custom:m1',
      markerKey: null,
      markerId: 'm1',
      name: 'My A1c',
    };
    jest
      .mocked(useLabMarkers)
      .mockReturnValue({ markers: [marker, mine] } as never);
    const replace = jest.fn();
    const screen = render(
      <LabResultDetailScreen
        navigation={{ ...(navigation as object), replace } as never}
        route={route}
      />
    );
    const menu = mockHeaders
      .at(-1)
      ?.right?.find((item) => item.kind === 'menu');
    const mergeItem = menu?.items?.find(
      (item) => item.label === 'Merge this marker into another'
    );
    expect(mergeItem).toBeTruthy();
    await act(async () => mergeItem?.onPress());

    fireEvent.press(screen.getByText('My A1c'));
    await act(async () => fireEvent.press(screen.getByText('Preview')));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      target: { custom_marker_id: 'm1' },
      sources: [{ marker_key: 'hba1c' }],
      dry_run: true,
    });
    expect(screen.getByText('2 results will move to My A1c.')).toBeTruthy();

    await act(async () => fireEvent.press(screen.getByText('Merge')));
    expect(mutateAsync).toHaveBeenLastCalledWith(
      expect.objectContaining({ dry_run: false })
    );
    expect(replace).toHaveBeenCalledWith('LabResultDetail', {
      marker: 'custom:m1',
      name: 'My A1c',
    });
  });

  it('moves one result to another marker', async () => {
    const mutateAsync = jest.fn().mockResolvedValue({});
    jest
      .mocked(useMoveLabResult)
      .mockReturnValue({ mutateAsync, isPending: false } as never);
    const screen = render(
      <LabResultDetailScreen navigation={navigation} route={route} />
    );

    // Newest first, so the first Move is the 2026-09-12 result.
    fireEvent.press(screen.getAllByLabelText('Move result')[0]);
    expect(screen.queryByText('HbA1c')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Move to'), 'ldl');
    fireEvent.press(screen.getByText('LDL Cholesterol'));
    await act(async () => fireEvent.press(screen.getByText('Move')));

    expect(mutateAsync).toHaveBeenCalledWith({
      id: 'e2',
      to: { marker_key: 'ldl' },
    });
  });

  it('renames a built-in marker and can go back to its catalog name', async () => {
    const mutateAsync = jest.fn().mockResolvedValue(undefined);
    jest
      .mocked(useRenameBuiltinLabMarker)
      .mockReturnValue({ mutateAsync, isPending: false } as never);
    jest
      .mocked(useRenameLabMarker)
      .mockReturnValue({ mutateAsync: jest.fn(), isPending: false } as never);
    jest.mocked(useLabMarkers).mockReturnValue({
      markers: [{ ...marker, name: 'A1C (Quest)' }],
      labels: { hba1c: 'A1C (Quest)' },
      catalogLabels: { hba1c: 'HbA1c' },
    } as never);
    const screen = render(
      <LabResultDetailScreen navigation={navigation} route={route} />
    );
    const menu = mockHeaders
      .at(-1)
      ?.right?.find((item) => item.kind === 'menu');
    const renameItem = menu?.items?.find(
      (item) => item.label === 'Rename marker'
    );
    expect(renameItem).toBeTruthy();
    await act(async () => renameItem?.onPress());

    fireEvent.changeText(screen.getByLabelText('Name'), 'A1C');
    await act(async () => fireEvent.press(screen.getByText('Save')));
    expect(mutateAsync).toHaveBeenLastCalledWith({ key: 'hba1c', name: 'A1C' });

    await act(async () => renameItem?.onPress());
    await act(async () => fireEvent.press(screen.getByText('Use "HbA1c"')));
    expect(mutateAsync).toHaveBeenLastCalledWith({ key: 'hba1c', name: null });
  });
});
