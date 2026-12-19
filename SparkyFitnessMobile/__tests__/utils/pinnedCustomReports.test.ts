import type { CustomReportResponse } from '@workspace/shared';
import {
  customReportPageKey,
  movePinnedCustomReport,
  MAX_PINNED_CUSTOM_REPORTS,
  selectPinnedCustomReports,
  withCustomReportPinned,
} from '../../src/utils/pinnedCustomReports';

const report = (id: string): CustomReportResponse =>
  ({ id, name: id }) as unknown as CustomReportResponse;

describe('withCustomReportPinned', () => {
  it('adds a new pin last and removes one', () => {
    expect(withCustomReportPinned(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(withCustomReportPinned(['a', 'b'], 'a', false)).toEqual(['b']);
  });

  it('keeps the place of a report that is already pinned', () => {
    expect(withCustomReportPinned(['a', 'b'], 'a', true)).toEqual(['a', 'b']);
  });

  it('does not pin past the limit', () => {
    const full = Array.from(
      { length: MAX_PINNED_CUSTOM_REPORTS },
      (_, i) => `r${i}`
    );
    expect(withCustomReportPinned(full, 'extra', true)).toEqual(full);
    // A pin can always be removed, then another added.
    expect(withCustomReportPinned(full, 'r0', false)).toHaveLength(
      MAX_PINNED_CUSTOM_REPORTS - 1
    );
  });
});

describe('selectPinnedCustomReports', () => {
  it('returns the pinned reports in the order pinned', () => {
    const reports = [report('a'), report('b'), report('c')];
    expect(
      selectPinnedCustomReports(reports, ['c', 'a']).map((item) => item.id)
    ).toEqual(['c', 'a']);
  });

  it('leaves out a pin whose report is gone', () => {
    expect(
      selectPinnedCustomReports([report('a')], ['gone', 'a']).map(
        (item) => item.id
      )
    ).toEqual(['a']);
  });
});

describe('customReportPageKey', () => {
  it('cannot clash with a built-in graph key', () => {
    expect(customReportPageKey('abc')).toBe('custom:abc');
  });
});

describe('movePinnedCustomReport', () => {
  it('swaps a pin with its neighbour', () => {
    expect(movePinnedCustomReport(['a', 'b', 'c'], 'b', -1)).toEqual([
      'b',
      'a',
      'c',
    ]);
    expect(movePinnedCustomReport(['a', 'b', 'c'], 'b', 1)).toEqual([
      'a',
      'c',
      'b',
    ]);
  });

  it('does nothing past either end or for an id that is not pinned', () => {
    expect(movePinnedCustomReport(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
    expect(movePinnedCustomReport(['a', 'b'], 'b', 1)).toEqual(['a', 'b']);
    expect(movePinnedCustomReport(['a', 'b'], 'z', 1)).toEqual(['a', 'b']);
  });

  it('does not change the list it is given', () => {
    const ids = ['a', 'b'];
    movePinnedCustomReport(ids, 'a', 1);
    expect(ids).toEqual(['a', 'b']);
  });
});
