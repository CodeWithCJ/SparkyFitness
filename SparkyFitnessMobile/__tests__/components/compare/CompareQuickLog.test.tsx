import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import CompareQuickLog from '../../../src/components/compare/CompareQuickLog';
import { initializeI18n } from '../../../src/localization/i18n';
import { createCustomCategory } from '../../../src/services/api/measurementsApi';

const mockTick = jest.fn();
let mockFeatureOn = true;

jest.mock('../../../src/services/api/measurementsApi', () => ({
  createCustomCategory: jest.fn(() => Promise.resolve({ id: 'new' })),
}));
jest.mock('../../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => mockFeatureOn }),
}));
jest.mock('../../../src/hooks/useTodayOnFocus', () => ({
  useTodayOnFocus: () => '2026-10-20',
}));
jest.mock('../../../src/hooks/useRoutines', () => ({
  useRoutinesForDay: () => ({
    data: {
      date: '2026-10-20',
      routines: [
        {
          id: 'r1',
          name: 'Late meal',
          display_name: 'Late meal',
          due: true,
          done: null,
        },
      ],
    },
  }),
  useSetRoutineDone: () => ({ mutate: mockTick }),
}));

const renderLog = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CompareQuickLog />
    </QueryClientProvider>
  );

beforeAll(async () => {
  await initializeI18n();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockFeatureOn = true;
});

describe('CompareQuickLog', () => {
  it('logs a no for today and a yes for yesterday', () => {
    renderLog();

    fireEvent.press(screen.getByLabelText('Late meal: No'));
    expect(mockTick).toHaveBeenLastCalledWith({
      routineId: 'r1',
      date: '2026-10-20',
      done: false,
    });

    fireEvent.press(screen.getByText('Yesterday'));
    fireEvent.press(screen.getByLabelText('Late meal: Yes'));
    expect(mockTick).toHaveBeenLastCalledWith({
      routineId: 'r1',
      date: '2026-10-19',
      done: true,
    });
  });

  it('starts tracking a suggestion as a daily routine', async () => {
    renderLog();
    expect(screen.queryByText('+ Late meal')).toBeNull();

    fireEvent.press(screen.getByText('+ Nap'));

    await screen.findByTestId('compare-quick-log');
    expect(createCustomCategory).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Nap', is_routine: true })
    );
  });

  it('is left out while routines are off', () => {
    mockFeatureOn = false;
    renderLog();
    expect(screen.queryByTestId('compare-quick-log')).toBeNull();
  });
});
