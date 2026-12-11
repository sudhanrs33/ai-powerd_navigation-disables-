import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Camera,
  Check,
  Crosshair,
  History,
  KeyRound,
  LogIn,
  LogOut,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  User,
  Volume2,
} from 'lucide-react';
import type {
  AccessibilityMode,
  AssistantPreferences,
  UserFeedback,
  UserPreferences,
} from '../types';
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
import {
  buildAccessibilityConfig,
  buildModeSwitchPreferences,
} from '../lib/accessibilityConfig';
import { api } from '../lib/api';
import { offlineDb } from '../lib/offlineDb';
import { requestBrowserLocation } from '../lib/geo';
import { getAvailableVoices, speakText } from '../lib/speech';

const MODES: Array<{ id: AccessibilityMode; label: string; impact: string }> = [
  {
    id: 'BLIND',
    label: 'Blind / Low Vision',
    impact:
      'Activates audio-first navigation, spoken alerts, voice destination search, screen-reader landmarks, and AI obstacle camera tools.',
  },
  {
    id: 'DEAF',
    label: 'Deaf / Hard of Hearing',
    impact:
      'Activates visual-first guidance, flashing high-contrast alerts, device vibration feedback, live speech-to-text captions, and sign-language tools.',
  },
  {
    id: 'NON_SPEAKING',
    label: 'Non-Speaking',
    impact:
      'Activates communication-first dashboard, text-to-speech controls, quick helper cards, and picture board without requiring voice input.',
  },
  {
    id: 'WHEELCHAIR',
    label: 'Wheelchair',
    impact:
      'Prioritizes step-free routes, ramps, elevators, and curb-cut crossings.',
  },
  {
    id: 'MOBILITY_ASSISTANCE',
    label: 'Mobility Assistance',
    impact:
      'Penalizes steep slopes and broken pathways when scoring candidate routes.',
  },
  {
    id: 'OTHER',
    label: 'Other Requirements',
    impact:
      'Enables custom accessibility notes alongside shared mobility and safety tools.',
  },
  {
    id: 'STANDARD',
    label: 'Standard',
    impact:
      'Provides balanced accessible routing and shared safety features without disability-specific overlays.',
  },
];

type PermState = 'granted' | 'denied' | 'prompt' | 'unknown';

