import {
  describeArScale,
  logArCapture,
  logArEstimate,
} from '../../src/services/arScaleLog';
import { addLog } from '../../src/services/LogService';
import type { ArScaleMetadata } from '../../modules/ar-food-camera';
import type { FoodPhotoEstimateResponse } from '@workspace/shared';

jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

const measured: ArScaleMetadata = {
  planeDetected: true,
  cameraDistanceCm: 45,
  frameWidthCm: 44.7,
  frameHeightCm: 59.6,
  tiltDegrees: 6.2,
  diagnostics: {
    state: 'ready',
    source: 'plane',
    planesInView: 2,
    trackedPoints: 130,
    readings: 6,
    spreadMm: 3.1,
    travelCm: 14,
    tableBelowCm: 44.7,
    photo: 'still',
    photoPixels: '4032x3024',
    error: null,
  },
};

describe('arScaleLog', () => {
  beforeEach(() => jest.clearAllMocks());

  it('describes how a scale was read', () => {
    expect(describeArScale(measured)).toBe(
      'ready | tilt 6.2° | photo 44.7 cm x 59.6 cm, 45 cm away | from plane (2 planes, 130 points) | table 44.7 cm below, 6 readings within 3.1 mm, moved 14 cm | still 4032x3024'
    );
  });

  it('warns with the reason when a photo has no scale', () => {
    logArCapture({
      ...measured,
      planeDetected: false,
      diagnostics: {
        ...measured.diagnostics!,
        state: 'readings disagree',
        photo: 'video',
        photoPixels: '1920x1440',
        error: 'still timed out',
      },
    });
    const [message, level] = jest.mocked(addLog).mock.calls[0];
    expect(level).toBe('WARNING');
    expect(message).toContain('readings disagree');
    expect(message).not.toContain('away');
    expect(message).toContain('video 1920x1440 | error: still timed out');
  });

  it('copes with a build that sends no diagnostics', () => {
    expect(
      describeArScale({
        planeDetected: false,
        cameraDistanceCm: null,
        frameWidthCm: null,
        frameHeightCm: null,
        tiltDegrees: null,
      })
    ).toBe('no scale | tilt ?°');
  });

  it('logs only the item count, nothing from the meal', () => {
    logArEstimate({
      items: [
        {
          name: 'Secret stew',
          estimated_grams: 180,
          item_confidence: 'medium',
          length_cm: 12,
          width_cm: 8,
        },
      ],
    } as FoodPhotoEstimateResponse);
    expect(addLog).toHaveBeenCalledWith(
      '[AR Scale] AI result: 1 items',
      'INFO'
    );
  });
});
