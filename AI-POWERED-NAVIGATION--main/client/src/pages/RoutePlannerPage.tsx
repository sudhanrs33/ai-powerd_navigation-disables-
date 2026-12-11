import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  HelpCircle,
  MapPin,
  Maximize2,
  Navigation,
  Route,
  ShieldCheck,
  SlidersHorizontal,
  Volume2,
  X,
} from 'lucide-react';
import type { GeocodeResult, ScoredRouteOption } from '../types';
import { AppShell } from '../components/layout/AppShell';
import { InteractiveMap } from '../components/map/InteractiveMap';
import { PlaceAutocompleteInput } from '../components/map/PlaceAutocompleteInput';
import { VoiceAssistantWidget } from '../components/voice/VoiceAssistantWidget';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Skeleton,
  ToggleSwitch,
} from '../components/ui/Primitives';
import {
  useAccessibility,
  useAccessibilityConfig,
  useNotificationEngine,
} from '../contexts/AccessibilityContext';
import { useAssistant } from '../contexts/AssistantContext';
import { api } from '../lib/api';
import {
  formatDistance,
  formatDuration,
  haversineDistanceMeters,
  requestBrowserLocation,
} from '../lib/geo';
import { offlineDb } from '../lib/offlineDb';
import { speakText } from '../lib/speech';

const ACTIVE_ROUTE_KEY = 'naviguide_active_route';

