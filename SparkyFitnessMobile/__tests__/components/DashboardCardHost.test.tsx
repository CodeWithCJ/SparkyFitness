import React from 'react';
import {
  fireEvent,
  renderAsync,
  screen,
  within,
} from '@testing-library/react-native';
import { ScrollView, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DashboardCardHost from '../../src/components/dashboard/DashboardCardHost';
import DashboardCardSettings from '../../src/components/dashboard/DashboardCardSettings';
import DashboardCardPreview from '../../src/components/dashboard/DashboardCardPreview';
import {
  AdditionCard,
  Headline,
} from '../../src/components/dashboard/cards/AdditionCard';
import { initializeI18n } from '../../src/localization/i18n';
import {
  HOME_ICON,
  newDashboardCard,
  type DashboardCardInstance,
} from '../../src/utils/dashboardLayout';

jest.mock('react-native-svg', () => {
  const { View, Text } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: View,
    Polyline: () => <View testID="chart-line" />,
    Circle: View,
    Defs: View,
    G: View,
    LinearGradient: View,
    Stop: View,
    Path: View,
    Rect: ({ testID = 'chart-bar' }) => <View testID={testID} />,
    Text,
  };
});

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

jest.mock('../../src/hooks/useDiscreetMode', () => ({
  useDiscreetMode: () => ({ discreetMode: false }),
}));

beforeAll(async () => {
  await initializeI18n('en');
});

it('fits overflowing addition card content and restores its size when the card grows', async () => {
  await renderAsync(
    <AdditionCard
      title="Example"
      showTitle
      tone="cat-violet"
      size={{ columnSpan: 2, rowSpan: 1 }}
    >
      <Text>Card details</Text>
    </AdditionCard>
  );
  const card = screen.getByTestId('dashboard-addition-cat-violet');
  const content = within(card).getByTestId('dashboard-addition-content');
  const layout = (height: number) => ({
    nativeEvent: { layout: { x: 0, y: 0, width: 160, height } },
  });

  fireEvent(card, 'layout', layout(88));
  fireEvent(content, 'layout', layout(110));
  expect(content).toHaveStyle({ transform: [{ scale: 0.8 }] });
  expect(within(card).UNSAFE_queryByType(ScrollView)).toBeNull();
  expect(within(card).getByText('Card details')).toBeOnTheScreen();

  fireEvent(card, 'layout', layout(184));
  expect(content).toHaveStyle({ transform: [{ scale: 1 }] });
});

it('uses the themed text color for an untinted card headline', async () => {
  jest.mocked(useCSSVariable).mockReturnValueOnce('#ebedf0');
  await renderAsync(<Headline>82</Headline>);
  expect(useCSSVariable).toHaveBeenCalledWith('--color-text-primary');
  expect(screen.getByText('82')).toHaveStyle({ color: '#ebedf0' });
});

it('gives the headline value and its unit separate text layouts', async () => {
  await renderAsync(<Headline suffix="bpm">148</Headline>);

  const value = screen.getByText('148');
  expect(value).toHaveStyle({ fontSize: 26 });
  expect(value).not.toHaveTextContent('bpm');
  expect(screen.getByText('bpm')).toBeOnTheScreen();
});

