import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { NavigationRouteContext } from '@react-navigation/native';

import {
  SettingsTarget,
  SettingsTargetScrollView,
} from '../../src/components/SettingsTarget';

const screen = (settingId?: string) => (
  <NavigationRouteContext.Provider
    value={{ key: 'k', name: 'WorkoutSettings', params: { settingId } }}
  >
    <SettingsTargetScrollView>
      <SettingsTarget id="restSound">
        <Text>Rest timer sound</Text>
      </SettingsTarget>
      <SettingsTarget id="keepAwake">
        <Text>Keep screen awake</Text>
      </SettingsTarget>
    </SettingsTargetScrollView>
  </NavigationRouteContext.Provider>
);

describe('SettingsTarget', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('highlights only the setting the route asks for, then fades', () => {
    const view = render(screen('keepAwake'));

    expect(view.getAllByTestId('setting-highlight')).toHaveLength(1);
    fireEvent(view.getByTestId('setting-keepAwake'), 'layout');

    act(() => {
      jest.runAllTimers();
    });
    expect(view.queryByTestId('setting-highlight')).toBeNull();
  });

  it('highlights nothing when the screen is opened normally', () => {
    const view = render(screen());
    expect(view.queryByTestId('setting-highlight')).toBeNull();
  });

  it('draws outside a navigator', () => {
    const view = render(
      <SettingsTargetScrollView>
        <SettingsTarget id="restSound">
          <Text>Rest timer sound</Text>
        </SettingsTarget>
      </SettingsTargetScrollView>
    );
    expect(view.getByText('Rest timer sound')).toBeTruthy();
  });

  it('highlights the control that is hiding the requested setting', () => {
    const hidden = (off: boolean) => (
      <NavigationRouteContext.Provider
        value={{
          key: 'k',
          name: 'WorkoutSettings',
          params: { settingId: 'restSoundSilent' },
        }}
      >
        <SettingsTargetScrollView>
          <SettingsTarget
            id="restSound"
            standsInFor={[off && 'restSoundSilent']}
          >
            <Text>Rest timer sound</Text>
          </SettingsTarget>
        </SettingsTargetScrollView>
      </NavigationRouteContext.Provider>
    );
    const view = render(hidden(false));
    expect(view.queryByTestId('setting-highlight')).toBeNull();

    view.rerender(hidden(true));
    expect(view.getByTestId('setting-highlight')).toBeTruthy();
  });
});
