import React, { createRef } from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import FastingEditSheet, {
  type FastingEditSheetRef,
} from '../../src/components/FastingEditSheet';
import {
  MINUTE_MID_OFFSET,
  TIME_WHEEL_ITEM_HEIGHT,
} from '../../src/components/TimeWheel';
import { initializeI18n } from '../../src/localization/i18n';
import type { FastingLog } from '../../src/types/fasting';

const mockAddMutate = jest.fn();
const mockUpdateMutate = jest.fn();
const mockToastShow = jest.fn();

jest.mock('../../src/hooks/useFasting', () => ({
  useAddManualFast: () => ({
    mutate: (...args: unknown[]) => mockAddMutate(...args),
    isPending: false,
  }),
  useUpdateFast: () => ({
    mutate: (...args: unknown[]) => mockUpdateMutate(...args),
    isPending: false,
  }),
  useDeleteFast: () => ({ mutate: jest.fn(), isPending: false }),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { time_format: 'HH:mm' } }),
}));

jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: (...args: unknown[]) => mockToastShow(...args) },
}));

const completedFast: FastingLog = {
  id: 'fast-1',
  user_id: 'u1',
  start_time: '2026-12-01T20:00:00.000Z',
  end_time: '2026-12-02T12:00:00.000Z',
  target_end_time: null,
  duration_minutes: 960,
  fasting_type: '16:8 Leangains',
  status: 'COMPLETED',
  created_at: null,
  updated_at: null,
  outcome: 'ended_early',
  end_reason: 'hunger',
  secondary_reasons: ['social'],
  difficulty: 7,
  notes: 'Dinner out',
};

function renderSheet() {
  const ref = createRef<FastingEditSheetRef>();
  const screen = render(<FastingEditSheet ref={ref} />);
  return { ref, screen };
}

