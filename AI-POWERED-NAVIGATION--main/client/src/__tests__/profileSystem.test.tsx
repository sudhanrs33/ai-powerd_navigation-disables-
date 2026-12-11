// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PublicUser, UserPreferences } from '../types';
import { AccessibilityProvider, DEFAULT_PREFERENCES } from '../contexts/AccessibilityContext';
import { AuthProvider } from '../contexts/AuthContext';
import { NetworkProvider } from '../contexts/NetworkContext';
import { OnboardingPage } from '../pages/OnboardingPage';
import { SettingsPage } from '../pages/SettingsPage';
import { AuthPage } from '../pages/AuthPage';
import { RoutePlannerPage } from '../pages/RoutePlannerPage';
import { AppShell } from '../components/layout/AppShell';

function makeUser(
  overrides?: Omit<Partial<PublicUser>, 'preferences'> & {
    preferences?: Partial<UserPreferences>;
  }
): PublicUser {
  const { preferences: prefOverrides, ...rest } = overrides ?? {};
  return {
    id: 'user-1',
    email: 'test@naviguide.ai',
    fullName: 'Maya Chen',
    role: 'USER',
    onboarded: true,
    createdAt: '2026-12-01T10:00:00.000Z',
    preferencesUpdatedAt: '2026-12-01T10:00:00.000Z',
    ...rest,
    preferences: {
      ...DEFAULT_PREFERENCES,
      ...prefOverrides,
    },
  };
}

function renderAppRoutes(
  initialRoute: string,
  children: React.ReactNode
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AccessibilityProvider>
        <AuthProvider>
          <NetworkProvider>
            <MemoryRouter initialEntries={[initialRoute]}>
              {children}
            </MemoryRouter>
          </NetworkProvider>
        </AuthProvider>
      </AccessibilityProvider>
    </QueryClientProvider>
  );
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

beforeEach(() => {
  const memStorage = createMemoryStorage();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: memStorage,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: memStorage,
  });
  localStorage.clear();
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      cancel: vi.fn(),
      speak: vi.fn(),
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

