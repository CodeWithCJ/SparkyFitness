import React from 'react';
import { act, render, screen } from '@testing-library/react-native';

import BowelLogScreen from '../../src/screens/BowelLogScreen';

const mockUpdate = jest.fn();
let mockTimezone = 'UTC';
let mockSelectTime: (time: string) => void = () => {};

jest.mock('../../src/hooks/useBowelTracking', () => ({
  useBowelMutations: () => ({
    logMovement: jest.fn(),
    updateMovement: mockUpdate,
  }),
}));
jest.mock('../../src/components/TimeSheet', () => ({
  __esModule: true,
  default: (props: { onSelectTime: (time: string) => void }) => {
    mockSelectTime = props.onSelectTime;
    return null;
  },
}));
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => true }),
}));
jest.mock('../../src/hooks/useFeatureChoices', () => ({
  useSetMobileFeatureChoice: () => ({ state: 'ready', isPending: false }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: undefined }),
}));
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useDeviceTimezone: () => mockTimezone,
}));
let mockSave: () => void = () => {};

jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: (header: { right: { onPress: () => void }[] }) => {
    mockSave = header.right[0]?.onPress ?? mockSave;
    return null;
  },
}));

type Props = React.ComponentProps<typeof BowelLogScreen>;

const propsFor = (bristolType: number) =>
  ({
    navigation: { goBack: jest.fn(), navigate: jest.fn() },
    route: { key: 'BowelLog-1', name: 'BowelLog', params: { bristolType } },
  }) as unknown as Props;

const selectedTypes = () =>
  screen
    .queryAllByRole('button', { selected: true })
    .map((button) => String(button.props.accessibilityLabel));

describe('BowelLogScreen', () => {
  it('starts a fresh form when a widget link reuses the open screen', () => {
    const view = render(<BowelLogScreen {...propsFor(1)} />);
    expect(selectedTypes().join()).toContain('1');

    view.rerender(<BowelLogScreen {...propsFor(4)} />);
    expect(selectedTypes().join()).toContain('4');
    expect(selectedTypes().join()).not.toContain('1');
  });

  it('keeps the moment on its own day when a time is edited after travel', async () => {
    mockTimezone = 'Asia/Tokyo';
    const entry = {
      id: 'movement',
      entry_date: '2026-12-30',
      // 07:00 on the 31st in Tokyo.
      occurred_at: '2026-12-30T22:00:00.000Z',
    };
    render(
      <BowelLogScreen
        {...({
          navigation: { goBack: jest.fn(), isFocused: () => true },
          route: { key: 'BowelLog-1', name: 'BowelLog', params: { entry } },
        } as unknown as Props)}
      />
    );

    act(() => mockSelectTime('07:05'));
    await act(async () => {
      mockSave();
    });

    expect(mockUpdate).toHaveBeenCalledWith(
      entry,
      expect.objectContaining({ occurred_at: '2026-12-30T22:05:00.000Z' })
    );
  });
});
