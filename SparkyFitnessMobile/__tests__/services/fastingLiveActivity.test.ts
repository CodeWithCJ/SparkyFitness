import { AppState } from 'react-native';

import FastingLiveActivityFactory from '../../src/services/FastingLiveActivityLayout';
import {
  endFastingActivity,
  showFastingActivity,
} from '../../src/services/fastingLiveActivity.ios';

jest.mock('../../src/services/FastingLiveActivityLayout', () => ({
  __esModule: true,
  default: { start: jest.fn(), getInstances: jest.fn(() => []) },
}));
jest.mock('../../src/services/liveActivityAppIcon', () => ({
  copyLiveActivityIcon: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

const factory = jest.mocked(FastingLiveActivityFactory);
const instance = { update: jest.fn(), end: jest.fn() };
const state = { startMs: 1000, title: 'Fasting', goalLabel: 'Goal at 20:00' };
const settle = () => new Promise((resolve) => setImmediate(resolve));
const setAppState = (value: string) => {
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value,
  });
};

describe('fastingLiveActivity (iOS)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    instance.update.mockResolvedValue(undefined);
    instance.end.mockResolvedValue(undefined);
    factory.getInstances.mockReturnValue([]);
    factory.start.mockReturnValue(
      instance as unknown as ReturnType<typeof factory.start>
    );
    setAppState('active');
    endFastingActivity();
    await settle();
    jest.clearAllMocks();
  });

  it('starts once, then updates only on a change', async () => {
    showFastingActivity(state);
    showFastingActivity(state);
    showFastingActivity({ ...state, goalLabel: 'Goal at 21:00' });
    await settle();

    expect(factory.start).toHaveBeenCalledTimes(1);
    expect(instance.update).toHaveBeenCalledTimes(1);
  });

  it('replaces one that was ended outside the app', async () => {
    showFastingActivity(state);
    await settle();
    instance.update.mockRejectedValueOnce(new Error('ended'));
    showFastingActivity({ ...state, goalLabel: 'Goal at 21:00' });
    await settle();

    expect(factory.start).toHaveBeenCalledTimes(2);
  });

  it('does not start one from the background', async () => {
    setAppState('background');
    showFastingActivity(state);
    await settle();

    expect(factory.start).not.toHaveBeenCalled();
  });

  it('ends activities left over from an earlier run', async () => {
    factory.getInstances.mockReturnValue([
      instance as unknown as ReturnType<typeof factory.start>,
    ]);
    endFastingActivity();
    await settle();

    expect(instance.end).toHaveBeenCalledWith('immediate');
  });
});
