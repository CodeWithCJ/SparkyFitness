import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import { EditFastDialog } from '@/pages/Fasting/EditFastDialog';
import EndFastDialog from '@/pages/Fasting/EndFastDialog';
import type { FastingLog } from '@/types/fasting';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) =>
      typeof fallback === 'string' ? fallback : key,
  }),
  Trans: ({ defaults }: { defaults?: string }) => <span>{defaults}</span>,
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ timeFormat: 'HH:mm' }),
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
  outcome: 'ended_early',
  end_reason: 'hunger',
  secondary_reasons: ['social'],
  difficulty: 7,
  notes: 'Dinner out',
};

const openOutcomeSection = () =>
  fireEvent.click(screen.getByRole('button', { name: /How did it go/ }));

describe('EditFastDialog', () => {
  it('shows the stored outcome and saves a changed one with the edit', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(
      <EditFastDialog
        isOpen
        onClose={jest.fn()}
        fast={completedFast}
        onSave={onSave}
      />
    );

    // A fast that already has answers opens the section.
    expect(screen.getByRole('button', { name: 'Ended early' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Completed as planned' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const { id, updates } = onSave.mock.calls[0][0];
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

  it('clears an answer with null when it is taken back', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(
      <EditFastDialog
        isOpen
        onClose={jest.fn()}
        fast={completedFast}
        onSave={onSave}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ended early' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear rating' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0].updates).toEqual(
      expect.objectContaining({ outcome: null, difficulty: null })
    );
  });

  it('leaves outcome fields out when editing a fast that is still running', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    render(
      <EditFastDialog
        isOpen
        onClose={jest.fn()}
        fast={{
          ...completedFast,
          status: 'ACTIVE',
          end_time: null,
          target_end_time: '2026-12-02T12:00:00.000Z',
        }}
        onSave={onSave}
      />
    );

    expect(
      screen.queryByRole('button', { name: /How did it go/ })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0].updates).not.toHaveProperty('outcome');
  });

  describe('adding a past fast', () => {
    it('creates a fast from the prefilled times and the chosen answers', async () => {
      const onCreate = jest.fn().mockResolvedValue(undefined);
      const onClose = jest.fn();
      render(
        <EditFastDialog
          mode="create"
          isOpen
          onClose={onClose}
          fast={null}
          onSave={jest.fn()}
          onCreate={onCreate}
        />
      );

      expect(screen.getByText('Add a past fast')).toBeInTheDocument();
      openOutcomeSection();
      fireEvent.click(screen.getByRole('button', { name: 'Ended early' }));
      fireEvent.click(screen.getByRole('button', { name: 'Add fast' }));

      await waitFor(() => expect(onCreate).toHaveBeenCalled());
      const call = onCreate.mock.calls[0][0];
      expect(call.endTime.getTime()).toBeGreaterThan(call.startTime.getTime());
      expect(call.fastingType).toBe('16:8 Leangains');
      expect(call.outcome).toEqual(
        expect.objectContaining({ outcome: 'ended_early' })
      );
      expect(onClose).toHaveBeenCalled();
    });

    it('sends no outcome when none was answered', async () => {
      const onCreate = jest.fn().mockResolvedValue(undefined);
      render(
        <EditFastDialog
          mode="create"
          isOpen
          onClose={jest.fn()}
          fast={null}
          onSave={jest.fn()}
          onCreate={onCreate}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Add fast' }));
      await waitFor(() => expect(onCreate).toHaveBeenCalled());
      expect(onCreate.mock.calls[0][0].outcome).toBeUndefined();
    });

    it('shows the server message and stays open when the fast overlaps another', async () => {
      const onClose = jest.fn();
      const onCreate = jest
        .fn()
        .mockRejectedValue(
          new Error('This fast overlaps another fast you already have.')
        );
      render(
        <EditFastDialog
          mode="create"
          isOpen
          onClose={onClose}
          fast={null}
          onSave={jest.fn()}
          onCreate={onCreate}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Add fast' }));

      expect(await screen.findByText(/overlaps another fast/)).toBeVisible();
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});

describe('EndFastDialog', () => {
  const baseProps = {
    isOpen: true,
    onClose: jest.fn(),
    durationFormatted: '16h 0m',
    initialStartISO: '2026-12-01T20:00:00.000Z',
    initialEndISO: '2026-12-02T12:00:00.000Z',
  };

  it('ends a fast with no outcome when nothing was answered', () => {
    const onEnd = jest.fn();
    render(<EndFastDialog {...baseProps} onEnd={onEnd} />);

    fireEvent.click(screen.getByRole('button', { name: 'End Fast' }));

    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0][4]).toBeUndefined();
  });

  it('sends the answers chosen while ending the fast', () => {
    const onEnd = jest.fn();
    render(<EndFastDialog {...baseProps} onEnd={onEnd} />);

    openOutcomeSection();
    fireEvent.click(screen.getByRole('button', { name: 'Ended early' }));
    fireEvent.click(screen.getByRole('button', { name: 'End Fast' }));

    expect(onEnd.mock.calls[0][4]).toEqual({
      outcome: 'ended_early',
      end_reason: null,
      secondary_reasons: null,
      difficulty: null,
      notes: null,
    });
  });

  it.each([
    ['the ended fast leaving', null, 1],
    ['a different fast arriving', '2026-12-02T13:00:00.000Z', 0],
  ])(
    'handles %s while the end is pending',
    async (_name, nextStart, closes) => {
      let finish: () => void = () => {};
      const onEnd = jest.fn(
        () => new Promise<void>((resolve) => (finish = resolve))
      );
      const onClose = jest.fn();
      const props = { ...baseProps, onEnd, onClose };
      const { rerender } = render(<EndFastDialog {...props} />);

      fireEvent.click(screen.getByRole('button', { name: 'End Fast' }));
      rerender(<EndFastDialog {...props} initialStartISO={nextStart} />);
      await act(async () => finish());

      expect(onClose).toHaveBeenCalledTimes(closes);
    }
  );
});
