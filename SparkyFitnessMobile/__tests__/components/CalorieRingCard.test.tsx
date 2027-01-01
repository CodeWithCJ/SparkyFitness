import { Dimensions } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import CalorieRingCard from '../../src/components/CalorieRingCard';
import { useEnergyUnit } from '../../src/hooks/useEnergyUnit';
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
  useEnergyUnit: jest.fn(() => 'kJ'),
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
  ['one larger step on a compact phone', 360, 328, 1.15, 60],
  ['maximum Android text', 360, 328, 3.2, 60],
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
    expect(screen.getByLabelText('Consumed, 4,184 kJ')).toBeOnTheScreen();
    expect(screen.getByLabelText('Burned, 105 kJ')).toBeOnTheScreen();
    expect(
      screen.getByLabelText('4,289 kJ remaining, goal 8,368 kJ')
    ).toBeOnTheScreen();
    for (const value of ['4,184', '105', '4,289']) {
      const reading = screen.getByText(value);
      expect(reading.props.maxFontSizeMultiplier).toBeUndefined();
      expect(reading.props.numberOfLines).toBeUndefined();
    }
  }
);

it('announces the signed balance and both side stats in kcal', () => {
  jest.mocked(useEnergyUnit).mockReturnValueOnce('kcal');
  render(
    <CalorieRingCard
      caloriesConsumed={2600}
      caloriesBurned={350}
      calorieGoal={2000}
      remainingCalories={-250}
      progressPercent={1.125}
    />
  );
  expect(
    screen.getByLabelText('-250 kcal remaining, goal 2,000 kcal')
  ).toBeOnTheScreen();
  expect(screen.getByLabelText('Consumed, 2,600 kcal')).toBeOnTheScreen();
  expect(screen.getByLabelText('Burned, 350 kcal')).toBeOnTheScreen();
});

it.each([
  [-250, '-1,046'],
  [-0.01, '0'],
])(
  'retains the signed energy balance and the note for %f kcal',
  (remaining, expected) => {
    render(
      <CalorieRingCard
        caloriesConsumed={2600}
        caloriesBurned={350}
        calorieGoal={2000}
        remainingCalories={remaining}
        progressPercent={1.125}
        note="Additional energy included"
      />
    );
    expect(screen.getByText(expected)).toBeOnTheScreen();
    expect(screen.getByText('Additional energy included')).toBeOnTheScreen();
    expect(screen.getAllByText('of 8,368 kJ')).toHaveLength(1);
  }
);

it.each([
  [360, 1, false],
  [360, 1.15, false],
  [320, 1.6, true],
  [320, 3.571, true],
  [360, 2, true],
  [402, 2.6, true],
  [360, 3.2, true],
  [402, 3.571, true],
])(
  'gives both five-digit kJ stats the same layout at %i dp / %f',
  (width, fontScale, fullWidth) => {
    jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width, height: 844, scale: 3, fontScale });
    render(
      <CalorieRingCard
        caloriesConsumed={10000}
        caloriesBurned={2500}
        calorieGoal={4000}
        remainingCalories={-3500}
        progressPercent={1.875}
      />
    );
    for (const name of ['Consumed, 41,840 kJ', 'Burned, 10,460 kJ']) {
      const stat = screen.getByLabelText(name);
      expect(stat.props.className).toContain(
        fullWidth ? 'items-start' : 'items-center'
      );
    }
    expect(screen.getByText('-14,644')).toBeOnTheScreen();
  }
);

it('resets the native stat widths when returning from the compact ring', () => {
  jest
    .spyOn(Dimensions, 'get')
    .mockReturnValue({ width: 402, height: 874, scale: 3, fontScale: 1 });
  render(
    <CalorieRingCard
      caloriesConsumed={1000}
      caloriesBurned={25}
      calorieGoal={2000}
      remainingCalories={1025}
      progressPercent={0.5}
    />
  );
  const resize = (width: number) =>
    fireEvent(screen.getByTestId('calorie-ring-card'), 'layout', {
      nativeEvent: { layout: { width } },
    });
  resize(288);
  expect(screen.getByTestId('calorie-progress-ring')).toHaveStyle({
    width: 60,
  });
  const compactStat = screen.getByLabelText('Burned, 105 kJ');
  resize(370);
  expect(screen.getByTestId('calorie-progress-ring')).toHaveStyle({
    width: 160,
  });
  expect(screen.getByLabelText('Burned, 105 kJ')).not.toBe(compactStat);
  for (const label of ['Consumed, 4,184 kJ', 'Burned, 105 kJ']) {
    expect(screen.getByLabelText(label).props.className).toContain('flex-1');
  }
});
