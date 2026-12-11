import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Eye,
  Loader2,
  Pause,
  Play,
  Scan,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Badge, Button, Card, EmptyState } from '../components/ui/Primitives';
import { useAccessibility, useAccessibilityConfig } from '../contexts/AccessibilityContext';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../lib/api';
import {
  analyzeVideoFrameVisibility,
  captureCompressedVideoFrame,
  detectWithCocoSsd,
  evaluateDeviceTiltGuidance,
  generateSimulatedDemoDetections,
  loadCocoSsdDetector,
  scanSpecializedGroundHazards,
  type DetectedObstacle,
  type DeviceOrientationReading,
  type VisionModelStatus,
} from '../lib/visionAdapter';
import type {
  CameraGuidanceResult,
  PythonObstacleResponse,
  PythonVisionStatus,
  VisionAnalysisResult,
} from '../types';
import {
  buildPersonalizedAlert,
  type PersonalizedAlert,
} from '../lib/alertEngine';
import { speakText } from '../lib/speech';

export function VisionAssistantPage() {
  const [searchParams] = useSearchParams();
  const { user, updatePreferences } = useAuth();
  const { preferences, resolvedExperience, pushVisualAlert, announce } = useAccessibility();
  const config = useAccessibilityConfig();
  const queryClient = useQueryClient();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const sceneTimerRef = useRef<number | null>(null);
  const isScanningRef = useRef(false);
  const lastSpokenMapRef = useRef<Map<string, number>>(new Map());
  const lastGeminiAtRef = useRef<number>(0);
  const orientationRef = useRef<DeviceOrientationReading>({ beta: null, gamma: null });
  const badGuidanceStreakRef = useRef(0);
  const okGuidanceStreakRef = useRef(0);
  const wasBadAngleRef = useRef(false);
  const lastGuidanceVoiceRef = useRef<{ status: string; at: number }>({ status: 'OK', at: 0 });
  const visionSessionIdRef = useRef(`cam_${Math.random().toString(36).slice(2, 10)}`);
  const captureMaxWidthRef = useRef(640);
  const pythonVoiceHandledRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [scanPaused, setScanPaused] = useState(false);
  const [streamResolution, setStreamResolution] = useState<string | null>(null);
  const [cvEngine, setCvEngine] = useState<'BROWSER' | 'PYTHON'>('BROWSER');
  const [pythonStatus, setPythonStatus] = useState<PythonVisionStatus | null>(null);
  const [pythonLatencyMs, setPythonLatencyMs] = useState<number | null>(null);
  const [pythonStabilization, setPythonStabilization] = useState<
    PythonObstacleResponse['stabilization'] | null
  >(null);
  const [pythonCorridor, setPythonCorridor] = useState<
    PythonObstacleResponse['corridorAnalysis'] | null
  >(null);
  const [pythonMetrics, setPythonMetrics] = useState<PythonObstacleResponse['metrics'] | null>(
    null
  );
  const [cameraGuidance, setCameraGuidance] = useState<CameraGuidanceResult | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [voiceAlerts, setVoiceAlerts] = useState(config.spokenAlerts !== 'disabled');
  const [specializedScan, setSpecializedScan] = useState(true);
  const [continuousScan, setContinuousScan] = useState(false);
  const [localOnlyMode, setLocalOnlyMode] = useState(
    !(preferences.assistantPreferences?.allowGeminiVision ?? false)
  );
  const [geminiConsent, setGeminiConsent] = useState(
    preferences.assistantPreferences?.allowGeminiVision ?? false
  );
  const [autoSceneDescribe, setAutoSceneDescribe] = useState(false);
  const [sceneLoading, setSceneLoading] = useState(false);
  const [sceneResult, setSceneResult] = useState<VisionAnalysisResult | null>(null);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [latestAlert, setLatestAlert] = useState<PersonalizedAlert | null>(null);
  const [modelStatus, setModelStatus] = useState<VisionModelStatus>({
    state: 'IDLE',
    message: 'AI model loads when camera starts.',
  });
  const [detectorModel, setDetectorModel] = useState<Awaited<
    ReturnType<typeof loadCocoSsdDetector>
  >['model']>(null);
  const [detections, setDetections] = useState<DetectedObstacle[]>([]);
  const [capturedSnapshot, setCapturedSnapshot] = useState<string | null>(null);

  const historyQuery = useQuery({
    queryKey: ['detections'],
    queryFn: () => api.detections.list(),
  });

  useEffect(() => {
    void api.vision
      .pythonStatus()
      .then((st) => {
        setPythonStatus(st);
        if (st.available) {
          setCvEngine('PYTHON');
        }
      })
      .catch(() => {
        setPythonStatus(null);
      });
      if (searchParams.get('autostart') === '1') {
        void startCamera();
      }
      return () => {
        stopCamera();
      };
    }, []);

    useEffect(() => {
      if (!cameraActive || typeof window === 'undefined') {
        orientationRef.current = { beta: null, gamma: null };
        return;
      }
      const handleOrientation = (ev: DeviceOrientationEvent) => {
        orientationRef.current = {
          beta: typeof ev.beta === 'number' ? ev.beta : null,
          gamma: typeof ev.gamma === 'number' ? ev.gamma : null,
        };
      };
      window.addEventListener('deviceorientation', handleOrientation);
      return () => {
        window.removeEventListener('deviceorientation', handleOrientation);
      };
    }, [cameraActive]);

  function drawOverlay(items: DetectedObstacle[], width: number, height: number) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);
    for (const det of items) {
      const [x, y, w, h] = det.bbox;
      const isSimulated = det.source === 'SIMULATED_DEMO';
      const isHigh = det.severity === 'HIGH';
      ctx.strokeStyle = isSimulated ? '#D97706' : isHigh ? '#EF4444' : '#2563EB';
      ctx.lineWidth = Math.max(2.5, Math.round(width / 320));
      ctx.strokeRect(x, y, w, h);

      const tagParts = [det.label, `${Math.round(det.confidence * 100)}%`, det.position];
      if (det.movementState && det.movementState !== 'STATIONARY') {
        tagParts.push(det.movementState.toLowerCase().replace(/_/g, ' '));
      } else if (det.distanceBand && det.distanceBand !== 'UNKNOWN') {
        tagParts.push(det.distanceBand.toLowerCase());
      }
      const labelText = tagParts.join(' • ');
      const fontSize = Math.max(13, Math.round(width / 46));
      ctx.font = `600 ${fontSize}px Inter, -apple-system, sans-serif`;
      const textWidth = ctx.measureText(labelText).width;
      const pillH = fontSize + 10;
      const pillY = y >= pillH + 2 ? y - pillH : y + 4;
      ctx.fillStyle = isSimulated ? '#B45309' : isHigh ? '#B91C1C' : '#0F172A';
      ctx.fillRect(x, pillY, textWidth + 14, pillH);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(labelText, x + 7, pillY + fontSize + 1);
    }
  }

  async function waitForVideoFrame(video: HTMLVideoElement): Promise<void> {
    if (video.readyState >= 2 && video.videoWidth > 0) return;
    await new Promise<void>((resolve) => {
      const onLoaded = () => {
        video.removeEventListener('loadedmetadata', onLoaded);
        resolve();
      };
      video.addEventListener('loadedmetadata', onLoaded);
      window.setTimeout(() => {
        video.removeEventListener('loadedmetadata', onLoaded);
        resolve();
      }, 1500);
    });
  }

  async function startCamera() {
    setCameraError(null);
    setDemoMode(false);
    if (!navigator.mediaDevices?.getUserMedia) {
      const msg =
        'Camera API is not available in this browser or context. You can use Simulated Demo Mode below.';
      setCameraError(msg);
      if (config.isBlind) announce(msg, { speak: true });
      return;
    }

    try {
      const orientationApi = window.DeviceOrientationEvent as unknown as
        | { requestPermission?: () => Promise<'granted' | 'denied'> }
        | undefined;
      if (orientationApi && typeof orientationApi.requestPermission === 'function') {
        void orientationApi.requestPermission().catch(() => undefined);
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        await waitForVideoFrame(videoRef.current);
        if (videoRef.current.videoWidth > 0) {
          setStreamResolution(`${videoRef.current.videoWidth}x${videoRef.current.videoHeight}`);
        }
      }
      setCameraActive(true);
      if (cvEngine === 'PYTHON') {
        setModelStatus({ state: 'READY', message: 'Python OpenCV + MediaPipe CV engine active' });
        setContinuousScan(true);
        if (config.isBlind) {
          announce('Camera active using Python OpenCV engine. Live scanning active.', { speak: true });
        }
      } else {
        setModelStatus({ state: 'LOADING', message: 'Loading TensorFlow.js COCO-SSD model...' });
        if (config.isBlind) {
          announce('Camera active. Loading object detection model.', { speak: true });
        }
        const loaded = await loadCocoSsdDetector();
        setDetectorModel(loaded.model);
        setModelStatus(loaded.status);
        if (loaded.model) {
          setContinuousScan(true);
        }
        if (config.isBlind) {
          announce(
            loaded.model ? `${loaded.status.message}. Live scanning active.` : loaded.status.message,
            { speak: true }
          );
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? `Camera access unavailable: ${err.message}. You can activate Simulated Demo Mode.`
          : 'Camera permission denied or no camera device found.';
      setCameraError(msg);
      if (config.isBlind) announce(msg, { speak: true });
    }
  }

  function stopCamera() {
    if (scanTimerRef.current) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (sceneTimerRef.current) {
      window.clearInterval(sceneTimerRef.current);
      sceneTimerRef.current = null;
    }
    setContinuousScan(false);
    setAutoSceneDescribe(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setScanPaused(false);
    setDemoMode(false);
    setStreamResolution(null);
    setCameraGuidance(null);
    setPythonLatencyMs(null);
    setPythonStabilization(null);
    setPythonCorridor(null);
    setPythonMetrics(null);
    captureMaxWidthRef.current = 640;
    badGuidanceStreakRef.current = 0;
    okGuidanceStreakRef.current = 0;
    wasBadAngleRef.current = false;
    isScanningRef.current = false;
    setDetections([]);
    if (cvEngine === 'PYTHON') {
      void api.vision.pythonReset(visionSessionIdRef.current).catch(() => undefined);
    }
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  function processCameraGuidance(guidance: CameraGuidanceResult | null): {
    isUsable: boolean;
    suppressHazards: boolean;
  } {
    if (!guidance) {
      return { isUsable: true, suppressHazards: false };
    }
    if (!guidance.isUsable && guidance.message) {
      okGuidanceStreakRef.current = 0;
      badGuidanceStreakRef.current += 1;
      if (badGuidanceStreakRef.current >= 2) {
        setCameraGuidance(guidance);
        wasBadAngleRef.current = true;
        const now = Date.now();
        const statusChanged = lastGuidanceVoiceRef.current.status !== guidance.status;
        if (statusChanged || now - lastGuidanceVoiceRef.current.at >= 4500) {
          lastGuidanceVoiceRef.current = { status: guidance.status, at: now };
          announce(guidance.message, { speak: voiceAlerts });
        }
      }
      return {
        isUsable: false,
        suppressHazards:
          guidance.status === 'BLOCKED' ||
          guidance.status === 'TOO_DARK' ||
          guidance.status === 'TOO_CLOSE',
      };
    }

    badGuidanceStreakRef.current = 0;
    okGuidanceStreakRef.current += 1;
    setCameraGuidance(guidance);
    if (wasBadAngleRef.current && okGuidanceStreakRef.current >= 2) {
      wasBadAngleRef.current = false;
      lastGuidanceVoiceRef.current = { status: 'OK', at: Date.now() };
      announce('Camera angle corrected. Surroundings are visible now.', { speak: voiceAlerts });
    }
    return { isUsable: true, suppressHazards: false };
  }

  async function runSingleScan() {
    if (isScanningRef.current) return;
    isScanningRef.current = true;
    pythonVoiceHandledRef.current = false;
    let pyVoiceAlert: PythonObstacleResponse['voiceAlert'] | null = null;
    try {
      let found: DetectedObstacle[] = [];
      let viewUsable = true;
      if (demoMode) {
        const w = 640;
        const h = 360;
        found = generateSimulatedDemoDetections(w, h);
        drawOverlay(found, w, h);
      } else if (cameraActive && videoRef.current && cvEngine === 'PYTHON') {
        const video = videoRef.current;
        if (video.readyState < 2 || video.videoWidth === 0) return;
        const frame = captureCompressedVideoFrame(video, captureMaxWidthRef.current, 0.72);
        if (!frame) return;
        try {
          const pyRes = await api.vision.pythonObstacles({
            imageBase64: frame,
            specializedScan,
            sessionId: visionSessionIdRef.current,
          });
          setPythonLatencyMs(pyRes.processingMs);
          setPythonStabilization(pyRes.stabilization ?? null);
          setPythonCorridor(pyRes.corridorAnalysis ?? null);
          setPythonMetrics(pyRes.metrics ?? null);
          if (pyRes.metrics?.recommendedCaptureWidth) {
            captureMaxWidthRef.current = pyRes.metrics.recommendedCaptureWidth;
          }
          pyVoiceAlert = pyRes.voiceAlert ?? null;

          const scaleX = (video.videoWidth || pyRes.width) / Math.max(1, pyRes.width);
          const scaleY = (video.videoHeight || pyRes.height) / Math.max(1, pyRes.height);
          const mapped: DetectedObstacle[] = pyRes.detections.map((d) => ({
            ...d,
            bbox: [
              Math.round(d.bbox[0] * scaleX),
              Math.round(d.bbox[1] * scaleY),
              Math.round(d.bbox[2] * scaleX),
              Math.round(d.bbox[3] * scaleY),
            ] as [number, number, number, number],
          }));

          const baseGuidance: CameraGuidanceResult = pyRes.cameraGuidance ?? {
            status: pyRes.lowQualityWarning ? 'BLURRY' : 'OK',
            isUsable: !pyRes.lowQualityWarning,
            message: pyRes.lowQualityWarning,
            brightness: pyRes.brightness,
            contrastStd: 0,
            sharpness: pyRes.sharpness,
          };
          const tiltIssue = evaluateDeviceTiltGuidance(orientationRef.current);
          const mergedGuidance: CameraGuidanceResult =
            tiltIssue && baseGuidance.status !== 'BLOCKED' && baseGuidance.status !== 'TOO_DARK'
              ? {
                  ...baseGuidance,
                  status: tiltIssue.status,
                  isUsable: false,
                  message: tiltIssue.message,
                }
              : baseGuidance;

          const guidanceEval = processCameraGuidance(mergedGuidance);
          viewUsable = guidanceEval.isUsable;
          found = guidanceEval.suppressHazards
            ? mapped.filter((d) => d.source !== 'PYTHON_OPENCV_HAZARD')
            : mapped;
          drawOverlay(found, video.videoWidth, video.videoHeight);
        } catch (pyErr) {
          setCameraError(
            pyErr instanceof Error
              ? `${pyErr.message} Switching to Browser On-Device engine.`
              : 'Python CV server unavailable. Switched to Browser On-Device engine.'
          );
          setCvEngine('BROWSER');
          return;
        }
      } else if (cameraActive && videoRef.current && detectorModel) {
        const video = videoRef.current;
        if (video.readyState < 2 || video.videoWidth === 0) return;
        const cocoDetections = await detectWithCocoSsd(detectorModel, video);
        const browserGuidance = analyzeVideoFrameVisibility(
          video,
          orientationRef.current,
          cocoDetections.length > 0
        );
        const guidanceEval = processCameraGuidance(browserGuidance);
        viewUsable = guidanceEval.isUsable;
        const groundHazards =
          specializedScan && !guidanceEval.suppressHazards
            ? scanSpecializedGroundHazards(video)
            : [];
        found = [...cocoDetections, ...groundHazards];
        drawOverlay(found, video.videoWidth, video.videoHeight);
      } else if (cameraActive && !detectorModel) {
        setCameraError('AI detection model unavailable. Switch to Simulated Demo Mode to preview UI alerts.');
        return;
      }

      setDetections(found);
      if (pyVoiceAlert) {
        pythonVoiceHandledRef.current = true;
        if (pyVoiceAlert.shouldSpeak && pyVoiceAlert.message && viewUsable) {
          const mappedSeverity: 'HIGH' | 'MEDIUM' | 'LOW' =
            pyVoiceAlert.priority === 'CRITICAL'
              ? 'HIGH'
              : pyVoiceAlert.priority === 'WARNING' || pyVoiceAlert.priority === 'CAUTION'
                ? 'MEDIUM'
                : 'LOW';
          const mappedPriority: PersonalizedAlert['priority'] =
            pyVoiceAlert.priority === 'CRITICAL'
              ? 'CRITICAL'
              : pyVoiceAlert.priority === 'WARNING'
                ? 'HIGH'
                : pyVoiceAlert.priority === 'CAUTION'
                  ? 'MEDIUM'
                  : 'LOW';
          const useHaptic =
            preferences.alertSettings?.vibrationAlerts !== false && config.vibrationAlerts !== 'disabled';
          setLatestAlert({
            id: `py-alert-${Date.now()}`,
            title:
              pyVoiceAlert.reason === 'CORRIDOR_CLEAR'
                ? 'Path Update'
                : `${pyVoiceAlert.priority} Obstacle Alert`,
            message: pyVoiceAlert.message,
            severity: mappedSeverity,
            priority: mappedPriority,
            category: 'OBSTACLE',
            channels: [
              'VISUAL',
              ...(voiceAlerts && !config.isDeaf ? (['SPEECH'] as const) : []),
              ...(useHaptic ? (['VIBRATION'] as const) : []),
            ],
            vibrationPattern: pyVoiceAlert.hapticPattern ?? undefined,
            source: 'PYTHON_MEDIAPIPE',
            createdAt: new Date().toISOString(),
          });
          if (voiceAlerts && !config.isDeaf) {
            speakText(pyVoiceAlert.message, {
              volume: preferences.alertVolume,
              lang: preferences.assistantPreferences?.voiceLanguage || preferences.preferredLanguage,
              rate: preferences.assistantPreferences?.speechSpeed ?? 1.0,
              voiceName: preferences.assistantPreferences?.voiceName,
              interrupt: pyVoiceAlert.interrupt,
            });
          } else {
            announce(pyVoiceAlert.message, { speak: false });
          }
          if (
            useHaptic &&
            (pyVoiceAlert.priority === 'CRITICAL' || pyVoiceAlert.priority === 'WARNING') &&
            typeof navigator !== 'undefined' &&
            typeof navigator.vibrate === 'function'
          ) {
            navigator.vibrate(pyVoiceAlert.hapticPattern ?? [150, 75, 150]);
          }
        }
      }

      if (found.length === 0 && config.isBlind && !continuousScan && viewUsable && !pythonVoiceHandledRef.current) {
        speakText('No obstacles detected in the current camera frame.', {
          volume: preferences.alertVolume,
          lang: preferences.preferredLanguage,
        });
      }
      if (found.length > 0) {
        const primary = found[0];
        if (!pythonVoiceHandledRef.current) {
          const personalized = buildPersonalizedAlert(primary, {
            ...preferences,
            voiceInstructions: voiceAlerts,
          });
          setLatestAlert(personalized);
          const now = Date.now();
          const dedupeKey = `${primary.label}-${primary.position}`;
          const prevTs = lastSpokenMapRef.current.get(dedupeKey) ?? 0;
          const cooldownMs = primary.severity === 'HIGH' ? 4000 : 6500;
          if (now - prevTs > cooldownMs) {
            pushVisualAlert(personalized);
            lastSpokenMapRef.current.set(dedupeKey, now);
          }
        }

        if (user) {
          const persistedSource: 'TFJS_COCO_SSD' | 'SIMULATED_DEMO' =
            primary.source === 'SIMULATED_DEMO' ? 'SIMULATED_DEMO' : 'TFJS_COCO_SSD';
          try {
            await api.detections.create({
              label: primary.label,
              confidence: primary.confidence,
              position: primary.position,
              source: persistedSource,
              snapshotNote: primary.alertMessage,
            });
            void queryClient.invalidateQueries({ queryKey: ['detections'] });
          } catch {
            // non-blocking if offline
          }
        }
      }
    } finally {
      isScanningRef.current = false;
    }
  }

  useEffect(() => {
    if (cameraActive && cvEngine === 'BROWSER' && !detectorModel) {
      setModelStatus({ state: 'LOADING', message: 'Loading TensorFlow.js COCO-SSD model...' });
      void loadCocoSsdDetector().then((loaded) => {
        setDetectorModel(loaded.model);
        setModelStatus(loaded.status);
        if (loaded.model) setContinuousScan(true);
      });
    }
  }, [cameraActive, cvEngine, detectorModel]);

  useEffect(() => {
    if (!continuousScan || scanPaused) {
      if (scanTimerRef.current) {
        window.clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
      }
      return;
    }
    void runSingleScan();
    scanTimerRef.current = window.setInterval(() => {
      void runSingleScan();
    }, 350);
    return () => {
      if (scanTimerRef.current) {
        window.clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
      }
    };
  }, [continuousScan, scanPaused, cvEngine, demoMode, cameraActive, detectorModel, specializedScan, voiceAlerts]);

  async function handleGrantGeminiConsent(enabled: boolean) {
    setGeminiConsent(enabled);
    setLocalOnlyMode(!enabled);
    if (user && preferences.assistantPreferences) {
      try {
        await updatePreferences({
          assistantPreferences: {
            ...preferences.assistantPreferences,
            allowGeminiVision: enabled,
          },
        });
      } catch {
        // non-blocking
      }
    }
  }

  async function describeSceneWithGemini() {
    if (!cameraActive || !videoRef.current || sceneLoading) return;
    if (localOnlyMode || !geminiConsent) {
      setSceneError('Local-Only mode is active. Grant Gemini Vision consent above to describe scenes.');
      return;
    }
    const now = Date.now();
    if (now - lastGeminiAtRef.current < 8000) {
      setSceneError('Please wait a few seconds before sending the next sampled frame to Gemini Vision.');
      return;
    }
    const frameDataUrl = captureCompressedVideoFrame(videoRef.current, 640, 0.72);
    if (!frameDataUrl) {
      setSceneError('Camera video frame is not ready yet.');
      return;
    }

    lastGeminiAtRef.current = now;
    setSceneLoading(true);
    setSceneError(null);
    try {
      let result: VisionAnalysisResult;
      if (cvEngine === 'PYTHON') {
        const pyScene = await api.vision.pythonDescribeScene({
          imageBase64: frameDataUrl,
          question: 'Describe my immediate walking surroundings, obstacles, doors, or stairs concisely.',
          sessionId: visionSessionIdRef.current,
          userConsentConfirmed: true,
        });
        result = {
          description: pyScene.description,
          observation: pyScene.observation,
          interpretationNote: pyScene.interpretationNote,
          safetyNotice: pyScene.safetyNotice,
          confidenceLevel: pyScene.confidenceLevel,
          shouldSpeak: pyScene.shouldSpeak,
          model: pyScene.model,
        };
      } else {
        if (!user) {
          setSceneError('Sign in to use Gemini Vision in Browser mode, or switch to Python CV Engine.');
          return;
        }
        const localSummary =
          detections.length > 0
            ? detections.map((d) => `${d.label} (${d.position})`).join(', ')
            : 'No COCO-SSD obstacles in current frame';
        result = await api.assistant.analyzeVision({
          imageBase64: frameDataUrl,
          mimeType: 'image/jpeg',
          mode: 'OBSTACLE_SCENE',
          userConsentConfirmed: true,
          localDetectionsSummary: localSummary,
        });
      }
      setSceneResult(result);
      if (voiceAlerts && result.shouldSpeak) {
        speakText(result.description, {
          volume: preferences.alertVolume,
          lang: preferences.assistantPreferences?.voiceLanguage || preferences.preferredLanguage,
          rate: preferences.assistantPreferences?.speechSpeed ?? 0.98,
          voiceName: preferences.assistantPreferences?.voiceName,
        });
      }
    } catch (err) {
      setSceneError(
        err instanceof Error ? err.message : 'AI service unavailable for scene description right now.'
      );
    } finally {
      setSceneLoading(false);
    }
  }

  useEffect(() => {
    if (!autoSceneDescribe || !cameraActive || localOnlyMode || !geminiConsent) {
      if (sceneTimerRef.current) {
        window.clearInterval(sceneTimerRef.current);
        sceneTimerRef.current = null;
      }
      return;
    }
    sceneTimerRef.current = window.setInterval(() => {
      void describeSceneWithGemini();
    }, 12_000);
    return () => {
      if (sceneTimerRef.current) {
        window.clearInterval(sceneTimerRef.current);
        sceneTimerRef.current = null;
      }
    };
  }, [autoSceneDescribe, cameraActive, geminiConsent, localOnlyMode]);

  function handleCaptureImage() {
    if (!videoRef.current || !cameraActive) return;
    const video = videoRef.current;
    const snap = document.createElement('canvas');
    snap.width = video.videoWidth || 640;
    snap.height = video.videoHeight || 360;
    const ctx = snap.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, snap.width, snap.height);
      if (canvasRef.current) {
        ctx.drawImage(canvasRef.current, 0, 0, snap.width, snap.height);
      }
      setCapturedSnapshot(snap.toDataURL('image/jpeg', 0.85));
      void runSingleScan();
    }
  }

  function enableSimulatedDemo() {
    stopCamera();
    setCameraError(null);
    setDemoMode(true);
    const w = 640;
    const h = 360;
    const sim = generateSimulatedDemoDetections(w, h);
    setDetections(sim);
    drawOverlay(sim, w, h);
    if (sim[0]) {
      const alert = buildPersonalizedAlert(sim[0], {
        ...preferences,
        voiceInstructions: voiceAlerts,
      });
      setLatestAlert(alert);
      pushVisualAlert(alert);
    }
  }

  return (
    <AppShell
      title="AI Vision Assistant"
      subtitle="On-device camera obstacle detection with spatial position cues and voice alerts."
    >
      <div className="space-y-6">
        {/* Uncertainty & Safety Disclosure */}
        <div
          className="rounded-2xl border border-[#3867FF]/30 bg-[#3867FF]/8 p-4 text-sm flex items-start gap-3"
          role="note"
        >
          <div className="h-9 w-9 shrink-0 rounded-xl bg-[#3867FF]/15 text-[#3867FF] flex items-center justify-center">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="text-xs sm:text-sm leading-relaxed space-y-1">
            <p>
              <strong>Safety &amp; Honest AI Capability Notice ({resolvedExperience} Alert Engine):</strong> Local TensorFlow.js COCO-SSD detects obstacles and frame position (left, center, right) without storing images. Do <strong>not</strong> instruct or rely on camera AI to cross roads, and do <strong>not</strong> use it to replace a white cane or guide dog.
            </p>
            <p className="text-[var(--text-secondary)]">
              Specialized checks use <code className="font-mono">HEURISTIC_HAZARD</code>; simulated previews are labeled <code className="font-mono">SIMULATED_DEMO</code>. Metric distances in meters are never invented.
            </p>
          </div>
        </div>

        {latestAlert && (
          <div
            role="alert"
            className="rounded-2xl border-2 border-[#FF9B54] bg-[#FF9B54]/14 p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm"
          >
            <div>
              <p className="text-base font-extrabold">{latestAlert.title}</p>
              <p className="text-sm text-[var(--text-secondary)]">{latestAlert.message}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {latestAlert.channels.map((ch) => (
                <Badge key={ch} tone="purple">
                  {ch} ALERT
                </Badge>
              ))}
            </div>
          </div>
        )}

        <div className="grid lg:grid-cols-12 gap-6">
          {/* Camera Viewport */}
          <Card variant="elevated" data-navi-section="vision-viewport" className="lg:col-span-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={cameraActive ? 'teal' : demoMode ? 'orange' : 'slate'}>
                  {cameraActive
                    ? 'LIVE CAMERA'
                    : demoMode
                      ? 'SIMULATED DEMO MODE — NOT REAL AI PREDICTIONS'
                      : 'CAMERA IDLE'}
                </Badge>
                {continuousScan && (cameraActive || demoMode) && (
                  <Badge tone="cyan">AUTO-SCANNING</Badge>
                )}
                <span className="text-xs text-[var(--text-secondary)]">
                  {modelStatus.message}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={cvEngine === 'PYTHON' ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => setCvEngine('PYTHON')}
                >
                  Python CV ({pythonStatus?.available ? 'Ready' : 'Offline'})
                </Button>
                <Button
                  variant={cvEngine === 'BROWSER' ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => setCvEngine('BROWSER')}
                >
                  Browser On-Device
                </Button>
                <Button
                  variant={specializedScan ? 'secondary' : 'outline'}
                  size="sm"
                  onClick={() => setSpecializedScan((s) => !s)}
                  aria-pressed={specializedScan}
                >
                  Hazard Edge Scan: {specializedScan ? 'ON' : 'OFF'}
                </Button>
                <Button
                  variant={voiceAlerts ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => setVoiceAlerts((v) => !v)}
                  aria-pressed={voiceAlerts}
                >
                  {voiceAlerts ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                  {voiceAlerts ? 'Voice Alerts ON' : 'Voice Alerts OFF'}
                </Button>
              </div>
            </div>

            {cvEngine === 'PYTHON' && pythonStatus && (
              <div
                aria-live="polite"
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>Python CV Engine:</strong>{' '}
                    {!cameraActive
                      ? pythonStatus.message
                      : scanPaused
                        ? 'Paused'
                        : cameraGuidance && !cameraGuidance.isUsable
                          ? 'Low visibility'
                          : detections.length > 0
                            ? 'Obstacle detected'
                            : 'Detecting surroundings'}
                    {pythonStabilization && pythonStabilization.status !== 'BLUR_SKIPPED'
                      ? ' • Stabilization active'
                      : ''}
                    {pythonMetrics
                      ? ` • ${pythonMetrics.processingMs}ms/frame (~${pythonMetrics.estimatedFps} FPS)`
                      : pythonLatencyMs !== null
                        ? ` • ${pythonLatencyMs}ms/frame`
                        : ''}
                  </span>
                  {cameraActive && cameraGuidance?.isUsable && (
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                      Camera angle clear &bull; Surroundings visible
                    </span>
                  )}
                </div>
                {cameraActive && pythonCorridor && (
                  <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Path status:{' '}
                    <strong className="text-[var(--text-primary)]">
                      {pythonCorridor.freeCorridorSummary}
                    </strong>
                    {pythonCorridor.suggestedShift
                      ? ` • Hint: ${pythonCorridor.suggestedShift.replace(/_/g, ' ').toLowerCase()}`
                      : ''}
                  </p>
                )}
              </div>
            )}

            {cameraActive && cameraGuidance && !cameraGuidance.isUsable && cameraGuidance.message && (
              <div
                role="alert"
                aria-live="assertive"
                className="rounded-xl bg-amber-500/15 border border-amber-500/40 px-4 py-3 text-sm font-semibold text-amber-900 dark:text-amber-200 flex items-start gap-2.5"
              >
                <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-300 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-xs uppercase tracking-wide font-extrabold text-amber-700 dark:text-amber-300">
                    Adjust Phone / Camera Position ({cameraGuidance.status.replace('_', ' ')})
                  </p>
                  <p className="mt-0.5">{cameraGuidance.message}</p>
                </div>
              </div>
            )}

            {cameraError && (
              <div
                role="alert"
                className="rounded-xl bg-amber-500/12 border border-amber-500/25 px-4 py-3 text-sm text-amber-800 dark:text-amber-200"
              >
                {cameraError}
              </div>
            )}

            <div className="relative w-full aspect-video max-h-[460px] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
              {cameraActive && streamResolution && (
                <span className="absolute top-3 left-3 z-20 rounded-md bg-slate-950/80 border border-white/15 px-2 py-0.5 text-[11px] font-mono text-slate-200">
                  {streamResolution} &bull; Live
                </span>
              )}

              <video
                ref={videoRef}
                playsInline
                muted
                className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-150 ${
                  cameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
              />
              {demoMode && !cameraActive && (
                <div className="absolute inset-0 bg-slate-950 flex flex-col items-center justify-center text-white p-6 text-center">
                  <Sparkles className="h-9 w-9 text-[#D97706] mb-2" aria-hidden="true" />
                  <p className="font-bold text-[#FDBA74]">
                    SIMULATED DEMO PREVIEW (NOT LIVE CAMERA AI)
                  </p>
                  <p className="text-xs text-slate-300 max-w-md mt-1">
                    Showing labeled simulated bounding boxes because camera or live inference is in demo mode.
                  </p>
                </div>
              )}
              {!cameraActive && !demoMode && (
                <div className="relative z-10 text-center text-slate-200 p-6 space-y-3">
                  <div className="h-13 w-13 mx-auto rounded-xl bg-white/10 border border-white/15 flex items-center justify-center">
                    <Camera className="h-6 w-6 text-sky-400" aria-hidden="true" />
                  </div>
                  <p className="text-sm font-medium max-w-sm">
                    Press &ldquo;Start Camera&rdquo; to start live on-device object detection.
                  </p>
                </div>
              )}
              <canvas
                ref={canvasRef}
                className="pointer-events-none absolute inset-0 h-full w-full object-contain"
              />
            </div>

            {/* Camera Controls */}
            <div className="flex flex-wrap gap-2.5">
              {!cameraActive ? (
                <Button size="lg" onClick={startCamera}>
                  <Camera className="h-5 w-5" aria-hidden="true" />
                  Start Camera
                </Button>
              ) : (
                <>
                  <Button size="lg" variant="danger" onClick={stopCamera}>
                    <CameraOff className="h-5 w-5" aria-hidden="true" />
                    Stop Camera
                  </Button>
                  <Button
                    size="lg"
                    variant={scanPaused ? 'primary' : 'outline'}
                    onClick={() => {
                      setScanPaused((prev) => {
                        const next = !prev;
                        announce(next ? 'Detection paused.' : 'Detection resumed.', {
                          speak: voiceAlerts,
                        });
                        return next;
                      });
                    }}
                  >
                    {scanPaused ? (
                      <>
                        <Play className="h-5 w-5" aria-hidden="true" />
                        Resume
                      </>
                    ) : (
                      <>
                        <Pause className="h-5 w-5" aria-hidden="true" />
                        Pause
                      </>
                    )}
                  </Button>
                </>
              )}

              <Button
                size="md"
                variant="outline"
                disabled={!cameraActive && !demoMode}
                onClick={runSingleScan}
              >
                <Scan className="h-4 w-4" aria-hidden="true" />
                Scan Surroundings
              </Button>

              <Button
                size="md"
                variant={continuousScan ? 'secondary' : 'outline'}
                disabled={!cameraActive && !demoMode}
                onClick={() => setContinuousScan((v) => !v)}
              >
                {continuousScan ? 'Stop Continuous Scan' : 'Auto-Scan Loop'}
              </Button>

              <Button
                size="md"
                variant="primary"
                disabled={!cameraActive || sceneLoading || localOnlyMode || !geminiConsent}
                onClick={() => void describeSceneWithGemini()}
              >
                {sceneLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
                Describe Scene (Gemini)
              </Button>

              <Button
                size="md"
                variant={autoSceneDescribe ? 'secondary' : 'outline'}
                disabled={!cameraActive || localOnlyMode || !geminiConsent}
                onClick={() => setAutoSceneDescribe((v) => !v)}
              >
                {autoSceneDescribe ? 'Auto Gemini Scene: ON (12s)' : 'Auto Gemini Scene: OFF'}
              </Button>

              <Button
                size="md"
                variant="outline"
                disabled={!cameraActive}
                onClick={handleCaptureImage}
              >
                Capture Image
              </Button>

              <Button size="md" variant="outline" onClick={enableSimulatedDemo}>
                <Sparkles className="h-4 w-4 text-[#FF9B54]" aria-hidden="true" />
                Demo Mode (Simulated)
              </Button>
            </div>

            {/* Privacy / Consent & Local-Only Toggle */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-3 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold flex items-center gap-1.5 text-[var(--text-primary)]">
                  <ShieldCheck className="h-4 w-4 text-[#12BFA5]" aria-hidden="true" />
                  Privacy Control: {localOnlyMode ? 'Local-Only On-Device Detection' : 'Gemini Vision Enabled (Sampled Only)'}
                </span>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={localOnlyMode ? 'primary' : 'outline'}
                    onClick={() => void handleGrantGeminiConsent(false)}
                  >
                    Local-Only Mode
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={!localOnlyMode && geminiConsent ? 'accent' : 'outline'}
                    onClick={() => void handleGrantGeminiConsent(true)}
                  >
                    Allow Gemini Scene Sampling
                  </Button>
                </div>
              </div>
              <p className="text-[var(--text-secondary)]">
                Camera frames are never stored by default. In Local-Only mode, zero images leave your browser. Allowing Gemini Vision sends compressed sampled frames only when triggered.
              </p>
              {sceneError && (
                <p role="alert" className="font-semibold text-amber-700 dark:text-amber-300">
                  {sceneError}
                </p>
              )}
              {sceneResult && (
                <div role="status" className="rounded-xl border border-[#3867FF]/35 bg-[#3867FF]/8 p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-[#3867FF]">
                      NAVI Scene Description ({sceneResult.model})
                    </span>
                    <Badge tone={sceneResult.confidenceLevel === 'HIGH' ? 'teal' : 'orange'}>
                      {sceneResult.confidenceLevel}
                    </Badge>
                  </div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    {sceneResult.description}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    <strong>Observed:</strong> {sceneResult.observation} &bull; {sceneResult.safetyNotice}
                  </p>
                </div>
              )}
            </div>

            {capturedSnapshot && (
              <div className="space-y-2 pt-2">
                <p className="text-xs font-semibold text-[var(--text-secondary)]">
                  Captured Snapshot
                </p>
                <img
                  src={capturedSnapshot}
                  alt="Captured obstacle detection snapshot"
                  className="max-h-48 rounded-xl border border-[var(--border-subtle)]"
                />
              </div>
            )}
          </Card>

          {/* Live Detections & History */}
          <div data-navi-section="vision-detections" className="lg:col-span-4 space-y-5">
            <Card variant="elevated" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold tracking-tight">Current Frame Detections</h2>
                <Badge tone="purple">{detections.length} objects</Badge>
              </div>
              {detections.length === 0 ? (
                <EmptyState
                  className="py-6 px-4"
                  icon={<Scan className="h-5 w-5" />}
                  title="No obstacles detected yet"
                  description="Start the camera or activate Demo Mode to see live confidence meters."
                />
              ) : (
                <ul className="space-y-2.5">
                  {detections.map((d) => {
                    const confPct = Math.round(d.confidence * 100);
                    return (
                      <li
                        key={d.id}
                        className="elevated-card rounded-xl p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-sm capitalize">{d.label}</strong>
                          <Badge tone={d.source === 'SIMULATED_DEMO' ? 'orange' : 'cyan'}>
                            {confPct}% &bull; {d.position}
                          </Badge>
                        </div>
                        <div className="h-1.5 rounded-full bg-[var(--border-subtle)] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              d.source === 'SIMULATED_DEMO'
                                ? 'bg-amber-600'
                                : 'bg-[#1D4ED8]'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(8, confPct))}%` }}
                          />
                        </div>
                        <p className="text-xs text-[var(--text-secondary)]">
                          {d.alertMessage}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            <Card variant="elevated" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold tracking-tight">Detection History</h2>
                <Badge tone="blue">{historyQuery.data?.detections?.length ?? 0}</Badge>
              </div>
              <div className="max-h-72 overflow-y-auto space-y-2">
                {(historyQuery.data?.detections ?? []).slice(0, 10).map((item) => (
                  <div
                    key={item.id}
                    className="elevated-card rounded-xl p-2.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <strong className="capitalize">{item.label}</strong>
                      <Badge tone={item.source === 'SIMULATED_DEMO' ? 'orange' : 'teal'}>
                        {item.source === 'SIMULATED_DEMO' ? 'Simulated' : 'TF.js'}
                      </Badge>
                    </div>
                    <p className="text-[var(--text-secondary)]">
                      {item.position} &bull; {Math.round(item.confidence * 100)}% &bull;{' '}
                      {new Date(item.createdAt).toLocaleTimeString()}
                    </p>
                  </div>
                ))}
                {(historyQuery.data?.detections?.length ?? 0) === 0 && (
                  <p className="text-xs text-[var(--text-secondary)] py-3 text-center">
                    No detection events logged yet.
                  </p>
                )}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
