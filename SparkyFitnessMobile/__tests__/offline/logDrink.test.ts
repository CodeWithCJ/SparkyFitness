import {
  logDrinkOrQueue,
  removeDrinkOrQueue,
  logCustomAmountOrQueue,
} from '../../src/offline/logDrink';
import {
  setServerKnownUnreachable,
  subscribeOfflineFallbackUsed,
} from '../../src/offline/connection';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import {
  changeWaterIntake,
  logCustomWaterAmount,
} from '../../src/services/api/measurementsApi';
import { ApiError } from '../../src/services/api/errors';
import { TimeoutError } from '../../src/utils/concurrency';

jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
jest.mock('../../src/services/api/measurementsApi', () => ({
  changeWaterIntake: jest.fn(),
  logCustomWaterAmount: jest.fn(),
}));
const mockQueue = jest.fn();
const mockRemoveOffline = jest.fn();
const mockQueueCustom = jest.fn();
jest.mock('../../src/offline/waterHandOver', () => ({
  queueWaterDrink: (...args: unknown[]) => mockQueue(...args),
  removeLatestDrinkOffline: (...args: unknown[]) => mockRemoveOffline(...args),
  queueWaterCustomAmount: (...args: unknown[]) => mockQueueCustom(...args),
}));

const mockChange = changeWaterIntake as jest.MockedFunction<
  typeof changeWaterIntake
>;
const mockLogCustom = logCustomWaterAmount as jest.MockedFunction<
  typeof logCustomWaterAmount
>;

describe('logDrinkOrQueue', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQueue.mockReset();
  });

  it('returns the server answer when the drink is logged', async () => {
    const response = { id: 'x', water_ml: 500, entry_date: '2026-11-21' };
    mockChange.mockResolvedValue(response);

    expect(await logDrinkOrQueue('2026-11-21', 4)).toEqual({
      queued: false,
      response,
    });
    expect(mockChange).toHaveBeenCalledWith({
      entryDate: '2026-11-21',
      changeDrinks: 1,
      containerId: 4,
      clientId: expect.any(String),
    });
    expect(mockQueue).not.toHaveBeenCalled();
  });

  it('keeps the drink under the key the failed request carried', async () => {
    mockChange.mockRejectedValue(new TypeError('Network request failed'));
    mockQueue.mockResolvedValue(true);

    expect(await logDrinkOrQueue('2026-11-21', 4)).toEqual({ queued: true });

    const sentKey = mockChange.mock.calls[0][0].clientId;
    expect(mockQueue).toHaveBeenCalledWith(
      sentKey,
      {
        entryDate: '2026-11-21',
        containerId: 4,
      },
      expect.any(Number)
    );
  });

  it('uses a fresh key for each drink', async () => {
    mockChange.mockRejectedValue(new TypeError('Network request failed'));
    mockQueue.mockResolvedValue(true);

    await logDrinkOrQueue('2026-11-21', 4);
    await logDrinkOrQueue('2026-11-21', 4);

    const [first, second] = mockChange.mock.calls.map(
      ([args]) => args.clientId
    );
    expect(first).not.toBe(second);
  });

  it('does not keep a drink after a timeout, since the server may have it', async () => {
    mockChange.mockRejectedValue(new TimeoutError('Request', 1000));

    await expect(logDrinkOrQueue('2026-11-21', 4)).rejects.toBeInstanceOf(
      TimeoutError
    );
    expect(mockQueue).not.toHaveBeenCalled();
  });

  it('passes on a refusal from the server', async () => {
    mockChange.mockRejectedValue(new ApiError('bad', 400));

    await expect(logDrinkOrQueue('2026-11-21', 4)).rejects.toBeInstanceOf(
      ApiError
    );
    expect(mockQueue).not.toHaveBeenCalled();
  });

  it('reports the failure when the drink could not be kept either', async () => {
    mockChange.mockRejectedValue(new TypeError('Network request failed'));
    mockQueue.mockResolvedValue(false);

    await expect(logDrinkOrQueue('2026-11-21', 4)).rejects.toBeInstanceOf(
      TypeError
    );
  });
});

describe('removeDrinkOrQueue', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRemoveOffline.mockReset();
  });

  it('returns the server answer when the drink is taken off', async () => {
    const response = { id: 'x', water_ml: 250, entry_date: '2026-11-21' };
    mockChange.mockResolvedValue(response);

    expect(await removeDrinkOrQueue('2026-11-21', 4)).toEqual({
      kept: false,
      response,
    });
    expect(mockChange).toHaveBeenCalledWith({
      entryDate: '2026-11-21',
      changeDrinks: -1,
      containerId: 4,
    });
    expect(mockRemoveOffline).not.toHaveBeenCalled();
  });

  it('takes the latest drink off on the phone when the server was not reached', async () => {
    mockChange.mockRejectedValue(new TypeError('Network request failed'));
    mockRemoveOffline.mockResolvedValue('queued');

    expect(await removeDrinkOrQueue('2026-11-21', 4)).toEqual({
      kept: true,
      result: 'queued',
    });
    expect(mockRemoveOffline).toHaveBeenCalledWith(
      '2026-11-21',
      expect.any(Number)
    );
  });

  it('does nothing on the phone after a timeout, since the server may have removed it', async () => {
    mockChange.mockRejectedValue(new TimeoutError('Request', 1000));

    await expect(removeDrinkOrQueue('2026-11-21', 4)).rejects.toThrow();
    expect(mockRemoveOffline).not.toHaveBeenCalled();
  });

  it('passes a refusal on', async () => {
    mockChange.mockRejectedValue(new ApiError('no', 400));

    await expect(removeDrinkOrQueue('2026-11-21', 4)).rejects.toThrow();
    expect(mockRemoveOffline).not.toHaveBeenCalled();
  });
});

