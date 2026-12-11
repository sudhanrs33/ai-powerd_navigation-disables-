import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import { env } from '../config/env.js';
import { AccessibilityMode, PublicUser, UserPreferences } from '../types/domain.js';
import { buildServerAccessibilityConfig } from './accessibilityConfig.js';
import {
  ALLOWED_NAVI_ACTIONS,
  buildPageContextSummary,
  NaviActionType,
  PAGE_REGISTRY,
  validateAccessibilityModesPayload,
  validateAssistantRouteDecision,
} from './pageRegistry.js';

export type AssistantIntent =
  | 'NAVIGATE'
  | 'SEARCH_DESTINATION'
  | 'EXPLAIN_PAGE'
  | 'ACCESSIBILITY_HELP'
  | 'FIND_NEARBY'
  | 'ACTIVATE_VOICE_GUIDANCE'
  | 'ANSWER_QUESTION';

export type GeminiHealthCode =
  | 'READY'
  | 'MISSING_API_KEY'
  | 'INVALID_API_KEY'
  | 'MODEL_UNAVAILABLE'
  | 'QUOTA_EXCEEDED'
  | 'NETWORK_FAILURE'
  | 'AUTHENTICATION_FAILURE'
  | 'SERVER_ERROR';

export interface GeminiHealthStatus {
  configured: boolean;
  reachable: boolean;
  status: GeminiHealthCode;
  model: string;
  message: string;
  misconfiguredModelEnv?: boolean;
  checkedAt: string;
}

export interface NaviStructuredAction {
  type: NaviActionType;
  route: string | null;
  targetUrl: string | null;
  destination?: string | null;
  origin?: string | null;
  category?: string | null;
  modes?: AccessibilityMode[] | null;
  autoSearch?: boolean;
  requiresConfirmation: boolean;
  confirmationPrompt?: string | null;
}

export interface AssistantTurnInput {
  message: string;
  currentPath: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  user: PublicUser | null;
  guestModes?: AccessibilityMode[];
  uiState?: {
    hasOrigin?: boolean;
    originLabel?: string;
    hasDestination?: boolean;
    destinationLabel?: string;
    hasActiveRoute?: boolean;
  };
  clientCapabilities?: {
    speechRecognitionSupported?: boolean;
    speechSynthesisSupported?: boolean;
    geolocationPermission?: 'granted' | 'denied' | 'prompt' | 'unknown';
  };
}

export interface AssistantTurnResponse {
  reply: string;
  intent: AssistantIntent;
  action: NaviStructuredAction;
  targetRoute: string | null;
  targetUrl: string | null;
  followUpSuggestions: string[];
  shouldSpeak: boolean;
  model: string;
}

export type VisionAnalysisMode =
  | 'OBSTACLE_SCENE'
  | 'OTHER_PERSON_ACTION'
  | 'GESTURE_CONTEXT';

export interface VisionAnalysisInput {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  mode: VisionAnalysisMode;
  user: PublicUser;
  localDetectionsSummary?: string;
  recognizedGesture?: string;
}

export interface VisionAnalysisResponse {
  description: string;
  observation: string;
  interpretationNote: string;
  safetyNotice: string;
  confidenceLevel: 'HIGH' | 'MEDIUM' | 'UNCERTAIN';
  shouldSpeak: boolean;
  model: string;
}

export type GeminiVisionInvoker = (params: {
  model: string;
  systemInstruction: string;
  prompt: string;
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  abortSignal: AbortSignal;
}) => Promise<string | { text: string; usedModel: string }>;

export class AssistantServiceError extends Error {
  statusCode: number;
  code: GeminiHealthCode | 'INVALID_AI_RESPONSE';
  retryable: boolean;

  constructor(
    statusCode: number,
    code: GeminiHealthCode | 'INVALID_AI_RESPONSE',
    message: string,
    retryable = false
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = retryable;
  }
}

const rawGeminiResponseSchema = z.object({
  reply: z.string().min(1).max(1600),
  intent: z
    .enum([
      'NAVIGATE',
      'SEARCH_DESTINATION',
      'EXPLAIN_PAGE',
      'ACCESSIBILITY_HELP',
      'FIND_NEARBY',
      'ACTIVATE_VOICE_GUIDANCE',
      'ANSWER_QUESTION',
    ])
    .catch('ANSWER_QUESTION'),
  actionType: z
    .enum([
      'navigateToPage',
      'setDestination',
      'setStartingLocation',
      'startNavigation',
      'openSettings',
      'updateAccessibilityProfile',
      'openCamera',
      'openSOS',
      'logout',
      'explainCurrentPage',
      'focusDestinationField',
      'none',
    ])
    .optional(),
  targetRoute: z.string().max(120).nullable().optional(),
  queryParam: z.string().max(140).nullable().optional(),
  destination: z.string().max(180).nullable().optional(),
  origin: z.string().max(180).nullable().optional(),
  modes: z.array(z.string().max(30)).max(6).nullable().optional(),
  requiresConfirmation: z.boolean().optional(),
  confirmationPrompt: z.string().max(260).nullable().optional(),
  followUpSuggestions: z.array(z.string().max(90)).max(4).optional(),
});

