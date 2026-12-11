import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Camera,
  Crosshair,
  EarOff,
  History,
  MapPin,
  Mic,
  MicOff,
  Navigation,
  Route,
  Search,
  ShieldAlert,
  Trash2,
  Vibrate,
} from 'lucide-react';
import { InteractiveMap } from '../../components/map/InteractiveMap';
import { Badge, Button, Card, Input, Select } from '../../components/ui/Primitives';
import {
  useAccessibility,
  useAccessibilityConfig,
  useNotificationEngine,
} from '../../contexts/AccessibilityContext';
import { api } from '../../lib/api';
import {
  getPermissionIfGrantedLocation,
  requestBrowserLocation,
  type GeolocationStatus,
} from '../../lib/geo';
import {
  isSpeechRecognitionSupported,
  startLiveSpeechTranscription,
} from '../../lib/speech';
import { VIBRATION_PATTERNS } from '../../lib/alertEngine';

const DEFAULT_MAP_CENTER: [number, number] = [37.7785, -122.4175];

const VISUAL_ALERT_PRESETS = [
  {
    id: 'vehicle',
    title: 'Possible Vehicle Approaching',
    label: 'Possible vehicle approaching nearby crosswalk.',
    priority: 'CRITICAL' as const,
    pattern: [...VIBRATION_PATTERNS.VEHICLE],
    patternLabel: '3 strong pulses',
  },
  {
    id: 'obstacle',
    title: 'Visual Obstacle Warning',
    label: 'Obstacle detected ahead on pedestrian path.',
    priority: 'HIGH' as const,
    pattern: [...VIBRATION_PATTERNS.OBSTACLE],
    patternLabel: '2 medium pulses',
  },
  {
    id: 'crossing',
    title: 'Pedestrian Crossing Ahead',
    label: 'Signalized pedestrian crossing approaching.',
    priority: 'MEDIUM' as const,
    pattern: [...VIBRATION_PATTERNS.ROUTE_CHANGE],
    patternLabel: '2 short pulses',
  },
  {
    id: 'route',
    title: 'Visual Route Update',
    label: 'Navigation route updated to safer accessible path.',
    priority: 'LOW' as const,
    pattern: [...VIBRATION_PATTERNS.ROUTE_CHANGE],
    patternLabel: '2 short pulses',
  },
];

