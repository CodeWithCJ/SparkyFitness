import { Dimensions } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import CalorieRingCard from '../../src/components/CalorieRingCard';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/components/ProgressRing', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ size }: { size: number }) => (
      <View
        testID="calorie-progress-ring"
        style={{ width: size, height: size }}
      />
    ),
  };
});

jest.mock('../../src/hooks/useEnergyUnit', () => ({
  useEnergyUnit: () => 'kJ',
}));

beforeAll(async () => {
  await initializeI18n('en');
});

afterEach(() => {
  jest.restoreAllMocks();
});

it.each([
  ['default text', 402, 370, 1, 160],
  ['default text on a compact phone', 360, 328, 1, 160],
  ['maximum iOS text', 402, 370, 3.571, 60],
  ['larger text on a compact phone', 360, 328, 1.235, 60],
  ['a narrow card within a wide window', 1024, 320, 1, 60],
])(
  'renders the energy summary with %s',
  (_, width, cardWidth, fontScale, size) => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({
      width,
      height: 874,
      scale: 3,
      fontScale,
    });

    render(
      <CalorieRingCard
        caloriesConsumed={1000}
        caloriesBurned={25}
        calorieGoal={2000}
        remainingCalories={1025}
        progressPercent={0.5}
      />
    );

    fireEvent(screen.getByTestId('calorie-ring-card'), 'layout', {
      nativeEvent: { layout: { width: cardWidth } },
    });
    expect(screen.getByTestId('calorie-progress-ring')).toHaveStyle({
      width: size,
    });
    expect(screen.getByText('Consumed')).toBeOnTheScreen();
    expect(screen.getByText('Burned')).toBeOnTheScreen();

    const card = screen.toJSON();
    const layout = Array.isArray(card) ? undefined : card?.children?.[0];
    const stacked = size === 60;
    const sections = typeof layout === 'object' ? layout.children : undefined;
    expect(layout).toMatchObject({
      props: {
        className: stacked
          ? expect.not.stringMatching(/\bflex-row\b/)
          : expect.stringMatching(/\bflex-row\b/),
      },
    });
    const ringSection = expect.stringContaining('calorie-progress-ring');
    const consumedSection = expect.stringContaining('"Consumed"');
    const burnedSection = expect.stringContaining('"Burned"');

    expect(sections?.map((section) => JSON.stringify(section))).toEqual(
      stacked
        ? [ringSection, consumedSection, burnedSection]
        : [consumedSection, ringSection, burnedSection]
    );
    expect(screen.getByText('4,289')).toBeOnTheScreen();
    expect(screen.getByText('of 8,368 kJ')).toBeOnTheScreen();
    expect(screen.getByText('4,184')).toBeOnTheScreen();
    expect(screen.getByText('105')).toBeOnTheScreen();
  }
);
