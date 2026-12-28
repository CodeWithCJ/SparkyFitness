import {
  activityChartOverlay,
  withActivityChartOverlay,
} from '../../src/utils/activityChartOverlays';

describe('withActivityChartOverlay', () => {
  it('sets an overlay for one sport and chart', () => {
    expect(
      withActivityChartOverlay({}, 'running', 'pace', 'heartRate')
    ).toEqual({ running: { pace: 'heartRate' } });
  });

  it('keeps other charts and sports', () => {
    const next = withActivityChartOverlay(
      { running: { pace: 'heartRate' }, cycling: { power: 'heartRate' } },
      'running',
      'elevation',
      'pace'
    );
    expect(next).toEqual({
      running: { pace: 'heartRate', elevation: 'pace' },
      cycling: { power: 'heartRate' },
    });
  });

  it('clears with null and drops a sport left with nothing', () => {
    const overlays = { running: { pace: 'heartRate' as const } };
    expect(withActivityChartOverlay(overlays, 'running', 'pace', null)).toEqual(
      {}
    );
  });

  it('never stores a chart laid over itself', () => {
    expect(withActivityChartOverlay({}, 'running', 'pace', 'pace')).toEqual({});
  });
});

describe('activityChartOverlay', () => {
  const overlays = { running: { pace: 'heartRate' as const } };

  it('returns the remembered overlay for the sport', () => {
    expect(
      activityChartOverlay(overlays, 'running', 'pace', ['pace', 'heartRate'])
    ).toBe('heartRate');
  });

  it('is none for another sport', () => {
    expect(
      activityChartOverlay(overlays, 'cycling', 'pace', ['pace', 'heartRate'])
    ).toBeNull();
  });

  it('is none when this session has no such metric', () => {
    expect(
      activityChartOverlay(overlays, 'running', 'pace', ['pace', 'power'])
    ).toBeNull();
  });
});
