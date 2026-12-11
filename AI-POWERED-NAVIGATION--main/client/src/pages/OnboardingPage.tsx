import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Accessibility,
  ArrowLeft,
  ArrowRight,
  Check,
  EarOff,
  EyeOff,
  MessageSquare,
  Volume2,
} from 'lucide-react';
import type {
  AccessibilityMode,
  HearingPreferences,
  SpeechPreferences,
  UserPreferences,
  VisionPreferences,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { useAccessibility } from '../contexts/AccessibilityContext';
import { NaviGuideLogo } from '../components/brand/NaviGuideLogo';
import { AiAssistantWidget } from '../components/assistant/AiAssistantWidget';
import {
  Badge,
  Button,
  Card,
  FieldLabel,
  Input,
  Select,
  ToggleSwitch,
} from '../components/ui/Primitives';
import { speakText } from '../lib/speech';

const CORE_CARDS: Array<{
  id: 'BLIND' | 'DEAF' | 'NON_SPEAKING';
  optionCode: string;
  title: string;
  description: string;
  capabilitySummary: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
  iconBg: string;
}> = [
  {
    id: 'BLIND',
    optionCode: 'A',
    title: 'BLIND / LOW VISION',
    description: 'A. I cannot see or have difficulty seeing.',
    capabilitySummary:
      'Audio-first guidance, voice destination search, AI obstacle camera, spoken surroundings, screen-reader optimization & vibration alerts.',
    icon: EyeOff,
    accent: 'border-[#1D4ED8] bg-blue-600/8 ring-[#1D4ED8]/30',
    iconBg: 'bg-[#1D4ED8] text-white',
  },
  {
    id: 'DEAF',
    optionCode: 'B',
    title: 'DEAF / HARD OF HEARING',
    description: 'B. I cannot hear or have difficulty hearing.',
    capabilitySummary:
      'Visual-first navigation, large directional arrows, prominent visual & vibration alerts, live speech-to-text captions & sign-language tools.',
    icon: EarOff,
    accent: 'border-amber-600 bg-amber-500/10 ring-amber-500/30',
    iconBg: 'bg-amber-600 text-white',
  },
  {
    id: 'NON_SPEAKING',
    optionCode: 'C',
    title: 'NON-SPEAKING',
    description: 'C. I cannot speak or have difficulty speaking.',
    capabilitySummary:
      'Communication-first board, text-to-speech, picture AAC cards, customizable quick phrases, AI sentence suggestions & visual navigation.',
    icon: MessageSquare,
    accent: 'border-emerald-600 bg-emerald-500/10 ring-emerald-500/30',
    iconBg: 'bg-emerald-700 text-white',
  },
];

const DEFAULT_HEARING: HearingPreferences = {
  level: 'UNSPECIFIED',
  visualAlerts: true,
  vibrationAlerts: true,
  usesSignLanguage: false,
  speechToText: true,
  preferredLanguage: 'en',
};

const DEFAULT_VISION: VisionPreferences = {
  level: 'UNSPECIFIED',
  voiceInstructions: true,
  screenReader: true,
  autoObstacleWarnings: true,
  vibrationAlerts: true,
  preferredLanguage: 'en',
};

const DEFAULT_SPEECH: SpeechPreferences = {
  hearsNormally: true,
  seesNormally: true,
  commMethod: 'BOTH',
  typedToSpeech: true,
  quickCommButtons: true,
  preferredLanguage: 'en',
};

export function OnboardingPage() {
  const { user, updatePreferences } = useAuth();
  const { preferences, setPreferencesLocal, announce } = useAccessibility();
  const navigate = useNavigate();

  const [step, setStep] = useState<1 | 2>(1);
  const [selectedModes, setSelectedModes] = useState<AccessibilityMode[]>(() =>
    preferences.modes.filter((m) => m !== 'STANDARD')
  );
  const [hasOther, setHasOther] = useState<boolean>(
    () =>
      preferences.modes.includes('OTHER') ||
      preferences.modes.includes('WHEELCHAIR') ||
      preferences.modes.includes('MOBILITY_ASSISTANCE')
  );
  const [otherNote, setOtherNote] = useState(preferences.otherRequirementsNote ?? '');
  const [avoidStairs, setAvoidStairs] = useState(preferences.avoidStairs);
  const [avoidSteepSlopes, setAvoidSteepSlopes] = useState(
    preferences.avoidSteepSlopes
  );
  const [preferRamps, setPreferRamps] = useState(preferences.preferRampsElevators);

  const [hearing, setHearing] = useState<HearingPreferences>(
    preferences.hearingPreferences ?? DEFAULT_HEARING
  );
  const [vision, setVision] = useState<VisionPreferences>(
    preferences.visionPreferences ?? DEFAULT_VISION
  );
  const [speech, setSpeech] = useState<SpeechPreferences>(
    preferences.speechPreferences ?? DEFAULT_SPEECH
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isDeafSelected = selectedModes.includes('DEAF');
  const isBlindSelected =
    selectedModes.includes('BLIND') || selectedModes.includes('VISUALLY_IMPAIRED');
  const isNonSpeakingSelected = selectedModes.includes('NON_SPEAKING');

  useEffect(() => {
    if (isBlindSelected) {
      speakText(
        step === 1
          ? 'Which accessibility experience would you like to use? Blind or low vision mode selected. Activate Continue when ready.'
          : 'Optional personalization questions for your accessibility profile. You may skip questions or save and continue.',
        { interrupt: false }
      );
    }
  }, [step, isBlindSelected]);

  function toggleCoreMode(mode: 'DEAF' | 'BLIND' | 'NON_SPEAKING') {
    setSelectedModes((prev) => {
      const clean = prev.filter((m) => m !== 'STANDARD');
      if (clean.includes(mode)) {
        return clean.filter((m) => m !== mode);
      }
      const next = [...clean, mode];
      if (mode === 'DEAF' || next.includes('DEAF')) {
        setSpeech((s) => ({ ...s, hearsNormally: !next.includes('DEAF') }));
      }
      if (mode === 'BLIND' || next.includes('BLIND')) {
        setSpeech((s) => ({ ...s, seesNormally: !next.includes('BLIND') }));
      }
      return next;
    });
  }

  function toggleOther() {
    setHasOther((prev) => {
      const next = !prev;
      setSelectedModes((modes) => {
        const filtered = modes.filter((m) => m !== 'OTHER' && m !== 'WHEELCHAIR');
        return next ? [...filtered, 'OTHER', 'WHEELCHAIR'] : filtered;
      });
      return next;
    });
  }

  function buildUpdatedPreferences(): UserPreferences {
    const finalModes: AccessibilityMode[] = selectedModes.filter((m) => m !== 'STANDARD');
    if (hasOther && !finalModes.includes('OTHER')) {
      finalModes.push('OTHER');
    }
    const safeModes: AccessibilityMode[] =
      finalModes.length > 0 ? [...new Set(finalModes)] : ['STANDARD'];

    const primaryLang = isBlindSelected
      ? vision.preferredLanguage
      : isDeafSelected
        ? hearing.preferredLanguage
        : isNonSpeakingSelected
          ? speech.preferredLanguage
          : preferences.preferredLanguage;

    return {
      ...preferences,
      modes: safeModes,
      preferredLanguage: primaryLang || 'en',
      voiceInstructions: isBlindSelected
        ? vision.voiceInstructions
        : isDeafSelected
          ? false
          : true,
      avoidStairs,
      avoidSteepSlopes,
      preferRampsElevators: preferRamps,
      otherRequirementsNote: otherNote.trim() || undefined,
      hearingPreferences: isDeafSelected ? hearing : preferences.hearingPreferences,
      visionPreferences: isBlindSelected ? vision : preferences.visionPreferences,
      speechPreferences: isNonSpeakingSelected ? speech : preferences.speechPreferences,
      alertSettings: {
        visualAlerts: isDeafSelected ? hearing.visualAlerts : true,
        vibrationAlerts:
          (isDeafSelected && hearing.vibrationAlerts) ||
          (isBlindSelected && vision.vibrationAlerts) ||
          true,
        audioAlerts: isBlindSelected
          ? vision.autoObstacleWarnings
          : isDeafSelected
            ? false
            : true,
        flashBanner: isDeafSelected ? hearing.visualAlerts : false,
      },
      activeExperience: 'AUTO',
      onboardingStatus: 'COMPLETED',
    };
  }

  function handleContinueStep1() {
    if (selectedModes.length === 0 && !hasOther) {
      setError(
        'Please select at least one option (A, B, C, or Other) or choose "Skip for now" to use Standard Accessible mode.'
      );
      return;
    }
    setError(null);
    if (isDeafSelected || isBlindSelected || isNonSpeakingSelected) {
      setStep(2);
    } else {
      void finishOnboarding(false);
    }
  }

  async function finishOnboarding(skipped = false) {
    setError(null);
    setSaving(true);
    const updated: UserPreferences = skipped
      ? {
          ...preferences,
          modes: ['STANDARD'],
          voiceInstructions: true,
          activeExperience: 'AUTO',
          onboardingStatus: 'SKIPPED',
        }
      : buildUpdatedPreferences();
    try {
      if (user) {
        await updatePreferences({ ...updated, onboarded: true });
        announce(
          skipped
            ? 'Skipped accessibility setup. Opening standard dashboard.'
            : 'Accessibility profile saved. Opening your personalized dashboard.',
          {
            speak: !skipped && updated.voiceInstructions,
          }
        );
      } else {
        setPreferencesLocal(updated);
      }
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} Previous settings were preserved.`
          : 'Failed to save preferences. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg-page)] page-mesh-tint px-4 py-8 sm:py-12">
      <div className="max-w-4xl mx-auto space-y-6 page-enter">
        {/* Header + Progress Bar */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <NaviGuideLogo size="sm" showWordmark subtitle="Personalization Setup" />
            <div className="flex items-center gap-2">
              <Badge tone="purple">Step {step} of 2</Badge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  speakText(
                    'Which accessibility experience would you like to use? Option A: I cannot see or have difficulty seeing. Option B: I cannot hear or have difficulty hearing. Option C: I cannot speak or have difficulty speaking. Multiple selections are allowed.',
                    { interrupt: true }
                  )
                }
              >
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                Read Aloud
              </Button>
            </div>
          </div>

          <div className="h-2 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
            <div
              className="h-full rounded-full brand-gradient-bg transition-all duration-300"
              style={{ width: step === 1 ? '50%' : '100%' }}
            />
          </div>

          <div className="space-y-2">
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
              Which accessibility experience would you like to use?
            </h1>
            <p className="text-base text-[var(--text-secondary)]">
              Select one or multiple profiles below. Your selection dynamically configures the entire NAVIGUIDE AI application and is saved to your account.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 text-sm font-semibold text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-6">
            <div className="grid md:grid-cols-3 gap-4" role="group" aria-label="Accessibility profile options">
              {CORE_CARDS.map((card) => {
                const Icon = card.icon;
                const selected = selectedModes.includes(card.id);
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => toggleCoreMode(card.id)}
                    aria-pressed={selected}
                    aria-label={`${card.description} ${card.title}`}
                    className={`text-left rounded-3xl border-2 p-6 transition-all duration-200 cursor-pointer min-h-[240px] flex flex-col justify-between ${
                      selected
                        ? `${card.accent} ring-2 shadow-lg`
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[#3867FF]/50 hover:-translate-y-0.5'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className={`flex h-13 w-13 items-center justify-center rounded-2xl shadow-sm ${card.iconBg}`}>
                          <Icon className="h-7 w-7" aria-hidden="true" />
                        </div>
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--bg-elevated)] text-sm font-extrabold">
                          {card.optionCode}
                        </span>
                      </div>
                      {selected && (
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1D4ED8] text-white shadow-sm">
                          <Check className="h-5 w-5" aria-hidden="true" />
                        </span>
                      )}
                    </div>
                    <div className="space-y-2 mt-4">
                      <h2 className="text-base font-extrabold tracking-tight">
                        {card.title}
                      </h2>
                      <p className="text-sm font-bold text-[var(--text-primary)] leading-snug">
                        {card.description}
                      </p>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {card.capabilitySummary}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            <Card className="space-y-4">
              <button
                type="button"
                onClick={toggleOther}
                aria-pressed={hasOther}
                className={`w-full text-left rounded-2xl border p-4 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                  hasOther
                    ? 'border-[#3867FF] bg-[#3867FF]/10'
                    : 'border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#8057F5]/15 text-[#8057F5]">
                    <Accessibility className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="font-bold text-base">
                      I have other mobility or accessibility requirements.
                    </p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Wheelchair, mobility aid, stair avoidance, ramp preference, or custom notes.
                    </p>
                  </div>
                </div>
                {hasOther && (
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1D4ED8] text-white">
                    <Check className="h-4 w-4" aria-hidden="true" />
                  </span>
                )}
              </button>

              {hasOther && (
                <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                  <ToggleSwitch
                    id="onb-stairs"
                    checked={avoidStairs}
                    onChange={setAvoidStairs}
                    label="Avoid Stairs"
                    description="Prioritize step-free routes and verified ramps."
                  />
                  <ToggleSwitch
                    id="onb-slopes"
                    checked={avoidSteepSlopes}
                    onChange={setAvoidSteepSlopes}
                    label="Avoid Steep Slopes"
                  />
                  <ToggleSwitch
                    id="onb-ramps"
                    checked={preferRamps}
                    onChange={setPreferRamps}
                    label="Prefer Ramps & Elevators"
                  />
                  <div className="pt-2">
                    <FieldLabel htmlFor="onb-other-note">
                      Additional Requirement Note (Optional)
                    </FieldLabel>
                    <Input
                      id="onb-other-note"
                      value={otherNote}
                      onChange={(e) => setOtherNote(e.target.value)}
                      placeholder="e.g., Need frequent rest benches, sensitivity to flashing lights"
                    />
                  </div>
                </div>
              )}
            </Card>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => void finishOnboarding(true)}
                disabled={saving}
              >
                Skip for now
              </Button>
              <Button type="button" size="lg" onClick={handleContinueStep1}>
                Continue
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-6">
            <p className="text-sm text-[var(--text-secondary)]">
              Fine-tune your experience below. We never assume that Deaf users cannot speak, Blind users cannot hear, or Non-Speaking users cannot hear or see. You can change any of these anytime in Profile &gt; Accessibility Settings.
            </p>

            {isBlindSelected && (
              <Card className="space-y-3 border-l-4 border-l-[#3867FF]">
                <h2 className="text-xl font-bold flex items-center gap-2">
                  <EyeOff className="h-5 w-5 text-[#3867FF]" aria-hidden="true" />
                  Blind / Low-Vision Preferences
                </h2>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <FieldLabel htmlFor="blind-level">
                      Completely blind or low vision?
                    </FieldLabel>
                    <Select
                      id="blind-level"
                      value={vision.level}
                      onChange={(e) =>
                        setVision((v) => ({
                          ...v,
                          level: e.target.value as VisionPreferences['level'],
                        }))
                      }
                    >
                      <option value="UNSPECIFIED">Prefer not to say</option>
                      <option value="COMPLETELY_BLIND">Completely blind</option>
                      <option value="LOW_VISION">Low vision</option>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel htmlFor="blind-lang">
                      Which language do you prefer?
                    </FieldLabel>
                    <Select
                      id="blind-lang"
                      value={vision.preferredLanguage}
                      onChange={(e) =>
                        setVision((v) => ({ ...v, preferredLanguage: e.target.value }))
                      }
                    >
                      <option value="en">English (en)</option>
                      <option value="es">Español (es)</option>
                      <option value="fr">Français (fr)</option>
                      <option value="hi">हिन्दी (hi)</option>
                    </Select>
                  </div>
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  <ToggleSwitch
                    id="blind-voice"
                    checked={vision.voiceInstructions}
                    onChange={(val) =>
                      setVision((v) => ({ ...v, voiceInstructions: val }))
                    }
                    label="Enable voice instructions"
                  />
                  <ToggleSwitch
                    id="blind-sr"
                    checked={vision.screenReader}
                    onChange={(val) => setVision((v) => ({ ...v, screenReader: val }))}
                    label="Optimize for screen reader"
                  />
                  <ToggleSwitch
                    id="blind-obs"
                    checked={vision.autoObstacleWarnings}
                    onChange={(val) =>
                      setVision((v) => ({ ...v, autoObstacleWarnings: val }))
                    }
                    label="Automatic spoken obstacle warnings"
                  />
                  <ToggleSwitch
                    id="blind-vib"
                    checked={vision.vibrationAlerts}
                    onChange={(val) =>
                      setVision((v) => ({ ...v, vibrationAlerts: val }))
                    }
                    label="Vibration alerts"
                  />
                </div>
              </Card>
            )}

            {isDeafSelected && (
              <Card className="space-y-3 border-l-4 border-l-[#FF9B54]">
                <h2 className="text-xl font-bold flex items-center gap-2">
                  <EarOff className="h-5 w-5 text-[#FF9B54]" aria-hidden="true" />
                  Deaf / Hard-of-Hearing Preferences
                </h2>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <FieldLabel htmlFor="deaf-level">
                      Completely deaf or hard of hearing?
                    </FieldLabel>
                    <Select
                      id="deaf-level"
                      value={hearing.level}
                      onChange={(e) =>
                        setHearing((h) => ({
                          ...h,
                          level: e.target.value as HearingPreferences['level'],
                        }))
                      }
                    >
                      <option value="UNSPECIFIED">Prefer not to say</option>
                      <option value="COMPLETELY_DEAF">Completely deaf</option>
                      <option value="HARD_OF_HEARING">Hard of hearing</option>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel htmlFor="deaf-lang">
                      Which language do you prefer?
                    </FieldLabel>
                    <Select
                      id="deaf-lang"
                      value={hearing.preferredLanguage}
                      onChange={(e) =>
                        setHearing((h) => ({ ...h, preferredLanguage: e.target.value }))
                      }
                    >
                      <option value="en">English (en)</option>
                      <option value="es">Español (es)</option>
                      <option value="fr">Français (fr)</option>
                      <option value="hi">हिन्दी (hi)</option>
                    </Select>
                  </div>
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  <ToggleSwitch
                    id="deaf-visual"
                    checked={hearing.visualAlerts}
                    onChange={(v) => setHearing((h) => ({ ...h, visualAlerts: v }))}
                    label="High-contrast visual alerts"
                  />
                  <ToggleSwitch
                    id="deaf-vibrate"
                    checked={hearing.vibrationAlerts}
                    onChange={(v) => setHearing((h) => ({ ...h, vibrationAlerts: v }))}
                    label="Vibration alerts"
                  />
                  <ToggleSwitch
                    id="deaf-sign"
                    checked={hearing.usesSignLanguage}
                    onChange={(v) => setHearing((h) => ({ ...h, usesSignLanguage: v }))}
                    label="Show sign-language learning & practice tools"
                  />
                  <ToggleSwitch
                    id="deaf-stt"
                    checked={hearing.speechToText}
                    onChange={(v) => setHearing((h) => ({ ...h, speechToText: v }))}
                    label="Live speech-to-text captions"
                  />
                </div>
              </Card>
            )}

            {isNonSpeakingSelected && (
              <Card className="space-y-3 border-l-4 border-l-[#12BFA5]">
                <h2 className="text-xl font-bold flex items-center gap-2">
                  <MessageSquare className="h-5 w-5 text-[#12BFA5]" aria-hidden="true" />
                  Non-Speaking Communication Preferences
                </h2>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <FieldLabel htmlFor="ns-method">
                      Preferred communication method
                    </FieldLabel>
                    <Select
                      id="ns-method"
                      value={speech.commMethod}
                      onChange={(e) =>
                        setSpeech((s) => ({
                          ...s,
                          commMethod: e.target.value as SpeechPreferences['commMethod'],
                        }))
                      }
                    >
                      <option value="BOTH">Both typing &amp; pictures</option>
                      <option value="TYPING">Typing communication</option>
                      <option value="PICTURES">Picture-based communication</option>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel htmlFor="ns-lang">
                      Which language do you prefer?
                    </FieldLabel>
                    <Select
                      id="ns-lang"
                      value={speech.preferredLanguage}
                      onChange={(e) =>
                        setSpeech((s) => ({ ...s, preferredLanguage: e.target.value }))
                      }
                    >
                      <option value="en">English (en)</option>
                      <option value="es">Español (es)</option>
                      <option value="fr">Français (fr)</option>
                      <option value="hi">हिन्दी (hi)</option>
                    </Select>
                  </div>
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  <ToggleSwitch
                    id="ns-hear"
                    checked={Boolean(speech.hearsNormally)}
                    onChange={(val) =>
                      setSpeech((s) => ({ ...s, hearsNormally: val }))
                    }
                    label="I can hear audio feedback & spoken replies"
                  />
                  <ToggleSwitch
                    id="ns-see"
                    checked={Boolean(speech.seesNormally)}
                    onChange={(val) =>
                      setSpeech((s) => ({ ...s, seesNormally: val }))
                    }
                    label="I can view visual maps & picture boards"
                  />
                  <ToggleSwitch
                    id="ns-tts"
                    checked={speech.typedToSpeech}
                    onChange={(val) =>
                      setSpeech((s) => ({ ...s, typedToSpeech: val }))
                    }
                    label="Convert typed messages into speech (Text-to-Speech)"
                  />
                  <ToggleSwitch
                    id="ns-quick"
                    checked={speech.quickCommButtons}
                    onChange={(val) =>
                      setSpeech((s) => ({ ...s, quickCommButtons: val }))
                    }
                    label="Show one-tap quick communication buttons"
                  />
                </div>
              </Card>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStep(1)}
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void finishOnboarding(false)}
                  disabled={saving}
                >
                  Skip Questions
                </Button>
              </div>
              <Button
                type="button"
                size="lg"
                onClick={() => void finishOnboarding(false)}
                disabled={saving}
              >
                {saving ? 'Saving Profile...' : 'Save & Open My Dashboard'}
              </Button>
            </div>
          </div>
        )}
      </div>
      <AiAssistantWidget />
    </div>
  );
}
