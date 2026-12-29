import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import CycleTestsSection from '../../../../src/components/wellness/ttc/CycleTestsSection';

const mockCreate = jest.fn();
const mockUpdate = jest.fn();
let mockTests: unknown[] = [];

jest.mock('../../../../src/hooks/useCycleTests', () => ({
  useCycleTests: () => ({ tests: mockTests }),
  useCycleTestMutations: () => ({
    createTestEntryAsync: mockCreate,
    updateTestEntryAsync: mockUpdate,
    deleteTestEntryAsync: jest.fn(),
    isCreating: false,
    isUpdating: false,
    isDeleting: false,
  }),
}));
jest.mock('../../../../src/hooks/useCycleHistory', () => ({
  useCycleHistory: () => ({ cycles: [{ start_date: '2026-03-01' }] }),
}));
jest.mock('../../../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({
    preferences: { timezone: 'UTC', time_format: 'HH:mm' },
  }),
}));

describe('CycleTestsSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTests = [];
    mockCreate.mockResolvedValue({ tc_ratio: 1.2 });
    mockUpdate.mockResolvedValue({ tc_ratio: 0.4 });
  });

  it('saves a test to the selected day', async () => {
    const screen = render(
      <CycleTestsSection
        date="2026-03-12"
        onPositivePregnancyTest={jest.fn()}
      />
    );
    // The first is the button; the sheet's title says the same.
    fireEvent.press(screen.getAllByText('Add test')[0]);
    fireEvent.press(screen.getByText('Peak'));
    fireEvent.changeText(screen.getByTestId('test-ratio'), '1,2');
    fireEvent.press(screen.getByText('Save'));

    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    const body = mockCreate.mock.calls[0][0];
    expect(body).toMatchObject({
      entry_date: '2026-03-12',
      test_type: 'opk',
      result: 'peak',
      tc_ratio: 1.2,
    });
    expect(body.tested_at.startsWith('2026-03-12T')).toBe(true);
  });

  it('keeps the recorded time when an entry is edited', async () => {
    mockTests = [
      {
        id: 'entry-1',
        user_id: 'u',
        entry_date: '2026-03-12',
        tested_at: '2026-03-12T07:40:00.000Z',
        test_type: 'opk',
        result: 'low',
        tc_ratio: 0.4,
      },
    ];
    const screen = render(
      <CycleTestsSection
        date="2026-03-12"
        onPositivePregnancyTest={jest.fn()}
      />
    );
    fireEvent.press(screen.getByText('07:40'));
    fireEvent.press(screen.getByText('Invalid'));
    fireEvent.press(screen.getByText('Save'));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith({
        id: 'entry-1',
        body: expect.objectContaining({
          tested_at: '2026-03-12T07:40:00.000Z',
          result: 'invalid',
        }),
      })
    );
  });
});
