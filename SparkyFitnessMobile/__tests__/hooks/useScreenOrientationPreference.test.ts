import { act, renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';

import { useScreenOrientationPreference } from '../../src/hooks/useScreenOrientationPreference';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';

const lock = ScreenOrientation.lockAsync as jest.Mock;
const unlock = ScreenOrientation.unlockAsync as jest.Mock;

const setPreference = (value: 'auto' | 'portrait' | 'landscape') =>
  act(() => {
    useAppPreferencesStore.getState().setScreenOrientation(value);
  });

describe('useScreenOrientationPreference', () => {
  beforeEach(async () => {
    lock.mockClear();
    unlock.mockClear();
    await setPreference('auto');
  });

  it('leaves the orientation alone on auto', async () => {
    await renderHook(() => useScreenOrientationPreference());

    expect(lock).not.toHaveBeenCalled();
    expect(unlock).not.toHaveBeenCalled();
  });

  it('locks to the chosen orientation and unlocks on auto', async () => {
    await renderHook(() => useScreenOrientationPreference());

    await setPreference('landscape');
    expect(lock).toHaveBeenLastCalledWith(
      ScreenOrientation.OrientationLock.LANDSCAPE
    );

    await setPreference('portrait');
    expect(lock).toHaveBeenLastCalledWith(
      ScreenOrientation.OrientationLock.PORTRAIT_UP
    );

    await setPreference('auto');
    expect(unlock).toHaveBeenCalledTimes(1);
  });

  it('applies a saved lock at launch', async () => {
    await setPreference('portrait');

    await renderHook(() => useScreenOrientationPreference());

    expect(lock).toHaveBeenCalledWith(
      ScreenOrientation.OrientationLock.PORTRAIT_UP
    );
  });

  it('does not try to lock an iPad', async () => {
    const isPad = jest
      .spyOn(
        Platform as typeof Platform & { readonly isPad: boolean },
        'isPad',
        'get'
      )
      .mockReturnValue(true);
    await setPreference('landscape');

    await renderHook(() => useScreenOrientationPreference());

    expect(lock).not.toHaveBeenCalled();
    isPad.mockRestore();
  });
});
