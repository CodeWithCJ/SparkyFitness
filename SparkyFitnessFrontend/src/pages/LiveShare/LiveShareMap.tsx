import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CircleMarker,
  MapContainer,
  Polyline,
  TileLayer,
  useMap,
} from 'react-leaflet';
import type { LiveSharePoint, LiveShareTrailPoint } from '@workspace/shared';
import 'leaflet/dist/leaflet.css';

/** Moves the map only once the position leaves it, so panning is not undone. */
const KeepInView = ({ lat, lon }: LiveSharePoint) => {
  const map = useMap();
  useEffect(() => {
    if (!map.getBounds().contains([lat, lon])) map.panTo([lat, lon]);
  }, [map, lat, lon]);
  return null;
};

export const LiveShareMap = ({
  position,
  trail,
}: {
  position: LiveSharePoint;
  trail: LiveShareTrailPoint[];
}) => {
  const { t } = useTranslation();
  // A gap starts a new line, so the hidden start area is never drawn across.
  const lines: [number, number][][] = [];
  for (const p of trail) {
    let line = lines[lines.length - 1];
    if (!line || p.gap) {
      line = [];
      lines.push(line);
    }
    line.push([p.lat, p.lon]);
  }
  return (
    <div
      role="region"
      aria-label={t('liveShare.map', 'Map with the last known position')}
      className="relative isolate z-0 h-full w-full"
    >
      <MapContainer
        center={[position.lat, position.lon]}
        zoom={15}
        className="h-full w-full"
      >
        {/* OpenStreetMap refuses tiles without a referrer. It gets the address
            of this site only; the token is after the # and is never sent. */}
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          referrerPolicy="origin"
        />
        {lines.map(
          (line, index) =>
            line.length > 1 && (
              <Polyline
                key={index}
                positions={line}
                pathOptions={{ color: '#06b6d4', weight: 4, opacity: 0.9 }}
              />
            )
        )}
        <CircleMarker
          center={[position.lat, position.lon]}
          radius={10}
          pathOptions={{
            color: '#ffffff',
            weight: 3,
            fillColor: '#2563eb',
            fillOpacity: 1,
          }}
        />
        <KeepInView {...position} />
      </MapContainer>
    </div>
  );
};
