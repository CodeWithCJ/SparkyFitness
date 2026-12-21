import {
  enableContinuousFocus,
  pickDefaultCameraId,
  resolveCameraId,
  stopMediaStream,
} from '@/lib/scannerEngines/cameraSelection';

const cam = (deviceId: string, label: string) => ({ deviceId, label });

describe('stopMediaStream', () => {
  it('stops every track of the stream', () => {
    const tracks = [{ stop: jest.fn() }, { stop: jest.fn() }];
    stopMediaStream({
      getTracks: () => tracks,
    } as unknown as MediaStream);
    tracks.forEach((track) => expect(track.stop).toHaveBeenCalledTimes(1));
  });

  it('ignores a missing stream', () => {
    expect(() => stopMediaStream(undefined)).not.toThrow();
  });
});

describe('pickDefaultCameraId', () => {
  it('prefers the main back camera over ultra wide and telephoto', () => {
    const devices = [
      cam('ultra', 'Back Ultra Wide Camera'),
      cam('tele', 'Back Telephoto Camera'),
      cam('main', 'Back Camera'),
      cam('front', 'Front Camera'),
    ];
    expect(pickDefaultCameraId(devices, 'back')).toBe('main');
  });

  it('prefers the main back camera over virtual multi-lens cameras', () => {
    const devices = [
      cam('triple', 'Back Triple Camera'),
      cam('dual', 'Back Dual Wide Camera'),
      cam('main', 'Back Camera'),
    ];
    expect(pickDefaultCameraId(devices, 'back')).toBe('main');
  });

  it('handles Android-style labels', () => {
    const devices = [
      cam('front', 'camera2 1, facing front'),
      cam('back', 'camera2 0, facing back'),
    ];
    expect(pickDefaultCameraId(devices, 'back')).toBe('back');
    expect(pickDefaultCameraId(devices, 'front')).toBe('front');
  });

  it('picks the front camera when front is requested', () => {
    const devices = [
      cam('back', 'Back Camera'),
      cam('front-ultra', 'Front Ultra Wide Camera'),
      cam('front', 'Front Camera'),
    ];
    expect(pickDefaultCameraId(devices, 'front')).toBe('front');
  });

  it('falls back to the first device when labels are empty', () => {
    const devices = [cam('a', ''), cam('b', '')];
    expect(pickDefaultCameraId(devices, 'back')).toBe('a');
  });

  it('returns an empty string with no devices', () => {
    expect(pickDefaultCameraId([], 'back')).toBe('');
  });
});

describe('resolveCameraId', () => {
  const devices = [
    cam('ultra', 'Back Ultra Wide Camera'),
    cam('main', 'Back Camera'),
  ];

  it('keeps a saved camera that still exists', () => {
    expect(resolveCameraId(devices, 'back', 'ultra')).toBe('ultra');
  });

  it('falls back to the default when the saved camera is stale', () => {
    expect(resolveCameraId(devices, 'back', 'gone')).toBe('main');
  });

  it('uses the default when nothing is saved', () => {
    expect(resolveCameraId(devices, 'back', '')).toBe('main');
  });
});

describe('enableContinuousFocus', () => {
  it('applies continuous focus when supported', async () => {
    const applyConstraints = jest.fn().mockResolvedValue(undefined);
    const track = {
      getCapabilities: () => ({ focusMode: ['manual', 'continuous'] }),
      applyConstraints,
    } as unknown as MediaStreamTrack;
    await expect(enableContinuousFocus(track)).resolves.toBe(true);
    expect(applyConstraints).toHaveBeenCalledWith({
      advanced: [{ focusMode: 'continuous' }],
    });
  });

  it('does nothing when continuous focus is unsupported', async () => {
    const applyConstraints = jest.fn();
    const track = {
      getCapabilities: () => ({}),
      applyConstraints,
    } as unknown as MediaStreamTrack;
    await expect(enableContinuousFocus(track)).resolves.toBe(false);
    expect(applyConstraints).not.toHaveBeenCalled();
  });

  it('does not throw when getCapabilities is missing or fails', async () => {
    await expect(enableContinuousFocus({} as MediaStreamTrack)).resolves.toBe(
      false
    );
    const track = {
      getCapabilities: () => ({ focusMode: ['continuous'] }),
      applyConstraints: jest.fn().mockRejectedValue(new Error('nope')),
    } as unknown as MediaStreamTrack;
    await expect(enableContinuousFocus(track)).resolves.toBe(false);
  });
});
