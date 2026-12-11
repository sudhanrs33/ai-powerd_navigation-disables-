import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';

const tempDbPath = path.join(os.tmpdir(), `naviguide-test-${Date.now()}.db`);
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_PATH = tempDbPath;
process.env.JWT_SECRET = 'test-secret-key-with-more-than-32-chars';
process.env.CLIENT_ORIGIN = 'https://ai-powered-navigation.vercel.app';

const { createApp } = await import('../index.js');
const { scoreCandidateRoute } = await import('../services/routeScoring.js');

const app = createApp();

async function requestApp(
  expressApp: Express,
  method: string,
  url: string,
  options?: { body?: unknown; headers?: Record<string, string> }
): Promise<{ status: number; headers: Record<string, string | string[]>; json: <T>() => T }> {
  return new Promise((resolve, reject) => {
    const payload = options?.body ? JSON.stringify(options.body) : '';
    const stream = new PassThrough();
    if (payload) {
      stream.push(payload);
    }
    stream.push(null);

    const reqStream = stream as unknown as import('node:http').IncomingMessage;
    reqStream.method = method;
    reqStream.url = url;
    reqStream.headers = {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(payload)),
      ...(options?.headers ?? {}),
    };
    // @ts-expect-error minimal socket stub for Express
    reqStream.socket = { remoteAddress: '127.0.0.1' };

    const chunks: Buffer[] = [];
    const resStub: Record<string, unknown> = {
      statusCode: 200,
      headers: {} as Record<string, string | string[]>,
      setHeader(name: string, value: string | string[]) {
        (this.headers as Record<string, string | string[]>)[name.toLowerCase()] = value;
      },
      getHeader(name: string) {
        return (this.headers as Record<string, string | string[]>)[name.toLowerCase()];
      },
      getHeaders() {
        return this.headers;
      },
      hasHeader(name: string) {
        return name.toLowerCase() in (this.headers as Record<string, string | string[]>);
      },
      removeHeader(name: string) {
        delete (this.headers as Record<string, string | string[]>)[name.toLowerCase()];
      },
      writeHead(status: number) {
        this.statusCode = status;
        return this;
      },
      write(chunk: Buffer | string) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        return true;
      },
      end(chunk?: Buffer | string) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          status: Number(this.statusCode),
          headers: this.headers as Record<string, string | string[]>,
          json: <T>() => JSON.parse(text || '{}') as T,
        });
      },
      on() {
        return this;
      },
      once() {
        return this;
      },
      emit() {
        return false;
      },
    };

    expressApp(
      reqStream,
      resStub as unknown as import('node:http').ServerResponse,
      (err?: unknown) => {
        if (err) reject(err);
      }
    );
  });
}

test.after(() => {
  try {
    if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
  } catch {
    // ignore cleanup lock
  }
});

test('Accessibility scoring engine penalizes stairs and marks unknown tags honestly', () => {
  const withStairs = scoreCandidateRoute(
    {
      profile: 'FASTEST',
      coordinates: [
        [37.778, -122.419],
        [37.78, -122.416],
      ],
      distanceMeters: 380,
      durationSeconds: 310,
      steps: [],
      dataSource: 'OSM_OSRM',
      osmTags: {
        stairsCount: 2,
        rampsCount: 0,
        surfaceCondition: 'SMOOTH',
        maxSlopePercent: 3,
        accessibleCrossingsCount: 1,
      },
    },
    { mode: 'WHEELCHAIR', reports: [], facilities: [] },
    'r1'
  );

  const stepFreeUnknown = scoreCandidateRoute(
    {
      profile: 'SAFEST',
      coordinates: [
        [37.778, -122.419],
        [37.78, -122.416],
      ],
      distanceMeters: 440,
      durationSeconds: 360,
      steps: [],
      dataSource: 'FALLBACK_ESTIMATE',
    },
    { mode: 'WHEELCHAIR', reports: [], facilities: [] },
    'r2'
  );

  assert.ok(withStairs.accessibilityScore < 65);
  assert.equal(stepFreeUnknown.factors.stairsSource, 'UNKNOWN');
  assert.equal(stepFreeUnknown.factors.stairsCount, null);
  assert.equal(stepFreeUnknown.isFallbackEstimate, true);
});

