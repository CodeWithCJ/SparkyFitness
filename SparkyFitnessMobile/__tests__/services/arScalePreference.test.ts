import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  isArScaleEnabled,
  saveArScaleEnabled,
} from '../../src/services/arScalePreference';

jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

describe('arScalePreference', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('is off until turned on, then remembers the choice', async () => {
    expect(await isArScaleEnabled()).toBe(false);
    await saveArScaleEnabled(true);
    expect(await isArScaleEnabled()).toBe(true);
    await saveArScaleEnabled(false);
    expect(await isArScaleEnabled()).toBe(false);
  });

  it('stays off when the setting cannot be read', async () => {
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('no'));
    expect(await isArScaleEnabled()).toBe(false);
  });
});
