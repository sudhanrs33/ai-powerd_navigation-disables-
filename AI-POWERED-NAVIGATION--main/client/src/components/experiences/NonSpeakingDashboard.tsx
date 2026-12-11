import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ambulance,
  Bus,
  Compass,
  Droplets,
  Hand,
  HeartPulse,
  Hospital,
  MapPin,
  Maximize2,
  MessageSquare,
  Pause,
  Phone,
  Pill,
  Play,
  Plus,
  RotateCcw,
  Route,
  Search,
  Share2,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Utensils,
  Volume2,
  X,
} from 'lucide-react';
import { InteractiveMap } from '../../components/map/InteractiveMap';
import { Badge, Button, Card, FieldLabel, Input, Select } from '../../components/ui/Primitives';
import { useAuth } from '../../contexts/AuthContext';
import { useAccessibility, useNotificationEngine } from '../../contexts/AccessibilityContext';
import { api } from '../../lib/api';
import {
  getPermissionIfGrantedLocation,
  requestBrowserLocation,
  type GeolocationStatus,
} from '../../lib/geo';
import {
  getAvailableVoices,
  isSpeechSynthesisSupported,
  pauseSpeaking,
  resumeSpeaking,
  speakText,
  stopSpeaking,
} from '../../lib/speech';

const QUICK_HELP_PHRASES = [
  'I need help.',
  'Please guide me.',
  'I cannot speak. Please communicate using text.',
  'Please take me to this destination.',
  'I need medical assistance.',
];

const EXTRA_QUICK_PHRASES = [
  'Please wait.',
  'Please call someone.',
  'I need directions.',
  'Where is the nearest hospital?',
  'Thank you.',
];

type PictureCategory =
  | 'Food'
  | 'Transport'
  | 'Directions'
  | 'Health'
  | 'Emergency'
  | 'Personal needs';

const PICTURE_BOARD: Record<
  PictureCategory,
  Array<{ id: string; label: string; phraseToken: string; icon: React.ComponentType<{ className?: string }> }>
> = {
  Food: [
    { id: 'food-meal', label: 'Food / Meal', phraseToken: 'I need food.', icon: Utensils },
    { id: 'food-water', label: 'Water', phraseToken: 'I need drinking water.', icon: Droplets },
  ],
  Transport: [
    { id: 'tr-bus', label: 'Bus / Transit', phraseToken: 'Please take me to the bus or transit station.', icon: Bus },
    { id: 'tr-go', label: 'Take me here', phraseToken: 'Please take me to this destination.', icon: Route },
  ],
  Directions: [
    { id: 'dir-where', label: 'Guide me', phraseToken: 'Please guide me.', icon: Compass },
    { id: 'dir-place', label: 'This location', phraseToken: 'Please show me directions to this location.', icon: MapPin },
  ],
  Health: [
    { id: 'hl-hosp', label: 'Hospital', phraseToken: 'I need to reach the nearest hospital.', icon: Hospital },
    { id: 'hl-pharm', label: 'Pharmacy', phraseToken: 'Where is the nearest pharmacy?', icon: Pill },
    { id: 'hl-med', label: 'Medical Help', phraseToken: 'I need medical assistance.', icon: HeartPulse },
  ],
  Emergency: [
    { id: 'em-sos', label: 'Emergency', phraseToken: 'This is an emergency. Please help me.', icon: Ambulance },
    { id: 'em-call', label: 'Call Contact', phraseToken: 'Please call my emergency contact.', icon: Phone },
  ],
  'Personal needs': [
    { id: 'pn-restroom', label: 'Restroom', phraseToken: 'Where is an accessible restroom?', icon: MapPin },
    { id: 'pn-text', label: 'Use Text', phraseToken: 'I cannot speak. Please communicate using text.', icon: MessageSquare },
  ],
};

function buildLocalAiSuggestions(draft: string): string[] {
  const lower = draft.toLowerCase();
  if (lower.includes('hospital') || lower.includes('medical') || lower.includes('doctor')) {
    return [
      'I need medical assistance. Please help me reach the nearest hospital.',
      'Please take me to the nearest medical center.',
    ];
  }
  if (lower.includes('bus') || lower.includes('station') || lower.includes('train')) {
    return [
      'Please guide me to the nearest bus or transit station.',
      'Please take me to this destination.',
    ];
  }
  if (lower.includes('restroom') || lower.includes('bathroom') || lower.includes('toilet')) {
    return [
      'Excuse me, where is the nearest accessible restroom?',
      'Please guide me to an accessible bathroom.',
    ];
  }
  const clean = draft.trim();
  const cap = clean.charAt(0).toUpperCase() + clean.slice(1);
  return [
    `I cannot speak. Please communicate using text. ${cap}${/[.!?]$/.test(cap) ? '' : '.'}`,
    `Please guide me: ${cap}${/[.!?]$/.test(cap) ? '' : '.'}`,
  ];
}

