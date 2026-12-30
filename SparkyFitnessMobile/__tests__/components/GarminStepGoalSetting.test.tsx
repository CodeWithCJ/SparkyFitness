import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GarminStepGoalSetting from '../../src/components/GarminStepGoalSetting';
import { fetchGarminConnected } from '../../src/services/api/garminApi';
import { updatePreferences } from '../../src/services/api/preferencesApi';

let mockSaved: boolean | undefined;
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { use_garmin_step_goal: mockSaved } }),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/services/api/garminApi');
jest.mock('../../src/services/api/preferencesApi');

const LABEL = "Use Garmin's daily step goal";
const mockConnected = jest.mocked(fetchGarminConnected);
const mockUpdate = jest.mocked(updatePreferences);

const renderSetting = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: 0 }, mutations: { gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <GarminStepGoalSetting />
    </QueryClientProvider>
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSaved = false;
  mockConnected.mockResolvedValue(true);
  mockUpdate.mockResolvedValue({} as never);
});

it('saves the choice', async () => {
  const { findByLabelText } = renderSetting();
  fireEvent(await findByLabelText(LABEL), 'valueChange', true);
  await waitFor(() =>
    expect(mockUpdate).toHaveBeenCalledWith({ use_garmin_step_goal: true })
  );
});

it('is hidden without a Garmin connection', async () => {
  mockConnected.mockResolvedValue(false);
  const { queryByLabelText } = renderSetting();
  await waitFor(() => expect(mockConnected).toHaveBeenCalled());
  // Let the "not connected" answer land before checking the switch is absent.
  await act(async () => {
    await mockConnected.mock.results[0]?.value;
  });
  expect(queryByLabelText(LABEL)).toBeNull();
});

it('shows the switch when the connection answer is yes', async () => {
  const { findByLabelText } = renderSetting();
  expect(await findByLabelText(LABEL)).toBeTruthy();
});

it('is hidden on a server without the setting', () => {
  mockSaved = undefined;
  const { queryByLabelText } = renderSetting();
  expect(queryByLabelText(LABEL)).toBeNull();
  expect(mockConnected).not.toHaveBeenCalled();
});
