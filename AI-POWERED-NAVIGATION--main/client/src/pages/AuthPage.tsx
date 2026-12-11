import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  EarOff,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MessageSquare,
  ShieldCheck,
  User,
} from 'lucide-react';
import type { AccessibilityMode } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { useAccessibility } from '../contexts/AccessibilityContext';
import { ApiError } from '../lib/api';
import { validateLoginInput, validateRegistrationInput } from '../lib/validation';
import { AiAssistantWidget } from '../components/assistant/AiAssistantWidget';
import { NaviGuideLogo } from '../components/brand/NaviGuideLogo';
import { Button, Card, FieldLabel, Input } from '../components/ui/Primitives';

const REGISTRATION_PROFILES: Array<{
  id: 'BLIND' | 'DEAF' | 'NON_SPEAKING';
  label: string;
  description: string;
}> = [
  {
    id: 'BLIND',
    label: 'Blind / Low Vision',
    description: 'Audio-first guidance, voice assistance, spoken navigation & camera obstacle alerts.',
  },
  {
    id: 'DEAF',
    label: 'Deaf / Hard of Hearing',
    description: 'Visual navigation guidance, vibration alerts, captions & text-based communication.',
  },
  {
    id: 'NON_SPEAKING',
    label: 'Non-Speaking',
    description: 'Text-to-speech, communication board, saved communication phrases & gesture support.',
  },
];

