import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Text } from 'react-native';
import DashboardCanvas from '../../src/components/dashboard/DashboardCanvas';
import { initializeI18n } from '../../src/localization/i18n';
import { newDashboardCard } from '../../src/utils/dashboardLayout';

jest.mock('../../src/hooks/useDiscreetMode', () => ({
  useDiscreetMode: () => ({ discreetMode: false }),
}));

type MockGestureCallback = (event: unknown, success: boolean) => void;
type MockGestureChild = React.ReactElement<Record<string, unknown>>;

jest.mock('react-native-gesture-handler', () => {
  const { cloneElement } = jest.requireActual<typeof import('react')>('react');

  return {
    Gesture: {
      Pan: () => {
        const events: Record<string, MockGestureCallback> = {};
        const pan = {
          events,
          activateAfterLongPress: () => pan,
          minDistance: () => pan,
          maxPointers: () => pan,
          runOnJS: () => pan,
          onBegin: (callback: MockGestureCallback) => {
            events.onGestureBegin = callback;
            return pan;
          },
          onStart: (callback: MockGestureCallback) => {
            events.onGestureStart = callback;
            return pan;
          },
          onUpdate: (callback: MockGestureCallback) => {
            events.onGestureUpdate = callback;
            return pan;
          },
          onEnd: (callback: MockGestureCallback) => {
            events.onGestureEnd = callback;
            return pan;
          },
        };
        return pan;
      },
    },
    GestureDetector: ({
      children,
      gesture,
    }: {
      children: MockGestureChild;
      gesture: { events: Record<string, MockGestureCallback> };
    }) => cloneElement(children, gesture.events),
  };
});

beforeAll(() => initializeI18n('en'));

it('previews and commits a resize with its displaced neighbor', async () => {
  const neighbor = newDashboardCard('hydration');
  const source = newDashboardCard('layoutDemo', 1);
  const cards = [neighbor, source];
  const onCommitLayout = jest.fn();
  render(
    <DashboardCanvas
      allCards={cards}
      cards={cards}
      date="2026-12-28"
      wide={false}
      selected={source.id}
      renderCard={(card) => <Text>{card.cardKey}</Text>}
      onSelect={jest.fn()}
      onCommit={jest.fn()}
      onCommitLayout={onCommitLayout}
    />
  );
  const layout = (width: number, height: number) => ({
    nativeEvent: { layout: { x: 0, y: 0, width, height } },
  });
  fireEvent(
    screen.getByTestId('dashboard-editor-grid'),
    'layout',
    layout(360, 288)
  );
  fireEvent(
    screen.getByRole('button', { name: 'Sample chart' }),
    'layout',
    layout(172, 184)
  );

  const handle = screen.getByTestId('dashboard-resize-top');
  const down = { absoluteX: 90, absoluteY: 96 };
  const up = { ...down, absoluteY: 0 };
  const preview = () =>
    screen.queryByTestId('dashboard-reflow-preview', {
      includeHiddenElements: true,
    });
  fireEvent(handle, 'gestureBegin', down);
  fireEvent(handle, 'gestureStart', down);
  await act(async () => fireEvent(handle, 'gestureUpdate', up));
  expect(preview()).toBeOnTheScreen();

  fireEvent(handle, 'gestureUpdate', down);
  expect(preview()).toBeNull();
  fireEvent(handle, 'gestureUpdate', up);
  fireEvent(handle, 'gestureEnd', up, false);
  expect(preview()).toBeNull();
  expect(onCommitLayout).not.toHaveBeenCalled();

  fireEvent(handle, 'gestureBegin', down);
  fireEvent(handle, 'gestureStart', down);
  fireEvent(handle, 'gestureUpdate', up);
  fireEvent(handle, 'gestureEnd', up, true);
  expect(onCommitLayout).toHaveBeenCalledWith(
    [
      { ...neighbor, row: 3 },
      { ...source, row: 0, rowSpan: 3 },
    ],
    cards
  );
  expect(preview()).toBeNull();
});

it('reflows neighbors from their original positions and commits only a valid release', () => {
  const cards = [
    newDashboardCard('hydration', 0),
    newDashboardCard('macros', 1),
    newDashboardCard('mood', 2),
  ];
  const onCommitLayout = jest.fn();
  render(
    <DashboardCanvas
      allCards={cards}
      cards={cards}
      date="2026-12-28"
      wide={false}
      renderCard={(card) => <Text>{card.cardKey}</Text>}
      onSelect={jest.fn()}
      onCommit={jest.fn()}
      onCommitLayout={onCommitLayout}
    />
  );
  const reflow = () =>
    screen.queryByTestId('dashboard-reflow-preview', {
      includeHiddenElements: true,
    });
  const previewOrder = () =>
    within(
      screen.getByTestId('dashboard-reflow-preview', {
        includeHiddenElements: true,
      })
    )
      .getAllByText(/^(hydration|macros|mood)$/, {
        includeHiddenElements: true,
      })
      .map((node) => node.props.children);
  const position = (absoluteY: number) => ({ absoluteX: 180, absoluteY });
  const layout = (y: number) => ({
    nativeEvent: { layout: { x: 0, y, width: 360, height: 96 } },
  });

  fireEvent(screen.getByTestId('dashboard-editor-grid'), 'layout', layout(0));
  for (const { row } of cards) {
    fireEvent(
      screen.getByTestId(`dashboard-editor-band-${row}`),
      'layout',
      layout(row * 96)
    );
  }
  const card = screen.getByRole('button', { name: 'Mood' });
  fireEvent(card, 'layout', layout(0));
  fireEvent(card, 'gestureStart', position(240));

  fireEvent(card, 'gestureUpdate', position(48));
  expect(previewOrder()).toEqual(['mood', 'hydration', 'macros']);
  fireEvent(card, 'gestureUpdate', position(144));
  expect(previewOrder()).toEqual(['hydration', 'mood', 'macros']);
  fireEvent(card, 'gestureUpdate', position(240));
  expect(reflow()).toBeNull();

  fireEvent(card, 'gestureUpdate', position(48));
  fireEvent(card, 'gestureEnd', position(48), false);
  expect(reflow()).toBeNull();
  expect(onCommitLayout).not.toHaveBeenCalled();
  expect(cards.map(({ row }) => row)).toEqual([0, 1, 2]);

  fireEvent(card, 'gestureStart', position(240));
  fireEvent(card, 'gestureUpdate', position(144));
  expect(previewOrder()).toEqual(['hydration', 'mood', 'macros']);
  fireEvent(card, 'gestureEnd', position(144), true);
  expect(onCommitLayout).toHaveBeenCalledTimes(1);
  expect(onCommitLayout).toHaveBeenCalledWith(
    [{ ...cards[0] }, { ...cards[1], row: 2 }, { ...cards[2], row: 1 }],
    cards
  );
  expect(reflow()).toBeNull();
});
