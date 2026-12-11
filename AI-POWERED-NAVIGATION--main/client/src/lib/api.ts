import type {
  AccessibilityFacility,
  AccessibilityMode,
  AccessibilityReport,
  AdminDashboardStats,
  AssistantChatResponse,
  EmergencyEvent,
  FacilityCategory,
  GeminiHealthStatus,
  GeocodeResult,
  NavigationHistoryItem,
  ObstacleDetectionRecord,
  PublicUser,
  PythonHandResponse,
  PythonObstacleResponse,
  PythonVisionStatus,
  ReportCategory,
  ReverseGeocodeResult,
  SavedDestination,
  SavedPhrase,
  ScoredRouteOption,
  TrustedContact,
  UserFeedback,
  UserPreferences,
  UserRole,
  VerificationStatus,
  VisionAnalysisResult,
} from '../types';

function resolveApiBase(): string {
  const raw = import.meta.env.VITE_API_URL?.trim();
  if (raw && raw !== '/api') {
    const clean = raw.replace(/\/+$/, '');
    if (clean.endsWith('/api')) return clean;
    return `${clean}/api`;
  }
  if (
    typeof window !== 'undefined' &&
    window.location.hostname === 'ai-powered-navigation.vercel.app'
  ) {
    return 'https://naviguide-api-skf9.onrender.com/api';
  }
  return '/api';
}

export class ApiError extends Error {
  status: number;
  code?: string;
  retryable: boolean;
  fieldErrors?: Record<string, string>;

  constructor(
    message: string,
    status: number,
    options?: {
      code?: string;
      retryable?: boolean;
      fieldErrors?: Record<string, string>;
    }
  ) {
    super(message);
    this.status = status;
    this.code = options?.code;
    this.retryable = Boolean(options?.retryable);
    this.fieldErrors = options?.fieldErrors;
  }
}

const API_BASE = resolveApiBase();
const TOKEN_KEY = 'naviguide_auth_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  const externalSignal = init?.signal;
  const timeoutCtrl = new AbortController();
  const timeoutId =
    typeof window !== 'undefined'
      ? window.setTimeout(() => timeoutCtrl.abort(), 35_000)
      : null;
  const onExternalAbort = () => timeoutCtrl.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      timeoutCtrl.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: timeoutCtrl.signal,
      headers,
    });
  } catch (err) {
    if (timeoutCtrl.signal.aborted && !externalSignal?.aborted) {
      throw new ApiError(
        'The server took too long to respond (timeout after 35s). Please tap Retry.',
        504,
        { code: 'REQUEST_TIMEOUT', retryable: true }
      );
    }
    throw new Error(
      `Unable to connect to the server (${API_BASE}). Please check your internet connection, wait a moment if the backend is waking up, or verify CORS settings.`
    );
  } finally {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!res.ok) {
        throw new Error(`Server returned status ${res.status}. Please try again shortly.`);
      }
      throw new Error('Received an unexpected non-JSON response from the server.');
    }
  }

  if (!res.ok) {
    const fieldErrors: Record<string, string> = {};
    const detailMessages: string[] = [];
    if (Array.isArray(data.details)) {
      for (const item of data.details) {
        if (item && typeof item === 'object') {
          const path = typeof (item as { path?: unknown }).path === 'string'
            ? (item as { path: string }).path
            : '';
          const msg = typeof (item as { message?: unknown }).message === 'string'
            ? (item as { message: string }).message
            : '';
          if (msg) {
            detailMessages.push(msg);
            if (path && !fieldErrors[path]) {
              fieldErrors[path] = msg;
            }
          }
        }
      }
    }

    const rawError =
      typeof data.error === 'string' && data.error ? data.error : '';
    const errorMsg =
      rawError && rawError !== 'Validation failed'
        ? rawError
        : detailMessages.length > 0
          ? detailMessages.join(' ')
          : rawError || `Request failed (${res.status})`;

    const code = typeof data.code === 'string' ? data.code : undefined;
    const retryable =
      typeof data.retryable === 'boolean'
        ? data.retryable
        : res.status === 429 || res.status >= 502;
    throw new ApiError(errorMsg, res.status, {
      code,
      retryable,
      fieldErrors: Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
    });
  }
  return data as T;
}

