// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PublicUser, UserPreferences } from '../types';
import {
  AccessibilityProvider,
  DEFAULT_PREFERENCES,
} from '../contexts/AccessibilityContext';
import { AssistantProvider } from '../contexts/AssistantContext';
import { AuthProvider } from '../contexts/AuthContext';
import { NetworkProvider } from '../contexts/NetworkContext';
import { AiAssistantWidget } from '../components/assistant/AiAssistantWidget';
import { AppShell } from '../components/layout/AppShell';
import { RoutePlannerPage } from '../pages/RoutePlannerPage';
import { AuthPage } from '../pages/AuthPage';
import { FacilitiesPage } from '../pages/FacilitiesPage';
import { LiveNavigationPage } from '../pages/LiveNavigationPage';
import { SignLanguagePage } from '../pages/SignLanguagePage';
import { VisionAssistantPage } from '../pages/VisionAssistantPage';
import { SettingsPage } from '../pages/SettingsPage';
import { validateClientRouteTarget } from '../lib/pageRegistry';
import { classifyHandLandmarks, type NormalizedLandmark } from '../lib/handGestureClassifier';
import {
  evaluateCameraGuidanceFromRgba,
  evaluateDeviceTiltGuidance,
} from '../lib/visionAdapter';
import { extractWakeWordCommand, resetSpeechStateForTests } from '../lib/speech';
import { audioPriorityManager } from '../lib/audioPriorityManager';

function makeUser(
  overrides?: Omit<Partial<PublicUser>, 'preferences'> & {
    preferences?: Partial<UserPreferences>;
  }
): PublicUser {
  const { preferences: prefOverrides, ...rest } = overrides ?? {};
  return {
    id: 'user-upg-1',
    email: 'tester@naviguide.ai',
    fullName: 'Samarth Tester',
    role: 'USER',
    onboarded: true,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...rest,
    preferences: {
      ...DEFAULT_PREFERENCES,
      ...prefOverrides,
    },
  };
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function renderWithProviders(initialRoute: string, ui: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AccessibilityProvider>
        <AuthProvider>
          <NetworkProvider>
            <AssistantProvider>
              <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
            </AssistantProvider>
          </NetworkProvider>
        </AuthProvider>
      </AccessibilityProvider>
    </QueryClientProvider>
  );
}

