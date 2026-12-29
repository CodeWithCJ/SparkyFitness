import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import DashboardNutrientPicker from '../../src/components/DashboardNutrientPicker';
import { initializeI18n } from '../../src/localization/i18n';
import { useNutrientDisplayPreferences } from '../../src/hooks';
import { serverConfigsQueryKey } from '../../src/hooks/queryKeys';
import { updateNutrientDisplayPreference } from '../../src/services/api/preferencesApi';

jest.mock('../../src/hooks', () => ({
  useServerConnection: () => ({ isConnected: true }),
  useCustomNutrients: () => ({
    customNutrients: [{ id: '1', name: 'Choline', unit: 'mg' }],
    isLoading: false,
  }),
  useNutrientDisplayPreferences: jest.fn(),
}));
jest.mock('../../src/services/api/preferencesApi', () => ({
  updateNutrientDisplayPreference: jest.fn().mockResolvedValue({}),
}));

const SERVER = { id: 'server-1', url: 'https://sparky.test' };

const renderPicker = (visible: string[] | null, withServer = true) => {
  jest.mocked(useNutrientDisplayPreferences).mockReturnValue({
    preferences: visible
      ? [
          {
            view_group: 'summary',
            platform: 'mobile',
            visible_nutrients: visible,
          },
        ]
      : [],
    isLoading: false,
  } as unknown as ReturnType<typeof useNutrientDisplayPreferences>);
  // A mutation's garbage-collection timer would hold the test run open.
  const client = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity } },
  });
  if (withServer) {
    client.setQueryData(serverConfigsQueryKey, { activeConfig: SERVER });
  }
  render(
    <QueryClientProvider client={client}>
      <DashboardNutrientPicker />
    </QueryClientProvider>
  );
};

const nutrientSwitch = (key: string) =>
  screen.getByTestId(`dashboard-nutrient-switch-${key}`);

describe('DashboardNutrientPicker', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });
  beforeEach(() => jest.clearAllMocks());

  it('lists built-in nutrients, salt after sodium, and custom ones', () => {
    renderPicker(['calories', 'protein']);
    const keys = screen
      .getAllByTestId(/^dashboard-nutrient-switch-/)
      .map((node) => String(node.props.testID).split('switch-')[1]);
    expect(keys[keys.indexOf('sodium') + 1]).toBe('salt_g');
    expect(keys).toEqual(
      expect.arrayContaining(['protein', 'sugars', 'potassium', 'Choline'])
    );
    expect(keys).not.toContain('calories');
    expect(keys).not.toContain('glycemic_index');
    expect(nutrientSwitch('protein').props.value).toBe(true);
    expect(nutrientSwitch('salt_g').props.value).toBe(false);
  });

  it('adds a picked nutrient to the end and keeps the rest of the list', async () => {
    renderPicker(['calories', 'protein']);
    fireEvent(nutrientSwitch('salt_g'), 'valueChange', true);
    await waitFor(() =>
      expect(updateNutrientDisplayPreference).toHaveBeenCalledWith(
        'summary',
        'mobile',
        ['calories', 'protein', 'salt_g'],
        SERVER
      )
    );
  });

  it('builds a second press on the first, before the screen has redrawn', async () => {
    renderPicker(['calories', 'protein']);
    fireEvent(nutrientSwitch('sodium'), 'valueChange', true);
    fireEvent(nutrientSwitch('salt_g'), 'valueChange', true);
    await waitFor(() =>
      expect(updateNutrientDisplayPreference).toHaveBeenCalledTimes(2)
    );
    expect(
      jest.mocked(updateNutrientDisplayPreference).mock.calls[1]?.[2]
    ).toEqual(['calories', 'protein', 'sodium', 'salt_g']);
  });

  it('saves nothing when the server on screen is not known', () => {
    renderPicker(['calories', 'protein'], false);
    fireEvent(nutrientSwitch('salt_g'), 'valueChange', true);
    expect(updateNutrientDisplayPreference).not.toHaveBeenCalled();
  });

  it('offers no switches while the saved list is unknown', () => {
    renderPicker(null);
    expect(screen.queryAllByTestId(/^dashboard-nutrient-switch-/)).toHaveLength(
      0
    );
    expect(screen.getByText(/could not be loaded/)).toBeTruthy();
  });
});