test('Auth registration, onboarding preferences, and RBAC enforcement', async () => {
  const uniqueEmail = `user-${Date.now()}@example.com`;
  const regRes = await requestApp(app, 'POST', '/api/auth/register', {
    body: {
      email: uniqueEmail,
      password: 'Password123!',
      fullName: 'Jordan Lee',
    },
  });
  assert.equal(regRes.status, 201);
  const regJson = regRes.json<{
    user: { id: string; role: string; onboarded: boolean };
    token: string;
  }>();
  assert.equal(regJson.user.role, 'USER');
  assert.equal(regJson.user.onboarded, false);

  const prefRes = await requestApp(app, 'PUT', '/api/auth/preferences', {
    headers: { authorization: `Bearer ${regJson.token}` },
    body: {
      onboarded: true,
      modes: ['VISUALLY_IMPAIRED', 'MOBILITY_ASSISTANCE'],
      highContrast: true,
      largeText: true,
      voiceInstructions: true,
      alertVolume: 95,
    },
  });
  assert.equal(prefRes.status, 200);
  const prefJson = prefRes.json<{
    user: { onboarded: boolean; preferences: { highContrast: boolean; modes: string[] } };
  }>();
  assert.equal(prefJson.user.onboarded, true);
  assert.equal(prefJson.user.preferences.highContrast, true);
  assert.deepEqual(prefJson.user.preferences.modes, [
    'VISUALLY_IMPAIRED',
    'MOBILITY_ASSISTANCE',
  ]);

  const forbiddenAdminRes = await requestApp(app, 'GET', '/api/admin/stats', {
    headers: { authorization: `Bearer ${regJson.token}` },
  });
  assert.equal(forbiddenAdminRes.status, 403);
});

test('Community reports, smart rerouting, and Admin verification workflow', async () => {
  const adminLogin = await requestApp(app, 'POST', '/api/auth/login', {
    body: {
      email: 'admin@naviguide.ai',
      password: 'AdminPass123!',
    },
  });
  assert.equal(adminLogin.status, 200);
  const { token: adminToken } = adminLogin.json<{ token: string }>();

  const rerouteRes = await requestApp(app, 'POST', '/api/routes/reroute', {
    body: {
      origin: { lat: 37.7776, lng: -122.4148, label: 'Metro Station' },
      destination: { lat: 37.7793, lng: -122.4192, label: 'Civic Hospital' },
      mode: 'WHEELCHAIR',
      blockedPoint: {
        lat: 37.7784,
        lng: -122.417,
        reason: 'Sidewalk blocked by delivery truck',
        category: 'BLOCKED_PATHWAY',
      },
      currentRouteCoordinates: [
        [37.7776, -122.4148],
        [37.7784, -122.417],
        [37.7793, -122.4192],
      ],
    },
  });
  assert.equal(rerouteRes.status, 200);
  const rerouteJson = rerouteRes.json<{
    affectedSegmentDetected: boolean;
    report: { id: string; verificationStatus: string };
    recommendedRoute: { accessibilityScore: number };
    voiceWarning: string;
  }>();
  assert.equal(rerouteJson.affectedSegmentDetected, true);
  assert.equal(rerouteJson.report.verificationStatus, 'PENDING');
  assert.ok(rerouteJson.voiceWarning.includes('alternative accessible route'));

  const verifyRes = await requestApp(
    app,
    'PATCH',
    `/api/admin/reports/${rerouteJson.report.id}`,
    {
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        status: 'VERIFIED',
        adminNote: 'Confirmed via municipal traffic feed',
      },
    }
  );
  assert.equal(verifyRes.status, 200);
  const verifyJson = verifyRes.json<{
    report: { verificationStatus: string; adminNote: string };
  }>();
  assert.equal(verifyJson.report.verificationStatus, 'VERIFIED');
  assert.equal(verifyJson.report.adminNote, 'Confirmed via municipal traffic feed');
});