describe('NAVIGUIDE AI Profile-Based Accessibility System (DOM Integration)', () => {
  it('supports single & multi-profile selection and skipping optional onboarding', async () => {
    let savedPayload: Record<string, unknown> | null = null;
    const initialUser = makeUser({ onboarded: false, preferences: { modes: ['STANDARD'], onboardingStatus: 'PENDING' } });
    localStorage.setItem('naviguide_auth_token', 'tok-123');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user: initialUser }), { status: 200 });
      }
      if (url.endsWith('/auth/preferences') && init?.method === 'PUT') {
        savedPayload = JSON.parse(String(init.body));
        const updatedUser = makeUser({
          onboarded: true,
          preferences: {
            ...initialUser.preferences,
            ...(savedPayload as Partial<UserPreferences>),
          },
        });
        return new Response(JSON.stringify({ user: updatedUser }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderAppRoutes(
      '/onboarding',
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/dashboard" element={<div data-testid="dashboard-screen">Dashboard</div>} />
      </Routes>
    );

    await screen.findByText(/Which accessibility experience would you like to use/i);

    // Multi-select Blind + Deaf
    const blindCard = screen.getByRole('button', { name: /BLIND \/ LOW VISION/i });
    const deafCard = screen.getByRole('button', { name: /DEAF \/ HARD OF HEARING/i });
    fireEvent.click(blindCard);
    fireEvent.click(deafCard);
    expect(blindCard.getAttribute('aria-pressed')).toBe('true');
    expect(deafCard.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
    await screen.findByText(/Blind \/ Low-Vision Preferences/i);
    expect(screen.getByText(/Deaf \/ Hard-of-Hearing Preferences/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Save & Open My Dashboard/i }));
    await screen.findByTestId('dashboard-screen');

    expect(savedPayload).toBeTruthy();
    expect((savedPayload as unknown as { modes: string[]; onboarded: boolean; onboardingStatus: string }).modes).toEqual(['BLIND', 'DEAF']);
    expect((savedPayload as unknown as { onboarded: boolean }).onboarded).toBe(true);
    expect((savedPayload as unknown as { onboardingStatus: string }).onboardingStatus).toBe('COMPLETED');
    expect(document.documentElement.getAttribute('data-experience')).toBe('combined');
  });

  it('allows skipping optional onboarding without forcing disability selection', async () => {
    let savedPayload: Record<string, unknown> | null = null;
    const freshUser = makeUser({ onboarded: false, preferences: { modes: ['STANDARD'], onboardingStatus: 'PENDING' } });
    localStorage.setItem('naviguide_auth_token', 'tok-skip');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user: freshUser }), { status: 200 });
      }
      if (url.endsWith('/auth/preferences') && init?.method === 'PUT') {
        savedPayload = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            user: makeUser({
              onboarded: true,
              preferences: { modes: ['STANDARD'], onboardingStatus: 'SKIPPED' },
            }),
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderAppRoutes(
      '/onboarding',
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/dashboard" element={<div data-testid="dashboard-screen">Standard Ready</div>} />
      </Routes>
    );

    await screen.findByText(/Which accessibility experience would you like to use/i);
    fireEvent.click(screen.getByRole('button', { name: /Skip for now/i }));
    await screen.findByTestId('dashboard-screen');

    expect((savedPayload as unknown as { modes: string[]; onboardingStatus: string }).modes).toEqual(['STANDARD']);
    expect((savedPayload as unknown as { onboardingStatus: string }).onboardingStatus).toBe('SKIPPED');
    expect(document.documentElement.getAttribute('data-experience')).toBe('standard');
  });

  it('loads saved preferences after login, hides unrelated profile tools, and persists on logout/re-login', async () => {
    const deafUser = makeUser({
      id: 'u-deaf',
      email: 'deaf@naviguide.ai',
      fullName: 'Deaf User',
      preferences: { modes: ['DEAF'], voiceInstructions: false, highContrast: true },
    });
    const blindUser = makeUser({
      id: 'u-blind',
      email: 'blind@naviguide.ai',
      fullName: 'Blind User',
      preferences: { modes: ['BLIND'], voiceInstructions: true, highContrast: false },
    });

    let currentLoginEmail = 'deaf@naviguide.ai';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) {
        const chosen = currentLoginEmail === 'deaf@naviguide.ai' ? deafUser : blindUser;
        return new Response(JSON.stringify({ user: chosen, token: `tok-${chosen.id}` }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderAppRoutes(
      '/auth',
      <Routes>
        <Route path="/" element={<AuthPage />} />
        <Route path="/auth" element={<AuthPage />} />
        <Route
          path="/dashboard"
          element={
            <AppShell title="Workspace">
              <div data-testid="shell-loaded">Ready</div>
            </AppShell>
          }
        />
      </Routes>
    );

    // Sign In page must NOT show profile selection or quick evaluation profile buttons
    expect(screen.queryByText(/Select Your Accessibility Profile/i)).toBeNull();
    expect(screen.queryByText(/Quick Evaluation Accounts/i)).toBeNull();

    // 1. Login as Deaf user
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'deaf@naviguide.ai' },
    });
    fireEvent.change(screen.getByLabelText(/^Password/i), {
      target: { value: 'DemoPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));

    await screen.findByTestId('shell-loaded');
    expect(document.documentElement.getAttribute('data-experience')).toBe('deaf');
    expect(document.documentElement.getAttribute('data-contrast')).toBe('high');
    // Deaf profile shows Sign Language Guide and hides Blind-only Read Page / AI Camera Alerts / Quick Speak
    expect(screen.getAllByText(/Sign Language Guide/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/AI Camera Alerts/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Read current page title/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Open quick communication card/i })).toBeNull();

    // 2. Logout clears preference attributes
    fireEvent.click(screen.getByRole('button', { name: /Sign out/i }));
    await screen.findByText(/Your personalized navigation experience awaits/i);
    expect(document.documentElement.getAttribute('data-experience')).toBe('standard');

    // 3. Log in as Blind user -> switches immediately to audio-first Blind UI without asking again
    currentLoginEmail = 'blind@naviguide.ai';
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'blind@naviguide.ai' },
    });
    fireEvent.change(screen.getByLabelText(/^Password/i), {
      target: { value: 'DemoPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));

    await screen.findByTestId('shell-loaded');
    expect(document.documentElement.getAttribute('data-experience')).toBe('blind');
    expect(screen.getAllByText(/AI Camera Alerts/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Read current page title/i })).toBeTruthy();
    expect(screen.queryByText(/Sign Language Guide/i)).toBeNull();
  });

  it('allows selecting Blind profile during Create Account, persists to DB, and restores after logout/login', async () => {
    let persistedUser: PublicUser | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/register') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as {
          email: string;
          fullName: string;
          modes?: UserPreferences['modes'];
          onboarded?: boolean;
          onboardingStatus?: UserPreferences['onboardingStatus'];
        };
        persistedUser = makeUser({
          id: 'reg-blind-1',
          email: body.email,
          fullName: body.fullName,
          onboarded: Boolean(body.onboarded),
          preferences: {
            modes: body.modes ?? ['STANDARD'],
            voiceInstructions: true,
            onboardingStatus: body.onboardingStatus ?? 'COMPLETED',
          },
        });
        return new Response(JSON.stringify({ user: persistedUser, token: 'tok-reg' }), {
          status: 201,
        });
      }
      if (url.endsWith('/auth/login') && init?.method === 'POST') {
        return new Response(JSON.stringify({ user: persistedUser, token: 'tok-login' }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderAppRoutes(
      '/auth',
      <Routes>
        <Route path="/" element={<AuthPage />} />
        <Route path="/auth" element={<AuthPage />} />
        <Route
          path="/dashboard"
          element={
            <AppShell title="Personalized Hub">
              <div data-testid="dash-ready">Dashboard Ready</div>
            </AppShell>
          }
        />
      </Routes>
    );

    // Switch to Create Account
    fireEvent.click(screen.getByRole('tab', { name: /Create Account/i }));
    await screen.findByText(/Select Your Accessibility Profile/i);
    // Verify ONLY the three required profiles exist on Create Account
    expect(screen.getByRole('button', { name: /Blind \/ Low Vision/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Deaf \/ Hard of Hearing/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Non-Speaking/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Wheelchair Accessible/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /General Mobility Assistance/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Other Accessibility Requirements/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Standard Navigation/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Visually Impaired/i })).toBeNull();

    fireEvent.change(screen.getByLabelText(/Full Name/i), {
      target: { value: 'Jordan Taylor' },
    });
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'jordan@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^Password/i), {
      target: { value: 'Password123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Blind \/ Low Vision/i }));
    fireEvent.click(screen.getByRole('button', { name: /Create Account & Personalize/i }));

    await screen.findByTestId('dash-ready');
    expect(persistedUser).toBeTruthy();
    expect(document.documentElement.getAttribute('data-experience')).toBe('blind');

    // Logout & sign back in -> Blind profile restores without another selector
    fireEvent.click(screen.getByRole('button', { name: /Sign out/i }));
    await screen.findByLabelText(/Email Address/i);
    expect(screen.queryByText(/Select Your Accessibility Profile/i)).toBeNull();

    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'jordan@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^Password/i), {
      target: { value: 'Password123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));

    await screen.findByTestId('dash-ready');
    expect(document.documentElement.getAttribute('data-experience')).toBe('blind');
  });

  it('updates preferences in Settings via Edit Preferences, Save Changes, Cancel and preserves valid config on backend failure', async () => {
    let dbUser = makeUser({
      preferences: { modes: ['DEAF'], voiceInstructions: false, highContrast: false },
    });
    let shouldFailSave = true;
    localStorage.setItem('naviguide_auth_token', 'tok-settings');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user: dbUser }), { status: 200 });
      }
      if (url.endsWith('/communication/phrases')) {
        return new Response(JSON.stringify({ phrases: [] }), { status: 200 });
      }
      if (url.endsWith('/auth/preferences') && init?.method === 'PUT') {
        if (shouldFailSave) {
          return new Response(JSON.stringify({ error: 'Database temporarily unavailable' }), {
            status: 503,
          });
        }
        const patch = JSON.parse(String(init.body)) as Partial<UserPreferences>;
        dbUser = makeUser({
          preferences: { ...dbUser.preferences, ...patch },
        });
        return new Response(JSON.stringify({ user: dbUser }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderAppRoutes(
      '/settings',
      <Routes>
        <Route path="/settings" element={<SettingsPage />} />
      </Routes>
    );

    await screen.findByText(/Accessibility Preferences/i);
    await waitFor(() =>
      expect(document.documentElement.getAttribute('data-experience')).toBe('deaf')
    );

    // Cancel discards draft changes without modifying active profile
    fireEvent.click(screen.getByRole('button', { name: /Edit Preferences/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Non-Speaking$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    expect(screen.queryByRole('button', { name: /^Non-Speaking$/i })).toBeNull();
    expect(document.documentElement.getAttribute('data-experience')).toBe('deaf');

    // Re-open Edit Preferences, select NON_SPEAKING alongside DEAF, save while backend fails
    fireEvent.click(screen.getByRole('button', { name: /Edit Preferences/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Non-Speaking$/i }));
    const saveBtn = screen.getByRole('button', { name: /Save Changes/i });
    fireEvent.click(saveBtn);

    await screen.findByText(/Database temporarily unavailable/i);
    expect(screen.queryByText(/Preferences saved to your account/i)).toBeNull();
    // Crucial check: previous valid configuration is preserved!
    expect(document.documentElement.getAttribute('data-experience')).toBe('deaf');
    expect(screen.queryByRole('button', { name: /Open quick communication card/i })).toBeNull();

    // Backend recovers -> user clicks Retry Save -> succeeds & immediately updates UI!
    shouldFailSave = false;
    fireEvent.click(screen.getByRole('button', { name: /Retry Save/i }));

    await screen.findByText(/Preferences saved to your account/i);
    await waitFor(() =>
      expect(document.documentElement.getAttribute('data-experience')).toBe('combined')
    );
    expect(screen.getByRole('button', { name: /Open quick communication card/i })).toBeTruthy();
  });

  it('removes duplicate mode selectors in RoutePlannerPage and plans routes to the exact entered destination', async () => {
    const blindUser = makeUser({
      preferences: { modes: ['BLIND'], voiceInstructions: true },
    });
    localStorage.setItem('naviguide_auth_token', 'tok-nav');

    const plannedPayloads: Array<{
      origin: { lat: number; lng: number; label: string };
      destination: { lat: number; lng: number; label: string };
      mode: string;
    }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user: blindUser }), { status: 200 });
      }
      if (url.endsWith('/facilities')) {
        return new Response(JSON.stringify({ facilities: [] }), { status: 200 });
      }
      if (url.endsWith('/reports')) {
        return new Response(JSON.stringify({ reports: [] }), { status: 200 });
      }
      if (url.includes('/routes/geocode')) {
        const q = decodeURIComponent(url.split('q=')[1] ?? '').toLowerCase();
        if (q.includes('city hall')) {
          return new Response(
            JSON.stringify({
              results: [{ label: 'City Hall, San Francisco', lat: 37.7792, lng: -122.4191, type: 'place' }],
              source: 'NOMINATIM_OSM',
            }),
            { status: 200 }
          );
        }
        if (q.includes('library')) {
          return new Response(
            JSON.stringify({
              results: [{ label: 'Civic Center Library', lat: 37.7785, lng: -122.4159, type: 'library' }],
              source: 'NOMINATIM_OSM',
            }),
            { status: 200 }
          );
        }
        if (q.includes('ferry')) {
          return new Response(
            JSON.stringify({
              results: [{ label: 'Ferry Building, Embarcadero', lat: 37.7955, lng: -122.3937, type: 'transit' }],
              source: 'NOMINATIM_OSM',
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ results: [], source: 'NOMINATIM_OSM' }), {
          status: 200,
        });
      }
      if (url.endsWith('/routes/plan') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        plannedPayloads.push(body);
        return new Response(
          JSON.stringify({
            routes: [
              {
                id: `route-${plannedPayloads.length}`,
                profile: 'SAFEST',
                title: `Route to ${body.destination.label}`,
                distanceMeters: 620,
                durationSeconds: 490,
                accessibilityScore: 94,
                coordinates: [
                  [body.origin.lat, body.origin.lng],
                  [body.destination.lat, body.destination.lng],
                ],
                steps: [
                  {
                    instruction: `Proceed to ${body.destination.label} for 620 meters.`,
                    distanceMeters: 620,
                    durationSeconds: 490,
                    latitude: body.destination.lat,
                    longitude: body.destination.lng,
                    maneuverType: 'arrive',
                  },
                ],
                knownBarriers: [],
                availableFacilities: [],
                factors: {
                  stairsCount: 0,
                  stairsSource: 'OSM_DATA',
                  rampsAvailable: 2,
                  rampsSource: 'OSM_DATA',
                  surfaceCondition: 'SMOOTH',
                  surfaceSource: 'OSM_DATA',
                  maxSlopePercent: 2,
                  slopeSource: 'OSM_DATA',
                  reportedObstaclesCount: 0,
                  obstaclesSource: 'VERIFIED_REPORT',
                  accessibleCrossingsCount: 3,
                  crossingsSource: 'OSM_DATA',
                },
                explanation: `Direct accessible route to ${body.destination.label}.`,
                dataSource: 'OSM_OSRM',
                isFallbackEstimate: false,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderAppRoutes(
      '/routes',
      <Routes>
        <Route path="/routes" element={<RoutePlannerPage />} />
      </Routes>
    );

    await screen.findByText(/Plan Accessible Trip/i);
    await waitFor(() =>
      expect(document.documentElement.getAttribute('data-experience')).toBe('blind')
    );

    // Must NOT contain duplicate Accessibility Mode or Accessibility Profile (Optional) selectors
    expect(screen.queryByLabelText(/Accessibility Mode/i)).toBeNull();
    expect(screen.queryByText(/Accessibility Profile \(Optional\)/i)).toBeNull();

    // Enter exact origin + exact destination 1 -> calculates exact route with saved BLIND profile
    fireEvent.change(screen.getByLabelText(/Starting Location/i), {
      target: { value: 'City Hall' },
    });
    fireEvent.change(screen.getByLabelText(/^Destination$/i), {
      target: { value: 'Civic Center Library' },
    });
    const planForm = screen
      .getByRole('button', { name: /Compare 3 Accessible Routes/i })
      .closest('form')!;
    fireEvent.submit(planForm);

    await screen.findByRole('heading', { name: /^Route to Civic Center Library$/i });
    expect(plannedPayloads[0].mode).toBe('BLIND');
    expect(plannedPayloads[0].destination.label).toBe('Civic Center Library');
    expect(plannedPayloads[0].destination.lat).toBeCloseTo(37.7785, 3);

    // Change destination to Ferry Building -> clears stale route & plans to exact new destination
    fireEvent.change(screen.getByLabelText(/^Destination$/i), {
      target: { value: 'Ferry Building' },
    });
    expect(
      screen.queryByRole('heading', { name: /^Route to Civic Center Library$/i })
    ).toBeNull();
    fireEvent.submit(planForm);

    await screen.findByRole('heading', { name: /^Route to Ferry Building, Embarcadero$/i });
    expect(plannedPayloads[1].destination.label).toBe('Ferry Building, Embarcadero');
    expect(plannedPayloads[1].destination.lat).toBeCloseTo(37.7955, 3);

    // Entering unfindable destination must show friendly error and NEVER substitute a hardcoded fallback
    fireEvent.change(screen.getByLabelText(/^Destination$/i), {
      target: { value: 'Nowhere Invalid Place 999' },
    });
    fireEvent.submit(planForm);
    await waitFor(() => {
      const alerts = screen.getAllByRole('alert');
      expect(alerts.some((el) => /could not be found/i.test(el.textContent ?? ''))).toBe(true);
    });
    expect(plannedPayloads.length).toBe(2);
  });
});
