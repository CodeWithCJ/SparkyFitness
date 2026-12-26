import React from 'react';
import {
  fireEvent,
  renderAsync,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DashboardCardHost from '../../src/components/dashboard/DashboardCardHost';
import DashboardCardSettings from '../../src/components/dashboard/DashboardCardSettings';
import DashboardCardPreview from '../../src/components/dashboard/DashboardCardPreview';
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
    Rect: () => <View testID="chart-bar" />,
    Text,
  };
});

jest.mock('../../src/hooks/useDiscreetMode', () => ({
  useDiscreetMode: () => ({ discreetMode: false }),
}));

beforeAll(async () => {
  await initializeI18n('en');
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
