import 'tsx/cjs';
import { ExpoConfig, ConfigContext } from 'expo/config';
import { nativeLanguageTags } from './src/localization/localeRegistry';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const {
  getIosAppGroup,
  DEV_BUNDLE_IDENTIFIER,
} = require('./app.identifiers.js');

const APP_NAME = 'SparkyFitness';
const APP_SLUG = 'sparkyfitnessmobile';
const ANDROID_PROD_BUNDLE_IDENTIFIER = 'com.SparkyApps.SparkyFitnessMobile';
const IOS_PROD_BUNDLE_IDENTIFIER = 'com.SparkyApps.SparkyFitnessMobile';
const DEV_APPLE_TEAM_ID = process.env.EXPO_DEV_APPLE_TEAM_ID || '';
const PROD_APPLE_TEAM_ID = process.env.EXPO_PROD_APPLE_TEAM_ID || '';
// Optional. With it, Android's route editors use Google Maps (still route
// previews stay on OpenStreetMap, see RoutePreviewMapSurface.android.tsx); without
// it, Android draws them over OpenStreetMap vector tiles with MapLibre, no key
// needed. iOS uses Apple Maps and needs no key either. Supply it from the
// build environment (an EAS secret, for instance), never from the repo.
const GOOGLE_MAPS_ANDROID_API_KEY =
  process.env.GOOGLE_MAPS_ANDROID_API_KEY || '';

// The project-owned tag link host; keep in step with ACTION_TAG_HOST in
// @workspace/shared and the SparkyFitnessTag site.
const TAG_HOST = 'tag.sparkyfitness.com';

const DEV_PACKAGE = DEV_BUNDLE_IDENTIFIER;
const PROD_PACKAGE = ANDROID_PROD_BUNDLE_IDENTIFIER;

const androidPermissions = [
  'android.permission.INTERNET',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.POST_PROMOTED_NOTIFICATIONS',
  'android.permission.health.READ_ACTIVE_CALORIES_BURNED',
  'android.permission.health.READ_BASAL_BODY_TEMPERATURE',
  'android.permission.health.READ_BASAL_METABOLIC_RATE',
  'android.permission.health.READ_BLOOD_GLUCOSE',
  'android.permission.health.READ_BLOOD_PRESSURE',
  'android.permission.health.READ_BODY_FAT',
  'android.permission.health.READ_BODY_TEMPERATURE',
  'android.permission.health.READ_BODY_WATER_MASS',
  'android.permission.health.READ_BONE_MASS',
  'android.permission.health.READ_CERVICAL_MUCUS',
  'android.permission.health.READ_CYCLING_PEDALING_CADENCE',
  'android.permission.health.READ_EXERCISE',
  // Route data is gated separately from READ_EXERCISE and is granted per
  // session through requestExerciseRoute's system dialog; the blanket
  // READ_EXERCISE_ROUTES_ALL is a restricted permission Google grants only to
  // allowlisted apps. READ_HEALTH_DATA_IN_BACKGROUND does not cover routes.
  'android.permission.health.READ_EXERCISE_ROUTES',
  'android.permission.health.READ_DISTANCE',
  'android.permission.health.READ_ELEVATION_GAINED',
  'android.permission.health.READ_FLOORS_CLIMBED',
  'android.permission.health.READ_HEART_RATE',
  'android.permission.health.READ_HEART_RATE_VARIABILITY',
  'android.permission.health.READ_HEIGHT',
  'android.permission.health.READ_HYDRATION',
  'android.permission.health.READ_NUTRITION',
  'android.permission.health.READ_LEAN_BODY_MASS',
  'android.permission.health.READ_INTERMENSTRUAL_BLEEDING',
  'android.permission.health.READ_MENSTRUATION',
  'android.permission.health.READ_MINDFULNESS',
  'android.permission.health.READ_OVULATION_TEST',
  'android.permission.health.READ_OXYGEN_SATURATION',
  'android.permission.health.READ_POWER',
  'android.permission.health.READ_RESPIRATORY_RATE',
  'android.permission.health.READ_RESTING_HEART_RATE',
  'android.permission.health.READ_SKIN_TEMPERATURE',
  'android.permission.health.READ_SLEEP',
  'android.permission.health.READ_SPEED',
  'android.permission.health.READ_STEPS',
  'android.permission.health.READ_STEPS_CADENCE',
  'android.permission.health.READ_TOTAL_CALORIES_BURNED',
  'android.permission.health.READ_VO2_MAX',
  'android.permission.health.READ_WEIGHT',
  'android.permission.health.READ_WHEELCHAIR_PUSHES',
  'android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND',
  'android.permission.health.READ_HEALTH_DATA_HISTORY',
  // Writeback (Sparky → Health Connect): nutrition + water. Production feature,
  // so these live in the base list (not the dev-only writes below).
  'android.permission.health.WRITE_NUTRITION',
  'android.permission.health.WRITE_HYDRATION',
  // Exercise write-back (#1750): one exercise session per diary workout, with
  // its active energy and distance.
  'android.permission.health.WRITE_EXERCISE',
  'android.permission.health.WRITE_ACTIVE_CALORIES_BURNED',
  'android.permission.health.WRITE_DISTANCE',
  // Body measurement write-back (#2465): the check-in's weight, body fat,
  // height, bone mass and body water.
  'android.permission.health.WRITE_WEIGHT',
  'android.permission.health.WRITE_BODY_FAT',
  'android.permission.health.WRITE_HEIGHT',
  'android.permission.health.WRITE_BONE_MASS',
  'android.permission.health.WRITE_BODY_WATER_MASS',
  // Estimated VO2 max write-back: the run-based estimate, one record per run day.
  'android.permission.health.WRITE_VO2_MAX',
  // Mindfulness write-back (#3885): meditation/mindfulness sessions.
  'android.permission.health.WRITE_MINDFULNESS',
  // Exact rest-complete alerts: without this special access (user-granted via
  // "Alarms & reminders" on Android 13+), expo-notifications falls back to
  // inexact alarms that the OS batches ~15s late.
  'android.permission.SCHEDULE_EXACT_ALARM',
];

