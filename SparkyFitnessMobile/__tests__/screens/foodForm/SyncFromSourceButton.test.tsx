import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import { SyncFromSourceButton } from '../../../src/screens/foodForm/SyncFromSourceButton';
import { syncFoodFromSource } from '../../../src/services/api/foodsApi';

jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));
jest.mock('../../../src/services/api/foodsApi', () => ({
  syncFoodFromSource: jest.fn(),
}));
jest.mock('../../../src/components/ActionSheet', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: React.forwardRef(
      (
        {
          items,
        }: { items: { key: string; label: string; onPress: () => void }[] },
        ref: React.Ref<{ present: () => void }>
      ) => {
        const [open, setOpen] = React.useState(false);
        React.useImperativeHandle(ref, () => ({
          present: () => setOpen(true),
          dismiss: () => setOpen(false),
        }));
        return open ? (
          <View>
            {items.map((item) => (
              <Pressable key={item.key} onPress={item.onPress}>
                <Text>{`sheet-${item.label}`}</Text>
              </Pressable>
            ))}
          </View>
        ) : null;
      }
    ),
  };
});

const mockSync = syncFoodFromSource as jest.MockedFunction<
  typeof syncFoodFromSource
>;

const renderButton = (onSynced = jest.fn()) => {
  const client = new QueryClient();
  const screen = render(
    <QueryClientProvider client={client}>
      <SyncFromSourceButton
        foodId="food-1"
        disabled={false}
        onSynced={onSynced}
      />
    </QueryClientProvider>
  );
  return { screen, onSynced };
};

describe('SyncFromSourceButton', () => {
  beforeEach(() => jest.clearAllMocks());

  it('syncs the food and closes the screen with a summary', async () => {
    mockSync.mockResolvedValue({
      outcome: 'updated',
      reason: null,
      warnings: [],
      servings_updated: 4,
      servings_added: 1,
      diary_entries_updated: 0,
    });
    const { screen, onSynced } = renderButton();

    fireEvent.press(screen.getByText('Sync from source'));
    fireEvent.press(screen.getByText('sheet-Sync now'));

    await waitFor(() => expect(onSynced).toHaveBeenCalled());
    expect(mockSync).toHaveBeenCalledWith('food-1', false);
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'success',
        text1: 'Synced from source',
        text2: '4 servings updated · 1 added',
      })
    );
  });

  it('asks the server to update diary entries from the second option', async () => {
    mockSync.mockResolvedValue({
      outcome: 'unchanged',
      reason: null,
      warnings: [],
      servings_updated: 0,
      servings_added: 0,
      diary_entries_updated: 0,
    });
    const { screen } = renderButton();

    fireEvent.press(screen.getByText('Sync from source'));
    fireEvent.press(
      screen.getByText('sheet-Sync and update past diary entries')
    );

    await waitFor(() => expect(mockSync).toHaveBeenCalledWith('food-1', true));
  });

  it('reports the parts of a sync that did not apply', async () => {
    mockSync.mockResolvedValue({
      outcome: 'updated',
      reason: null,
      warnings: ['diary_sync_superseded'],
      servings_updated: 2,
      servings_added: 0,
      diary_entries_updated: 2,
    });
    const onSyncingChange = jest.fn();
    const client = new QueryClient();
    const screen = render(
      <QueryClientProvider client={client}>
        <SyncFromSourceButton
          foodId="food-1"
          disabled={false}
          onSyncingChange={onSyncingChange}
          onSynced={jest.fn()}
        />
      </QueryClientProvider>
    );

    fireEvent.press(screen.getByText('Sync from source'));
    fireEvent.press(
      screen.getByText('sheet-Sync and update past diary entries')
    );

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          text2:
            '2 servings updated · 0 added · 2 diary entries updated · Some diary entries were not updated because the food changed during the sync.',
        })
      )
    );
    expect(onSyncingChange).toHaveBeenCalledWith(true);
    expect(onSyncingChange).toHaveBeenLastCalledWith(false);
  });

  it('closes the screen when the sync request fails, since it may have saved', async () => {
    mockSync.mockRejectedValue(new Error('network'));
    const { screen, onSynced } = renderButton();

    fireEvent.press(screen.getByText('Sync from source'));
    fireEvent.press(screen.getByText('sheet-Sync now'));

    await waitFor(() => expect(onSynced).toHaveBeenCalled());
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text2: 'It may have been saved in part. Open the food again to check.',
      })
    );
  });

  it('stays open and explains a skipped sync', async () => {
    mockSync.mockResolvedValue({
      outcome: 'skipped',
      reason: 'source_not_found',
      warnings: [],
      servings_updated: 0,
      servings_added: 0,
      diary_entries_updated: 0,
    });
    const { screen, onSynced } = renderButton();

    fireEvent.press(screen.getByText('Sync from source'));
    fireEvent.press(screen.getByText('sheet-Sync now'));

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text2: 'The source no longer has this food.',
        })
      )
    );
    expect(onSynced).not.toHaveBeenCalled();
  });
});
