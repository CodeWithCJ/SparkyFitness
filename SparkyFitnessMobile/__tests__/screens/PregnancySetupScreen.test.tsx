import React from 'react';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import PregnancySetupScreen from '../../src/screens/PregnancySetupScreen';
import { queryProviderForPreferences } from './helpers/preferencesQueryTestUtil';
import { getTodayDate, addDays } from '../../src/utils/dateUtils';

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="icon" /> };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

const mockCreateAsync = jest.fn().mockResolvedValue({ id: 'new-pregnancy' });
const mockUpdateAsync = jest.fn().mockResolvedValue({});
jest.mock('../../src/hooks/usePregnancy', () => ({
  usePregnancyMutations: () => ({
    createPregnancyAsync: mockCreateAsync,
    isCreating: false,
    updatePregnancyAsync: mockUpdateAsync,
    isUpdating: false,
  }),
}));

const mockUpdateSettings = jest.fn();
jest.mock('../../src/hooks/useCycleSettings', () => ({
  useCycleSettings: () => ({
    updateSettingsAsync: mockUpdateSettings,
    isUpdating: false,
  }),
}));

let mockAccount = 0;
jest.mock('../../src/offline/accountGeneration', () => ({
  accountGeneration: () => mockAccount,
}));

// useScreenHeader returns a React node; stub to null so the screen renders headless.
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));

const navigation = { goBack: jest.fn(), navigate: jest.fn() } as any;

function renderScreen(pregnancy?: any) {
  const route = { params: pregnancy ? { pregnancy } : undefined } as any;
  const { Wrapper } = queryProviderForPreferences({ first_day_of_week: 0 });
  return render(
    <Wrapper>
      <PregnancySetupScreen navigation={navigation} route={route} />
    </Wrapper>
  );
}

describe('PregnancySetupScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects an implausibly distant due date instead of saving', async () => {
    // Default basis is a manual due date; default date is today. Force a due
    // date past the 300-day plausibility window.
    const { getByText, UNSAFE_getByType } = renderScreen();
    // The date field renders formatDate(date); we can't easily open the calendar
    // sheet in tests, so drive the CalendarSheet's onSelectDate directly.
    const CalendarSheet = require('../../src/components/CalendarSheet').default;
    const sheet = UNSAFE_getByType(CalendarSheet);
    act(() => sheet.props.onSelectDate(addDays(getTodayDate(), 310)));

    fireEvent.press(getByText('Save'));

    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', text1: 'Check the dates' })
      );
    });
    expect(mockCreateAsync).not.toHaveBeenCalled();
  });

  it('creates a pregnancy for a valid future due date', async () => {
    const dueDate = addDays(getTodayDate(), 100);
    const { getByText, UNSAFE_getByType } = renderScreen();
    const CalendarSheet = require('../../src/components/CalendarSheet').default;
    const sheet = UNSAFE_getByType(CalendarSheet);
    act(() => sheet.props.onSelectDate(dueDate));

    fireEvent.press(getByText('Save'));

    await waitFor(() => {
      expect(mockCreateAsync).toHaveBeenCalledWith({
        body: expect.objectContaining({
          due_date_basis: 'manual',
          due_date: dueDate,
          status: 'active',
        }),
      });
    });
    expect(mockUpdateAsync).not.toHaveBeenCalled();
  });

  it('updates (not creates) when editing an existing pregnancy', async () => {
    const existing = {
      id: 'preg-1',
      due_date: addDays(getTodayDate(), 100),
      due_date_basis: 'lmp',
      lmp_date: addDays(getTodayDate(), -180),
      fetus_count: 1,
      status: 'active',
      notes: null,
    };
    const { getByText } = renderScreen(existing);

    fireEvent.press(getByText('Save'));

    await waitFor(() => {
      expect(mockUpdateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'preg-1' })
      );
    });
    expect(mockCreateAsync).not.toHaveBeenCalled();
  });

  it('does not retry under another account after a failed mode switch', async () => {
    mockUpdateSettings.mockRejectedValueOnce(new Error('offline'));
    const route = { params: { fromPositiveTest: true } } as any;
    const { Wrapper } = queryProviderForPreferences({ first_day_of_week: 0 });
    const { getByText } = render(
      <Wrapper>
        <PregnancySetupScreen navigation={navigation} route={route} />
      </Wrapper>
    );

    await act(async () => {
      fireEvent.press(getByText('Save'));
    });
    mockAccount += 1;
    await act(async () => {
      fireEvent.press(getByText('Save'));
    });

    expect(mockCreateAsync).toHaveBeenCalledTimes(1);
    expect(mockUpdateAsync).not.toHaveBeenCalled();
    expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('stops when the account changes while the create is pending', async () => {
    mockCreateAsync.mockImplementationOnce(async () => {
      mockAccount += 1;
      return { id: 'new-pregnancy' };
    });
    const route = { params: { fromPositiveTest: true } } as any;
    const { Wrapper } = queryProviderForPreferences({ first_day_of_week: 0 });
    const { getByText } = render(
      <Wrapper>
        <PregnancySetupScreen navigation={navigation} route={route} />
      </Wrapper>
    );

    await act(async () => {
      fireEvent.press(getByText('Save'));
    });

    expect(mockUpdateSettings).not.toHaveBeenCalled();
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ text1: 'The signed-in account changed' })
    );
    expect(Toast.show).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success' })
    );
  });

  it('reports no success when the account changes during the mode write', async () => {
    mockUpdateSettings.mockImplementationOnce(async () => {
      mockAccount += 1;
    });
    const route = { params: { fromPositiveTest: true } } as any;
    const { Wrapper } = queryProviderForPreferences({ first_day_of_week: 0 });
    const { getByText } = render(
      <Wrapper>
        <PregnancySetupScreen navigation={navigation} route={route} />
      </Wrapper>
    );

    await act(async () => {
      fireEvent.press(getByText('Save'));
    });

    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ text1: 'The signed-in account changed' })
    );
    expect(Toast.show).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success' })
    );
  });
});