export function NonSpeakingDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { preferences } = useAccessibility();
  const { notify } = useNotificationEngine();
  const queryClient = useQueryClient();

  const [messageText, setMessageText] = useState(
    'Please take me to this destination.'
  );
  const [lastSpokenMsg, setLastSpokenMsg] = useState('');
  const [speechLang, setSpeechLang] = useState(() => {
    const lang = preferences.speechPreferences?.preferredLanguage ?? preferences.preferredLanguage;
    return lang === 'es' ? 'es-ES' : lang === 'fr' ? 'fr-FR' : lang === 'hi' ? 'hi-IN' : 'en-US';
  });
  const [speechRate, setSpeechRate] = useState(
    preferences.communicationPreferences?.speechRate ?? 0.98
  );
  const [selectedVoice, setSelectedVoice] = useState(
    preferences.communicationPreferences?.voiceName ?? ''
  );
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [isPaused, setIsPaused] = useState(false);
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);

  const [showBigCard, setShowBigCard] = useState<string | null>(null);
  const [aiSuggestions, setAiSuggestions] = useState<string[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [picCategory, setPicCategory] = useState<PictureCategory>('Health');
  const [pictureTokens, setPictureTokens] = useState<string[]>([]);
  const [newPhrase, setNewPhrase] = useState('');
  const [geoStatus, setGeoStatus] = useState<GeolocationStatus>({ state: 'IDLE' });
  const [destQuery, setDestQuery] = useState('');
  const [locationShareNotice, setLocationShareNotice] = useState<string | null>(null);

  const phrasesQuery = useQuery({
    queryKey: ['saved-phrases'],
    enabled: Boolean(user),
    queryFn: () => api.communication.listPhrases().then((r) => r.phrases),
  });

  const facilitiesQuery = useQuery({
    queryKey: ['facilities'],
    queryFn: () => api.facilities.list().then((r) => r.facilities),
  });

  const createPhraseMutation = useMutation({
    mutationFn: (phrase: string) =>
      api.communication.createPhrase({ phrase, category: 'PERSONAL', isQuickButton: true }),
    onSuccess: () => {
      setNewPhrase('');
      void queryClient.invalidateQueries({ queryKey: ['saved-phrases'] });
    },
  });

  const deletePhraseMutation = useMutation({
    mutationFn: (id: string) => api.communication.deletePhrase(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['saved-phrases'] });
    },
  });

  useEffect(() => {
    void getPermissionIfGrantedLocation().then((status) => {
      if (status) setGeoStatus(status);
    });
    const loadVoices = () => setVoices(getAvailableVoices());
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }, []);

  function speakMessage(textToSpeak: string) {
    if (!textToSpeak.trim()) return;
    setTtsNotice(null);
    setIsPaused(false);
    setLastSpokenMsg(textToSpeak);
    if (!isSpeechSynthesisSupported()) {
      setTtsNotice('Text-to-Speech is unavailable in this browser. Showing fullscreen text card instead.');
      setShowBigCard(textToSpeak);
      return;
    }
    const ok = speakText(textToSpeak, {
      volume: preferences.alertVolume,
      lang: speechLang,
      rate: speechRate,
      voiceName: selectedVoice || undefined,
      interrupt: true,
    });
    if (!ok) {
      setTtsNotice('Could not play speech audio. Showing fullscreen card instead.');
      setShowBigCard(textToSpeak);
    }
  }

  async function handleSuggestClearer() {
    if (!messageText.trim()) return;
    setLoadingSuggestions(true);
    try {
      const res = await api.communication.suggest(messageText.trim());
      setAiSuggestions(res.suggestions);
    } catch {
      setAiSuggestions(buildLocalAiSuggestions(messageText));
    } finally {
      setLoadingSuggestions(false);
    }
  }

  function appendPictureToken(token: string) {
    setPictureTokens((prev) => {
      const next = [...prev, token];
      setMessageText(next.join(' '));
      return next;
    });
  }

  async function handleShareLocationWithConsent() {
    const confirmed = window.confirm(
      'Share your current GPS coordinates in your communication message?'
    );
    if (!confirmed) return;
    const status = await requestBrowserLocation();
    setGeoStatus(status);
    if (status.state === 'GRANTED') {
      const coordsMsg = `I am at coordinates ${status.coords.lat.toFixed(5)}, ${status.coords.lng.toFixed(5)}. Please take me to ${destQuery.trim() || 'this destination'}.`;
      setMessageText(coordsMsg);
      setLocationShareNotice('Current GPS coordinates inserted into your message.');
    } else if (status.state === 'DENIED' || status.state === 'UNAVAILABLE') {
      setLocationShareNotice(status.reason);
      notify({
        title: 'Location Unavailable',
        message: status.reason,
        priority: 'LOW',
        category: 'SYSTEM',
      });
    }
  }

  const userLatLng: [number, number] | null =
    geoStatus.state === 'GRANTED' ? [geoStatus.coords.lat, geoStatus.coords.lng] : null;

  const allDefaultPhrases = [...QUICK_HELP_PHRASES, ...EXTRA_QUICK_PHRASES];

  return (
    <div className="space-y-6" aria-label="Non-Speaking Communication-First Dashboard">
      {/* Header Banner */}
      <div className="rounded-2xl border border-emerald-600/40 bg-[var(--bg-surface)] p-5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-700 text-white">
            <MessageSquare className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-[#0F766E] dark:text-[#5EEAD4]">
              Non-Speaking Communication-First Experience
            </p>
            <h2 className="text-lg font-extrabold">
              Communication Board, Text-to-Speech, Quick Help &amp; Visual Navigation
            </h2>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="md" onClick={() => navigate('/sign-language')}>
            <Hand className="h-4 w-4" aria-hidden="true" />
            Camera Communication Assistant
          </Button>
          <Button variant="danger" size="md" onClick={() => navigate('/emergency')}>
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            6. Emergency Assistance
          </Button>
        </div>
      </div>

      {/* Priority 4: One-Tap Quick Help Bar */}
      <Card className="space-y-3 border-l-4 border-l-[#12BFA5]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold">4. Quick Help (One-Tap Display or Speak)</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Tap any essential phrase below to immediately speak it aloud or display it fullscreen — no voice input required.
            </p>
          </div>
          <Badge tone="teal">Zero Voice Input Required</Badge>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {QUICK_HELP_PHRASES.map((phrase) => (
            <div
              key={phrase}
              className="elevated-card rounded-2xl p-3.5 flex flex-col justify-between gap-2.5 border-2 hover:border-[#12BFA5] transition-colors"
            >
              <p className="text-sm font-bold leading-snug">{phrase}</p>
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="primary"
                  className="flex-1"
                  onClick={() => {
                    setMessageText(phrase);
                    speakMessage(phrase);
                  }}
                >
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Speak
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowBigCard(phrase)}
                  aria-label={`Display "${phrase}" fullscreen`}
                >
                  Show
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Priority 2 (Type a Message) & Priority 3 (Speak Message) */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-extrabold">2. Type a Message &amp; 3. Speak Message</h3>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowBigCard(messageText)}
              disabled={!messageText.trim()}
            >
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
              Show Fullscreen Card
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleShareLocationWithConsent}
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              Insert My Location
            </Button>
          </div>
        </div>

        <label htmlFor="ns-message-box" className="sr-only">
          Type message to speak aloud or show on screen
        </label>
        <textarea
          id="ns-message-box"
          rows={3}
          value={messageText}
          onChange={(e) => setMessageText(e.target.value)}
          placeholder="Type what you want to say... (e.g., Need hospital help)"
          className="w-full rounded-2xl border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-lg font-medium focus:border-[#3867FF] focus:ring-3 focus:ring-[#3867FF]/15 focus:outline-none"
        />

        {ttsNotice && (
          <p role="alert" className="text-xs text-amber-700 dark:text-amber-300 font-semibold">
            {ttsNotice}
          </p>
        )}
        {locationShareNotice && (
          <p className="text-xs text-[#0D9488] dark:text-[#5EEAD4] font-semibold">
            {locationShareNotice}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            size="lg"
            variant="primary"
            onClick={() => speakMessage(messageText)}
          >
            <Volume2 className="h-5 w-5" aria-hidden="true" />
            Speak Message
          </Button>
          <Button
            type="button"
            size="md"
            variant="outline"
            onClick={() => {
              if (isPaused) {
                resumeSpeaking();
                setIsPaused(false);
              } else {
                pauseSpeaking();
                setIsPaused(true);
              }
            }}
          >
            {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            {isPaused ? 'Resume' : 'Pause'}
          </Button>
          <Button type="button" size="md" variant="outline" onClick={stopSpeaking}>
            <Square className="h-4 w-4" aria-hidden="true" />
            Stop
          </Button>
          <Button
            type="button"
            size="md"
            variant="outline"
            onClick={() => speakMessage(lastSpokenMsg || messageText)}
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Repeat
          </Button>
          <Button
            type="button"
            size="md"
            variant="secondary"
            onClick={handleSuggestClearer}
            disabled={loadingSuggestions || !messageText.trim()}
          >
            <Sparkles className="h-4 w-4 text-[#25C9E8]" aria-hidden="true" />
            {loadingSuggestions ? 'Thinking...' : 'AI Suggest Clearer Sentence'}
          </Button>
        </div>

        <div className="grid sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--border-subtle)]">
          <div>
            <FieldLabel htmlFor="ns-lang">Speech Language</FieldLabel>
            <Select
              id="ns-lang"
              value={speechLang}
              onChange={(e) => setSpeechLang(e.target.value)}
            >
              <option value="en-US">English (US)</option>
              <option value="en-GB">English (UK)</option>
              <option value="es-ES">Español</option>
              <option value="fr-FR">Français</option>
              <option value="hi-IN">हिन्दी</option>
            </Select>
          </div>
          <div>
            <FieldLabel htmlFor="ns-voice">Voice Selection</FieldLabel>
            <Select
              id="ns-voice"
              value={selectedVoice}
              onChange={(e) => setSelectedVoice(e.target.value)}
            >
              <option value="">System Default Voice</option>
              {voices.slice(0, 15).map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel htmlFor="ns-rate" hint={`${speechRate.toFixed(2)}x`}>
              Speech Speed
            </FieldLabel>
            <input
              id="ns-rate"
              type="range"
              min={0.6}
              max={1.5}
              step={0.05}
              value={speechRate}
              onChange={(e) => setSpeechRate(Number(e.target.value))}
              className="w-full h-11 accent-[#3867FF]"
            />
          </div>
        </div>

        {aiSuggestions.length > 0 && (
          <div className="rounded-2xl border border-[#8057F5]/40 bg-[#8057F5]/10 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#8057F5]">
                AI Suggestions (Tap to confirm — never auto-sent)
              </p>
              <button
                type="button"
                onClick={() => setAiSuggestions([])}
                className="text-xs underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
            <div className="space-y-2">
              {aiSuggestions.map((sug, idx) => (
                <div
                  key={idx}
                  className="elevated-card rounded-xl p-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <p className="text-sm font-semibold">{sug}</p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setMessageText(sug)}
                    >
                      Use Text
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setMessageText(sug);
                        speakMessage(sug);
                      }}
                    >
                      Confirm &amp; Speak
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Priority 1: Communication Board */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-extrabold">1. Communication Board</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Tap any card to speak aloud or display large text to someone nearby.
            </p>
          </div>
          <Badge tone="teal">
            {allDefaultPhrases.length + (phrasesQuery.data?.length ?? 0)} Phrases
          </Badge>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {EXTRA_QUICK_PHRASES.map((phrase) => (
            <div
              key={phrase}
              className="elevated-card rounded-2xl p-3.5 flex flex-col justify-between gap-3 border hover:border-[#12BFA5] transition-colors"
            >
              <p className="text-sm font-bold leading-snug">{phrase}</p>
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="primary"
                  className="flex-1"
                  onClick={() => {
                    setMessageText(phrase);
                    speakMessage(phrase);
                  }}
                >
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Speak
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowBigCard(phrase)}
                  aria-label={`Show "${phrase}" fullscreen`}
                >
                  Show
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
          <h4 className="text-sm font-bold">My Saved Personal Phrases</h4>
          {user ? (
            <>
              <div className="flex gap-2">
                <Input
                  value={newPhrase}
                  onChange={(e) => setNewPhrase(e.target.value)}
                  placeholder="Add a personal quick phrase (e.g., I take insulin at 2 PM)"
                />
                <Button
                  type="button"
                  size="md"
                  disabled={!newPhrase.trim() || createPhraseMutation.isPending}
                  onClick={() => createPhraseMutation.mutate(newPhrase.trim())}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Save
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {(phrasesQuery.data ?? []).map((p) => (
                  <div
                    key={p.id}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-sm"
                  >
                    <button
                      type="button"
                      className="font-semibold hover:underline cursor-pointer"
                      onClick={() => {
                        setMessageText(p.phrase);
                        speakMessage(p.phrase);
                      }}
                    >
                      {p.phrase}
                    </button>
                    <button
                      type="button"
                      aria-label={`Show saved phrase ${p.phrase}`}
                      onClick={() => setShowBigCard(p.phrase)}
                      className="text-[#3867FF] hover:underline text-xs font-bold cursor-pointer px-1"
                    >
                      Show
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete saved phrase ${p.phrase}`}
                      onClick={() => deletePhraseMutation.mutate(p.id)}
                      className="text-red-500 hover:text-red-700 cursor-pointer p-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-xs text-[var(--text-secondary)]">
              Sign in to save custom personal communication buttons to your account.
            </p>
          )}
        </div>

        {/* Picture-Based Communication (AAC) */}
        <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold">Picture Communication Board</h4>
              <p className="text-xs text-[var(--text-secondary)]">
                Tap pictures to build and speak or display your message.
              </p>
            </div>
            {pictureTokens.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPictureTokens([])}
              >
                Clear Pictures
              </Button>
            )}
          </div>

          <div className="flex flex-wrap gap-2" role="tablist">
            {(Object.keys(PICTURE_BOARD) as PictureCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={picCategory === cat}
                onClick={() => setPicCategory(cat)}
                className={`min-h-[40px] rounded-xl px-4 py-1.5 text-sm font-bold cursor-pointer transition-colors ${
                  picCategory === cat
                    ? 'bg-[#1D4ED8] text-white'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {PICTURE_BOARD[picCategory].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => appendPictureToken(item.phraseToken)}
                  className="elevated-card rounded-xl p-4 flex flex-col items-center text-center gap-2 hover:border-[#1D4ED8] cursor-pointer transition-colors"
                >
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/10 text-[#1D4ED8]">
                    <Icon className="h-7 w-7" aria-hidden="true" />
                  </div>
                  <span className="font-bold text-sm">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {/* Priority 5: Text-Based Destination Search & Visual Map */}
      <div className="grid lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7 space-y-3">
          <h3 className="text-base font-extrabold">5. Search Destination &amp; Visual Navigation</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!destQuery.trim()) return;
              navigate(`/routes?q=${encodeURIComponent(destQuery.trim())}`);
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <div className="relative flex-1">
              <Search
                className="h-4 w-4 absolute left-3.5 top-3.5 text-[var(--text-secondary)]"
                aria-hidden="true"
              />
              <Input
                value={destQuery}
                onChange={(e) => setDestQuery(e.target.value)}
                placeholder="Type destination (e.g., Bus Station, Civic Hospital)"
                className="pl-10"
              />
            </div>
            <Button type="submit">Plan Route</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const msg = destQuery.trim()
                  ? `Please take me to this destination: ${destQuery.trim()}`
                  : 'Please take me to this destination.';
                setShowBigCard(msg);
              }}
            >
              Show Card
            </Button>
          </form>
          <InteractiveMap
            center={userLatLng ?? [37.7785, -122.4175]}
            userLocation={userLatLng}
            facilities={facilitiesQuery.data ?? []}
            heightClass="h-[280px]"
          />
        </Card>

        <Card className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-extrabold">Nearby Accessible Places</h3>
            <Button variant="ghost" size="sm" onClick={() => navigate('/facilities')}>
              Explore All
            </Button>
          </div>
          <div className="space-y-2">
            {(facilitiesQuery.data ?? []).slice(0, 4).map((f) => (
              <div
                key={f.id}
                className="elevated-card rounded-xl p-3 flex items-center justify-between gap-2"
              >
                <div>
                  <p className="text-sm font-bold">{f.name}</p>
                  <p className="text-xs text-[var(--text-secondary)]">{f.address}</p>
                </div>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setShowBigCard(`Please take me to this destination: ${f.name} (${f.address}).`)
                    }
                  >
                    Ask
                  </Button>
                  <Button
                    size="sm"
                    onClick={() =>
                      navigate(
                        `/routes?destLat=${f.latitude}&destLng=${f.longitude}&destLabel=${encodeURIComponent(f.name)}`
                      )
                    }
                  >
                    Go
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Fullscreen High-Contrast Show-to-Person Modal */}
      {showBigCard && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Message Display Card"
          className="fixed inset-0 z-50 hero-mesh-bg text-white p-6 flex flex-col items-center justify-center text-center gap-6 page-enter"
        >
          <p className="text-xs font-extrabold uppercase tracking-widest text-[#5EEAD4]">
            NAVIGUIDE AI &bull; COMMUNICATION CARD
          </p>
          <p className="text-3xl sm:text-5xl font-extrabold max-w-3xl leading-tight">
            {showBigCard}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              size="lg"
              variant="primary"
              onClick={() => speakMessage(showBigCard)}
            >
              <Volume2 className="h-5 w-5" aria-hidden="true" />
              Speak Aloud
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="!border-white/30 !bg-white/10 !text-white hover:!bg-white/20"
              onClick={() => setShowBigCard(null)}
            >
              <X className="h-5 w-5" aria-hidden="true" />
              Close Card
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
