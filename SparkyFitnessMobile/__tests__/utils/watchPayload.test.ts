jest.mock('../../modules/watch-connectivity', () => ({
  __esModule: true,
  default: {
    isSupported: jest.fn(() => true),
    isPaired: jest.fn(() => true),
  },
}));

import {
  finiteNumberOr,
  finiteNumberOrNull,
  finiteNumberOrUndefined,
  isWatchPairedForSend,
} from '../../src/utils/watchPayload';

const mockWatch = (
  jest.requireMock('../../modules/watch-connectivity') as {
    default: {
      isSupported: jest.Mock;
      isPaired: jest.Mock;
    };
  }
).default;

describe('watchPayload helpers', () => {
  beforeEach(() => {
    mockWatch.isSupported.mockReturnValue(true);
    mockWatch.isPaired.mockReturnValue(true);
  });

  it('keeps finite numbers and drops NaN, Infinity, -Infinity, null and undefined', () => {
    expect(finiteNumberOrNull(0)).toBe(0);
    expect(finiteNumberOrNull(-12.5)).toBe(-12.5);
    expect(finiteNumberOrNull(NaN)).toBeNull();
    expect(finiteNumberOrNull(Infinity)).toBeNull();
    expect(finiteNumberOrNull(-Infinity)).toBeNull();
    expect(finiteNumberOrNull(null)).toBeNull();
    expect(finiteNumberOrNull(undefined)).toBeNull();

    expect(finiteNumberOrUndefined(42)).toBe(42);
    expect(finiteNumberOrUndefined(NaN)).toBeUndefined();
    expect(finiteNumberOrUndefined(Infinity)).toBeUndefined();
    expect(finiteNumberOrUndefined(-Infinity)).toBeUndefined();
    expect(finiteNumberOrUndefined(null)).toBeUndefined();
    expect(finiteNumberOrUndefined(undefined)).toBeUndefined();

    expect(finiteNumberOr(7, 99)).toBe(7);
    expect(finiteNumberOr(NaN, 99)).toBe(99);
    expect(finiteNumberOr(Infinity, 99)).toBe(99);
    expect(finiteNumberOr(-Infinity, 99)).toBe(99);
    expect(finiteNumberOr(null, 99)).toBe(99);
    expect(finiteNumberOr(undefined, 99)).toBe(99);
  });

  it('requires both watch support and pairing for outbound sends', () => {
    expect(isWatchPairedForSend()).toBe(true);

    mockWatch.isPaired.mockReturnValue(false);
    expect(isWatchPairedForSend()).toBe(false);

    mockWatch.isSupported.mockReturnValue(false);
    mockWatch.isPaired.mockReturnValue(true);
    expect(isWatchPairedForSend()).toBe(false);
  });
});
