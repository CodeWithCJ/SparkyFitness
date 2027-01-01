import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MapContainer,
  Pane,
  Polyline,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import {
  activitySportLabel,
  addDays,
  busiestMapArea,
  decodeMapLine,
  hideLineEnds,
  linesPassNear,
  type ActivityMapItem,
  type ActivitySport,
  type MapPoint,
  type RouteBounds,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useActivityMap } from '@/hooks/Exercises/useActivityMap';
import ActivityReportVisualizer from '@/pages/Reports/ActivityReportVisualizer';

interface ActivityHeatMapProps {
  /** Today, YYYY-MM-DD, for the "recent" colour. */
  today: string;
  distanceUnit: 'km' | 'miles';
  convertDistance: (km: number, from: 'km', to: 'km' | 'miles') => number;
  /** Formats a YYYY-MM-DD day. */
  formatDay: (day: string) => string;
}

interface MapActivity extends ActivityMapItem {
  route: MapPoint[][];
}

const ALL = 'all';
/** Days drawn in the second colour, today included. */
const RECENT_DAYS = 90;
/** How close to a line a click must be, in screen pixels. */
const CLICK_PIXELS = 12;
/**
 * See-through strokes that add up. The first colour shows every street, even
 * one used once; the darker one on top builds up slowly, so a street used every
 * week still stands out from one used now and then. All colours stand out on
 * the (always light) map tiles in either theme.
 */
const LINE = { color: '#f76707', weight: 3, opacity: 0.45 };
const OFTEN_COLOR = '#7a0c0c';
const RECENT_LINE = { color: '#1d4ed8', weight: 3, opacity: 0.6 };

/**
 * How strong one pass of the darker colour is: a street used by about a third
 * of the activities shown ends up nearly solid, however many there are.
 */
const oftenOpacity = (activityCount: number) =>
  1 - 0.1 ** (1 / Math.max(6, activityCount * 0.3));

const Lines = memo(
  ({
    activities,
    recentFrom,
  }: {
    activities: readonly MapActivity[];
    recentFrom: string | null;
  }) => {
    const isRecent = (activity: MapActivity) =>
      recentFrom !== null && activity.entry_date >= recentFrom;
    const older = activities.filter((activity) => !isRecent(activity));
    const draw = (
      drawn: readonly MapActivity[],
      style: { color: string; weight: number; opacity: number }
    ) =>
      drawn.map((activity) => (
        <Polyline
          key={activity.exercise_entry_id}
          positions={activity.route.map((line) =>
            line.map((p): [number, number] => [p.lat, p.lon])
          )}
          pathOptions={style}
          interactive={false}
        />
      ));
    // A pane each, so the order holds when lines come and go.
    return (
      <>
        <Pane name="activity-lines" style={{ zIndex: 401 }}>
          {draw(older, LINE)}
        </Pane>
        <Pane name="activity-lines-often" style={{ zIndex: 402 }}>
          {draw(older, {
            color: OFTEN_COLOR,
            weight: 3,
            opacity: oftenOpacity(activities.length),
          })}
        </Pane>
        <Pane name="activity-lines-recent" style={{ zIndex: 403 }}>
          {draw(activities.filter(isRecent), RECENT_LINE)}
        </Pane>
      </>
    );
  }
);
Lines.displayName = 'Lines';

const toLeafletBounds = (
  area: RouteBounds
): [[number, number], [number, number]] => [
  [area.minLat, area.minLon],
  [area.maxLat, area.maxLon],
];

/** Moves the map to an area when the filters change, not on every refresh. */
const ShowArea = ({ area, when }: { area: RouteBounds; when: string }) => {
  const map = useMap();
  const shown = useRef(when);
  useEffect(() => {
    if (shown.current === when) return;
    shown.current = when;
    map.fitBounds(toLeafletBounds(area), { padding: [20, 20] });
  }, [map, area, when]);
  return null;
};

const ClickedPlace = ({
  onPlace,
}: {
  onPlace: (place: MapPoint, meters: number) => void;
}) => {
  const map = useMapEvents({
    click: ({ latlng, containerPoint }) => {
      const edge = map.containerPointToLatLng([
        containerPoint.x + CLICK_PIXELS,
        containerPoint.y,
      ]);
      onPlace({ lat: latlng.lat, lon: latlng.lng }, latlng.distanceTo(edge));
    },
  });
  return null;
};

