import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import StretchNowButton from '../../src/components/StretchNowButton';
import { useRunnerRoutines } from '../../src/hooks/useRunnerRoutines';

const mockStart = jest.fn();
jest.mock('../../src/hooks/useRunnerRoutines', () => ({
  useRunnerRoutines: jest.fn(),
  useStartRunnerRoutine: () => ({ startRoutine: mockStart, isStarting: false }),
}));

const added = (presetId: number | null) =>
  (useRunnerRoutines as jest.Mock).mockReturnValue({
    data: { routines: [{ id: 'after_run', presetId }] },
  });

const renderButton = () =>
  render(<StretchNowButton navigation={{ navigate: jest.fn() } as never} />);

describe('StretchNowButton', () => {
  it('is not offered until the routine was added', () => {
    added(null);
    renderButton();
    expect(screen.queryByText(/Stretch now/)).toBeNull();
  });

  it('starts the added routine', () => {
    added(7);
    renderButton();
    fireEvent.press(screen.getByText('Stretch now · 8 min'));
    expect(mockStart).toHaveBeenCalledWith(7);
  });
});
