import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertOctagon,
  CheckCircle2,
  Crosshair,
  Maximize2,
  Mic,
  PhoneCall,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  UserPlus,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FieldLabel,
  Input,
  Select,
  Textarea,
  ToggleSwitch,
} from '../components/ui/Primitives';
import { useAuth } from '../contexts/AuthContext';
import {
  useAccessibility,
  useAccessibilityConfig,
  useNotificationEngine,
} from '../contexts/AccessibilityContext';
import { api } from '../lib/api';
import { requestBrowserLocation, type GeolocationStatus } from '../lib/geo';
import {
  isSpeechRecognitionSupported,
  speakText,
  startVoiceListener,
} from '../lib/speech';
import {
  triggerDeviceVibration,
  VIBRATION_PATTERNS,
} from '../lib/alertEngine';

const EMERGENCY_TEMPLATES = [
  'I need immediate assistance at my current location.',
  'I am experiencing a medical emergency. Please help or call emergency services.',
  'I am lost or disoriented and need help reaching a safe place.',
  'I cannot speak right now. Please contact me via text message.',
];

export function EmergencyPage() {
  const { user } = useAuth();
  const { resolvedExperience, isBlind, isDeaf, isNonSpeaking, announce } =
    useAccessibility();
  const config = useAccessibilityConfig();
  const { notify } = useNotificationEngine();
  const queryClient = useQueryClient();

  const [message, setMessage] = useState(() =>
    isNonSpeaking
      ? 'I cannot speak right now. Please contact me via text message or help me.'
      : EMERGENCY_TEMPLATES[0]
  );
  const [consentShareLocation, setConsentShareLocation] = useState(false);
  const [geoStatus, setGeoStatus] = useState<GeolocationStatus>({ state: 'IDLE' });

  // Countdown before SOS dispatch to allow canceling accidental presses
  const [countdown, setCountdown] = useState<number | null>(null);
  const [activeEventId, setActiveEventId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [voiceListening, setVoiceListening] = useState(false);
  const [showEmergencyCard, setShowEmergencyCard] = useState(false);

  // Trusted contact form
  const [contactName, setContactName] = useState('');
  const [contactDetails, setContactDetails] = useState('');
  const [relationship, setRelationship] = useState('Family / Caregiver');
  const [allowShareLoc, setAllowShareLoc] = useState(true);

  const contactsQuery = useQuery({
    queryKey: ['trusted-contacts'],
    enabled: Boolean(user),
    queryFn: () => api.emergency.listContacts().then((r) => r.contacts),
  });

  const eventsQuery = useQuery({
    queryKey: ['emergency-events'],
    enabled: Boolean(user),
    queryFn: () => api.emergency.listEvents().then((r) => r.events),
  });

  const createContactMutation = useMutation({
    mutationFn: () =>
      api.emergency.createContact({
        contactName: contactName.trim(),
        contactDetails: contactDetails.trim(),
        relationship: relationship.trim(),
        permissionSettings: {
          shareLocation: allowShareLoc,
          allowEmergencyAlerts: true,
        },
      }),
    onSuccess: () => {
      setContactName('');
      setContactDetails('');
      void queryClient.invalidateQueries({ queryKey: ['trusted-contacts'] });
    },
  });

  const deleteContactMutation = useMutation({
    mutationFn: (id: string) => api.emergency.deleteContact(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['trusted-contacts'] });
    },
  });

  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      setCountdown(null);
      void dispatchEmergencyRequest();
      return;
    }
    const timer = window.setTimeout(() => setCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  async function handleToggleLocationConsent(allowed: boolean) {
    setConsentShareLocation(allowed);
    if (allowed) {
      const status = await requestBrowserLocation();
      setGeoStatus(status);
      if (status.state === 'DENIED' || status.state === 'UNAVAILABLE') {
        setStatusNotice(status.reason);
      }
    }
  }

  async function dispatchEmergencyRequest() {
    triggerDeviceVibration([...VIBRATION_PATTERNS.EMERGENCY]);
    const method: 'TEXT' | 'VOICE' | 'ONE_TAP' = isDeaf
      ? 'TEXT'
      : isBlind
        ? 'VOICE'
        : 'ONE_TAP';

    const lat =
      consentShareLocation && geoStatus.state === 'GRANTED'
        ? geoStatus.coords.lat
        : null;
    const lng =
      consentShareLocation && geoStatus.state === 'GRANTED'
        ? geoStatus.coords.lng
        : null;

    if (!user) {
      setStatusNotice(
        'Emergency alert prepared locally (sign in to log alerts & notify saved trusted contacts). Use Call 911 / SMS buttons below for immediate real-world contact.'
      );
      if (isBlind || isNonSpeaking) {
        speakText(message, { interrupt: true });
      }
      return;
    }

    try {
      const res = await api.emergency.triggerSos({
        method,
        message,
        latitude: lat,
        longitude: lng,
        locationShared: consentShareLocation && lat !== null,
      });
      setActiveEventId(res.event.id);
      setStatusNotice(res.deliveryNotice);
      void queryClient.invalidateQueries({ queryKey: ['emergency-events'] });
      notify({
        title: 'SOS Alert Logged',
        message: res.deliveryNotice,
        priority: 'CRITICAL',
        category: 'EMERGENCY',
        vibrationPattern: [...VIBRATION_PATTERNS.EMERGENCY],
        repeatCritical: false,
      });
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'Could not log emergency request.';
      setStatusNotice(errMsg);
      if (config.isBlind) announce(errMsg, { speak: true });
    }
  }

  async function handleCancelEmergency() {
    setCountdown(null);
    if (activeEventId && user) {
      try {
        await api.emergency.cancelSos(activeEventId);
        setStatusNotice('Emergency request cancelled.');
        setActiveEventId(null);
        void queryClient.invalidateQueries({ queryKey: ['emergency-events'] });
      } catch {
        setStatusNotice('Cancelled local emergency state.');
      }
    } else {
      setStatusNotice('Cancelled accidental SOS countdown.');
    }
    if (isBlind) announce('Emergency request cancelled.', { speak: true });
  }

  function handleVoiceSos() {
    if (!isSpeechRecognitionSupported()) {
      setCountdown(3);
      return;
    }
    setVoiceListening(true);
    startVoiceListener({
      onResult: (transcript) => {
        setMessage(transcript);
        setVoiceListening(false);
        setCountdown(3);
      },
      onError: () => {
        setVoiceListening(false);
      },
      onEnd: () => setVoiceListening(false),
    });
  }

  const coordsText =
    consentShareLocation && geoStatus.state === 'GRANTED'
      ? `My GPS location: https://maps.google.com/?q=${geoStatus.coords.lat.toFixed(5)},${geoStatus.coords.lng.toFixed(5)}`
      : '';
  const smsBody = encodeURIComponent(
    `${message}${coordsText ? ` — ${coordsText}` : ''}`
  );

  return (
    <AppShell
      title="Universal Emergency Assistance"
      subtitle={`Adapted for ${resolvedExperience.replace(/_/g, ' ')} mode — SOS, trusted contacts & consent-based location sharing.`}
    >
      <div className="space-y-6">
        {/* Honest Emergency Disclaimer */}
        <div
          role="note"
          className="rounded-2xl border border-red-500/35 bg-red-500/8 p-4 flex items-start gap-3 text-sm"
        >
          <div className="h-9 w-9 shrink-0 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="text-xs sm:text-sm leading-relaxed">
            <strong>Important Safety Notice:</strong> NAVIGUIDE AI logs alerts for your trusted contacts and prepares native Call/SMS links, but it does <strong>not</strong> automatically dispatch 911 or municipal emergency services. If you are in immediate danger, place a direct call or text to local emergency responders.
          </div>
        </div>

        <div className="grid lg:grid-cols-12 gap-6">
          {/* SOS Control Panel */}
          <Card variant="elevated" data-navi-section="sos-trigger" className="lg:col-span-7 space-y-5 border-2 border-red-500/35">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-lg bg-red-600 text-white flex items-center justify-center shadow-sm">
                  <AlertOctagon className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-lg font-extrabold tracking-tight text-red-600 dark:text-red-400">
                    SOS Emergency Trigger
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    4-second safety countdown prevents accidental triggers
                  </p>
                </div>
              </div>
              <Badge tone="purple">{resolvedExperience} ADAPTED</Badge>
            </div>

            {countdown !== null ? (
              <div
                role="alert"
                className="rounded-xl bg-red-600 border border-red-700 text-white p-6 text-center space-y-4 shadow-md"
              >
                <p className="text-3xl font-extrabold tracking-tight">
                  Sending SOS Alert in {countdown}...
                </p>
                <p className="text-sm text-red-100">
                  Press Cancel immediately if this was triggered accidentally.
                </p>
                <Button
                  size="lg"
                  variant="outline"
                  className="bg-white text-red-700 border-white font-extrabold hover:bg-red-50"
                  onClick={handleCancelEmergency}
                >
                  <XCircle className="h-5 w-5" aria-hidden="true" />
                  CANCEL ACCIDENTAL SOS
                </Button>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setCountdown(4)}
                  className="relative min-h-[104px] rounded-xl bg-red-600 hover:bg-red-700 border border-red-700 text-white p-5 font-extrabold text-xl flex items-center justify-center gap-3 shadow-sm cursor-pointer transition-colors focus:ring-4 focus:ring-red-300"
                >
                  <span className="h-3 w-3 rounded-full bg-white animate-pulse-beacon" aria-hidden="true" />
                  <ShieldAlert className="h-8 w-8" aria-hidden="true" />
                  TRIGGER SOS (4s)
                </button>

                {isBlind && (
                  <button
                    type="button"
                    onClick={handleVoiceSos}
                    className="min-h-[104px] rounded-2xl hero-mesh-bg text-white p-5 font-bold text-lg flex items-center justify-center gap-3 cursor-pointer shadow-lg hover:brightness-110 transition-all"
                  >
                    <Mic className="h-7 w-7 text-[#25C9E8]" aria-hidden="true" />
                    {voiceListening ? 'Speak Emergency...' : 'Voice-Activated SOS'}
                  </button>
                )}
                {isNonSpeaking && (
                  <>
                    <button
                      type="button"
                      onClick={() => speakText(message, { interrupt: true })}
                      className="min-h-[104px] rounded-2xl brand-gradient-bg text-white p-5 font-bold text-lg flex items-center justify-center gap-3 cursor-pointer shadow-lg hover:brightness-110 transition-all"
                    >
                      <Volume2 className="h-7 w-7" aria-hidden="true" />
                      Speak SOS Aloud
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowEmergencyCard(true)}
                      className="min-h-[92px] rounded-2xl hero-mesh-bg text-white p-5 font-bold text-lg flex items-center justify-center gap-3 cursor-pointer sm:col-span-2 shadow-lg hover:brightness-110 transition-all"
                    >
                      <Maximize2 className="h-7 w-7 text-[#12BFA5]" aria-hidden="true" />
                      Show Fullscreen Emergency Card to Helper
                    </button>
                  </>
                )}
                {(isDeaf || (!isBlind && !isNonSpeaking)) && (
                  <a
                    href={`sms:?body=${smsBody}`}
                    className="min-h-[104px] rounded-2xl hero-mesh-bg text-white p-5 font-bold text-lg flex items-center justify-center gap-3 shadow-lg hover:brightness-110 transition-all"
                  >
                    <Send className="h-6 w-6 text-[#25C9E8]" aria-hidden="true" />
                    Open Text SMS App
                  </a>
                )}
              </div>
            )}

            {statusNotice && (
              <div
                role="status"
                className="rounded-xl border border-[#12BFA5]/40 bg-[#12BFA5]/10 p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 text-sm font-medium">
                  <CheckCircle2 className="h-5 w-5 text-[#12BFA5] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{statusNotice}</span>
                </div>
                {activeEventId && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleCancelEmergency}
                  >
                    Cancel Request
                  </Button>
                )}
              </div>
            )}

            {/* Consent-Based Location Sharing */}
            <div className="elevated-card rounded-2xl p-4 space-y-2">
              <ToggleSwitch
                id="em-loc-consent"
                checked={consentShareLocation}
                onChange={handleToggleLocationConsent}
                label="Permission: Share my live GPS coordinates with this emergency alert"
                description="Location is only read and attached when you explicitly turn this on."
              />
              {consentShareLocation && geoStatus.state === 'GRANTED' && (
                <p className="text-xs font-mono text-[#12BFA5] flex items-center gap-1.5 font-semibold">
                  <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                  Ready to share: {geoStatus.coords.lat.toFixed(5)},{' '}
                  {geoStatus.coords.lng.toFixed(5)}
                </p>
              )}
            </div>

            {/* Emergency Message Templates */}
            <div className="space-y-2.5">
              <FieldLabel htmlFor="em-message">Emergency Message</FieldLabel>
              <Textarea
                id="em-message"
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
              <div className="flex flex-wrap gap-1.5">
                {EMERGENCY_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl}
                    type="button"
                    onClick={() => setMessage(tpl)}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium hover:border-[#3867FF] hover:text-[#3867FF] transition-colors cursor-pointer text-left"
                  >
                    {tpl}
                  </button>
                ))}
              </div>
            </div>

            {/* Direct Device Action Handoffs */}
            <div className="flex flex-wrap gap-2.5 pt-3 border-t border-[var(--border-subtle)]">
              <a href="tel:911">
                <Button variant="danger" size="md">
                  <PhoneCall className="h-4 w-4" aria-hidden="true" />
                  Direct Call Emergency (911)
                </Button>
              </a>
              <a href={`sms:?body=${smsBody}`}>
                <Button variant="outline" size="md">
                  Send via Device SMS
                </Button>
              </a>
            </div>
          </Card>

          {/* Trusted Contacts & Alert History */}
          <div data-navi-section="sos-contacts" className="lg:col-span-5 space-y-5">
            <Card variant="elevated" className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold flex items-center gap-2 tracking-tight">
                  <UserPlus className="h-5 w-5 text-[#3867FF]" aria-hidden="true" />
                  Trusted Contacts
                </h2>
                {user && <Badge tone="teal">{contactsQuery.data?.length ?? 0} saved</Badge>}
              </div>
              {!user ? (
                <EmptyState
                  className="py-6 px-4"
                  icon={<UserPlus className="h-5 w-5" />}
                  title="Sign in to manage contacts"
                  description="Save trusted emergency contacts and consent preferences to your account."
                />
              ) : (
                <>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!contactName.trim() || !contactDetails.trim()) return;
                      createContactMutation.mutate();
                    }}
                    className="space-y-3"
                  >
                    <Input
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="Contact Name (e.g., Elena Chen)"
                      aria-label="Trusted contact name"
                    />
                    <Input
                      value={contactDetails}
                      onChange={(e) => setContactDetails(e.target.value)}
                      placeholder="Phone number or email"
                      aria-label="Trusted contact phone or email"
                    />
                    <Select
                      value={relationship}
                      onChange={(e) => setRelationship(e.target.value)}
                      aria-label="Relationship"
                    >
                      <option value="Family / Caregiver">Family / Caregiver</option>
                      <option value="Friend">Friend</option>
                      <option value="Support Coordinator">Support Coordinator</option>
                    </Select>
                    <ToggleSwitch
                      id="tc-share-loc"
                      checked={allowShareLoc}
                      onChange={setAllowShareLoc}
                      label="Allow location sharing during SOS"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={
                        !contactName.trim() ||
                        !contactDetails.trim() ||
                        createContactMutation.isPending
                      }
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Add Trusted Contact
                    </Button>
                  </form>

                  <div className="space-y-2 pt-2">
                    {(contactsQuery.data ?? []).map((c) => (
                      <div
                        key={c.id}
                        className="elevated-card rounded-xl p-3 flex items-center justify-between gap-2"
                      >
                        <div>
                          <p className="text-sm font-bold">{c.contactName}</p>
                          <p className="text-xs text-[var(--text-secondary)]">
                            {c.contactDetails} &bull; {c.relationship}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove ${c.contactName}`}
                          onClick={() => deleteContactMutation.mutate(c.id)}
                          className="text-red-500 hover:text-red-700 p-1.5 rounded-lg hover:bg-red-500/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                    {(contactsQuery.data?.length ?? 0) === 0 && (
                      <p className="text-xs text-[var(--text-secondary)] text-center py-2">
                        No trusted contacts saved yet.
                      </p>
                    )}
                  </div>
                </>
              )}
            </Card>

            {user && (
              <Card variant="elevated" className="space-y-3">
                <h3 className="text-base font-bold tracking-tight">Recent Emergency Log</h3>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {(eventsQuery.data ?? []).slice(0, 5).map((ev) => (
                    <div key={ev.id} className="elevated-card rounded-xl p-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <Badge
                          tone={
                            ev.status === 'CANCELLED'
                              ? 'slate'
                              : ev.status === 'SENT'
                                ? 'red'
                                : 'amber'
                          }
                        >
                          {ev.status} &bull; {ev.method}
                        </Badge>
                        <span>{new Date(ev.createdAt).toLocaleTimeString()}</span>
                      </div>
                      <p className="font-medium">{ev.message}</p>
                    </div>
                  ))}
                  {(eventsQuery.data?.length ?? 0) === 0 && (
                    <p className="text-xs text-[var(--text-secondary)] text-center py-2">
                      No emergency requests logged.
                    </p>
                  )}
                </div>
              </Card>
            )}
          </div>
        </div>
      </div>

      {showEmergencyCard && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen Emergency Communication Card"
          className="fixed inset-0 z-50 bg-red-950 text-white p-6 flex flex-col items-center justify-center text-center gap-6"
        >
          <p className="text-xs font-extrabold uppercase tracking-widest text-red-300">
            NAVIGUIDE AI &bull; EMERGENCY ASSISTANCE CARD
          </p>
          <p className="text-3xl sm:text-5xl font-extrabold max-w-3xl leading-tight">
            {message}
          </p>
          {coordsText && (
            <p className="text-sm font-mono text-red-200">{coordsText}</p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button
              size="lg"
              variant="primary"
              onClick={() => speakText(message, { interrupt: true })}
            >
              <Volume2 className="h-5 w-5" aria-hidden="true" />
              Speak Aloud
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="bg-white/10 text-white border-red-300"
              onClick={() => setShowEmergencyCard(false)}
            >
              <X className="h-5 w-5" aria-hidden="true" />
              Close Card
            </Button>
          </div>
        </div>
      )}
    </AppShell>
  );
}
