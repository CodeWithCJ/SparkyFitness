import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import ImmunizationImportScreen from '../../src/screens/ImmunizationImportScreen';
import {
  useImportImmunizations,
  useScanImmunizations,
} from '../../src/hooks/useImmunizations';
import { pickLabReportPdf } from '../../src/services/labReportPicker';
import { accountGeneration } from '../../src/offline/accountGeneration';

jest.mock('../../src/offline/accountGeneration', () => ({
  accountGeneration: jest.fn(() => 0),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../src/components/CalendarSheet', () => 'CalendarSheet');
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => '2026-12-27',
}));
jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/components/FormScreenChrome', () => {
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    FooterSaveBar: ({
      onPress,
      disabled,
      label,
    }: {
      onPress: () => void;
      disabled?: boolean;
      label?: string;
    }) => (
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
      >
        <Text>{label ?? 'save'}</Text>
      </Pressable>
    ),
  };
});
jest.mock('../../src/hooks/useImmunizations', () => ({
  useScanImmunizations: jest.fn(),
  useImportImmunizations: jest.fn(),
}));
jest.mock('../../src/services/labReportPicker', () => ({
  pickLabReportPdf: jest.fn(),
  pickLabReportFromLibrary: jest.fn(),
  pickLabReportFromCamera: jest.fn(),
}));

const goBack = jest.fn();
const navigation = { goBack, navigate: jest.fn() } as never;
const route = { params: undefined } as never;
const scanAsync = jest.fn();
const importAsync = jest.fn();

const record = (over: Record<string, unknown> = {}) => ({
  vaccine_name: 'Influenza',
  administered_on: '2026-10-01',
  dose_number: null,
  lot_number: null,
  administered_by: 'Walgreens',
  site: null,
  already_recorded: false,
  ...over,
});

const pickPdf = async (screen: ReturnType<typeof render>) => {
  jest.mocked(pickLabReportPdf).mockResolvedValue({
    status: 'ok',
    document: 'b64',
    mimeType: 'application/pdf',
  });
  fireEvent.press(screen.getByText('Choose a PDF'));
};

