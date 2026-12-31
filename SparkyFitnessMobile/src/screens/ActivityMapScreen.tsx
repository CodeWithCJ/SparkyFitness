import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { useCSSVariable, useUniwind } from 'uniwind';
import {
  addDays,
  busiestMapArea,
  decodeMapLine,
  hideLineEnds,
  linesPassNear,
  type ActivitySport,
  type MapPoint,
  type RouteBounds,
} from '@workspace/shared';
import BottomSheetPicker from '../components/BottomSheetPicker';
import Icon from '../components/Icon';
import StatusView from '../components/StatusView';
import MapSurface from '../components/maps/MapSurface';
import type { MapSurfaceHandle } from '../components/maps/mapSurfaceTypes';
import Button from '../components/ui/Button';
import Switch from '../components/ui/Switch';
import { useActivityMap, useActivityMapStreets } from '../hooks/useActivityMap';
import { useToday } from '../hooks/useDeviceClock';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { formatLocalizedNumber } from '../localization';
import { addLog } from '../services/LogService';
import { openExerciseEntry } from '../services/openExerciseEntry';
import type { RootStackScreenProps } from '../types/navigation';
import { formatDateWithYear } from '../utils/dayLabel';
import { formatRouteDistance } from '../utils/routeDisplay';
import { canShowRouteMap } from '../utils/routeMapSupport';
import { distanceFromKm } from '../utils/unitConversions';

type Props = RootStackScreenProps<'ActivityMap'>;

const ALL = 'all';
/** Days drawn in the second colour, today included. */
const RECENT_DAYS = 90;
/**
 * From a street used once to one used all the time. One scale for the light
 * and the dark map: every colour stands out on both, and stronger is also
 * wider, so it does not rest on colour alone.
 */
const STREET_LOOKS = [
  { color: '#f08a24', width: 2.5 },
  { color: '#ee6a1f', width: 3 },
  { color: '#e5482d', width: 4 },
  { color: '#d62850', width: 5 },
  { color: '#c2186b', width: 6 },
];
const RECENT_COLOR = '#2f7df6';
/** How close to a line a tap must be, in points. */
const TAP_POINTS = 22;
const METERS_PER_DEGREE = 111_195;
const MAP_PADDING = { top: 24, right: 24, bottom: 24, left: 24 };

const corners = (area: RouteBounds): MapPoint[] => [
  { lat: area.minLat, lon: area.minLon },
  { lat: area.maxLat, lon: area.maxLon },
];

/**
 * My map: every GPS activity the person has on one private map, with the
 * streets they use most drawn strongest. Tap a line for the activities there.
 */
const ActivityMapScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { theme } = useUniwind();
  const [chevronColor] = useCSSVariable(['--color-text-muted']) as [string];
  const isDark = theme === 'dark' || theme === 'amoled';
  const { preferences } = usePreferences();
  const unit = preferences?.default_distance_unit === 'miles' ? 'miles' : 'km';
  const today = useToday();
  const { data, isLoading, serverTooOld, refetch } = useActivityMap();

  const [pickedSport, setSport] = useState<string>(ALL);
  const [pickedYear, setYear] = useState<string>(ALL);
  const [showRecent, setShowRecent] = useState(false);
  const [hideHome, setHideHome] = useState(false);
  const [place, setPlace] = useState<{ at: MapPoint; meters: number } | null>(
    null
  );
  const [opening, setOpening] = useState(false);

  const mapRef = useRef<MapSurfaceHandle>(null);
  const mapHeight = useRef(0);
  /** Degrees of latitude on screen; null until the map has reported it. */
  const visibleDelta = useRef<number | null>(null);

  const all = useMemo(
    () =>
      (data?.activities ?? []).map((activity) => ({
        ...activity,
        route: activity.lines.map(decodeMapLine),
      })),
    [data]
  );
  const sports = useMemo(
    () => [...new Set(all.map((activity) => activity.sport))].sort(),
    [all]
  );
  const years = useMemo(
    () => [
      ...new Set(all.map((activity) => activity.entry_date.slice(0, 4))),
    ],
    [all]
  );
  // A choice a refresh has taken away falls back to All.
  const sport = (sports as string[]).includes(pickedSport)
    ? pickedSport
    : ALL;
  const year = years.includes(pickedYear) ? pickedYear : ALL;
  const matching = useMemo(
    () =>
      all.filter(
        (activity) =>
          (sport === ALL || activity.sport === sport) &&
          (year === ALL || activity.entry_date.startsWith(year))
      ),
    [all, sport, year]
  );
  const area = useMemo(
    () => busiestMapArea(matching.map((activity) => activity.route)),
    [matching]
  );
  // Past 180 when the area crosses the date line, so bring it back.
  const middleLon = area ? (area.minLon + area.maxLon) / 2 : 0;
  const centerLon = middleLon - 360 * Math.round(middleLon / 360);
  const recentFrom = showRecent ? addDays(today, -(RECENT_DAYS - 1)) : null;
  const { streets, isBuilding } = useActivityMapStreets(matching, {
    recentFrom,
    hideHome,
    view: `${sport}|${year}|${recentFrom}|${hideHome}`,
  });
  const lines = useMemo(
    () =>
      streets.map(({ points, level, recent }) => ({
        points,
        color: recent ? RECENT_COLOR : STREET_LOOKS[level].color,
        width: STREET_LOOKS[level].width,
      })),
    [streets]
  );
  const here = useMemo(
    () =>
      place
        ? matching.filter(
            ({ route }) =>
              linesPassNear(route, place.at, place.meters) &&
              (!hideHome ||
                linesPassNear(hideLineEnds(route), place.at, place.meters))
          )
        : [],
    [matching, place, hideHome]
  );

  // Moves the map when the filters change, not on every refresh.
  const filters = `${sport}|${year}`;
  const shownFilters = useRef(filters);
  useEffect(() => {
    if (shownFilters.current === filters) return;
    shownFilters.current = filters;
    if (area) mapRef.current?.fitPoints(corners(area), MAP_PADDING, true);
  }, [filters, area]);

  const header = useScreenHeader({
    title: t('screens.activityMap', { defaultValue: 'My map' }),
    left: { kind: 'back' },
  });

  const sportNames: Record<ActivitySport, string> = {
    running: t('activityMap.sports.running', { defaultValue: 'Running' }),
    cycling: t('activityMap.sports.cycling', { defaultValue: 'Cycling' }),
    walking: t('activityMap.sports.walking', { defaultValue: 'Walking' }),
    hiking: t('activityMap.sports.hiking', { defaultValue: 'Hiking' }),
    swimming: t('activityMap.sports.swimming', { defaultValue: 'Swimming' }),
    rowing: t('activityMap.sports.rowing', { defaultValue: 'Rowing' }),
    fitness_equipment: t('activityMap.sports.fitnessEquipment', {
      defaultValue: 'Fitness equipment',
    }),
    strength: t('activityMap.sports.strength', { defaultValue: 'Strength' }),
    other: t('activityMap.sports.other', { defaultValue: 'Other' }),
  };

  const message = (text: string, retry = false) => (
    <View className="flex-1 bg-background">
      {header}
      <View className="flex-1 bg-background items-center justify-center px-6">
        <Text className="text-text-secondary text-base text-center">
          {text}
        </Text>
        {retry ? (
          <View className="mt-4">
            <Button variant="secondary" onPress={() => void refetch()}>
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          </View>
        ) : null}
      </View>
    </View>
  );

  if (!canShowRouteMap()) {
    return message(
      t('activityMap.unavailable', {
        defaultValue: 'Maps cannot be shown in this build.',
      })
    );
  }
  if (isLoading) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <StatusView
          loading
          title={t('activityMap.loading', {
            defaultValue: 'Loading your map',
          })}
        />
      </View>
    );
  }
  if (!data) {
    return serverTooOld
      ? message(
          t('activityMap.serverTooOld', {
            defaultValue: 'Update your SparkyFitness server to use My map.',
          })
        )
      : message(
          t('activityMap.loadFailed', {
            defaultValue: 'Could not load your map.',
          }),
          true
        );
  }
  const pendingText =
    data.pendingCount > 0
      ? t('activityMap.pending', {
          count: data.pendingCount,
          formatted: formatLocalizedNumber(data.pendingCount),
          defaultValue: 'Still adding {{formatted}} older activities.',
          defaultValue_one: 'Still adding {{formatted}} older activity.',
          defaultValue_other: 'Still adding {{formatted}} older activities.',
        })
      : null;
  if (all.length === 0) {
    return message(
      pendingText ??
        t('activityMap.empty', {
          defaultValue:
            'No GPS activities yet. Record a run, walk or ride and it shows up here.',
        })
    );
  }

  const choose = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPlace(null);
  };
  const totalKm = matching.reduce((sum, a) => sum + a.distance_km, 0);

  const showPlace = (at: MapPoint) => {
    const delta =
      visibleDelta.current ?? (area ? area.maxLat - area.minLat : 0.05);
    const metersPerPoint =
      (delta * METERS_PER_DEGREE) / Math.max(mapHeight.current, 200);
    setPlace({ at, meters: metersPerPoint * TAP_POINTS });
  };

  const open = async (entryId: string) => {
    setOpening(true);
    try {
      await openExerciseEntry(navigation, entryId, unit);
    } catch (error) {
      addLog(`[My map] Could not open an activity: ${error}`, 'WARNING');
      Toast.show({
        type: 'error',
        text1: t('activityMap.openFailed', {
          defaultValue: 'Could not open that activity',
        }),
        text2: t('activityMap.openFailedHint', {
          defaultValue: 'It may have been deleted from your diary.',
        }),
      });
    } finally {
      setOpening(false);
    }
  };

  const toggle = (
    label: string,
    value: boolean,
    onChange: (value: boolean) => void
  ) => (
    <View className="flex-row items-center justify-between py-1.5">
      <Text className="text-text-primary text-base flex-1 mr-3">{label}</Text>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={label}
      />
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      {header}
      <View className="flex-1 bg-background">
        <View className="bg-surface px-4 py-3">
          <View className="flex-row gap-3">
            <View className="flex-1">
              <BottomSheetPicker
                title={t('activityMap.sport', { defaultValue: 'Sport' })}
                value={sport}
                onSelect={choose(setSport)}
                options={[
                  {
                    label: t('activityMap.allSports', {
                      defaultValue: 'All sports',
                    }),
                    value: ALL,
                  },
                  ...sports.map((value) => ({
                    label: sportNames[value],
                    value: value as string,
                  })),
                ]}
              />
            </View>
            <View className="flex-1">
              <BottomSheetPicker
                title={t('activityMap.year', { defaultValue: 'Year' })}
                value={year}
                onSelect={choose(setYear)}
                options={[
                  {
                    label: t('activityMap.allTime', {
                      defaultValue: 'All time',
                    }),
                    value: ALL,
                  },
                  ...years.map((value) => ({ label: value, value })),
                ]}
              />
            </View>
          </View>
          <View className="flex-row items-center mt-2">
            <Text className="text-text-primary text-sm font-semibold flex-1">
              {t('activityMap.total', {
                count: matching.length,
                activities: formatLocalizedNumber(matching.length),
                distance: `${formatLocalizedNumber(
                  distanceFromKm(totalKm, unit),
                  { maximumFractionDigits: 0 }
                )} ${unit === 'miles' ? 'mi' : 'km'}`,
                defaultValue: '{{activities}} activities, {{distance}}',
                defaultValue_one: '{{activities}} activity, {{distance}}',
                defaultValue_other: '{{activities}} activities, {{distance}}',
              })}
            </Text>
            {isBuilding ? (
              <ActivityIndicator
                size="small"
                accessibilityLabel={t('activityMap.drawing', {
                  defaultValue: 'Drawing your map',
                })}
              />
            ) : null}
          </View>
          {pendingText ? (
            <Text className="text-text-secondary text-sm mt-1">
              {pendingText}
            </Text>
          ) : null}
        </View>
        <View
          className="flex-1"
          onLayout={(event) => {
            mapHeight.current = event.nativeEvent.layout.height;
          }}
        >
          {area ? (
            <MapSurface
              ref={mapRef}
              initialViewport={{
                center: {
                  lat: (area.minLat + area.maxLat) / 2,
                  // Past 180 when the area crosses the date line.
                  lon: centerLon,
                },
                latitudeDelta: Math.max(
                  (area.maxLat - area.minLat) * 1.1,
                  0.01
                ),
                longitudeDelta: Math.max(
                  (area.maxLon - area.minLon) * 1.1,
                  0.01
                ),
              }}
              dark={isDark}
              lines={lines}
              onPress={showPlace}
              onViewportChange={(latitudeDelta) => {
                visibleDelta.current = latitudeDelta;
              }}
            />
          ) : null}
        </View>
        {place ? (
          <View className="bg-surface" style={{ maxHeight: '45%' }}>
            <View className="flex-row items-center px-4 pt-3 pb-1">
              <Text
                className="text-text-primary text-base font-semibold flex-1 mr-3"
                accessibilityLiveRegion="polite"
              >
                {here.length === 0
                  ? t('activityMap.nothingHere', {
                      defaultValue:
                        'No activities there. Tap closer to a line.',
                    })
                  : t('activityMap.here', {
                      count: here.length,
                      formatted: formatLocalizedNumber(here.length),
                      defaultValue: '{{formatted}} activities here',
                      defaultValue_one: '{{formatted}} activity here',
                      defaultValue_other: '{{formatted}} activities here',
                    })}
              </Text>
              <Button variant="ghost" onPress={() => setPlace(null)}>
                {t('common.close', { defaultValue: 'Close' })}
              </Button>
            </View>
            <FlatList
              data={here}
              keyExtractor={(activity) => activity.exercise_entry_id}
              style={{ flexGrow: 0 }}
              contentContainerStyle={{ paddingBottom: insets.bottom + 8 }}
              renderItem={({ item }) => (
                <Pressable
                  className="px-4 py-3 flex-row items-center border-t border-border-subtle"
                  onPress={() => void open(item.exercise_entry_id)}
                  disabled={opening}
                  style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
                  accessibilityRole="button"
                >
                  <View className="flex-1 mr-3">
                    <Text
                      className="text-text-primary text-base"
                      numberOfLines={1}
                    >
                      {item.name}
                    </Text>
                    <Text className="text-text-secondary text-sm mt-0.5">
                      {`${formatDateWithYear(item.entry_date)} · ${formatRouteDistance(
                        item.distance_km * 1000,
                        unit
                      )}`}
                    </Text>
                  </View>
                  <Icon name="chevron-forward" size={20} color={chevronColor} />
                </Pressable>
              )}
            />
          </View>
        ) : (
          <ScrollView
            className="bg-surface"
            style={{ flexGrow: 0, maxHeight: '45%' }}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 8,
              paddingBottom: insets.bottom + 12,
            }}
          >
            {toggle(
              t('activityMap.recent', {
                days: RECENT_DAYS,
                defaultValue: 'Highlight the last {{days}} days',
              }),
              showRecent,
              setShowRecent
            )}
            {toggle(
              t('activityMap.hideHome', { defaultValue: 'Hide my home' }),
              hideHome,
              setHideHome
            )}
            <Text className="text-text-secondary text-sm mt-1">
              {t('activityMap.hideHomeNote', {
                defaultValue:
                  'Taking a screenshot? Hide my home leaves out 200 m around where each activity starts and ends. An activity that started somewhere else and passes your home still shows it.',
              })}
            </Text>
            <Text className="text-text-secondary text-sm mt-2">
              {t('activityMap.hint', {
                defaultValue:
                  'Tap a line to see the activities there. Only you can see this map.',
              })}
            </Text>
          </ScrollView>
        )}
      </View>
    </View>
  );
};

export default ActivityMapScreen;
