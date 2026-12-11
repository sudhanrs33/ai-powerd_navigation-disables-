import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertOctagon,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  CheckCircle2,
  Clock,
  Map as MapIcon,
  Maximize2,
  Navigation,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  Vibrate,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AccessibilityMode,
  ReportCategory,
  ScoredRouteOption,
} from '../types';
import { AppShell } from '../components/layout/AppShell';
import { InteractiveMap } from '../components/map/InteractiveMap';
import { NavigationBlindCameraPanel } from '../components/vision/NavigationBlindCameraPanel';
import { VoiceAssistantWidget } from '../components/voice/VoiceAssistantWidget';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FieldLabel,
  Input,
  Select,
} from '../components/ui/Primitives';
import {
  useAccessibility,
  useAccessibilityConfig,
  useNotificationEngine,
} from '../contexts/AccessibilityContext';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../lib/api';
import {
  distancePointToPolylineMeters,
  formatDistance,
  formatDuration,
  haversineDistanceMeters,
} from '../lib/geo';
import { speakText, stopSpeaking } from '../lib/speech';
import { VIBRATION_PATTERNS } from '../lib/alertEngine';

const ACTIVE_ROUTE_KEY = 'naviguide_active_route';

interface StoredActiveRoute {
  route: ScoredRouteOption;
  origin: { lat: number; lng: number; label: string };
  destination: { lat: number; lng: number; label: string };
  mode: AccessibilityMode;
}

