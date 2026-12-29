import AsyncStorage from '@react-native-async-storage/async-storage';
import { retryBodyWrites } from '../../../src/services/shared/bodyWritebackRecovery';

const account = {
  key: (key: string) => 'wb:owner:' + key,
  current: () => true,
  check: () => {},
};
const dates = ['2026-01-01', '2026-01-02'];
beforeEach(async () => {
  await AsyncStorage.clear();
  for (const date of dates) {
    await AsyncStorage.setItem(
      '@HealthConnect:wb:owner:writebackBodyWeightSig:' + date,
      JSON.stringify('')
    );
  }
});

it('tries the other day and keeps the failure even when that day succeeds', async () => {
  const retry = jest
    .fn()
    .mockResolvedValueOnce('failed')
    .mockResolvedValue('complete');
  expect(
    await retryBodyWrites(
      account,
      '@HealthConnect',
      ['2026-02-01'],
      ['weight'],
      retry
    )
  ).toBe('failed');
  expect(retry.mock.calls.map(([day]) => day).sort()).toEqual(dates);
});

it.each(['quota', 'account change'])(
  'stops immediately on %s',
  async (reason) => {
    let current = true;
    const retry = jest.fn(async () => {
      if (reason === 'account change') current = false;
      return reason === 'quota' ? ('stop' as const) : ('complete' as const);
    });
    expect(
      await retryBodyWrites(
        { ...account, current: () => current },
        '@HealthConnect',
        ['2026-02-01'],
        ['weight'],
        retry
      )
    ).toBe('stop');
    expect(retry).toHaveBeenCalledTimes(1);
  }
);
