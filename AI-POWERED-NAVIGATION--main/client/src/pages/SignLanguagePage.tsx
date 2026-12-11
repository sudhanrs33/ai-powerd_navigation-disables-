import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  Camera,
  CameraOff,
  Check,
  Edit3,
  Eye,
  Hand,
  Info,
  Loader2,
  Maximize2,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Smile,
  Volume2,
  X,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Badge, Button, Card, Input } from '../components/ui/Primitives';
import { useAccessibility } from '../contexts/AccessibilityContext';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../lib/api';
import {
  classifyHandLandmarks,
  GESTURE_VOCABULARY,
  HAND_CONNECTIONS,
  loadMediaPipeHandLandmarker,
  measureWaveAmplitude,
  stabilizeGestureHistory,
  type GestureClassificationResult,
  type HandModelStatus,
  type MediaPipeHandLandmarkerHandle,
  type NormalizedLandmark,
} from '../lib/handGestureClassifier';
import { speakText } from '../lib/speech';
import {
  analyzeVideoFrameVisibility,
  captureCompressedVideoFrame,
} from '../lib/visionAdapter';
import type { PythonVisionStatus, VisionAnalysisResult } from '../types';

interface SignEntry {
  id: string;
  word: string;
  category: 'ESSENTIAL' | 'NAVIGATION' | 'EMERGENCY';
  summary: string;
  steps: string[];
  visualCue: string;
}

const SIGN_REFERENCES: SignEntry[] = [
  {
    id: 'help',
    word: 'HELP',
    category: 'ESSENTIAL',
    summary: 'Place closed fist (thumb up) onto open palm and lift both upward.',
    steps: [
      'Hold your non-dominant hand flat, palm facing up.',
      'Make a thumbs-up fist with your dominant hand and rest it on your open palm.',
      'Raise both hands upward together twice to emphasize urgency.',
    ],
    visualCue: 'Fist + Open Palm ↑',
  },
  {
    id: 'hospital',
    word: 'HOSPITAL',
    category: 'EMERGENCY',
    summary: 'Draw a cross shape on your upper non-dominant arm using two extended fingers.',
    steps: [
      'Extend your index and middle fingers together (H-handshape).',
      'Draw a vertical line down your opposite upper arm.',
      'Draw a horizontal line across it to form a medical cross.',
    ],
    visualCue: 'H-Hand Cross on Arm (+)',
  },
  {
    id: 'thank-you',
    word: 'THANK YOU',
    category: 'ESSENTIAL',
    summary: 'Touch fingertips to chin and move hand forward toward the listener.',
    steps: [
      'Keep fingers flat and together.',
      'Touch fingertips lightly to your chin or lips.',
      'Move your hand forward and slightly downward.',
    ],
    visualCue: 'Chin → Forward',
  },
  {
    id: 'stop',
    word: 'STOP / WAIT',
    category: 'NAVIGATION',
    summary: 'Bring the side of one flat hand firmly down onto the open palm of the other.',
    steps: [
      'Hold one hand flat, palm facing upward.',
      'Bring your other flat hand down perpendicular onto the open palm.',
      'Hold steady to indicate stopping movement.',
    ],
    visualCue: 'Flat Edge ⊥ Palm',
  },
  {
    id: 'restroom',
    word: 'RESTROOM',
    category: 'NAVIGATION',
    summary: 'Make a T-handshape (thumb tucked between index & middle finger) and shake side-to-side.',
    steps: [
      'Form a fist with your thumb tucked under your index finger ("T").',
      'Twist or shake your wrist slightly side-to-side twice.',
    ],
    visualCue: 'T-Hand Shake ↔',
  },
  {
    id: 'where',
    word: 'WHERE / DIRECTIONS',
    category: 'NAVIGATION',
    summary: 'Point index finger upward and wave side-to-side with a questioning expression.',
    steps: [
      'Raise your eyebrows slightly (non-manual question marker).',
      'Hold your index finger up and move it gently left and right.',
    ],
    visualCue: 'Index ↑ Wave ↔',
  },
  {
    id: 'emergency',
    word: 'EMERGENCY',
    category: 'EMERGENCY',
    summary: 'Form an E-handshape and shake firmly side-to-side near shoulder height.',
    steps: [
      'Curl fingers down toward thumb to form an "E".',
      'Shake firmly back and forth to signal immediate assistance.',
    ],
    visualCue: 'E-Hand Firm Shake',
  },
  {
    id: 'water',
    word: 'WATER',
    category: 'ESSENTIAL',
    summary: 'Form a W-handshape (3 fingers up) and tap your index finger lightly against your chin.',
    steps: [
      'Hold up index, middle, and ring fingers ("W").',
      'Tap the index finger side lightly on your chin twice.',
    ],
    visualCue: 'W-Hand Tap Chin',
  },
];