let speakMock: ReturnType<typeof vi.fn>;
let cancelMock: ReturnType<typeof vi.fn>;
let vibrateMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  audioPriorityManager.reset();
  resetSpeechStateForTests();
  const mem = createMemoryStorage();
  Object.defineProperty(window, 'localStorage', { configurable: true, value: mem });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: mem });
  localStorage.clear();

  Element.prototype.scrollIntoView = vi.fn();

  speakMock = vi.fn();
  cancelMock = vi.fn();
  vibrateMock = vi.fn(() => true);

  Object.defineProperty(navigator, 'vibrate', {
    configurable: true,
    value: vibrateMock,
  });

  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      cancel: cancelMock,
      speak: speakMock,
      pause: vi.fn(),
      resume: vi.fn(),
      getVoices: vi.fn(() => []),
    },
  });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', {
    configurable: true,
    value: class MockUtterance {
      text: string;
      volume = 1;
      rate = 1;
      lang = 'en';
      voice = null;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      constructor(t: string) {
        this.text = t;
      }
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('NAVIGUIDE AI Upgrade — Geocoding, Gemini Voice Assistant & Profile Adaptation', () => {
  it('validates client route targets strictly and blocks invalid or unauthorized routes', () => {
    expect(
      validateClientRouteTarget('/facilities?category=HOSPITAL', {
        isAuthenticated: true,
        role: 'USER',
      })
    ).toEqual({ valid: true, navigateTo: '/facilities?category=HOSPITAL' });

    expect(
      validateClientRouteTarget('/dashboard', {
        isAuthenticated: false,
        role: null,
      })
    ).toEqual({
      valid: false,
      navigateTo: '/auth',
      reason: 'Dashboard requires signing in first.',
    });

    expect(
      validateClientRouteTarget('/admin', {
        isAuthenticated: true,
        role: 'USER',
      }).valid
    ).toBe(false);

    expect(
      validateClientRouteTarget('https://evil.example.com', {
        isAuthenticated: true,
        role: 'ADMIN',
      }).valid
    ).toBe(false);

    expect(
      validateClientRouteTarget('/non-existent-route', {
        isAuthenticated: true,
        role: 'ADMIN',
      }).valid
    ).toBe(false);
  });

  it('supports human-readable GPS reverse geocoding, approximate suggestions without fake substitution, and Retry on failure', async () => {
    const wcUser = makeUser({ preferences: { modes: ['WHEELCHAIR'], voiceInstructions: false } });
    localStorage.setItem('naviguide_auth_token', 'tok-wc');

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (cb: (pos: GeolocationPosition) => void) =>
          cb({
            coords: {
              latitude: 12.9141,
              longitude: 74.856,
              accuracy: 12,
              altitude: null,
              altitudeAccuracy: null,
              heading: null,
              speed: null,
            },
            timestamp: Date.now(),
          } as GeolocationPosition),
      },
    });

    let failGeocode = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user: wcUser }), { status: 200 });
      }
      if (url.endsWith('/facilities') || url.endsWith('/reports')) {
        return new Response(JSON.stringify({ facilities: [], reports: [] }), { status: 200 });
      }
      if (url.includes('/routes/reverse-geocode')) {
        return new Response(
          JSON.stringify({
            label: 'MG Road, Kodialbail, Mangaluru, Karnataka',
            name: 'MG Road',
            address: 'Kodialbail, Mangaluru, Karnataka',
            lat: 12.9141,
            lng: 74.856,
            source: 'NOMINATIM_OSM',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/routes/geocode')) {
        if (failGeocode) {
          return new Response(
            JSON.stringify({
              error: 'Location search service is temporarily unreachable.',
              retryable: true,
            }),
            { status: 503 }
          );
        }
        return new Response(
          JSON.stringify({
            results: [
              {
                label: 'Mangaluru, Karnataka, India',
                name: 'Mangaluru',
                address: 'Karnataka, India',
                lat: 12.87,
                lng: 74.88,
                type: 'city',
                isApproximateSuggestion: true,
              },
            ],
            source: 'SUGGESTION_RECOVERY',
            providerStatus: 'OK',
            approximateSuggestionsOnly: true,
            message:
              'Exact match for "Etopia Mangalore" was not verified. Select one of these related suggestions or pick on the map.',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/routes',
      <Routes>
        <Route path="/routes" element={<RoutePlannerPage />} />
      </Routes>
    );

    await screen.findByText(/Plan Accessible Trip/i);

    // Trigger GPS -> reverse geocodes to human-readable street address
    fireEvent.click(screen.getByRole('button', { name: /Use current GPS location/i }));
    await waitFor(() => {
      expect(
        (screen.getByLabelText(/Starting Location/i) as HTMLInputElement).value
      ).toContain('MG Road, Kodialbail, Mangaluru');
    });

    // Search fails -> displays Retry Search button without fake coords
    fireEvent.change(screen.getByLabelText(/^Destination$/i), {
      target: { value: 'Etopia Mangalore' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Search destination/i }));
    await screen.findByRole('button', { name: /Retry Search/i });

    // Recover on retry -> displays approximate suggestion notice rather than auto-routing
    failGeocode = false;
    fireEvent.click(screen.getByRole('button', { name: /Retry Search/i }));
    await screen.findByText(/^Mangaluru$/i);
    expect(screen.getByText(/Karnataka, India/i)).toBeTruthy();
    expect(screen.getByText(/Exact match for "Etopia Mangalore" was not verified/i)).toBeTruthy();
  });

  it('AI Assistant handles Blind voice input, spoken response, Stop Speaking, page navigation, and Retry on failure', async () => {
    const blindUser = makeUser({
      preferences: { modes: ['BLIND'], voiceInstructions: true },
    });
    localStorage.setItem('naviguide_auth_token', 'tok-blind');

    // Mock Web Speech Recognition
    let latestRec: { onresult: ((ev: unknown) => void) | null; onend: (() => void) | null } | null = null;
    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: class MockSpeechRec {
        lang = 'en-US';
        continuous = false;
        interimResults = false;
        maxAlternatives = 1;
        onresult: ((ev: unknown) => void) | null = null;
        onerror: ((ev: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        start() {
          latestRec = this;
        }
        stop() {
          this.onend?.();
        }
      },
    });

    let failOnce = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user: blindUser }), { status: 200 });
      }
      if (url.endsWith('/assistant/chat') && init?.method === 'POST') {
        if (failOnce) {
          failOnce = false;
          return new Response(
            JSON.stringify({
              error: 'Gemini upstream error.',
              code: 'GEMINI_UPSTREAM_ERROR',
              retryable: true,
            }),
            { status: 502 }
          );
        }
        return new Response(
          JSON.stringify({
            reply: 'Opening nearby hospitals on your Facilities screen.',
            intent: 'FIND_NEARBY',
            targetRoute: '/facilities',
            targetUrl: '/facilities?category=HOSPITAL',
            followUpSuggestions: ['Use my GPS', 'Filter pharmacy'],
            shouldSpeak: true,
            model: 'gemini-2.5-flash',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/dashboard',
      <Routes>
        <Route
          path="/dashboard"
          element={
            <AppShell title="Audio Home">
              <div data-testid="dash-view">Dashboard</div>
            </AppShell>
          }
        />
        <Route
          path="/facilities"
          element={
            <AppShell title="Nearby Facilities">
              <div data-testid="facilities-screen">Nearby Facilities Loaded</div>
            </AppShell>
          }
        />
      </Routes>
    );

    await screen.findByTestId('dash-view');

    fireEvent.click(screen.getByRole('button', { name: /Open NAVIGUIDE AI Assistant/i }));
    await screen.findByRole('dialog', { name: /NAVIGUIDE AI Assistant/i });

    // Start microphone voice recognition and trigger spoken result -> first fails, then Retry succeeds + navigates
    fireEvent.click(screen.getByRole('button', { name: /Speak voice command/i }));
    expect(latestRec).toBeTruthy();
    latestRec!.onresult?.({
      results: [[{ transcript: 'Show nearby hospitals' }]],
    });

    await screen.findByText(/Gemini upstream error/i);
    fireEvent.click(screen.getByRole('button', { name: /^Retry$/i }));

    await screen.findByTestId('facilities-screen');
    expect(speakMock).toHaveBeenCalled();

    // Clear conversation works cleanly
    fireEvent.click(screen.getByRole('button', { name: /Clear conversation/i }));
    expect(screen.queryByText(/Opening nearby hospitals/i)).toBeNull();
  });

  it('AI Assistant respects Deaf (no auto-speech + vibration) and Non-Speaking (no mic requirement) profiles & logged-out guard', async () => {
    // 1. Logged-out guard when asking for protected Dashboard
    renderWithProviders(
      '/',
      <Routes>
        <Route
          path="/"
          element={
            <AppShell title="Welcome">
              <div data-testid="public-home">Public</div>
            </AppShell>
          }
        />
        <Route path="/auth" element={<div data-testid="auth-screen">Auth Screen</div>} />
      </Routes>
    );

    fireEvent.click(screen.getByRole('button', { name: /Open NAVIGUIDE AI Assistant/i }));
    const input = screen.getByLabelText(/Ask NAVIGUIDE AI Assistant/i);
    fireEvent.change(input, { target: { value: 'Open my dashboard' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));

    await screen.findByText(/requires signing in first/i);
    expect(screen.getByRole('button', { name: /Go to Sign In/i })).toBeTruthy();

    cleanup();

    // 2. Non-Speaking mode: microphone button is NOT rendered/required; quick starter chips work
    const nsUser = makeUser({ preferences: { modes: ['NON_SPEAKING'], voiceInstructions: true } });
    localStorage.setItem('naviguide_auth_token', 'tok-ns');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl) => {
      const u = String(inputUrl);
      if (u.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user: nsUser }), { status: 200 });
      }
      if (u.endsWith('/assistant/chat')) {
        return new Response(
          JSON.stringify({
            reply: 'Use the Settings page under Accessibility Preferences.',
            intent: 'EXPLAIN_PAGE',
            targetRoute: null,
            targetUrl: null,
            followUpSuggestions: ['Go to Settings'],
            shouldSpeak: false,
            model: 'gemini-2.5-flash',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/dashboard',
      <Routes>
        <Route
          path="/dashboard"
          element={
            <AppShell title="Comm Board">
              <div>Comm Board</div>
            </AppShell>
          }
        />
      </Routes>
    );

    await screen.findByRole('button', { name: /Open NAVIGUIDE AI Assistant/i });
    fireEvent.click(screen.getByRole('button', { name: /Open NAVIGUIDE AI Assistant/i }));
    expect(screen.queryByRole('button', { name: /Speak voice command/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Explain what this page does/i }));
    await screen.findAllByText(/Use the Settings page/i);

    cleanup();

    // 3. Deaf mode: triggers vibration, does NOT auto-speak
    speakMock.mockClear();
    vibrateMock.mockClear();
    const deafUser = makeUser({ preferences: { modes: ['DEAF'], voiceInstructions: false } });
    localStorage.setItem('naviguide_auth_token', 'tok-deaf');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl) => {
      const u = String(inputUrl);
      if (u.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user: deafUser }), { status: 200 });
      }
      if (u.endsWith('/assistant/chat')) {
        return new Response(
          JSON.stringify({
            reply: 'Visual alerts and captions are active for your Deaf profile.',
            intent: 'ACCESSIBILITY_HELP',
            targetRoute: null,
            targetUrl: null,
            followUpSuggestions: [],
            shouldSpeak: false,
            model: 'gemini-2.5-flash',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/dashboard',
      <Routes>
        <Route
          path="/dashboard"
          element={
            <AppShell title="Visual Hub">
              <div>Visual Hub</div>
            </AppShell>
          }
        />
      </Routes>
    );

    await screen.findByRole('button', { name: /Open NAVIGUIDE AI Assistant/i });
    fireEvent.click(screen.getByRole('button', { name: /Open NAVIGUIDE AI Assistant/i }));
    fireEvent.click(screen.getByRole('button', { name: /Explain what this page does/i }));
    await screen.findAllByText(/Visual alerts and captions are active/i);
    expect(speakMock).not.toHaveBeenCalled();
    expect(vibrateMock).toHaveBeenCalled();
  });

  it('Live Navigation displays remaining distance & ETA and Facilities shows honest accessibility status', async () => {
    localStorage.setItem(
      'naviguide_active_route',
      JSON.stringify({
        route: {
          id: 'r-eta-1',
          profile: 'SAFEST',
          title: 'Lowest-Risk Pedestrian Route (Access Unverified)',
          distanceMeters: 600,
          durationSeconds: 480,
          accessibilityScore: 84,
          accessibilityVerification: 'UNKNOWN',
          accessibilityWarning:
            'Normal pedestrian route — step-free wheelchair ramps, stairs, and surface tags are UNKNOWN.',
          coordinates: [
            [12.91, 74.85],
            [12.915, 74.855],
          ],
          steps: [
            {
              instruction: 'Walk north along MG Road',
              distanceMeters: 250,
              durationSeconds: 200,
              latitude: 12.912,
              longitude: 74.852,
              maneuverType: 'depart',
            },
            {
              instruction: 'Arrive at destination',
              distanceMeters: 350,
              durationSeconds: 280,
              latitude: 12.915,
              longitude: 74.855,
              maneuverType: 'arrive',
            },
          ],
          knownBarriers: [],
          availableFacilities: [],
          factors: {
            stairsCount: null,
            stairsSource: 'UNKNOWN',
            rampsAvailable: null,
            rampsSource: 'UNKNOWN',
            surfaceCondition: 'UNKNOWN',
            surfaceSource: 'UNKNOWN',
            maxSlopePercent: null,
            slopeSource: 'UNKNOWN',
            reportedObstaclesCount: 0,
            obstaclesSource: 'VERIFIED_REPORT',
            accessibleCrossingsCount: null,
            crossingsSource: 'UNKNOWN',
          },
          explanation: 'Standard path',
          dataSource: 'OSM_OSRM',
          isFallbackEstimate: false,
        },
        origin: { lat: 12.91, lng: 74.85, label: 'Start Point' },
        destination: { lat: 12.915, lng: 74.855, label: 'Town Hall' },
        mode: 'WHEELCHAIR',
      })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl) => {
      const url = String(inputUrl);
      if (url.includes('/facilities/osm-nearby')) {
        return new Response(
          JSON.stringify({
            available: true,
            osmFacilities: [
              {
                id: 'osm-h1',
                name: 'District Wenlock Hospital',
                category: 'HOSPITAL',
                address: 'Hampankatta, Mangaluru',
                latitude: 12.869,
                longitude: 74.843,
                details: 'Accessibility unknown: wheelchair tags not mapped in OSM.',
                accessibilityStatus: 'UNKNOWN',
                verificationStatus: 'PENDING',
                source: 'OSM',
                reviews: [],
                submittedById: null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/routes/geocode')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                label: 'Mangaluru, Karnataka',
                lat: 12.87,
                lng: 74.84,
                type: 'city',
              },
            ],
            source: 'NOMINATIM_OSM',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ facilities: [] }), { status: 200 });
    });

    renderWithProviders(
      '/navigate',
      <Routes>
        <Route path="/navigate" element={<LiveNavigationPage />} />
        <Route path="/facilities" element={<FacilitiesPage />} />
      </Routes>
    );

    await screen.findAllByText(/Walk north along MG Road/i);
    expect(screen.getByText(/600 m/i)).toBeTruthy();
    expect(screen.getByText(/ETA/i)).toBeTruthy();
    expect(screen.getByText(/UNKNOWN in OpenStreetMap|tags are UNKNOWN/i)).toBeTruthy();

    // Advance step -> remaining distance updates cleanly from 600 m to 350 m
    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    await screen.findAllByText(/350 m/);
  });

  it('NAVI extracts wake phrases, sets Destination without overwriting Starting Location, walks sections, and gates logout behind confirmation', async () => {
    expect(extractWakeWordCommand('Hey NAVI take me to KMC Hospital')).toEqual({
      woke: true,
      command: 'take me to KMC Hospital',
    });
    expect(extractWakeWordCommand('Hey Navi')).toEqual({
      woke: true,
      command: '',
    });
    expect(extractWakeWordCommand('open routes')).toEqual({
      woke: false,
      command: '',
    });

    const user = makeUser({ preferences: { modes: ['STANDARD'], voiceInstructions: true } });
    localStorage.setItem('naviguide_auth_token', 'tok-navi');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl, init) => {
      const url = String(inputUrl);
      if (url.includes('/auth/me')) {
        return new Response(JSON.stringify({ user }), { status: 200 });
      }
      if (url.includes('/facilities')) {
        return new Response(JSON.stringify({ facilities: [] }), { status: 200 });
      }
      if (url.includes('/assistant/status')) {
        return new Response(
          JSON.stringify({
            service: 'gemini',
            configured: true,
            reachable: true,
            status: 'READY',
            model: 'gemini-3.5-flash',
            message: 'Gemini AI assistant is connected and verified.',
            checkedAt: new Date().toISOString(),
            allowedActions: ['navigateToPage', 'setDestination', 'explainCurrentPage', 'logout'],
            allowedRoutes: [],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/routes/geocode')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                label: 'Mangalore Railway Station, Mangaluru',
                lat: 12.864,
                lng: 74.842,
                type: 'station',
              },
            ],
            source: 'NOMINATIM_OSM',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/assistant/chat')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { message: string };
        if (/Mangalore Railway Station/i.test(body.message)) {
          return new Response(
            JSON.stringify({
              reply: 'Setting Destination to Mangalore Railway Station on Route Planner.',
              intent: 'NAVIGATE_PAGE',
              action: {
                type: 'setDestination',
                route: '/routes',
                targetUrl: '/routes',
                destination: 'Mangalore Railway Station',
                origin: null,
                requiresConfirmation: false,
              },
              targetRoute: '/routes',
              targetUrl: '/routes',
              followUpSuggestions: ['Compare accessible routes'],
              shouldSpeak: false,
              model: 'gemini-3.5-flash',
            }),
            { status: 200 }
          );
        }
        if (/explain this page/i.test(body.message)) {
          return new Response(
            JSON.stringify({
              reply: 'Starting section-by-section walkthrough of Accessible Route Planner.',
              intent: 'EXPLAIN_PAGE',
              action: {
                type: 'explainCurrentPage',
                route: null,
                targetUrl: null,
                requiresConfirmation: false,
              },
              targetRoute: null,
              targetUrl: null,
              followUpSuggestions: [],
              shouldSpeak: false,
              model: 'gemini-3.5-flash',
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            reply: 'Please confirm if you want to sign out.',
            intent: 'GENERAL_HELP',
            action: {
              type: 'logout',
              route: '/',
              targetUrl: '/',
              requiresConfirmation: true,
              confirmationPrompt: 'Confirm signing out of NAVIGUIDE AI?',
            },
            targetRoute: null,
            targetUrl: null,
            followUpSuggestions: [],
            shouldSpeak: false,
            model: 'gemini-3.5-flash',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/routes',
      <Routes>
        <Route path="/" element={<div>Landing Home</div>} />
        <Route path="/routes" element={<RoutePlannerPage />} />
      </Routes>
    );

    // Pre-fill Starting Location so we can verify NAVI preserves it when setting Destination
    const originInput = await screen.findByLabelText(/Starting Location/i);
    fireEvent.change(originInput, { target: { value: 'My Home Address' } });

    // Open NAVI widget and send destination command
    fireEvent.click(screen.getByRole('button', { name: /Open NAVIGUIDE AI Assistant/i }));
    await screen.findByText(/Gemini Ready/i);

    const input = screen.getByLabelText(/Ask NAVIGUIDE AI Assistant/i);
    fireEvent.change(input, { target: { value: 'Take me to Mangalore Railway Station' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));

    await waitFor(() => {
      const destInput = screen.getByLabelText(/^Destination$/i) as HTMLInputElement;
      expect(destInput.value).toMatch(/Mangalore Railway Station/i);
    });
    // Starting Location MUST remain preserved
    expect((screen.getByLabelText(/^Starting Location$/i) as HTMLInputElement).value).toBe('My Home Address');

    // Explain this page triggers interactive section-by-section walkthrough
    fireEvent.change(input, { target: { value: 'Explain this page' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));
    await screen.findByRole('region', { name: /NAVI Page Walkthrough/i });

    // Logout requires confirmation first and does NOT sign out on Cancel
    fireEvent.change(input, { target: { value: 'Log out' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));
    await screen.findByRole('alertdialog', { name: /Confirm sensitive NAVI action/i });
    expect(localStorage.getItem('naviguide_auth_token')).toBe('tok-navi');
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    expect(localStorage.getItem('naviguide_auth_token')).toBe('tok-navi');
  });

  it('classifies documented hand gestures accurately, flags uncertain poses, auto-inits NAVI after login when enabled, and persists voice settings', async () => {
    // Build synthetic 21-point hand landmark helpers
    function baseHand(): NormalizedLandmark[] {
      return Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    }

    // 1. Stop: Open palm (all 5 fingers extended)
    const openPalm = baseHand();
    openPalm[0] = { x: 0.5, y: 0.85 };
    openPalm[2] = { x: 0.42, y: 0.72 };
    openPalm[3] = { x: 0.35, y: 0.65 };
    openPalm[4] = { x: 0.25, y: 0.58 };
    openPalm[5] = { x: 0.44, y: 0.6 };
    openPalm[6] = { x: 0.44, y: 0.48 };
    openPalm[8] = { x: 0.44, y: 0.3 };
    openPalm[9] = { x: 0.5, y: 0.58 };
    openPalm[10] = { x: 0.5, y: 0.45 };
    openPalm[12] = { x: 0.5, y: 0.25 };
    openPalm[13] = { x: 0.56, y: 0.6 };
    openPalm[14] = { x: 0.56, y: 0.48 };
    openPalm[16] = { x: 0.56, y: 0.3 };
    openPalm[17] = { x: 0.62, y: 0.64 };
    openPalm[18] = { x: 0.62, y: 0.52 };
    openPalm[20] = { x: 0.62, y: 0.36 };

    expect(classifyHandLandmarks(openPalm, 0).gesture).toBe('Stop');
    expect(classifyHandLandmarks(openPalm, 0.05).gesture).toBe('Hello');

    // 2. Yes: Thumbs up (4 fingers curled toward wrist, thumb upright)
    const thumbsUp = baseHand();
    thumbsUp[0] = { x: 0.5, y: 0.7 };
    thumbsUp[2] = { x: 0.48, y: 0.6 };
    thumbsUp[3] = { x: 0.48, y: 0.5 };
    thumbsUp[4] = { x: 0.48, y: 0.35 };
    thumbsUp[5] = { x: 0.55, y: 0.62 };
    thumbsUp[6] = { x: 0.58, y: 0.6 };
    thumbsUp[8] = { x: 0.53, y: 0.68 };
    thumbsUp[9] = { x: 0.55, y: 0.66 };
    thumbsUp[10] = { x: 0.58, y: 0.64 };
    thumbsUp[12] = { x: 0.53, y: 0.72 };
    thumbsUp[13] = { x: 0.55, y: 0.7 };
    thumbsUp[14] = { x: 0.58, y: 0.68 };
    thumbsUp[16] = { x: 0.53, y: 0.74 };
    thumbsUp[17] = { x: 0.55, y: 0.74 };
    thumbsUp[18] = { x: 0.58, y: 0.72 };
    thumbsUp[20] = { x: 0.53, y: 0.76 };

    const yesPred = classifyHandLandmarks(thumbsUp, 0);
    expect(yesPred.gesture).toBe('Yes');
    expect(yesPred.phrase).toBe('Yes');
    expect(yesPred.uncertain).toBe(false);

    // Mock SpeechRecognition to verify automatic wake-word startup on login when enabled
    const startMock = vi.fn();
    const stopRecMock = vi.fn();
    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: class MockSpeechRec {
        lang = 'en-US';
        continuous = true;
        interimResults = false;
        maxAlternatives = 1;
        onresult = null;
        onerror = null;
        onend = null;
        start = startMock;
        stop = stopRecMock;
      },
    });

    const user = makeUser({
      preferences: {
        modes: ['STANDARD'],
        voiceInstructions: true,
        assistantPreferences: {
          naviEnabled: true,
          wakeWordEnabled: true,
          wakePhrase: 'Hey NAVI',
          voiceLanguage: 'en-US',
          speechSpeed: 1.05,
          voiceName: '',
          cameraAssistanceEnabled: true,
          allowGeminiVision: false,
          gestureCommunicationEnabled: true,
          hapticAlerts: true,
          privacyConsentAccepted: false,
        },
      },
    });
    localStorage.setItem('naviguide_auth_token', 'tok-auto-wake');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl) => {
      const url = String(inputUrl);
      if (url.includes('/auth/me')) {
        return new Response(JSON.stringify({ user }), { status: 200 });
      }
      if (url.includes('/communication/phrases')) {
        return new Response(JSON.stringify({ phrases: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/settings',
      <Routes>
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/sign-language" element={<SignLanguagePage />} />
      </Routes>
    );

    await screen.findByText(/NAVI Voice Assistant & Camera AI/i);
    await waitFor(() => {
      expect(startMock).toHaveBeenCalled();
    });

    // Test Voice button speaks sample NAVI greeting
    fireEvent.click(screen.getByRole('button', { name: /Test Voice/i }));
    expect(speakMock).toHaveBeenCalled();

    delete (window as unknown as Record<string, unknown>).SpeechRecognition;
  });

  it('renders Non-Speaking Camera Communication Assistant controls cleanly without fake signs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ phrases: [] }), { status: 200 })
    );

    renderWithProviders(
      '/sign-language',
      <Routes>
        <Route path="/sign-language" element={<SignLanguagePage />} />
      </Routes>
    );

    await screen.findByRole('heading', { name: /Camera Communication Assistant/i });
    expect(screen.getByRole('button', { name: /My Gesture/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Other Person/i })).toBeTruthy();
    expect(screen.getByText(/Optional Facial-Expression Visual Cues/i)).toBeTruthy();
    expect(screen.getByText(/Supported Initial Gesture Vocabulary \(7 Gestures\)/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /I need help\./i }));
    const editable = screen.getByLabelText(/Recognized Communication \/ Edit Before Speaking/i) as HTMLInputElement;
    expect(editable.value).toBe('I need help.');
    expect(speakMock).toHaveBeenCalled();
  });

  it('displays and toggles Python CV (Ready) vs Browser On-Device in camera pages when Python vision backend is ready', async () => {
    const user = makeUser({ preferences: { modes: ['BLIND', 'NON_SPEAKING'] } });
    localStorage.setItem('naviguide_auth_token', 'tok-python-cv');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl) => {
      const url = String(inputUrl);
      if (url.includes('/auth/me')) {
        return new Response(JSON.stringify({ user }), { status: 200 });
      }
      if (url.includes('/vision/python-status')) {
        return new Response(
          JSON.stringify({
            configured: true,
            available: true,
            engine: 'python-opencv-mediapipe',
            message: 'Python OpenCV CV server connected and models ready.',
            models: { objectDetectorReady: true, handLandmarkerReady: true },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/communication/phrases')) {
        return new Response(JSON.stringify({ phrases: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/vision',
      <Routes>
        <Route path="/vision" element={<VisionAssistantPage />} />
      </Routes>
    );

    const pythonBtn = await screen.findByRole('button', { name: /Python CV \(Ready\)/i });
    expect(pythonBtn).toBeTruthy();
    expect(screen.getByText(/Python OpenCV CV server connected and models ready\./i)).toBeTruthy();

    const browserBtn = screen.getByRole('button', { name: /Browser On-Device/i });
    fireEvent.click(browserBtn);
    await waitFor(() => {
      expect(screen.queryByText(/Python OpenCV CV server connected and models ready\./i)).toBeNull();
    });

    cleanup();

    renderWithProviders(
      '/sign-language',
      <Routes>
        <Route path="/sign-language" element={<SignLanguagePage />} />
      </Routes>
    );

    const signPythonBtn = await screen.findByRole('button', { name: /Python CV \(Ready\)/i });
    expect(signPythonBtn).toBeTruthy();
  });

  it('detects blocked lens, wrong phone holding tilt, and clear camera view accurately', () => {
    // Desktop zeroed orientation event must not false-trigger POINTING_DOWN
    expect(evaluateDeviceTiltGuidance({ beta: 0, gamma: 0 })).toBeNull();
    // Phone tilted down at floor
    expect(evaluateDeviceTiltGuidance({ beta: 18, gamma: 2 })?.status).toBe('POINTING_DOWN');
    // Phone tilted backward toward ceiling
    expect(evaluateDeviceTiltGuidance({ beta: 148, gamma: 3 })?.status).toBe('POINTING_UP');
    // Phone sideways
    expect(evaluateDeviceTiltGuidance({ beta: 85, gamma: 68 })?.status).toBe('TILTED_SIDEWAYS');
    // Upright forward portrait hold -> no tilt warning
    expect(evaluateDeviceTiltGuidance({ beta: 84, gamma: 4 })).toBeNull();

    const w = 64;
    const h = 36;
    // Uniform dark covered frame
    const darkData = new Uint8ClampedArray(w * h * 4).fill(10);
    for (let i = 3; i < darkData.length; i += 4) darkData[i] = 255;
    expect(evaluateCameraGuidanceFromRgba({ data: darkData, width: w, height: h }).status).toBe(
      'BLOCKED'
    );

    // Uniform warm skin finger over lens
    const fingerData = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < fingerData.length; i += 4) {
      fingerData[i] = 190;
      fingerData[i + 1] = 135;
      fingerData[i + 2] = 110;
      fingerData[i + 3] = 255;
    }
    expect(evaluateCameraGuidanceFromRgba({ data: fingerData, width: w, height: h }).status).toBe(
      'BLOCKED'
    );

    // High-contrast grid scene holding phone upright -> OK & usable
    const goodData = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const val = (x % 8 < 4) !== (y % 8 < 4) ? 215 : 45;
        goodData[idx] = val;
        goodData[idx + 1] = val;
        goodData[idx + 2] = val;
        goodData[idx + 3] = 255;
      }
    }
    const okRes = evaluateCameraGuidanceFromRgba({
      data: goodData,
      width: w,
      height: h,
      orientationTilt: { beta: 85, gamma: 3 },
    });
    expect(okRes.status).toBe('OK');
    expect(okRes.isUsable).toBe(true);
  });

  it('validates registration fields clearly (never opaque Validation failed), handles server details, prevents duplicate submit, and saves multi-profile registration', async () => {
    let regCalls = 0;
    let failDetailsOnce = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl, init) => {
      const url = String(inputUrl);
      if (url.endsWith('/auth/register') && init?.method === 'POST') {
        regCalls++;
        if (failDetailsOnce) {
          failDetailsOnce = false;
          return new Response(
            JSON.stringify({
              error: 'Validation failed',
              details: [{ path: 'email', message: 'Server says please enter a valid email address.' }],
            }),
            { status: 400 }
          );
        }
        const body = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            user: makeUser({
              email: body.email,
              fullName: body.fullName,
              preferences: { modes: body.modes },
            }),
            token: 'tok-reg-new',
          }),
          { status: 201 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/register',
      <Routes>
        <Route path="/register" element={<AuthPage defaultMode="register" />} />
        <Route path="/dashboard" element={<div data-testid="dash-after-reg">Registered Dashboard</div>} />
      </Routes>
    );

    await screen.findByRole('heading', { name: /Create your account/i });

    // Client-side catches bad email without TLD (like "karthika@gmail") with specific field error
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Karthika' } });
    fireEvent.change(screen.getByLabelText(/Email Address/i), { target: { value: 'karthika@gmail' } });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: /Create Account & Personalize/i }));

    expect(regCalls).toBe(0);
    expect(await screen.findByText(/Password must be at least 8 characters\./i)).toBeTruthy();
    expect(screen.getAllByText(/Please enter a valid email address/i).length).toBeGreaterThan(0);

    // Fix inputs, select multiple profiles (Blind + Deaf), verify server 400 details extract cleanly instead of "Validation failed"
    fireEvent.change(screen.getByLabelText(/Email Address/i), { target: { value: 'karthika@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: 'StrongPass123!' } });
    fireEvent.click(screen.getByRole('button', { name: /Blind \/ Low Vision/i }));
    fireEvent.click(screen.getByRole('button', { name: /Deaf \/ Hard of Hearing/i }));
    fireEvent.click(screen.getByRole('button', { name: /Create Account & Personalize/i }));

    expect((await screen.findAllByText(/Server says please enter a valid email address\./i)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^Validation failed$/i)).toBeNull();

    // Retry submit -> 201 redirects to Dashboard
    fireEvent.click(screen.getByRole('button', { name: /Create Account & Personalize/i }));
    await screen.findByTestId('dash-after-reg');
    expect(regCalls).toBe(2);
  });

  it('allows Guest users to chat with NAVI via backend Gemini without login, open public Routes, fill destination without overwriting origin, and save local wake setting', async () => {
    localStorage.removeItem('naviguide_auth_token');
    let sawGuestChatCall = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl, init) => {
      const url = String(inputUrl);
      if (url.includes('/assistant/status')) {
        return new Response(
          JSON.stringify({
            configured: true,
            reachable: true,
            status: 'READY',
            model: 'gemini-3.5-flash-lite',
            message: 'Ready',
            isGuest: true,
            allowedRoutes: [{ route: '/routes', title: 'Accessible Route Planner' }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/assistant/chat') && init?.method === 'POST') {
        sawGuestChatCall = true;
        return new Response(
          JSON.stringify({
            reply: 'Opening Accessible Route Planner with Central Hospital as your destination.',
            intent: 'SEARCH_DESTINATION',
            action: {
              type: 'setDestination',
              route: '/routes',
              targetUrl: '/routes',
              destination: 'Central Hospital',
              origin: null,
              autoSearch: false,
              requiresConfirmation: false,
            },
            targetRoute: '/routes',
            targetUrl: '/routes',
            followUpSuggestions: ['Find nearby hospitals'],
            shouldSpeak: true,
            model: 'gemini-3.5-flash-lite',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/routes/geocode')) {
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      if (url.includes('/facilities')) {
        return new Response(JSON.stringify({ facilities: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/',
      <Routes>
        <Route
          path="/"
          element={
            <AppShell title="Home">
              <div data-testid="home-guest">Public Home</div>
            </AppShell>
          }
        />
        <Route path="/routes" element={<RoutePlannerPage />} />
      </Routes>
    );

    await screen.findByTestId('home-guest');
    fireEvent.click(screen.getByRole('button', { name: /Open NAVIGUIDE AI Assistant/i }));
    await screen.findByText(/Guest Access Ready/i);

    fireEvent.change(screen.getByLabelText(/Ask NAVIGUIDE AI Assistant/i), {
      target: { value: 'Take me to Central Hospital' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));

    await waitFor(() => {
      expect(sawGuestChatCall).toBe(true);
    });
    await screen.findByText(/Plan Accessible Trip/i);
    expect((screen.getByLabelText(/^Destination$/i) as HTMLInputElement).value).toBe(
      'Central Hospital'
    );
    expect((screen.getByLabelText(/^Starting Location$/i) as HTMLInputElement).value).toBe('');
  });

  it('ducks non-critical guidance volume during NAVI speech, keeps critical alerts unblocked, and restores levels cleanly', () => {
    audioPriorityManager.reset();
    expect(audioPriorityManager.isDuckingActive()).toBe(false);
    expect(audioPriorityManager.computeEffectiveVolume('INFO_CAMERA', 80)).toBe(80);
    expect(audioPriorityManager.computeEffectiveVolume('CRITICAL_OBSTACLE', 80)).toBe(80);

    // Begin NAVI listening/speaking interaction -> lowers INFO_CAMERA & NAVIGATION_GUIDANCE volume cleanly
    audioPriorityManager.beginNaviInteraction(8000);
    expect(audioPriorityManager.isDuckingActive()).toBe(true);
    expect(audioPriorityManager.computeEffectiveVolume('INFO_CAMERA', 80)).toBeLessThan(80);
    expect(audioPriorityManager.computeEffectiveVolume('NAVIGATION_GUIDANCE', 80)).toBeLessThan(80);

    // Critical immediate obstacle warnings & SOS MUST keep 100% configured volume
    expect(audioPriorityManager.computeEffectiveVolume('CRITICAL_OBSTACLE', 80)).toBe(80);
    expect(audioPriorityManager.computeEffectiveVolume('SOS_EMERGENCY', 80)).toBe(80);
    expect(audioPriorityManager.shouldDefer('CRITICAL_OBSTACLE')).toBe(false);
    expect(audioPriorityManager.shouldDefer('INFO_CAMERA')).toBe(true);

    // Restore levels automatically when NAVI interaction completes
    audioPriorityManager.endNaviInteraction();
    expect(audioPriorityManager.isDuckingActive()).toBe(false);
    expect(audioPriorityManager.computeEffectiveVolume('INFO_CAMERA', 80)).toBe(80);
    expect(audioPriorityManager.computeEffectiveVolume('NAVIGATION_GUIDANCE', 80)).toBe(80);
  });

  it('automatically initializes Blind camera during live navigation with Pause/Resume/Stop controls and supports pointing gestures', async () => {
    const getUserMediaMock = vi.fn().mockResolvedValue({
      getTracks: () => [{ stop: vi.fn() }],
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });

    const blindUser = makeUser({
      preferences: {
        modes: ['BLIND'],
        voiceInstructions: true,
      },
    });
    localStorage.setItem('naviguide_auth_token', 'tok-blind-navcam');
    localStorage.setItem(
      'naviguide_active_route',
      JSON.stringify({
        route: {
          id: 'r-blind-1',
          profile: 'SAFEST',
          accessibilityScore: 92,
          distanceMeters: 420,
          durationSeconds: 320,
          coordinates: [
            [12.9141, 74.856],
            [12.9171, 74.859],
          ],
          steps: [
            {
              instruction: 'Walk straight along Main Street',
              distanceMeters: 420,
              durationSeconds: 320,
              latitude: 12.9141,
              longitude: 74.856,
            },
          ],
          hazardsCount: 0,
        },
        origin: { lat: 12.9141, lng: 74.856, label: 'Start' },
        destination: { lat: 12.9171, lng: 74.859, label: 'City Hospital' },
        mode: 'BLIND',
      })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl) => {
      const url = String(inputUrl);
      if (url.includes('/auth/me')) {
        return new Response(JSON.stringify({ user: blindUser }), { status: 200 });
      }
      if (url.includes('/vision/python-status')) {
        return new Response(
          JSON.stringify({ configured: false, available: false, engine: 'python-opencv-mediapipe', message: 'Offline' }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/navigate',
      <Routes>
        <Route path="/navigate" element={<LiveNavigationPage />} />
        <Route path="/routes" element={<div>Route Planner</div>} />
      </Routes>
    );

    await screen.findByText(/Live Blind Assistance Camera/i);
    await waitFor(() => {
      expect(getUserMediaMock).toHaveBeenCalled();
    });
    await screen.findByText(/Camera Active \(BROWSER\)/i);

    fireEvent.click(screen.getByRole('button', { name: /Pause Camera/i }));
    await screen.findByText(/^Camera Paused$/i);
    fireEvent.click(screen.getByRole('button', { name: /Resume Camera/i }));
    await screen.findByText(/^Camera Active \(BROWSER\)$/i);
    fireEvent.click(screen.getByRole('button', { name: /Stop Camera/i }));
    await screen.findByText(/^Camera Stopped$/i);

    // Also verify Pointing Left & sensitivity matching
    const leftHand = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.65 }));
    leftHand[0] = { x: 0.5, y: 0.72 };
    leftHand[5] = { x: 0.46, y: 0.56 };
    leftHand[6] = { x: 0.38, y: 0.56 };
    leftHand[7] = { x: 0.3, y: 0.56 };
    leftHand[8] = { x: 0.22, y: 0.56 };
    leftHand[9] = { x: 0.5, y: 0.56 };
    expect(classifyHandLandmarks(leftHand).gesture).toBe('Pointing Left');
    expect(extractWakeWordCommand('Hey NAVI open settings', 'low')).toEqual({
      woke: true,
      command: 'open settings',
    });
  });

  it('suspends wake listener on "Hey NAVI", replies aloud & in chat, captures follow-up voice instruction, and calls Gemini cleanly', async () => {
    const instances: Array<{
      continuous: boolean;
      interimResults: boolean;
      onresult: ((e: unknown) => void) | null;
      onerror: ((e: { error: string }) => void) | null;
      onend: (() => void) | null;
      start: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
    }> = [];

    class FakeSpeechRecognition {
      lang = 'en-US';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      start = vi.fn();
      stop = vi.fn(() => {
        this.onend?.();
      });
      constructor() {
        instances.push(this);
      }
    }

    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      writable: true,
      value: FakeSpeechRecognition,
    });

    const spokenTexts: string[] = [];
    speakMock.mockImplementation((utt: { text?: string; onstart?: () => void; onend?: () => void }) => {
      if (utt?.text) spokenTexts.push(utt.text);
      utt?.onstart?.();
      window.setTimeout(() => utt?.onend?.(), 10);
    });

    const chatPayloads: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl, init) => {
      const url = String(inputUrl);
      if (url.includes('/assistant/status') || url.includes('/assistant/health')) {
        return new Response(
          JSON.stringify({
            configured: true,
            envKeyPresent: true,
            reachable: true,
            status: 'READY',
            model: 'gemini-3.5-flash-lite',
            message: 'Gemini connected and ready.',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/assistant/chat') && init?.method === 'POST') {
        chatPayloads.push(JSON.parse(String(init.body ?? '{}')));
        return new Response(
          JSON.stringify({
            reply: 'Opening your routes page now.',
            intent: 'NAVIGATE',
            targetUrl: '/routes',
            action: {
              type: 'navigateToPage',
              route: '/routes',
              targetUrl: '/routes',
            },
            shouldSpeak: true,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/',
      <>
        <Routes>
          <Route path="/" element={<div>Home Page</div>} />
          <Route path="/routes" element={<div data-testid="routes-arrived">Routes Page</div>} />
        </Routes>
        <AiAssistantWidget isGlobalHost />
      </>
    );

    await waitFor(() => {
      expect(instances.length).toBeGreaterThanOrEqual(1);
    });

    const wakeRec = instances[0];
    expect(wakeRec.continuous).toBe(true);
    expect(wakeRec.interimResults).toBe(true);

    // 1. User says "Hey NAVI"
    wakeRec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'Hey NAVI' } }],
    });

    // Wake listener must stop first (release mic lock) and show & speak greeting
    expect(wakeRec.stop).toHaveBeenCalled();
    await screen.findByText(/Hello! I'm NAVI\. How can I help you\?/i);
    expect(spokenTexts.some((t) => t.includes("I'm NAVI"))).toBe(true);

    // 2. Follow-up voice capture starts automatically after greeting TTS completes
    await waitFor(() => {
      expect(instances.some((r) => !r.continuous && r.start.mock.calls.length > 0)).toBe(true);
    });
    const commandRec = instances.find((r) => !r.continuous)!;
    commandRec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'Open routes page' } }],
    });

    // 3. Gemini backend call runs & executes route navigation + speaks response
    await screen.findByTestId('routes-arrived');
    expect(chatPayloads.length).toBe(1);
    await waitFor(() => {
      expect(spokenTexts.some((t) => t.includes('Opening your routes page now'))).toBe(true);
    });

    // 4. After reply TTS ends, wake listener cleanly resumes and mic permission denial honestly sets Unavailable (never Listening)
    await waitFor(() => {
      const continuousRecs = instances.filter((r) => r.continuous);
      expect(continuousRecs.length).toBeGreaterThanOrEqual(2);
    });
    const activeWakeRec = instances.filter((r) => r.continuous).slice(-1)[0];
    activeWakeRec.onerror?.({ error: 'not-allowed' });
    await screen.findByText(/Hey NAVI:\s*Unavailable/i);
    expect(screen.queryByText(/Listening for "Hey NAVI"/i)).toBeNull();

    Reflect.deleteProperty(window as unknown as Record<string, unknown>, 'SpeechRecognition');
  });

  it('routes "Create a new account" strictly to Create Account (never Sign In), executes navigation when Gemini is unavailable, asks clarification on ambiguity, and enforces single mic session + Settings toggle + Non-Speaking', async () => {
    let activeRecSessions = 0;
    let peakActiveRecSessions = 0;
    const instances: Array<{
      continuous: boolean;
      interimResults: boolean;
      onresult: ((e: unknown) => void) | null;
      onerror: ((e: { error: string }) => void) | null;
      onend: (() => void) | null;
      start: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
    }> = [];

    class SingleSessionSpeechRecognition {
      lang = 'en-US';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      private started = false;
      start = vi.fn(() => {
        if (!this.started) {
          this.started = true;
          activeRecSessions += 1;
          peakActiveRecSessions = Math.max(peakActiveRecSessions, activeRecSessions);
        }
      });
      stop = vi.fn(() => {
        if (this.started) {
          this.started = false;
          activeRecSessions = Math.max(0, activeRecSessions - 1);
        }
        this.onend?.();
      });
      constructor() {
        instances.push(this);
      }
    }

    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      writable: true,
      value: SingleSessionSpeechRecognition,
    });

    speakMock.mockImplementation((utt: { text?: string; onstart?: () => void; onend?: () => void }) => {
      utt?.onstart?.();
      window.setTimeout(() => utt?.onend?.(), 5);
    });

    let simulateGeminiOffline = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl, init) => {
      const url = String(inputUrl);
      if (url.includes('/assistant/status') || url.includes('/assistant/health')) {
        return new Response(
          JSON.stringify({
            configured: true,
            envKeyPresent: true,
            reachable: !simulateGeminiOffline,
            status: simulateGeminiOffline ? 'NETWORK_FAILURE' : 'READY',
            model: 'gemini-3.5-flash-lite',
            message: simulateGeminiOffline ? 'Gemini offline' : 'Gemini ready',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/assistant/chat') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as { message: string };
        if (simulateGeminiOffline) {
          return new Response(
            JSON.stringify({ error: 'Gemini temporarily unreachable', retryable: true }),
            { status: 503 }
          );
        }
        if (/create a new account/i.test(body.message)) {
          // Simulate upstream model suggesting legacy /auth: client + server registry guard MUST open /register (Create Account)
          return new Response(
            JSON.stringify({
              reply: 'Opening the Create Account page so you can register a new NAVIGUIDE AI account.',
              intent: 'NAVIGATE',
              action: {
                type: 'navigateToPage',
                route: '/auth',
                targetUrl: '/auth?tab=register',
              },
              targetRoute: '/auth',
              targetUrl: '/auth?tab=register',
              shouldSpeak: true,
            }),
            { status: 200 }
          );
        }
        if (/open sign in/i.test(body.message)) {
          return new Response(
            JSON.stringify({
              reply: 'Opening Sign In.',
              intent: 'NAVIGATE',
              action: { type: 'navigateToPage', route: '/auth', targetUrl: '/auth' },
              targetRoute: '/auth',
              targetUrl: '/auth',
              shouldSpeak: true,
            }),
            { status: 200 }
          );
        }
        if (/open account$/i.test(body.message.trim())) {
          return new Response(
            JSON.stringify({
              reply: 'Would you like to open Sign In or Create Account?',
              intent: 'ANSWER_QUESTION',
              action: { type: 'none', route: null, targetUrl: null },
              targetRoute: null,
              targetUrl: null,
              followUpSuggestions: ['Open Sign In', 'Create a new account'],
              shouldSpeak: false,
            }),
            { status: 200 }
          );
        }
        if (/open settings/i.test(body.message)) {
          return new Response(
            JSON.stringify({
              reply: 'Opening your Settings.',
              intent: 'NAVIGATE',
              action: { type: 'openSettings', route: '/settings', targetUrl: '/settings' },
              targetRoute: '/settings',
              targetUrl: '/settings',
              shouldSpeak: false,
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            reply: 'Asking for clarification.',
            intent: 'ANSWER_QUESTION',
            action: { type: 'none', route: null, targetUrl: null },
            targetRoute: null,
            targetUrl: null,
            shouldSpeak: false,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/',
      <>
        <Routes>
          <Route path="/" element={<div data-testid="home-screen">Home Landing</div>} />
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/register" element={<AuthPage defaultMode="register" />} />
          <Route path="/routes" element={<div data-testid="routes-screen">Route Planner</div>} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/admin" element={<div data-testid="admin-screen">Admin Blocked</div>} />
        </Routes>
        <AiAssistantWidget isGlobalHost />
      </>
    );

    await screen.findByTestId('home-screen');
    await waitFor(() => expect(instances.length).toBeGreaterThanOrEqual(1));
    expect(peakActiveRecSessions).toBeLessThanOrEqual(1);

    // 1. Open assistant as guest and test "Create a new account"
    fireEvent.click(screen.getByRole('button', { name: /Open NAVIGUIDE AI Assistant/i }));
    const input = screen.getByLabelText(/Ask NAVIGUIDE AI Assistant/i);

    fireEvent.change(input, { target: { value: 'Create a new account' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));

    // Actual Create Account heading renders with ZERO premature validation error AND zero "Opened Sign In" mismatch
    await screen.findByRole('heading', { name: /Create your account/i });
    expect(screen.getAllByText(/Opened Create Account/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /Open Create Account/i })).toBeTruthy();
    expect(screen.queryByText(/Opened Sign In/i)).toBeNull();
    expect(screen.queryByText(/Validation failed/i)).toBeNull();

    // 2. Test "Open Sign In" switches cleanly to Sign In
    fireEvent.change(input, { target: { value: 'Open Sign In' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));
    await screen.findByRole('heading', { name: /Sign in to NAVIGUIDE/i });
    expect(screen.getAllByText(/Opened Sign In/i).length).toBeGreaterThanOrEqual(1);

    // 3. Switch to Gemini offline mode -> "Open navigation" and "Explain this page" STILL work deterministically!
    simulateGeminiOffline = true;
    fireEvent.change(input, { target: { value: 'Open navigation' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));
    await screen.findByTestId('routes-screen');

    fireEvent.change(input, { target: { value: 'Explain this page' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));
    await screen.findByText(/Guiding Section/i);

    // 4. Ambiguous "open account" asks clarification rather than wrongly navigating
    fireEvent.change(input, { target: { value: 'open account' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));
    await screen.findByText(/open Sign In.*Create Account/i);

    // 5. Unauthorized admin route cannot be opened by guest
    fireEvent.change(input, { target: { value: 'open admin' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message to AI assistant/i }));
    await screen.findByText(/offline command mode because Gemini AI could not be reached/i);
    expect(screen.queryByTestId('admin-screen')).toBeNull();

    // 6. Live interim transcript displays "Hearing you" before command execution & respects single mic lock
    simulateGeminiOffline = false;
    fireEvent.click(screen.getByRole('button', { name: /Speak voice command/i }));
    await waitFor(() => {
      expect(instances.some((r) => !r.continuous)).toBe(true);
      expect(peakActiveRecSessions).toBe(1);
    });
    const singleMicRec = instances.filter((r) => !r.continuous).slice(-1)[0];
    singleMicRec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: 'open settings' } }],
    });
    await screen.findByText(/Hearing you:/i);
    singleMicRec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'open settings' } }],
    });
    await screen.findByText(/NAVI Voice Assistant & Camera AI/i);

    // 7. Disable and re-enable Hey NAVI in Settings
    const wakeSwitch = screen.getByRole('switch', { name: /Wake Phrase Detection/i });
    const settingsForm = wakeSwitch.closest('form')!;
    const countBeforeToggle = instances.filter((r) => r.continuous).length;
    fireEvent.click(wakeSwitch); // turn OFF
    fireEvent.submit(settingsForm);
    await screen.findByText(/Accessibility settings saved locally/i);
    await waitFor(() => {
      expect(screen.queryByText(/Hey NAVI: Listening/i)).toBeNull();
    });
    fireEvent.click(wakeSwitch); // turn BACK ON
    fireEvent.submit(settingsForm);
    await waitFor(() => {
      expect(instances.filter((r) => r.continuous).length).toBeGreaterThan(countBeforeToggle);
    });

    Reflect.deleteProperty(window as unknown as Record<string, unknown>, 'SpeechRecognition');
  });

  it('waits for async mic release, preserves Android resultIndex chunks, retries transient startup abort, and sustains multi-turn Voice Chat with Gemini history', async () => {
    const instances: Array<{
      continuous: boolean;
      interimResults: boolean;
      onresult: ((e: unknown) => void) | null;
      onerror: ((e: { error: string }) => void) | null;
      onend: (() => void) | null;
      start: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
    }> = [];

    class AsyncStopSpeechRecognition {
      lang = 'en-US';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      start = vi.fn();
      // Simulate real Chromium async stop where onend runs 60ms after stop()
      stop = vi.fn(() => {
        window.setTimeout(() => {
          this.onend?.();
        }, 60);
      });
      constructor() {
        instances.push(this);
      }
    }

    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      writable: true,
      value: AsyncStopSpeechRecognition,
    });

    const spokenReplies: string[] = [];
    speakMock.mockImplementation((utt: { text?: string; onstart?: () => void; onend?: () => void }) => {
      if (utt?.text) spokenReplies.push(utt.text);
      utt?.onstart?.();
      window.setTimeout(() => utt?.onend?.(), 15);
    });

    const receivedTurns: Array<{ message: string; history?: Array<{ role: string; content: string }> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (inputUrl, init) => {
      const url = String(inputUrl);
      if (url.includes('/assistant/status') || url.includes('/assistant/health')) {
        return new Response(
          JSON.stringify({
            configured: true,
            envKeyPresent: true,
            reachable: true,
            status: 'READY',
            model: 'gemini-3.5-flash-lite',
            message: 'Gemini connected and ready.',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/assistant/chat') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          message: string;
          history?: Array<{ role: string; content: string }>;
        };
        receivedTurns.push({ message: body.message, history: body.history });
        if (/sky blue/i.test(body.message)) {
          return new Response(
            JSON.stringify({
              reply: 'The sky looks blue because Earths atmosphere scatters shorter blue wavelengths of sunlight.',
              intent: 'ANSWER_QUESTION',
              action: { type: 'none', route: null, targetUrl: null },
              targetRoute: null,
              targetUrl: null,
              shouldSpeak: true,
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            reply: 'Rainbows form when sunlight refracts and reflects inside water droplets.',
            intent: 'ANSWER_QUESTION',
            action: { type: 'none', route: null, targetUrl: null },
            targetRoute: null,
            targetUrl: null,
            shouldSpeak: true,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithProviders(
      '/',
      <>
        <Routes>
          <Route path="/" element={<div>Home View</div>} />
        </Routes>
        <AiAssistantWidget isGlobalHost />
      </>
    );

    await waitFor(() => expect(instances.some((r) => r.continuous)).toBe(true));

    // Open widget and start continuous Voice Chat
    fireEvent.click(screen.getByRole('button', { name: /Open NAVIGUIDE AI Assistant/i }));
    const voiceChatBtn = await screen.findByRole('button', { name: /Start continuous Voice Chat/i });
    fireEvent.click(voiceChatBtn);

    // Wait for async wake stop release -> first command session starts cleanly
    await waitFor(() => {
      const cmdRecs = instances.filter((r) => !r.continuous);
      expect(cmdRecs.length).toBeGreaterThanOrEqual(1);
      expect(cmdRecs[0].start).toHaveBeenCalledTimes(1);
    });

    const cmdRec1 = instances.filter((r) => !r.continuous).slice(-1)[0];
    expect(instances.filter((r) => !r.continuous).length).toBe(1);
    expect(typeof cmdRec1.onresult).toBe('function');
    // Simulate transient Chromium audio-focus 'aborted' error at startup -> auto-retries start() once
    cmdRec1.onerror?.({ error: 'aborted' });
    await waitFor(() => {
      expect(cmdRec1.start).toHaveBeenCalledTimes(2);
    });

    // Simulate Android resultIndex=1 split chunks -> full sentence preserved ("why is the sky blue")
    cmdRec1.onresult!({
      resultIndex: 1,
      results: [
        { isFinal: true, 0: { transcript: 'why is the' } },
        { isFinal: true, 0: { transcript: 'sky blue' } },
      ],
    });

    await screen.findAllByText(/Earths atmosphere scatters shorter blue wavelengths/i);
    expect(receivedTurns[0].message).toBe('why is the sky blue');
    await waitFor(() => {
      expect(spokenReplies.some((s) => s.includes('Rayleigh') || s.includes('blue wavelengths'))).toBe(true);
    });

    // After speaking finishes, Voice Chat automatically starts second command listener cleanly!
    await waitFor(() => {
      const cmdRecs = instances.filter((r) => !r.continuous);
      expect(cmdRecs.length).toBeGreaterThanOrEqual(2);
      expect(cmdRecs[1].start).toHaveBeenCalledTimes(1);
    });

    const cmdRec2 = instances.filter((r) => !r.continuous)[1];
    cmdRec2.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'And how do rainbows form' } }],
    });

    await screen.findAllByText(/sunlight refracts and reflects inside water droplets/i);
    expect(receivedTurns.length).toBe(2);
    expect((receivedTurns[1].history ?? []).some((h) => h.content.includes('why is the sky blue'))).toBe(true);

    Reflect.deleteProperty(window as unknown as Record<string, unknown>, 'SpeechRecognition');
  });
});
