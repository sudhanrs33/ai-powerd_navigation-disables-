import { env } from '../config/env.js';

export interface PythonVisionStatus {
  configured: boolean;
  available: boolean;
  engine: string;
  opencvVersion?: string;
  mediapipeVersion?: string;
  models?: {
    objectDetectorReady: boolean;
    handLandmarkerReady: boolean;
  };
  message: string;
}

export interface PythonObstacleDetection {
  id: string;
  trackId?: string;
  label: string;
  confidence: number;
  bbox: [number, number, number, number];
  position: 'LEFT' | 'CENTER' | 'RIGHT';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  riskLevel?: 'INFORMATIONAL' | 'CAUTION' | 'WARNING' | 'CRITICAL';
  movementState?: string;
  distanceBand?: 'IMMEDIATE' | 'NEAR' | 'MID' | 'FAR' | 'UNKNOWN';
  inCorridor?: boolean;
  framesTracked?: number;
  alertMessage: string;
  source: 'PYTHON_MEDIAPIPE' | 'PYTHON_OPENCV_HAZARD';
}

export interface PythonStabilizationInfo {
  status: string;
  shakeLevel: 'LOW' | 'MODERATE' | 'HIGH';
  shakeMagnitudePx: number;
  egoShiftPx: [number, number];
  egoRotationDeg: number;
  featureCount: number;
  inlierRatio: number;
  smoothedApplied: boolean;
}

export interface PythonCorridorAnalysis {
  pathStatus: 'CLEAR' | 'CAUTION' | 'BLOCKED_WARNING' | 'BLOCKED_CRITICAL' | 'UNCERTAIN';
  corridorClear: boolean;
  freeCorridorSummary: string;
  regions: {
    leftCount: number;
    centerCount: number;
    rightCount: number;
  };
  suggestedShift: 'SLIGHTLY_LEFT' | 'SLIGHTLY_RIGHT' | null;
  stairsDetected?: boolean;
  roadEdgeDetected?: boolean;
  potholeRisk?: boolean;
}

export interface PythonVoiceAlert {
  shouldSpeak: boolean;
  interrupt: boolean;
  priority: 'INFORMATIONAL' | 'CAUTION' | 'WARNING' | 'CRITICAL';
  message: string;
  hapticPattern: number[] | null;
  reason: string;
}

export interface PythonPipelineMetrics {
  processingMs: number;
  avgProcessingMs: number;
  estimatedFps: number;
  recommendedCaptureWidth: number;
  frameNumber: number;
  activeTracks: number;
  droppedFrames: number;
}

export type CameraGuidanceStatus =
  | 'OK'
  | 'BLOCKED'
  | 'TOO_DARK'
  | 'TOO_CLOSE'
  | 'POINTING_UP'
  | 'POINTING_DOWN'
  | 'TILTED_SIDEWAYS'
  | 'BLURRY';

export interface CameraGuidanceResult {
  status: CameraGuidanceStatus;
  isUsable: boolean;
  message: string | null;
  brightness: number;
  sharpness: number;
  contrastStd: number;
  edgeDensity?: number;
}

export interface PythonObstacleResponse {
  sessionId?: string;
  width: number;
  height: number;
  brightness: number;
  sharpness: number;
  lowQualityWarning: string | null;
  cameraGuidance?: CameraGuidanceResult;
  cameraStatus?: string;
  stabilization?: PythonStabilizationInfo;
  corridorAnalysis?: PythonCorridorAnalysis;
  voiceAlert?: PythonVoiceAlert;
  metrics?: PythonPipelineMetrics;
  detections: PythonObstacleDetection[];
  processingMs: number;
  engine: string;
}

export interface PythonDescribeSceneResponse {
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
}

export interface PythonExpressionCue {
  faceDetected: boolean;
  cue: string;
  confidence: number;
  uncertain: boolean;
  disclaimer: string;
}

export interface PythonHandResponse {
  handDetected: boolean;
  landmarks: Array<{ x: number; y: number; z?: number }>;
  gesture: string;
  phrase: string;
  confidence: number;
  uncertain: boolean;
  details: string;
  expressionCue?: PythonExpressionCue;
  processingMs: number;
  engine: string;
}

export class PythonVisionServiceError extends Error {
  statusCode: number;
  code: 'PYTHON_VISION_UNAVAILABLE' | 'PYTHON_VISION_ERROR' | 'INVALID_IMAGE';
  retryable: boolean;

  constructor(
    statusCode: number,
    code: 'PYTHON_VISION_UNAVAILABLE' | 'PYTHON_VISION_ERROR' | 'INVALID_IMAGE',
    message: string,
    retryable = true
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = retryable;
  }
}