const QUICK_COMMUNICATION_PHRASES = [
  'I need help.',
  'I cannot speak. Please use text.',
  'Yes, please.',
  'No, thank you.',
  'Stop here, please.',
  'Thank you for helping me.',
  'I need assistance finding my route.',
];

function SignIllustration({ cue, word }: { cue: string; word: string }) {
  return (
    <svg
      viewBox="0 0 220 110"
      className="w-full h-28 rounded-xl border border-white/15 shadow-inner"
      role="img"
      aria-label={`Illustrated sign diagram for ${word}`}
    >
      <defs>
        <linearGradient id={`signBg-${word}`} x1="0" y1="0" x2="220" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#101B3D" />
          <stop offset="100%" stopColor="#1a2961" />
        </linearGradient>
      </defs>
      <rect width="220" height="110" rx="12" fill={`url(#signBg-${word})`} />
      <circle cx="54" cy="55" r="24" fill="#3867FF" fillOpacity="0.28" stroke="#25C9E8" strokeWidth="2" />
      <path
        d="M44 62 V44 M50 62 V38 M56 62 V38 M62 62 V42 M40 54 L44 48"
        stroke="#FFFFFF"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <text x="95" y="48" fill="#25C9E8" fontSize="11" fontWeight="700">
        {word}
      </text>
      <text x="95" y="68" fill="#F8FAFC" fontSize="12" fontWeight="600">
        {cue}
      </text>
    </svg>
  );
}