describe('logCustomAmountOrQueue', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQueueCustom.mockReset();
  });

  it('returns the server answer when the amount is logged', async () => {
    const response = { id: 'x', water_ml: 500, entry_date: '2026-11-21' };
    mockLogCustom.mockResolvedValue(response);

    expect(await logCustomAmountOrQueue('2026-11-21', 180)).toEqual({
      queued: false,
      response,
    });
    expect(mockLogCustom).toHaveBeenCalledWith({
      entryDate: '2026-11-21',
      waterMl: 180,
      clientId: expect.any(String),
    });
    expect(mockQueueCustom).not.toHaveBeenCalled();
  });

  it('keeps the amount under the key the failed request carried', async () => {
    mockLogCustom.mockRejectedValue(new TypeError('Network request failed'));
    mockQueueCustom.mockResolvedValue(true);

    expect(await logCustomAmountOrQueue('2026-11-21', 180)).toEqual({
      queued: true,
    });

    const sentKey = mockLogCustom.mock.calls[0][0].clientId;
    expect(mockQueueCustom).toHaveBeenCalledWith(
      sentKey,
      {
        entryDate: '2026-11-21',
        waterMl: 180,
      },
      expect.any(Number)
    );
  });

  it('does not keep the amount after a timeout, since the server may have it', async () => {
    mockLogCustom.mockRejectedValue(new TimeoutError('Request', 1000));

    await expect(
      logCustomAmountOrQueue('2026-11-21', 180)
    ).rejects.toBeInstanceOf(TimeoutError);
    expect(mockQueueCustom).not.toHaveBeenCalled();
  });

  it('passes on a refusal from the server', async () => {
    mockLogCustom.mockRejectedValue(new ApiError('bad', 400));

    await expect(
      logCustomAmountOrQueue('2026-11-21', 180)
    ).rejects.toBeInstanceOf(ApiError);
    expect(mockQueueCustom).not.toHaveBeenCalled();
  });
});

describe('when the server is already known unreachable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQueue.mockReset();
    mockRemoveOffline.mockReset();
    mockQueueCustom.mockReset();
    setServerKnownUnreachable(true);
  });

  afterEach(() => {
    setServerKnownUnreachable(false);
  });

  it('queues a drink without hitting the server', async () => {
    mockChange.mockRejectedValue(new ApiError('404 page not found', 404));
    mockQueue.mockResolvedValue(true);
    const fallbackUsed = jest.fn();
    const unsubscribe = subscribeOfflineFallbackUsed(fallbackUsed);
    try {
      expect(await logDrinkOrQueue('2026-11-21', 4)).toEqual({ queued: true });
      expect(mockChange).not.toHaveBeenCalled();
      expect(mockQueue).toHaveBeenCalledTimes(1);
      expect(fallbackUsed).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it('removes a drink on the phone without hitting the server', async () => {
    mockChange.mockRejectedValue(new ApiError('404 page not found', 404));
    mockRemoveOffline.mockResolvedValue('queued');

    expect(await removeDrinkOrQueue('2026-11-21', 4)).toEqual({
      kept: true,
      result: 'queued',
    });
    expect(mockChange).not.toHaveBeenCalled();
    expect(mockRemoveOffline).toHaveBeenCalledTimes(1);
  });

  it('queues a custom amount without hitting the server', async () => {
    mockLogCustom.mockRejectedValue(new ApiError('404 page not found', 404));
    mockQueueCustom.mockResolvedValue(true);

    expect(await logCustomAmountOrQueue('2026-11-21', 180)).toEqual({
      queued: true,
    });
    expect(mockLogCustom).not.toHaveBeenCalled();
    expect(mockQueueCustom).toHaveBeenCalledTimes(1);
  });

  it('does not fall through to the water API if the account changes while queueing', async () => {
    mockQueue.mockImplementationOnce(async () => {
      bumpAccountGeneration();
      return false;
    });
    mockRemoveOffline.mockImplementationOnce(async () => {
      bumpAccountGeneration();
      return 'none';
    });
    mockQueueCustom.mockImplementationOnce(async () => {
      bumpAccountGeneration();
      return false;
    });

    await expect(logDrinkOrQueue('2026-11-21', 4)).rejects.toThrow(
      'The account changed. Nothing was saved.'
    );
    await expect(removeDrinkOrQueue('2026-11-21', 4)).rejects.toThrow(
      'The account changed. Nothing was saved.'
    );
    await expect(logCustomAmountOrQueue('2026-11-21', 180)).rejects.toThrow(
      'The account changed. Nothing was saved.'
    );
    expect(mockChange).not.toHaveBeenCalled();
    expect(mockLogCustom).not.toHaveBeenCalled();
  });
});
