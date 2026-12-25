import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SeasonalLayer } from '@/components/seasonal/SeasonalLayer';

const mockState = {
  today: '2026-12-25',
  enabled: true,
  reducedMotion: false,
};

jest.mock('@/hooks/useUserToday', () => ({
  useUserToday: () => mockState.today,
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'user-1' }),
}));
jest.mock('@/hooks/Settings/useFeatureChoices', () => ({
  useFeatureChoicesQuery: () => ({ isPending: false }),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({ isShown: () => mockState.enabled }),
}));
jest.mock('@/hooks/usePrefersReducedMotion', () => ({
  usePrefersReducedMotion: () => mockState.reducedMotion,
}));

jest.mock('@/components/seasonal/YearInReviewAutoOpen', () => ({
  YearInReviewAutoOpen: () => <div data-testid="year-review-auto" />,
}));

const renderAt = (path = '/') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <SeasonalLayer />
    </MemoryRouter>
  );

describe('SeasonalLayer', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.assign(mockState, {
      today: '2026-12-25',
      enabled: true,
      reducedMotion: false,
    });
  });

  it('greets once, then keeps only the snow', () => {
    const first = renderAt();
    fireEvent.click(screen.getByRole('button'));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByTestId('seasonal-particles')).toBeInTheDocument();
    first.unmount();

    renderAt();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers Year in Review after the greeting around New Year only', () => {
    mockState.today = '2026-12-31';
    renderAt();
    expect(screen.queryByTestId('year-review-auto')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByTestId('year-review-auto')).toBeInTheDocument();
  });

  it('closes the greeting on its own', () => {
    jest.useFakeTimers();
    renderAt();
    act(() => {
      jest.advanceTimersByTime(4000);
    });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    jest.useRealTimers();
  });

  it('stops the effect 30 seconds after the greeting closes', () => {
    jest.useFakeTimers();
    renderAt();
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByTestId('seasonal-particles')).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(30_000);
    });
    expect(screen.queryByTestId('seasonal-particles')).not.toBeInTheDocument();
    jest.useRealTimers();
  });

  it.each([
    ['another day', { today: '2026-12-23' }, '/'],
    ['the feature off', { enabled: false }, '/'],
    ['a workout', {}, '/workout-playback'],
  ])('shows nothing on %s', (_name, change, path) => {
    Object.assign(mockState, change);
    const { container } = renderAt(path);
    expect(container).toBeEmptyDOMElement();
  });

  it('does not move anything with reduced motion', () => {
    mockState.reducedMotion = true;
    renderAt();
    expect(screen.queryByTestId('seasonal-particles')).not.toBeInTheDocument();
    expect(screen.getByRole('button')).toBeInTheDocument();
  });
});