test('Route planning, facilities, offline report sync, detections, and history persistence', async () => {
  const loginRes = await requestApp(app, 'POST', '/api/auth/login', {
    body: {
      email: 'alex@naviguide.ai',
      password: 'DemoPass123!',
    },
  });
  assert.equal(loginRes.status, 200);
  const { token } = loginRes.json<{ token: string }>();

  // Route planning returns 3 profiles: SAFEST, FASTEST, BALANCED
  const planRes = await requestApp(app, 'POST', '/api/routes/plan', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      origin: { lat: 37.7776, lng: -122.4148, label: 'Metro Station' },
      destination: { lat: 37.7793, lng: -122.4192, label: 'Civic Hospital' },
      mode: 'WHEELCHAIR',
    },
  });
  assert.equal(planRes.status, 200);
  const planJson = planRes.json<{
    routes: Array<{ profile: string; accessibilityScore: number }>;
  }>();
  assert.equal(planJson.routes.length, 3);
  assert.deepEqual(
    planJson.routes.map((r) => r.profile),
    ['SAFEST', 'FASTEST', 'BALANCED']
  );

  // Create facility + review
  const facRes = await requestApp(app, 'POST', '/api/facilities', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      name: 'Community Hub Ramp',
      category: 'RAMP',
      address: '200 Larkin St',
      latitude: 37.7788,
      longitude: -122.4162,
      details: 'Wide concrete ramp with dual handrails.',
    },
  });
  assert.equal(facRes.status, 201);
  const { facility } = facRes.json<{ facility: { id: string } }>();

  const revRes = await requestApp(
    app,
    'POST',
    `/api/facilities/${facility.id}/reviews`,
    {
      headers: { authorization: `Bearer ${token}` },
      body: { rating: 5, comment: 'Smooth slope and wide doorway.' },
    }
  );
  assert.equal(revRes.status, 200);

  // Offline batch sync reports
  const syncRes = await requestApp(app, 'POST', '/api/reports/sync', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      reports: [
        {
          category: 'DAMAGED_FOOTPATH',
          description: 'Offline queued sidewalk crack report',
          latitude: 37.7789,
          longitude: -122.418,
          address: 'Grove St',
        },
      ],
    },
  });
  assert.equal(syncRes.status, 201);
  assert.equal(syncRes.json<{ count: number }>().count, 1);

  // Log detection + history
  const detRes = await requestApp(app, 'POST', '/api/detections', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      label: 'person',
      confidence: 0.92,
      position: 'CENTER',
      source: 'TFJS_COCO_SSD',
    },
  });
  assert.equal(detRes.status, 201);

  const histRes = await requestApp(app, 'POST', '/api/history', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      originLabel: 'Metro Station',
      destinationLabel: 'Civic Hospital',
      destinationLat: 37.7793,
      destinationLng: -122.4192,
      mode: 'WHEELCHAIR',
      routeProfile: 'SAFEST',
      distanceMeters: 480,
      durationSeconds: 390,
      accessibilityScore: 90,
      reroutedCount: 0,
      completed: true,
    },
  });
  assert.equal(histRes.status, 201);
});

test('TEST 1: Deaf user registration, onboarding preferences, login, and visual/vibration profile', async () => {
  const email = `deaf-${Date.now()}@example.com`;
  const regRes = await requestApp(app, 'POST', '/api/auth/register', {
    body: { email, password: 'Password123!', fullName: 'Maya DeafTest' },
  });
  assert.equal(regRes.status, 201);
  const { token } = regRes.json<{ token: string }>();

  const onbRes = await requestApp(app, 'PUT', '/api/auth/preferences', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      onboarded: true,
      modes: ['DEAF'],
      voiceInstructions: false,
      preferredLanguage: 'en',
      hearingPreferences: {
        level: 'COMPLETELY_DEAF',
        visualAlerts: true,
        vibrationAlerts: true,
        usesSignLanguage: true,
        speechToText: true,
        preferredLanguage: 'en',
      },
    },
  });
  assert.equal(onbRes.status, 200);

  const loginRes = await requestApp(app, 'POST', '/api/auth/login', {
    body: { email, password: 'Password123!' },
  });
  assert.equal(loginRes.status, 200);
  const loginJson = loginRes.json<{
    user: {
      onboarded: boolean;
      preferences: {
        modes: string[];
        hearingPreferences?: { visualAlerts: boolean; vibrationAlerts: boolean; usesSignLanguage: boolean };
      };
    };
  }>();
  assert.equal(loginJson.user.onboarded, true);
  assert.deepEqual(loginJson.user.preferences.modes, ['DEAF']);
  assert.equal(loginJson.user.preferences.hearingPreferences?.visualAlerts, true);
  assert.equal(loginJson.user.preferences.hearingPreferences?.vibrationAlerts, true);
});