export function RoutePlannerPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { preferences, primaryMode, announce } = useAccessibility();
  const config = useAccessibilityConfig();
  const { notify } = useNotificationEngine();
  const {
    highlightedField,
    pendingRouteCommand,
    consumeRouteCommand,
    triggerFieldHighlight,
    reportUiState,
  } = useAssistant();

  const [originLabel, setOriginLabel] = useState('');
  const [originCoords, setOriginCoords] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [originSearchResults, setOriginSearchResults] = useState<GeocodeResult[]>([]);
  const [originGpsAccuracy, setOriginGpsAccuracy] = useState<number | null>(null);

  const [destQuery, setDestQuery] = useState(searchParams.get('q') ?? '');
  const [destLabel, setDestLabel] = useState(searchParams.get('destLabel') ?? '');
  const [destCoords, setDestCoords] = useState<{ lat: number; lng: number } | null>(() => {
    const lat = Number(searchParams.get('destLat'));
    const lng = Number(searchParams.get('destLng'));
    return Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0
      ? { lat, lng }
      : null;
  });
  const [destResults, setDestResults] = useState<GeocodeResult[]>([]);
  const [mapPinTarget, setMapPinTarget] = useState<'auto' | 'origin' | 'dest'>('auto');

  // Legitimate route-level mobility filters (separated from account accessibility profile)
  const [avoidStairs, setAvoidStairs] = useState(preferences.avoidStairs);
  const [avoidSteepSlopes, setAvoidSteepSlopes] = useState(preferences.avoidSteepSlopes);
  const [preferRampsElevators, setPreferRampsElevators] = useState(
    preferences.preferRampsElevators
  );
  const [showMobilityOptions, setShowMobilityOptions] = useState(false);

  const [routes, setRoutes] = useState<ScoredRouteOption[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [loadingRoutes, setLoadingRoutes] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const [commCardText, setCommCardText] = useState<string | null>(null);

  const facilitiesQuery = useQuery({
    queryKey: ['facilities'],
    queryFn: async () => {
      const res = await api.facilities.list();
      return res.facilities;
    },
  });
  const reportsQuery = useQuery({
    queryKey: ['reports'],
    queryFn: () => api.reports.list(),
  });

  useEffect(() => {
    setAvoidStairs(preferences.avoidStairs);
    setAvoidSteepSlopes(preferences.avoidSteepSlopes);
    setPreferRampsElevators(preferences.preferRampsElevators);
  }, [preferences.avoidStairs, preferences.avoidSteepSlopes, preferences.preferRampsElevators]);

  const useCurrentGps = useCallback(
    async (speak = true): Promise<{ lat: number; lng: number; label: string } | null> => {
      setLocationNotice('Requesting browser GPS location...');
      const res = await requestBrowserLocation();
      if (res.state === 'GRANTED') {
        const fallbackLabel = `GPS (${res.coords.lat.toFixed(4)}, ${res.coords.lng.toFixed(4)})`;
        setOriginCoords({ lat: res.coords.lat, lng: res.coords.lng });
        setOriginGpsAccuracy(res.coords.accuracy ?? null);
        setOriginLabel(fallbackLabel);
        setOriginSearchResults([]);
        setLocationNotice('Resolving your street address...');

        let humanLabel = fallbackLabel;
        try {
          const rev = await api.routes.reverseGeocode(res.coords.lat, res.coords.lng);
          humanLabel = rev.label || fallbackLabel;
          setOriginLabel(humanLabel);
        } catch {
          // keep coordinate fallback label
        }

        setLocationNotice(
          res.coords.accuracy && res.coords.accuracy > 150
            ? `GPS accuracy is ±${res.coords.accuracy}m (low accuracy). You can refine your starting point on the map or by typing an address.`
            : null
        );
        if (speak) {
          announce(`Using your current location: ${humanLabel}`, {
            speak: config.spokenAlerts === 'enabled',
          });
        }
        return { lat: res.coords.lat, lng: res.coords.lng, label: humanLabel };
      }
      if (res.state === 'DENIED' || res.state === 'UNAVAILABLE') {
        setOriginGpsAccuracy(null);
        setLocationNotice(res.reason);
        if (speak && config.isBlind) {
          announce(res.reason, { speak: true });
        }
      }
      return null;
    },
    [announce, config.isBlind, config.spokenAlerts]
  );

  // Only pre-fill current GPS on mount if location permission is ALREADY granted (never trigger unsolicited browser popups)
  useEffect(() => {
    if (!navigator.permissions?.query) return;
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((perm) => {
        if (perm.state === 'granted') {
          void useCurrentGps(false);
        }
      })
      .catch(() => {
        // Ignore Permissions API unavailability
      });
  }, [useCurrentGps]);

  const searchAddress = useCallback(
    async (
      query: string,
      target: 'origin' | 'dest'
    ): Promise<{ results: GeocodeResult[]; approximateOnly: boolean }> => {
      const clean = query.trim();
      if (clean.length < 2) return { results: [], approximateOnly: false };
      setError(null);
      try {
        const res = await api.routes.geocode(clean, {
          lat: originCoords?.lat,
          lng: originCoords?.lng,
          limit: 8,
        });
        if (target === 'origin') {
          setOriginSearchResults(res.results);
          if (res.results.length === 0) {
            setError(
              res.message ??
                `No starting location matched "${clean}". Try adding city or street details, or tap the map.`
            );
          }
        } else {
          setDestResults(res.results);
          if (res.results.length === 0) {
            const msg =
              res.message ??
              `Destination "${clean}" could not be found. Try another street, landmark, or pick on the map.`;
            setError(msg);
            if (config.isBlind) announce(msg, { speak: true });
          } else if (res.approximateSuggestionsOnly) {
            const msg =
              res.message ??
              `Exact destination "${clean}" could not be verified. Select one of the suggested matches or pick directly on the map.`;
            setError(msg);
            if (config.isBlind) announce(msg, { speak: true });
          } else if (config.isBlind) {
            announce(
              `Found ${res.results.length} matching destination(s). Top match: ${res.results[0].label}.`,
              { speak: true }
            );
          }
        }
        return {
          results: res.results,
          approximateOnly: Boolean(res.approximateSuggestionsOnly),
        };
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Address search failed. Check connectivity and tap Retry, or pick on the map.';
        setError(msg);
        if (config.isBlind) announce(msg, { speak: true });
        return { results: [], approximateOnly: false };
      }
    },
    [announce, config.isBlind, originCoords?.lat, originCoords?.lng]
  );

  // Keep destination synced cleanly with URL searchParams (?destLat&destLng&destLabel or ?q=)
  useEffect(() => {
    const paramLat = Number(searchParams.get('destLat'));
    const paramLng = Number(searchParams.get('destLng'));
    const paramLabel = searchParams.get('destLabel');
    const q = searchParams.get('q');

    if (Number.isFinite(paramLat) && Number.isFinite(paramLng) && paramLat !== 0) {
      setDestCoords({ lat: paramLat, lng: paramLng });
      setDestLabel(paramLabel ?? `${paramLat.toFixed(4)}, ${paramLng.toFixed(4)}`);
      setDestQuery(paramLabel ?? '');
      setDestResults([]);
      setRoutes([]);
    } else if (q && q.trim().length >= 2) {
      setDestCoords(null);
      setDestLabel('');
      setDestQuery(q);
      setRoutes([]);
      void searchAddress(q, 'dest');
    }
  }, [searchParams, searchAddress]);

  const executeRoutePlan = useCallback(
    async (
      origin: { lat: number; lng: number; label: string },
      destination: { lat: number; lng: number; label: string }
    ) => {
      setLoadingRoutes(true);
      setError(null);
      try {
        const res = await api.routes.plan({
          origin,
          destination,
          mode: primaryMode,
          preferences: {
            avoidStairs,
            avoidSteepSlopes,
            preferRampsElevators,
          },
        });
        setRoutes(res.routes);
        if (res.routes[0]) {
          setSelectedRouteId(res.routes[0].id);
          await offlineDb.cacheRoutes(origin.label, destination.label, res.routes);
          await offlineDb.saveRecentDestination({
            label: destination.label,
            lat: destination.lat,
            lng: destination.lng,
          });
          notify({
            title: 'Accessible Routes Ready',
            message: `Route to ${destination.label}: ${formatDistance(res.routes[0].distanceMeters)}, ${formatDuration(res.routes[0].durationSeconds)}, score ${res.routes[0].accessibilityScore}/100.`,
            priority: 'MEDIUM',
            category: 'NAVIGATION',
            dedupeKey: `routes-planned-${destination.lat.toFixed(4)}-${destination.lng.toFixed(4)}`,
          });
        }
      } catch (err) {
        const cached = await offlineDb.getCachedRoutes();
        const exactMatch = cached.find(
          (c) =>
            c.originLabel === origin.label && c.destinationLabel === destination.label
        );
        if (exactMatch && exactMatch.routes.length > 0) {
          setRoutes(exactMatch.routes);
          setSelectedRouteId(exactMatch.routes[0]?.id ?? null);
          setError(
            `Live server unreachable. Showing cached route to ${destination.label} from offline storage.`
          );
        } else {
          setRoutes([]);
          const msg =
            err instanceof Error
              ? err.message
              : `Unable to generate a route to ${destination.label}.`;
          setError(msg);
          if (config.isBlind) announce(msg, { speak: true });
        }
      } finally {
        setLoadingRoutes(false);
      }
    },
    [
      announce,
      avoidStairs,
      avoidSteepSlopes,
      config.isBlind,
      notify,
      preferRampsElevators,
      primaryMode,
    ]
  );

  async function handlePlanRoutes(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    let resolvedOrigin: { lat: number; lng: number; label: string } | null = originCoords
      ? {
          lat: originCoords.lat,
          lng: originCoords.lng,
          label: originLabel || 'Origin',
        }
      : null;

    if (!resolvedOrigin && originLabel.trim().length >= 2) {
      const originSearch = await searchAddress(originLabel.trim(), 'origin');
      const topOrigin = originSearch.results[0];
      if (topOrigin && !originSearch.approximateOnly && !topOrigin.isApproximateSuggestion) {
        resolvedOrigin = {
          lat: topOrigin.lat,
          lng: topOrigin.lng,
          label: topOrigin.label,
        };
        setOriginCoords({ lat: resolvedOrigin.lat, lng: resolvedOrigin.lng });
        setOriginLabel(resolvedOrigin.label);
        setOriginSearchResults([]);
      } else {
        return;
      }
    } else if (!resolvedOrigin) {
      // Origin is empty: ask/offer GPS only when user submits without a starting address
      resolvedOrigin = await useCurrentGps(true);
      if (!resolvedOrigin) {
        const msg =
          'Please enter a starting address, click the GPS button, or tap on the map.';
        setError(msg);
        if (config.isBlind) announce(msg, { speak: true });
        return;
      }
    }

    let resolvedDest: { lat: number; lng: number; label: string } | null = destCoords
      ? {
          lat: destCoords.lat,
          lng: destCoords.lng,
          label: destLabel || destQuery || 'Destination',
        }
      : null;

    if (!resolvedDest) {
      const typedDest = (destLabel || destQuery).trim();
      if (typedDest.length < 2) {
        const msg = 'Please enter a valid destination address or landmark.';
        setError(msg);
        if (config.isBlind) announce(msg, { speak: true });
        return;
      }
      const destSearch = await searchAddress(typedDest, 'dest');
      const topDest = destSearch.results[0];
      if (topDest && !destSearch.approximateOnly && !topDest.isApproximateSuggestion) {
        resolvedDest = {
          lat: topDest.lat,
          lng: topDest.lng,
          label: topDest.label,
        };
        setDestCoords({ lat: resolvedDest.lat, lng: resolvedDest.lng });
        setDestLabel(resolvedDest.label);
        setDestQuery(resolvedDest.label);
        setDestResults([]);
      } else {
        return;
      }
    }

    await executeRoutePlan(resolvedOrigin, resolvedDest);
  }

  function startLiveNavigation(route: ScoredRouteOption) {
    localStorage.setItem(
      ACTIVE_ROUTE_KEY,
      JSON.stringify({
        route,
        origin: {
          lat: originCoords?.lat ?? route.coordinates[0][0],
          lng: originCoords?.lng ?? route.coordinates[0][1],
          label: originLabel || 'Starting Point',
        },
        destination: {
          lat: destCoords?.lat ?? route.coordinates[route.coordinates.length - 1][0],
          lng: destCoords?.lng ?? route.coordinates[route.coordinates.length - 1][1],
          label: destLabel || destQuery || 'Destination',
        },
        mode: primaryMode,
      })
    );
    navigate('/navigate');
  }

  const selectedRoute =
    routes.find((r) => r.id === selectedRouteId) ?? routes[0] ?? null;

  useEffect(() => {
    reportUiState({
      hasOrigin: Boolean(originCoords),
      originLabel,
      hasDestination: Boolean(destLabel || destQuery),
      destinationLabel: destLabel || destQuery,
    });
  }, [destLabel, destQuery, originCoords, originLabel, reportUiState]);

  useEffect(() => {
    if (!pendingRouteCommand) return;
    const cmd = pendingRouteCommand;
    consumeRouteCommand(cmd.id);

    const focusInput = (id: string) => {
      if (typeof document === 'undefined') return;
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (el) {
        if (typeof el.scrollIntoView === 'function') {
          try {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } catch {
            el.scrollIntoView();
          }
        }
        el.focus();
      }
    };

    if (cmd.type === 'SET_DESTINATION' && cmd.value) {
      // Strictly set ONLY the Destination field without overwriting Starting Location
      setDestLabel('');
      setDestCoords(null);
      setDestResults([]);
      setRoutes([]);
      setError(null);
      setDestQuery(cmd.value);
      triggerFieldHighlight('destination');
      focusInput('dest-input');
      void searchAddress(cmd.value, 'dest').then((res) => {
        if (cmd.autoPlan && originCoords && res.results[0] && !res.approximateOnly && !res.results[0].isApproximateSuggestion) {
          const picked = res.results[0];
          setDestCoords({ lat: picked.lat, lng: picked.lng });
          setDestLabel(picked.label);
          setDestQuery(picked.label);
          setDestResults([]);
          void executeRoutePlan(
            { lat: originCoords.lat, lng: originCoords.lng, label: originLabel || 'Starting Location' },
            { lat: picked.lat, lng: picked.lng, label: picked.label }
          );
        }
      });
    } else if (cmd.type === 'SET_STARTING_LOCATION') {
      triggerFieldHighlight('origin');
      if (cmd.value === 'CURRENT_GPS') {
        void useCurrentGps(true);
      } else if (cmd.value) {
        setOriginLabel(cmd.value);
        setOriginCoords(null);
        setOriginGpsAccuracy(null);
        setOriginSearchResults([]);
        setRoutes([]);
        focusInput('origin-input');
        void searchAddress(cmd.value, 'origin');
      }
    } else if (cmd.type === 'FOCUS_DESTINATION') {
      triggerFieldHighlight('destination');
      focusInput('dest-input');
    } else if (cmd.type === 'START_NAVIGATION') {
      if (selectedRoute) {
        startLiveNavigation(selectedRoute);
      } else if (originCoords && destCoords) {
        void executeRoutePlan(
          { lat: originCoords.lat, lng: originCoords.lng, label: originLabel || 'Starting Point' },
          { lat: destCoords.lat, lng: destCoords.lng, label: destLabel || destQuery || 'Destination' }
        );
      } else {
        triggerFieldHighlight('destination');
        focusInput('dest-input');
      }
    }
  }, [
    consumeRouteCommand,
    destCoords,
    destLabel,
    destQuery,
    executeRoutePlan,
    originCoords,
    originLabel,
    pendingRouteCommand,
    searchAddress,
    selectedRoute,
    triggerFieldHighlight,
  ]);

  const hasMapPoint = Boolean(originCoords || destCoords);
  const mapCenter: [number, number] = originCoords
    ? [originCoords.lat, originCoords.lng]
    : destCoords
      ? [destCoords.lat, destCoords.lng]
      : [20, 0];

  const nearbyQuickFacilities = React.useMemo(() => {
    const all = facilitiesQuery.data ?? [];
    if (!originCoords) return [];
    return all
      .filter(
        (f) =>
          haversineDistanceMeters(
            originCoords.lat,
            originCoords.lng,
            f.latitude,
            f.longitude
          ) <= 25_000
      )
      .slice(0, 4);
  }, [facilitiesQuery.data, originCoords]);

  async function handleMapPinSelect(lat: number, lng: number) {
    const targetMode: 'origin' | 'dest' =
      mapPinTarget === 'origin'
        ? 'origin'
        : mapPinTarget === 'dest'
          ? 'dest'
          : !originCoords
            ? 'origin'
            : 'dest';

    const fallbackLabel = `Map Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    if (targetMode === 'origin') {
      setOriginCoords({ lat, lng });
      setOriginLabel(fallbackLabel);
      setOriginSearchResults([]);
      setRoutes([]);
    } else {
      setDestCoords({ lat, lng });
      setDestLabel(fallbackLabel);
      setDestQuery(fallbackLabel);
      setDestResults([]);
      setRoutes([]);
    }

    try {
      const rev = await api.routes.reverseGeocode(lat, lng);
      if (targetMode === 'origin') {
        setOriginLabel(rev.label);
      } else {
        setDestLabel(rev.label);
        setDestQuery(rev.label);
      }
    } catch {
      // keep fallback coordinate label
    }
  }

  const subtitleByProfile =
    config.navigationPresentation === 'AUDIO_FIRST'
      ? 'Audio-first accessible route planner — voice search & spoken route comparisons.'
      : config.navigationPresentation === 'VISUAL_FIRST'
        ? 'Visual-first route planner — barrier alerts, visual signage & vibration turn cues.'
        : config.navigationPresentation === 'COMMUNICATION_FIRST'
          ? 'Communication-first route planner — text search & shareable destination cards.'
          : 'Compare Safest, Fastest, and Balanced routes scored by verified barriers and infrastructure.';

  return (
    <AppShell title="Accessible Route Planner" subtitle={subtitleByProfile}>
      <div className="space-y-6">
        {/* Blind Audio-First Voice Search Bar */}
        {config.voiceNavigation === 'enabled' && (
          <VoiceAssistantWidget
            onSearchQuery={(q) => {
              setDestQuery(q);
              void searchAddress(q, 'dest');
            }}
          />
        )}

        <div className="grid lg:grid-cols-12 gap-6">
          {/* Planning Form */}
          <Card variant="elevated" className={config.isBlind ? 'lg:col-span-12 space-y-5' : 'lg:col-span-5 space-y-5'}>
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl brand-gradient-bg flex items-center justify-center text-white shadow-sm">
                  <Route className="h-4.5 w-4.5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-sm font-bold tracking-tight">Plan Accessible Trip</h2>
                  <p className="text-xs text-[var(--text-secondary)]">Safest, Balanced &amp; Fastest paths</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={config.isBlind ? 'purple' : config.isDeaf ? 'cyan' : config.isNonSpeaking ? 'teal' : 'blue'}>
                  {config.summaryLabel}
                </Badge>
                <Link
                  to="/settings"
                  className="text-xs font-semibold text-[#3867FF] hover:underline"
                >
                  Edit in Settings
                </Link>
              </div>
            </div>

            <form onSubmit={handlePlanRoutes} className="space-y-4">
              <div
                data-navi-section="route-origin"
                className={
                  highlightedField === 'origin'
                    ? 'space-y-2 navi-highlight-ring rounded-2xl p-2'
                    : 'space-y-2'
                }
              >
                <PlaceAutocompleteInput
                  id="origin-input"
                  label="Starting Location"
                  value={originLabel}
                  placeholder="Enter starting city, street, landmark or click GPS"
                  hasConfirmedSelection={Boolean(originCoords)}
                  biasCoords={destCoords}
                  results={originSearchResults}
                  onResultsChange={setOriginSearchResults}
                  onChangeText={(val) => {
                    setOriginLabel(val);
                    setOriginCoords(null);
                    setOriginGpsAccuracy(null);
                    setOriginSearchResults([]);
                    setRoutes([]);
                  }}
                  onSelectPlace={(r) => {
                    setOriginCoords({ lat: r.lat, lng: r.lng });
                    setOriginLabel(r.label);
                    setOriginGpsAccuracy(null);
                    setOriginSearchResults([]);
                    setLocationNotice(null);
                    setRoutes([]);
                    if (config.isBlind) announce(`Origin set to ${r.label}`, { speak: true });
                  }}
                  onPickOnMap={() => setMapPinTarget('origin')}
                  listAriaLabel="Starting location matches"
                  searchButtonAriaLabel="Search starting address"
                  onAnnouncement={(msg) => {
                    if (config.isBlind) announce(msg, { speak: true });
                  }}
                  rightAdornment={
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void useCurrentGps(true)}
                      aria-label="Use current GPS location"
                      title="Use Current GPS"
                    >
                      <Crosshair className="h-4 w-4 text-[#12BFA5]" />
                    </Button>
                  }
                />
                {originCoords && (
                  <p className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5">
                    <MapPin className="h-3 w-3 text-[#12BFA5]" aria-hidden="true" />
                    <span>
                      Origin pinned: {originCoords.lat.toFixed(4)}, {originCoords.lng.toFixed(4)}
                      {originGpsAccuracy ? ` (±${originGpsAccuracy}m)` : ''}
                    </span>
                  </p>
                )}
                {locationNotice && (
                  <p className="text-xs rounded-xl bg-amber-500/12 border border-amber-500/25 px-3 py-2 text-amber-700 dark:text-amber-300">
                    {locationNotice} You can also search an address or pick a location on the map.
                  </p>
                )}
              </div>

              <div
                data-navi-section="route-dest"
                className={
                  highlightedField === 'destination'
                    ? 'space-y-2 navi-highlight-ring rounded-2xl p-2'
                    : 'space-y-2'
                }
              >
                <PlaceAutocompleteInput
                  id="dest-input"
                  label="Destination"
                  value={destLabel || destQuery}
                  placeholder="Enter any city, street, hospital, college or landmark..."
                  hasConfirmedSelection={Boolean(destCoords)}
                  biasCoords={originCoords}
                  results={destResults}
                  onResultsChange={setDestResults}
                  onChangeText={(val) => {
                    setDestLabel('');
                    setDestCoords(null);
                    setDestResults([]);
                    setRoutes([]);
                    setError(null);
                    setDestQuery(val);
                  }}
                  onSelectPlace={(r) => {
                    const picked = { lat: r.lat, lng: r.lng, label: r.label };
                    setDestCoords({ lat: r.lat, lng: r.lng });
                    setDestLabel(r.label);
                    setDestQuery(r.label);
                    setDestResults([]);
                    setError(null);
                    if (config.isBlind) {
                      announce(`Destination set to ${r.label}`, { speak: true });
                    }
                    if (originCoords) {
                      void executeRoutePlan(
                        {
                          lat: originCoords.lat,
                          lng: originCoords.lng,
                          label: originLabel || 'Origin',
                        },
                        picked
                      );
                    }
                  }}
                  onPickOnMap={() => setMapPinTarget('dest')}
                  listAriaLabel="Destination matches"
                  searchButtonAriaLabel="Search destination"
                  onAnnouncement={(msg) => {
                    if (config.isBlind) announce(msg, { speak: true });
                  }}
                  rightAdornment={
                    config.isNonSpeaking ? (
                      <Button
                        type="button"
                        variant="outline"
                        aria-label="Show destination card to helper"
                        onClick={() =>
                          setCommCardText(
                            `Please take me to this destination: ${destLabel || destQuery || 'shown on my map'}.`
                          )
                        }
                      >
                        <Maximize2 className="h-4 w-4 text-[#12BFA5]" />
                      </Button>
                    ) : undefined
                  }
                />

                {destCoords && (
                  <p className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5">
                    <MapPin className="h-3 w-3 text-[#8057F5]" aria-hidden="true" />
                    <span>
                      Destination pinned: {destCoords.lat.toFixed(4)}, {destCoords.lng.toFixed(4)}
                    </span>
                  </p>
                )}

                {nearbyQuickFacilities.length > 0 && (
                  <div className="pt-1">
                    <p className="text-xs font-semibold text-[var(--text-secondary)] mb-2">
                      Nearby Verified Accessible Places:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {nearbyQuickFacilities.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => {
                            const picked = {
                              lat: f.latitude,
                              lng: f.longitude,
                              label: f.name,
                            };
                            setDestCoords({ lat: f.latitude, lng: f.longitude });
                            setDestLabel(f.name);
                            setDestQuery(f.name);
                            setDestResults([]);
                            setRoutes([]);
                            if (config.isBlind) {
                              announce(`Selected ${f.name}`, { speak: true });
                            }
                            if (originCoords) {
                              void executeRoutePlan(
                                {
                                  lat: originCoords.lat,
                                  lng: originCoords.lng,
                                  label: originLabel || 'Origin',
                                },
                                picked
                              );
                            }
                          }}
                          className="text-xs font-medium rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 hover:border-[#3867FF] hover:text-[#3867FF] transition-colors cursor-pointer"
                        >
                          {f.name.split('—')[0].trim()}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Separate Route Surface / Mobility Restrictions */}
              <div
                data-navi-section="route-filters"
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/55 p-3"
              >
                <button
                  type="button"
                  onClick={() => setShowMobilityOptions((v) => !v)}
                  aria-expanded={showMobilityOptions}
                  className="w-full flex items-center justify-between text-xs font-bold text-[var(--text-primary)] cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-[#3867FF]" aria-hidden="true" />
                    Route Surface &amp; Step-Free Filters
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    {showMobilityOptions ? 'Hide' : 'Customize'}
                  </span>
                </button>
                {showMobilityOptions && (
                  <div className="mt-2 pt-2 border-t border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
                    <ToggleSwitch
                      id="route-avoid-stairs"
                      checked={avoidStairs}
                      onChange={setAvoidStairs}
                      label="Avoid Stairs"
                    />
                    <ToggleSwitch
                      id="route-avoid-slopes"
                      checked={avoidSteepSlopes}
                      onChange={setAvoidSteepSlopes}
                      label="Avoid Steep Slopes"
                    />
                    <ToggleSwitch
                      id="route-prefer-ramps"
                      checked={preferRampsElevators}
                      onChange={setPreferRampsElevators}
                      label="Prefer Ramps & Elevators"
                    />
                  </div>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl bg-red-500/12 border border-red-500/25 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={loadingRoutes}>
                <Route className="h-5 w-5" aria-hidden="true" />
                {loadingRoutes ? 'Scoring Accessible Paths...' : 'Compare 3 Accessible Routes'}
              </Button>
            </form>
          </Card>

          {/* Interactive Map (Optional/Visual-First — never required for Blind users) */}
          {!config.isBlind && (
            <Card variant="elevated" className="lg:col-span-7 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-semibold text-[var(--text-secondary)] mr-1">
                    Click map sets:
                  </span>
                  {(['auto', 'origin', 'dest'] as const).map((target) => (
                    <button
                      key={target}
                      type="button"
                      onClick={() => setMapPinTarget(target)}
                      className={`rounded-lg px-2.5 py-1 font-bold border transition-colors cursor-pointer ${
                        mapPinTarget === target
                          ? 'bg-[#3867FF] text-white border-[#3867FF]'
                          : 'surface-card hover:border-[#3867FF]/50'
                      }`}
                    >
                      {target === 'auto'
                        ? !originCoords
                          ? 'Auto (Start)'
                          : 'Auto (Dest)'
                        : target === 'origin'
                          ? 'Starting Point'
                          : 'Destination'}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <Badge tone="teal">Safest</Badge>
                  <Badge tone="blue">Balanced</Badge>
                  <Badge tone="orange">Fastest</Badge>
                </div>
              </div>

              <InteractiveMap
                center={mapCenter}
                zoom={hasMapPoint ? 15 : 2}
                userLocation={originCoords ? [originCoords.lat, originCoords.lng] : null}
                destination={
                  destCoords
                    ? {
                        lat: destCoords.lat,
                        lng: destCoords.lng,
                        label: destLabel || destQuery || 'Destination',
                      }
                    : null
                }
                facilities={facilitiesQuery.data ?? []}
                reports={reportsQuery.data?.reports ?? []}
                routes={routes}
                selectedRouteId={selectedRouteId}
                onSelectRoute={setSelectedRouteId}
                onMapClick={(lat, lng) => {
                  void handleMapPinSelect(lat, lng);
                }}
                heightClass="h-[370px] sm:h-[440px]"
              />
            </Card>
          )}
        </div>

        {/* Loading Skeleton during route comparison */}
        {loadingRoutes && (
          <div className="grid md:grid-cols-3 gap-4" aria-label="Calculating routes">
            <Skeleton className="h-56" />
            <Skeleton className="h-56" />
            <Skeleton className="h-56" />
          </div>
        )}

        {/* Route Comparison Cards */}
        {!loadingRoutes && routes.length > 0 ? (
          <section
            data-navi-section="route-results"
            aria-label="Route Comparison Results"
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold tracking-tight">Route Comparison</h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Scored across slope, stairs, tactile crossings, and verified community reports
                </p>
              </div>
              {config.spokenAlerts !== 'disabled' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const summary = routes
                      .map(
                        (r) =>
                          `${r.profile} route: ${formatDistance(r.distanceMeters)}, ${formatDuration(r.durationSeconds)}, accessibility score ${r.accessibilityScore} out of 100.`
                      )
                      .join(' ');
                    speakText(summary, {
                      volume: preferences.alertVolume,
                      lang: preferences.preferredLanguage,
                    });
                  }}
                >
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                  Speak Route Options
                </Button>
              )}
            </div>
            <div className="grid md:grid-cols-3 gap-4">
              {routes.map((route) => {
                const isSelected = selectedRoute?.id === route.id;
                const scoreTone =
                  route.accessibilityScore >= 80
                    ? 'teal'
                    : route.accessibilityScore >= 60
                      ? 'orange'
                      : 'red';
                const profileAccent =
                  route.profile === 'SAFEST'
                    ? 'bg-emerald-600'
                    : route.profile === 'BALANCED'
                      ? 'bg-[#1D4ED8]'
                      : 'bg-amber-500';
                return (
                  <Card
                    key={route.id}
                    variant={isSelected ? 'elevated' : 'default'}
                    className={`relative overflow-hidden space-y-4 transition-colors ${
                      isSelected ? 'ring-2 ring-[#1D4ED8] border-[#1D4ED8]' : 'hover:border-slate-400 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className={`h-1.5 -mx-5 -mt-5 mb-3 ${profileAccent}`} aria-hidden="true" />
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={route.profile === 'SAFEST' ? 'teal' : route.profile === 'BALANCED' ? 'blue' : 'orange'}>
                            {route.profile}
                          </Badge>
                          {route.accessibilityVerification && (
                            <Badge
                              tone={
                                route.accessibilityVerification === 'VERIFIED'
                                  ? 'teal'
                                  : route.accessibilityVerification === 'ESTIMATED'
                                    ? 'amber'
                                    : 'slate'
                              }
                            >
                              {route.accessibilityVerification === 'VERIFIED'
                                ? 'Verified Access'
                                : route.accessibilityVerification === 'ESTIMATED'
                                  ? 'Estimated Access'
                                  : 'Access Unknown'}
                            </Badge>
                          )}
                        </div>
                        <h3 className="text-base font-bold mt-2">{route.title}</h3>
                      </div>
                      <Badge tone={scoreTone}>{route.accessibilityScore}/100</Badge>
                    </div>

                    {/* Score progress bar */}
                    <div className="space-y-1">
                      <div className="h-1.5 rounded-full bg-[var(--border-subtle)] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${profileAccent}`}
                          style={{ width: `${Math.min(100, Math.max(8, route.accessibilityScore))}%` }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-sm">
                      <div className="elevated-card rounded-xl p-2.5">
                        <span className="block text-[11px] uppercase tracking-wide text-[var(--text-secondary)]">Distance</span>
                        <strong className="text-base">{formatDistance(route.distanceMeters)}</strong>
                      </div>
                      <div className="elevated-card rounded-xl p-2.5">
                        <span className="block text-[11px] uppercase tracking-wide text-[var(--text-secondary)]">Duration</span>
                        <strong className="text-base">{formatDuration(route.durationSeconds)}</strong>
                      </div>
                    </div>

                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      {route.explanation}
                    </p>

                    {route.accessibilityWarning && (
                      <div className="rounded-xl bg-amber-500/12 border border-amber-500/25 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
                        {route.accessibilityWarning}
                      </div>
                    )}

                    {route.isFallbackEstimate && (
                      <div className="rounded-xl bg-amber-500/12 border border-amber-500/25 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
                        Estimated geometry: Live OSRM street graph was unreachable; physical street features may be unknown.
                      </div>
                    )}

                    <div className="flex gap-2 pt-1">
                      <Button
                        type="button"
                        variant={isSelected ? 'secondary' : 'outline'}
                        size="sm"
                        className="flex-1"
                        onClick={() => setSelectedRouteId(route.id)}
                      >
                        {isSelected ? 'Selected' : 'Inspect'}
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        className="flex-1"
                        onClick={() => startLiveNavigation(route)}
                      >
                        <Navigation className="h-4 w-4" aria-hidden="true" />
                        Start
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>
        ) : !loadingRoutes && !routes.length ? (
          <EmptyState
            icon={<Route className="h-6 w-6" />}
            title="Compare accessible paths before you walk"
            description="Choose a starting point and destination above (or tap one of the verified quick-select places) to score Safest, Balanced, and Fastest routes."
          />
        ) : null}

        {/* Selected Route Factor Breakdown */}
        {selectedRoute && (
          <Card variant="elevated" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <Badge tone="purple" className="mb-1.5">Factor Provenance</Badge>
                <h2 className="text-lg font-bold tracking-tight">
                  Infrastructure &amp; Scoring Breakdown — {selectedRoute.title}
                </h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {config.isNonSpeaking && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      setCommCardText(
                        `Please guide me to ${destLabel || destQuery || 'my destination'} (${formatDistance(selectedRoute.distanceMeters)}).`
                      )
                    }
                  >
                    <Maximize2 className="h-4 w-4" aria-hidden="true" />
                    Show Destination Card
                  </Button>
                )}
                <Button onClick={() => startLiveNavigation(selectedRoute)}>
                  <Navigation className="h-4 w-4" aria-hidden="true" />
                  Start Live Navigation
                </Button>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
              {[
                {
                  label: 'Stairs',
                  value:
                    selectedRoute.factors.stairsCount === null
                      ? 'Unknown'
                      : `${selectedRoute.factors.stairsCount} segment(s)`,
                  source: selectedRoute.factors.stairsSource,
                },
                {
                  label: 'Ramps / Step-Free',
                  value:
                    selectedRoute.factors.rampsAvailable === null
                      ? 'Unknown'
                      : `${selectedRoute.factors.rampsAvailable} mapped`,
                  source: selectedRoute.factors.rampsSource,
                },
                {
                  label: 'Surface Condition',
                  value: selectedRoute.factors.surfaceCondition,
                  source: selectedRoute.factors.surfaceSource,
                },
                {
                  label: 'Max Slope',
                  value:
                    selectedRoute.factors.maxSlopePercent === null
                      ? 'Unknown'
                      : `${selectedRoute.factors.maxSlopePercent}%`,
                  source: selectedRoute.factors.slopeSource,
                },
                {
                  label: 'Reported Obstacles',
                  value: `${selectedRoute.factors.reportedObstaclesCount} nearby`,
                  source: selectedRoute.factors.obstaclesSource,
                },
                {
                  label: 'Tactile Crossings',
                  value:
                    selectedRoute.factors.accessibleCrossingsCount === null
                      ? 'Unknown'
                      : `${selectedRoute.factors.accessibleCrossingsCount} mapped`,
                  source: selectedRoute.factors.crossingsSource,
                },
              ].map((item) => (
                <div key={item.label} className="elevated-card rounded-xl p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">{item.label}</span>
                    <Badge tone={item.source === 'UNKNOWN' ? 'slate' : item.source === 'VERIFIED_REPORT' ? 'teal' : 'blue'}>
                      {item.source === 'UNKNOWN' ? (
                        <HelpCircle className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      )}
                      {item.source.replace(/_/g, ' ')}
                    </Badge>
                  </div>
                  <p className="font-bold text-base">{item.value}</p>
                </div>
              ))}
            </div>

            {selectedRoute.knownBarriers.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-bold flex items-center gap-1.5 text-red-600 dark:text-red-400">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  Known Barriers Near Route
                </h3>
                <ul className="space-y-1.5">
                  {selectedRoute.knownBarriers.map((b) => (
                    <li
                      key={b.id}
                      className="elevated-card rounded-xl p-3 text-xs flex flex-wrap items-center justify-between gap-2"
                    >
                      <span>
                        <strong>{b.category.replace(/_/g, ' ')}:</strong> {b.description}
                      </span>
                      <Badge tone={b.verificationStatus === 'VERIFIED' ? 'red' : 'amber'}>
                        {b.verificationStatus}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {selectedRoute.availableFacilities.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-bold flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Accessible Facilities Along Route
                </h3>
                <div className="flex flex-wrap gap-2">
                  {selectedRoute.availableFacilities.map((f) => (
                    <Badge key={f.id} tone="teal">
                      {f.name}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </Card>
        )}

        {commCardText && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 hero-mesh-bg text-white p-6 flex flex-col items-center justify-center text-center gap-6"
          >
            <Badge tone="cyan">Destination Card</Badge>
            <p className="text-3xl sm:text-5xl font-extrabold max-w-3xl leading-tight">{commCardText}</p>
            <div className="flex gap-3">
              <Button size="lg" onClick={() => speakText(commCardText)}>
                <Volume2 className="h-5 w-5" aria-hidden="true" />
                Speak Aloud
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="bg-white/10 text-white border-white/25 hover:bg-white/20"
                onClick={() => setCommCardText(null)}
              >
                <X className="h-5 w-5" aria-hidden="true" />
                Close
              </Button>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
