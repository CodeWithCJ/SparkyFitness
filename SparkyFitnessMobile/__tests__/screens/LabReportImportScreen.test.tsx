import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { LabMarkerAliasResponse } from '@workspace/shared';
import Toast from 'react-native-toast-message';
import LabReportImportScreen from '../../src/screens/LabReportImportScreen';
import {
  useImportLabReport,
  useScanLabReport,
} from '../../src/hooks/useLabReportImport';
import { pickLabReportPdf } from '../../src/services/labReportPicker';
import { ApiError } from '../../src/services/api/errors';
import { labImportRowDraft } from '../../src/utils/labReportImport';
import { buildLabMarkers } from '../../src/utils/labResults';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  const { useEffect } = jest.requireActual('react');
  return {
    ...actual,
    useFocusEffect: (callback: () => void) => useEffect(callback, [callback]),
  };
});
jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/components/CalendarSheet', () => 'CalendarSheet');
jest.mock('../../src/components/FormScreenChrome', () => {
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    FooterSaveBar: ({
      onPress,
      disabled,
    }: {
      onPress: () => void;
      disabled?: boolean;
    }) => (
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
      >
        <Text>save-bar</Text>
      </Pressable>
    ),
  };
});
let mockMarkers: unknown[] = [];
let mockAliases: Partial<LabMarkerAliasResponse>[] | undefined = [];
jest.mock('../../src/hooks/useLabResults', () => ({
  useLabMarkers: () => ({ markers: mockMarkers }),
  useLabMarkerAliases: () => ({
    isSuccess: mockAliases !== undefined,
    data: mockAliases,
  }),
  useLabMarkerNames: () => ({ data: [] }),
}));
jest.mock('../../src/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { gender: 'male' } }),
}));
jest.mock('../../src/hooks/useLabReportImport', () => ({
  useScanLabReport: jest.fn(),
  useImportLabReport: jest.fn(),
}));
jest.mock('../../src/services/labReportPicker', () => ({
  pickLabReportPdf: jest.fn(),
  pickLabReportFromLibrary: jest.fn(),
  pickLabReportFromCamera: jest.fn(),
}));
const mockFeatures = { on: true };
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => mockFeatures.on }),
}));

const scanned = {
  report: {
    lab_name: 'Labcorp',
    collected_on: '2026-09-12',
    results: [
      {
        name: 'LDL',
        value: 130,
        unit: 'mg/dL',
        ref_low: null,
        ref_high: 99,
        marker_key: 'ldl',
      },
      {
        name: 'TSH',
        value: 1.69,
        unit: 'uIU/mL',
        ref_low: 0.45,
        ref_high: 4.5,
        marker_key: 'tsh',
      },
    ],
  },
};

const navigation = {
  goBack: jest.fn(),
  navigate: jest.fn(),
  isFocused: () => true,
} as never;
const route = { params: undefined } as never;
const importAsync = jest.fn();

