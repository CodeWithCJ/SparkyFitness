import { HEALTH_TREND_KEYS } from '../../src/constants/healthTrends';
import {
  resolveHealthTrendOrder,
  selectTrendsShownByFeature,
  selectVisibleHealthTrends,
} from '../../src/utils/healthTrendPreferences';

describe('resolveHealthTrendOrder', () => {
  test('returns a saved order verbatim when it covers every registered key', () => {
    const savedOrder = [
      'sleep',
      'steps',
      'hydration',
      'weight',
      'calories',
      'heartRate',
      'vo2max',
      'mood',
      'bloodPressure',
      'expenditure',
    ];

    expect(resolveHealthTrendOrder(savedOrder)).toEqual(savedOrder);
  });

  test('appends registry keys the saved order never knew about', () => {
    // An order written before hydration/calories were registered must still reach them,
    // at the end, in registry order.
    expect(resolveHealthTrendOrder(['steps', 'weight', 'sleep'])).toEqual([
      'steps',
      'weight',
      'sleep',
      'hydration',
      'calories',
      'heartRate',
      'vo2max',
      'mood',
      'bloodPressure',
      'expenditure',
    ]);
  });

  test('drops keys no longer in the registry and preserves the rest', () => {
    expect(resolveHealthTrendOrder(['steps', 'ghost', 'weight'])).not.toContain(
      'ghost'
    );
    expect(resolveHealthTrendOrder(['steps', 'ghost', 'weight'])).toEqual([
      'steps',
      'weight',
      'sleep',
      'hydration',
      'calories',
      'heartRate',
      'vo2max',
      'mood',
      'bloodPressure',
      'expenditure',
    ]);
  });

  test('de-duplicates a corrupted saved order', () => {
    const resolvedOrder = resolveHealthTrendOrder(['steps', 'steps', 'weight']);

    expect(resolvedOrder.filter((key) => key === 'steps')).toHaveLength(1);
    expect(resolvedOrder).toEqual([
      'steps',
      'weight',
      'sleep',
      'hydration',
      'calories',
      'heartRate',
      'vo2max',
      'mood',
      'bloodPressure',
      'expenditure',
    ]);
  });

  test('returns the full default order for an empty saved order', () => {
    expect(resolveHealthTrendOrder([])).toEqual([...HEALTH_TREND_KEYS]);
  });
});

describe('selectVisibleHealthTrends', () => {
  test('removes hidden keys and keeps the user order', () => {
    expect(
      selectVisibleHealthTrends(['sleep', 'steps', 'weight'], ['steps'])
    ).toEqual(['sleep', 'weight']);
  });

  test('returns nothing when every key is hidden', () => {
    expect(
      selectVisibleHealthTrends([...HEALTH_TREND_KEYS], [...HEALTH_TREND_KEYS])
    ).toEqual([]);
  });
});

describe('selectTrendsShownByFeature', () => {
  test('removes a graph whose feature is off and keeps the order', () => {
    expect(
      selectTrendsShownByFeature(
        ['steps', 'bloodPressure', 'weight'],
        (feature) => feature !== 'bloodPressure'
      )
    ).toEqual(['steps', 'weight']);
  });

  test('keeps every graph while its feature is on', () => {
    expect(
      selectTrendsShownByFeature(['steps', 'bloodPressure'], () => true)
    ).toEqual(['steps', 'bloodPressure']);
  });

  test('never removes a graph that belongs to no feature', () => {
    expect(
      selectTrendsShownByFeature([...HEALTH_TREND_KEYS], () => false)
    ).toEqual(HEALTH_TREND_KEYS.filter((key) => key !== 'bloodPressure'));
  });
});