const devAndroidPermissions = [
  'android.permission.health.WRITE_BASAL_BODY_TEMPERATURE',
  'android.permission.health.WRITE_BASAL_METABOLIC_RATE',
  'android.permission.health.WRITE_BLOOD_GLUCOSE',
  'android.permission.health.WRITE_BLOOD_PRESSURE',
  'android.permission.health.WRITE_BODY_TEMPERATURE',
  'android.permission.health.WRITE_CERVICAL_MUCUS',
  'android.permission.health.WRITE_CYCLING_PEDALING_CADENCE',
  'android.permission.health.WRITE_EXERCISE_ROUTE',
  'android.permission.health.WRITE_ELEVATION_GAINED',
  'android.permission.health.WRITE_FLOORS_CLIMBED',
  'android.permission.health.WRITE_HEART_RATE',
  // WRITE_HYDRATION moved to the base androidPermissions list (writeback feature).
  'android.permission.health.WRITE_LEAN_BODY_MASS',
  'android.permission.health.WRITE_INTERMENSTRUAL_BLEEDING',
  'android.permission.health.WRITE_MENSTRUATION',
  'android.permission.health.WRITE_OVULATION_TEST',
  'android.permission.health.WRITE_OXYGEN_SATURATION',
  'android.permission.health.WRITE_POWER',
  'android.permission.health.WRITE_RESPIRATORY_RATE',
  'android.permission.health.WRITE_RESTING_HEART_RATE',
  'android.permission.health.WRITE_SLEEP',
  'android.permission.health.WRITE_SPEED',
  'android.permission.health.WRITE_STEPS',
  'android.permission.health.WRITE_STEPS_CADENCE',
  'android.permission.health.WRITE_TOTAL_CALORIES_BURNED',
  'android.permission.health.WRITE_VO2_MAX',
  'android.permission.health.WRITE_WHEELCHAIR_PUSHES',
];

// eslint-disable-next-line @typescript-eslint/no-require-imports
const packageJson = require('./package.json');