export type GeminiInvoker = (params: {
  model: string;
  systemInstruction: string;
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
  abortSignal: AbortSignal;
}) => Promise<string | { text: string; usedModel: string }>;

export type GeminiHealthProbe = (params: {
  apiKey: string;
  model: string;
  abortSignal: AbortSignal;
}) => Promise<{ ok: true; usedModel: string }>;

const HEALTH_SUCCESS_TTL_MS = 60_000;
const HEALTH_ERROR_TTL_MS = 15_000;
let cachedHealth: { expiresAt: number; value: GeminiHealthStatus } | null = null;

export function clearGeminiHealthCache(): void {
  cachedHealth = null;
}

export function classifyGeminiUpstreamError(err: unknown): AssistantServiceError {
  if (err instanceof AssistantServiceError) return err;

  const errName = err instanceof Error ? err.name : '';
  const errMsg = err instanceof Error ? err.message : String(err);
  const lower = errMsg.toLowerCase();
  const status =
    typeof (err as { status?: unknown })?.status === 'number'
      ? (err as { status: number }).status
      : 0;

  if (
    errName === 'AbortError' ||
    /abort|timed out|timeout|econnrefused|enotfound|etimedout|network|fetch failed/i.test(
      lower
    )
  ) {
    return new AssistantServiceError(
      504,
      'NETWORK_FAILURE',
      'Could not reach Google Gemini service due to a network timeout or connection failure. Please retry.',
      true
    );
  }

  if (
    status === 400 &&
    (/api[_ ]?key/i.test(lower) || /invalid argument/i.test(lower))
  ) {
    return new AssistantServiceError(
      502,
      'INVALID_API_KEY',
      'The backend GEMINI_API_KEY is invalid. Update GEMINI_API_KEY in your server environment variables.',
      false
    );
  }

  if (status === 403 || /api[_ ]?key.*(invalid|expired|disabled)/i.test(lower)) {
    return new AssistantServiceError(
      502,
      'INVALID_API_KEY',
      'The backend GEMINI_API_KEY was rejected or lacks permission for Gemini API.',
      false
    );
  }

  if (status === 401 || /unauthenticated|unauthorized/i.test(lower)) {
    return new AssistantServiceError(
      502,
      'AUTHENTICATION_FAILURE',
      'Authentication failed when contacting Google Gemini service.',
      false
    );
  }

  if (
    status === 429 ||
    /rate limit|quota|resource_exhausted|429/i.test(lower)
  ) {
    return new AssistantServiceError(
      429,
      'QUOTA_EXCEEDED',
      'Gemini API quota or rate limit exceeded. Please wait a moment and try again.',
      true
    );
  }

  if (
    status === 404 ||
    /not found|not supported for generatecontent|no longer available/i.test(lower)
  ) {
    return new AssistantServiceError(
      503,
      'MODEL_UNAVAILABLE',
      `Selected Gemini model (${env.geminiModel}) is currently unavailable for this API key.`,
      false
    );
  }

  return new AssistantServiceError(
    502,
    'SERVER_ERROR',
    'Gemini AI service returned a server error right now. Please try again in a moment.',
    true
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const MODEL_DEGRADED_TTL_MS = 180_000;
const modelDegradedUntil = new Map<string, number>();

export function clearGeminiModelDegradedCache(): void {
  modelDegradedUntil.clear();
}

function getCandidateModels(preferredModel: string): string[] {
  const ordered = [
    ...new Set([
      preferredModel,
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
      'gemini-3.8-flash',
    ]),
  ];
  const now = Date.now();
  const healthy = ordered.filter((m) => (modelDegradedUntil.get(m) ?? 0) <= now);
  const degraded = ordered.filter((m) => (modelDegradedUntil.get(m) ?? 0) > now);
  return [...healthy, ...degraded];
}

function createAttemptSignal(
  outerSignal: AbortSignal,
  attemptTimeoutMs: number
): { signal: AbortSignal; cleanup: () => void; timedOut: () => boolean } {
  const controller = new AbortController();
  let didTimeout = false;
  const timer = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, attemptTimeoutMs);
  const onOuterAbort = () => controller.abort();
  if (outerSignal.aborted) {
    controller.abort();
  } else {
    outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }
  return {
    signal: controller.signal,
    timedOut: () => didTimeout,
    cleanup: () => {
      clearTimeout(timer);
      outerSignal.removeEventListener('abort', onOuterAbort);
    },
  };
}

async function defaultGeminiHealthProbe(params: {
  apiKey: string;
  model: string;
  abortSignal: AbortSignal;
}): Promise<{ ok: true; usedModel: string }> {
  const listUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
    params.apiKey
  )}`;
  const res = await fetch(listUrl, {
    method: 'GET',
    signal: params.abortSignal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw classifyGeminiUpstreamError(
      Object.assign(new Error(errText || `Gemini API returned HTTP ${res.status}`), {
        status: res.status,
      })
    );
  }

  const payload = (await res.json()) as {
    models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
  };
  const availableModels = new Set(
    (payload.models ?? [])
      .filter(
        (m) =>
          !m.supportedGenerationMethods ||
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m) => (m.name ?? '').replace(/^models\//, ''))
      .filter(Boolean)
  );

  if (availableModels.has(params.model)) {
    return { ok: true, usedModel: params.model };
  }

  throw new AssistantServiceError(
    503,
    'MODEL_UNAVAILABLE',
    `Selected Gemini model (${params.model}) is unavailable for this API key. Recommended: gemini-3.5-flash-lite.`,
    false
  );
}

export async function verifyGeminiHealth(options?: {
  forceRefresh?: boolean;
  probe?: GeminiHealthProbe;
}): Promise<GeminiHealthStatus> {
  if (
    !options?.forceRefresh &&
    !options?.probe &&
    cachedHealth &&
    Date.now() < cachedHealth.expiresAt
  ) {
    return cachedHealth.value;
  }

  const nowIso = new Date().toISOString();
  if (!env.geminiApiKey) {
    const missingStatus: GeminiHealthStatus = {
      configured: false,
      reachable: false,
      status: 'MISSING_API_KEY',
      model: env.geminiModel,
      misconfiguredModelEnv: env.geminiModelMisconfigured,
      message: env.geminiModelMisconfigured
        ? 'GEMINI_API_KEY is missing in backend environment variables (and GEMINI_MODEL contains an invalid value — check that your API key is placed in GEMINI_API_KEY, not GEMINI_MODEL).'
        : 'GEMINI_API_KEY is not configured in backend environment variables.',
      checkedAt: nowIso,
    };
    if (!options?.probe) {
      cachedHealth = {
        value: missingStatus,
        expiresAt: Date.now() + HEALTH_ERROR_TTL_MS,
      };
    }
    return missingStatus;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  const probeFn = options?.probe ?? defaultGeminiHealthProbe;

  try {
    const res = await probeFn({
      apiKey: env.geminiApiKey,
      model: env.geminiModel,
      abortSignal: controller.signal,
    });
    const readyStatus: GeminiHealthStatus = {
      configured: true,
      reachable: true,
      status: 'READY',
      model: res.usedModel,
      misconfiguredModelEnv: env.geminiModelMisconfigured,
      message: `NAVI Gemini service (${res.usedModel}) is configured and verified.`,
      checkedAt: nowIso,
    };
    if (!options?.probe) {
      cachedHealth = {
        value: readyStatus,
        expiresAt: Date.now() + HEALTH_SUCCESS_TTL_MS,
      };
    }
    return readyStatus;
  } catch (err) {
    const classified = classifyGeminiUpstreamError(err);
    const failedStatus: GeminiHealthStatus = {
      configured:
        classified.code !== 'INVALID_API_KEY' &&
        classified.code !== 'MISSING_API_KEY',
      reachable: false,
      status:
        classified.code === 'INVALID_AI_RESPONSE'
          ? 'SERVER_ERROR'
          : classified.code,
      model: env.geminiModel,
      misconfiguredModelEnv: env.geminiModelMisconfigured,
      message: classified.message,
      checkedAt: nowIso,
    };
    if (!options?.probe) {
      cachedHealth = {
        value: failedStatus,
        expiresAt: Date.now() + HEALTH_ERROR_TTL_MS,
      };
    }
    return failedStatus;
  } finally {
    clearTimeout(timer);
  }
}

async function defaultGeminiInvoker(params: {
  model: string;
  systemInstruction: string;
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
  abortSignal: AbortSignal;
}): Promise<{ text: string; usedModel: string }> {
  if (!env.geminiApiKey) {
    throw new AssistantServiceError(
      503,
      'MISSING_API_KEY',
      env.geminiModelMisconfigured
        ? 'GEMINI_API_KEY is missing (check Render Environment Variables: put your key in GEMINI_API_KEY and set GEMINI_MODEL to gemini-3.5-flash-lite).'
        : 'Gemini AI assistant is not configured yet. Add GEMINI_API_KEY to the backend environment variables.',
      false
    );
  }

  const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
  const candidateModels = getCandidateModels(params.model);

  let lastErr: unknown = null;
  for (const modelName of candidateModels) {
    if (params.abortSignal.aborted) break;
    const isLite = modelName.includes('lite');
    const maxAttempts = modelName === params.model && isLite ? 2 : 1;
    const attemptTimeoutMs = isLite ? 12_000 : 38_000;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const attemptCtrl = createAttemptSignal(params.abortSignal, attemptTimeoutMs);
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: params.contents,
          config: {
            systemInstruction: params.systemInstruction,
            temperature: 0.25,
            maxOutputTokens: 1024,
            ...(modelName.includes('2.5')
              ? { thinkingConfig: { thinkingBudget: 0 } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                reply: {
                  type: Type.STRING,
                  description:
                    'Clear, concise response tailored to the user accessibility profile and current page.',
                },
                intent: {
                  type: Type.STRING,
                  enum: [
                    'NAVIGATE',
                    'SEARCH_DESTINATION',
                    'EXPLAIN_PAGE',
                    'ACCESSIBILITY_HELP',
                    'FIND_NEARBY',
                    'ACTIVATE_VOICE_GUIDANCE',
                    'ANSWER_QUESTION',
                  ],
                },
                actionType: {
                  type: Type.STRING,
                  enum: ALLOWED_NAVI_ACTIONS,
                  description: 'Structured NAVI application action to execute.',
                },
                targetRoute: {
                  type: Type.STRING,
                  nullable: true,
                  description:
                    'Exact registered route path when navigating (/routes, /navigate, /dashboard, /vision, /facilities, /settings, /emergency, /reports, /history, /sign-language, /auth, /register). Null otherwise.',
                },
                queryParam: {
                  type: Type.STRING,
                  nullable: true,
                  description:
                    'Optional category for /facilities (HOSPITAL, PHARMACY, ACCESSIBLE_RESTROOM, PUBLIC_TOILET, BUS_STOP, RAILWAY_STATION, COLLEGE, RESTAURANT, EMERGENCY_SERVICE).',
                },
                destination: {
                  type: Type.STRING,
                  nullable: true,
                  description:
                    'Exact place name/address extracted when actionType is setDestination.',
                },
                origin: {
                  type: Type.STRING,
                  nullable: true,
                  description:
                    'Exact starting point or "CURRENT_GPS" when actionType is setStartingLocation.',
                },
                modes: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  nullable: true,
                  description:
                    'Optional target AccessibilityMode codes when actionType is updateAccessibilityProfile.',
                },
                requiresConfirmation: {
                  type: Type.BOOLEAN,
                  description:
                    'True for sensitive actions (logout, updateAccessibilityProfile, openSOS dispatch).',
                },
                confirmationPrompt: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Short confirmation question shown before executing sensitive action.',
                },
                followUpSuggestions: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: '2 to 3 concise follow-up quick-reply options.',
                },
              },
              required: ['reply', 'intent', 'actionType', 'followUpSuggestions'],
            },
            abortSignal: attemptCtrl.signal,
          },
        });

        const text = response.text;
        if (!text || !text.trim()) {
          throw new AssistantServiceError(
            502,
            'INVALID_AI_RESPONSE',
            'NAVI received an empty response from Gemini. Please retry.',
            true
          );
        }
        return { text, usedModel: modelName };
      } catch (err) {
        lastErr = err;
        const classified = classifyGeminiUpstreamError(err);

        if (
          classified.code === 'INVALID_API_KEY' ||
          classified.code === 'AUTHENTICATION_FAILURE' ||
          classified.code === 'MISSING_API_KEY' ||
          params.abortSignal.aborted
        ) {
          throw classified;
        }

        if (
          attempt < maxAttempts &&
          !attemptCtrl.timedOut() &&
          (classified.code === 'SERVER_ERROR' || classified.code === 'NETWORK_FAILURE')
        ) {
          await sleep(300);
          continue;
        }

        const shouldFailoverModel =
          classified.code === 'MODEL_UNAVAILABLE' ||
          classified.code === 'SERVER_ERROR' ||
          classified.code === 'QUOTA_EXCEEDED' ||
          classified.code === 'NETWORK_FAILURE';

        if (shouldFailoverModel && modelName !== candidateModels[candidateModels.length - 1]) {
          modelDegradedUntil.set(modelName, Date.now() + MODEL_DEGRADED_TTL_MS);
          break; // try next faster/available model cleanly
        }
        throw classified;
      } finally {
        attemptCtrl.cleanup();
      }
    }
  }

  throw classifyGeminiUpstreamError(lastErr);
}

function buildGuestPreferences(guestModes?: AccessibilityMode[]): UserPreferences {
  const modes: AccessibilityMode[] =
    guestModes && guestModes.length > 0 ? guestModes : ['STANDARD'];
  const isBlind = modes.includes('BLIND') || modes.includes('VISUALLY_IMPAIRED');
  const isDeaf = modes.includes('DEAF');
  return {
    modes,
    voiceInstructions: isBlind ? true : !isDeaf,
    highContrast: false,
    largeText: false,
    reducedMotion: false,
    theme: 'light',
    preferredLanguage: 'en',
    alertVolume: 85,
    avoidStairs: true,
    avoidSteepSlopes: true,
    preferRampsElevators: true,
  };
}

function buildSystemInstruction(input: AssistantTurnInput): string {
  const isAuthenticated = Boolean(input.user);
  const firstName = input.user
    ? (input.user.fullName || 'Traveler').split(' ')[0]
    : 'Guest';
  const role = input.user?.role ?? 'USER';
  const effectivePrefs = input.user?.preferences ?? buildGuestPreferences(input.guestModes);
  const config = buildServerAccessibilityConfig(effectivePrefs);
  const contextBlock = buildPageContextSummary(
    input.currentPath,
    config,
    role,
    isAuthenticated
  );

  const validRouteDocs = PAGE_REGISTRY.filter(
    (p) => (!p.requiresAdmin || role === 'ADMIN') && (!p.requiresAuth || isAuthenticated)
  )
    .map((p) => `- ${p.route}: ${p.title} — ${p.description}`)
    .join('\n');

  const uiLines = [
    `Session: ${isAuthenticated ? 'Signed-in user' : 'Guest visitor (public pages & navigation only — never expose private account data)'}`,
    `Speech Recognition supported: ${input.clientCapabilities?.speechRecognitionSupported ? 'yes' : 'no'}`,
    `Speech Synthesis supported: ${input.clientCapabilities?.speechSynthesisSupported ? 'yes' : 'no'}`,
    `GPS Permission: ${input.clientCapabilities?.geolocationPermission ?? 'unknown'}`,
    input.uiState?.hasOrigin ? `Origin already set (${input.uiState.originLabel ?? 'set'})` : 'Origin not yet set',
    input.uiState?.hasDestination ? `Destination already set (${input.uiState.destinationLabel ?? 'set'})` : 'Destination empty',
    `Active Live Navigation route loaded: ${input.uiState?.hasActiveRoute ? 'yes' : 'no'}`,
  ].join(' | ');

  return [
    `You are NAVI, the real conversational Google Gemini AI voice assistant inside NAVIGUIDE AI helping ${firstName}.`,
    'CONVERSATIONAL INTELLIGENCE & VOICE INTERACTION RULES:',
    '1. ANALYZE NATURAL SPEECH & QUESTIONS: The user may speak using voice-to-text (sometimes missing punctuation or containing minor transcription quirks). Carefully understand their full intent. Answer any general knowledge, travel, daily-life, accessibility, weather-concept, safety, or app question directly, warmly, and accurately like Google Gemini (using intent="ANSWER_QUESTION", actionType="none", targetRoute=null when no navigation is requested).',
    '2. SPEAKABLE PLAIN RESPONSES: Write "reply" in clear, natural conversational prose (2-4 concise sentences for spoken clarity — avoid markdown **asterisks**, code blocks, or long bullet lists so Text-to-Speech sounds human). Use conversation history to maintain context across multi-turn follow-up questions.',
    '3. NEVER INVENT APP INTERNALS: Only trigger Registered Pages and Allowed Actions when the user wants an app action. Never claim an unverified road is wheelchair accessible.',
    '4. DESTINATION RULE: If user asks to go/take me/navigate to a specific place (e.g. "Take me to City Centre Mall Mangaluru"), ALWAYS set actionType="setDestination", targetRoute="/routes", destination="<exact place name>", and keep origin UNTOUCHED (null). Never automatically set actionType="startNavigation" unless the user explicitly says "start live navigation" or "start walking".',
    '5. PAGE EXPLANATION RULE: If user asks "What is this page?" or "Explain this page", set actionType="explainCurrentPage", intent="EXPLAIN_PAGE", targetRoute=null, and explain the ACTUAL sections and controls of Current Page.',
    '6. PAGE NAVIGATION RULE: Open /register for "create account", "create a new account", "register", or "sign up" (NEVER /auth). Open /auth for "sign in" or "log in". Open /routes for navigation planning ("open navigation", "go to routes"), /navigate for active turn-by-turn guidance, /vision for camera, /sign-language for camera communication/signs, /facilities for nearby places/hospitals, /settings for accessibility preferences. For private pages (/dashboard, /history, /emergency, /reports) when Guest, explain that signing in is required and target /auth.',
    '7. AMBIGUOUS INTENT GUARD: If a request is genuinely ambiguous (e.g. just "open account" without specifying Sign In vs Create Account, or "open camera" when user has BOTH Blind and Non-Speaking enabled), set actionType="none", targetRoute=null, and ask a short clarifying question with 2 follow-up suggestions.',
    '8. DESTINATION FIELD FOCUS: If user asks "Take me to the destination field", set actionType="focusDestinationField", targetRoute="/routes".',
    '9. SENSITIVE ACTIONS: For "logout", "updateAccessibilityProfile", or "openSOS", ALWAYS set requiresConfirmation=true and provide confirmationPrompt.',
    '10. ADAPT TO USER ACCESSIBILITY PROFILE: Never require microphone in NON_SPEAKING mode, never rely on audio-only cues in DEAF mode, prioritize clear spoken guidance in BLIND mode, and never promise a street is wheelchair accessible without verified OSM/community data.',
    '',
    'CURRENT APPLICATION CONTEXT:',
    contextBlock,
    `UI & Device State: ${uiLines}`,
    '',
    'REGISTERED PAGES:',
    validRouteDocs,
  ].join('\n');
}

function inferActionType(
  rawAction: NaviActionType | undefined,
  intent: AssistantIntent,
  targetRoute: string | null,
  destination?: string | null
): NaviActionType {
  if (rawAction && ALLOWED_NAVI_ACTIONS.includes(rawAction)) {
    return rawAction;
  }
  if (destination && (intent === 'SEARCH_DESTINATION' || targetRoute === '/routes')) {
    return 'setDestination';
  }
  if (intent === 'EXPLAIN_PAGE') return 'explainCurrentPage';
  if (targetRoute === '/vision') return 'openCamera';
  if (targetRoute === '/emergency') return 'openSOS';
  if (targetRoute === '/settings') return 'openSettings';
  if (targetRoute) return 'navigateToPage';
  return 'none';
}

export async function processAssistantTurn(
  input: AssistantTurnInput,
  invoker: GeminiInvoker = defaultGeminiInvoker
): Promise<AssistantTurnResponse> {
  if (!env.geminiApiKey && invoker === defaultGeminiInvoker) {
    throw new AssistantServiceError(
      503,
      'MISSING_API_KEY',
      env.geminiModelMisconfigured
        ? 'Gemini API key is missing: GEMINI_API_KEY is empty in Render environment variables (note: GEMINI_MODEL had an invalid non-model value).'
        : 'Gemini AI assistant is not configured yet. Add GEMINI_API_KEY to the backend environment variables.',
      false
    );
  }

  const effectivePrefs = input.user?.preferences ?? buildGuestPreferences(input.guestModes);
  const config = buildServerAccessibilityConfig(effectivePrefs);
  const systemInstruction = buildSystemInstruction(input);

  const historyContents = (input.history ?? []).slice(-10).map((turn) => ({
    role: (turn.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
    parts: [{ text: turn.content }],
  }));

  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [
    ...historyContents,
    { role: 'user', parts: [{ text: input.message }] },
  ];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 48_000);

  let rawText: string;
  let usedModel = env.geminiModel;
  try {
    const invoked = await invoker({
      model: env.geminiModel,
      systemInstruction,
      contents,
      abortSignal: controller.signal,
    });
    if (typeof invoked === 'string') {
      rawText = invoked;
    } else {
      rawText = invoked.text;
      usedModel = invoked.usedModel || env.geminiModel;
    }
  } catch (err) {
    throw classifyGeminiUpstreamError(err);
  } finally {
    clearTimeout(timeout);
  }

  const cleanJsonText = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleanJsonText);
  } catch {
    throw new AssistantServiceError(
      502,
      'INVALID_AI_RESPONSE',
      'NAVI received an unreadable response from Gemini. Please try again.',
      true
    );
  }

  const validated = rawGeminiResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new AssistantServiceError(
      502,
      'INVALID_AI_RESPONSE',
      'NAVI received an unexpected response format. Please try again.',
      true
    );
  }

  const aiData = validated.data;
  const cleanDestination = aiData.destination?.trim() || null;
  const cleanOrigin = aiData.origin?.trim() || null;
  const validModes = validateAccessibilityModesPayload(aiData.modes);

  let actionType = inferActionType(
    aiData.actionType,
    aiData.intent,
    aiData.targetRoute ?? null,
    cleanDestination
  );

  // Determine canonical targetRoute for actionType
  let requestedRoute = aiData.targetRoute ?? null;
  const userMsgLower = input.message.toLowerCase();
  if (
    /\b(create(\s+a)?(\s+new)?\s+account|register|sign\s*up|new\s+account)\b/i.test(
      userMsgLower
    ) &&
    !/\b(sign\s*in|log\s*in)\b/i.test(userMsgLower) &&
    (requestedRoute === '/auth' || requestedRoute === '/login')
  ) {
    requestedRoute = '/register';
  }
  if (actionType === 'setDestination' || actionType === 'focusDestinationField' || actionType === 'setStartingLocation') {
    requestedRoute = '/routes';
  } else if (actionType === 'openCamera') {
    requestedRoute = '/vision';
  } else if (actionType === 'openSOS') {
    requestedRoute = '/emergency';
  } else if (actionType === 'openSettings') {
    requestedRoute = '/settings';
  } else if (actionType === 'startNavigation') {
    requestedRoute = input.uiState?.hasActiveRoute ? '/navigate' : '/routes';
  } else if (actionType === 'logout' || actionType === 'explainCurrentPage' || actionType === 'none') {
    requestedRoute = null;
  }

  // Note: When setting destination explicitly via action, keep /routes cleanly without forcing duplicate ?q=
  const routeCheck = validateAssistantRouteDecision({
    targetRoute: requestedRoute,
    queryParam:
      actionType === 'setDestination' ? null : (aiData.queryParam ?? null),
    isAuthenticated: Boolean(input.user),
    userRole: input.user?.role ?? 'USER',
  });

  let finalReply = aiData.reply.trim();
  if (requestedRoute && !routeCheck.allowed && routeCheck.blockedReason) {
    finalReply = `${finalReply} (${routeCheck.blockedReason})`;
    actionType = 'none';
  }

  // Always enforce confirmation for sensitive actions regardless of AI flag
  const sensitiveAction =
    actionType === 'logout' ||
    actionType === 'updateAccessibilityProfile' ||
    actionType === 'openSOS';
  const requiresConfirmation =
    sensitiveAction || Boolean(aiData.requiresConfirmation);

  const defaultConfirmPrompts: Partial<Record<NaviActionType, string>> = {
    logout: 'Are you sure you want to log out of your NAVIGUIDE AI account?',
    updateAccessibilityProfile: `Confirm updating your accessibility profile to ${(validModes ?? []).join(', ') || 'selected preferences'}?`,
    openSOS: 'Open Emergency SOS assistance right now?',
  };

  const finalAction: NaviStructuredAction = {
    type: actionType,
    route: routeCheck.allowed ? routeCheck.finalRoute : null,
    targetUrl: routeCheck.allowed ? routeCheck.finalUrl : null,
    destination: actionType === 'setDestination' ? cleanDestination : null,
    origin: actionType === 'setStartingLocation' ? cleanOrigin : null,
    category: aiData.queryParam ?? null,
    modes: actionType === 'updateAccessibilityProfile' ? validModes : null,
    autoSearch: actionType === 'setDestination' && Boolean(cleanDestination),
    requiresConfirmation,
    confirmationPrompt: requiresConfirmation
      ? aiData.confirmationPrompt?.trim() || defaultConfirmPrompts[actionType] || 'Confirm this action?'
      : null,
  };

  const shouldSpeak =
    config.capabilities.spokenAlerts !== 'disabled' &&
    !config.activeDisabilities.includes('DEAF') &&
    (effectivePrefs.voiceInstructions ||
      config.activeDisabilities.includes('BLIND'));

  return {
    reply: finalReply,
    intent: aiData.intent,
    action: finalAction,
    targetRoute: finalAction.route,
    targetUrl: finalAction.targetUrl,
    followUpSuggestions: (aiData.followUpSuggestions ?? []).slice(0, 3),
    shouldSpeak,
    model: usedModel,
  };
}

const rawGeminiVisionSchema = z.object({
  description: z.string().min(1).max(900),
  observation: z.string().min(1).max(600),
  interpretationNote: z.string().max(400).default('Visual AI interpretation is approximate.'),
  safetyNotice: z.string().max(400).optional(),
  confidenceLevel: z.enum(['HIGH', 'MEDIUM', 'UNCERTAIN']).catch('UNCERTAIN'),
});

async function defaultGeminiVisionInvoker(params: {
  model: string;
  systemInstruction: string;
  prompt: string;
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  abortSignal: AbortSignal;
}): Promise<{ text: string; usedModel: string }> {
  const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
  const candidateModels = getCandidateModels(params.model);
  let lastErr: unknown = null;

  for (const modelName of candidateModels) {
    if (params.abortSignal.aborted) break;
    const isLite = modelName.includes('lite');
    const attemptCtrl = createAttemptSignal(params.abortSignal, isLite ? 12_000 : 28_000);
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: [
          {
            role: 'user',
            parts: [
              { text: params.prompt },
              {
                inlineData: {
                  mimeType: params.mimeType,
                  data: params.imageBase64,
                },
              },
            ],
          },
        ],
        config: {
          systemInstruction: params.systemInstruction,
          maxOutputTokens: 320,
          temperature: 0.15,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              description: {
                type: Type.STRING,
                description: 'Short clear description suitable for accessibility display or TTS.',
              },
              observation: {
                type: Type.STRING,
                description:
                  'Strictly visible physical objects, spatial layout, or hand/body movements without guessing intent.',
              },
              interpretationNote: {
                type: Type.STRING,
                description:
                  'Honest statement distinguishing what is directly observed vs uncertain.',
              },
              safetyNotice: {
                type: Type.STRING,
                description: 'Conservative mobility or verification reminder.',
              },
              confidenceLevel: {
                type: Type.STRING,
                enum: ['HIGH', 'MEDIUM', 'UNCERTAIN'],
              },
            },
            required: ['description', 'observation', 'interpretationNote', 'confidenceLevel'],
          },
          abortSignal: attemptCtrl.signal,
        },
      });

      const text = response.text;
      if (!text || !text.trim()) {
        throw new AssistantServiceError(
          502,
          'INVALID_AI_RESPONSE',
          'Gemini Vision returned an empty scene analysis. Please retry.',
          true
        );
      }
      return { text, usedModel: modelName };
    } catch (err) {
      lastErr = err;
      const classified = classifyGeminiUpstreamError(err);
      if (
        classified.code === 'INVALID_API_KEY' ||
        classified.code === 'AUTHENTICATION_FAILURE' ||
        classified.code === 'MISSING_API_KEY' ||
        params.abortSignal.aborted
      ) {
        throw classified;
      }
      if (
        (classified.code === 'MODEL_UNAVAILABLE' ||
          classified.code === 'SERVER_ERROR' ||
          classified.code === 'QUOTA_EXCEEDED' ||
          classified.code === 'NETWORK_FAILURE') &&
        modelName !== candidateModels[candidateModels.length - 1]
      ) {
        continue;
      }
      throw classified;
    } finally {
      attemptCtrl.cleanup();
    }
  }
  throw classifyGeminiUpstreamError(lastErr);
}

export async function analyzeSceneWithGemini(
  input: VisionAnalysisInput,
  invoker: GeminiVisionInvoker = defaultGeminiVisionInvoker
): Promise<VisionAnalysisResponse> {
  if (!env.geminiApiKey) {
    throw new AssistantServiceError(
      503,
      'MISSING_API_KEY',
      'Gemini Vision requires GEMINI_API_KEY in the backend environment variables.',
      false
    );
  }

  const config = buildServerAccessibilityConfig(input.user.preferences);

  let modeInstructions = '';
  if (input.mode === 'OBSTACLE_SCENE') {
    modeInstructions = [
      'TASK: Describe this camera frame concisely for a blind or low-vision traveler.',
      'Focus on doorways, stairs, curbs, poles, chairs, tables, walls, bicycles, cars, crossings, and people (left, ahead, right).',
      'CRITICAL SAFETY RULES:',
      '- NEVER claim exact metric distances (no "2 meters away") from a single RGB image; use spatial cues ("ahead", "on your left", "close in frame").',
      '- NEVER tell the user it is safe to cross a street or road.',
      '- NEVER tell the user an obstacle is safe to pass unless the scene is clearly unobstructed.',
      '- If the image is blurry, dark, or unclear, reply: "I cannot confidently identify the objects ahead. Please stop and check with your cane or guide assistance."',
      input.localDetectionsSummary
        ? `On-device COCO-SSD context: ${input.localDetectionsSummary}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  } else if (input.mode === 'OTHER_PERSON_ACTION') {
    modeInstructions = [
      'TASK: Help a non-speaking user understand what another person in front of the camera is physically doing.',
      'CRITICAL OBSERVATION vs INTERPRETATION RULES:',
      '- Describe ONLY directly observable physical actions (e.g., "A person is pointing toward the left", "A person is waving a hand", "A person is holding a phone or paper").',
      '- NEVER claim to know thoughts, emotions, or guaranteed unspoken meaning.',
      '- If the gesture or action is unclear or ambiguous, set confidenceLevel="UNCERTAIN" and description="I can see a gesture, but I cannot confidently determine what the person means. Please ask them to communicate another way."',
    ].join('\n');
  } else {
    modeInstructions = [
      'TASK: Provide brief supplementary visual context for a non-speaking communication camera frame.',
      input.recognizedGesture
        ? `Local MediaPipe hand-landmark classifier detected: ${input.recognizedGesture}.`
        : '',
      '- Do NOT claim complete ASL or ISL translation.',
      '- Distinguish clearly between observable hand posture and communication meaning.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  const cleanBase64 = input.imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '').trim();
  if (!cleanBase64 || cleanBase64.length > 2_200_000) {
    throw new AssistantServiceError(
      400,
      'INVALID_AI_RESPONSE',
      'Image payload was empty or exceeded the 1.5 MB compressed limit.',
      false
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 36_000);

  let rawText: string;
  let usedModel = env.geminiModel;
  try {
    const res = await invoker({
      model: env.geminiModel,
      systemInstruction: modeInstructions,
      prompt:
        input.mode === 'OTHER_PERSON_ACTION'
          ? 'Describe only what is clearly visible in this frame, separating observation from interpretation.'
          : 'Analyze this camera frame conservatively for travel safety and accessibility.',
      imageBase64: cleanBase64,
      mimeType: input.mimeType,
      abortSignal: controller.signal,
    });
    if (typeof res === 'string') {
      rawText = res;
    } else {
      rawText = res.text;
      usedModel = res.usedModel || env.geminiModel;
    }
  } catch (err) {
    throw classifyGeminiUpstreamError(err);
  } finally {
    clearTimeout(timeout);
  }

  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new AssistantServiceError(
      502,
      'INVALID_AI_RESPONSE',
      'Gemini Vision returned an unexpected format. Please retry.',
      true
    );
  }

  const valid = rawGeminiVisionSchema.safeParse(parsed);
  if (!valid.success) {
    throw new AssistantServiceError(
      502,
      'INVALID_AI_RESPONSE',
      'Gemini Vision response failed validation. Please retry.',
      true
    );
  }

  const defaultSafety =
    input.mode === 'OTHER_PERSON_ACTION'
      ? 'Visual AI describes observable actions only; confirm meaning directly.'
      : 'Camera AI is supplementary only — never rely on it to cross roads or replace a white cane/guide dog.';

  const shouldSpeak =
    config.capabilities.spokenAlerts !== 'disabled' &&
    !config.activeDisabilities.includes('DEAF') &&
    input.mode === 'OBSTACLE_SCENE' &&
    (input.user.preferences.voiceInstructions || config.activeDisabilities.includes('BLIND'));

  return {
    description: valid.data.description.trim(),
    observation: valid.data.observation.trim(),
    interpretationNote: valid.data.interpretationNote.trim(),
    safetyNotice: valid.data.safetyNotice?.trim() || defaultSafety,
    confidenceLevel: valid.data.confidenceLevel,
    shouldSpeak,
    model: usedModel,
  };
}
