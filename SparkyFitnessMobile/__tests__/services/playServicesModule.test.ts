const mockRequireOptionalNativeModule = jest.fn();
let mockPlatformOS = 'ios';

jest.mock('expo', () => ({
  requireOptionalNativeModule: (...args: unknown[]) =>
    mockRequireOptionalNativeModule(...args),
}));
jest.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mockPlatformOS;
    },
  },
}));

type PlayServicesModule = typeof import('../../modules/play-services');

function loadPlayServices(): PlayServicesModule {
  let loaded: PlayServicesModule | undefined;
  jest.isolateModules(() => {
    loaded = require('../../modules/play-services') as PlayServicesModule;
  });
  if (!loaded) throw new Error('play-services module did not load');
  return loaded;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPlatformOS = 'android';
  mockRequireOptionalNativeModule.mockReset();
});

describe('play-services module wrapper', () => {
  it('returns true when the native module is absent', () => {
    mockRequireOptionalNativeModule.mockReturnValue(null);
    const playServices = loadPlayServices();

    expect(playServices.isGooglePlayServicesAvailable()).toBe(true);
  });

  it('returns the native answer when the module is present', () => {
    mockRequireOptionalNativeModule.mockReturnValue({
      isGooglePlayServicesAvailable: () => false,
    });
    const missing = loadPlayServices();
    expect(missing.isGooglePlayServicesAvailable()).toBe(false);

    mockRequireOptionalNativeModule.mockReturnValue({
      isGooglePlayServicesAvailable: () => true,
    });
    const present = loadPlayServices();
    expect(present.isGooglePlayServicesAvailable()).toBe(true);
  });

  it('returns true on iOS without touching the Android module', () => {
    mockPlatformOS = 'ios';
    mockRequireOptionalNativeModule.mockReturnValue({
      isGooglePlayServicesAvailable: () => false,
    });
    const playServices = loadPlayServices();

    expect(playServices.isGooglePlayServicesAvailable()).toBe(true);
    expect(mockRequireOptionalNativeModule).not.toHaveBeenCalled();
  });
});