describe('FastingEditSheet', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('adding a past fast', () => {
    it('adds a fast with no outcome when nothing was answered', () => {
      const { ref, screen } = renderSheet();
      act(() => ref.current?.presentCreate());

      expect(screen.getByText('Add a past fast')).toBeTruthy();
      fireEvent.press(screen.getByText('Add fast'));

      expect(mockAddMutate).toHaveBeenCalledTimes(1);
      const params = mockAddMutate.mock.calls[0][0];
      expect(new Date(params.endTime).getTime()).toBeGreaterThan(
        new Date(params.startTime).getTime()
      );
      expect(params.outcome).toBeUndefined();
      expect(mockUpdateMutate).not.toHaveBeenCalled();
    });

    it('sends the answers chosen in the how-did-it-go section', () => {
      const { ref, screen } = renderSheet();
      act(() => ref.current?.presentCreate());

      fireEvent.press(screen.getByText(/How did it go/));
      fireEvent.press(screen.getByText('Ended early'));
      fireEvent.press(screen.getAllByText('Hunger')[0]);
      fireEvent.press(screen.getByLabelText('Difficulty 7'));
      fireEvent.press(screen.getByText('Add fast'));

      expect(mockAddMutate.mock.calls[0][0].outcome).toEqual({
        outcome: 'ended_early',
        end_reason: 'hunger',
        secondary_reasons: null,
        difficulty: 7,
        notes: null,
      });
    });

    it('says so when the fast overlaps another one', () => {
      const { ref, screen } = renderSheet();
      act(() => ref.current?.presentCreate());
      mockAddMutate.mockImplementationOnce(
        (_params: unknown, opts: { onError: (e: Error) => void }) =>
          opts.onError(new Error('409 This fast overlaps another fast'))
      );

      fireEvent.press(screen.getByText('Add fast'));

      expect(mockToastShow).toHaveBeenCalledWith(
        expect.objectContaining({ text1: 'This overlaps another fast' })
      );
    });

    it('has no delete action', () => {
      const { ref, screen } = renderSheet();
      act(() => ref.current?.presentCreate());

      expect(screen.queryByText('Delete fast')).toBeNull();
    });
  });

  describe('editing a completed fast', () => {
    it('opens with the saved answers and saves a changed one with the times', () => {
      const { ref, screen } = renderSheet();
      act(() => ref.current?.present(completedFast));

      // The saved answers open the section.
      const early = screen.getByText('Ended early');
      expect(early).toBeTruthy();
      fireEvent.press(screen.getByText('Completed as planned'));
      fireEvent.press(screen.getByText('Save changes'));

      const { id, updates } = mockUpdateMutate.mock.calls[0][0];
      expect(id).toBe('fast-1');
      expect(updates).toEqual(
        expect.objectContaining({
          outcome: 'completed',
          end_reason: 'hunger',
          secondary_reasons: ['social'],
          difficulty: 7,
          notes: 'Dinner out',
        })
      );
    });

    it('clears an answer with null when it is taken back', () => {
      const { ref, screen } = renderSheet();
      act(() => ref.current?.present(completedFast));

      fireEvent.press(screen.getByText('Ended early'));
      fireEvent.press(screen.getByLabelText('Difficulty 7'));
      fireEvent.press(screen.getByText('Save changes'));

      expect(mockUpdateMutate.mock.calls[0][0].updates).toEqual(
        expect.objectContaining({ outcome: null, difficulty: null })
      );
    });

    it('leaves outcome fields out for a fast that is still running', () => {
      const { ref, screen } = renderSheet();
      act(() =>
        ref.current?.present({
          ...completedFast,
          status: 'ACTIVE',
          end_time: null,
        })
      );

      expect(screen.queryByText(/How did it go/)).toBeNull();
      fireEvent.press(screen.getByText('Save changes'));
      expect(mockUpdateMutate.mock.calls[0][0].updates).not.toHaveProperty(
        'outcome'
      );
    });

    it('wraps minutes on the inline TimeWheel and preserves chosen time across calendar day taps', () => {
      const { ref, screen } = renderSheet();
      act(() => ref.current?.present(completedFast));

      // Open the Start picker.
      fireEvent.press(screen.getByText('Started'));

      const initialStart = new Date(completedFast.start_time);
      const expectedHour = initialStart.getHours();

      // Scroll minutes upward from :00 (index 300) to :59 (index 299).
      act(() => {
        fireEvent(
          screen.getByTestId('time-wheel-minutes-list'),
          'momentumScrollEnd',
          {
            nativeEvent: {
              contentOffset: {
                y: (MINUTE_MID_OFFSET - 1) * TIME_WHEEL_ITEM_HEIGHT,
              },
            },
          }
        );
      });

      // Tap a different calendar day — the chosen :59 minute and hour must survive.
      act(() => {
        screen.getByTestId('date-picker').props.onChange({
          date: new Date(2026, 10, 30, 0, 0, 0),
        });
      });

      fireEvent.press(screen.getByText('Save changes'));

      const { updates } = mockUpdateMutate.mock.calls[0][0];
      const savedStart = new Date(updates.start_time);
      expect(savedStart.getFullYear()).toBe(2026);
      expect(savedStart.getMonth()).toBe(10);
      expect(savedStart.getDate()).toBe(30);
      expect(savedStart.getHours()).toBe(expectedHour);
      expect(savedStart.getMinutes()).toBe(59);
    });

    it('preserves a calendar tap when a pending TimeWheel change fires in the same batch', () => {
      const { ref, screen } = renderSheet();
      act(() => ref.current?.present(completedFast));

      fireEvent.press(screen.getByText('Started'));

      const initialStart = new Date(completedFast.start_time);
      const expectedHour = initialStart.getHours();

      act(() => {
        screen.getByTestId('date-picker').props.onChange({
          date: new Date(2026, 10, 29, 0, 0, 0),
        });
        fireEvent(
          screen.getByTestId('time-wheel-minutes-list'),
          'momentumScrollEnd',
          {
            nativeEvent: {
              contentOffset: {
                y: (MINUTE_MID_OFFSET + 45) * TIME_WHEEL_ITEM_HEIGHT,
              },
            },
          }
        );
      });

      fireEvent.press(screen.getByText('Save changes'));

      const { updates } = mockUpdateMutate.mock.calls[0][0];
      const savedStart = new Date(updates.start_time);
      expect(savedStart.getFullYear()).toBe(2026);
      expect(savedStart.getMonth()).toBe(10);
      expect(savedStart.getDate()).toBe(29);
      expect(savedStart.getHours()).toBe(expectedHour);
      expect(savedStart.getMinutes()).toBe(45);
    });
  });
});
