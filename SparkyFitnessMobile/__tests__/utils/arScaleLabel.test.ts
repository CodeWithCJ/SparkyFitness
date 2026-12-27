import { arScaleHint, formatArLength } from '../../src/utils/arScaleLabel';

describe('arScaleLabel', () => {
  it('formats a length in the chosen unit', () => {
    expect(formatArLength(21.94, 'cm')).toBe('21.9');
    expect(formatArLength(25.4, 'inches')).toBe('10');
  });

  it.each([
    [null, 'findTable'],
    [
      { planeDetected: false, tiltDegrees: 10, cameraDistanceCm: null },
      'findTable',
    ],
    [
      { planeDetected: false, tiltDegrees: 70, cameraDistanceCm: null },
      'tiltDown',
    ],
    [
      { planeDetected: false, tiltDegrees: 35, cameraDistanceCm: null },
      'tiltDown',
    ],
    [
      { planeDetected: true, tiltDegrees: 5, cameraDistanceCm: 15 },
      'moveHigher',
    ],
    [{ planeDetected: true, tiltDegrees: 5, cameraDistanceCm: 30 }, null],
  ])('hints for %j', (status, hint) => {
    expect(arScaleHint(status)).toBe(hint);
  });
});