it('applies edits to the live card and preview independently of another copy', async () => {
  const original = newDashboardCard('layoutDemo');
  const copy = newDashboardCard('layoutDemo');
  function Cards() {
    const [card, setCard] = React.useState<DashboardCardInstance>(original);
    return (
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, left: 0, bottom: 0, right: 0 },
        }}
      >
        <View testID="live">
          <DashboardCardHost
            card={card}
            date="2026-11-02"
            isConnected={false}
            navigation={{} as never}
          />
        </View>
        <View testID="copy">
          <DashboardCardPreview cardKey={copy.cardKey} />
        </View>
        <DashboardCardSettings
          page={{ id: 'home', name: 'Home', icon: HOME_ICON, cards: [card] }}
          card={card}
          date="2026-11-02"
          destinations={[]}
          onClose={jest.fn()}
          onChange={setCard}
          onMove={jest.fn()}
          onRemove={jest.fn()}
          onTrends={jest.fn()}
        />
      </SafeAreaProvider>
    );
  }

  await renderAsync(<Cards />);
  await screen.findByLabelText('Line chart');
  const live = within(screen.getByTestId('live'));
  const other = within(screen.getByTestId('copy'));
  expect(live.getAllByTestId('chart-bar')).toHaveLength(6);
  expect(live.getByText('32')).toBeTruthy();
  expect(live.getByText('1')).toBeTruthy();
  fireEvent(screen.getByLabelText('Line chart'), 'valueChange', true);
  fireEvent(screen.getByLabelText('Show values'), 'valueChange', false);
  fireEvent(screen.getByLabelText('Show labels'), 'valueChange', false);
  expect(screen.getAllByTestId('chart-line')).toHaveLength(2);
  expect(live.getByTestId('chart-line')).toBeTruthy();
  expect(live.queryByText('32')).toBeNull();
  expect(live.queryByText('1')).toBeNull();
  expect(other.getAllByTestId('chart-bar')).toHaveLength(6);
  expect(other.getByText('32')).toBeTruthy();
  expect(other.getByText('1')).toBeTruthy();
});

it('renders an Activity Heart thumbnail and applies the instance display settings', async () => {
  const view = await renderAsync(
    <DashboardCardPreview cardKey="activityHeart" />
  );
  expect(
    screen.getByTestId('dashboard-preview-activityHeart', {
      includeHiddenElements: true,
    })
  ).toBeTruthy();
  expect(
    screen.getByTestId('dashboard-preview-heart-steps', {
      includeHiddenElements: true,
    })
  ).toBeTruthy();
  expect(
    screen.getByTestId('dashboard-preview-heart-exerciseMinutes', {
      includeHiddenElements: true,
    })
  ).toBeTruthy();
  expect(
    screen.getByTestId('dashboard-preview-title', {
      includeHiddenElements: true,
    })
  ).toBeTruthy();

  await view.rerenderAsync(
    <DashboardCardPreview
      cardKey="activityHeart"
      settings={{
        showTitle: false,
        steps: false,
        exerciseMinutes: true,
        exerciseCalories: false,
        outer: 'exerciseMinutes',
        history: true,
      }}
    />
  );
  expect(
    screen.getByTestId('dashboard-preview-heart-exerciseMinutes', {
      includeHiddenElements: true,
    })
  ).toBeTruthy();
  expect(
    screen.queryByTestId('dashboard-preview-heart-steps', {
      includeHiddenElements: true,
    })
  ).toBeNull();
  expect(
    screen.queryByTestId('dashboard-preview-heart-exerciseCalories', {
      includeHiddenElements: true,
    })
  ).toBeNull();
  expect(
    screen.queryByTestId('dashboard-preview-title', {
      includeHiddenElements: true,
    })
  ).toBeNull();
});

it.each([
  ['activityHeart', '7,842'],
  ['bodyComposition', '22.8%'],
  ['dailyScores', '82'],
  ['goalProgress', '1,640 kcal'],
  ['liveWorkoutHeartRate', '148'],
  ['muscleMap', 'Working sets · last 7 days'],
  ['nextWorkout', 'Full-body strength'],
  ['sleepSnapshot', '88'],
  ['trainingCalendar', 'Day details'],
  ['trainingReadiness', '84'],
  ['weeklyTraining', 'Minutes'],
] as const)(
  'shows sample data for %s without query or navigation providers',
  async (key, value) => {
    const card = {
      ...newDashboardCard(key),
      columnSpan: 4,
      rowSpan: key === 'trainingCalendar' ? 4 : 3,
    };
    await renderAsync(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, left: 0, bottom: 0, right: 0 },
        }}
      >
        <DashboardCardSettings
          page={{ id: 'home', name: 'Home', icon: HOME_ICON, cards: [card] }}
          card={card}
          date="2026-11-02"
          destinations={[]}
          onClose={jest.fn()}
          onChange={jest.fn()}
          onMove={jest.fn()}
          onRemove={jest.fn()}
          onTrends={jest.fn()}
        />
      </SafeAreaProvider>
    );

    expect(screen.getByText('Sample data')).toBeTruthy();
    expect(
      await screen.findAllByText(value, { exact: false })
    ).not.toHaveLength(0);
  }
);
