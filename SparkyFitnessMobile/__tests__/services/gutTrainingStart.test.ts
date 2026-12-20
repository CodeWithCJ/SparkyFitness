import AsyncStorage from '@react-native-async-storage/async-storage';
import { getGutTrainingStartDay } from '../../src/services/gutTrainingStart';
import { currentServerId } from '../../src/services/notificationServerScope';

jest.mock('../../src/services/notificationServerScope', () => ({
  currentServerId: jest.fn(),
}));

const mockServerId = currentServerId as jest.Mock;
const KEY = '@SparkyFitness/gutTrainingStart:server-1';

beforeEach(async () => {
  await AsyncStorage.clear();
  mockServerId.mockResolvedValue('server-1');
});

describe('getGutTrainingStartDay', () => {
  it('starts from today the first time and remembers it', async () => {
    expect(await getGutTrainingStartDay('2027-01-05', '2026-10-27')).toBe(
      '2026-10-27'
    );
    expect(JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}')).toEqual({
      raceDay: '2027-01-05',
      startDay: '2026-10-27',
    });
  });

  it('keeps the same start on later days', async () => {
    await getGutTrainingStartDay('2027-01-05', '2026-10-27');
    expect(await getGutTrainingStartDay('2027-01-05', '2026-11-20')).toBe(
      '2026-10-27'
    );
  });

  it('keeps the start apart for another server', async () => {
    await getGutTrainingStartDay('2027-01-05', '2026-10-27');
    mockServerId.mockResolvedValue('server-2');
    expect(await getGutTrainingStartDay('2027-01-05', '2026-11-20')).toBe(
      '2026-11-20'
    );
  });

  it('starts afresh for a different race', async () => {
    await getGutTrainingStartDay('2027-01-05', '2026-10-27');
    expect(await getGutTrainingStartDay('2027-04-18', '2026-11-20')).toBe(
      '2026-11-20'
    );
  });

  it('starts from today when the stored day is in the future or unreadable', async () => {
    await AsyncStorage.setItem(
      KEY,
      JSON.stringify({ raceDay: '2027-01-05', startDay: '2026-12-01' })
    );
    expect(await getGutTrainingStartDay('2027-01-05', '2026-10-27')).toBe(
      '2026-10-27'
    );

    await AsyncStorage.setItem(KEY, 'not json');
    expect(await getGutTrainingStartDay('2027-01-05', '2026-11-01')).toBe(
      '2026-11-01'
    );
  });
});