export function SignLanguagePage() {
  const { user, updatePreferences } = useAuth();
  const { preferences } = useAccessibility();

  const [filter, setFilter] = useState<'ALL' | 'ESSENTIAL' | 'NAVIGATION' | 'EMERGENCY'>('ALL');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraPaused, setCameraPaused] = useState(false);
  const [commDirection, setCommDirection] = useState<'MY_GESTURE' | 'OTHER_PERSON'>('MY_GESTURE');
  const [expressionCuesEnabled, setExpressionCuesEnabled] = useState(false);
  const [expressionCue, setExpressionCue] = useState<{
    faceDetected: boolean;
    cue: string;
    confidence: number;
    uncertain: boolean;
    disclaimer: string;
  } | null>(null);
  const [recentMessages, setRecentMessages] = useState<
    Array<{ id: string; gesture: string; phrase: string; confidence: number; direction: string; at: string }>
  >([]);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [camError, setCamError] = useState<string | null>(null);
  const [cvEngine, setCvEngine] = useState<'BROWSER' | 'PYTHON'>('BROWSER');
  const [pythonStatus, setPythonStatus] = useState<PythonVisionStatus | null>(null);
  const [modelStatus, setModelStatus] = useState<HandModelStatus>({
    state: 'IDLE',
    message: 'MediaPipe Hand Landmarker loads when camera starts.',
  });

  const [classification, setClassification] = useState<GestureClassificationResult>({
    handDetected: false,
    gesture: 'None',
    phrase: '',
    confidence: 0,
    uncertain: false,
    details: 'Start Camera to detect supported hand gestures.',
  });
  const [draftPhrase, setDraftPhrase] = useState('');
  const [isEditingPhrase, setIsEditingPhrase] = useState(false);
  const [showLargeTextCard, setShowLargeTextCard] = useState(false);

  const [geminiConsent, setGeminiConsent] = useState(
    preferences.assistantPreferences?.allowGeminiVision ?? false
  );
  const [personLoading, setPersonLoading] = useState(false);
  const [personResult, setPersonResult] = useState<VisionAnalysisResult | null>(null);
  const [personError, setPersonError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<MediaPipeHandLandmarkerHandle | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastDetectTsRef = useRef<number>(0);
  const wristHistoryRef = useRef<number[]>([]);
  const historyRef = useRef<GestureClassificationResult[]>([]);

  const savedPhrasesQuery = useQuery({
    queryKey: ['saved-phrases'],
    enabled: Boolean(user),
    queryFn: () => api.communication.listPhrases().then((r) => r.phrases),
  });

  const visibleSigns =
    filter === 'ALL'
      ? SIGN_REFERENCES
      : SIGN_REFERENCES.filter((s) => s.category === filter);

  const combinedQuickPhrases = Array.from(
    new Set([
      ...(savedPhrasesQuery.data?.map((p) => p.phrase) ?? []),
      ...QUICK_COMMUNICATION_PHRASES,
    ])
  ).slice(0, 10);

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
    return () => {
      stopCamera();
    };
  }, []);

  function drawHandSkeleton(landmarks: NormalizedLandmark[], width: number, height: number) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = Math.max(2.5, width / 260);
    for (const [startIdx, endIdx] of HAND_CONNECTIONS) {
      const a = landmarks[startIdx];
      const b = landmarks[endIdx];
      if (!a || !b) continue;
      ctx.beginPath();
      ctx.moveTo(a.x * width, a.y * height);
      ctx.lineTo(b.x * width, b.y * height);
      ctx.stroke();
    }

    ctx.fillStyle = '#10B981';
    for (const pt of landmarks) {
      ctx.beginPath();
      ctx.arc(pt.x * width, pt.y * height, Math.max(4, width / 160), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function clearHandCanvas() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }

  function stopCamera() {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    wristHistoryRef.current = [];
    historyRef.current = [];
    clearHandCanvas();
    setCameraPaused(false);
    setExpressionCue(null);
    setCameraActive(false);
  }

  function handleClearAndRestart() {
    wristHistoryRef.current = [];
    historyRef.current = [];
    clearHandCanvas();
    setDraftPhrase('');
    setIsEditingPhrase(false);
    setExpressionCue(null);
    setPersonResult(null);
    setPersonError(null);
    setClassification({
      handDetected: false,
      gesture: 'None',
      phrase: '',
      confidence: 0,
      uncertain: false,
      details: 'Cleared previous gesture. Ready to scan next hand pose.',
    });
  }

  function handleConfirmMessage(text = draftPhrase) {
    const clean = text.trim();
    if (!clean) return;
    setRecentMessages((prev) =>
      [
        {
          id: `rec-${Date.now()}`,
          gesture: classification.handDetected ? classification.gesture : 'Typed / Confirmed',
          phrase: clean,
          confidence: classification.confidence,
          direction: commDirection === 'MY_GESTURE' ? 'My Gesture' : 'Other Person',
          at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
        ...prev,
      ].slice(0, 8)
    );
    setIsEditingPhrase(false);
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

  async function startCamera(targetFacing = facingMode) {
    stopCamera();
    setCamError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError('Camera API unavailable in this browser. Use Quick Phrases or typed Speech below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: targetFacing },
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
      }
      setCameraActive(true);
      if (cvEngine === 'PYTHON') {
        setModelStatus({
          state: 'READY',
          message: 'Python OpenCV + MediaPipe Hand Landmarker active',
        });
      } else {
        setModelStatus({ state: 'LOADING', message: 'Loading MediaPipe 21-point Hand Landmarker...' });
        const loaded = await loadMediaPipeHandLandmarker();
        landmarkerRef.current = loaded.landmarker;
        setModelStatus(loaded.status);
      }
    } catch (err) {
      setCamError(err instanceof Error ? err.message : 'Camera permission denied.');
    }
  }

  useEffect(() => {
    if (cameraActive && cvEngine === 'BROWSER' && !landmarkerRef.current) {
      setModelStatus({ state: 'LOADING', message: 'Loading MediaPipe 21-point Hand Landmarker...' });
      void loadMediaPipeHandLandmarker().then((loaded) => {
        landmarkerRef.current = loaded.landmarker;
        setModelStatus(loaded.status);
      });
    }
  }, [cameraActive, cvEngine]);

  // Run monotonic inference loop via Python CV Engine (~3 FPS) OR Browser MediaPipe (~15 FPS)
  useEffect(() => {
    if (!cameraActive || cameraPaused) return;
    let cancelled = false;
    let pyInFlight = false;

    const tick = () => {
      if (cancelled) return;
      const now = performance.now();
      const video = videoRef.current;

      if (cvEngine === 'PYTHON' && user) {
        if (
          video &&
          video.readyState >= 2 &&
          video.videoWidth > 0 &&
          !pyInFlight &&
          now - lastDetectTsRef.current >= 320
        ) {
          lastDetectTsRef.current = now;
          pyInFlight = true;
          const frame = captureCompressedVideoFrame(video, 512, 0.7);
          if (frame) {
            const waveSpan = measureWaveAmplitude(wristHistoryRef.current);
            void api.vision
              .pythonHands({
                imageBase64: frame,
                motionSpanX: waveSpan,
                includeExpressionCues: expressionCuesEnabled,
              })
              .then((pyHand) => {
                if (cancelled) return;
                if (pyHand.expressionCue) {
                  setExpressionCue(pyHand.expressionCue);
                } else if (!expressionCuesEnabled) {
                  setExpressionCue(null);
                }
                if (!pyHand.handDetected || pyHand.landmarks.length < 21) {
                  wristHistoryRef.current = [];
                  clearHandCanvas();
                  const vis = analyzeVideoFrameVisibility(video, null, false);
                  const blockedOrDark =
                    vis && (vis.status === 'BLOCKED' || vis.status === 'TOO_DARK') ? vis.message : null;
                  setClassification({
                    handDetected: false,
                    gesture: 'None',
                    phrase: '',
                    confidence: 0,
                    uncertain: false,
                    details: blockedOrDark ?? pyHand.details,
                  });
                } else {
                  drawHandSkeleton(pyHand.landmarks, video.videoWidth, video.videoHeight);
                  wristHistoryRef.current = [
                    ...wristHistoryRef.current.slice(-5),
                    pyHand.landmarks[0].x,
                  ];
                  const pred: GestureClassificationResult = {
                    handDetected: true,
                    gesture: pyHand.gesture as GestureClassificationResult['gesture'],
                    phrase: pyHand.phrase,
                    confidence: pyHand.confidence,
                    uncertain: pyHand.uncertain,
                    details: `${pyHand.details} (${pyHand.processingMs}ms)`,
                  };
                  historyRef.current = [...historyRef.current.slice(-4), pred];
                  const stabilized = stabilizeGestureHistory(historyRef.current) ?? pred;
                  setClassification(stabilized);
                  if (stabilized.phrase && !isEditingPhrase && !stabilized.uncertain) {
                    setDraftPhrase(stabilized.phrase);
                  }
                }
              })
              .catch(() => {
                if (!cancelled) {
                  setCamError('Python CV server unavailable — switched to Browser MediaPipe.');
                  setCvEngine('BROWSER');
                }
              })
              .finally(() => {
                pyInFlight = false;
              });
          } else {
            pyInFlight = false;
          }
        }
      } else {
        const landmarker = landmarkerRef.current;
        if (
          video &&
          landmarker &&
          video.readyState >= 2 &&
          video.videoWidth > 0 &&
          now - lastDetectTsRef.current >= 66
        ) {
          lastDetectTsRef.current = now;
          try {
            const result = landmarker.detectForVideo(video, now);
            const hand = result.landmarks?.[0];
            if (!hand || hand.length < 21) {
              wristHistoryRef.current = [];
              clearHandCanvas();
              const vis = analyzeVideoFrameVisibility(video, null, false);
              const blockedOrDark =
                vis && (vis.status === 'BLOCKED' || vis.status === 'TOO_DARK') ? vis.message : null;
              setClassification({
                handDetected: false,
                gesture: 'None',
                phrase: '',
                confidence: 0,
                uncertain: false,
                details: blockedOrDark ?? 'Show one hand in good lighting inside the frame.',
              });
            } else {
              drawHandSkeleton(hand, video.videoWidth, video.videoHeight);
              wristHistoryRef.current = [...wristHistoryRef.current.slice(-5), hand[0].x];
              const waveSpan = measureWaveAmplitude(wristHistoryRef.current);

              const framePred = classifyHandLandmarks(hand, waveSpan);
              historyRef.current = [...historyRef.current.slice(-4), framePred];
              const stabilized = stabilizeGestureHistory(historyRef.current) ?? framePred;
              setClassification(stabilized);

              if (stabilized.phrase && !isEditingPhrase && !stabilized.uncertain) {
                setDraftPhrase(stabilized.phrase);
              }
            }
          } catch {
            // Ignore transient frame timestamp glitch
          }
        }
      }

      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [cameraActive, cameraPaused, cvEngine, expressionCuesEnabled, isEditingPhrase, user]);

  function handleSpeakResult(textToSpeak = draftPhrase) {
    const clean = textToSpeak.trim();
    if (!clean) return;
    speakText(clean, {
      volume: preferences.alertVolume,
      lang: preferences.assistantPreferences?.voiceLanguage || preferences.preferredLanguage,
      rate:
        preferences.assistantPreferences?.speechSpeed ??
        preferences.communicationPreferences?.speechRate ??
        0.95,
      voiceName:
        preferences.assistantPreferences?.voiceName ||
        preferences.communicationPreferences?.voiceName,
      interrupt: true,
    });
  }

  async function handleEnableGeminiConsent(enabled: boolean) {
    setGeminiConsent(enabled);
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

  async function handleAnalyzeOtherPerson() {
    if (!cameraActive || !videoRef.current || personLoading) return;
    if (!geminiConsent) {
      setPersonError('Grant Gemini Vision consent below before sending a sampled frame.');
      return;
    }
    if (!user) {
      setPersonError('Sign in to analyze another person’s visible actions using Gemini Vision.');
      return;
    }
    const frame = captureCompressedVideoFrame(videoRef.current, 640, 0.72);
    if (!frame) {
      setPersonError('Camera video frame not ready yet.');
      return;
    }
    setPersonLoading(true);
    setPersonError(null);
    try {
      const res = await api.assistant.analyzeVision({
        imageBase64: frame,
        mimeType: 'image/jpeg',
        mode: 'OTHER_PERSON_ACTION',
        userConsentConfirmed: true,
      });
      setPersonResult(res);
    } catch (err) {
      setPersonError(
        err instanceof Error ? err.message : 'Could not analyze visible action right now.'
      );
    } finally {
      setPersonLoading(false);
    }
  }

  return (
    <AppShell
      title="Camera Communication & Sign Assistant"
      subtitle="Recognize supported communication gestures with MediaPipe, edit and speak phrases aloud, or understand visible actions."
    >
      <div className="space-y-6">
        {/* Primary Camera Communication Assistant Module */}
        <Card variant="elevated" data-navi-section="signs-grid" className="space-y-5 border-2 border-[#12BFA5]/35">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <div className="h-9 w-9 rounded-xl bg-[#12BFA5]/15 text-[#12BFA5] flex items-center justify-center">
                  <Hand className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="text-xl font-extrabold tracking-tight">
                  Camera Communication Assistant
                </h2>
                <Badge tone={modelStatus.state === 'READY' ? 'teal' : 'cyan'}>
                  {modelStatus.state === 'READY' ? 'MediaPipe Hand Landmarker Active' : '7-Gesture Vocabulary'}
                </Badge>
              </div>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                Two-way communication helper: translate your supported gestures into text &amp; speech, or observe another person&rsquo;s gestures.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant={commDirection === 'MY_GESTURE' ? 'secondary' : 'outline'}
                onClick={() => {
                  setCommDirection('MY_GESTURE');
                  setFacingMode('user');
                  if (cameraActive) void startCamera('user');
                }}
              >
                My Gesture &rarr; Speech
              </Button>
              <Button
                size="sm"
                variant={commDirection === 'OTHER_PERSON' ? 'secondary' : 'outline'}
                onClick={() => {
                  setCommDirection('OTHER_PERSON');
                  setFacingMode('environment');
                  if (cameraActive) void startCamera('environment');
                }}
              >
                Other Person&rsquo;s Gesture
              </Button>
              <Button
                size="sm"
                variant={cvEngine === 'PYTHON' ? 'primary' : 'outline'}
                onClick={() => setCvEngine('PYTHON')}
              >
                Python CV ({pythonStatus?.available ? 'Ready' : 'Offline'})
              </Button>
              <Button
                size="sm"
                variant={cvEngine === 'BROWSER' ? 'primary' : 'outline'}
                onClick={() => setCvEngine('BROWSER')}
              >
                Browser On-Device
              </Button>
              {!cameraActive ? (
                <Button size="lg" variant="primary" onClick={() => void startCamera()}>
                  <Camera className="h-5 w-5" aria-hidden="true" />
                  Start Camera
                </Button>
              ) : (
                <>
                  <Button
                    size="md"
                    variant={cameraPaused ? 'primary' : 'outline'}
                    onClick={() => setCameraPaused((p) => !p)}
                  >
                    {cameraPaused ? (
                      <>
                        <Play className="h-4 w-4" aria-hidden="true" />
                        Resume
                      </>
                    ) : (
                      <>
                        <Pause className="h-4 w-4" aria-hidden="true" />
                        Pause
                      </>
                    )}
                  </Button>
                  <Button size="lg" variant="danger" onClick={stopCamera}>
                    <CameraOff className="h-5 w-5" aria-hidden="true" />
                    Stop Camera
                  </Button>
                  <Button
                    size="md"
                    variant="outline"
                    onClick={handleClearAndRestart}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    Clear &amp; Restart
                  </Button>
                  <Button
                    size="md"
                    variant="outline"
                    onClick={() => {
                      const nextMode = facingMode === 'user' ? 'environment' : 'user';
                      setFacingMode(nextMode);
                      void startCamera(nextMode);
                    }}
                  >
                    Switch Camera ({facingMode === 'user' ? 'Front' : 'Back'})
                  </Button>
                </>
              )}
            </div>
          </div>

          <div
            role="note"
            className="rounded-xl border border-[#3867FF]/30 bg-[#3867FF]/8 p-3.5 text-xs flex items-start gap-2.5"
          >
            <Info className="h-4 w-4 text-[#3867FF] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong>Honest Scope Notice:</strong> MediaPipe detects 21 hand landmarks for <strong>9 validated gestures</strong> (Yes, No, Help, Stop, Thank you, Hello, I need assistance, Pointing Left, Pointing Right). This is not complete ASL/ISL translation. Optional facial-expression cues describe uncertain observable posture only and never store images or identify people.
            </div>
          </div>

          {camError && (
            <p role="alert" className="rounded-xl bg-red-500/12 border border-red-500/30 p-3 text-xs font-semibold text-red-700 dark:text-red-300">
              {camError}
            </p>
          )}

          <div className="grid lg:grid-cols-12 gap-5">
            {/* Live Preview + Landmark Overlay */}
            <div className="lg:col-span-6 space-y-2">
              <div className="relative w-full aspect-video max-h-[380px] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
                <div
                  className={
                    facingMode === 'user'
                      ? 'relative w-full h-full -scale-x-100'
                      : 'relative w-full h-full'
                  }
                >
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-150 ${
                      cameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
                    }`}
                  />
                  <canvas
                    ref={canvasRef}
                    className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                  />
                </div>
                {!cameraActive && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center text-slate-200 p-6 space-y-2">
                    <Hand className="h-9 w-9 mx-auto text-sky-400" aria-hidden="true" />
                    <p className="text-sm font-semibold">Camera Communication Preview</p>
                    <p className="text-xs text-slate-300">
                      Press Start Camera to detect supported gestures or observe another person.
                    </p>
                  </div>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Model status: {modelStatus.message}
              </p>
            </div>

            {/* Recognized Gesture + Confirmation + Edit & Speak Controls */}
            <div className="lg:col-span-6 flex flex-col justify-between gap-4">
              <div className="elevated-card rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                    Detected Gesture
                  </span>
                  <div className="flex items-center gap-2">
                    <Badge tone={classification.handDetected ? (classification.uncertain ? 'orange' : 'teal') : 'slate'}>
                      {classification.gesture}
                    </Badge>
                    <Badge tone="blue">
                      Confidence: {Math.round(classification.confidence * 100)}%
                    </Badge>
                  </div>
                </div>

                <p className="text-xs text-[var(--text-secondary)]">{classification.details}</p>

                {(classification.uncertain || (classification.handDetected && classification.confidence < 0.65)) && (
                  <div
                    role="status"
                    className="rounded-xl border border-amber-500/40 bg-amber-500/12 p-2.5 text-xs font-semibold text-amber-800 dark:text-amber-200"
                  >
                    Gesture not recognized clearly. Please try again or type your message.
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="comm-recognized-phrase" className="block text-xs font-bold">
                    Recognized Communication / Edit Before Speaking
                  </label>
                  <Input
                    id="comm-recognized-phrase"
                    value={draftPhrase}
                    onChange={(e) => {
                      setIsEditingPhrase(true);
                      setDraftPhrase(e.target.value);
                    }}
                    placeholder="Recognized gesture phrase appears here, or type anything..."
                  />
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    type="button"
                    size="md"
                    variant="primary"
                    disabled={!draftPhrase.trim()}
                    onClick={() => {
                      handleConfirmMessage(draftPhrase);
                      handleSpeakResult(draftPhrase);
                    }}
                  >
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                    Confirm &amp; Speak
                  </Button>
                  <Button
                    type="button"
                    size="md"
                    variant="outline"
                    disabled={!draftPhrase.trim()}
                    onClick={() => handleConfirmMessage(draftPhrase)}
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    Confirm Text
                  </Button>
                  <Button
                    type="button"
                    size="md"
                    variant="outline"
                    disabled={!draftPhrase.trim()}
                    onClick={() => setShowLargeTextCard(true)}
                  >
                    <Maximize2 className="h-4 w-4" aria-hidden="true" />
                    Show as Text
                  </Button>
                  <Button
                    type="button"
                    size="md"
                    variant="outline"
                    onClick={() => setIsEditingPhrase(true)}
                  >
                    <Edit3 className="h-4 w-4" aria-hidden="true" />
                    Edit
                  </Button>
                  <Button
                    type="button"
                    size="md"
                    variant="ghost"
                    onClick={handleClearAndRestart}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                    Clear
                  </Button>
                </div>
              </div>

              {/* Optional Python Facial-Expression Cue Helper (Uncertain Observable Cues Only) */}
              <div className="elevated-card rounded-2xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold flex items-center gap-1.5">
                      <Smile className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
                      Optional Facial-Expression Visual Cues (Python OpenCV)
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Describes uncertain visual cues (e.g., smiling-like or frowning-like curve) with zero identity recognition or image storage.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={expressionCuesEnabled ? 'secondary' : 'outline'}
                    disabled={cvEngine !== 'PYTHON' || !user}
                    onClick={() => {
                      setExpressionCuesEnabled((v) => !v);
                      setExpressionCue(null);
                    }}
                  >
                    {expressionCuesEnabled ? 'Visual Cues: ON' : 'Enable Visual Cues'}
                  </Button>
                </div>
                {cvEngine !== 'PYTHON' || !user ? (
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Requires Python CV mode while signed in.
                  </p>
                ) : expressionCue ? (
                  <div
                    role="status"
                    className="rounded-xl border border-[#12BFA5]/35 bg-[#12BFA5]/10 p-2.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--text-primary)]">
                        {expressionCue.cue}
                      </span>
                      <Badge tone="orange">
                        Uncertain Cue ({Math.round(expressionCue.confidence * 100)}%)
                      </Badge>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {expressionCue.disclaimer}
                    </p>
                  </div>
                ) : null}
              </div>

              {/* Understand Other Person's Visible Actions (Gemini Vision Consented) */}
              <div className="elevated-card rounded-2xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold flex items-center gap-1.5">
                      <Eye className="h-4 w-4 text-[#8057F5]" aria-hidden="true" />
                      Understand Other Person (Observation Only)
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Switch to back camera, point at another person, and describe strictly observable actions.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!cameraActive || personLoading || !geminiConsent}
                    onClick={() => void handleAnalyzeOtherPerson()}
                  >
                    {personLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Describe Action
                  </Button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1 border-t border-[var(--border-subtle)]">
                  <span className="flex items-center gap-1 text-[var(--text-secondary)]">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#12BFA5]" aria-hidden="true" />
                    Gemini Vision Consent: {geminiConsent ? 'Enabled (Sampled)' : 'Off'}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={geminiConsent ? 'outline' : 'accent'}
                    onClick={() => void handleEnableGeminiConsent(!geminiConsent)}
                  >
                    {geminiConsent ? 'Disable Gemini Vision' : 'Allow Gemini Vision'}
                  </Button>
                </div>

                {personError && (
                  <p role="alert" className="text-xs text-amber-700 dark:text-amber-300 font-medium">
                    {personError}
                  </p>
                )}

                {personResult && (
                  <div role="status" className="rounded-xl bg-[#8057F5]/10 border border-[#8057F5]/30 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#8057F5]">Observed Action</span>
                      <Badge tone={personResult.confidenceLevel === 'HIGH' ? 'teal' : 'orange'}>
                        {personResult.confidenceLevel}
                      </Badge>
                    </div>
                    <p className="font-semibold text-[var(--text-primary)]">{personResult.description}</p>
                    <p className="text-[var(--text-secondary)]">
                      <strong>Observation:</strong> {personResult.observation} &bull; <strong>Note:</strong> {personResult.interpretationNote}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {recentMessages.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Recent Recognized Messages</h3>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setRecentMessages([])}
                >
                  Clear Log
                </Button>
              </div>
              <ul className="grid sm:grid-cols-2 gap-2">
                {recentMessages.map((entry) => (
                  <li
                    key={entry.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-bold truncate text-[var(--text-primary)]">{entry.phrase}</p>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        {entry.direction} &bull; {entry.gesture} &bull; {entry.at}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDraftPhrase(entry.phrase);
                        handleSpeakResult(entry.phrase);
                      }}
                    >
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Supported Gesture Vocabulary + One-Tap Quick Communication Phrases */}
          <div className="grid lg:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-subtle)]">
            <div className="space-y-2">
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <Check className="h-4 w-4 text-[#12BFA5]" aria-hidden="true" />
                <span>Supported Initial Gesture Vocabulary (7 Gestures)</span>
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  + Pointing Left / Right
                </span>
              </h3>
              <ul className="grid sm:grid-cols-2 gap-2 text-xs">
                {GESTURE_VOCABULARY.map((item) => (
                  <li
                    key={item.gesture}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
                  >
                    <p className="font-bold text-[var(--text-primary)]">
                      {item.gesture} &rarr; &ldquo;{item.phrase}&rdquo;
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)]">{item.handShapeHint}</p>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <MessageSquare className="h-4 w-4 text-[#3867FF]" aria-hidden="true" />
                Quick Communication Phrases
              </h3>
              <div className="flex flex-wrap gap-2">
                {combinedQuickPhrases.map((phrase) => (
                  <Button
                    key={phrase}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setDraftPhrase(phrase);
                      setIsEditingPhrase(true);
                      handleSpeakResult(phrase);
                    }}
                  >
                    <Volume2 className="h-3.5 w-3.5 text-[#3867FF]" aria-hidden="true" />
                    {phrase}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </Card>

        {/* Category Filters & Illustrated Sign-Language Reference Cards */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {(['ALL', 'ESSENTIAL', 'NAVIGATION', 'EMERGENCY'] as const).map((cat) => (
              <Button
                key={cat}
                size="sm"
                variant={filter === cat ? 'primary' : 'outline'}
                onClick={() => setFilter(cat)}
              >
                {cat}
              </Button>
            ))}
          </div>
          <Badge tone="cyan">
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            {visibleSigns.length} Illustrated Signs
          </Badge>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {visibleSigns.map((sign) => (
            <Card key={sign.id} variant="elevated" className="space-y-3 flex flex-col justify-between hover:-translate-y-0.5 transition-all">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-extrabold tracking-tight">{sign.word}</h2>
                  <Badge
                    tone={
                      sign.category === 'EMERGENCY'
                        ? 'red'
                        : sign.category === 'NAVIGATION'
                          ? 'blue'
                          : 'teal'
                    }
                  >
                    {sign.category}
                  </Badge>
                </div>
                <SignIllustration cue={sign.visualCue} word={sign.word} />
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  {sign.summary}
                </p>
                <ol className="text-xs text-[var(--text-secondary)] space-y-1 list-decimal list-inside">
                  {sign.steps.map((st, idx) => (
                    <li key={idx}>{st}</li>
                  ))}
                </ol>
              </div>
            </Card>
          ))}
        </div>

        {/* Fullscreen Large Text Communication Card */}
        {showLargeTextCard && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Communication Text Card"
            className="fixed inset-0 z-50 hero-mesh-bg text-white p-6 flex flex-col items-center justify-center gap-6 page-enter"
          >
            <p className="text-xs font-extrabold uppercase tracking-widest text-[#5EEAD4]">
              NAVIGUIDE AI &bull; COMMUNICATION CARD
            </p>
            <p className="text-3xl sm:text-5xl font-black text-center max-w-2xl leading-tight">
              {draftPhrase}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button size="lg" variant="accent" onClick={() => handleSpeakResult(draftPhrase)}>
                <Volume2 className="h-5 w-5" aria-hidden="true" />
                Speak Aloud
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="!bg-white/10 !text-white !border-white/30"
                onClick={() => setShowLargeTextCard(false)}
              >
                <X className="h-5 w-5" aria-hidden="true" />
                Close
              </Button>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
