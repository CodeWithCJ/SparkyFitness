import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import ReportSheet from '../../src/components/social/ReportSheet';

const mockReport = jest.fn(() => Promise.resolve());
jest.mock('../../src/services/api/socialApi', () => ({
  reportSocial: (...args: unknown[]) => mockReport(...(args as [])),
}));
jest.mock('../../src/hooks/useSocial', () => ({
  useSocialMutation: (mutate: (input: unknown) => unknown) => ({ mutate }),
}));

describe('ReportSheet', () => {
  beforeEach(() => mockReport.mockClear());

  it('sends nothing until a reason is chosen', async () => {
    const onClose = jest.fn();
    render(<ReportSheet target={{ comment_id: 'c-1' }} onClose={onClose} />);
    expect(mockReport).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByText('Harassment or bullying'));
    });

    expect(mockReport).toHaveBeenCalledWith({
      comment_id: 'c-1',
      reason: 'harassment',
    });
    expect(onClose).toHaveBeenCalled();
  });
});
