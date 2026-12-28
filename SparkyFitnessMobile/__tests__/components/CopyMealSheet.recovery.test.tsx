import { createRef } from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { copyTimeStorageKey } from '@workspace/shared';
import CopyMealSheet, {
  type CopyMealSheetRef,
} from '../../src/components/CopyMealSheet';
import { initializeI18n } from '../../src/localization/i18n';
import { getSavedActiveServerConfigId } from '../../src/services/storage';
import { getTodayDate } from '../../src/utils/dateUtils';
import {
  createQueryWrapper,
  createTestQueryClient,
} from '../hooks/queryTestUtils';

jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/services/storage', () => ({
  getAllServerConfigs: async () => [],
  getActiveServerConfig: async () => null,
  getSavedActiveServerConfigId: jest.fn(),
}));
jest.mock('../../src/hooks/useMealTypes', () => {
  const mealTypes = [{ id: 'breakfast-id', name: 'Breakfast', user_id: null }];
  return { useMealTypes: () => ({ mealTypes, allMealTypes: mealTypes }) };
});
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { first_day_of_week: 0 } }),
}));

beforeAll(async () => {
  await initializeI18n('en');
});

it.each(['server config', 'preference'])(
  'retries a failed %s read and applies the saved choice without reopening the sheet',
  async (failure) => {
    const config = jest.mocked(getSavedActiveServerConfigId);
    config.mockReset().mockResolvedValue('server-1');
    const error = new Error('storage unavailable');
    if (failure === 'server config') {
      config.mockRejectedValueOnce(error);
    } else {
      jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(error);
    }
    await AsyncStorage.setItem(copyTimeStorageKey('date', 'server-1'), 'true');
    const onCopy = jest.fn();
    const ref = createRef<CopyMealSheetRef>();
    const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />, {
      wrapper: createQueryWrapper(
        createTestQueryClient({ queries: { retry: false, gcTime: Infinity } })
      ),
    });
    act(() =>
      ref.current?.present(getTodayDate(), 'breakfast-id', 'Breakfast')
    );
    fireEvent.press(view.getByTestId('copy-meal-quick-tomorrow'));
    expect(
      await view.findByText('Could not load your saved copy preference.')
    ).toBeTruthy();
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy).not.toHaveBeenCalled();
    fireEvent.press(view.getByText('Retry'));
    await view.findByLabelText('Set eaten time to the current time of day');
    expect(view.queryByText('Retry')).toBeNull();
    expect(config).toHaveBeenCalledTimes(failure === 'server config' ? 2 : 1);
    expect(onCopy).not.toHaveBeenCalled();
    fireEvent.press(view.getByLabelText('Copy'));
    expect(onCopy.mock.calls[0][0].useCurrentTime).toBe(true);
  },
  20000
);