describe('LabReportImportScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMarkers = [];
    mockAliases = [];
    mockFeatures.on = true;
    jest.mocked(useScanLabReport).mockReturnValue({
      mutateAsync: jest.fn().mockResolvedValue(scanned),
      isPending: false,
      isError: false,
      reset: jest.fn(),
    } as never);
    importAsync.mockResolvedValue({ report: { id: 'rep-1' }, results: [] });
    jest.mocked(useImportLabReport).mockReturnValue({
      mutateAsync: importAsync,
      isPending: false,
    } as never);
    jest.mocked(pickLabReportPdf).mockResolvedValue({
      status: 'ok',
      document: 'AAA',
      mimeType: 'application/pdf',
    });
  });

  const openReview = async () => {
    const utils = render(
      <LabReportImportScreen navigation={navigation} route={route} />
    );
    fireEvent.press(utils.getByText('Choose a PDF'));
    await waitFor(() => expect(utils.getByText('Date of test')).toBeTruthy());
    return utils;
  };

  it('does not warn about a TSH printed in uIU/mL', async () => {
    const { queryByText } = await openReview();
    expect(queryByText(/Units are not converted/)).toBeNull();
  });

  it('saves the whole report in one call with each result’s own unit and range', async () => {
    const { getByText } = await openReview();

    fireEvent.press(getByText('save-bar'));

    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
    const body = importAsync.mock.calls[0][0];
    expect(body.lab_name).toBe('Labcorp');
    expect(body.entry_date).toBe('2026-09-12');
    expect(body.results).toEqual([
      {
        marker_key: 'ldl',
        value_numeric: 130,
        unit: 'mg/dL',
        ref_range_low: null,
        ref_range_high: 99,
      },
      {
        marker_key: 'tsh',
        value_numeric: 1.69,
        unit: 'uIU/mL',
        ref_range_low: 0.45,
        ref_range_high: 4.5,
      },
    ]);
    expect((navigation as { goBack: jest.Mock }).goBack).toHaveBeenCalled();
  });

  it('saves a value the user corrected, not the scanned one', async () => {
    const { getByLabelText, getByText } = await openReview();

    fireEvent.changeText(getByLabelText('Result for LDL Cholesterol'), '97');
    fireEvent.press(getByText('save-bar'));

    await waitFor(() => expect(importAsync).toHaveBeenCalled());
    const results = importAsync.mock.calls[0][0].results;
    expect(
      results.find((r: { marker_key: string }) => r.marker_key === 'ldl')
        .value_numeric
    ).toBe(97);
    expect(
      results.find((r: { marker_key: string }) => r.marker_key === 'tsh')
        .value_numeric
    ).toBe(1.69);
  });

  it('leaves out a row whose edited value is not a number', async () => {
    const { getByLabelText, getByText } = await openReview();

    fireEvent.changeText(getByLabelText('Result for TSH'), 'abc');
    fireEvent.press(getByText('save-bar'));

    await waitFor(() => expect(importAsync).toHaveBeenCalled());
    const keys = importAsync.mock.calls[0][0].results.map(
      (r: { marker_key: string }) => r.marker_key
    );
    expect(keys).toEqual(['ldl']);
  });

  it('keeps the review on screen and says nothing was saved when the server refuses it', async () => {
    importAsync.mockRejectedValue(new ApiError('bad', 400, 'Invalid'));
    const { getByText } = await openReview();

    fireEvent.press(getByText('save-bar'));

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text1: 'Could not save the report. Nothing was saved.',
        })
      )
    );
    expect((navigation as { goBack: jest.Mock }).goBack).not.toHaveBeenCalled();
    expect(getByText('Date of test')).toBeTruthy();
  });

  it('sends the same key when a failed save is tried again', async () => {
    importAsync.mockRejectedValueOnce(new Error('network'));
    importAsync.mockResolvedValueOnce({ report: {}, results: [] });
    const { getByText } = await openReview();

    fireEvent.press(getByText('save-bar'));
    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
    fireEvent.press(getByText('save-bar'));
    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(2));

    const [firstTry, retry] = importAsync.mock.calls.map(([body]) => body);
    expect(typeof firstTry.client_request_id).toBe('string');
    expect(firstTry.client_request_id.length).toBeGreaterThan(0);
    expect(retry.client_request_id).toBe(firstTry.client_request_id);
  });

  it('sends a retry exactly as the first try, even after the markers change', async () => {
    jest.mocked(useScanLabReport).mockReturnValue({
      mutateAsync: jest.fn().mockResolvedValue({
        report: {
          ...scanned.report,
          results: [
            {
              name: 'Ferritin x',
              value: 80,
              unit: 'ng/mL',
              ref_low: null,
              ref_high: null,
              marker_key: null,
            },
          ],
        },
      }),
      isPending: false,
      isError: false,
      reset: jest.fn(),
    } as never);
    importAsync.mockRejectedValueOnce(new Error('network'));
    importAsync.mockResolvedValueOnce({ report: {}, results: [] });
    const utils = await openReview();

    fireEvent.press(utils.getByText('save-bar'));
    expect(await utils.findByText(/this review is locked/)).toBeTruthy();

    // A marker made elsewhere now gives the Ferritin x row a range.
    mockMarkers = buildLabMarkers(
      [
        {
          id: 'm1',
          user_id: 'u1',
          name: 'Ferritin x',
          unit: 'ng/mL',
          ref_range_low: 10,
          ref_range_high: 20,
          created_at: '2026-03-01T10:00:00.000Z',
          updated_at: '2026-03-01T10:00:00.000Z',
        },
      ],
      []
    );
    utils.rerender(
      <LabReportImportScreen navigation={navigation} route={route} />
    );
    // The locked review still shows the rows that were sent.
    expect(utils.queryByText('10 - 20 ng/mL')).toBeNull();
    fireEvent.press(utils.getByText('save-bar'));
    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(2));

    const [firstTry, retry] = importAsync.mock.calls.map(([body]) => body);
    expect(retry).toEqual(firstTry);
  });

  it('uses a new key for a report chosen again after a failed save', async () => {
    importAsync.mockRejectedValue(new Error('network'));
    const utils = await openReview();

    fireEvent.press(utils.getByText('save-bar'));
    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
    fireEvent.press(utils.getByText('Choose a different report'));
    fireEvent.press(utils.getByText('Choose a PDF'));
    await waitFor(() => expect(utils.getByText('Date of test')).toBeTruthy());
    fireEvent.press(utils.getByText('save-bar'));
    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(2));

    const [first, second] = importAsync.mock.calls.map(([body]) => body);
    expect(second.client_request_id).not.toBe(first.client_request_id);
  });

  const secondReport = {
    report: {
      lab_name: 'Second lab',
      collected_on: '2026-10-01',
      results: [
        {
          name: 'HbA1c',
          value: 5.9,
          unit: '%',
          ref_low: 4,
          ref_high: 5.6,
          marker_key: 'hba1c',
        },
      ],
    },
  };

  const scanTwoReports = () =>
    jest.mocked(useScanLabReport).mockReturnValue({
      mutateAsync: jest
        .fn()
        .mockResolvedValueOnce(scanned)
        .mockResolvedValueOnce(secondReport),
      isPending: false,
      isError: false,
      reset: jest.fn(),
    } as never);

  const chooseSecondReport = async (
    utils: Awaited<ReturnType<typeof openReview>>
  ) => {
    fireEvent.press(utils.getByText('save-bar'));
    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
    fireEvent.press(utils.getByText('Choose a different report'));
    fireEvent.press(utils.getByText('Choose a PDF'));
    await waitFor(() => expect(utils.getByText('HbA1c')).toBeTruthy());
  };

  it('does not lock a newer report when an earlier save fails', async () => {
    scanTwoReports();
    let failSave: () => void = () => undefined;
    importAsync.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failSave = () => reject(new Error('network'));
        })
    );
    importAsync.mockResolvedValueOnce({ report: {}, results: [] });
    const utils = await openReview();
    await chooseSecondReport(utils);
    await act(async () => failSave());

    expect(utils.queryByText(/this review is locked/)).toBeNull();
    fireEvent.press(utils.getByText('save-bar'));
    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(2));
    const [first, second] = importAsync.mock.calls.map(([body]) => body);
    expect(second.client_request_id).not.toBe(first.client_request_id);
    expect(second.lab_name).toBe('Second lab');
    expect(second.results).toEqual([
      {
        marker_key: 'hba1c',
        value_numeric: 5.9,
        unit: '%',
        ref_range_low: 4,
        ref_range_high: 5.6,
      },
    ]);
  });

  it('keeps a newer report on screen when an earlier save succeeds', async () => {
    scanTwoReports();
    let finishSave: () => void = () => undefined;
    importAsync.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = () => resolve({ report: {}, results: [] });
        })
    );
    const utils = await openReview();
    await chooseSecondReport(utils);
    await act(async () => finishSave());

    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success' })
    );
    expect(
      jest.mocked(navigation as { goBack: jest.Mock }).goBack
    ).not.toHaveBeenCalled();
    expect(utils.getByText('HbA1c')).toBeTruthy();
  });

  it('locks the review after a save that may have been stored', async () => {
    importAsync.mockRejectedValue(new Error('network'));
    const { getByText, getByLabelText, findByText } = await openReview();

    fireEvent.press(getByText('save-bar'));

    expect(await findByText(/this review is locked/)).toBeTruthy();
    expect(getByLabelText('Result for LDL Cholesterol').props.editable).toBe(
      false
    );
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        text1:
          'Could not confirm the report was saved. Save again: it is stored only once.',
      })
    );
  });

  it('takes no row correction while a save is under way or after it may have been stored', async () => {
    jest.mocked(useImportLabReport).mockReturnValue({
      mutateAsync: importAsync,
      isPending: true,
    } as never);
    const pending = await openReview();
    fireEvent.press(pending.getByLabelText('Edit LDL Cholesterol'));
    expect(
      jest.mocked(navigation as { navigate: jest.Mock }).navigate
    ).not.toHaveBeenCalled();
    expect(
      pending.getByLabelText('Date of test').props.accessibilityState
    ).toMatchObject({ disabled: true });
    // A calendar still open when the save started changes nothing.
    act(() => {
      pending
        .UNSAFE_getByType('CalendarSheet' as never)
        .props.onSelectDate('2026-09-01');
    });
    expect(pending.queryByText(/Sep 1\b/)).toBeNull();
    pending.unmount();

    jest.mocked(useImportLabReport).mockReturnValue({
      mutateAsync: importAsync,
      isPending: false,
    } as never);
    importAsync.mockRejectedValue(new Error('network'));
    const utils = await openReview();
    fireEvent.press(utils.getByText('save-bar'));
    expect(await utils.findByText(/this review is locked/)).toBeTruthy();

    fireEvent.press(utils.getByLabelText('Edit LDL Cholesterol'));
    expect(
      jest.mocked(navigation as { navigate: jest.Mock }).navigate
    ).not.toHaveBeenCalled();
    // A form opened before the lock brings nothing back.
    utils.rerender(
      <LabReportImportScreen
        navigation={navigation}
        route={
          {
            params: {
              rowEdit: {
                key: '0',
                edit: { marker: { kind: 'custom', name: 'LDL direct' } },
                value: '3.4',
              },
            },
          } as never
        }
      />
    );
    expect(utils.queryByText('LDL direct')).toBeNull();
  });

  it('keeps the review editable when the server refused the save', async () => {
    importAsync.mockRejectedValue(new ApiError('bad', 400, 'Invalid'));
    const { getByText, getByLabelText, queryByText } = await openReview();

    fireEvent.press(getByText('save-bar'));
    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));

    expect(queryByText(/this review is locked/)).toBeNull();
    expect(getByLabelText('Result for LDL Cholesterol').props.editable).toBe(
      true
    );
  });

  it('labels each row with where its result goes', async () => {
    const { getAllByText } = await openReview();
    expect(getAllByText('Built-in')).toHaveLength(2);
  });

  it('opens the row form with the row and its current value', async () => {
    const { getByLabelText } = await openReview();

    fireEvent.press(getByLabelText('Edit LDL Cholesterol'));

    expect(
      jest.mocked(navigation as { navigate: jest.Mock }).navigate
    ).toHaveBeenCalledWith('LabImportRowEdit', {
      row: expect.objectContaining({ key: '0', title: 'LDL Cholesterol' }),
      edit: {},
      value: '130',
    });
  });

  it('saves the marker, unit, range and value handed back by the row form', async () => {
    const utils = await openReview();

    utils.rerender(
      <LabReportImportScreen
        navigation={navigation}
        route={
          {
            params: {
              rowEdit: {
                key: '0',
                edit: {
                  marker: { kind: 'custom', name: 'LDL direct' },
                  unit: 'mmol/L',
                  range: { low: null, high: 2.6 },
                },
                value: '3.4',
              },
            },
          } as never
        }
      />
    );
    expect(utils.getByText('LDL direct')).toBeTruthy();
    expect(utils.getByText('New marker')).toBeTruthy();

    fireEvent.press(utils.getByText('save-bar'));

    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
    expect(importAsync.mock.calls[0][0].results[0]).toEqual({
      marker_name: 'LDL direct',
      explicit_marker: true,
      value_numeric: 3.4,
      unit: 'mmol/L',
      ref_range_low: null,
      ref_range_high: 2.6,
    });
  });

  it('includes the other duplicate once the first is moved to another marker', async () => {
    jest.mocked(useScanLabReport).mockReturnValue({
      mutateAsync: jest.fn().mockResolvedValue({
        report: {
          ...scanned.report,
          results: [scanned.report.results[0], scanned.report.results[0]],
        },
      }),
      isPending: false,
      isError: false,
      reset: jest.fn(),
    } as never);
    const utils = await openReview();

    utils.rerender(
      <LabReportImportScreen
        navigation={navigation}
        route={
          {
            params: {
              rowEdit: {
                key: '0',
                edit: { marker: { kind: 'custom', name: 'LDL direct' } },
                value: '130',
              },
            },
          } as never
        }
      />
    );
    fireEvent.press(utils.getByText('save-bar'));

    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
    expect(importAsync.mock.calls[0][0].results).toEqual([
      expect.objectContaining({ marker_name: 'LDL direct' }),
      expect.objectContaining({ marker_key: 'ldl' }),
    ]);
  });

  it('keeps a row the person left out out after correcting it', async () => {
    const utils = await openReview();
    fireEvent(
      utils.getByLabelText('Include LDL Cholesterol'),
      'valueChange',
      false
    );

    utils.rerender(
      <LabReportImportScreen
        navigation={navigation}
        route={
          {
            params: {
              rowEdit: { key: '0', edit: { unit: 'mmol/L' }, value: '3.4' },
            },
          } as never
        }
      />
    );
    fireEvent.press(utils.getByText('save-bar'));

    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
    expect(importAsync.mock.calls[0][0].results).toEqual([
      expect.objectContaining({ marker_key: 'tsh' }),
    ]);
  });

  it('starts from the fasting answer the report gives and saves it', async () => {
    jest.mocked(useScanLabReport).mockReturnValue({
      mutateAsync: jest
        .fn()
        .mockResolvedValue({ report: { ...scanned.report, fasting: true } }),
      isPending: false,
      isError: false,
      reset: jest.fn(),
    } as never);
    const { getByText } = await openReview();

    fireEvent.press(getByText('save-bar'));

    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
    expect(importAsync.mock.calls[0][0].fasting).toBe(true);
  });

  const scanGives = (report: object) =>
    jest.mocked(useScanLabReport).mockReturnValue({
      mutateAsync: jest.fn().mockResolvedValue({ report }),
      isPending: false,
      isError: false,
      reset: jest.fn(),
    } as never);

  it.each(['initial', 'late', 'while editing', 'never'])(
    'uses the first verified scale across alias failures (verified: %s)',
    async (verified) => {
      if (verified !== 'initial') mockAliases = undefined;
      scanGives({
        ...scanned.report,
        results: [
          {
            name: 'BUN/Creatinine Ratio',
            marker_key: 'bun_creatinine_ratio',
            value: 16,
            unit: '',
            ref_low: 9,
            ref_high: 25,
          },
        ],
      });
      const utils = await openReview();
      const refresh = () =>
        utils.rerender(
          <LabReportImportScreen navigation={navigation} route={route} />
        );
      if (verified === 'late') {
        mockAliases = [];
        refresh();
      }
      if (mockAliases) expect(utils.getByText('ratio')).toBeTruthy();
      mockAliases = undefined;
      refresh();
      fireEvent.press(utils.getByLabelText('Edit BUN/Creatinine Ratio'));
      const { row, edit } = jest.mocked(navigation as { navigate: jest.Mock })
        .navigate.mock.calls[0][1];
      expect(row.unit).toBe('');
      if (verified === 'while editing') {
        // The review may learn the scale after navigation passed its snapshot.
        mockAliases = [];
        refresh();
        expect(utils.getByText('ratio')).toBeTruthy();
        mockAliases = undefined;
        refresh();
      }
      const { next } = labImportRowDraft(
        row,
        edit,
        { unit: 'mg/L' },
        { unverified: [] }
      );
      utils.rerender(
        <LabReportImportScreen
          navigation={navigation}
          route={
            {
              params: { rowEdit: { key: row.key, edit: next, value: '16' } },
            } as never
          }
        />
      );
      fireEvent.press(utils.getByText('save-bar'));
      await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
      expect(importAsync.mock.calls[0][0].results[0]).toMatchObject({
        unit: 'mg/L',
        ref_range_low: verified === 'never' ? 9 : null,
        ref_range_high: verified === 'never' ? 25 : null,
      });
    }
  );

  it('does not reuse an inferred scale for the same row in a different report', async () => {
    scanGives({
      ...scanned.report,
      results: [
        {
          name: 'BUN/Creatinine Ratio',
          marker_key: 'bun_creatinine_ratio',
          value: 16,
          unit: '',
          ref_low: 9,
          ref_high: 25,
        },
      ],
    });
    const utils = await openReview();
    expect(utils.getByText('ratio')).toBeTruthy();
    mockAliases = undefined;
    fireEvent.press(utils.getByText('Choose a different report'));
    fireEvent.press(utils.getByText('Choose a PDF'));
    await waitFor(() => expect(utils.getByText('Date of test')).toBeTruthy());
    fireEvent.press(utils.getByText('save-bar'));
    await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
    expect(importAsync.mock.calls[0][0].results[0]).toMatchObject({
      unit: '',
      ref_range_low: 9,
      ref_range_high: 25,
    });
  });

  it.each(['unavailable', 'resolved', 'merged'])(
    'infers a blank ratio unit only for a confirmed built-in (aliases: %s)',
    async (state) => {
      const key = 'bun_creatinine_ratio';
      if (state === 'unavailable') mockAliases = undefined;
      if (state === 'merged')
        mockAliases = [
          {
            alias_name: null,
            alias_marker_key: key,
            marker_key: null,
            custom_marker_id: 'other',
          },
        ];
      scanGives({
        ...scanned.report,
        results: [
          {
            name: 'BUN/Creatinine Ratio',
            marker_key: key,
            value: 16,
            unit: '',
            ref_low: null,
            ref_high: null,
          },
        ],
      });
      const { getByText } = await openReview();
      fireEvent.press(getByText('save-bar'));
      await waitFor(() => expect(importAsync).toHaveBeenCalledTimes(1));
      const ratio = state === 'resolved';
      expect(importAsync.mock.calls[0][0].results[0]).toMatchObject({
        unit: ratio ? 'ratio' : '',
        ref_range_low: ratio ? 10 : null,
        ref_range_high: ratio ? 20 : null,
      });
    }
  );

  it('uses merged names that had not loaded when the file was picked', async () => {
    mockAliases = [
      {
        alias_name: 'F CHOLESTEROL, TOTAL',
        alias_marker_key: null,
        marker_key: 'total_cholesterol',
        custom_marker_id: null,
      },
    ];
    scanGives({
      ...scanned.report,
      results: [
        {
          ...scanned.report.results[0],
          name: 'F CHOLESTEROL, TOTAL',
          marker_key: null,
        },
      ],
    });
    const { getByLabelText } = await openReview();
    expect(getByLabelText('Result for Total Cholesterol')).toBeTruthy();
  });

  it('says when the test date was not read', async () => {
    expect(
      (await openReview()).queryByText(/The test date could not be read/)
    ).toBeNull();
    scanGives({ ...scanned.report, collected_on: null });
    const { getByText } = await openReview();
    expect(getByText(/The test date could not be read/)).toBeTruthy();
  });

  it('closes itself when the feature has been turned off', () => {
    mockFeatures.on = false;
    render(<LabReportImportScreen navigation={navigation} route={route} />);
    expect(navigation.goBack).toHaveBeenCalled();
  });
});
