import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Crosshair,
  MapPin,
  Navigation,
  PhoneCall,
  Route,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { InteractiveMap } from '../components/map/InteractiveMap';
import { VoiceAssistantWidget } from '../components/voice/VoiceAssistantWidget';
import { DeafDashboard } from '../components/experiences/DeafDashboard';
import { BlindDashboard } from '../components/experiences/BlindDashboard';
import { NonSpeakingDashboard } from '../components/experiences/NonSpeakingDashboard';
import { CombinedDashboard } from '../components/experiences/CombinedDashboard';
import { Badge, Button, Card, EmptyState, Input, Skeleton } from '../components/ui/Primitives';
import { useAuth } from '../contexts/AuthContext';
import { useAccessibility, useAccessibilityConfig } from '../contexts/AccessibilityContext';
import { api } from '../lib/api';
import {
  getPermissionIfGrantedLocation,
  requestBrowserLocation,
  type GeolocationStatus,
} from '../lib/geo';
import { offlineDb, type CachedDestination } from '../lib/offlineDb';

const DEFAULT_MAP_CENTER: [number, number] = [37.7785, -122.4175];

function StandardDashboardContent() {
  const { preferences, primaryMode, announce } = useAccessibility();
  const config = useAccessibilityConfig();
  const navigate = useNavigate();

  const [geoStatus, setGeoStatus] = useState<GeolocationStatus>({ state: 'IDLE' });
  const [geoAddress, setGeoAddress] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [recentDestinations, setRecentDestinations] = useState<CachedDestination[]>([]);

  const facilitiesQuery = useQuery({
    queryKey: ['facilities'],
    queryFn: async () => {
      const res = await api.facilities.list();
      await offlineDb.cacheFacilities(res.facilities);
      return res.facilities;
    },
  });

  const reportsQuery = useQuery({
    queryKey: ['reports'],
    queryFn: () => api.reports.list(),
  });

  useEffect(() => {
    offlineDb.getRecentDestinations().then(setRecentDestinations);
    void getPermissionIfGrantedLocation().then(async (status) => {
      if (!status) return;
      setGeoStatus(status);
      if (status.state === 'GRANTED') {
        try {
          const rev = await api.routes.reverseGeocode(status.coords.lat, status.coords.lng);
          setGeoAddress(rev.label);
        } catch {
          setGeoAddress(null);
        }
      }
    });
  }, []);

  async function handleDetectLocation(speakResult = true) {
    setGeoStatus({ state: 'REQUESTING' });
    const status = await requestBrowserLocation();
    setGeoStatus(status);
    if (status.state === 'GRANTED') {
      let readable = `${status.coords.lat.toFixed(5)}, ${status.coords.lng.toFixed(5)}`;
      try {
        const rev = await api.routes.reverseGeocode(status.coords.lat, status.coords.lng);
        readable = rev.label;
        setGeoAddress(rev.label);
      } catch {
        setGeoAddress(null);
      }
      if (speakResult) {
        announce(
          `Location updated: ${readable}. Accuracy within ${status.coords.accuracy ?? 'unknown'} meters.`
        );
      }
    } else if (
      (status.state === 'DENIED' || status.state === 'UNAVAILABLE') &&
      speakResult
    ) {
      announce(status.reason, { speak: false });
    }
  }

  function handleDestinationSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    navigate(`/routes?q=${encodeURIComponent(searchQuery.trim())}`);
  }

  const userLatLng: [number, number] | null =
    geoStatus.state === 'GRANTED'
      ? [geoStatus.coords.lat, geoStatus.coords.lng]
      : null;
  const mapCenter = userLatLng ?? DEFAULT_MAP_CENTER;

  return (
    <div className="space-y-6">
      {/* Live Stats Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="space-y-1 border-l-4 border-l-[#3867FF]">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            Active Mode
          </p>
          <p className="text-lg font-extrabold truncate">{primaryMode.replace(/_/g, ' ')}</p>
        </Card>
        <Card className="space-y-1 border-l-4 border-l-[#12BFA5]">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            Accessible Places
          </p>
          {facilitiesQuery.isLoading ? (
            <Skeleton className="h-7 w-16" />
          ) : (
            <p className="text-2xl font-extrabold">{facilitiesQuery.data?.length ?? 0}</p>
          )}
        </Card>
        <Card className="space-y-1 border-l-4 border-l-[#FF9B54]">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            Barrier Reports
          </p>
          {reportsQuery.isLoading ? (
            <Skeleton className="h-7 w-16" />
          ) : (
            <p className="text-2xl font-extrabold">{reportsQuery.data?.reports.length ?? 0}</p>
          )}
        </Card>
        <Card className="space-y-1 border-l-4 border-l-[#8057F5]">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            GPS Status
          </p>
          <p className="text-lg font-extrabold">
            {geoStatus.state === 'GRANTED' ? 'Active' : geoStatus.state === 'REQUESTING' ? 'Checking...' : 'Standby'}
          </p>
        </Card>
      </div>

      <div className="grid lg:grid-cols-3 gap-5">
        <Card data-navi-section="dashboard-search" className="lg:col-span-2 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-base font-extrabold flex items-center gap-2">
                <Crosshair className="h-5 w-5 text-[#3867FF]" aria-hidden="true" />
                Current Location &amp; Destination Search
              </h2>
              {geoStatus.state === 'GRANTED' ? (
                <p className="text-sm text-[#0D9488] dark:text-[#5EEAD4] font-semibold">
                  GPS Active: {geoAddress ?? `${geoStatus.coords.lat.toFixed(5)}, ${geoStatus.coords.lng.toFixed(5)}`} (&plusmn;
                  {geoStatus.coords.accuracy}m)
                </p>
              ) : geoStatus.state === 'REQUESTING' ? (
                <p className="text-sm text-[var(--text-secondary)]">
                  Requesting browser location permission...
                </p>
              ) : geoStatus.state === 'DENIED' || geoStatus.state === 'UNAVAILABLE' ? (
                <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
                  {geoStatus.reason}
                </p>
              ) : (
                <p className="text-sm text-[var(--text-secondary)]">
                  GPS not yet requested.
                </p>
              )}
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleDetectLocation(true)}
            >
              <Crosshair className="h-4 w-4" aria-hidden="true" />
              Refresh GPS
            </Button>
          </div>

          <form onSubmit={handleDestinationSubmit} className="flex flex-col sm:flex-row gap-2.5">
            <label htmlFor="dashboard-dest-search" className="sr-only">
              Search destination
            </label>
            <div className="relative flex-1">
              <Search
                className="h-4 w-4 absolute left-3.5 top-3.5 text-[var(--text-secondary)]"
                aria-hidden="true"
              />
              <Input
                id="dashboard-dest-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Where would you like to go? (e.g. Civic Hospital, Transit Station)"
                className="pl-10"
              />
            </div>
            <Button type="submit" size="md">
              <Route className="h-4 w-4" aria-hidden="true" />
              Plan Accessible Route
            </Button>
          </form>

          {config.voiceNavigation === 'enabled' && (
            <VoiceAssistantWidget
              compact
              onSearchQuery={(q) => navigate(`/routes?q=${encodeURIComponent(q)}`)}
            />
          )}
        </Card>

        <Card data-navi-section="dashboard-actions" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#8057F5]" aria-hidden="true" />
              Quick Actions
            </h2>
            <Badge tone="blue">{primaryMode.replace(/_/g, ' ')}</Badge>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {preferences.modes.map((m) => (
              <Badge key={m} tone="purple">
                {m.replace(/_/g, ' ')}
              </Badge>
            ))}
            {preferences.avoidStairs && <Badge tone="teal">Avoid Stairs</Badge>}
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <Button variant="primary" size="sm" onClick={() => navigate('/facilities')}>
              <MapPin className="h-4 w-4" aria-hidden="true" />
              Accessible Places
            </Button>
            <Button variant="secondary" size="sm" onClick={() => navigate('/navigate')}>
              <Navigation className="h-4 w-4" aria-hidden="true" />
              Live Nav
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate('/reports')}>
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              Report Barrier
            </Button>
            <Button variant="danger" size="sm" onClick={() => navigate('/emergency')}>
              <PhoneCall className="h-4 w-4" aria-hidden="true" />
              Emergency
            </Button>
          </div>
        </Card>
      </div>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold">Live Surroundings Map</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Teal markers: Accessible facilities &bull; Red/Orange markers: Community barrier reports
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate('/facilities')}>
            <MapPin className="h-4 w-4" aria-hidden="true" />
            All Facilities ({facilitiesQuery.data?.length ?? 0})
          </Button>
        </div>
        <InteractiveMap
          center={mapCenter}
          userLocation={userLatLng}
          facilities={facilitiesQuery.data ?? []}
          reports={reportsQuery.data?.reports ?? []}
          heightClass="h-[340px] sm:h-[420px]"
        />
      </Card>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold">Recent Destinations</h2>
            <Button variant="ghost" size="sm" onClick={() => navigate('/history')}>
              View History
            </Button>
          </div>
          {recentDestinations.length === 0 ? (
            <EmptyState
              icon={Route}
              title="No recent destinations yet"
              description="Plan an accessible route above to cache destinations for quick offline access."
            />
          ) : (
            <ul className="space-y-2">
              {recentDestinations.map((dest) => (
                <li key={dest.id}>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/routes?destLat=${dest.lat}&destLng=${dest.lng}&destLabel=${encodeURIComponent(dest.label)}`
                      )
                    }
                    className="w-full text-left elevated-card rounded-xl p-3.5 hover:border-[#3867FF] flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  >
                    <span className="text-sm font-semibold truncate">{dest.label}</span>
                    <Route className="h-4 w-4 shrink-0 text-[#3867FF]" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold">Nearby Accessible Facilities</h2>
            <Button variant="ghost" size="sm" onClick={() => navigate('/facilities')}>
              Explore All
            </Button>
          </div>
          {facilitiesQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : (
            <div className="space-y-2">
              {(facilitiesQuery.data ?? []).slice(0, 4).map((fac) => (
                <div
                  key={fac.id}
                  className="elevated-card rounded-xl p-3.5 flex items-start justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-bold">{fac.name}</p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {fac.address} &bull; {fac.category.replace(/_/g, ' ')}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      navigate(
                        `/routes?destLat=${fac.latitude}&destLng=${fac.longitude}&destLabel=${encodeURIComponent(fac.name)}`
                      )
                    }
                  >
                    Go
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

export function DashboardPage() {
  const { user, loading } = useAuth();
  const { resolvedExperience } = useAccessibility();
  const config = useAccessibilityConfig();
  const navigate = useNavigate();

  if (!loading && user && !user.onboarded) {
    return <Navigate to="/onboarding" replace />;
  }

  const subtitleByExperience: Record<typeof resolvedExperience, string> = {
    DEAF: 'Visual alerts, vibration notifications, live speech-to-text captions & sign language.',
    BLIND: 'Audio-first controls, spoken surroundings, voice commands & AI obstacle warnings.',
    NON_SPEAKING: 'Communication-first text-to-speech, quick cards, picture board & AI suggestions.',
    COMBINED: 'Combined multi-accessibility workspace tailored to all of your selected needs.',
    STANDARD: 'Accessible mobility routing, AI Vision, and community infrastructure intelligence.',
  };

  return (
    <AppShell
      title={`Welcome${user ? `, ${user.fullName.split(' ')[0]}` : ' to NAVIGUIDE AI'}`}
      subtitle={subtitleByExperience[resolvedExperience]}
    >
      {/* Profile Personalization Indicator Strip */}
      <div className="mb-6 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm">
          <Badge tone={resolvedExperience === 'DEAF' ? 'orange' : resolvedExperience === 'BLIND' ? 'blue' : resolvedExperience === 'NON_SPEAKING' ? 'teal' : 'purple'}>
            {config.summaryLabel}
          </Badge>
          <span className="text-[var(--text-secondary)] font-medium">
            Interface: <strong className="text-[var(--text-primary)]">{config.interfaceMode}</strong>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => navigate('/settings')}>
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            Manage Preferences
          </Button>
        </div>
      </div>

      {resolvedExperience === 'DEAF' && <DeafDashboard />}
      {resolvedExperience === 'BLIND' && <BlindDashboard />}
      {resolvedExperience === 'NON_SPEAKING' && <NonSpeakingDashboard />}
      {resolvedExperience === 'COMBINED' && <CombinedDashboard />}
      {resolvedExperience === 'STANDARD' && <StandardDashboardContent />}
    </AppShell>
  );
}