export function DeafDashboard() {
  const navigate = useNavigate();
  const { preferences } = useAccessibility();
  const config = useAccessibilityConfig();
  const { notify, alertHistory } = useNotificationEngine();

  const [geoStatus, setGeoStatus] = useState<GeolocationStatus>({ state: 'IDLE' });
  const [searchQuery, setSearchQuery] = useState('');
  const [vibrationSupported] = useState(
    () => typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
  );

  // Live Speech-to-Text state (ephemeral in-memory only; never stored on server)
  const [sttListening, setSttListening] = useState(false);
  const [sttLang, setSttLang] = useState(() => {
    const lang = preferences.hearingPreferences?.preferredLanguage ?? preferences.preferredLanguage;
    return lang === 'es' ? 'es-ES' : lang === 'fr' ? 'fr-FR' : lang === 'hi' ? 'hi-IN' : 'en-US';
  });
  const [transcriptLines, setTranscriptLines] = useState<string[]>([]);
  const [interimText, setInterimText] = useState('');
  const [manualCaptionInput, setManualCaptionInput] = useState('');
  const [sttError, setSttError] = useState<string | null>(null);
  const stopSttRef = useRef<(() => void) | null>(null);

  const facilitiesQuery = useQuery({
    queryKey: ['facilities'],
    queryFn: () => api.facilities.list().then((r) => r.facilities),
  });

  const reportsQuery = useQuery({
    queryKey: ['reports'],
    queryFn: () => api.reports.list(),
  });

  useEffect(() => {
    void getPermissionIfGrantedLocation().then((status) => {
      if (status) setGeoStatus(status);
    });
    return () => {
      stopSttRef.current?.();
    };
  }, []);

  function triggerVisualTestAlert(preset: (typeof VISUAL_ALERT_PRESETS)[number]) {
    notify({
      title: preset.title,
      message: `${preset.label} (${preset.patternLabel})`,
      priority: preset.priority,
      category: preset.id === 'route' ? 'NAVIGATION' : 'OBSTACLE',
      vibrationPattern: preset.pattern,
      dedupeKey: `deaf-preview-${preset.id}-${Date.now()}`,
    });
  }

  function toggleSpeechToText() {
    if (sttListening) {
      stopSttRef.current?.();
      stopSttRef.current = null;
      setSttListening(false);
      setInterimText('');
      return;
    }

    setSttError(null);
    const stopFn = startLiveSpeechTranscription({
      lang: sttLang,
      onTranscript: (finalChunk, interimChunk) => {
        if (finalChunk) {
          setTranscriptLines((prev) => [...prev.slice(-14), finalChunk]);
        }
        setInterimText(interimChunk);
      },
      onError: (msg) => setSttError(msg),
      onStatusChange: (listening) => setSttListening(listening),
    });
    stopSttRef.current = stopFn;
  }

  function handleDestinationSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    navigate(`/routes?q=${encodeURIComponent(searchQuery.trim())}`);
  }

  const userLatLng: [number, number] | null =
    geoStatus.state === 'GRANTED' ? [geoStatus.coords.lat, geoStatus.coords.lng] : null;
  const sttSupported = isSpeechRecognitionSupported();

  return (
    <div className="space-y-6" aria-label="Deaf Visual-First Dashboard">
      {/* Deaf Mode Visual Status Header Strip */}
      <div className="rounded-2xl border border-amber-500/45 bg-[var(--bg-surface)] p-5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-600 text-white">
            <EarOff className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-[#C2410C] dark:text-[#FDBA74]">
              Deaf &amp; Hard-of-Hearing Visual-First Experience
            </p>
            <h2 className="text-lg font-extrabold">
              Interactive Map, Visual Navigation, Live Alerts &amp; Speech-to-Text
            </h2>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="orange">Visual Alerts: {config.visualAlerts.toUpperCase()}</Badge>
          <Badge tone={vibrationSupported ? 'teal' : 'slate'}>
            <Vibrate className="h-3.5 w-3.5" aria-hidden="true" />
            {vibrationSupported ? 'Vibration Ready' : 'Visual Flash Mode'}
          </Badge>
          <Badge tone={sttListening ? 'teal' : 'blue'}>
            Captions: {sttListening ? 'LISTENING' : 'STANDBY'}
          </Badge>
          <Button variant="danger" size="sm" onClick={() => navigate('/emergency')}>
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            6. Text Emergency SOS
          </Button>
        </div>
      </div>

      {/* Priority 1 (Interactive Map) + Priority 2 (Destination Search) & Priority 3 (Visual Navigation) */}
      <div className="grid lg:grid-cols-12 gap-5">
        {/* 1. Interactive Map */}
        <Card className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-extrabold flex items-center gap-2">
                <MapPin className="h-5 w-5 text-[#3867FF]" aria-hidden="true" />
                1. Interactive Traffic &amp; Accessibility Map
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Teal: Accessible facilities &bull; Red/Orange: Visual traffic &amp; barrier warnings
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void requestBrowserLocation().then(setGeoStatus)}
            >
              <Crosshair className="h-4 w-4" aria-hidden="true" />
              {geoStatus.state === 'GRANTED' ? 'GPS Active' : 'Detect GPS'}
            </Button>
          </div>
          <InteractiveMap
            center={userLatLng ?? DEFAULT_MAP_CENTER}
            userLocation={userLatLng}
            facilities={facilitiesQuery.data ?? []}
            reports={reportsQuery.data?.reports ?? []}
            heightClass="h-[340px]"
          />
        </Card>

        {/* 2. Destination Search & 3. Visual Navigation */}
        <Card className="lg:col-span-5 space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <h3 className="text-base font-extrabold flex items-center gap-2">
              <Search className="h-5 w-5 text-[#3867FF]" aria-hidden="true" />
              2. Destination Search &amp; 3. Visual Navigation
            </h3>

            <form onSubmit={handleDestinationSubmit} className="flex flex-col sm:flex-row gap-2">
              <label htmlFor="deaf-dest-search" className="sr-only">
                Search destination
              </label>
              <Input
                id="deaf-dest-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Type destination (e.g., Civic Hospital, Metro)"
                className="flex-1"
              />
              <Button type="submit" size="md">
                <Route className="h-4 w-4" aria-hidden="true" />
                Visual Route
              </Button>
            </form>

            {/* Large Directional Arrow Visual Cue */}
            <div className="rounded-xl bg-[#0F172A] text-white p-4 flex items-center gap-4 border border-slate-700 shadow-sm">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#1D4ED8] text-white">
                <ArrowUpRight className="h-9 w-9" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#FDBA74]">
                  Visual Turn-by-Turn Display
                </p>
                <p className="text-base font-extrabold leading-snug">
                  Large arrows, visual traffic banners &amp; distinct haptic vibrations — zero sound needed.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <Button variant="primary" size="sm" onClick={() => navigate('/navigate')}>
              <Navigation className="h-4 w-4" aria-hidden="true" />
              Visual Nav
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate('/vision')}>
              <Camera className="h-4 w-4" aria-hidden="true" />
              Traffic Camera
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate('/sign-language')}>
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              Sign Language
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate('/history')}>
              <History className="h-4 w-4" aria-hidden="true" />
              History
            </Button>
          </div>
        </Card>
      </div>

      {/* Priority 4 (Live Alerts) + Priority 5 (Speech-to-Text) */}
      <div className="grid lg:grid-cols-12 gap-5">
        {/* 4. Live Visual & Vibration Alerts */}
        <Card className="lg:col-span-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-extrabold flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-[#FF9B54]" aria-hidden="true" />
                4. Live Visual &amp; Vibration Alerts
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Important traffic, obstacle, and navigation alerts trigger prominent visual banners and distinct haptic patterns.
              </p>
            </div>
            <Badge tone="orange">{alertHistory.length} Logged</Badge>
          </div>

          <div className="grid sm:grid-cols-2 gap-2.5">
            {VISUAL_ALERT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => triggerVisualTestAlert(preset)}
                className="text-left elevated-card rounded-xl p-3.5 hover:border-[#FF9B54] cursor-pointer space-y-1 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold uppercase text-[#C2410C] dark:text-[#FDBA74]">
                    {preset.priority}
                  </span>
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    {preset.patternLabel}
                  </span>
                </div>
                <p className="text-sm font-bold">{preset.label}</p>
              </button>
            ))}
          </div>

          {alertHistory.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-[var(--border-subtle)]">
              <p className="text-xs font-bold text-[var(--text-secondary)]">
                Recent Visual Alerts
              </p>
              {alertHistory.slice(0, 3).map((a) => (
                <div
                  key={a.id}
                  className="elevated-card rounded-xl px-3 py-2 text-xs flex items-center justify-between gap-2"
                >
                  <span className="font-semibold truncate">{a.title}: {a.message}</span>
                  <Badge tone={a.priority === 'CRITICAL' ? 'red' : 'orange'}>
                    {a.priority}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* 5. Live Speech-to-Text Captions */}
        <Card className="lg:col-span-6 space-y-3 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-extrabold flex items-center gap-2">
                <Mic className="h-5 w-5 text-[#FF9B54]" aria-hidden="true" />
                5. Live Speech-to-Text Captions
              </h3>
              <Badge tone={sttListening ? 'teal' : sttSupported ? 'blue' : 'orange'}>
                {sttListening
                  ? 'Listening Live'
                  : sttSupported
                    ? 'Ready'
                    : 'Browser STT Unavailable'}
              </Badge>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Converts nearby speech into readable text in real time. Conversations are <strong>not</strong> recorded or stored by default.
            </p>
          </div>

          <div
            aria-live="polite"
            className="min-h-[140px] max-h-[200px] overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 space-y-2"
          >
            {transcriptLines.length === 0 && !interimText ? (
              <p className="text-sm text-[var(--text-secondary)]">
                {sttSupported
                  ? 'Press "Start Captions" to transcribe nearby spoken words onto your screen.'
                  : 'Live microphone transcription is unavailable in this browser (use Chrome/Edge or type a conversation note below).'}
              </p>
            ) : (
              <>
                {transcriptLines.map((line, i) => (
                  <p key={i} className="text-base font-semibold leading-snug">
                    {line}
                  </p>
                ))}
                {interimText && (
                  <p className="text-base italic text-[var(--text-secondary)]">
                    {interimText}...
                  </p>
                )}
              </>
            )}
          </div>

          {sttError && (
            <p role="alert" className="text-xs text-amber-700 dark:text-amber-300 font-semibold">
              {sttError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={sttListening ? 'danger' : 'primary'}
              size="sm"
              onClick={toggleSpeechToText}
              disabled={!sttSupported}
            >
              {sttListening ? (
                <>
                  <MicOff className="h-4 w-4" aria-hidden="true" /> Stop Captions
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" aria-hidden="true" /> Start Captions
                </>
              )}
            </Button>
            <Select
              aria-label="Caption language"
              value={sttLang}
              onChange={(e) => setSttLang(e.target.value)}
              className="!w-auto !min-h-[38px] !py-1.5 text-xs"
            >
              <option value="en-US">English</option>
              <option value="es-ES">Español</option>
              <option value="fr-FR">Français</option>
              <option value="hi-IN">हिन्दी</option>
            </Select>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setTranscriptLines([]);
                setInterimText('');
              }}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Clear
            </Button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!manualCaptionInput.trim()) return;
              setTranscriptLines((prev) => [...prev.slice(-14), manualCaptionInput.trim()]);
              setManualCaptionInput('');
            }}
            className="flex gap-2 pt-1"
          >
            <Input
              value={manualCaptionInput}
              onChange={(e) => setManualCaptionInput(e.target.value)}
              placeholder="Ask someone to type here..."
              aria-label="Manual text note input"
              className="text-xs"
            />
            <Button type="submit" size="sm" variant="outline">
              Add Note
            </Button>
          </form>
        </Card>
      </div>

      {/* Nearby Accessible Facilities */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold">Nearby Accessible Facilities</h3>
          <Button variant="ghost" size="sm" onClick={() => navigate('/facilities')}>
            Explore All
          </Button>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {(facilitiesQuery.data ?? []).slice(0, 4).map((fac) => (
            <div
              key={fac.id}
              className="elevated-card rounded-xl p-3.5 flex flex-col justify-between gap-2.5"
            >
              <div>
                <p className="text-sm font-bold">{fac.name}</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {fac.category.replace(/_/g, ' ')} &bull; {fac.address}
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
                Visual Route
              </Button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
