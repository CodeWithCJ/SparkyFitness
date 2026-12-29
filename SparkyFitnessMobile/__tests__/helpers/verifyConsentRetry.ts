import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PreferenceFunctions } from '../../src/services/shared/preferences';

export async function verifyConsentRetry(
  runWriteback: () => Promise<unknown>,
  real: Pick<
    PreferenceFunctions,
    'loadHealthPreference' | 'saveHealthPreference'
  >,
  mockLoadPref: jest.Mock,
  mockSavePref: jest.Mock,
  range: jest.Mock,
  loadLastWritebackTime: jest.Mock,
  mockSaveCursor: jest.Mock,
  write: jest.Mock
) {
  const day = '2026-12-20';
  const enabled = 'writebackWeightEnabled';

  jest.useFakeTimers({ now: new Date(2026, 11, 27, 14) });
  try {
    await AsyncStorage.clear();

    mockSavePref.mockImplementation(real.saveHealthPreference);
    mockLoadPref.mockImplementation(real.loadHealthPreference);
    await real.saveHealthPreference(enabled, true);
    loadLastWritebackTime.mockResolvedValue(
      new Date(2026, 11, 21, 14).toISOString()
    );
    range.mockImplementation(async (start: string) =>
      start === day ? [{ entry_date: day, weight: 82.47 }] : []
    );
    // Break just the final consent read, after discovering a real value.
    range.mockImplementationOnce(async () => {
      mockLoadPref.mockImplementation(
        async (key: string, mode?: 'permission') => {
          if (key === enabled) throw new Error('storage unavailable');
          return real.loadHealthPreference(key, mode);
        }
      );
      return [{ entry_date: day, weight: 82.47 }];
    });
    await runWriteback();
    expect(mockSaveCursor).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(
      await real.loadHealthPreference('writebackBodyWeightSig:' + day)
    ).toBe('');
    // The same cursor now excludes this day. Only an explicit retry can reach it.
    mockLoadPref.mockImplementation(real.loadHealthPreference);
    jest.setSystemTime(new Date(2026, 11, 28, 14));
    await runWriteback();
    await runWriteback();
    expect(range).toHaveBeenCalledWith(day, day);
    expect(write).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
    await AsyncStorage.clear();
    loadLastWritebackTime.mockResolvedValue(null);
  }
}