export function LiveNavigationPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { preferences, primaryMode, announce } = useAccessibility();
  const config = useAccessibilityConfig();
  const { notify } = useNotificationEngine();

  const [session, setSession] = useState<StoredActiveRoute | null>(() => {
    try {
      const raw = localStorage.getItem(ACTIVE_ROUTE_KEY);
      return raw ? (JSON.parse(raw) as StoredActiveRoute) : null;
    } catch {
      return null;
    }
  });

  const [stepIndex, setStepIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [trackingGps, setTrackingGps] = useState(false);
  const [livePos, setLivePos] = useState<[number, number] | null>(null);
  const [rerouteCount, setRerouteCount] = useState(0);
  const [rerouteBanner, setRerouteBanner] = useState<string | null>(null);

  const [showObstacleForm, setShowObstacleForm] = useState(false);
  const [obstacleCategory, setObstacleCategory] =
    useState<ReportCategory>('BLOCKED_PATHWAY');
  const [obstacleReason, setObstacleReason] = useState(
    'Sidewalk blocked ahead by construction barrier'
  );
  const [rerouting, setRerouting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [showMapForBlind, setShowMapForBlind] = useState(false);
  const [showHelpCard, setShowHelpCard] = useState<string | null>(null);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const offRouteCooldownRef = useRef(0);

  const currentStep = session?.route.steps[stepIndex] ?? null;

  const { remainingDistanceMeters, remainingDurationSeconds, estimatedArrivalTime } =
    useMemo(() => {
      if (!session) {
        return {
          remainingDistanceMeters: 0,
          remainingDurationSeconds: 0,
          estimatedArrivalTime: '--:--',
        };
      }
      if (completed) {
        return {
          remainingDistanceMeters: 0,
          remainingDurationSeconds: 0,
          estimatedArrivalTime: 'Arrived',
        };
      }
      const steps = session.route.steps;
      let dist = 0;
      let dur = 0;
      for (let i = stepIndex; i < steps.length; i++) {
        dist += steps[i].distanceMeters;
        dur += steps[i].durationSeconds;
      }
      if (steps.length === 0) {
        dist = session.route.distanceMeters;
        dur = session.route.durationSeconds;
      }
      const etaDate = new Date(Date.now() + dur * 1000);
      return {
        remainingDistanceMeters: Math.max(0, Math.round(dist)),
        remainingDurationSeconds: Math.max(0, Math.round(dur)),
        estimatedArrivalTime: etaDate.toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
      };
    }, [session, stepIndex, completed]);

  const handleCompleteTrip = useCallback(async () => {
    if (!session || completed) return;
    setCompleted(true);
    notify({
      title: 'Destination Reached',
      message: `You have arrived at ${session.destination.label}.`,
      priority: 'HIGH',
      category: 'ARRIVAL',
      vibrationPattern: [...VIBRATION_PATTERNS.ARRIVAL],
      dedupeKey: `arrival-${session.route.id}`,
    });
    if (user) {
      try {
        await api.history.create({
          routeId: null,
          originLabel: session.origin.label,
          destinationLabel: session.destination.label,
          destinationLat: session.destination.lat,
          destinationLng: session.destination.lng,
          mode: primaryMode,
          routeProfile: session.route.profile,
          distanceMeters: session.route.distanceMeters,
          durationSeconds: session.route.durationSeconds,
          accessibilityScore: session.route.accessibilityScore,
          reroutedCount: rerouteCount,
          completed: true,
        });
      } catch {
        // non-blocking if offline
      }
    }
  }, [session, completed, notify, user, primaryMode, rerouteCount]);

  // Dynamic step announcement adapted to the active profile via Notification Engine
  useEffect(() => {
    if (!session || !currentStep || paused || completed) return;
    notify({
      title: `Step ${stepIndex + 1} of ${session.route.steps.length}`,
      message: `${currentStep.instruction} (${formatDistance(currentStep.distanceMeters)})`,
      priority: 'MEDIUM',
      category: 'NAVIGATION',
      vibrationPattern: [...VIBRATION_PATTERNS.ROUTE_CHANGE],
      dedupeKey: `nav-step-${session.route.id}-${stepIndex}`,
    });
  }, [stepIndex, paused, completed, session, currentStep, notify]);

  useEffect(() => {
    if (!trackingGps) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsNotice('Live GPS tracking is unsupported in this browser.');
      setTrackingGps(false);
      return;
    }
    setGpsNotice(null);
    const watchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setLivePos([lat, lng]);
        setGpsNotice(null);

        if (!session || paused || completed) return;

        // Check arrival within 25 meters of destination
        const distToDest = haversineDistanceMeters(
          lat,
          lng,
          session.destination.lat,
          session.destination.lng
        );
        if (distToDest <= 25) {
          await handleCompleteTrip();
          return;
        }

        // Check off-route deviation (>65m from polyline, 20s cooldown)
        const deviation = distancePointToPolylineMeters(
          lat,
          lng,
          session.route.coordinates
        );
        const now = Date.now();
        if (deviation > 65 && now - offRouteCooldownRef.current > 20_000) {
          offRouteCooldownRef.current = now;
          setRerouteBanner(
            `You moved ${Math.round(deviation)}m off route. Recalculating path from your live GPS position...`
          );
          try {
            const replanned = await api.routes.plan({
              origin: { lat, lng, label: 'Current GPS Position' },
              destination: session.destination,
              mode: primaryMode,
              preferences: {
                avoidStairs: preferences.avoidStairs,
                avoidSteepSlopes: preferences.avoidSteepSlopes,
                preferRampsElevators: preferences.preferRampsElevators,
              },
            });
            const updatedRoute =
              replanned.routes.find((r) => r.profile === session.route.profile) ??
              replanned.routes[0];
            if (updatedRoute) {
              const nextSession: StoredActiveRoute = {
                ...session,
                origin: { lat, lng, label: 'Current GPS Position' },
                route: updatedRoute,
              };
              setSession(nextSession);
              localStorage.setItem(ACTIVE_ROUTE_KEY, JSON.stringify(nextSession));
              setStepIndex(0);
              setRerouteCount((c) => c + 1);
              setRerouteBanner(
                `Off-route recalculation complete. Updated distance: ${formatDistance(updatedRoute.distanceMeters)}.`
              );
              notify({
                title: 'Route Recalculated',
                message: `Updated path from your current position (${formatDistance(updatedRoute.distanceMeters)} remaining).`,
                priority: 'HIGH',
                category: 'NAVIGATION',
                vibrationPattern: [...VIBRATION_PATTERNS.ROUTE_CHANGE],
                dedupeKey: `offroute-${now}`,
              });
            }
          } catch {
            setRerouteBanner(
              'You moved off route, but live route recalculation could not reach the server. Check connectivity.'
            );
          }
        }
      },
      (err) => {
        setTrackingGps(false);
        setGpsNotice(
          err.code === err.PERMISSION_DENIED
            ? 'GPS permission denied. Enable location access to track live position and auto-reroute.'
            : 'GPS signal unavailable right now. Continue using step controls below.'
        );
      },
      { enableHighAccuracy: true, maximumAge: 5000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [
    trackingGps,
    session,
    paused,
    completed,
    primaryMode,
    preferences.avoidStairs,
    preferences.avoidSteepSlopes,
    preferences.preferRampsElevators,
    notify,
    handleCompleteTrip,
  ]);

  function handleRepeat() {
    if (currentStep) {
      announce(
        `${currentStep.instruction}. Distance ${formatDistance(currentStep.distanceMeters)}.`,
        { speak: config.spokenAlerts !== 'disabled' || config.isBlind }
      );
    }
  }

  function handleNextStep() {
    if (!session) return;
    if (stepIndex < session.route.steps.length - 1) {
      setStepIndex((i) => i + 1);
    } else {
      void handleCompleteTrip();
    }
  }

  function handleStopNavigation() {
    stopSpeaking();
    localStorage.removeItem(ACTIVE_ROUTE_KEY);
    setSession(null);
    navigate('/routes');
  }

  async function handleSmartReroute() {
    if (!session) return;
    setRerouting(true);
    const blockedLat = livePos?.[0] ?? currentStep?.latitude ?? session.origin.lat;
    const blockedLng = livePos?.[1] ?? currentStep?.longitude ?? session.origin.lng;

    try {
      const res = await api.routes.reroute({
        origin: {
          lat: livePos?.[0] ?? session.origin.lat,
          lng: livePos?.[1] ?? session.origin.lng,
          label: livePos ? 'Current GPS Position' : session.origin.label,
        },
        destination: session.destination,
        mode: primaryMode,
        blockedPoint: {
          lat: blockedLat,
          lng: blockedLng,
          reason: obstacleReason,
          category: obstacleCategory,
        },
        currentRouteCoordinates: session.route.coordinates,
      });

      const nextSession: StoredActiveRoute = {
        ...session,
        route: res.recommendedRoute,
      };
      setSession(nextSession);
      localStorage.setItem(ACTIVE_ROUTE_KEY, JSON.stringify(nextSession));
      setStepIndex(0);
      setRerouteCount((c) => c + 1);
      setRerouteBanner(`${res.voiceWarning} ${res.rerouteReason}`);
      setShowObstacleForm(false);

      notify({
        title: 'Smart Reroute Activated',
        message: res.voiceWarning,
        priority: 'HIGH',
        category: 'OBSTACLE',
        vibrationPattern: [...VIBRATION_PATTERNS.OBSTACLE],
        dedupeKey: `reroute-${Date.now()}`,
      });
    } catch (err) {
      setRerouteBanner(
        err instanceof Error
          ? `Rerouting failed: ${err.message}`
          : 'Unable to recalculate route.'
      );
    } finally {
      setRerouting(false);
    }
  }

  if (!session) {
    return (
      <AppShell
        title="Live Navigation"
        subtitle={`${config.navigationPresentation.replace(/_/g, ' ')} presentation layer over shared routing engine.`}
      >
        <EmptyState
          className="max-w-xl mx-auto"
          icon={<Navigation className="h-6 w-6" />}
          title="No active route selected"
          description="Choose a starting point and destination in the Accessible Route Planner to start turn-by-turn guidance."
          action={
            <Button size="lg" onClick={() => navigate('/routes')}>
              <Navigation className="h-5 w-5" aria-hidden="true" />
              Open Accessible Route Planner
            </Button>
          }
        />
      </AppShell>
    );
  }

  const centerPos: [number, number] =
    livePos ??
    (currentStep
      ? [currentStep.latitude, currentStep.longitude]
      : session.route.coordinates[0]);

  const instructionLower = currentStep?.instruction.toLowerCase() ?? '';
  const directionLabel = instructionLower.includes('left')
    ? 'TURN LEFT'
    : instructionLower.includes('right')
      ? 'TURN RIGHT'
      : 'PROCEED STRAIGHT';

  return (
    <AppShell
      title="Live Navigation"
      subtitle={`${session.origin.label} → ${session.destination.label}`}
    >
      <div className="space-y-5">
        {gpsNotice && (
          <div
            role="status"
            className="rounded-2xl border border-amber-500/40 bg-amber-500/12 p-3.5 text-xs sm:text-sm font-medium text-amber-900 dark:text-amber-200"
          >
            {gpsNotice}
          </div>
        )}
        {rerouteBanner && (
          <div
            role="alert"
            className="rounded-2xl border border-amber-500/50 bg-amber-500/15 p-4 text-sm font-medium text-amber-900 dark:text-amber-100"
          >
            {rerouteBanner}
          </div>
        )}

        {/* BLIND AUDIO-FIRST: Voice command control & Automatic Blind Camera */}
        {config.isBlind && (
          <>
            <VoiceAssistantWidget
              onRepeatDirections={handleRepeat}
              onPauseNavigation={() => setPaused(true)}
              onResumeNavigation={() => setPaused(false)}
              onStopNavigation={handleStopNavigation}
            />
            <NavigationBlindCameraPanel
              activeTripKey={session.route.id}
              isNavigationActive={!completed}
              isNavigationPaused={paused}
            />
          </>
        )}

        {/* Primary Instruction Card — Shared Engine, Profile-Adapted Presentation */}
        <Card
          data-navi-section="nav-card"
          className={`hero-mesh-bg text-white space-y-5 shadow-2xl ${
            config.isDeaf
              ? 'border-2 border-[#25C9E8]/70'
              : config.isNonSpeaking
                ? 'border-2 border-[#12BFA5]/70'
                : config.isBlind
                  ? 'border-2 border-[#8057F5]/70'
                  : 'border-2 border-[#3867FF]/70'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="teal">
                Score {session.route.accessibilityScore}/100
              </Badge>
              <Badge tone="cyan">{config.navigationPresentation.replace(/_/g, ' ')}</Badge>
              {config.isDeaf && (
                <Badge tone="orange">
                  <Vibrate className="h-3.5 w-3.5" aria-hidden="true" />
                  Visual + Vibration Turns
                </Badge>
              )}
              {paused && <Badge tone="amber">Paused</Badge>}
            </div>
            <span className="text-sm font-medium text-slate-200 inline-flex items-center gap-2">
              <Clock className="h-4 w-4 text-[#25C9E8]" aria-hidden="true" />
              Remaining: <strong>{formatDistance(remainingDistanceMeters)}</strong> &bull;{' '}
              {formatDuration(remainingDurationSeconds)} &bull; ETA{' '}
              <strong>{estimatedArrivalTime}</strong>
            </span>
          </div>

          {session.route.accessibilityWarning && (
            <div className="rounded-xl bg-amber-500/20 border border-amber-400/40 px-3 py-2 text-xs text-amber-100">
              {session.route.accessibilityWarning}
            </div>
          )}

          {!completed && session.route.steps.length > 0 && (
            <div className="space-y-1.5">
              <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#1D4ED8] transition-all duration-300"
                  style={{
                    width: `${Math.round(((stepIndex + 1) / session.route.steps.length) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          {completed ? (
            <div className="py-4 space-y-3">
              <div className="flex items-center gap-2.5 text-[#12BFA5]">
                <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
                <h2 className="text-2xl font-bold text-white">Destination Reached</h2>
              </div>
              <p className="text-slate-200">
                Arrived at {session.destination.label}. Trip recorded to your navigation history.
              </p>
              <Button variant="accent" onClick={handleStopNavigation}>
                Plan Another Route
              </Button>
            </div>
          ) : (
            <>
              <div className="flex items-start gap-4">
                {/* Large Directional Arrow (Extra prominent in Visual-First / Deaf mode) */}
                <div
                  className={`flex shrink-0 items-center justify-center rounded-2xl shadow-lg ${
                    config.isDeaf
                      ? 'h-24 w-24 bg-amber-500 border border-amber-600 text-slate-950'
                      : 'h-16 w-16 bg-[#1D4ED8] text-white'
                  }`}
                  aria-hidden="true"
                >
                  {instructionLower.includes('left') ? (
                    <ArrowLeft className={config.isDeaf ? 'h-14 w-14' : 'h-10 w-10'} />
                  ) : instructionLower.includes('right') ? (
                    <ArrowRight className={config.isDeaf ? 'h-14 w-14' : 'h-10 w-10'} />
                  ) : (
                    <ArrowUp className={config.isDeaf ? 'h-14 w-14' : 'h-10 w-10'} />
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs uppercase tracking-wider text-[#25C9E8] font-bold">
                      Step {stepIndex + 1} of {session.route.steps.length}
                    </p>
                    {config.isDeaf && (
                      <span className="rounded-lg bg-[#FF9B54] px-2.5 py-0.5 text-xs font-extrabold text-slate-950">
                        {directionLabel}
                      </span>
                    )}
                    {currentStep && (
                      <span className="text-xs font-bold text-slate-200">
                        {formatDistance(currentStep.distanceMeters)}
                      </span>
                    )}
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold leading-snug tracking-tight" aria-live="polite">
                    {currentStep?.instruction ?? 'Proceed along highlighted path.'}
                  </h2>
                  {currentStep?.accessibilityCue && (
                    <p className="text-sm text-[#FF9B54] font-medium">{currentStep.accessibilityCue}</p>
                  )}
                </div>
              </div>

              {/* Large Mobile-First Action Buttons */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                {!config.isDeaf && (
                  <Button size="lg" variant="primary" onClick={handleRepeat}>
                    <Volume2 className="h-5 w-5" aria-hidden="true" />
                    Repeat
                  </Button>
                )}
                {config.isNonSpeaking && (
                  <Button
                    size="lg"
                    variant="accent"
                    onClick={() =>
                      setShowHelpCard(
                        `Please guide me to ${session.destination.label}. Current step: ${currentStep?.instruction ?? ''}`
                      )
                    }
                  >
                    <Maximize2 className="h-5 w-5" aria-hidden="true" />
                    Ask Helper
                  </Button>
                )}
                <Button
                  size="lg"
                  variant="secondary"
                  onClick={() => setPaused((p) => !p)}
                >
                  {paused ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
                  {paused ? 'Resume' : 'Pause'}
                </Button>
                <Button size="lg" variant="primary" onClick={handleNextStep}>
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                  {stepIndex < session.route.steps.length - 1 ? 'Next Step' : 'Finish'}
                </Button>
                <Button size="lg" variant="danger" onClick={handleStopNavigation}>
                  <Square className="h-5 w-5" aria-hidden="true" />
                  Stop
                </Button>
              </div>
            </>
          )}
        </Card>

        {/* Non-Speaking Destination Communication Bar */}
        {config.isNonSpeaking && (
          <Card variant="elevated" className="border-[#12BFA5]/40 bg-[#12BFA5]/10 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold">Destination Communication Assistant</p>
              <p className="text-xs text-[var(--text-secondary)]">
                Show or speak your destination to anyone nearby if you need guidance.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="accent"
                onClick={() =>
                  speakText(`Please take me to ${session.destination.label}.`, {
                    volume: preferences.alertVolume,
                    lang: preferences.preferredLanguage,
                    rate: preferences.communicationPreferences?.speechRate ?? 0.98,
                  })
                }
              >
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                Speak Destination
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setShowHelpCard(`Please take me to this destination: ${session.destination.label}`)
                }
              >
                <Maximize2 className="h-4 w-4" aria-hidden="true" />
                Show Destination Card
              </Button>
            </div>
          </Card>
        )}

        {/* Smart Rerouting, GPS & AI Vision Controls */}
        <div className="grid md:grid-cols-2 gap-4">
          {config.voiceNavigation === 'enabled' && !config.isBlind && (
            <VoiceAssistantWidget
              onRepeatDirections={handleRepeat}
              onPauseNavigation={() => setPaused(true)}
              onResumeNavigation={() => setPaused(false)}
              onStopNavigation={handleStopNavigation}
            />
          )}

          <Card
            data-navi-section="nav-controls"
            className={
              config.isBlind || config.voiceNavigation !== 'enabled'
                ? 'md:col-span-2 flex flex-wrap items-center justify-between gap-3'
                : 'flex flex-wrap items-center justify-between gap-3'
            }
          >
            <div className="flex flex-wrap gap-2">
              <Button
                variant={trackingGps ? 'primary' : 'outline'}
                size="sm"
                onClick={() => setTrackingGps((v) => !v)}
              >
                {trackingGps ? 'Live GPS Tracking: ON' : 'Enable Live GPS Watch'}
              </Button>
              {config.cameraAssistance === 'enabled' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => navigate('/vision')}
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  Open AI Vision
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate('/emergency')}
              >
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                Emergency SOS
              </Button>
              {config.isBlind && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowMapForBlind((v) => !v)}
                >
                  <MapIcon className="h-4 w-4" aria-hidden="true" />
                  {showMapForBlind ? 'Hide Map' : 'Show Visual Map'}
                </Button>
              )}
            </div>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setShowObstacleForm((v) => !v)}
            >
              <AlertOctagon className="h-4 w-4" aria-hidden="true" />
              Obstacle Ahead — Reroute
            </Button>
          </Card>
        </div>

        {showObstacleForm && (
          <Card className="border-amber-500/50 space-y-4">
            <h3 className="text-base font-bold flex items-center gap-2">
              <RotateCcw className="h-5 w-5 text-amber-600" aria-hidden="true" />
              Report Obstacle &amp; Smart Reroute
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Reporting an obstacle logs it for community verification, recalculates route accessibility scores, and selects a safer alternative corridor.
            </p>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel htmlFor="reroute-cat">Obstacle Type</FieldLabel>
                <Select
                  id="reroute-cat"
                  value={obstacleCategory}
                  onChange={(e) => setObstacleCategory(e.target.value as ReportCategory)}
                >
                  <option value="BLOCKED_PATHWAY">Blocked Pathway</option>
                  <option value="BROKEN_RAMP">Broken Ramp</option>
                  <option value="CONSTRUCTION_BARRIER">Construction Barrier</option>
                  <option value="NON_FUNCTIONAL_ELEVATOR">Non-Functional Elevator</option>
                  <option value="UNSAFE_CROSSING">Unsafe Crossing</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="reroute-reason">Description</FieldLabel>
                <Input
                  id="reroute-reason"
                  value={obstacleReason}
                  onChange={(e) => setObstacleReason(e.target.value)}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowObstacleForm(false)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={handleSmartReroute} disabled={rerouting}>
                {rerouting ? 'Recalculating...' : 'Submit & Recalculate Route'}
              </Button>
            </div>
          </Card>
        )}

        {/* Text Step-by-Step List (Screen-Reader & Text-First Friendly) */}
        <Card variant="elevated" data-navi-section="nav-steps" className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold tracking-tight">
              All Route Steps ({session.route.steps.length})
            </h3>
            <Badge tone="blue">Step {stepIndex + 1} Active</Badge>
          </div>
          <ol className="space-y-2">
            {session.route.steps.map((step, idx) => (
              <li
                key={idx}
                className={`rounded-xl p-3.5 text-sm flex items-center justify-between gap-2 transition-all ${
                  idx === stepIndex
                    ? 'border-2 border-[#3867FF] bg-[#3867FF]/10 font-bold shadow-sm'
                    : idx < stepIndex
                      ? 'elevated-card opacity-70'
                      : 'elevated-card'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <span
                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      idx === stepIndex
                        ? 'brand-gradient-bg text-white'
                        : 'bg-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <span>{step.instruction}</span>
                </span>
                <span className="text-xs font-medium text-[var(--text-secondary)] shrink-0">
                  {formatDistance(step.distanceMeters)}
                </span>
              </li>
            ))}
          </ol>
        </Card>

        {/* Map (Shown by default for Deaf & Non-Speaking; optional toggle for Blind) */}
        {(!config.isBlind || showMapForBlind) && (
          <Card variant="elevated">
            <InteractiveMap
              center={centerPos}
              userLocation={livePos ?? [session.origin.lat, session.origin.lng]}
              destination={session.destination}
              routes={[session.route]}
              selectedRouteId={session.route.id}
              heightClass="h-[300px] sm:h-[380px]"
            />
          </Card>
        )}

        {showHelpCard && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 hero-mesh-bg text-white p-6 flex flex-col items-center justify-center text-center gap-6"
          >
            <Badge tone="cyan">Helper Guidance Card</Badge>
            <p className="text-3xl sm:text-5xl font-extrabold max-w-3xl leading-tight">{showHelpCard}</p>
            <div className="flex gap-3">
              <Button size="lg" onClick={() => speakText(showHelpCard)}>
                <Volume2 className="h-5 w-5" aria-hidden="true" />
                Speak Aloud
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="bg-white/10 text-white border-white/25 hover:bg-white/20"
                onClick={() => setShowHelpCard(null)}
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