/**
 * One private map of every GPS activity. Only for the person's own reports: it
 * shows where they live, so the server refuses it to anyone acting for them.
 */
export const ActivityHeatMap = ({
  today,
  distanceUnit,
  convertDistance,
  formatDay,
}: ActivityHeatMapProps) => {
  const { t, i18n } = useTranslation();
  const { data, isLoading, isError } = useActivityMap();
  const [sportPick, setSport] = useState<string>(ALL);
  const [yearPick, setYear] = useState<string>(ALL);
  const [showRecent, setShowRecent] = useState(false);
  const [hideHome, setHideHome] = useState(false);
  const [place, setPlace] = useState<{ at: MapPoint; meters: number } | null>(
    null
  );
  const [opened, setOpened] = useState<MapActivity | null>(null);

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
    () => [...new Set(all.map((activity) => activity.entry_date.slice(0, 4)))],
    [all]
  );
  // A pick whose activities have gone after a refresh falls back to all.
  const sport = (sports as string[]).includes(sportPick) ? sportPick : ALL;
  const year = years.includes(yearPick) ? yearPick : ALL;
  const matching = useMemo(
    () =>
      all.filter(
        (activity) =>
          (sport === ALL || activity.sport === sport) &&
          (year === ALL || activity.entry_date.startsWith(year))
      ),
    [all, sport, year]
  );
  const visible = useMemo(
    () =>
      hideHome
        ? matching.map((activity) => ({
            ...activity,
            route: hideLineEnds(activity.route),
          }))
        : matching,
    [matching, hideHome]
  );
  const area = useMemo(
    () => busiestMapArea(matching.map((activity) => activity.route)),
    [matching]
  );
  const here = useMemo(
    () =>
      place
        ? visible.filter((activity) =>
            linesPassNear(activity.route, place.at, place.meters)
          )
        : [],
    [visible, place]
  );

  const sportName = (value: ActivitySport) =>
    t(
      `exerciseAnalytics.activityMap.sports.${value}`,
      activitySportLabel(value)
    );
  const distance = (km: number, digits: number) =>
    `${new Intl.NumberFormat(i18n.language, {
      maximumFractionDigits: digits,
    }).format(convertDistance(km, 'km', distanceUnit))} ${
      distanceUnit === 'miles' ? 'mi' : 'km'
    }`;
  const totalKm = matching.reduce((sum, a) => sum + a.distance_km, 0);
  const pendingCount = data?.pendingCount ?? 0;

  const body = () => {
    if (isLoading) {
      return (
        <p className="text-sm text-muted-foreground">
          {t('exerciseAnalytics.activityMap.loading', 'Loading your map...')}
        </p>
      );
    }
    if (isError && !data) {
      return (
        <p className="text-sm text-muted-foreground">
          {t(
            'exerciseAnalytics.activityMap.error',
            'Your map could not be loaded. Please try again later.'
          )}
        </p>
      );
    }
    if (all.length === 0 && pendingCount === 0) {
      return (
        <p className="text-sm text-muted-foreground">
          {t(
            'exerciseAnalytics.activityMap.empty',
            'No GPS activities yet. Record one in the mobile app, connect a watch or service, or import a FIT, GPX or TCX file.'
          )}
        </p>
      );
    }
    return (
      <>
        <div className="flex flex-wrap items-center gap-3">
          <Select
            value={sport}
            onValueChange={(value) => {
              setSport(value);
              setPlace(null);
            }}
          >
            <SelectTrigger
              className="w-40"
              aria-label={t('exerciseAnalytics.activityMap.sport', 'Sport')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>
                {t('exerciseAnalytics.activityMap.allSports', 'All sports')}
              </SelectItem>
              {sports.map((value) => (
                <SelectItem key={value} value={value}>
                  {sportName(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={year}
            onValueChange={(value) => {
              setYear(value);
              setPlace(null);
            }}
          >
            <SelectTrigger
              className="w-32"
              aria-label={t('exerciseAnalytics.activityMap.year', 'Year')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>
                {t('exerciseAnalytics.activityMap.allTime', 'All time')}
              </SelectItem>
              {years.map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2">
            <Switch
              id="activity-map-recent"
              checked={showRecent}
              onCheckedChange={setShowRecent}
            />
            <Label htmlFor="activity-map-recent">
              {t(
                'exerciseAnalytics.activityMap.recent',
                'Highlight the last {{days}} days',
                { days: RECENT_DAYS }
              )}
            </Label>
          </div>
          <div className="flex items-center gap-2">
            <Switch
              id="activity-map-hide-home"
              checked={hideHome}
              onCheckedChange={setHideHome}
              aria-describedby="activity-map-hide-home-note"
            />
            <Label htmlFor="activity-map-hide-home">
              {t('exerciseAnalytics.activityMap.hideHome', 'Hide my home')}
            </Label>
          </div>
        </div>
        <p
          id="activity-map-hide-home-note"
          className="text-xs text-muted-foreground"
        >
          {t(
            'exerciseAnalytics.activityMap.hideHomeNote',
            'Taking a screenshot? Hide my home leaves out 200 m around where each activity starts and ends. An activity that started somewhere else and passes your home still shows it.'
          )}
        </p>
        <p className="text-sm font-medium">
          {t(
            'exerciseAnalytics.activityMap.total',
            '{{activities}} activities, {{distance}}',
            {
              count: matching.length,
              activities: new Intl.NumberFormat(i18n.language).format(
                matching.length
              ),
              distance: distance(totalKm, 0),
            }
          )}
        </p>
        {pendingCount > 0 && (
          <p role="status" className="text-xs text-muted-foreground">
            {t(
              'exerciseAnalytics.activityMap.pending',
              'Still adding {{count}} older activities.',
              { count: pendingCount }
            )}
          </p>
        )}
        {area && (
          <div
            role="region"
            aria-label={t(
              'exerciseAnalytics.activityMap.title',
              'Everywhere you have been'
            )}
            className="relative isolate z-0 h-96 w-full overflow-hidden rounded-lg"
          >
            <MapContainer
              bounds={toLeafletBounds(area)}
              boundsOptions={{ padding: [20, 20] }}
              preferCanvas
              className="h-full w-full"
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <Lines
                activities={visible}
                recentFrom={
                  showRecent ? addDays(today, -(RECENT_DAYS - 1)) : null
                }
              />
              <ShowArea area={area} when={`${sport}|${year}`} />
              <ClickedPlace
                onPlace={(at, meters) => setPlace({ at, meters })}
              />
            </MapContainer>
          </div>
        )}
        <div aria-live="polite">
          {!place ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'exerciseAnalytics.activityMap.clickHint',
                'Click a line to see the activities there.'
              )}
            </p>
          ) : here.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'exerciseAnalytics.activityMap.nothingHere',
                'No activities there. Click closer to a line.'
              )}
            </p>
          ) : (
            <>
              <h4 className="mb-2 text-sm font-semibold">
                {t(
                  'exerciseAnalytics.activityMap.here',
                  'Activities here: {{total}}',
                  { total: here.length }
                )}
              </h4>
              <ul className="max-h-64 divide-y overflow-y-auto rounded-md border">
                {here.map((activity) => (
                  <li key={activity.exercise_entry_id}>
                    <Button
                      variant="ghost"
                      className="h-auto w-full justify-between gap-3 rounded-none px-3 py-2 text-left font-normal"
                      onClick={() => setOpened(activity)}
                    >
                      <span className="min-w-0 truncate">{activity.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {formatDay(activity.entry_date)} ·{' '}
                        {distance(activity.distance_km, 1)}
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </>
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {t('exerciseAnalytics.activityMap.title', 'Everywhere you have been')}
        </CardTitle>
        <CardDescription>
          {t(
            'exerciseAnalytics.activityMap.description',
            'All your GPS activities on one map. The more often you use a street, the stronger its line. Only you can see this.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">{body()}</CardContent>
      <Dialog
        open={opened !== null}
        onOpenChange={(open) => !open && setOpened(null)}
      >
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
          {opened && (
            <>
              <DialogHeader>
                <DialogTitle>{opened.name}</DialogTitle>
                <DialogDescription>
                  {formatDay(opened.entry_date)}
                </DialogDescription>
              </DialogHeader>
              <ActivityReportVisualizer
                exerciseEntryId={opened.exercise_entry_id}
                providerName={opened.source || 'garmin'}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
};