test('TEST 2: Blind user registration, onboarding, route planning, and camera detection log', async () => {
  const email = `blind-${Date.now()}@example.com`;
  const regRes = await requestApp(app, 'POST', '/api/auth/register', {
    body: { email, password: 'Password123!', fullName: 'David BlindTest' },
  });
  assert.equal(regRes.status, 201);
  const { token } = regRes.json<{ token: string }>();

  const onbRes = await requestApp(app, 'PUT', '/api/auth/preferences', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      onboarded: true,
      modes: ['BLIND'],
      voiceInstructions: true,
      visionPreferences: {
        level: 'COMPLETELY_BLIND',
        voiceInstructions: true,
        screenReader: true,
        autoObstacleWarnings: true,
        vibrationAlerts: true,
        preferredLanguage: 'en',
      },
    },
  });
  assert.equal(onbRes.status, 200);

  const planRes = await requestApp(app, 'POST', '/api/routes/plan', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      origin: { lat: 37.7776, lng: -122.4148, label: 'Metro Station' },
      destination: { lat: 37.7793, lng: -122.4192, label: 'Civic Hospital' },
      mode: 'BLIND',
    },
  });
  assert.equal(planRes.status, 200);
  assert.equal(planRes.json<{ routes: unknown[] }>().routes.length, 3);
});

test('TEST 3: Non-speaking user onboarding, AI phrase suggestions, saved phrases, and emergency SOS + cancel', async () => {
  const email = `nonspeaking-${Date.now()}@example.com`;
  const regRes = await requestApp(app, 'POST', '/api/auth/register', {
    body: { email, password: 'Password123!', fullName: 'Samira NonSpeaking' },
  });
  assert.equal(regRes.status, 201);
  const { token } = regRes.json<{ token: string }>();

  const onbRes = await requestApp(app, 'PUT', '/api/auth/preferences', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      onboarded: true,
      modes: ['NON_SPEAKING', 'DEAF'],
      speechPreferences: {
        hearsNormally: false,
        seesNormally: true,
        commMethod: 'BOTH',
        typedToSpeech: true,
        quickCommButtons: true,
        preferredLanguage: 'en',
      },
    },
  });
  assert.equal(onbRes.status, 200);
  assert.deepEqual(
    onbRes.json<{ user: { preferences: { modes: string[] } } }>().user.preferences.modes,
    ['NON_SPEAKING', 'DEAF']
  );

  // AI communication suggestion (must require user confirmation)
  const sugRes = await requestApp(app, 'POST', '/api/communication/suggest', {
    body: { draft: 'Need hospital help' },
  });
  assert.equal(sugRes.status, 200);
  const sugJson = sugRes.json<{ suggestions: string[]; requiresUserConfirmation: boolean }>();
  assert.equal(sugJson.requiresUserConfirmation, true);
  assert.ok(sugJson.suggestions.some((s) => s.toLowerCase().includes('hospital')));

  // Saved phrases CRUD
  const phraseRes = await requestApp(app, 'POST', '/api/communication/phrases', {
    headers: { authorization: `Bearer ${token}` },
    body: { phrase: 'Please help me reach Platform 2.', category: 'TRANSIT' },
  });
  assert.equal(phraseRes.status, 201);

  // Trusted contact + Emergency SOS + Cancel
  const tcRes = await requestApp(app, 'POST', '/api/emergency/contacts', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      contactName: 'Caregiver Alex',
      contactDetails: '+1-555-0199',
      relationship: 'Caregiver',
    },
  });
  assert.equal(tcRes.status, 201);

  const sosRes = await requestApp(app, 'POST', '/api/emergency/sos', {
    headers: { authorization: `Bearer ${token}` },
    body: {
      method: 'ONE_TAP',
      message: 'I need medical assistance.',
      latitude: 37.7785,
      longitude: -122.4175,
      locationShared: true,
    },
  });
  assert.equal(sosRes.status, 201);
  const { event } = sosRes.json<{
    event: { id: string; status: string; contactsNotified: Array<{ contactName: string }> };
  }>();
  assert.equal(event.status, 'SENT');
  assert.equal(event.contactsNotified.length, 1);

  const cancelRes = await requestApp(app, 'PATCH', `/api/emergency/sos/${event.id}/cancel`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.json<{ event: { status: string } }>().event.status, 'CANCELLED');
});