describe('ImmunizationImportScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useScanImmunizations).mockReturnValue({
      mutateAsync: scanAsync,
      isPending: false,
      isError: false,
      error: null,
      reset: jest.fn(),
    } as never);
    jest.mocked(useImportImmunizations).mockReturnValue({
      mutateAsync: importAsync,
      isPending: false,
    } as never);
  });

  it('offers a PDF, a photo and the camera before anything is read', () => {
    const screen = render(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    expect(screen.getByText('Choose a PDF')).toBeTruthy();
    expect(screen.getByText('Choose a photo or screenshot')).toBeTruthy();
    expect(screen.getByText('Take a photo')).toBeTruthy();
  });

  it('scans the picked file, starts a vaccine already recorded off, and saves only the rest', async () => {
    scanAsync.mockResolvedValue({
      records: [
        record({ already_recorded: true }),
        record({ vaccine_name: 'Tdap', administered_on: '2026-05-04' }),
      ],
    });
    importAsync.mockResolvedValue({ created: 1 });
    const screen = render(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    await pickPdf(screen);
    await waitFor(() => expect(screen.getByDisplayValue('Tdap')).toBeTruthy());
    expect(scanAsync).toHaveBeenCalledWith({
      document: 'b64',
      mimeType: 'application/pdf',
    });
    expect(screen.getByText('Already recorded')).toBeTruthy();
    fireEvent.press(screen.getByText('Save 1 immunization'));
    await waitFor(() => expect(importAsync).toHaveBeenCalled());
    expect(importAsync.mock.calls[0][0]).toEqual({
      records: [
        {
          vaccine_name: 'Tdap',
          administered_on: '2026-05-04',
          dose_number: null,
          lot_number: null,
          administered_by: 'Walgreens',
          site: null,
        },
      ],
    });
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'success',
        text1: 'Saved 1 immunization',
      })
    );
    expect(goBack).toHaveBeenCalled();
  });

  it('says nothing new was saved when the server created none', async () => {
    scanAsync.mockResolvedValue({ records: [record()] });
    importAsync.mockResolvedValue({ created: 0 });
    const screen = render(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    await pickPdf(screen);
    await waitFor(() =>
      expect(screen.getByDisplayValue('Influenza')).toBeTruthy()
    );
    fireEvent.press(screen.getByText('Save 1 immunization'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'success',
          text1: expect.stringContaining('Nothing new was saved'),
        })
      )
    );
    expect(goBack).toHaveBeenCalled();
  });

  it('refuses to save when the account changed after the scan', async () => {
    jest.mocked(accountGeneration).mockReturnValue(0);
    scanAsync.mockResolvedValue({ records: [record()] });
    const screen = render(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    await pickPdf(screen);
    await waitFor(() =>
      expect(screen.getByDisplayValue('Influenza')).toBeTruthy()
    );
    jest.mocked(accountGeneration).mockReturnValue(1);
    fireEvent.press(screen.getByText('Save 1 immunization'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text1: expect.stringContaining('account changed'),
        })
      )
    );
    expect(importAsync).not.toHaveBeenCalled();
    expect(goBack).not.toHaveBeenCalled();
    jest.mocked(accountGeneration).mockReturnValue(0);
  });

  it('does not claim nothing was saved when the save fails, and stays on the review', async () => {
    scanAsync.mockResolvedValue({ records: [record()] });
    importAsync.mockRejectedValue(new Error('boom'));
    const screen = render(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    await pickPdf(screen);
    await waitFor(() =>
      expect(screen.getByDisplayValue('Influenza')).toBeTruthy()
    );
    fireEvent.press(screen.getByText('Save 1 immunization'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text1: expect.stringContaining('Check your immunizations list'),
        })
      )
    );
    expect(Toast.show).not.toHaveBeenCalledWith(
      expect.objectContaining({
        text1: expect.stringContaining('Nothing was saved'),
      })
    );
    expect(goBack).not.toHaveBeenCalled();
  });

  it('shows why a file could not be opened', async () => {
    jest.mocked(pickLabReportPdf).mockResolvedValue({ status: 'too_large' });
    const screen = render(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    fireEvent.press(screen.getByText('Choose a PDF'));
    await waitFor(() =>
      expect(
        screen.getByText('That PDF is too large to read (limit 14 MB).')
      ).toBeTruthy()
    );
    expect(scanAsync).not.toHaveBeenCalled();
  });

  it('saves a corrected name and date', async () => {
    scanAsync.mockResolvedValue({ records: [record()] });
    importAsync.mockResolvedValue({ created: 1 });
    const screen = render(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    await pickPdf(screen);
    fireEvent.changeText(
      await screen.findByLabelText('Vaccine name for Influenza'),
      ' Vaxigrip '
    );
    fireEvent.press(screen.getByLabelText('Date given for Influenza'));
    act(() =>
      screen
        .UNSAFE_getByType('CalendarSheet' as never)
        .props.onSelectDate('2025-10-07')
    );
    // The year is shown: a misread one is what the review has to reveal.
    expect(screen.getByText('Oct 7, 2025')).toBeTruthy();
    fireEvent.press(screen.getByText('Save 1 immunization'));
    await waitFor(() => expect(importAsync).toHaveBeenCalled());
    expect(importAsync.mock.calls[0][0].records[0]).toMatchObject({
      vaccine_name: 'Vaxigrip',
      administered_on: '2025-10-07',
    });
  });

  it('keeps the review as it was sent while it saves', async () => {
    scanAsync.mockResolvedValue({ records: [record()] });
    const screen = render(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    await pickPdf(screen);
    // The calendar is open for this row when the save starts.
    fireEvent.press(await screen.findByLabelText('Date given for Influenza'));
    jest.mocked(useImportImmunizations).mockReturnValue({
      mutateAsync: importAsync,
      isPending: true,
    } as never);
    screen.rerender(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    expect(
      screen.getByLabelText('Vaccine name for Influenza').props.editable
    ).toBe(false);
    expect(screen.getByLabelText('Date given for Influenza')).toBeDisabled();
    expect(screen.getByLabelText('Include Influenza').props.disabled).toBe(
      true
    );
    act(() =>
      screen
        .UNSAFE_getByType('CalendarSheet' as never)
        .props.onSelectDate('2025-10-07')
    );
    expect(screen.getByText('Oct 1, 2026')).toBeTruthy();
    expect(screen.getByText('Choose a different record')).toBeDisabled();
  });

  it('starts marked vaccines off, says why, and asks for a missing date', async () => {
    scanAsync.mockResolvedValue({
      records: [
        record({ review_reasons: ['hard_to_read', 'out_of_order'] }),
        record({ vaccine_name: 'Tdap', administered_on: null }),
      ],
    });
    const screen = render(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    await pickPdf(screen);
    expect(await screen.findByText(/^Hard to read/)).toBeTruthy();
    expect(screen.getByText(/out of order/)).toBeTruthy();
    expect(screen.getByText('No date could be read.')).toBeTruthy();
    expect(screen.getByText('Save 0 immunizations')).toBeTruthy();

    fireEvent(screen.getByLabelText('Include Tdap'), 'valueChange', true);
    expect(screen.getByText('Enter the date it was given.')).toBeTruthy();
    fireEvent.press(screen.getByText('Save 1 immunization'));
    expect(importAsync).not.toHaveBeenCalled();
  });

  it('says when only the text of the PDF was read', async () => {
    scanAsync.mockResolvedValue({ records: [record()] });
    jest.mocked(useScanImmunizations).mockReturnValue({
      mutateAsync: scanAsync,
      data: { records: [], text_only: true },
    } as never);
    const screen = render(
      <ImmunizationImportScreen navigation={navigation} route={route} />
    );
    await pickPdf(screen);
    expect(await screen.findByText(/Only the text of this PDF/)).toBeTruthy();
  });
});
