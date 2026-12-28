import type { TFunction } from 'i18next';
import { rateDisplay, speedFromPace } from '../../src/utils/rideSpeed';
import { cadenceText } from '../../src/utils/cardioSessionStats';
import { checkInCue, splitCue } from '../../src/utils/recordingCues';

const t = ((_key: string, options: Record<string, unknown>) =>
  String(options.defaultValue).replace(/{{(\w+)}}/g, (_m, name: string) =>
    String(options[name])
  )) as unknown as TFunction;

describe('ride speed', () => {
  it('turns seconds per unit into speed', () => {
    expect(speedFromPace(150)).toBe(24);
    expect(speedFromPace(null)).toBeNull();
    expect(speedFromPace(0)).toBeNull();
    expect(speedFromPace(4000)).toBeNull();
  });

  it('shows a ride as speed and a run as pace', () => {
    expect(rateDisplay(t, true, 'km').text(150)).toBe('24.0 km/h');
    expect(rateDisplay(t, true, 'miles').text(240)).toBe('15.0 mph');
    expect(rateDisplay(t, false, 'km').text(300)).toBe('5:00 /km');
    expect(rateDisplay(t, true, 'km').format(null)).toBe('—');
  });

  it('says speed in the voice cues of a ride', () => {
    const split = splitCue(t, {
      completed: 2,
      totalSeconds: 300,
      splitSeconds: 150,
      unit: 'km',
      isRide: true,
    });
    expect(split).toContain('at 24.0 kilometers per hour');
    const checkIn = checkInCue(t, {
      totalSeconds: 600,
      distanceMeters: 4000,
      secondsPerUnit: 150,
      unit: 'km',
      isRide: true,
    });
    expect(checkIn).toContain('Average speed 24.0 kilometers per hour');
  });
});

describe('cadenceText', () => {
  it('reads a ride in rpm and a run in spm', () => {
    expect(cadenceText(t, 88, true)).toBe('88 rpm');
    expect(cadenceText(t, 172, false)).toBe('172 spm');
  });
});
