import React from 'react';
import { render, screen } from '@testing-library/react-native';

import BowelLogScreen from '../../src/screens/BowelLogScreen';

jest.mock('../../src/hooks/useBowelTracking', () => ({
  useBowelMutations: () => ({
    logMovement: jest.fn(),
    updateMovement: jest.fn(),
  }),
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
  useDeviceTimezone: () => 'UTC',
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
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
});