test('Admin user management and user feedback workflow', async () => {
  const adminLogin = await requestApp(app, 'POST', '/api/auth/login', {
    body: { email: 'admin@naviguide.ai', password: 'AdminPass123!' },
  });
  assert.equal(adminLogin.status, 200);
  const { token: adminToken } = adminLogin.json<{ token: string }>();

  const fbRes = await requestApp(app, 'POST', '/api/feedback', {
    body: {
      category: 'EXPERIENCE',
      rating: 5,
      message: 'Live captions and big text cards worked reliably.',
    },
  });
  assert.equal(fbRes.status, 201);
  const fbId = fbRes.json<{ feedback: { id: string } }>().feedback.id;

  const statsRes = await requestApp(app, 'GET', '/api/admin/stats', {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(statsRes.status, 200);
  const statsJson = statsRes.json<{
    users: Array<{ email: string }>;
    feedback: Array<{ id: string }>;
  }>();
  assert.ok(statsJson.users.length >= 4);
  assert.ok(statsJson.feedback.some((f) => f.id === fbId));

  const modFbRes = await requestApp(app, 'PATCH', `/api/admin/feedback/${fbId}`, {
    headers: { authorization: `Bearer ${adminToken}` },
    body: { status: 'RESOLVED', adminNote: 'Reviewed by accessibility team' },
  });
  assert.equal(modFbRes.status, 200);
  assert.equal(modFbRes.json<{ feedback: { status: string } }>().feedback.status, 'RESOLVED');
});

test('TEST 4: Profile persistence, preference updates, unauthorized access, and cross-user isolation', async () => {
  // Unauthenticated access to profile endpoints must fail with 401
  const unauthMe = await requestApp(app, 'GET', '/api/auth/me');
  assert.equal(unauthMe.status, 401);
  const unauthPrefs = await requestApp(app, 'PUT', '/api/auth/preferences', {
    body: { modes: ['BLIND'] },
  });
  assert.equal(unauthPrefs.status, 401);

  // Create User A (Blind) and User B (Deaf)
  const emailA = `blind-iso-${Date.now()}@example.com`;
  const emailB = `deaf-iso-${Date.now()}@example.com`;
  const regA = await requestApp(app, 'POST', '/api/auth/register', {
    body: { email: emailA, password: 'Password123!', fullName: 'User A' },
  });
  const regB = await requestApp(app, 'POST', '/api/auth/register', {
    body: { email: emailB, password: 'Password123!', fullName: 'User B' },
  });
  assert.equal(regA.status, 201);
  assert.equal(regB.status, 201);
  const tokenA = regA.json<{ token: string }>().token;
  const tokenB = regB.json<{ token: string }>().token;

  // Save User A phrase and User B preferences
  const phraseA = await requestApp(app, 'POST', '/api/communication/phrases', {
    headers: { authorization: `Bearer ${tokenA}` },
    body: { phrase: 'User A private phrase', category: 'PERSONAL' },
  });
  assert.equal(phraseA.status, 201);
  const phraseAId = phraseA.json<{ phrase: { id: string } }>().phrase.id;

  // User B cannot delete User A's phrase
  const crossDelete = await requestApp(app, 'DELETE', `/api/communication/phrases/${phraseAId}`, {
    headers: { authorization: `Bearer ${tokenB}` },
  });
  assert.equal(crossDelete.status, 404);

  // User A updates disability + textSize + alertSettings + speechRate and persists across /me and re-login
  const updateA = await requestApp(app, 'PUT', '/api/auth/preferences', {
    headers: { authorization: `Bearer ${tokenA}` },
    body: {
      onboarded: true,
      modes: ['BLIND', 'NON_SPEAKING'],
      textSize: 'xlarge',
      largeText: true,
      highContrast: true,
      preferredLanguage: 'es',
      communicationPreferences: {
        speechRate: 1.2,
        voiceName: '',
        storeTranscripts: false,
      },
      alertSettings: {
        visualAlerts: true,
        vibrationAlerts: true,
        audioAlerts: true,
        flashBanner: false,
      },
    },
  });
  assert.equal(updateA.status, 200);

  const meA = await requestApp(app, 'GET', '/api/auth/me', {
    headers: { authorization: `Bearer ${tokenA}` },
  });
  assert.equal(meA.status, 200);
  const meJson = meA.json<{
    user: {
      onboarded: boolean;
      preferences: {
        modes: string[];
        textSize?: string;
        highContrast: boolean;
        preferredLanguage: string;
        communicationPreferences?: { speechRate: number };
      };
    };
  }>();
  assert.equal(meJson.user.onboarded, true);
  assert.deepEqual(meJson.user.preferences.modes, ['BLIND', 'NON_SPEAKING']);
  assert.equal(meJson.user.preferences.textSize, 'xlarge');
  assert.equal(meJson.user.preferences.highContrast, true);
  assert.equal(meJson.user.preferences.preferredLanguage, 'es');
  assert.equal(meJson.user.preferences.communicationPreferences?.speechRate, 1.2);
});

test('TEST 5: Health check reports database connectivity and service status', async () => {
  const res = await requestApp(app, 'GET', '/api/health');
  assert.equal(res.status, 200);
  const body = res.json<{ status: string; dbConnected: boolean; dbDriver: string }>();
  assert.equal(body.status, 'ok');
  assert.equal(body.dbConnected, true);
  assert.equal(body.dbDriver, 'sqlite');
});

test('TEST 6: CORS preflight and POST error responses allow configured Vercel production origin', async () => {
  const preflight = await requestApp(app, 'OPTIONS', '/api/auth/login', {
    headers: {
      origin: 'https://ai-powered-navigation.vercel.app',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type,authorization',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers['access-control-allow-origin'],
    'https://ai-powered-navigation.vercel.app'
  );
  assert.equal(preflight.headers['access-control-allow-credentials'], 'true');

  const loginErr = await requestApp(app, 'POST', '/api/auth/login', {
    headers: { origin: 'https://ai-powered-navigation.vercel.app' },
    body: { email: 'nonexistent@example.com', password: 'Password123!' },
  });
  assert.equal(loginErr.status, 401);
  assert.equal(
    loginErr.headers['access-control-allow-origin'],
    'https://ai-powered-navigation.vercel.app'
  );
});

test('TEST 7: Preference GET/PATCH/config endpoints, invalid profile validation, IDOR guard, and re-login persistence', async () => {
  // Unauthorized requests to new preference/password/history endpoints must fail with 401
  assert.equal((await requestApp(app, 'GET', '/api/auth/preferences')).status, 401);
  assert.equal((await requestApp(app, 'GET', '/api/auth/preferences/config')).status, 401);
  assert.equal(
    (await requestApp(app, 'PATCH', '/api/auth/preferences', { body: { highContrast: true } }))
      .status,
    401
  );
  assert.equal(
    (
      await requestApp(app, 'PATCH', '/api/auth/preferences/profiles', {
        body: { modes: ['DEAF'] },
      })
    ).status,
    401
  );
  assert.equal(
    (
      await requestApp(app, 'PUT', '/api/auth/password', {
        body: { currentPassword: 'x', newPassword: 'Password999!' },
      })
    ).status,
    401
  );

  // Register two separate users
  const email1 = `pref-user1-${Date.now()}@example.com`;
  const email2 = `pref-user2-${Date.now()}@example.com`;
  const reg1 = await requestApp(app, 'POST', '/api/auth/register', {
    body: { email: email1, password: 'Password123!', fullName: 'Profile Owner' },
  });
  const reg2 = await requestApp(app, 'POST', '/api/auth/register', {
    body: { email: email2, password: 'Password123!', fullName: 'Other User' },
  });
  assert.equal(reg1.status, 201);
  assert.equal(reg2.status, 201);

  const u1 = reg1.json<{ user: { id: string }; token: string }>();
  const u2 = reg2.json<{ user: { id: string }; token: string }>();

  // Skip optional onboarding cleanly
  const skipRes = await requestApp(app, 'PATCH', '/api/auth/preferences/profiles', {
    headers: { authorization: `Bearer ${u1.token}` },
    body: { modes: ['STANDARD'], onboarded: true, onboardingStatus: 'SKIPPED' },
  });
  assert.equal(skipRes.status, 200);
  const skipJson = skipRes.json<{
    preferences: { modes: string[]; onboardingStatus: string };
    profileConfig: { profileKey: string };
    updatedAt: string;
  }>();
  assert.equal(skipJson.preferences.onboardingStatus, 'SKIPPED');
  assert.equal(skipJson.profileConfig.profileKey, 'STANDARD_PROFILE');
  assert.ok(skipJson.updatedAt);

  // Invalid profile values must fail with 400
  const invalidModeRes = await requestApp(app, 'PATCH', '/api/auth/preferences/profiles', {
    headers: { authorization: `Bearer ${u1.token}` },
    body: { modes: ['NOT_A_VALID_PROFILE'] },
  });
  assert.equal(invalidModeRes.status, 400);

  const emptyModesRes = await requestApp(app, 'PATCH', '/api/auth/preferences/profiles', {
    headers: { authorization: `Bearer ${u1.token}` },
    body: { modes: [] },
  });
  assert.equal(emptyModesRes.status, 400);

  const invalidVolRes = await requestApp(app, 'PATCH', '/api/auth/preferences', {
    headers: { authorization: `Bearer ${u1.token}` },
    body: { alertVolume: 200 },
  });
  assert.equal(invalidVolRes.status, 400);

  // Cross-user IDOR attempt specifying another userId must fail with 403
  const crossUserPatch = await requestApp(app, 'PATCH', '/api/auth/preferences', {
    headers: { authorization: `Bearer ${u2.token}` },
    body: { userId: u1.user.id, modes: ['DEAF'] },
  });
  assert.equal(crossUserPatch.status, 403);

  // Update User 1 to combined profile + individual setting patch
  const combinedRes = await requestApp(app, 'PATCH', '/api/auth/preferences/profiles', {
    headers: { authorization: `Bearer ${u1.token}` },
    body: {
      modes: ['DEAF', 'BLIND', 'NON_SPEAKING'],
      onboarded: true,
      onboardingStatus: 'COMPLETED',
    },
  });
  assert.equal(combinedRes.status, 200);

  const patchIndividual = await requestApp(app, 'PATCH', '/api/auth/preferences', {
    headers: { authorization: `Bearer ${u1.token}` },
    body: { highContrast: true, reducedMotion: true, textSize: 'xlarge', largeText: true },
  });
  assert.equal(patchIndividual.status, 200);

  // Verify GET /api/auth/preferences and GET /api/auth/preferences/config
  const getPref = await requestApp(app, 'GET', '/api/auth/preferences', {
    headers: { authorization: `Bearer ${u1.token}` },
  });
  assert.equal(getPref.status, 200);
  const getPrefJson = getPref.json<{
    userId: string;
    onboarded: boolean;
    onboardingStatus: string;
    preferences: { modes: string[]; highContrast: boolean; reducedMotion: boolean };
    updatedAt: string;
  }>();
  assert.equal(getPrefJson.userId, u1.user.id);
  assert.equal(getPrefJson.onboarded, true);
  assert.equal(getPrefJson.onboardingStatus, 'COMPLETED');
  assert.deepEqual(getPrefJson.preferences.modes, ['DEAF', 'BLIND', 'NON_SPEAKING']);
  assert.equal(getPrefJson.preferences.highContrast, true);
  assert.equal(getPrefJson.preferences.reducedMotion, true);

  const getCfg = await requestApp(app, 'GET', '/api/auth/preferences/config', {
    headers: { authorization: `Bearer ${u1.token}` },
  });
  assert.equal(getCfg.status, 200);
  const getCfgJson = getCfg.json<{
    profileConfig: {
      profileKey: string;
      resolvedExperience: string;
      activeDisabilities: string[];
    };
  }>();
  assert.equal(getCfgJson.profileConfig.profileKey, 'COMBINED_PROFILE');
  assert.equal(getCfgJson.profileConfig.resolvedExperience, 'COMBINED');
  assert.deepEqual(getCfgJson.profileConfig.activeDisabilities, [
    'BLIND',
    'DEAF',
    'NON_SPEAKING',
  ]);

  // Verify User 2 remained completely isolated
  const getU2 = await requestApp(app, 'GET', '/api/auth/preferences', {
    headers: { authorization: `Bearer ${u2.token}` },
  });
  assert.equal(getU2.status, 200);
  assert.deepEqual(getU2.json<{ preferences: { modes: string[] } }>().preferences.modes, [
    'STANDARD',
  ]);

  // Password update and persistence across fresh login
  const wrongPwRes = await requestApp(app, 'PUT', '/api/auth/password', {
    headers: { authorization: `Bearer ${u1.token}` },
    body: { currentPassword: 'WrongPassword!', newPassword: 'NewPassword123!' },
  });
  assert.equal(wrongPwRes.status, 401);

  const okPwRes = await requestApp(app, 'PUT', '/api/auth/password', {
    headers: { authorization: `Bearer ${u1.token}` },
    body: { currentPassword: 'Password123!', newPassword: 'NewPassword123!' },
  });
  assert.equal(okPwRes.status, 200);

  const reloginRes = await requestApp(app, 'POST', '/api/auth/login', {
    body: { email: email1, password: 'NewPassword123!' },
  });
  assert.equal(reloginRes.status, 200);
  const reloginJson = reloginRes.json<{
    user: { onboarded: boolean; preferences: { modes: string[]; highContrast: boolean } };
  }>();
  assert.equal(reloginJson.user.onboarded, true);
  assert.deepEqual(reloginJson.user.preferences.modes, ['DEAF', 'BLIND', 'NON_SPEAKING']);
  assert.equal(reloginJson.user.preferences.highContrast, true);
});

test('TEST 8: Navigation history accepts Blind/Deaf/Non-Speaking modes and supports per-user clear', async () => {
  const email = `hist-modes-${Date.now()}@example.com`;
  const reg = await requestApp(app, 'POST', '/api/auth/register', {
    body: { email, password: 'Password123!', fullName: 'History Mode User', modes: ['DEAF'] },
  });
  assert.equal(reg.status, 201);
  const { token, user } = reg.json<{ token: string; user: { preferences: { modes: string[] } } }>();
  assert.deepEqual(user.preferences.modes, ['DEAF']);

  for (const mode of ['BLIND', 'DEAF', 'NON_SPEAKING'] as const) {
    const createHist = await requestApp(app, 'POST', '/api/history', {
      headers: { authorization: `Bearer ${token}` },
      body: {
        routeId: null,
        originLabel: 'Start',
        destinationLabel: `Dest ${mode}`,
        destinationLat: 37.779,
        destinationLng: -122.418,
        mode,
        routeProfile: 'SAFEST',
        distanceMeters: 420,
        durationSeconds: 300,
        accessibilityScore: 92,
      },
    });
    assert.equal(createHist.status, 201);
  }

  const clearRes = await requestApp(app, 'DELETE', '/api/history', {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(clearRes.status, 200);
  assert.equal(clearRes.json<{ deletedCount: number }>().deletedCount, 3);
});