export function AuthPage({ defaultMode }: { defaultMode?: 'login' | 'register' }) {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const requestedRegister =
    defaultMode === 'register' ||
    searchParams.get('tab') === 'register' ||
    location.pathname === '/register';
  const [mode, setMode] = useState<'login' | 'register'>(
    requestedRegister ? 'register' : 'login'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [regModes, setRegModes] = useState<AccessibilityMode[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<'fullName' | 'email' | 'password', string>>
  >({});
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const { login, register } = useAuth();
  const { announce } = useAccessibility();
  const navigate = useNavigate();

  useEffect(() => {
    const wantsRegister =
      searchParams.get('tab') === 'register' || location.pathname === '/register';
    const nextMode: 'login' | 'register' = wantsRegister ? 'register' : 'login';
    setMode((prev) => {
      if (prev !== nextMode) {
        setError(null);
        setFieldErrors({});
        setSuccessMsg(null);
      }
      return nextMode;
    });
  }, [searchParams, location.pathname]);
  const rawFrom = (location.state as { from?: string } | null)?.from;
  const from =
    rawFrom && !['/auth', '/login', '/register', '/onboarding'].includes(rawFrom)
      ? rawFrom
      : '/dashboard';

  function toggleRegistrationMode(selectedId: 'BLIND' | 'DEAF' | 'NON_SPEAKING') {
    setRegModes((prev) =>
      prev.includes(selectedId)
        ? prev.filter((m) => m !== selectedId)
        : [...prev, selectedId]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current || submitting) return;

    setError(null);
    setFieldErrors({});
    setSuccessMsg(null);

    if (mode === 'login') {
      const check = validateLoginInput({ email, password });
      if (!check.valid) {
        setFieldErrors(check.fieldErrors);
        setError(check.summaryError);
        return;
      }

      submittingRef.current = true;
      setSubmitting(true);
      try {
        const loggedUser = await login(check.sanitized.email, check.sanitized.password);
        const isDeafOnly =
          loggedUser.preferences.modes.includes('DEAF') &&
          !loggedUser.preferences.modes.includes('BLIND');
        setSuccessMsg(`Welcome back, ${loggedUser.fullName}! Loading your workspace...`);
        announce(`Signed in as ${loggedUser.fullName}.`, {
          speak: !isDeafOnly && loggedUser.preferences.voiceInstructions,
        });
        navigate(loggedUser.onboarded ? from : '/onboarding', { replace: true });
      } catch (err) {
        if (err instanceof ApiError && err.fieldErrors) {
          setFieldErrors(err.fieldErrors);
        }
        const msg = err instanceof Error ? err.message : 'Sign in failed.';
        setError(msg);
        announce(msg, { speak: false });
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    const regCheck = validateRegistrationInput({
      email,
      password,
      fullName,
      modes: regModes,
    });
    if (!regCheck.valid) {
      setFieldErrors(regCheck.fieldErrors);
      setError(regCheck.summaryError);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const hasChosen = regModes.length > 0;
      const skipped = !hasChosen || regModes.includes('STANDARD');
      const newUser = await register(
        regCheck.sanitized.email,
        regCheck.sanitized.password,
        regCheck.sanitized.fullName,
        {
          modes: regCheck.sanitized.modes,
          onboarded: true,
          onboardingStatus: skipped ? 'SKIPPED' : 'COMPLETED',
        }
      );
      setSuccessMsg(`Account created for ${newUser.fullName}. Opening your personalized workspace...`);
      announce(`Account created for ${newUser.fullName}. Loading your personalized dashboard.`);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) {
        setFieldErrors(err.fieldErrors);
      }
      const msg = err instanceof Error ? err.message : 'Registration failed.';
      setError(msg);
      announce(msg, { speak: false });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[var(--bg-page)] text-[var(--text-primary)]">
      {/* Left Split-Screen Brand & Feature Showcase */}
      <aside className="lg:col-span-5 bg-[#0F172A] text-white border-r border-slate-800 p-8 sm:p-10 lg:p-12 flex flex-col justify-between gap-8">
        <div className="space-y-8">
          <Link to="/" className="inline-block">
            <NaviGuideLogo
              size="md"
              showWordmark
              wordmarkTone="light"
              subtitle="Accessible Navigation & Assistance"
            />
          </Link>

          <div className="space-y-3">
            <p className="inline-flex items-center rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-200 uppercase tracking-wide">
              Accessibility-First Account
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
              Your personalized navigation experience awaits.
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-md">
              Sign in or create an account to sync Blind, Deaf, Non-Speaking, or mobility preferences, saved communication phrases, and trusted contacts.
            </p>
          </div>

          <div className="grid sm:grid-cols-3 lg:grid-cols-1 gap-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-3.5 flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-950 text-sky-400">
                <EyeOff className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-bold">Blind / Low-Vision</p>
                <p className="text-xs text-slate-400">Voice guidance &amp; obstacle camera cues</p>
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-3.5 flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-950 text-amber-400">
                <EarOff className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-bold">Deaf / Hard-of-Hearing</p>
                <p className="text-xs text-slate-400">Visual arrows, vibration alerts &amp; live captions</p>
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-3.5 flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-950 text-emerald-400">
                <MessageSquare className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-bold">Non-Speaking</p>
                <p className="text-xs text-slate-400">Gesture recognition, TTS &amp; communication cards</p>
              </div>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-400 flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
          Protected with scrypt password hashing &amp; JWT authentication.
        </p>
      </aside>

      {/* Right Authentication Form Panel */}
      <main className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10 bg-[var(--bg-page)]">
        <div className="w-full max-w-md space-y-6">
          <Card className="space-y-5 p-6 sm:p-7">
            <div className="space-y-1">
              <h2 className="text-2xl font-bold tracking-tight">
                {mode === 'login' ? 'Sign in to NAVIGUIDE' : 'Create your account'}
              </h2>
              <p className="text-sm text-[var(--text-secondary)]">
                {mode === 'login'
                  ? 'Restore your saved accessibility configuration.'
                  : 'Create an account and choose your accessibility preferences.'}
              </p>
            </div>

            <div
              className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--bg-elevated)] p-1 border border-[var(--border-subtle)]"
              role="tablist"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setFieldErrors({});
                  setSuccessMsg(null);
                }}
                className={`min-h-[44px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                onClick={() => {
                  setMode('register');
                  setError(null);
                  setFieldErrors({});
                  setSuccessMsg(null);
                }}
                className={`min-h-[44px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Create Account
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/40 bg-red-500/12 px-4 py-3 text-sm font-semibold text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            {successMsg && (
              <div
                role="status"
                className="rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-4 py-3 text-sm font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-2"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                {successMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {mode === 'register' && (
                <div>
                  <FieldLabel htmlFor="auth-fullname">Full Name</FieldLabel>
                  <div className="relative">
                    <User
                      className="h-4 w-4 absolute left-3.5 top-3.5 text-[var(--text-secondary)]"
                      aria-hidden="true"
                    />
                    <Input
                      id="auth-fullname"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        if (fieldErrors.fullName) {
                          setFieldErrors((prev) => ({ ...prev, fullName: undefined }));
                        }
                      }}
                      placeholder="Alex Rivera"
                      className="pl-10"
                      aria-invalid={Boolean(fieldErrors.fullName)}
                      aria-describedby={fieldErrors.fullName ? 'auth-fullname-err' : undefined}
                    />
                  </div>
                  {fieldErrors.fullName && (
                    <p id="auth-fullname-err" className="mt-1 text-xs font-semibold text-red-700 dark:text-red-300">
                      {fieldErrors.fullName}
                    </p>
                  )}
                </div>
              )}

              {mode === 'register' && (
                <div className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 p-4">
                  <div className="space-y-0.5">
                    <span className="text-sm font-bold text-[var(--text-primary)] block">
                      Select Your Accessibility Profile
                    </span>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Select one or more profiles below, or continue without selecting to use default navigation. You can change preferences anytime in Settings.
                    </p>
                  </div>
                  <div
                    className="grid gap-2 max-h-64 overflow-y-auto pr-1"
                    role="group"
                    aria-label="Accessibility profile choices during account creation"
                  >
                    {REGISTRATION_PROFILES.map((opt) => {
                      const active = regModes.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleRegistrationMode(opt.id)}
                          className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer ${
                            active
                              ? 'border-[#3867FF] bg-[#3867FF]/12 ring-2 ring-[#3867FF]/30'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[#3867FF]/55'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[var(--text-primary)]">
                              {opt.label}
                            </span>
                            {active && (
                              <span className="text-[11px] font-bold text-[#3867FF]">
                                Selected
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                            {opt.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <FieldLabel htmlFor="auth-email">Email Address</FieldLabel>
                <div className="relative">
                  <Mail
                    className="h-4 w-4 absolute left-3.5 top-3.5 text-[var(--text-secondary)]"
                    aria-hidden="true"
                  />
                  <Input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (fieldErrors.email) {
                        setFieldErrors((prev) => ({ ...prev, email: undefined }));
                      }
                    }}
                    placeholder="you@example.com"
                    className="pl-10"
                    autoComplete="email"
                    aria-invalid={Boolean(fieldErrors.email)}
                    aria-describedby={fieldErrors.email ? 'auth-email-err' : undefined}
                  />
                </div>
                {fieldErrors.email && (
                  <p id="auth-email-err" className="mt-1 text-xs font-semibold text-red-700 dark:text-red-300">
                    {fieldErrors.email}
                  </p>
                )}
              </div>

              <div>
                <FieldLabel htmlFor="auth-password" hint="Min 8 characters">
                  Password
                </FieldLabel>
                <div className="relative">
                  <Lock
                    className="h-4 w-4 absolute left-3.5 top-3.5 text-[var(--text-secondary)]"
                    aria-hidden="true"
                  />
                  <Input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (fieldErrors.password) {
                        setFieldErrors((prev) => ({ ...prev, password: undefined }));
                      }
                    }}
                    placeholder="••••••••"
                    className="pl-10 pr-12"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? 'auth-password-err' : undefined}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    className="absolute right-2 top-1.5 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p id="auth-password-err" className="mt-1 text-xs font-semibold text-red-700 dark:text-red-300">
                    {fieldErrors.password}
                  </p>
                )}
              </div>

              <Button type="submit" className="w-full" size="lg" disabled={submitting}>
                {submitting ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 rounded-full border-2 border-white/40 border-t-white animate-spin"
                    />
                    {mode === 'login' ? 'Signing in...' : 'Creating account...'}
                  </>
                ) : mode === 'login' ? (
                  <>
                    Sign In
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    Create Account &amp; Personalize
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </Button>
            </form>
          </Card>

          <p className="text-center text-xs text-[var(--text-secondary)]">
            <Link to="/" className="hover:underline font-semibold text-[#3867FF]">
              &larr; Back to NAVIGUIDE AI Home
            </Link>
          </p>
        </div>
      </main>
      <AiAssistantWidget />
    </div>
  );
}
