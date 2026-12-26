import { useTranslation } from 'react-i18next';
import { MapContainer, Polyline, TileLayer } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

/**
 * A shared route over the same map tiles Reports uses. A still picture: it
 * never takes the feed's scroll. The server already cut off both ends.
 */
export const RouteMap = ({
  route,
}: {
  route: { lat: number; lon: number }[];
}) => {
  const { t } = useTranslation();
  if (route.length < 2) return null;
  const positions = route.map((p): [number, number] => [p.lat, p.lon]);
  return (
    <div
      role="img"
      aria-label={t('social.card.route', 'Route')}
      className="relative isolate z-0 h-56 w-full overflow-hidden rounded-lg"
    >
      <MapContainer
        bounds={positions}
        boundsOptions={{ padding: [20, 20] }}
        zoomControl={false}
        dragging={false}
        scrollWheelZoom={false}
        doubleClickZoom={false}
        touchZoom={false}
        boxZoom={false}
        keyboard={false}
        className="h-full w-full"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Polyline
          positions={positions}
          pathOptions={{ color: '#06b6d4', weight: 4, opacity: 0.9 }}
        />
      </MapContainer>
    </div>
  );
};
