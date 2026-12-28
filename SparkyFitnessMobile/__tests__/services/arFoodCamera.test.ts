import React from 'react';
import { Platform, View } from 'react-native';

const mockRequireOptionalNativeModule = jest.fn();
const mockRequireNativeView = jest.fn();

jest.mock('expo', () => ({
  NativeModule: class {},
  requireOptionalNativeModule: (...args: unknown[]) =>
    mockRequireOptionalNativeModule(...args),
  requireNativeView: (...args: unknown[]) => mockRequireNativeView(...args),
}));

type ArFoodCameraModule = typeof import('../../modules/ar-food-camera');
type ArScaleStatus = import('../../modules/ar-food-camera').ArScaleStatus;

function loadArFoodCameraModule(): ArFoodCameraModule {
  let loaded: ArFoodCameraModule | undefined;
  jest.isolateModules(() => {
    loaded = require('../../modules/ar-food-camera') as ArFoodCameraModule;
  });
  if (!loaded) throw new Error('ar-food-camera module did not load');
  return loaded;
}

describe('ar-food-camera wrapper', () => {
  const originalOS = Platform.OS;

  afterEach(() => {
    Platform.OS = originalOS;
    jest.clearAllMocks();
  });

  test('is unsupported on Android even when the native module exists', async () => {
    Platform.OS = 'android';
    const native = { isSupported: jest.fn(() => true), capture: jest.fn() };
    mockRequireOptionalNativeModule.mockReturnValue(native);
    const mod = loadArFoodCameraModule();

    expect(mod.isArScaleSupported()).toBe(false);
    await expect(mod.captureArFoodPhoto()).resolves.toBeNull();
    expect(native.isSupported).not.toHaveBeenCalled();
    expect(native.capture).not.toHaveBeenCalled();
  });

  test('is unsupported when the native module is missing or the device does not support ARKit', async () => {
    Platform.OS = 'ios';
    mockRequireOptionalNativeModule.mockReturnValue(null);
    const missing = loadArFoodCameraModule();
    expect(missing.isArScaleSupported()).toBe(false);
    await expect(missing.captureArFoodPhoto()).resolves.toBeNull();

    const unsupportedNative = {
      isSupported: jest.fn(() => false),
      capture: jest.fn(),
    };
    mockRequireOptionalNativeModule.mockReturnValue(unsupportedNative);
    const simulator = loadArFoodCameraModule();
    expect(simulator.isArScaleSupported()).toBe(false);
    await expect(simulator.captureArFoodPhoto()).resolves.toBeNull();
    expect(unsupportedNative.capture).not.toHaveBeenCalled();
  });

  test('captures on a supported iPhone and returns the image and scale metadata', async () => {
    Platform.OS = 'ios';
    const payload = {
      imageUri: 'file:///tmp/ar-food.jpg',
      scaleMetadata: {
        planeDetected: true,
        cameraDistanceCm: 60,
        frameWidthCm: 42,
        frameHeightCm: 31.5,
        tiltDegrees: 12,
      },
    };
    const native = {
      isSupported: jest.fn(() => true),
      capture: jest.fn().mockResolvedValue(payload),
    };
    mockRequireOptionalNativeModule.mockReturnValue(native);
    const mod = loadArFoodCameraModule();

    expect(mod.isArScaleSupported()).toBe(true);
    await expect(mod.captureArFoodPhoto()).resolves.toEqual(payload);
    expect(native.capture).toHaveBeenCalledTimes(1);
  });

  test('returns null from capture when the native call fails or returns nothing', async () => {
    Platform.OS = 'ios';
    const native = {
      isSupported: jest.fn(() => true),
      capture: jest
        .fn()
        .mockRejectedValueOnce(new Error('no frame'))
        .mockResolvedValueOnce(null),
    };
    mockRequireOptionalNativeModule.mockReturnValue(native);
    const mod = loadArFoodCameraModule();

    await expect(mod.captureArFoodPhoto()).resolves.toBeNull();
    await expect(mod.captureArFoodPhoto()).resolves.toBeNull();
  });

  test('scaleMetadataToContext requires a detected plane with positive dimensions', () => {
    const mod = loadArFoodCameraModule();

    expect(
      mod.scaleMetadataToContext({
        planeDetected: true,
        frameWidthCm: 42,
        frameHeightCm: 31.5,
        cameraDistanceCm: 60,
        tiltDegrees: 10,
      })
    ).toEqual({
      frameWidthCm: 42,
      frameHeightCm: 31.5,
      cameraDistanceCm: 60,
      tiltDegrees: 10,
    });

    expect(
      mod.scaleMetadataToContext({
        planeDetected: true,
        frameWidthCm: 42,
        frameHeightCm: 31.5,
        cameraDistanceCm: null,
        tiltDegrees: null,
      })
    ).toEqual({ frameWidthCm: 42, frameHeightCm: 31.5 });

    expect(
      mod.scaleMetadataToContext({
        planeDetected: false,
        frameWidthCm: 42,
        frameHeightCm: 31.5,
        cameraDistanceCm: 60,
        tiltDegrees: 10,
      })
    ).toBeNull();
    expect(
      mod.scaleMetadataToContext({
        planeDetected: true,
        frameWidthCm: 0,
        frameHeightCm: 31.5,
        cameraDistanceCm: null,
        tiltDegrees: 10,
      })
    ).toBeNull();
    expect(mod.scaleMetadataToContext(null)).toBeNull();
  });

  test('view falls back to an inert placeholder and maps native scale events when supported', () => {
    Platform.OS = 'ios';
    mockRequireOptionalNativeModule.mockReturnValue({
      isSupported: () => true,
      capture: jest.fn(),
    });
    const NativeStub = () => null;
    mockRequireNativeView.mockReturnValue(NativeStub);
    const mod = loadArFoodCameraModule();

    const onScaleStatus = jest.fn();
    const element = mod.ArFoodCameraView({
      style: { flex: 1 },
      onScaleStatus,
    }) as React.ReactElement<{
      onScaleStatus?: (event: { nativeEvent: ArScaleStatus }) => void;
    }>;
    expect(mockRequireNativeView).toHaveBeenCalledWith('ArFoodCamera');
    expect(element.type).toBe(NativeStub);
    const status: ArScaleStatus = {
      available: true,
      planeDetected: true,
      cameraDistanceCm: 60,
      frameWidthCm: 42,
      frameHeightCm: 31.5,
      tiltDegrees: 8,
    };
    element.props.onScaleStatus?.({ nativeEvent: status });
    expect(onScaleStatus).toHaveBeenCalledWith(status);

    // A fresh module instance with no native module renders an inert View.
    mockRequireOptionalNativeModule.mockReturnValue(null);
    const fallback = loadArFoodCameraModule();
    const fallbackElement = fallback.ArFoodCameraView({
      style: { flex: 1 },
      onScaleStatus,
    });
    expect(fallbackElement.type).toBe(View);
  });
});
