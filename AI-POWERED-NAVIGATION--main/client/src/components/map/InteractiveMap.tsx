import { useEffect } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  Circle,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import type {
  AccessibilityFacility,
  AccessibilityReport,
  ScoredRouteOption,
} from '../../types';

function createDivIcon(gradient: string, label: string, size = 30) {
  return L.divIcon({
    className: 'naviguide-map-pin',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${gradient};border:3px solid #ffffff;box-shadow:0 4px 12px rgba(16,27,61,0.38);display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;font-weight:800;font-family:Inter,sans-serif;">${label}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

const userIcon = createDivIcon('linear-gradient(135deg,#3867FF,#25C9E8)', 'You', 34);
const destIcon = createDivIcon('linear-gradient(135deg,#101B3D,#8057F5)', 'Dst', 32);
const facilityIcon = createDivIcon('linear-gradient(135deg,#12BFA5,#059669)', 'A', 28);
const reportVerifiedIcon = createDivIcon('linear-gradient(135deg,#DC2626,#E11D48)', '!', 28);
const reportPendingIcon = createDivIcon('linear-gradient(135deg,#FF9B54,#D97706)', '?', 26);

function MapCenterUpdater({
  center,
  zoom,
  boundsPoints,
}: {
  center: [number, number];
  zoom: number;
  boundsPoints: Array<[number, number]>;
}) {
  const map = useMap();
  useEffect(() => {
    if (boundsPoints.length >= 2) {
      map.fitBounds(L.latLngBounds(boundsPoints), {
        padding: [42, 42],
        maxZoom: 16,
        animate: false,
      });
      return;
    }
    map.setView(center, zoom, { animate: false });
  }, [center, zoom, boundsPoints, map]);
  return null;
}

function MapClickHandler({
  onMapClick,
}: {
  onMapClick?: (lat: number, lng: number) => void;
}) {
  useMapEvents({
    click(e) {
      if (onMapClick) {
        onMapClick(e.latlng.lat, e.latlng.lng);
      }
    },
  });
  return null;
}

interface InteractiveMapProps {
  center: [number, number];
  zoom?: number;
  heightClass?: string;
  userLocation?: [number, number] | null;
  destination?: { lat: number; lng: number; label: string } | null;
  facilities?: AccessibilityFacility[];
  reports?: AccessibilityReport[];
  routes?: ScoredRouteOption[];
  selectedRouteId?: string | null;
  onSelectRoute?: (routeId: string) => void;
  onMapClick?: (lat: number, lng: number) => void;
  ariaLabel?: string;
}

export function InteractiveMap({
  center,
  zoom = 15,
  heightClass = 'h-[360px] sm:h-[440px]',
  userLocation,
  destination,
  facilities = [],
  reports = [],
  routes = [],
  selectedRouteId,
  onSelectRoute,
  onMapClick,
  ariaLabel = 'Interactive accessibility map powered by OpenStreetMap',
}: InteractiveMapProps) {
  const boundsPoints: Array<[number, number]> = [];
  if (userLocation) boundsPoints.push(userLocation);
  if (destination) boundsPoints.push([destination.lat, destination.lng]);

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl border border-[var(--border-subtle)] shadow-inner ${heightClass}`}
      role="region"
      aria-label={ariaLabel}
    >
      <MapContainer
        center={center}
        zoom={zoom}
        scrollWheelZoom
        className="h-full w-full"
      >
        <MapCenterUpdater center={center} zoom={zoom} boundsPoints={boundsPoints} />
        {onMapClick && <MapClickHandler onMapClick={onMapClick} />}
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        {userLocation && (
          <>
            <Circle
              center={userLocation}
              radius={35}
              pathOptions={{ color: '#3867FF', fillColor: '#25C9E8', fillOpacity: 0.22 }}
            />
            <Marker position={userLocation} icon={userIcon}>
              <Popup>
                <strong>Current Location</strong>
                <div className="text-xs">
                  {userLocation[0].toFixed(5)}, {userLocation[1].toFixed(5)}
                </div>
              </Popup>
            </Marker>
          </>
        )}

        {destination && (
          <Marker position={[destination.lat, destination.lng]} icon={destIcon}>
            <Popup>
              <strong>Destination</strong>
              <div className="text-xs">{destination.label}</div>
            </Popup>
          </Marker>
        )}

        {routes.map((route) => {
          const isSelected = selectedRouteId
            ? route.id === selectedRouteId
            : route.profile === 'SAFEST';
          const color =
            route.profile === 'SAFEST'
              ? '#12BFA5'
              : route.profile === 'BALANCED'
                ? '#3867FF'
                : '#FF9B54';
          return (
            <Polyline
              key={route.id}
              positions={route.coordinates}
              pathOptions={{
                color,
                weight: isSelected ? 6 : 4,
                opacity: isSelected ? 0.96 : 0.45,
                dashArray: route.isFallbackEstimate ? '8 8' : undefined,
              }}
              eventHandlers={{
                click: () => onSelectRoute?.(route.id),
              }}
            >
              <Popup>
                <strong>{route.title}</strong>
                <div className="text-xs">
                  Score: {route.accessibilityScore}/100 &bull; {route.distanceMeters} m
                </div>
              </Popup>
            </Polyline>
          );
        })}

        {facilities.map((fac) => (
          <Marker
            key={fac.id}
            position={[fac.latitude, fac.longitude]}
            icon={facilityIcon}
          >
            <Popup>
              <div className="space-y-1 max-w-[220px]">
                <strong className="block text-sm">{fac.name}</strong>
                <div className="text-xs font-semibold text-emerald-700">
                  {fac.category.replace(/_/g, ' ')} ({fac.verificationStatus})
                </div>
                <p className="text-xs">{fac.details}</p>
              </div>
            </Popup>
          </Marker>
        ))}

        {reports
          .filter(
            (r) =>
              r.verificationStatus !== 'RESOLVED' &&
              r.verificationStatus !== 'REJECTED'
          )
          .map((rep) => (
            <Marker
              key={rep.id}
              position={[rep.latitude, rep.longitude]}
              icon={
                rep.verificationStatus === 'VERIFIED'
                  ? reportVerifiedIcon
                  : reportPendingIcon
              }
            >
              <Popup>
                <div className="space-y-1 max-w-[220px]">
                  <strong className="block text-sm text-red-700">
                    {rep.category.replace(/_/g, ' ')}
                  </strong>
                  <div className="text-xs font-semibold">
                    Status: {rep.verificationStatus}
                  </div>
                  <p className="text-xs">{rep.description}</p>
                </div>
              </Popup>
            </Marker>
          ))}
      </MapContainer>

      {/* Subtle Floating Map Legend Pill */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-[400] hidden sm:flex items-center gap-2 rounded-xl bg-[#101B3D]/88 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-md border border-white/15 shadow">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full bg-[#12BFA5]" aria-hidden="true" />
          Accessible
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full bg-[#3867FF]" aria-hidden="true" />
          You
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full bg-[#DC2626]" aria-hidden="true" />
          Barrier
        </span>
      </div>
    </div>
  );
}
