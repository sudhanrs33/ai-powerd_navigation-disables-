import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAccessibility, useAccessibilityConfig } from '../../contexts/AccessibilityContext';
import { useAuth } from '../../contexts/AuthContext';
import {
  analyzeVideoFrameVisibility,
  captureCompressedVideoFrame,
  detectWithCocoSsd,
  evaluateDeviceTiltGuidance,
  loadCocoSsdDetector,
  scanSpecializedGroundHazards,
  type DetectedObstacle,
  type DeviceOrientationReading,
} from '../../lib/visionAdapter';
import { speakText } from '../../lib/speech';
import type { PythonObstacleResponse } from '../../types';
import { Badge, Button, Card } from '../ui/Primitives';

interface NavigationBlindCameraPanelProps {
  activeTripKey: string;
  isNavigationActive: boolean;
  isNavigationPaused: boolean;
}

export function NavigationBlindCameraPanel({
  activeTripKey,
  isNavigationActive,
  isNavigationPaused,
}: NavigationBlindCameraPanelProps) {
  const { user } = useAuth();
  const { preferences, announce } = useAccessibility();
  const config = useAccessibilityConfig();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const detectorRef = useRef<Awaited<ReturnType<typeof loadCocoSsdDetector>>['model']>(null);
  const orientationRef = useRef<DeviceOrientationReading>({ beta: null, gamma: null });
  const captureWidthRef = useRef(640);
  const scanBusyRef = useRef(false);
  const sessionIdRef = useRef(`nav_cam_${Math.random().toString(36).slice(2, 10)}`);
  const lastSpokenRef = useRef<{ msg: string; at: number }>({ msg: '', at: 0 });
  const autoStartedTripRef = useRef<string | null>(null);

  const [cameraState, setCameraState] = useState<
    'IDLE' | 'REQUESTING' | 'ACTIVE' | 'PAUSED' | 'STOPPED' | 'DENIED' | 'UNAVAILABLE'
  >('IDLE');
  const [engineLabel, setEngineLabel] = useState<'PYTHON' | 'BROWSER'>('BROWSER');
  const [statusMessage, setStatusMessage] = useState<string>(
    'Preparing automatic Blind assistance camera...'
  );
  const [detections, setDetections] = useState<DetectedObstacle[]>([]);
  const [guidanceWarning, setGuidanceWarning] = useState<string | null>(null);

  const stopCameraTracks = useCallback((markStopped: boolean) => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    }
    scanBusyRef.current = false;
    setDetections([]);
    setGuidanceWarning(null);
    if (markStopped) {
      setCameraState('STOPPED');
      setStatusMessage('Blind assistance camera stopped for this route.');
      if (user) {
        void api.vision.pythonReset(sessionIdRef.current).catch(() => undefined);
      }
    }
  }, [user]);

  const startNavigationCamera = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraState('UNAVAILABLE');
      setStatusMessage(
        'Camera API is unavailable in this browser. Turn-by-turn navigation continues normally.'
      );
      return;
    }

    setCameraState('REQUESTING');
    setStatusMessage('Requesting rear camera permission for obstacle detection...');

    try {
      const pyStatus = await api.vision.pythonStatus().catch(() => null);
      if (pyStatus?.available && user) {
        setEngineLabel('PYTHON');
      } else {
        setEngineLabel('BROWSER');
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
        if (typeof videoRef.current.play === 'function') {
          await videoRef.current.play().catch(() => undefined);
        }
      }

      setCameraState('ACTIVE');
      setStatusMessage(
        pyStatus?.available && user
          ? 'Blind camera active (Python stabilization & tracking).'
          : 'Blind camera active (Browser on-device detection).'
      );
      if (preferences.voiceInstructions) {
        speakText('Blind assistance camera is active alongside navigation.', {
          volume: preferences.alertVolume,
          lang: preferences.preferredLanguage,
          priority: 'INFO_CAMERA',
          interrupt: false,
        });
      }

      if (!(pyStatus?.available && user) && !detectorRef.current) {
        void loadCocoSsdDetector()
          .then((loaded) => {
            detectorRef.current = loaded.model;
          })
          .catch(() => undefined);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const denied =
        msg.toLowerCase().includes('denied') ||
        msg.toLowerCase().includes('permission') ||
        msg.toLowerCase().includes('notallowed');
      setCameraState(denied ? 'DENIED' : 'UNAVAILABLE');
      setStatusMessage(
        denied
          ? 'Camera permission denied. Allow camera access in browser settings and tap Retry, or continue audio navigation.'
          : 'No usable camera detected right now. Audio navigation remains active.'
      );
      if (preferences.voiceInstructions) {
        announce(
          denied
            ? 'Camera permission denied. Continuing turn-by-turn navigation.'
            : 'Camera unavailable. Continuing turn-by-turn navigation.',
          { speak: true }
        );
      }
    }
  }, [announce, preferences.alertVolume, preferences.preferredLanguage, preferences.voiceInstructions, user]);

  // Automatically initialize Blind camera once navigation starts on an active trip
  useEffect(() => {
    const camAllowedByPrefs = preferences.assistantPreferences?.cameraAssistanceEnabled !== false;
    if (!config.isBlind || !isNavigationActive || !camAllowedByPrefs) {
      stopCameraTracks(false);
      return;
    }

    if (autoStartedTripRef.current !== activeTripKey) {
      autoStartedTripRef.current = activeTripKey;
      void startNavigationCamera();
    }

    return () => {
      stopCameraTracks(false);
    };
  }, [
    activeTripKey,
    config.isBlind,
    isNavigationActive,
    preferences.assistantPreferences?.cameraAssistanceEnabled,
    startNavigationCamera,
    stopCameraTracks,
  ]);

  useEffect(() => {
    if (cameraState !== 'ACTIVE' || typeof window === 'undefined') return;
    const onOrient = (ev: DeviceOrientationEvent) => {
      orientationRef.current = {
        beta: typeof ev.beta === 'number' ? ev.beta : null,
        gamma: typeof ev.gamma === 'number' ? ev.gamma : null,
      };
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [cameraState]);

  function drawBoxes(items: DetectedObstacle[], w: number, h: number) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    for (const det of items) {
      const [x, y, bw, bh] = det.bbox;
      ctx.strokeStyle = det.severity === 'HIGH' ? '#EF4444' : '#38BDF8';
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, bw, bh);
    }
  }

  // Continuous background scan loop while ACTIVE & not paused
  useEffect(() => {
    if (cameraState !== 'ACTIVE' || isNavigationPaused || !isNavigationActive) {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    const speakCameraCue = (
      msg: string,
      priority: 'CRITICAL_OBSTACLE' | 'INFO_CAMERA' | 'NAVIGATION_GUIDANCE'
    ) => {
      if (!preferences.voiceInstructions || config.isDeaf) return;
      const now = Date.now();
      const cooldown = priority === 'CRITICAL_OBSTACLE' ? 2400 : 5200;
      if (lastSpokenRef.current.msg === msg && now - lastSpokenRef.current.at < cooldown) {
        return;
      }
      lastSpokenRef.current = { msg, at: now };
      speakText(msg, {
        volume: preferences.alertVolume,
        lang: preferences.preferredLanguage,
        rate: preferences.assistantPreferences?.speechSpeed ?? 1.0,
        interrupt: priority === 'CRITICAL_OBSTACLE',
        priority,
      });
    };

    const runCycle = async () => {
      if (scanBusyRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;
      scanBusyRef.current = true;
      try {
        if (engineLabel === 'PYTHON' && user) {
          const frame = captureCompressedVideoFrame(video, captureWidthRef.current, 0.7);
          if (!frame) return;
          try {
            const pyRes: PythonObstacleResponse = await api.vision.pythonObstacles({
              imageBase64: frame,
              specializedScan: true,
              sessionId: sessionIdRef.current,
            });
            if (pyRes.metrics?.recommendedCaptureWidth) {
              captureWidthRef.current = pyRes.metrics.recommendedCaptureWidth;
            }
            const scaleX = video.videoWidth / Math.max(1, pyRes.width);
            const scaleY = video.videoHeight / Math.max(1, pyRes.height);
            const mapped: DetectedObstacle[] = pyRes.detections.map((d) => ({
              ...d,
              bbox: [
                Math.round(d.bbox[0] * scaleX),
                Math.round(d.bbox[1] * scaleY),
                Math.round(d.bbox[2] * scaleX),
                Math.round(d.bbox[3] * scaleY),
              ],
            }));
            setDetections(mapped);
            drawBoxes(mapped, video.videoWidth, video.videoHeight);

            const tilt = evaluateDeviceTiltGuidance(orientationRef.current);
            const usable = (pyRes.cameraGuidance?.isUsable ?? true) && !tilt;
            if (!usable) {
              const warnMsg =
                tilt?.message ??
                pyRes.cameraGuidance?.message ??
                'Camera view is obstructed. Please adjust your phone.';
              setGuidanceWarning(warnMsg);
              speakCameraCue(warnMsg, 'CRITICAL_OBSTACLE');
            } else {
              setGuidanceWarning(null);
              if (pyRes.voiceAlert?.shouldSpeak && pyRes.voiceAlert.message) {
                const isUrgent =
                  pyRes.voiceAlert.priority === 'CRITICAL' ||
                  pyRes.voiceAlert.priority === 'WARNING';
                speakCameraCue(
                  pyRes.voiceAlert.message,
                  isUrgent ? 'CRITICAL_OBSTACLE' : 'INFO_CAMERA'
                );
              }
            }
          } catch {
            setEngineLabel('BROWSER');
          }
        } else if (detectorRef.current) {
          const coco = await detectWithCocoSsd(detectorRef.current, video);
          const vis = analyzeVideoFrameVisibility(
            video,
            orientationRef.current,
            coco.length > 0
          );
          if (vis && !vis.isUsable && vis.message) {
            setGuidanceWarning(vis.message);
            speakCameraCue(vis.message, 'CRITICAL_OBSTACLE');
          } else {
            setGuidanceWarning(null);
            const hazards = scanSpecializedGroundHazards(video);
            const merged = [...coco, ...hazards];
            setDetections(merged);
            drawBoxes(merged, video.videoWidth, video.videoHeight);
            if (merged[0]) {
              speakCameraCue(
                merged[0].alertMessage,
                merged[0].severity === 'HIGH' ? 'CRITICAL_OBSTACLE' : 'INFO_CAMERA'
              );
            }
          }
        }
      } finally {
        scanBusyRef.current = false;
      }
    };

    void runCycle();
    timerRef.current = window.setInterval(() => {
      void runCycle();
    }, 450);

    return () => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [
    cameraState,
    config.isDeaf,
    engineLabel,
    isNavigationActive,
    isNavigationPaused,
    preferences.alertVolume,
    preferences.assistantPreferences?.speechSpeed,
    preferences.preferredLanguage,
    preferences.voiceInstructions,
    user,
  ]);

  if (!config.isBlind) return null;

  return (
    <Card
      data-navi-section="nav-blind-camera"
      aria-label="Automatic Blind Assistance Camera"
      className="space-y-3 border-2 border-[#3867FF]/35"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-[#3867FF]/12 text-[#3867FF] flex items-center justify-center">
            <Camera className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm sm:text-base font-extrabold">
                Live Blind Assistance Camera
              </h3>
              <Badge
                tone={
                  cameraState === 'ACTIVE'
                    ? 'teal'
                    : cameraState === 'PAUSED'
                      ? 'amber'
                      : cameraState === 'DENIED' || cameraState === 'UNAVAILABLE'
                        ? 'red'
                        : 'slate'
                }
              >
                {cameraState === 'ACTIVE'
                  ? `Camera Active (${engineLabel})`
                  : cameraState === 'PAUSED'
                    ? 'Camera Paused'
                    : cameraState === 'STOPPED'
                      ? 'Camera Stopped'
                      : cameraState}
              </Badge>
            </div>
            <p className="text-xs text-[var(--text-secondary)]" aria-live="polite">
              {statusMessage}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {cameraState === 'ACTIVE' && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setCameraState('PAUSED');
                  setStatusMessage('Blind camera paused. Audio navigation remains active.');
                }}
              >
                <Pause className="h-4 w-4" aria-hidden="true" />
                Pause Camera
              </Button>
              <Button
                type="button"
                size="sm"
                variant="danger"
                onClick={() => stopCameraTracks(true)}
              >
                <CameraOff className="h-4 w-4" aria-hidden="true" />
                Stop Camera
              </Button>
            </>
          )}
          {cameraState === 'PAUSED' && (
            <>
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() => {
                  setCameraState('ACTIVE');
                  setStatusMessage(`Blind camera resumed (${engineLabel}).`);
                }}
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                Resume Camera
              </Button>
              <Button
                type="button"
                size="sm"
                variant="danger"
                onClick={() => stopCameraTracks(true)}
              >
                <CameraOff className="h-4 w-4" aria-hidden="true" />
                Stop Camera
              </Button>
            </>
          )}
          {(cameraState === 'STOPPED' || cameraState === 'DENIED' || cameraState === 'UNAVAILABLE') && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => void startNavigationCamera()}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              {cameraState === 'DENIED' ? 'Retry Camera Permission' : 'Start Camera'}
            </Button>
          )}
        </div>
      </div>

      {guidanceWarning && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/45 bg-amber-500/12 px-3 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <span>{guidanceWarning}</span>
        </div>
      )}

      {(cameraState === 'ACTIVE' || cameraState === 'PAUSED') && (
        <div className="grid sm:grid-cols-12 gap-3 items-center">
          <div className="sm:col-span-5 relative aspect-video rounded-xl overflow-hidden bg-slate-950 border border-slate-800">
            <video
              ref={videoRef}
              playsInline
              muted
              className="absolute inset-0 h-full w-full object-cover"
            />
            <canvas
              ref={canvasRef}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
          </div>
          <div className="sm:col-span-7 space-y-1.5 text-xs">
            <p className="font-bold text-[var(--text-primary)]">
              Live Obstacles Detected ({detections.length})
            </p>
            {detections.length === 0 ? (
              <p className="text-[var(--text-secondary)]">
                Scanning path ahead. No high-confidence objects detected in frame; always keep using your cane or guide aid.
              </p>
            ) : (
              <ul className="space-y-1">
                {detections.slice(0, 3).map((d) => (
                  <li
                    key={d.id}
                    className="rounded-lg bg-[var(--bg-elevated)] px-2.5 py-1.5 font-medium flex items-center justify-between"
                  >
                    <span>{d.alertMessage}</span>
                    <Badge tone={d.severity === 'HIGH' ? 'red' : 'blue'}>{d.position}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