export async function checkPythonVisionHealth(
  fetchFn: typeof fetch = fetch
): Promise<PythonVisionStatus> {
  if (!env.pythonVisionUrl) {
    return {
      configured: false,
      available: false,
      engine: 'python-opencv-mediapipe',
      message:
        'Python CV server URL (PYTHON_VISION_URL) is not configured in this environment. Browser on-device detection remains active.',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetchFn(`${env.pythonVisionUrl.replace(/\/+$/, '')}/health`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        configured: true,
        available: false,
        engine: 'python-opencv-mediapipe',
        message: `Python CV service responded with HTTP ${res.status}.`,
      };
    }
    const data = (await res.json()) as {
      status?: string;
      engine?: string;
      opencvVersion?: string;
      mediapipeVersion?: string;
      models?: { objectDetectorReady?: boolean; handLandmarkerReady?: boolean };
    };
    return {
      configured: true,
      available: data.status === 'ok',
      engine: data.engine ?? 'python-opencv-mediapipe',
      opencvVersion: data.opencvVersion,
      mediapipeVersion: data.mediapipeVersion,
      models: {
        objectDetectorReady: Boolean(data.models?.objectDetectorReady),
        handLandmarkerReady: Boolean(data.models?.handLandmarkerReady),
      },
      message:
        data.status === 'ok'
          ? 'Python CV engine (OpenCV + MediaPipe) is online and ready.'
          : 'Python CV engine is starting up or degraded.',
    };
  } catch {
    return {
      configured: true,
      available: false,
      engine: 'python-opencv-mediapipe',
      message:
        'Python CV server is offline. Start it with "npm run dev:python" or use Browser On-Device mode.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function postPythonVision<T>(
  endpointPath: string,
  body: Record<string, unknown>,
  timeoutMs: number,
  fetchFn: typeof fetch = fetch
): Promise<T> {
  if (!env.pythonVisionUrl) {
    throw new PythonVisionServiceError(
      503,
      'PYTHON_VISION_UNAVAILABLE',
      'Python CV server URL is not configured on the backend.',
      false
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${env.pythonVisionUrl.replace(/\/+$/, '')}${endpointPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new PythonVisionServiceError(
        res.status >= 500 ? 503 : 400,
        res.status === 400 ? 'INVALID_IMAGE' : 'PYTHON_VISION_ERROR',
        errText || `Python CV service error (${res.status})`,
        res.status >= 500
      );
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof PythonVisionServiceError) throw err;
    throw new PythonVisionServiceError(
      503,
      'PYTHON_VISION_UNAVAILABLE',
      'Python CV server could not be reached. Ensure "npm run dev:python" is running or switch to Browser On-Device detection.',
      true
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function analyzePythonObstacles(
  params: { imageBase64: string; specializedScan?: boolean; sessionId?: string },
  fetchFn: typeof fetch = fetch
): Promise<PythonObstacleResponse> {
  return postPythonVision<PythonObstacleResponse>(
    '/vision/obstacles',
    {
      image_base64: params.imageBase64,
      specialized_scan: Boolean(params.specializedScan ?? true),
      session_id: params.sessionId ?? 'default',
    },
    6000,
    fetchFn
  );
}

export async function resetPythonVisionSession(
  sessionId = 'default',
  fetchFn: typeof fetch = fetch
): Promise<{ reset: boolean; sessionId: string }> {
  return postPythonVision<{ reset: boolean; sessionId: string }>(
    '/vision/reset',
    { session_id: sessionId },
    3000,
    fetchFn
  );
}

export async function describePythonScene(
  params: {
    imageBase64: string;
    question?: string;
    sessionId?: string;
    userConsentConfirmed: true;
  },
  fetchFn: typeof fetch = fetch
): Promise<PythonDescribeSceneResponse> {
  return postPythonVision<PythonDescribeSceneResponse>(
    '/vision/describe-scene',
    {
      image_base64: params.imageBase64,
      question: params.question,
      session_id: params.sessionId ?? 'default',
      user_consent_confirmed: true,
    },
    14000,
    fetchFn
  );
}

export async function analyzePythonHands(
  params: { imageBase64: string; motionSpanX?: number; includeExpressionCues?: boolean },
  fetchFn: typeof fetch = fetch
): Promise<PythonHandResponse> {
  return postPythonVision<PythonHandResponse>(
    '/vision/hands',
    {
      image_base64: params.imageBase64,
      motion_span_x: Number(params.motionSpanX ?? 0),
      include_expression_cues: Boolean(params.includeExpressionCues ?? false),
    },
    5000,
    fetchFn
  );
}