export function SettingsPage() {
  const { user, logout, updatePreferences, changePassword } = useAuth();
  const { preferences, setPreferencesLocal, announce, resolvedExperience } =
    useAccessibility();
  const config = useAccessibilityConfig();
  const { notify } = useNotificationEngine();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [form, setForm] = useState<UserPreferences>(preferences);
  const [isEditingProfiles, setIsEditingProfiles] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Password update state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);

  const [perms, setPerms] = useState<{
    camera: PermState;
    microphone: PermState;
    geolocation: PermState;
  }>({ camera: 'unknown', microphone: 'unknown', geolocation: 'unknown' });
  const [availableVoices, setAvailableVoices] = useState<string[]>([]);
  const [voiceTestStatus, setVoiceTestStatus] = useState<string | null>(null);
  const [permFeedback, setPermFeedback] = useState<string | null>(null);
  const [privacyMsg, setPrivacyMsg] = useState<string | null>(null);

  // Quick phrases customization
  const [newQuickPhrase, setNewQuickPhrase] = useState('');

  // Feedback form
  const [fbCategory, setFbCategory] = useState<UserFeedback['category']>('EXPERIENCE');
  const [fbRating, setFbRating] = useState(5);
  const [fbMessage, setFbMessage] = useState('');
  const [fbStatus, setFbStatus] = useState<string | null>(null);

  const phrasesQuery = useQuery({
    queryKey: ['saved-phrases'],
    enabled: Boolean(user),
    queryFn: () => api.communication.listPhrases().then((r) => r.phrases),
  });

  const createPhraseMutation = useMutation({
    mutationFn: (phrase: string) =>
      api.communication.createPhrase({
        phrase,
        category: 'QUICK_SETTINGS',
        isQuickButton: true,
      }),
    onSuccess: () => {
      setNewQuickPhrase('');
      void queryClient.invalidateQueries({ queryKey: ['saved-phrases'] });
    },
  });

  const deletePhraseMutation = useMutation({
    mutationFn: (id: string) => api.communication.deletePhrase(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['saved-phrases'] });
    },
  });

  // Sync draft when persisted backend preferences update and user isn't editing a failed/dirty draft
  useEffect(() => {
    if (!hasUnsavedChanges) {
      setForm(preferences);
    }
  }, [preferences, hasUnsavedChanges]);

  useEffect(() => {
    setFullName(user?.fullName ?? '');
    setIsEditingProfiles(false);
    setHasUnsavedChanges(false);
    setSaveError(null);
    setSavedMsg(null);
  }, [user?.id, user?.fullName]);

  const draftPreviewConfig = useMemo(() => buildAccessibilityConfig(form), [form]);

  async function refreshPermissions() {
    if (!navigator.permissions?.query) return;
    const queryOne = async (name: PermissionName): Promise<PermState> => {
      try {
        const res = await navigator.permissions.query({ name });
        return res.state;
      } catch {
        return 'unknown';
      }
    };
    const [camera, microphone, geolocation] = await Promise.all([
      queryOne('camera' as PermissionName),
      queryOne('microphone' as PermissionName),
      queryOne('geolocation'),
    ]);
    setPerms({ camera, microphone, geolocation });
  }

  useEffect(() => {
    void refreshPermissions();
    const loadVoices = () => {
      const names = Array.from(new Set(getAvailableVoices().map((v) => v.name).filter(Boolean)));
      setAvailableVoices(names);
    };
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }, []);

  async function requestDevicePermission(kind: 'camera' | 'microphone' | 'geolocation') {
    setPermFeedback(null);
    if (kind === 'geolocation') {
      const res = await requestBrowserLocation();
      await refreshPermissions();
      setPermFeedback(
        res.state === 'GRANTED'
          ? `Location permission granted (${res.coords.lat.toFixed(4)}, ${res.coords.lng.toFixed(4)}).`
          : res.state === 'DENIED' || res.state === 'UNAVAILABLE'
            ? res.reason
            : 'Location permission checked.'
      );
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setPermFeedback(
        `Browser mediaDevices API unavailable for ${kind} in this context.`
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        kind === 'camera' ? { video: true, audio: false } : { audio: true, video: false }
      );
      stream.getTracks().forEach((t) => t.stop());
      await refreshPermissions();
      setPerms((prev) => ({ ...prev, [kind]: 'granted' }));
      setPermFeedback(`${kind === 'camera' ? 'Camera' : 'Microphone'} permission granted.`);
    } catch (err) {
      await refreshPermissions();
      setPerms((prev) => ({ ...prev, [kind]: 'denied' }));
      setPermFeedback(
        err instanceof Error
          ? `${kind === 'camera' ? 'Camera' : 'Microphone'} permission denied or unavailable: ${err.message}. Check your browser site permissions.`
          : `${kind} permission denied.`
      );
    }
  }

  function toggleMode(m: AccessibilityMode) {
    setSavedMsg(null);
    setSaveError(null);
    setHasUnsavedChanges(true);
    setForm((prev) => {
      let next: AccessibilityMode[];
      if (m === 'STANDARD') {
        next = ['STANDARD'];
      } else {
        const withoutStandard = prev.modes.filter((x) => x !== 'STANDARD');
        const exists = withoutStandard.includes(m);
        next = exists
          ? withoutStandard.filter((x) => x !== m)
          : [...withoutStandard, m];
        if (next.length === 0) next = ['STANDARD'];
      }
      const overrides = buildModeSwitchPreferences(prev, next);
      return {
        ...prev,
        ...overrides,
        modes: next,
        onboardingStatus: next.includes('STANDARD') ? prev.onboardingStatus : 'COMPLETED',
      };
    });
  }

  function setField<K extends keyof UserPreferences>(k: K, v: UserPreferences[K]) {
    setSavedMsg(null);
    setSaveError(null);
    setHasUnsavedChanges(true);
    setForm((prev) => ({ ...prev, [k]: v }));
  }

  function discardDraftChanges() {
    setForm(preferences);
    setFullName(user?.fullName ?? '');
    setIsEditingProfiles(false);
    setHasUnsavedChanges(false);
    setSaveError(null);
    setSavedMsg(null);
  }

  async function savePreferencesNow() {
    setSaving(true);
    setSavedMsg(null);
    setSaveError(null);
    if (user && fullName.trim().length > 0 && fullName.trim().length < 2) {
      setSaveError('Full name must be at least 2 characters.');
      setSaving(false);
      return;
    }
    try {
      if (user) {
        const updatedUser = await updatePreferences({
          ...form,
          fullName: fullName.trim() || user.fullName,
          onboardingStatus:
            form.modes.includes('STANDARD') && form.onboardingStatus === 'SKIPPED'
              ? 'SKIPPED'
              : 'COMPLETED',
        });
        const nextCfg = buildAccessibilityConfig(updatedUser.preferences);
        setHasUnsavedChanges(false);
        setIsEditingProfiles(false);
        setSavedMsg(
          `Preferences saved to your account. Active mode is now ${nextCfg.summaryLabel}.`
        );
        notify({
          title: 'Accessibility Profile Updated',
          message: `Switched immediately to ${nextCfg.summaryLabel}.`,
          priority: 'LOW',
          category: 'SYSTEM',
        });
        announce('Accessibility settings saved and applied.', {
          speak:
            updatedUser.preferences.voiceInstructions &&
            !updatedUser.preferences.modes.includes('DEAF'),
        });
      } else {
        setPreferencesLocal(form);
        try {
          const wakeOn = form.assistantPreferences?.wakeWordEnabled ?? true;
          localStorage.setItem('naviguide_guest_wake_word', wakeOn ? 'on' : 'off');
        } catch {
          // ignore
        }
        setHasUnsavedChanges(false);
        setIsEditingProfiles(false);
        setSavedMsg('Accessibility settings saved locally on this browser.');
        announce('Accessibility settings updated locally.', {
          speak: form.voiceInstructions && !form.modes.includes('DEAF'),
        });
      }
    } catch (err) {
      // Do NOT falsify save success; keep draft so user can retry while active app stays on previous valid config
      const msg =
        err instanceof Error
          ? `${err.message} Your previous valid configuration has been preserved.`
          : 'Failed to save preferences. Previous valid configuration preserved.';
      setSaveError(msg);
      if (config.isBlind) announce(msg, { speak: true });
    } finally {
      setSaving(false);
    }
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    void savePreferencesNow();
  }

  async function handlePasswordUpdate(e: React.FormEvent) {
    e.preventDefault();
    setPwMsg(null);
    setPwError(null);
    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New password and confirmation do not match.');
      return;
    }
    setPwSaving(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwMsg('Password updated successfully.');
    } catch (err) {
      setPwError(
        err instanceof Error ? err.message : 'Unable to change password right now.'
      );
    } finally {
      setPwSaving(false);
    }
  }

  async function handleClearHistory() {
    setPrivacyMsg(null);
    try {
      const res = await api.history.clear();
      void queryClient.invalidateQueries({ queryKey: ['history'] });
      setPrivacyMsg(
        `Cleared ${res.deletedCount} trip record(s) from your account navigation history.`
      );
    } catch (err) {
      setPrivacyMsg(
        err instanceof Error ? err.message : 'Could not clear navigation history.'
      );
    }
  }

  async function handleFeedbackSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (fbMessage.trim().length < 5) return;
    try {
      await api.feedback.create({
        category: fbCategory,
        rating: fbRating,
        message: fbMessage.trim(),
      });
      setFbMessage('');
      setFbStatus('Thank you! Your feedback has been submitted for team review.');
    } catch (err) {
      setFbStatus(err instanceof Error ? err.message : 'Failed to submit feedback.');
    }
  }

  const speechRate = form.communicationPreferences?.speechRate ?? 0.98;
  const visualAlertsOn = form.alertSettings?.visualAlerts ?? true;
  const flashBannerOn = form.alertSettings?.flashBanner ?? true;
  const audioAlertsOn = form.alertSettings?.audioAlerts ?? true;
  const vibrationOn = form.alertSettings?.vibrationAlerts ?? true;
  const storeTranscripts = form.communicationPreferences?.storeTranscripts ?? false;
  const textSize = form.textSize ?? (form.largeText ? 'large' : 'normal');
  const assistantPrefs: AssistantPreferences = {
    naviEnabled: true,
    wakeWordEnabled: true,
    wakePhrase: 'Hey NAVI',
    wakeSensitivity: 'normal',
    voiceResponseEnabled: true,
    voiceLanguage: 'en-US',
    speechSpeed: speechRate,
    voiceName: '',
    cameraAssistanceEnabled: true,
    allowGeminiVision: false,
    gestureCommunicationEnabled: true,
    hapticAlerts: vibrationOn,
    privacyConsentAccepted: false,
    ...form.assistantPreferences,
  };

  function updateAssistantPref<K extends keyof typeof assistantPrefs>(
    key: K,
    value: (typeof assistantPrefs)[K]
  ) {
    setField('assistantPreferences', {
      ...assistantPrefs,
      [key]: value,
    });
  }

  function handleTestNaviVoice() {
    setVoiceTestStatus(null);
    const spoken = speakText('Hello! I am NAVI, your accessible navigation assistant.', {
      volume: form.alertVolume,
      lang: assistantPrefs.voiceLanguage,
      rate: assistantPrefs.speechSpeed,
      voiceName: assistantPrefs.voiceName,
      interrupt: true,
    });
    setVoiceTestStatus(
      spoken
        ? 'Playing sample NAVI voice using selected speed, language, and voice.'
        : 'Speech synthesis is unavailable in this browser.'
    );
  }

  return (
    <AppShell
      title="Profile & Accessibility Settings"
      subtitle={`Active Config: ${config.profileKey} (${resolvedExperience.replace(/_/g, ' ')}) — changes persist to your account.`}
    >
      <div className="max-w-4xl space-y-6">
        <form onSubmit={handleSave} className="space-y-6">
          {/* 1. Account Section */}
          <Card variant="elevated" data-navi-section="settings-account" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-[#3867FF]/12 text-[#3867FF] flex items-center justify-center">
                  <User className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-lg font-bold tracking-tight">Account</h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Profile identity and preference sync metadata
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone="purple">{user ? user.role : 'GUEST DEVICE'}</Badge>
                {user?.preferencesUpdatedAt && (
                  <Badge tone="slate">
                    Synced {new Date(user.preferencesUpdatedAt).toLocaleDateString()}
                  </Badge>
                )}
              </div>
            </div>

            {user ? (
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <FieldLabel htmlFor="set-name">Full Name</FieldLabel>
                  <Input
                    id="set-name"
                    value={fullName}
                    onChange={(e) => {
                      setHasUnsavedChanges(true);
                      setSavedMsg(null);
                      setSaveError(null);
                      setFullName(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="set-email">Email</FieldLabel>
                  <Input id="set-email" value={user.email} disabled />
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-[#3867FF]/8 border border-[#3867FF]/25 p-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-[var(--text-secondary)]">
                  You are browsing as a guest. Sign in to save preferences, trusted contacts, and phrases across devices.
                </p>
                <Button type="button" size="sm" onClick={() => navigate('/auth')}>
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Sign In
                </Button>
              </div>
            )}
          </Card>

          {/* 2. Accessibility Preferences Section */}
          <Card variant="elevated" data-navi-section="settings-profiles" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <div>
                <h2 className="text-lg font-bold tracking-tight">Accessibility Preferences</h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Manage your account accessibility profile(s) from Settings. Updates take effect immediately after saving.
                </p>
              </div>
              {!isEditingProfiles && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  aria-expanded={isEditingProfiles}
                  onClick={() => {
                    setSavedMsg(null);
                    setSaveError(null);
                    setIsEditingProfiles(true);
                  }}
                >
                  Edit Preferences
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">
                Current Selected Profile(s):
              </span>
              {preferences.modes.map((m) => (
                <Badge key={m} tone="blue">
                  {m.replace(/_/g, ' ')}
                </Badge>
              ))}
              {hasUnsavedChanges && (
                <Badge tone="orange">
                  Editing Draft: {draftPreviewConfig.summaryLabel} (Unsaved)
                </Badge>
              )}
            </div>

            {/* Enabled accessibility feature summary */}
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-4 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Enabled Accessibility Features
              </p>
              <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
                {MODES.filter((m) =>
                  (isEditingProfiles ? form.modes : preferences.modes).includes(m.id)
                ).map((m) => (
                  <li key={m.id}>
                    <strong className="text-[var(--text-primary)]">{m.label}:</strong> {m.impact}
                  </li>
                ))}
                <li>
                  <strong className="text-[var(--text-primary)]">Active Alerts &amp; Display:</strong>{' '}
                  {config.spokenAlerts === 'enabled' ? 'Spoken alerts ON' : 'Spoken alerts optional/off'},{' '}
                  {config.visualAlerts === 'enabled' ? 'High-contrast visual alerts ON' : 'Visual alerts standard'},{' '}
                  {config.vibrationAlerts === 'enabled' ? 'Vibration ON' : 'Vibration OFF'},{' '}
                  Text size {textSize.toUpperCase()}.
                </li>
              </ul>
            </div>

            {isEditingProfiles && (
              <div className="space-y-4 pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex flex-wrap gap-2" role="group" aria-label="Accessibility Profiles">
                  {MODES.map((m) => {
                    const active = form.modes.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleMode(m.id)}
                        aria-pressed={active}
                        className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition-all cursor-pointer ${
                          active
                            ? 'border-transparent brand-gradient-bg text-white shadow-sm'
                            : 'surface-card hover:border-[#3867FF]/60'
                        }`}
                      >
                        {active && <Check className="h-4 w-4" aria-hidden="true" />}
                        {m.label}
                      </button>
                    );
                  })}
                </div>

                <div>
                  <FieldLabel htmlFor="set-exp-view">Active Experience View</FieldLabel>
                  <Select
                    id="set-exp-view"
                    value={form.activeExperience ?? 'AUTO'}
                    onChange={(e) =>
                      setField(
                        'activeExperience',
                        e.target.value as UserPreferences['activeExperience']
                      )
                    }
                  >
                    <option value="AUTO">Automatic (Matches Selected Modes)</option>
                    <option value="BLIND">Blind / Low-Vision Audio Dashboard</option>
                    <option value="DEAF">Deaf / Hard-of-Hearing Dashboard</option>
                    <option value="NON_SPEAKING">Non-Speaking Communication Dashboard</option>
                    <option value="COMBINED">Combined Multi-Disability Workspace</option>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    disabled={saving}
                    onClick={() => void savePreferencesNow()}
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    {saving ? 'Saving Changes...' : 'Save Changes'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    disabled={saving}
                    onClick={discardDraftChanges}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </Card>

          {/* 3. Interface Preferences Section */}
          <Card variant="elevated" data-navi-section="settings-interface" className="space-y-2 divide-y divide-[var(--border-subtle)]">
            <div className="pb-3 flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-[#8057F5]/12 text-[#8057F5] flex items-center justify-center">
                <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-lg font-bold tracking-tight">Interface Preferences</h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Display, alerts, voice speed, vibration, and route mobility
                </p>
              </div>
            </div>

            <ToggleSwitch
              id="set-contrast"
              checked={form.highContrast}
              onChange={(v) => setField('highContrast', v)}
              label="High Contrast Mode"
              description="Increases borders, surfaces, and text contrast across all screens."
            />
            <ToggleSwitch
              id="set-motion"
              checked={form.reducedMotion}
              onChange={(v) => setField('reducedMotion', v)}
              label="Reduced Motion"
              description="Disables non-essential transitions and decorative animations."
            />
            <ToggleSwitch
              id="set-voice"
              checked={form.voiceInstructions}
              onChange={(v) => setField('voiceInstructions', v)}
              label="Audio Assistance & Spoken Navigation"
              description="Enable or disable spoken turn cues and action announcements."
            />
            <ToggleSwitch
              id="set-visual-alerts"
              checked={visualAlertsOn}
              onChange={(v) =>
                setField('alertSettings', {
                  visualAlerts: v,
                  flashBanner: flashBannerOn,
                  audioAlerts: audioAlertsOn,
                  vibrationAlerts: vibrationOn,
                })
              }
              label="Visual Notification Banners"
              description="Show prominent high-contrast visual warnings for obstacles and turns."
            />
            <ToggleSwitch
              id="set-flash-banner"
              checked={flashBannerOn}
              onChange={(v) =>
                setField('alertSettings', {
                  visualAlerts: visualAlertsOn,
                  flashBanner: v,
                  audioAlerts: audioAlertsOn,
                  vibrationAlerts: vibrationOn,
                })
              }
              label="High-Visibility Alert Pulse (Deaf Visual Cue)"
            />
            <ToggleSwitch
              id="set-audio-alerts"
              checked={audioAlertsOn}
              onChange={(v) =>
                setField('alertSettings', {
                  visualAlerts: visualAlertsOn,
                  flashBanner: flashBannerOn,
                  audioAlerts: v,
                  vibrationAlerts: vibrationOn,
                })
              }
              label="Audio Notification Channel"
            />
            <ToggleSwitch
              id="set-vibrate"
              checked={vibrationOn}
              onChange={(v) =>
                setField('alertSettings', {
                  visualAlerts: visualAlertsOn,
                  flashBanner: flashBannerOn,
                  audioAlerts: audioAlertsOn,
                  vibrationAlerts: v,
                })
              }
              label="Vibration Preferences"
              description="Use distinct device vibration patterns for obstacles and route alerts when supported."
            />
            <ToggleSwitch
              id="set-stairs"
              checked={form.avoidStairs}
              onChange={(v) => setField('avoidStairs', v)}
              label="Avoid Stairs"
            />
            <ToggleSwitch
              id="set-slopes"
              checked={form.avoidSteepSlopes}
              onChange={(v) => setField('avoidSteepSlopes', v)}
              label="Avoid Steep Slopes"
            />
            <ToggleSwitch
              id="set-ramps"
              checked={form.preferRampsElevators}
              onChange={(v) => setField('preferRampsElevators', v)}
              label="Prefer Ramps & Elevators"
            />

            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4 pt-4">
              <div>
                <FieldLabel htmlFor="set-text-size">Text Size</FieldLabel>
                <Select
                  id="set-text-size"
                  value={textSize}
                  onChange={(e) => {
                    const nextSize = e.target.value as 'normal' | 'large' | 'xlarge';
                    const isLarge = nextSize !== 'normal';
                    setHasUnsavedChanges(true);
                    setSavedMsg(null);
                    setSaveError(null);
                    setForm((prev) => ({
                      ...prev,
                      textSize: nextSize,
                      largeText: isLarge,
                    }));
                  }}
                >
                  <option value="normal">Standard (16px)</option>
                  <option value="large">Large (18px)</option>
                  <option value="xlarge">Extra Large (20px)</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="set-theme">Color Theme</FieldLabel>
                <Select
                  id="set-theme"
                  value={form.theme}
                  onChange={(e) => setField('theme', e.target.value as 'light' | 'dark')}
                >
                  <option value="light">Light Theme</option>
                  <option value="dark">Dark Theme</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="set-lang">Language</FieldLabel>
                <Select
                  id="set-lang"
                  value={form.preferredLanguage}
                  onChange={(e) => setField('preferredLanguage', e.target.value)}
                >
                  <option value="en">English</option>
                  <option value="es">Español</option>
                  <option value="fr">Français</option>
                  <option value="hi">हिन्दी</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="set-vol" hint={`${form.alertVolume}%`}>
                  Alert Volume
                </FieldLabel>
                <input
                  id="set-vol"
                  type="range"
                  min={0}
                  max={100}
                  value={form.alertVolume}
                  onChange={(e) => setField('alertVolume', Number(e.target.value))}
                  className="w-full h-11 accent-[#3867FF]"
                />
              </div>
              <div>
                <FieldLabel htmlFor="set-rate" hint={`${speechRate.toFixed(2)}x`}>
                  Speech Speed
                </FieldLabel>
                <input
                  id="set-rate"
                  type="range"
                  min={0.6}
                  max={1.5}
                  step={0.05}
                  value={speechRate}
                  onChange={(e) =>
                    setField('communicationPreferences', {
                      speechRate: Number(e.target.value),
                      voiceName: form.communicationPreferences?.voiceName ?? '',
                      storeTranscripts,
                    })
                  }
                  className="w-full h-11 accent-[#3867FF]"
                />
              </div>
            </div>
          </Card>

          {/* 3B. NAVI Voice Assistant & AI Privacy Settings */}
          <Card variant="elevated" data-navi-section="settings-navi" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-[#3867FF]/12 text-[#3867FF] flex items-center justify-center">
                  <Mic className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-lg font-bold tracking-tight">NAVI Voice Assistant &amp; Camera AI</h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Configure &ldquo;Hey NAVI&rdquo; wake-word listening, voice output, and consented Gemini Vision
                  </p>
                </div>
              </div>
              <Badge tone={perms.microphone === 'granted' ? 'teal' : perms.microphone === 'denied' ? 'red' : 'orange'}>
                Mic: {perms.microphone}
              </Badge>
            </div>

            <div className="divide-y divide-[var(--border-subtle)]">
              <ToggleSwitch
                id="set-navi-enabled"
                checked={assistantPrefs.naviEnabled}
                onChange={(v) => updateAssistantPref('naviEnabled', v)}
                label="NAVI Voice Assistant (ON / OFF)"
                description="Enables NAVI hands-free voice guide. If turned OFF, it remains OFF across sessions until re-enabled."
              />
              <ToggleSwitch
                id="set-navi-wake"
                checked={assistantPrefs.wakeWordEnabled}
                onChange={(v) => updateAssistantPref('wakeWordEnabled', v)}
                label="Wake Phrase Detection (&ldquo;Hey NAVI&rdquo;)"
                description="Listens locally in browser foreground while microphone permission is granted."
              />
              <ToggleSwitch
                id="set-navi-voice-reply"
                checked={assistantPrefs.voiceResponseEnabled !== false}
                onChange={(v) => updateAssistantPref('voiceResponseEnabled', v)}
                label="NAVI Spoken Voice Responses"
                description="Speaks acknowledgements and assistant answers aloud while ducking non-critical audio."
              />
              <ToggleSwitch
                id="set-camera-assist"
                checked={assistantPrefs.cameraAssistanceEnabled}
                onChange={(v) => updateAssistantPref('cameraAssistanceEnabled', v)}
                label="Blind Mode Camera Obstacle Assistance"
                description="Runs local TensorFlow.js obstacle detection on your camera preview."
              />
              <ToggleSwitch
                id="set-gemini-vision-consent"
                checked={assistantPrefs.allowGeminiVision}
                onChange={(v) => updateAssistantPref('allowGeminiVision', v)}
                label="Allow Gemini Vision Scene Descriptions (Consented)"
                description="When enabled, downscaled camera snapshots may be analyzed by Gemini Vision when requested. Frames are never stored."
              />
              <ToggleSwitch
                id="set-gesture-comm"
                checked={assistantPrefs.gestureCommunicationEnabled}
                onChange={(v) => updateAssistantPref('gestureCommunicationEnabled', v)}
                label="Non-Speaking Camera Communication Assistant"
                description="Enables on-device MediaPipe hand gesture recognition and observation-only scene helper."
              />
              <ToggleSwitch
                id="set-haptic-alerts"
                checked={assistantPrefs.hapticAlerts}
                onChange={(v) => updateAssistantPref('hapticAlerts', v)}
                label="Haptic / Vibration Alerts"
                description="Tactile feedback patterns for wake acknowledgement and high-priority obstacles."
              />
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
              <div>
                <FieldLabel htmlFor="set-wake-phrase">Wake Phrase</FieldLabel>
                <Input
                  id="set-wake-phrase"
                  value={assistantPrefs.wakePhrase}
                  readOnly
                  aria-readonly="true"
                />
              </div>
              <div>
                <FieldLabel htmlFor="set-wake-sensitivity">Wake Sensitivity</FieldLabel>
                <Select
                  id="set-wake-sensitivity"
                  value={assistantPrefs.wakeSensitivity ?? 'normal'}
                  onChange={(e) =>
                    updateAssistantPref(
                      'wakeSensitivity',
                      e.target.value as 'low' | 'normal' | 'high'
                    )
                  }
                >
                  <option value="low">Strict (&ldquo;Hey NAVI&rdquo; exact)</option>
                  <option value="normal">Balanced (Recommended)</option>
                  <option value="high">Sensitive (Noisy environments)</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="set-navi-voice-lang">Voice Language</FieldLabel>
                <Select
                  id="set-navi-voice-lang"
                  value={assistantPrefs.voiceLanguage}
                  onChange={(e) => updateAssistantPref('voiceLanguage', e.target.value)}
                >
                  <option value="en-US">English (US)</option>
                  <option value="en-GB">English (UK)</option>
                  <option value="en-IN">English (India)</option>
                  <option value="es-ES">Español</option>
                  <option value="fr-FR">Français</option>
                  <option value="hi-IN">हिन्दी</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="set-navi-speech-speed" hint={`${assistantPrefs.speechSpeed.toFixed(2)}x`}>
                  NAVI Speech Speed
                </FieldLabel>
                <input
                  id="set-navi-speech-speed"
                  type="range"
                  min={0.6}
                  max={1.6}
                  step={0.05}
                  value={assistantPrefs.speechSpeed}
                  onChange={(e) => updateAssistantPref('speechSpeed', Number(e.target.value))}
                  className="w-full h-11 accent-[#3867FF]"
                />
              </div>
              <div>
                <FieldLabel htmlFor="set-navi-voice-name">Voice Selection</FieldLabel>
                <Select
                  id="set-navi-voice-name"
                  value={assistantPrefs.voiceName}
                  onChange={(e) => updateAssistantPref('voiceName', e.target.value)}
                >
                  <option value="">Browser Default Voice</option>
                  {availableVoices.map((vName) => (
                    <option key={vName} value={vName}>
                      {vName}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={handleTestNaviVoice}>
                  <Volume2 className="h-4 w-4 text-[#3867FF]" aria-hidden="true" />
                  Test Voice
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void requestDevicePermission('microphone')}
                >
                  <Mic className="h-4 w-4 text-[#12BFA5]" aria-hidden="true" />
                  Check / Request Mic
                </Button>
              </div>
              {voiceTestStatus && (
                <p role="status" className="text-xs font-medium text-[#12BFA5]">
                  {voiceTestStatus}
                </p>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 p-3 text-xs text-[var(--text-secondary)] space-y-1">
              <p className="font-bold text-[var(--text-primary)]">
                Microphone &amp; Browser Wake-Word Privacy Notice
              </p>
              <p>
                &bull; Microphone audio is processed locally by your browser&rsquo;s Speech Recognition only when &ldquo;Hey NAVI&rdquo; or Mic button is active — NAVIGUIDE AI never secretly records, saves, or uploads raw audio.
              </p>
              <p>
                &bull; Web browsers cannot continuously listen when the tab is closed, suspended, or the device screen is locked.
              </p>
            </div>
          </Card>

          {/* 4. Privacy & Permissions Section */}
          <Card variant="elevated" data-navi-section="settings-privacy" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-[#12BFA5]/12 text-[#12BFA5] flex items-center justify-center">
                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-lg font-bold tracking-tight">Privacy &amp; Permissions</h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Permissions are only requested when you explicitly activate a feature that requires them
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => navigate('/emergency')}
              >
                <ShieldAlert className="h-4 w-4 text-red-500" aria-hidden="true" />
                Trusted Contacts
              </Button>
            </div>

            <div className="grid sm:grid-cols-3 gap-3 text-sm">
              <div className="elevated-card rounded-xl p-3.5 space-y-2.5 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold flex items-center gap-1.5">
                      <Camera className="h-4 w-4 text-[#8057F5]" aria-hidden="true" />
                      Camera
                    </span>
                    <Badge
                      tone={
                        perms.camera === 'granted'
                          ? 'teal'
                          : perms.camera === 'denied'
                            ? 'red'
                            : 'orange'
                      }
                    >
                      {perms.camera}
                    </Badge>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Used locally for on-device AI obstacle detection. Video frames stay in your browser.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full"
                  onClick={() => void requestDevicePermission('camera')}
                >
                  Request / Test Camera
                </Button>
              </div>

              <div className="elevated-card rounded-xl p-3.5 space-y-2.5 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold flex items-center gap-1.5">
                      <Mic className="h-4 w-4 text-[#25C9E8]" aria-hidden="true" />
                      Microphone
                    </span>
                    <Badge
                      tone={
                        perms.microphone === 'granted'
                          ? 'teal'
                          : perms.microphone === 'denied'
                            ? 'red'
                            : 'orange'
                      }
                    >
                      {perms.microphone}
                    </Badge>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Used only when you start voice commands or live speech-to-text captions.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full"
                  onClick={() => void requestDevicePermission('microphone')}
                >
                  Request / Test Mic
                </Button>
              </div>

              <div className="elevated-card rounded-xl p-3.5 space-y-2.5 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold flex items-center gap-1.5">
                      <Crosshair className="h-4 w-4 text-[#12BFA5]" aria-hidden="true" />
                      Location (GPS)
                    </span>
                    <Badge
                      tone={
                        perms.geolocation === 'granted'
                          ? 'teal'
                          : perms.geolocation === 'denied'
                            ? 'red'
                            : 'orange'
                      }
                    >
                      {perms.geolocation}
                    </Badge>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Used to center your map, score nearby routes, and attach GPS to SOS alerts only with consent.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full"
                  onClick={() => void requestDevicePermission('geolocation')}
                >
                  Request / Test GPS
                </Button>
              </div>
            </div>

            {permFeedback && (
              <p role="status" className="text-xs font-medium text-[var(--text-secondary)]">
                {permFeedback}
              </p>
            )}

            <ToggleSwitch
              id="set-privacy-stt"
              checked={storeTranscripts}
              onChange={(v) =>
                setField('communicationPreferences', {
                  speechRate,
                  voiceName: form.communicationPreferences?.voiceName ?? '',
                  storeTranscripts: v,
                })
              }
              label="Privacy: Keep temporary speech captions on screen until cleared"
              description="NAVIGUIDE AI never uploads or stores private conversations on the server."
            />

            <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold">Data Management</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Clear local offline cache or erase your synced navigation history.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    await offlineDb.clearAll();
                    setPrivacyMsg('Cleared local cached routes and facilities.');
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Clear Offline Cache
                </Button>
                {user && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleClearHistory()}
                  >
                    <History className="h-4 w-4" aria-hidden="true" />
                    Clear Navigation History
                  </Button>
                )}
              </div>
            </div>
            {privacyMsg && (
              <p role="status" className="text-xs font-semibold text-[#12BFA5]">
                {privacyMsg}
              </p>
            )}
          </Card>

          {saveError && (
            <div
              role="alert"
              className="rounded-2xl bg-red-500/12 border border-red-500/30 p-4 text-sm text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{saveError}</span>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void savePreferencesNow()}
                >
                  Retry Save
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={discardDraftChanges}>
                  Discard
                </Button>
              </div>
            </div>
          )}

          {savedMsg && (
            <div
              role="status"
              className="rounded-2xl bg-[#12BFA5]/12 border border-[#12BFA5]/30 p-4 text-sm text-emerald-800 dark:text-emerald-200 font-medium"
            >
              {savedMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" size="lg" disabled={saving}>
              <Save className="h-5 w-5" aria-hidden="true" />
              {saving ? 'Saving All Settings...' : 'Save All Settings'}
            </Button>
            {hasUnsavedChanges && (
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={discardDraftChanges}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Discard Unsaved Changes
              </Button>
            )}
          </div>
        </form>

        {/* Change Password (Authenticated Users) */}
        {user && (
          <Card variant="elevated" className="space-y-4">
            <h2 className="text-lg font-bold flex items-center gap-2 tracking-tight">
              <KeyRound className="h-5 w-5 text-[#3867FF]" aria-hidden="true" />
              Change Password
            </h2>
            <form onSubmit={handlePasswordUpdate} className="space-y-3">
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <FieldLabel htmlFor="pw-current">Current Password</FieldLabel>
                  <Input
                    id="pw-current"
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="pw-new" hint="Min 8 chars">
                    New Password
                  </FieldLabel>
                  <Input
                    id="pw-new"
                    type="password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="pw-confirm">Confirm New Password</FieldLabel>
                  <Input
                    id="pw-confirm"
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                </div>
              </div>
              {pwError && (
                <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
                  {pwError}
                </p>
              )}
              {pwMsg && (
                <p role="status" className="text-sm font-medium text-[#12BFA5]">
                  {pwMsg}
                </p>
              )}
              <Button type="submit" variant="outline" size="sm" disabled={pwSaving}>
                {pwSaving ? 'Updating Password...' : 'Update Password'}
              </Button>
            </form>
          </Card>
        )}

        {/* Quick Communication Phrases (Shown for Non-Speaking or Optional Tools) */}
        <Card variant="elevated" className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold flex items-center gap-2 tracking-tight">
                <MessageSquare className="h-5 w-5 text-[#12BFA5]" aria-hidden="true" />
                Customize Quick Communication Phrases
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Manage your personal one-tap phrases shown on your Communication Board.
              </p>
            </div>
          </div>

          {user ? (
            <>
              <div className="flex gap-2">
                <Input
                  value={newQuickPhrase}
                  onChange={(e) => setNewQuickPhrase(e.target.value)}
                  placeholder="Add custom phrase (e.g., Please guide me to Gate 3.)"
                  aria-label="New quick communication phrase"
                />
                <Button
                  type="button"
                  disabled={!newQuickPhrase.trim() || createPhraseMutation.isPending}
                  onClick={() => createPhraseMutation.mutate(newQuickPhrase.trim())}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add Phrase
                </Button>
              </div>
              <div className="space-y-2">
                {(phrasesQuery.data ?? []).length === 0 ? (
                  <EmptyState
                    className="py-6 px-4"
                    icon={<MessageSquare className="h-5 w-5" />}
                    title="No custom personal phrases saved yet"
                    description="Add a helpful phrase above for one-tap speech and large helper cards."
                  />
                ) : (
                  (phrasesQuery.data ?? []).map((p) => (
                    <div
                      key={p.id}
                      className="elevated-card rounded-xl p-3 flex items-center justify-between gap-2"
                    >
                      <span className="text-sm font-semibold">{p.phrase}</span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            speakText(p.phrase, {
                              volume: form.alertVolume,
                              lang: form.preferredLanguage,
                              rate: speechRate,
                            })
                          }
                        >
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Speak
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete phrase ${p.phrase}`}
                          onClick={() => deletePhraseMutation.mutate(p.id)}
                        >
                          <Trash2 className="h-4 w-4 text-red-600" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <p className="text-sm text-[var(--text-secondary)]">
              Sign in to customize and sync personal quick communication phrases across sessions.
            </p>
          )}
        </Card>

        {/* User Feedback Submission */}
        <Card variant="elevated" className="space-y-4">
          <h2 className="text-lg font-bold flex items-center gap-2 tracking-tight">
            <MessageSquarePlus className="h-5 w-5 text-[#3867FF]" aria-hidden="true" />
            Share Accessibility Feedback
          </h2>
          <form onSubmit={handleFeedbackSubmit} className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel htmlFor="fb-cat">Category</FieldLabel>
                <Select
                  id="fb-cat"
                  value={fbCategory}
                  onChange={(e) => setFbCategory(e.target.value as UserFeedback['category'])}
                >
                  <option value="EXPERIENCE">Accessibility Experience</option>
                  <option value="ACCESSIBILITY">Route / Facility Accuracy</option>
                  <option value="SUGGESTION">Feature Suggestion</option>
                  <option value="BUG">Bug / Issue</option>
                </Select>
              </div>
              <div>
                <FieldLabel htmlFor="fb-rate">Experience Rating</FieldLabel>
                <Select
                  id="fb-rate"
                  value={fbRating}
                  onChange={(e) => setFbRating(Number(e.target.value))}
                >
                  <option value={5}>5 — Excellent</option>
                  <option value={4}>4 — Good</option>
                  <option value={3}>3 — Fair</option>
                  <option value={2}>2 — Needs Work</option>
                  <option value={1}>1 — Difficult to Use</option>
                </Select>
              </div>
            </div>
            <div>
              <FieldLabel htmlFor="fb-msg">Message</FieldLabel>
              <Textarea
                id="fb-msg"
                rows={3}
                value={fbMessage}
                onChange={(e) => setFbMessage(e.target.value)}
                placeholder="Tell us how Deaf, Blind, or Non-Speaking mode worked for you..."
              />
            </div>
            {fbStatus && (
              <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300 font-medium">
                {fbStatus}
              </p>
            )}
            <Button type="submit" variant="outline" disabled={fbMessage.trim().length < 5}>
              Submit Feedback
            </Button>
          </form>
        </Card>

        {/* 5. Session Section */}
        <Card variant="elevated" className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold tracking-tight">Session</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {user
                ? `Signed in as ${user.email}. Logging out clears your local session token while keeping preferences in the database.`
                : 'Sign in using the existing authentication flow to sync preferences across sessions and devices.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {user ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => {
                  logout();
                  navigate('/auth');
                }}
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Log Out
              </Button>
            ) : (
              <Button type="button" variant="primary" size="sm" onClick={() => navigate('/auth')}>
                <LogIn className="h-4 w-4" aria-hidden="true" />
                Sign In / Create Account
              </Button>
            )}
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
