import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Compass,
  EarOff,
  EyeOff,
  Hand,
  Lock,
  MapPin,
  MessageSquare,
  Mic,
  Moon,
  Route,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Vibrate,
  Volume2,
  WifiOff,
} from 'lucide-react';
import { AiAssistantWidget } from '../components/assistant/AiAssistantWidget';
import { NaviGuideLogo } from '../components/brand/NaviGuideLogo';
import { Badge, Button, Card } from '../components/ui/Primitives';
import { useAccessibility } from '../contexts/AccessibilityContext';

export function LandingPage() {
  const { preferences, setPreferencesLocal } = useAccessibility();

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <a href="#landing-main" className="skip-link">
        Skip to main content
      </a>

      {/* Top Utility Navigation */}
      <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <Link to="/" className="shrink-0">
            <NaviGuideLogo
              size="sm"
              showWordmark
              subtitle="Accessible Navigation & Assistance"
            />
          </Link>

          <nav
            aria-label="Landing Navigation"
            className="hidden lg:flex items-center gap-6 text-sm font-semibold text-[var(--text-secondary)]"
          >
            <a href="#experiences" className="hover:text-[var(--text-primary)] transition-colors">
              Accessibility Modes
            </a>
            <a href="#how-it-works" className="hover:text-[var(--text-primary)] transition-colors">
              Workflow
            </a>
            <a href="#features" className="hover:text-[var(--text-primary)] transition-colors">
              Capabilities
            </a>
            <a href="#safety" className="hover:text-[var(--text-primary)] transition-colors">
              Privacy &amp; Safety
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setPreferencesLocal({
                  theme: preferences.theme === 'dark' ? 'light' : 'dark',
                })
              }
              aria-label="Toggle light or dark theme"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-[var(--border-subtle)] surface-card cursor-pointer hover:border-[#1D4ED8]/60"
            >
              {preferences.theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-500" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4 text-slate-700" aria-hidden="true" />
              )}
            </button>
            <Link to="/auth">
              <Button variant="outline" size="sm">
                Sign In
              </Button>
            </Link>
            <Link to="/auth" className="hidden sm:inline-flex">
              <Button variant="primary" size="sm">
                Get Started
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main id="landing-main">
        {/* Editorial Transit Split Hero */}
        <section className="bg-[#0F172A] text-white border-b border-slate-800 py-14 sm:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <p className="inline-flex items-center gap-2 rounded-md border border-slate-700 bg-slate-800/80 px-3 py-1 text-xs font-semibold text-slate-200 tracking-wide uppercase">
                Accessible Street Routing &bull; Vision &bull; Voice Guide
              </p>

              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-[1.12] text-white">
                Navigation built around how you move, see, hear, and communicate.
              </h1>

              <p className="text-base sm:text-lg text-slate-300 max-w-2xl leading-relaxed">
                NAVIGUIDE AI configures routing cues, voice assistance (&ldquo;Hey NAVI&rdquo;), on-device object scanning, and gesture-to-speech tools directly from your selected accessibility profile.
              </p>

              <div className="flex flex-wrap gap-3 pt-1">
                <Link to="/auth">
                  <Button size="lg" variant="primary">
                    Get Started
                    <ArrowRight className="h-5 w-5" aria-hidden="true" />
                  </Button>
                </Link>
                <a href="#features">
                  <Button
                    size="lg"
                    variant="outline"
                    className="!bg-slate-800 !text-white !border-slate-700 hover:!bg-slate-700"
                  >
                    Explore Capabilities
                  </Button>
                </a>
                <Link to="/dashboard">
                  <Button
                    size="lg"
                    variant="ghost"
                    className="!text-slate-200 hover:!bg-slate-800"
                  >
                    Open Dashboard
                  </Button>
                </Link>
              </div>

              <dl className="grid grid-cols-3 gap-4 pt-4 border-t border-slate-800 max-w-xl">
                <div>
                  <dt className="text-xs font-medium text-slate-400">Profiles</dt>
                  <dd className="text-base font-bold text-white mt-0.5">Blind, Deaf, Non-Speaking</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-400">Computer Vision</dt>
                  <dd className="text-base font-bold text-white mt-0.5">COCO-SSD + MediaPipe</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-400">Map Engine</dt>
                  <dd className="text-base font-bold text-white mt-0.5">OSM + Offline PWA</dd>
                </div>
              </dl>
            </div>

            {/* Grounded System Architecture Summary Panel */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-slate-700/80 bg-slate-900 p-6 space-y-5 shadow-sm">
                <div className="flex items-center justify-between border-b border-slate-800 pb-4">
                  <span className="text-sm font-bold text-white tracking-tight">
                    Verified System Modules
                  </span>
                  <span className="rounded-md bg-emerald-950 border border-emerald-800 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                    Adaptive Core
                  </span>
                </div>

                <ul className="space-y-3 text-sm">
                  <li className="flex items-start gap-3 rounded-xl bg-slate-800/60 border border-slate-700/70 p-3">
                    <Route className="h-5 w-5 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-white">Pedestrian Barrier Scoring</p>
                      <p className="text-xs text-slate-300 mt-0.5">
                        Compares Safest, Balanced, and Fastest paths across OpenStreetMap tags and reports; marks missing tags Unknown honestly.
                      </p>
                    </div>
                  </li>
                  <li className="flex items-start gap-3 rounded-xl bg-slate-800/60 border border-slate-700/70 p-3">
                    <Camera className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-white">On-Device Obstacle Camera</p>
                      <p className="text-xs text-slate-300 mt-0.5">
                        TensorFlow.js detection with left/center/right spatial warnings and optional consented Gemini scene summaries.
                      </p>
                    </div>
                  </li>
                  <li className="flex items-start gap-3 rounded-xl bg-slate-800/60 border border-slate-700/70 p-3">
                    <Hand className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-white">Gesture-to-Speech Communication</p>
                      <p className="text-xs text-slate-300 mt-0.5">
                        MediaPipe 21-point hand landmark recognition for 7 supported gestures with phrase editing before speaking.
                      </p>
                    </div>
                  </li>
                </ul>

                <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
                  <span>Multi-disability combinations preserved automatically</span>
                  <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Three Distinct Accessibility Experience Cards */}
        <section id="experiences" className="max-w-7xl mx-auto px-4 sm:px-6 py-14 sm:py-18 space-y-8">
          <div className="max-w-2xl space-y-2.5">
            <Badge tone="slate">Tailored Presentation</Badge>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Three Specialized Accessibility Experiences
            </h2>
            <p className="text-[var(--text-secondary)] text-base leading-relaxed">
              Your saved profile configures the dashboard layout, turn-by-turn alerts, obstacle camera behavior, and communication shortcuts — and supports multiple simultaneous modes cleanly.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {/* 1. Deaf & Hard-of-Hearing */}
            <Card className="border-t-4 border-t-[#B45309] space-y-5">
              <div className="flex items-center justify-between">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/12 text-amber-700 dark:text-amber-400">
                  <EarOff className="h-6 w-6" aria-hidden="true" />
                </div>
                <Badge tone="orange">Visual-First</Badge>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-bold">Deaf &amp; Hard-of-Hearing Mode</h3>
                <p className="text-sm text-[var(--text-secondary)]">
                  Navigation, turns, and safety events never rely on sound alone.
                </p>
              </div>
              <ul className="space-y-2.5 text-sm">
                <li className="flex items-center gap-2.5">
                  <Route className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
                  <span>High-contrast visual turns &amp; captions</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Vibrate className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
                  <span>Distinct vibration feedback &amp; alert banners</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Mic className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
                  <span>Live speech-to-text &amp; sign reference guide</span>
                </li>
              </ul>
            </Card>

            {/* 2. Blind & Low-Vision */}
            <Card className="border-t-4 border-t-[#1D4ED8] space-y-5">
              <div className="flex items-center justify-between">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600/12 text-[#1D4ED8] dark:text-sky-400">
                  <EyeOff className="h-6 w-6" aria-hidden="true" />
                </div>
                <Badge tone="blue">Audio-First</Badge>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-bold">Blind &amp; Low-Vision Mode</h3>
                <p className="text-sm text-[var(--text-secondary)]">
                  Screen-reader landmarks with spoken warnings and spatial positioning.
                </p>
              </div>
              <ul className="space-y-2.5 text-sm">
                <li className="flex items-center gap-2.5">
                  <Volume2 className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
                  <span>&ldquo;Hey NAVI&rdquo; hands-free voice guide</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Camera className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
                  <span>Object detection (Left / Center / Right)</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Compass className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
                  <span>Consented spoken scene descriptions</span>
                </li>
              </ul>
            </Card>

            {/* 3. Non-Speaking */}
            <Card className="border-t-4 border-t-[#0F766E] space-y-5">
              <div className="flex items-center justify-between">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-600/12 text-[#0F766E] dark:text-teal-400">
                  <MessageSquare className="h-6 w-6" aria-hidden="true" />
                </div>
                <Badge tone="teal">Communication-First</Badge>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-bold">Non-Speaking Mode</h3>
                <p className="text-sm text-[var(--text-secondary)]">
                  Operate everything cleanly via touch, text, and hand gestures.
                </p>
              </div>
              <ul className="space-y-2.5 text-sm">
                <li className="flex items-center gap-2.5">
                  <Hand className="h-4 w-4 text-[#0F766E] shrink-0" aria-hidden="true" />
                  <span>7-gesture camera classifier + phrase editing</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Volume2 className="h-4 w-4 text-[#0F766E] shrink-0" aria-hidden="true" />
                  <span>One-tap text-to-speech &amp; fullscreen cards</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <ShieldAlert className="h-4 w-4 text-[#0F766E] shrink-0" aria-hidden="true" />
                  <span>Quick help &amp; emergency contact cards</span>
                </li>
              </ul>
            </Card>
          </div>
        </section>

        {/* How NAVIGUIDE AI Works */}
        <section id="how-it-works" className="bg-[var(--bg-elevated)] border-y border-[var(--border-subtle)] py-14 sm:py-18">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-8">
            <div className="max-w-2xl space-y-2">
              <Badge tone="slate">Step-by-Step Flow</Badge>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">How NAVIGUIDE AI Works</h2>
              <p className="text-[var(--text-secondary)]">
                Consistent, synced preferences from account creation through live travel.
              </p>
            </div>
            <div className="grid md:grid-cols-3 gap-6">
              {[
                {
                  step: '01',
                  title: 'Choose Your Accessibility Profile',
                  desc: 'Select Blind, Deaf, Non-Speaking, Wheelchair, Mobility Assistance, or combine profiles during registration or anytime in Settings.',
                },
                {
                  step: '02',
                  title: 'Plan Barrier-Aware Pedestrian Routes',
                  desc: 'Search verified addresses worldwide and compare Safest, Fastest, and Balanced paths scored across curb ramps, slopes, and reports.',
                },
                {
                  step: '03',
                  title: 'Travel with Camera & Voice Assistance',
                  desc: 'Run on-device object scanning, supported gesture communication, turn-by-turn navigation, and SOS alerts without leaving the browser.',
                },
              ].map((item) => (
                <Card key={item.step} className="space-y-3">
                  <span className="inline-flex h-8 px-3 items-center justify-center rounded-lg bg-[#0F172A] text-white text-xs font-bold tracking-wider">
                    STEP {item.step}
                  </span>
                  <h3 className="text-base font-bold">{item.title}</h3>
                  <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                    {item.desc}
                  </p>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* Core Capabilities */}
        <section id="features" className="max-w-7xl mx-auto px-4 sm:px-6 py-14 sm:py-18 space-y-8">
          <div className="max-w-2xl space-y-2">
            <Badge tone="blue">Platform Capabilities</Badge>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Core Engineering Modules</h2>
            <p className="text-[var(--text-secondary)]">
              OpenStreetMap street data, browser computer vision, IndexedDB caching, and PostgreSQL preference sync.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[
              {
                icon: Route,
                title: 'Accessibility-Aware Routing',
                desc: 'OpenStreetMap pedestrian routing scoring ramps, stairs, slopes, crossings, and community barrier reports.',
              },
              {
                icon: Camera,
                title: 'On-Device Object Detection',
                desc: 'TensorFlow.js COCO-SSD detects people, vehicles, seating, and obstacles locally with left/center/right spatial cues.',
              },
              {
                icon: Hand,
                title: 'Camera Communication Assistant',
                desc: 'MediaPipe 21-keypoint hand tracking classifies 7 gestures locally with user confirmation and editable text-to-speech.',
              },
              {
                icon: MapPin,
                title: 'Accessible Facilities Finder',
                desc: 'Locate hospitals, pharmacies, accessible restrooms, transit stops, colleges, elevators, and ramps near your coordinates.',
              },
              {
                icon: ShieldAlert,
                title: 'Universal Emergency SOS',
                desc: 'Safety-countdown SOS triggers, trusted emergency contacts, consent-first GPS sharing, and quick communication cards.',
              },
              {
                icon: WifiOff,
                title: 'Offline PWA & Reports Queue',
                desc: 'IndexedDB route caching and queued hazard submissions ensure resilience when mobile data drops.',
              },
            ].map((feat) => {
              const Icon = feat.icon;
              return (
                <Card key={feat.title} className="space-y-3">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-[#1D4ED8] dark:text-sky-400">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-base font-bold">{feat.title}</h3>
                  <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                    {feat.desc}
                  </p>
                </Card>
              );
            })}
          </div>
        </section>

        {/* Why Choose NAVIGUIDE AI + Privacy & Safety */}
        <section id="why-naviguide" className="bg-[#0F172A] text-white border-t border-slate-800 py-14 sm:py-18">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 grid lg:grid-cols-2 gap-10 items-start">
            <div className="space-y-4">
              <p className="text-xs font-bold uppercase tracking-wider text-sky-400">
                Design Principles
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
                Why NAVIGUIDE AI
              </h2>
              <p className="text-slate-300 leading-relaxed">
                Accessible navigation shouldn&rsquo;t be a secondary setting buried in menus. NAVIGUIDE treats sensory and communication preferences as the primary blueprint for every screen.
              </p>
              <ul className="space-y-3 text-sm text-slate-200">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Never assumes Deaf users cannot speak, Blind users cannot hear, or Non-Speaking users cannot see or hear.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Clear safety boundaries: separates local detections, sampled Gemini observations, and unverified street tags cleanly.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Honest capability labels: displays confidence, frame position, and Unknown statuses transparently.</span>
                </li>
              </ul>
            </div>

            <div
              id="safety"
              className="rounded-2xl border border-slate-700 bg-slate-900 p-6 sm:p-8 space-y-4"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-950 border border-emerald-800 text-emerald-400">
                  <Lock className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h3 className="text-lg font-bold">Privacy &amp; Safety First</h3>
                  <p className="text-xs text-slate-400">Explicit permissions &amp; on-device inference</p>
                </div>
              </div>
              <ul className="space-y-3 text-sm text-slate-300">
                <li className="flex items-start gap-2.5">
                  <ShieldCheck className="h-4 w-4 text-sky-400 shrink-0 mt-1" aria-hidden="true" />
                  <span>Camera detection and MediaPipe landmark tracking run locally in your browser; raw frames are never stored by default.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <ShieldCheck className="h-4 w-4 text-sky-400 shrink-0 mt-1" aria-hidden="true" />
                  <span>Optional Gemini Vision scene analysis requires explicit consent and sends compressed frames only on demand.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <ShieldCheck className="h-4 w-4 text-sky-400 shrink-0 mt-1" aria-hidden="true" />
                  <span>&ldquo;Hey NAVI&rdquo; listens only when the browser tab is active and never secretly records or saves raw audio.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <ShieldCheck className="h-4 w-4 text-sky-400 shrink-0 mt-1" aria-hidden="true" />
                  <span>Unknown street features are labeled <strong>Unknown</strong> — never fabricated.</span>
                </li>
              </ul>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col md:flex-row items-center justify-between gap-6">
          <NaviGuideLogo
            size="sm"
            animated={false}
            showWordmark
            subtitle="Accessible Mobility & Communication"
          />
          <div className="flex flex-wrap justify-center gap-5 text-sm font-semibold text-[var(--text-secondary)]">
            <Link to="/auth" className="hover:text-[#1D4ED8] transition-colors">Sign In / Register</Link>
            <Link to="/routes" className="hover:text-[#1D4ED8] transition-colors">Route Planner</Link>
            <Link to="/vision" className="hover:text-[#1D4ED8] transition-colors">AI Vision</Link>
            <Link to="/sign-language" className="hover:text-[#1D4ED8] transition-colors">Camera Comm</Link>
            <Link to="/facilities" className="hover:text-[#1D4ED8] transition-colors">Facilities</Link>
            <Link to="/emergency" className="hover:text-[#1D4ED8] transition-colors">Emergency SOS</Link>
          </div>
        </div>
      </footer>
      <AiAssistantWidget />
    </div>
  );
}