export default ({ config }: ConfigContext): Partial<ExpoConfig> => {
  const environment = process.env.APP_VARIANT || 'dev';

  const isDev = environment === 'dev' || environment === 'development';

  // NFC tag links (#941) are on for production builds. A dev build keeps them
  // only when ENABLE_NFC_LINKS=1 (and it is signed with a paid team): a free
  // Personal Team cannot sign the NFC or Associated Domains capabilities, and
  // the tag site must list the dev app id (the maintainer's own is listed).
  const nfcLinks = !isDev || process.env.ENABLE_NFC_LINKS === '1';

  if (isDev) {
    androidPermissions.push(...devAndroidPermissions);
  }

  // Included in every build: dev builds need it for the debug CA overlay.
  const prodPlugins = ['./plugins/withNetworkSecurityConfig'];
  const nfcLinkPlugins = ['./plugins/withNfcTagIntent'];

  // Plugins only included in dev builds. The push-notification entitlement is
  // stripped because free Apple "Personal Team" accounts cannot sign a build
  // that declares the Push Notifications capability, and only local
  // notifications are used. See plugins/withoutPaidTeamEntitlements.ts (it also strips the NFC
  // entitlement, for the same reason).
  //
  // MUST be spread FIRST in the `plugins` array below, not last. For a given
  // mod type (e.g. "entitlements"), @expo/config-plugins wraps each newly
  // registered mod around the previously registered one and runs the NEW
  // one's function first, then delegates to the previous one — so execution
  // order is the REVERSE of registration order. Registering last (as this
  // used to) made our delete run FIRST, before expo-notifications/
  // expo-widgets had added `aps-environment` back, so it never actually
  // stripped anything. Registering first makes our delete run last, after
  // every other plugin has had its say — which is what "must come last"
  // actually requires.
  const devPlugins = [
    './plugins/withoutPaidTeamEntitlements',
    './plugins/withDevAppName',
  ];

  return {
    ...config,
    name: APP_NAME,
    slug: APP_SLUG,
    version: packageJson.version,
    locales: Object.fromEntries(
      nativeLanguageTags().map((language) => [
        language,
        `./locales/${language}.json`,
      ])
    ),
    ios: {
      bundleIdentifier: isDev
        ? DEV_BUNDLE_IDENTIFIER
        : IOS_PROD_BUNDLE_IDENTIFIER,
      appleTeamId: isDev ? DEV_APPLE_TEAM_ID : PROD_APPLE_TEAM_ID,
      // Universal app: runs natively on iPad. Screens centre their content in a
      // readable column on wide windows (src/components/ReadableWidthLayout.tsx).
      supportsTablet: true,
      infoPlist: {
        // iPhone follows the device (the `orientation` in app.json is
        // "default"). iPad allows every orientation, which iPadOS also
        // requires for Split View, Slide Over and Stage Manager windows.
        'UISupportedInterfaceOrientations~ipad': [
          'UIInterfaceOrientationPortrait',
          'UIInterfaceOrientationPortraitUpsideDown',
          'UIInterfaceOrientationLandscapeLeft',
          'UIInterfaceOrientationLandscapeRight',
        ],
        NSLocalNetworkUsageDescription:
          'SparkyFitness connects to self-hosted servers on your local network.',
        // Required by the food/meal photo picker and the label/barcode
        // scanner. iOS terminates the app on first use without these, and App
        // Review rejects a binary that requests either without a purpose
        // string.
        NSCameraUsageDescription:
          'SparkyFitness uses the camera to photograph foods and meals, to scan barcodes and nutrition labels, and to count exercise reps.',
        // GPS activity recording. Only while-using access is requested: the
        // `location` background mode below keeps an already-started recording
        // going with the screen locked, and shows the blue status-bar pill.
        NSLocationWhenInUseUsageDescription:
          'SparkyFitness uses your location to record the route, distance and pace of your walks, runs and rides.',
        NSBluetoothAlwaysUsageDescription:
          'SparkyFitness uses Bluetooth to read weights from your kitchen scale.',
        NSPhotoLibraryUsageDescription:
          'SparkyFitness lets you choose photos from your library for your foods, meals, and diary entries.',
        NSAppTransportSecurity: {
          NSAllowsArbitraryLoads: false,
        },
        ITSAppUsesNonExemptEncryption: false,
        // Keep the native per-app Language entry visible in iOS Settings even
        // when the device has only one preferred system language.
        UIPrefersShowingLanguageSettings: true,
        // The localized InfoPlist permission strings come from `locales`; this
        // allows the generated app metadata to use the selected localization.
        CFBundleAllowMixedLocalizations: true,
        // Lets the opt-in "Play through silent mode" rest chime (#2506) keep a
        // silent track playing during a rest, so the chime still sounds with
        // the app in the background. Nothing plays in the background unless
        // that setting is on and a rest is running.
        UIBackgroundModes: ['audio', 'location'],
        // Lets the Siri and Shortcuts actions and the Lock Screen controls find
        // the Keychain group the app shares with the widget extension.
        // Read by the Siri and Shortcuts actions to find the widget snapshots.
        APP_GROUP_IDENTIFIER: getIosAppGroup(),
        SparkyKeychainGroup: `$(AppIdentifierPrefix)${getIosAppGroup()}`,
      },
      // NFC tag links (#941): production, or a dev build with ENABLE_NFC_LINKS=1.
      // Without it a dev build uses the in-app Scan button, since a free Personal
      // Team cannot sign Associated Domains.
      ...(nfcLinks ? { associatedDomains: [`applinks:${TAG_HOST}`] } : {}),
      entitlements: {
        'com.apple.security.application-groups': [getIosAppGroup()],
        'keychain-access-groups': [`$(AppIdentifierPrefix)${getIosAppGroup()}`],
        // Lets iOS honour the `timeSensitive` rest alert (see
        // `scheduleRestNotification`); without it a Focus mode silences it.
        'com.apple.developer.usernotifications.time-sensitive': true,
        // `com.apple.developer.default-data-protection` is intentionally not
        // set: `NSFileProtectionCompleteUntilFirstUserAuthentication` is already
        // the iOS default for app data, and the entitlement needs the Data
        // Protection capability on the App ID, which the dev profile lacks.
      },
      icon: './assets/icons/appicon.icon',
    },
    android: {
      package: isDev ? DEV_PACKAGE : PROD_PACKAGE,
      permissions: androidPermissions,
      // expo-media-library declares it; saving a share card needs no read.
      blockedPermissions: [
        'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
      ],
      // Exclude the app's files from Android Auto Backup / adb backup. The
      // offline SQLite cache (src/offline) holds health data in cleartext, and
      // Keystore-backed SecureStore entries cannot be restored to another
      // device anyway, so backing the data dir up only risks exposing it.
      allowBackup: false,
      // NFC tag links (#941): production, or a dev build with ENABLE_NFC_LINKS=1.
      // The tag site lists the production package and signing keys, so an
      // unlisted dev build would only add a chooser. This is the verified web link Android 16 and later use; older
      // versions dispatch an NDEF_DISCOVERED intent instead, which Expo's
      // `intentFilters` cannot express (see plugins/withNfcTagIntent.ts).
      ...(!nfcLinks
        ? {}
        : {
            intentFilters: [
              {
                action: 'VIEW',
                autoVerify: true,
                data: [{ scheme: 'https', host: TAG_HOST, pathPrefix: '/t/' }],
                category: ['BROWSABLE', 'DEFAULT'],
              },
            ],
          }),
      adaptiveIcon: {
        foregroundImage: './assets/icons/adaptiveicon.png',
        monochromeImage: './assets/icons/monochromeicon.png',
        backgroundColor: '#FFFFFF',
      },
    },
    plugins: [
      // Must be first — see the comment on `devPlugins` above for why.
      ...(isDev ? devPlugins : []),
      ...(config.plugins ?? []),
      'expo-image',
      [
        // "Save to photos" on share cards: add-only. No media read
        // permissions, which Google Play restricts.
        'expo-media-library',
        {
          savePhotosPermission:
            'SparkyFitness saves the share images you make to your photo library.',
          granularPermissions: [],
        },
      ],
      // Local database behind offline workouts (src/offline/).
      'expo-sqlite',
      [
        // System voice input (Android/iOS speech recognition) for chat dictation.
        'expo-speech-recognition',
        {
          microphonePermission:
            'SparkyFitness uses the microphone so you can dictate messages in Chat.',
          speechRecognitionPermission:
            'SparkyFitness uses speech recognition to turn voice input into chat text.',
        },
      ],
      [
        // Foreground-only voice capture for optional server-side transcription.
        // Keep the existing iOS background playback for workout cues; this
        // plugin must not enable Android's media-playback foreground service.
        'expo-audio',
        {
          microphonePermission:
            'SparkyFitness uses the microphone so you can dictate messages in Chat.',
          recordAudioAndroid: true,
          enableBackgroundPlayback: false,
        },
      ],
      [
        // Recording only runs while the person is on a started activity, from a
        // foreground service (Android) or the `location` background mode (iOS,
        // set in infoPlist above). That needs no ACCESS_BACKGROUND_LOCATION,
        // the permission Google Play reviews closely, so it stays off.
        'expo-location',
        {
          locationWhenInUsePermission:
            'SparkyFitness uses your location to record the route, distance and pace of your walks, runs and rides.',
          locationAlwaysAndWhenInUsePermission: false,
          locationAlwaysPermission: false,
          // The module links CoreMotion, so App Store Connect rejects the upload
          // (ITMS-90683) without this purpose string. It is also the text iOS
          // shows when the step counter (`expo-sensors` Pedometer) asks for
          // Motion & Fitness, so it says what the steps are used for. `false`
          // would strip the key.
          motionUsagePermission:
            'SparkyFitness uses your step count to estimate the distance of indoor walks and runs, and to learn your stride from your recorded walks and runs.',
          isAndroidForegroundServiceEnabled: true,
          isAndroidBackgroundLocationEnabled: false,
          isIosBackgroundLocationEnabled: false,
        },
      ],
      [
        // Reads and writes the NFC tags behind the tag links (#941). Only the
        // `TAG` reader format is requested; the deprecated `NDEF` one is not.
        'react-native-nfc-manager',
        {
          nfcPermission:
            'SparkyFitness uses NFC to read and write the tags that log water and other entries when tapped.',
          includeNdefEntitlement: false,
        },
      ],
      './plugins/withGlanceAndroidSupport',
      './plugins/withAppLanguage',
      './plugins/withCalorieWidget',
      './plugins/withQuickSettingsTiles',
      './plugins/withExactAlarmModule',
      './plugins/withBackgroundWater',
      './plugins/withQuickActionLaunchGuard',
      './plugins/withWorkoutNotification',
      './plugins/withWearOs',
      [
        'react-native-ble-plx',
        {
          // Foreground use only: no background Bluetooth modes.
          isBackgroundEnabled: false,
          // The app never derives location from scan results. Without this
          // flag Android 12+ filters scan results from an app that holds
          // neither it nor location permission, and bleTransport requests only
          // BLUETOOTH_SCAN/CONNECT on API 31+.
          neverForLocation: true,
          // The iOS usage string is set below in infoPlist (and localized from
          // `locales`), so the plugin must not add its own.
          bluetoothAlwaysPermission: false,
        },
      ],
      './plugins/withEnrichedMarkdownNoMath',
      [
        'react-native-maps',
        {
          // Writes the key into the Android manifest when set and removes it
          // when not. No iOS key: iOS stays on Apple Maps.
          androidGoogleMapsApiKey: GOOGLE_MAPS_ANDROID_API_KEY || undefined,
        },
      ],
      [
        'expo-localization',
        {
          supportedLocales: {
            ios: nativeLanguageTags(),
            android: nativeLanguageTags(),
          },
        },
      ],
      [
        'expo-widgets',
        {
          groupIdentifier: getIosAppGroup(),
          bundleIdentifier:
            process.env.WIDGET_BUNDLE_IDENTIFIER ||
            (isDev
              ? `${DEV_BUNDLE_IDENTIFIER}.ExpoWidgetsTarget`
              : 'com.SparkyApps.SparkyFitnessMobile.ExpoWidgetsTarget'),
          // Live Activities register at runtime via createLiveActivity and must
          // NOT be listed here — widgets[] is only for home/Lock Screen widgets
          // (an entry without supportedFamilies breaks the generated target).
          widgets: [],
        },
      ],
      ...prodPlugins,
      ...(nfcLinks ? nfcLinkPlugins : []),
    ],
    extra: {
      ...config.extra,
      APP_VARIANT: environment,
      iosAppGroup: getIosAppGroup(),
      // Whether the Android build has a Google Maps key. The key itself stays
      // out of the JS bundle; the map surface only needs to know it is there.
      androidGoogleMapsEnabled: GOOGLE_MAPS_ANDROID_API_KEY !== '',
      eas: {
        projectId: '498a86c5-344f-4d2c-9033-dfd720e4a383',
      },
    },
  };
};