export const api = {
  auth: {
    register: (payload: {
      email: string;
      password: string;
      fullName: string;
      modes?: AccessibilityMode[];
      onboarded?: boolean;
      onboardingStatus?: 'PENDING' | 'COMPLETED' | 'SKIPPED';
    }) =>
      request<{ user: PublicUser; token: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    login: (payload: { email: string; password: string }) =>
      request<{ user: PublicUser; token: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    me: () => request<{ user: PublicUser }>('/auth/me'),
    getPreferences: () =>
      request<{
        userId: string;
        onboarded: boolean;
        onboardingStatus: 'PENDING' | 'COMPLETED' | 'SKIPPED';
        preferences: UserPreferences;
        updatedAt: string;
      }>('/auth/preferences'),
    getProfileConfig: () =>
      request<{
        userId: string;
        onboarded: boolean;
        onboardingStatus: 'PENDING' | 'COMPLETED' | 'SKIPPED';
        preferences: UserPreferences;
        profileConfig: Record<string, unknown>;
        updatedAt: string;
      }>('/auth/preferences/config'),
    updatePreferences: (
      payload: Partial<UserPreferences> & { fullName?: string; onboarded?: boolean }
    ) =>
      request<{ user: PublicUser; preferences?: UserPreferences; updatedAt?: string }>(
        '/auth/preferences',
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      ),
    patchPreferences: (
      payload: Partial<UserPreferences> & { fullName?: string; onboarded?: boolean }
    ) =>
      request<{ user: PublicUser; preferences: UserPreferences; updatedAt: string }>(
        '/auth/preferences',
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),
    updateProfiles: (payload: {
      modes: AccessibilityMode[];
      activeExperience?: UserPreferences['activeExperience'];
      onboarded?: boolean;
      onboardingStatus?: 'PENDING' | 'COMPLETED' | 'SKIPPED';
    }) =>
      request<{ user: PublicUser; preferences: UserPreferences; updatedAt: string }>(
        '/auth/preferences/profiles',
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),
    changePassword: (payload: { currentPassword: string; newPassword: string }) =>
      request<{ updated: boolean }>('/auth/password', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
  },

  routes: {
    plan: (payload: {
      origin: { lat: number; lng: number; label: string };
      destination: { lat: number; lng: number; label: string };
      mode: AccessibilityMode;
      preferences?: Partial<UserPreferences>;
    }) =>
      request<{ routes: ScoredRouteOption[] }>('/routes/plan', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    reroute: (payload: {
      origin: { lat: number; lng: number; label: string };
      destination: { lat: number; lng: number; label: string };
      mode: AccessibilityMode;
      blockedPoint: {
        lat: number;
        lng: number;
        reason: string;
        category: ReportCategory;
      };
      currentRouteCoordinates?: Array<[number, number]>;
    }) =>
      request<{
        affectedSegmentDetected: boolean;
        report: AccessibilityReport;
        recommendedRoute: ScoredRouteOption;
        alternatives: ScoredRouteOption[];
        voiceWarning: string;
        rerouteReason: string;
      }>('/routes/reroute', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    geocode: (
      query: string,
      opts?: { lat?: number; lng?: number; limit?: number }
    ) => {
      const parts = [`q=${encodeURIComponent(query)}`];
      if (opts?.lat !== undefined) parts.push(`lat=${encodeURIComponent(String(opts.lat))}`);
      if (opts?.lng !== undefined) parts.push(`lng=${encodeURIComponent(String(opts.lng))}`);
      if (opts?.limit !== undefined) parts.push(`limit=${encodeURIComponent(String(opts.limit))}`);
      return request<{
        results: GeocodeResult[];
        source: string;
        providerStatus?: 'OK' | 'DEGRADED' | 'RATE_LIMITED' | 'UNAVAILABLE';
        approximateSuggestionsOnly?: boolean;
        message?: string;
      }>(`/routes/geocode?${parts.join('&')}`);
    },
    reverseGeocode: (lat: number, lng: number) =>
      request<ReverseGeocodeResult>(
        `/routes/reverse-geocode?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`
      ),
  },

  facilities: {
    list: (params?: {
      category?: FacilityCategory;
      lat?: number;
      lng?: number;
      radius?: number;
    }) => {
      const qs = new URLSearchParams();
      if (params?.category) qs.set('category', params.category);
      if (params?.lat !== undefined) qs.set('lat', String(params.lat));
      if (params?.lng !== undefined) qs.set('lng', String(params.lng));
      if (params?.radius !== undefined) qs.set('radius', String(params.radius));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return request<{ facilities: AccessibilityFacility[] }>(`/facilities${suffix}`);
    },
    create: (payload: {
      name: string;
      category: FacilityCategory;
      address: string;
      latitude: number;
      longitude: number;
      details: string;
    }) =>
      request<{ facility: AccessibilityFacility }>('/facilities', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    addReview: (id: string, payload: { rating: number; comment: string }) =>
      request<{ facility: AccessibilityFacility }>(`/facilities/${id}/reviews`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    osmNearby: (
      lat: number,
      lng: number,
      radius = 2000,
      category?: FacilityCategory
    ) =>
      request<{
        osmFacilities: AccessibilityFacility[];
        available: boolean;
        message?: string;
      }>('/facilities/osm-nearby', {
        method: 'POST',
        body: JSON.stringify({ lat, lng, radius, ...(category ? { category } : {}) }),
      }),
  },

  reports: {
    list: (status?: VerificationStatus) =>
      request<{ reports: AccessibilityReport[] }>(
        status ? `/reports?status=${encodeURIComponent(status)}` : '/reports'
      ),
    create: (payload: {
      category: ReportCategory;
      description: string;
      latitude: number;
      longitude: number;
      address?: string;
      photo?: { mimeType: string; dataUrl: string };
    }) =>
      request<{ report: AccessibilityReport }>('/reports', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    syncBatch: (
      reports: Array<{
        category: ReportCategory;
        description: string;
        latitude: number;
        longitude: number;
        address?: string;
        photo?: { mimeType: string; dataUrl: string };
      }>
    ) =>
      request<{ synced: AccessibilityReport[]; count: number }>('/reports/sync', {
        method: 'POST',
        body: JSON.stringify({ reports }),
      }),
  },

  history: {
    list: () => request<{ history: NavigationHistoryItem[] }>('/history'),
    create: (payload: Omit<NavigationHistoryItem, 'id' | 'userId' | 'createdAt'>) =>
      request<{ entry: NavigationHistoryItem }>('/history', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    clear: () =>
      request<{ deleted: boolean; deletedCount: number }>('/history', {
        method: 'DELETE',
      }),
    listDestinations: () =>
      request<{ destinations: SavedDestination[] }>('/history/destinations'),
    saveDestination: (payload: {
      label: string;
      address: string;
      latitude: number;
      longitude: number;
      category?: string;
    }) =>
      request<{ destination: SavedDestination }>('/history/destinations', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    deleteDestination: (id: string) =>
      request<{ deleted: boolean }>(`/history/destinations/${id}`, {
        method: 'DELETE',
      }),
  },

  detections: {
    list: () => request<{ detections: ObstacleDetectionRecord[] }>('/detections'),
    create: (payload: {
      label: string;
      confidence: number;
      position: 'LEFT' | 'CENTER' | 'RIGHT';
      source: 'TFJS_COCO_SSD' | 'SIMULATED_DEMO';
      latitude?: number | null;
      longitude?: number | null;
      snapshotNote?: string | null;
    }) =>
      request<{ detection: ObstacleDetectionRecord }>('/detections', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },

  admin: {
    stats: () =>
      request<{
        stats: AdminDashboardStats;
        reports: AccessibilityReport[];
        facilities: AccessibilityFacility[];
        users?: PublicUser[];
        feedback?: UserFeedback[];
      }>('/admin/stats'),
    listUsers: () => request<{ users: PublicUser[] }>('/admin/users'),
    updateUserRole: (id: string, role: UserRole) =>
      request<{ user: PublicUser }>(`/admin/users/${id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }),
    moderateReport: (
      id: string,
      payload: { status: VerificationStatus; adminNote?: string }
    ) =>
      request<{ report: AccessibilityReport }>(`/admin/reports/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    moderateFacility: (
      id: string,
      payload: { status: VerificationStatus; adminNote?: string }
    ) =>
      request<{ facility: AccessibilityFacility }>(`/admin/facilities/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    moderateFeedback: (
      id: string,
      payload: { status: UserFeedback['status']; adminNote?: string }
    ) =>
      request<{ feedback: UserFeedback }>(`/admin/feedback/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
  },

  emergency: {
    listContacts: () => request<{ contacts: TrustedContact[] }>('/emergency/contacts'),
    createContact: (payload: {
      contactName: string;
      contactDetails: string;
      relationship?: string;
      permissionSettings?: { shareLocation: boolean; allowEmergencyAlerts: boolean };
    }) =>
      request<{ contact: TrustedContact }>('/emergency/contacts', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    deleteContact: (id: string) =>
      request<{ deleted: boolean }>(`/emergency/contacts/${id}`, {
        method: 'DELETE',
      }),
    listEvents: () => request<{ events: EmergencyEvent[] }>('/emergency/events'),
    triggerSos: (payload: {
      method: 'TEXT' | 'VOICE' | 'ONE_TAP';
      message: string;
      latitude?: number | null;
      longitude?: number | null;
      locationShared: boolean;
    }) =>
      request<{ event: EmergencyEvent; deliveryNotice: string }>('/emergency/sos', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    cancelSos: (id: string) =>
      request<{ event: EmergencyEvent }>(`/emergency/sos/${id}/cancel`, {
        method: 'PATCH',
      }),
  },

  communication: {
    listPhrases: () => request<{ phrases: SavedPhrase[] }>('/communication/phrases'),
    createPhrase: (payload: {
      phrase: string;
      category?: string;
      isQuickButton?: boolean;
    }) =>
      request<{ phrase: SavedPhrase }>('/communication/phrases', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    deletePhrase: (id: string) =>
      request<{ deleted: boolean }>(`/communication/phrases/${id}`, {
        method: 'DELETE',
      }),
    suggest: (draft: string, context?: string) =>
      request<{
        draft: string;
        suggestions: string[];
        requiresUserConfirmation: boolean;
      }>('/communication/suggest', {
        method: 'POST',
        body: JSON.stringify({ draft, context }),
      }),
  },

  feedback: {
    list: () => request<{ feedback: UserFeedback[] }>('/feedback'),
    create: (payload: {
      category: UserFeedback['category'];
      message: string;
      rating: number;
    }) =>
      request<{ feedback: UserFeedback }>('/feedback', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },

  assistant: {
    health: (refresh = false) =>
      request<GeminiHealthStatus & { service: string }>(
        refresh ? '/assistant/health?refresh=1' : '/assistant/health'
      ),
    status: (refresh = false) =>
      request<
        GeminiHealthStatus & {
          assistantName?: string;
          isGuest?: boolean;
          envKeyPresent?: boolean;
          allowedActions?: string[];
          allowedRoutes: Array<{ route: string; title: string }>;
        }
      >(refresh ? '/assistant/status?refresh=1' : '/assistant/status'),
    chat: (payload: {
      message: string;
      currentPath: string;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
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
    }) =>
      request<AssistantChatResponse>('/assistant/chat', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    analyzeVision: (payload: {
      imageBase64: string;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      mode: 'OBSTACLE_SCENE' | 'OTHER_PERSON_ACTION' | 'GESTURE_CONTEXT';
      userConsentConfirmed: true;
      localDetectionsSummary?: string;
      recognizedGesture?: string;
    }) =>
      request<VisionAnalysisResult>('/assistant/vision', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },

  vision: {
    pythonStatus: () => request<PythonVisionStatus>('/vision/python-status'),
    pythonObstacles: (payload: {
      imageBase64: string;
      specializedScan?: boolean;
      sessionId?: string;
    }) =>
      request<PythonObstacleResponse>('/vision/python-obstacles', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    pythonReset: (sessionId?: string) =>
      request<{ reset: boolean; sessionId: string }>('/vision/python-reset', {
        method: 'POST',
        body: JSON.stringify({ sessionId }),
      }),
    pythonDescribeScene: (payload: {
      imageBase64: string;
      question?: string;
      sessionId?: string;
      userConsentConfirmed: true;
    }) =>
      request<{
        available: boolean;
        fallbackUsed: boolean;
        description: string;
        observation: string;
        interpretationNote: string;
        safetyNotice: string;
        confidenceLevel: 'HIGH' | 'MEDIUM' | 'UNCERTAIN';
        shouldSpeak: boolean;
        model: string;
        cached?: boolean;
        error?: string;
      }>('/vision/python-describe-scene', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    pythonHands: (payload: {
      imageBase64: string;
      motionSpanX?: number;
      includeExpressionCues?: boolean;
    }) =>
      request<PythonHandResponse>('/vision/python-hands', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },
};
