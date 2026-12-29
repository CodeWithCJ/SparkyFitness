import React from 'react';
import { Alert } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import DashboardPageEditorScreen from '../../src/screens/DashboardPageEditorScreen';
import DashboardPagesScreen from '../../src/screens/DashboardPagesScreen';
import { initializeI18n } from '../../src/localization/i18n';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import { HOME_ICON, newDashboardCard } from '../../src/utils/dashboardLayout';

let mockPrevent: {
  enabled: boolean;
  show: (event: { data: { action: object } }) => void;
};
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
  usePreventRemove: (enabled: boolean, show: typeof mockPrevent.show) => {
    mockPrevent = { enabled, show };
  },
}));
jest.mock('../../src/hooks/useDashboardCards', () => {
  const { Text, View } = jest.requireActual('react-native');
  return {
    useDashboardCards: () => ({
      renderCard: ({ cardKey }: { cardKey: string }) =>
        cardKey === 'hydration' ? (
          <View style={{ height: 245 }} testID="hydration-card-view">
            <Text>1,250 ml</Text>
          </View>
        ) : null,
    }),
  };
});
jest.mock('../../src/hooks/useScreenHeader', () => {
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    useScreenHeader: ({
      right,
    }: {
      right?: { disabled: boolean; onPress: () => void };
    }) =>
      right ? (
        <Pressable
          accessibilityRole="button"
          disabled={right.disabled}
          onPress={right.onPress}
        >
          <Text>Save test draft</Text>
        </Pressable>
      ) : null,
  };
});
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => true }),
}));
jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isConnected: true }),
}));
jest.mock('../../src/hooks/useDiscreetMode', () => ({
  useDiscreetMode: () => ({ discreetMode: false }),
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));

const navigation = {
  navigate: jest.fn(),
  dispatch: jest.fn(),
  goBack: jest.fn(),
};
const prefs = () => useAppPreferencesStore.getState();
const wrap = (component: React.ReactNode) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, bottom: 0, left: 0, right: 0 },
      }}
    >
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { enabled: false } },
          })
        }
      >
        {component}
      </QueryClientProvider>
    </SafeAreaProvider>
  );
const editor = (pageId?: string) =>
  wrap(
    <DashboardPageEditorScreen
      {...({ navigation, route: { params: { pageId } } } as never)}
    />
  );

