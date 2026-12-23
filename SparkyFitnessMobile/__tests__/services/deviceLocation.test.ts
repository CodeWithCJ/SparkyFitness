const mockGetCurrentPositionAsync = jest.fn();
const mockGetLastKnownPositionAsync = jest.fn();
const mockNextGetPosition = jest.fn();
let mockPlayServicesAvailable = true;
let mockPlatformOS = 'ios';

jest.mock('expo-location', () => ({
  getCurrentPositionAsync: (...args: unknown[]) =>
    mockGetCurrentPositionAsync(...args),
  getLastKnownPositionAsync: (...args: unknown[]) =>
    mockGetLastKnownPositionAsync(...args),
}));
jest.mock('expo-location/next', () => ({
  LocationProfile: { OTHER_NAVIGATION: 'otherNavigation' },
  Location: {
    getPosition: (...args: unknown[]) => mockNextGetPosition(...args),
  },
}));
jest.mock('../../modules/play-services', () => ({
  isGooglePlayServicesAvailable: () => mockPlayServicesAvailable,
}));
jest.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mockPlatformOS;
    },
  },
}));

type DeviceLocationModule =
  typeof import('../../src/services/location/deviceLocation');

function loadDeviceLocation(): DeviceLocationModule {
  let loaded: DeviceLocationModule | undefined;
  jest.isolateModules(() => {
    loaded =
      require('../../src/services/location/deviceLocation') as DeviceLocationModule;
  });
  if (!loaded) throw new Error('deviceLocation did not load');
  return loaded;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPlatformOS = 'android';
  mockPlayServicesAvailable = true;
  mockGetCurrentPositionAsync.mockResolvedValue({
    coords: { latitude: 48.1, longitude: 11.5 },
  });
  mockGetLastKnownPositionAsync.mockResolvedValue({
    coords: { latitude: 49.1, longitude: 12.5 },
  });
  mockNextGetPosition.mockResolvedValue({
    coordinates: { latitude: 50.1, longitude: 13.5 },
    timestamp: Date.now(),
  });
});

describe('deviceLocation', () => {
  it('uses the legacy API when Play Services is available', async () => {
    const deviceLocation = loadDeviceLocation();

    expect(deviceLocation.usesFrameworkLocation()).toBe(false);
    expect(deviceLocation.isAndroidPlatform()).toBe(true);
    await expect(deviceLocation.getCurrentPosition()).resolves.toEqual({
      latitude: 48.1,
      longitude: 11.5,
    });
    await expect(deviceLocation.getLastKnownPosition()).resolves.toEqual({
      latitude: 49.1,
      longitude: 12.5,
    });
    expect(mockGetCurrentPositionAsync).toHaveBeenCalledWith({});
    expect(mockGetLastKnownPositionAsync).toHaveBeenCalledWith();
    expect(mockNextGetPosition).not.toHaveBeenCalled();
  });

  it('uses expo-location/next on Android without Play Services', async () => {
    mockPlayServicesAvailable = false;
    const deviceLocation = loadDeviceLocation();

    expect(deviceLocation.usesFrameworkLocation()).toBe(true);
    await expect(deviceLocation.getCurrentPosition()).resolves.toEqual({
      latitude: 50.1,
      longitude: 13.5,
    });
    expect(mockNextGetPosition).toHaveBeenLastCalledWith({
      profile: 'otherNavigation',
      timeout: 30,
      maxCachedAge: 60,
    });
    await expect(deviceLocation.getLastKnownPosition()).resolves.toEqual({
      latitude: 50.1,
      longitude: 13.5,
    });
    expect(mockNextGetPosition).toHaveBeenLastCalledWith({ timeout: 0 });
    expect(mockGetCurrentPositionAsync).not.toHaveBeenCalled();
    expect(mockGetLastKnownPositionAsync).not.toHaveBeenCalled();
  });

  it('uses the legacy API on iOS even without Play Services', async () => {
    mockPlatformOS = 'ios';
    mockPlayServicesAvailable = false;
    const deviceLocation = loadDeviceLocation();

    expect(deviceLocation.usesFrameworkLocation()).toBe(false);
    expect(deviceLocation.isAndroidPlatform()).toBe(false);
    await deviceLocation.getLastKnownPosition();

    expect(mockGetLastKnownPositionAsync).toHaveBeenCalled();
    expect(mockNextGetPosition).not.toHaveBeenCalled();
  });

  it('returns null when the framework provider has no position', async () => {
    mockPlayServicesAvailable = false;
    mockNextGetPosition.mockResolvedValue(null);
    const deviceLocation = loadDeviceLocation();

    await expect(deviceLocation.getCurrentPosition()).resolves.toBeNull();
    await expect(deviceLocation.getLastKnownPosition()).resolves.toBeNull();
  });

  it('rejects a cached framework fix older than a minute as the current position', async () => {
    mockPlayServicesAvailable = false;
    mockNextGetPosition.mockResolvedValue({
      coordinates: { latitude: 50.1, longitude: 13.5 },
      timestamp: Date.now() - 61_000,
    });
    const deviceLocation = loadDeviceLocation();

    await expect(deviceLocation.getCurrentPosition()).resolves.toBeNull();
    await expect(deviceLocation.getLastKnownPosition()).resolves.toEqual({
      latitude: 50.1,
      longitude: 13.5,
    });
  });

  it('returns null when the legacy API has no last known position', async () => {
    mockGetLastKnownPositionAsync.mockResolvedValue(null);
    const deviceLocation = loadDeviceLocation();

    await expect(deviceLocation.getLastKnownPosition()).resolves.toBeNull();
  });

  it('caches the choice for the life of the process', () => {
    const deviceLocation = loadDeviceLocation();

    expect(deviceLocation.usesFrameworkLocation()).toBe(false);
    mockPlayServicesAvailable = false;
    expect(deviceLocation.usesFrameworkLocation()).toBe(false);
  });
});
