import React from 'react';
import { Dimensions } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CorrelationCards from '../../../src/components/wellness/CorrelationCards';

jest.mock('../../../src/components/Icon', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="icon" /> };
});

const mockUseCycleCorrelations = jest.fn();
jest.mock('../../../src/hooks/useCycleInsights', () => ({
  useCycleCorrelations: () => mockUseCycleCorrelations(),
}));

function renderComponent() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <CorrelationCards />
    </QueryClientProvider>
  );
}

describe('CorrelationCards', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders empty state when no correlation data exists', () => {
    mockUseCycleCorrelations.mockReturnValue({
      correlations: { correlations: [], conditionFlags: [] },
      isLoading: false,
    });

    const { getByText } = renderComponent();
    expect(getByText('Correlations unlock with more data')).toBeTruthy();
  });

  it('renders correlations when data is present', () => {
    mockUseCycleCorrelations.mockReturnValue({
      correlations: {
        correlations: [
          {
            metric: 'energy',
            hasEnoughData: true,
            byPhase: [
              { phase: 'follicular', mean: 4.5, count: 5 },
              { phase: 'luteal', mean: 2.1, count: 5 },
            ],
            peakPhase: 'follicular',
            peakDelta: 2.4,
          },
        ],
        conditionFlags: [{ key: 'irregular_cycles' }],
      },
      isLoading: false,
    });

    const { getByText } = renderComponent();
    expect(getByText('Energy by cycle phase')).toBeTruthy();
    expect(getByText('Follicular')).toBeTruthy();
    expect(getByText('Luteal')).toBeTruthy();
  });

  it.each([
    [320, 256, 1, 'flex-row'],
    [320, 256, 1.15, 'flex-row'],
    [360, 296, 1.12, 'flex-row'],
    [360, 296, 3.2, 'flex-col'],
    [320, 256, 3.571, 'flex-col'],
    [1024, 656, 3.571, 'flex-col'],
    [1024, 256, 1.5, 'flex-col'],
    [1024, 656, 1.5, 'flex-row'],
  ] as const)(
    'fits phases in a %i dp window and %i dp row at %f text scale',
    (width, rowsWidth, fontScale, direction) => {
      jest
        .spyOn(Dimensions, 'get')
        .mockReturnValue({ width, height: 800, scale: 3, fontScale });
      mockUseCycleCorrelations.mockReturnValue({
        correlations: {
          correlations: [
            {
              metric: 'weight',
              hasEnoughData: true,
              byPhase: [{ phase: 'follicular', mean: 123.45, count: 5 }],
              peakPhase: 'follicular',
              peakDelta: 1.25,
            },
          ],
          conditionFlags: [],
        },
      });
      const { getByTestId, getByText } = renderComponent();
      expect(getByText('Weight by cycle phase').props.className).toContain(
        'flex-1'
      );
      expect(getByText(/\+1\.25 kg/)).toBeOnTheScreen();

      const rows = getByTestId('correlation-rows-weight');
      fireEvent(rows, 'layout', {
        nativeEvent: { layout: { width: rowsWidth } },
      });
      expect(rows.children).toMatchObject([
        { props: { className: expect.stringContaining(direction) } },
      ]);
      const phase = getByText('Follicular');
      const value = getByText('123.45 kg');
      if (direction === 'flex-col') {
        expect(phase.props.style?.width).toBeUndefined();
        expect(value.props.style?.width).toBeUndefined();
      } else {
        expect(phase.props.style.width).toBeGreaterThanOrEqual(80 * fontScale);
        expect(value.props.style.width).toBeGreaterThanOrEqual(56 * fontScale);
      }
    }
  );
});