describe('Dashboard page editing', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });
  beforeEach(() => {
    __resetAppPreferencesStoreForTests();
    jest.clearAllMocks();
  });
  afterEach(() => jest.restoreAllMocks());

  it('adds a page as a draft and saves only after naming it and assigning a card', async () => {
    editor();
    expect(
      screen.getByRole('button', { name: 'Save test draft' })
    ).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('Page name'), '  Training  ');
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(
      screen.getByRole('button', {
        name: 'Save test draft',
        includeHiddenElements: true,
      })
    ).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('Search cards'), 'Caffeine');
    expect(screen.getByText('Auto-hide')).toBeOnTheScreen();
    fireEvent.changeText(screen.getByLabelText('Search cards'), 'Hydration');
    expect(screen.queryByText('Auto-hide')).toBeNull();
    fireEvent.press(screen.getByText('Hydration'));
    expect(prefs().dashboardLayout.pages).toHaveLength(1);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Save test draft' }));
    });
    expect(prefs().dashboardLayout.pages).toHaveLength(2);
    expect(prefs().dashboardLayout.pages[1]).toMatchObject({
      name: 'Training',
      cards: [{ cardKey: 'hydration', row: 0 }],
    });
    expect(
      prefs().dashboardLayout.pages[0].cards.some(
        (card) => card.cardKey === 'hydration'
      )
    ).toBe(true);
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('offers a choice on Back and leaves the saved layout untouched on discard', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const before = prefs().dashboardLayout;
    editor('home');
    fireEvent.press(screen.getByText('Page name and icon'));
    fireEvent.changeText(screen.getByLabelText('Page name'), 'Unsaved');
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(mockPrevent.enabled).toBe(true);
    const action = { type: 'GO_BACK' };
    act(() => mockPrevent.show({ data: { action } }));
    const buttons = alert.mock.lastCall?.[2];
    expect(buttons?.map((button) => button.text)).toEqual([
      'Continue editing',
      'Discard',
    ]);
    act(() => buttons?.[1].onPress?.());
    expect(navigation.dispatch).toHaveBeenCalledWith(action);
    expect(prefs().dashboardLayout).toBe(before);
  });

  it('keeps a self-hiding card in the grid and restores its preview when it renders', async () => {
    await prefs().updateDashboardLayout((layout) => ({
      ...layout,
      pages: [{ ...layout.pages[0], cards: [newDashboardCard('hydration')] }],
    }));
    editor('home');

    const preview = screen.getByTestId('hydration-card-view', {
      includeHiddenElements: true,
    });
    const grid = within(screen.getByTestId('dashboard-editor-grid'));

    fireEvent(preview, 'layout', { nativeEvent: { layout: { height: 0 } } });
    expect(
      grid.getByText(/^of .* ml$/, { includeHiddenElements: true })
    ).toBeOnTheScreen();
    expect(grid.getByRole('button', { name: 'Hydration' })).toBeOnTheScreen();

    fireEvent(preview, 'layout', { nativeEvent: { layout: { height: 245 } } });
    expect(
      grid.queryByText(/^of .* ml$/, { includeHiddenElements: true })
    ).toBeNull();
  });

  it('moves cards through editor accessibility actions and keeps placement out of settings', async () => {
    await prefs().updateDashboardLayout((layout) => ({
      ...layout,
      pages: [
        {
          ...layout.pages[0],
          cards: [newDashboardCard('hydration'), newDashboardCard('macros', 1)],
        },
      ],
    }));
    editor('home');
    fireEvent(screen.getByTestId('dashboard-editor-grid'), 'layout', {
      nativeEvent: { layout: { width: 360 } },
    });

    expect(
      screen.getByTestId('hydration-card-view', { includeHiddenElements: true })
    ).toHaveStyle({ height: 245 });
    const grid = within(screen.getByTestId('dashboard-editor-grid'));
    expect(
      grid.getByText('Protein', { includeHiddenElements: true })
    ).toBeOnTheScreen();
    expect(
      grid.queryByText(/sample data/i, { includeHiddenElements: true })
    ).toBeNull();
    expect(
      grid.queryByText('Auto-hide', { includeHiddenElements: true })
    ).toBeNull();

    const card = screen.getByRole('button', { name: 'Hydration' });
    expect(card.props.accessibilityActions).toEqual([
      { name: 'down', label: 'Move down' },
    ]);
    fireEvent(card, 'accessibilityAction', {
      nativeEvent: { actionName: 'down' },
    });
    fireEvent(
      grid.getByRole('button', { name: 'Nutrients' }),
      'accessibilityAction',
      {
        nativeEvent: { actionName: 'up' },
      }
    );
    expect(prefs().dashboardLayout.pages[0].cards[0].row).toBe(0);
    fireEvent.press(card);
    expect(screen.queryByText('Move down')).toBeNull();
    expect(screen.queryByLabelText('Row')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Save test draft' }));
    });
    expect(prefs().dashboardLayout.pages[0].cards).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ cardKey: 'hydration', row: 2 }),
        expect.objectContaining({ cardKey: 'macros', row: 0 }),
      ])
    );
  });

  it('shows edge handles only on the selected resizable card', async () => {
    await prefs().updateDashboardLayout((layout) => ({
      ...layout,
      pages: [
        {
          ...layout.pages[0],
          cards: [newDashboardCard('layoutDemo')],
        },
      ],
    }));
    editor('home');

    expect(screen.queryByTestId('dashboard-resize-right')).toBeNull();
    await act(async () => {
      fireEvent(
        screen.getByRole('button', { name: 'Sample chart' }),
        'accessibilityAction',
        { nativeEvent: { actionName: 'wider' } }
      );
    });
    for (const edge of ['left', 'right', 'top', 'bottom']) {
      expect(screen.getByTestId(`dashboard-resize-${edge}`)).toBeOnTheScreen();
    }
  });

  it('confirms deletion and keeps at least one page', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await prefs().updateDashboardLayout((layout) => ({
      ...layout,
      lastUsedPageId: 'training',
      pages: [
        ...layout.pages,
        {
          id: 'training',
          name: 'Training',
          icon: HOME_ICON,
          cards: [newDashboardCard('hydration')],
        },
      ],
    }));
    wrap(<DashboardPagesScreen {...({ navigation, route: {} } as never)} />);
    fireEvent.press(screen.getByRole('button', { name: 'Delete Training' }));
    expect(prefs().dashboardLayout.pages).toHaveLength(2);
    await act(async () => {
      alert.mock.lastCall?.[2]
        ?.find((button) => button.style === 'destructive')
        ?.onPress?.();
    });
    expect(prefs().dashboardLayout.pages).toHaveLength(1);
    expect(prefs().dashboardLayout.lastUsedPageId).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete Home' })).toBeDisabled();
  });
});
