import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import ChartTitleRow from '../../../src/components/charts/ChartTitleRow';

describe('ChartTitleRow', () => {
  it('shows the title', () => {
    render(<ChartTitleRow title="Steps" />);

    expect(screen.getByText('Steps')).toBeTruthy();
  });

  it('shows no See More link when none is given', () => {
    render(<ChartTitleRow title="Steps" />);

    expect(screen.queryByText('See More')).toBeNull();
  });

  it('calls onSeeMore when the See More link is pressed', () => {
    const onSeeMore = jest.fn();
    render(<ChartTitleRow title="Sleep" onSeeMore={onSeeMore} />);

    fireEvent.press(screen.getByText('See More'));

    expect(onSeeMore).toHaveBeenCalledTimes(1);
  });
});
