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
jest.mock('../../src/hooks/useMealTypes', () => ({
  useMealTypes: () => ({
    mealTypes: [{ id: 'breakfast-id', name: 'Breakfast', user_id: null }],
  }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { first_day_of_week: 0 } }),
}));

beforeAll(async () => {
  await initializeI18n('en');
});

it('retries a failed server config read and applies the saved choice without reopening the sheet', async () => {
  jest
    .mocked(getSavedActiveServerConfigId)
    .mockRejectedValueOnce(new Error('storage unavailable'))
    .mockResolvedValue('server-1');
  await AsyncStorage.setItem(copyTimeStorageKey('date', 'server-1'), 'true');
  const onCopy = jest.fn();
  const ref = createRef<CopyMealSheetRef>();
  const view = render(<CopyMealSheet ref={ref} onCopy={onCopy} />, {
    wrapper: createQueryWrapper(
      createTestQueryClient({ queries: { retry: false, gcTime: Infinity } })
    ),
  });
  act(() => ref.current?.present(getTodayDate(), 'breakfast-id', 'Breakfast'));
  fireEvent.press(view.getByTestId('copy-meal-quick-tomorrow'));
  expect(
    await view.findByText('Could not load your saved copy preference.')
  ).toBeTruthy();
  fireEvent.press(view.getByLabelText('Copy'));
  expect(onCopy).not.toHaveBeenCalled();
  fireEvent.press(view.getByText('Retry'));
  await view.findByLabelText('Set eaten time to the current time of day');
  expect(view.queryByText('Retry')).toBeNull();
  expect(onCopy).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('Copy'));
  expect(onCopy.mock.calls[0][0].useCurrentTime).toBe(true);
}, 20000);
