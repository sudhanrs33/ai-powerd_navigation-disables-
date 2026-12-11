export interface NormalizedLandmark {
  x: number;
  y: number;
  z?: number;
}

export type SupportedGestureName =
  | 'Yes'
  | 'No'
  | 'Help'
  | 'Stop'
  | 'Thank you'
  | 'Hello'
  | 'I need assistance'
  | 'Pointing Left'
  | 'Pointing Right';

export interface GestureVocabularyItem {
  gesture: SupportedGestureName;
  phrase: string;
  handShapeHint: string;
}

export const GESTURE_VOCABULARY: GestureVocabularyItem[] = [
  {
    gesture: 'Yes',
    phrase: 'Yes',
    handShapeHint: 'Thumbs Up (thumb extended upward, four fingers curled)',
  },
  {
    gesture: 'No',
    phrase: 'No',
    handShapeHint: 'Thumbs Down (thumb pointing downward, four fingers curled)',
  },
  {
    gesture: 'Stop',
    phrase: 'Stop',
    handShapeHint: 'Open Palm steady facing camera (all 5 fingers extended upright)',
  },
  {
    gesture: 'Hello',
    phrase: 'Hello',
    handShapeHint: 'Open 5-finger palm waving horizontally side to side',
  },
  {
    gesture: 'Help',
    phrase: 'I need help.',
    handShapeHint: 'Index finger extended upright alone (3 fingers curled, thumb tucked)',
  },
  {
    gesture: 'Thank you',
    phrase: 'Thank you.',
    handShapeHint: 'Two fingers extended upright in a V-shape (ring & pinky curled)',
  },
  {
    gesture: 'I need assistance',
    phrase: 'I need assistance.',
    handShapeHint: 'Thumb, Index, and Pinky extended (Middle & Ring fingers curled)',
  },
  {
    gesture: 'Pointing Left',
    phrase: 'Look or go left.',
    handShapeHint: 'Index finger extended pointing left horizontally',
  },
  {
    gesture: 'Pointing Right',
    phrase: 'Look or go right.',
    handShapeHint: 'Index finger extended pointing right horizontally',
  },
];

export interface GestureClassificationResult {
  handDetected: boolean;
  gesture: SupportedGestureName | 'Unclear Gesture' | 'None';
  phrase: string;
  confidence: number;
  uncertain: boolean;
  details: string;
}

export interface HandModelStatus {
  state: 'IDLE' | 'LOADING' | 'READY' | 'UNAVAILABLE';
  message: string;
}

/**
 * Standard MediaPipe 21-point hand skeleton connections for drawing live overlays.
 */
export const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

function dist2d(a: NormalizedLandmark, b: NormalizedLandmark): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function jointAlignment(
  a: NormalizedLandmark,
  b: NormalizedLandmark,
  c: NormalizedLandmark
): number {
  const v1x = b.x - a.x;
  const v1y = b.y - a.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const mag1 = Math.hypot(v1x, v1y);
  const mag2 = Math.hypot(v2x, v2y);
  if (mag1 < 1e-4 || mag2 < 1e-4) return 0;
  return (v1x * v2x + v1y * v2y) / (mag1 * mag2);
}

function isFingerExtended(
  landmarks: NormalizedLandmark[],
  mcpIdx: number,
  pipIdx: number,
  dipIdx: number,
  tipIdx: number
): boolean {
  const wrist = landmarks[0];
  const mcp = landmarks[mcpIdx];
  const pip = landmarks[pipIdx];
  const dip = landmarks[dipIdx];
  const tip = landmarks[tipIdx];
  const tipToWrist = dist2d(tip, wrist);
  const pipToWrist = dist2d(pip, wrist);
  const mcpToWrist = dist2d(mcp, wrist);
  const cosPip = jointAlignment(mcp, pip, dip);
  const cosDip = jointAlignment(pip, dip, tip);
  const straightJoints = cosPip > 0.45 && cosDip > 0.35;
  return (tipToWrist > pipToWrist * 1.12 && pipToWrist >= mcpToWrist * 0.9) || (straightJoints && tipToWrist > pipToWrist * 1.04);
}

/**
 * Computes horizontal wrist oscillation span across recent tracked frames.
 */
export function measureWaveAmplitude(wristXHistory: number[]): number {
  if (wristXHistory.length < 3) return 0;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const x of wristXHistory) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  return maxX - minX;
}

/**
 * Pure geometric classifier operating on normalized 21-point MediaPipe hand landmarks.
 * Supports 7 explicitly documented gestures and flags uncertain poses instead of guessing.
 */
export function classifyHandLandmarks(
  landmarks: NormalizedLandmark[] | null | undefined,
  motionSpanX = 0
): GestureClassificationResult {
  if (!landmarks || landmarks.length < 21) {
    return {
      handDetected: false,
      gesture: 'None',
      phrase: '',
      confidence: 0,
      uncertain: false,
      details: 'No hand detected in frame.',
    };
  }

  const wrist = landmarks[0];
  const indexMcp = landmarks[5];
  const pinkyMcp = landmarks[17];
  const thumbMcp = landmarks[2];
  const thumbIp = landmarks[3];
  const thumbTip = landmarks[4];

  const palmScale = Math.max(0.04, dist2d(wrist, landmarks[9]));

  const indexOpen = isFingerExtended(landmarks, 5, 6, 7, 8);
  const middleOpen = isFingerExtended(landmarks, 9, 10, 11, 12);
  const ringOpen = isFingerExtended(landmarks, 13, 14, 15, 16);
  const pinkyOpen = isFingerExtended(landmarks, 17, 18, 19, 20);

  // Thumb is extended outward from the index knuckle / palm center and beyond its IP joint
  const thumbSpanRatio = dist2d(thumbTip, pinkyMcp) / palmScale;
  const thumbTipRatio = dist2d(thumbTip, indexMcp) / palmScale;
  const thumbOut =
    dist2d(thumbTip, wrist) > dist2d(thumbIp, wrist) * 1.07 &&
    (thumbSpanRatio > 0.92 || thumbTipRatio > 0.68);

  const dyThumb = thumbTip.y - thumbMcp.y;
  const dxThumb = Math.abs(thumbTip.x - thumbMcp.x);
  const thumbPointingUp = thumbOut && dyThumb < -palmScale * 0.34 && dxThumb < palmScale * 0.78;
  const thumbPointingDown = thumbOut && dyThumb > palmScale * 0.34 && dxThumb < palmScale * 0.78;

  // 1. Open 5 fingers -> Hello (when waving horizontally across recent frames) or Stop (when steady)
  if (indexOpen && middleOpen && ringOpen && pinkyOpen && thumbOut) {
    if (Math.abs(motionSpanX) >= 0.045) {
      return {
        handDetected: true,
        gesture: 'Hello',
        phrase: 'Hello',
        confidence: 0.88,
        uncertain: false,
        details: 'Open palm with horizontal wave motion detected.',
      };
    }
    return {
      handDetected: true,
      gesture: 'Stop',
      phrase: 'Stop',
      confidence: 0.9,
      uncertain: false,
      details: 'Open steady palm facing camera detected.',
    };
  }

  // 2. Thumbs Up -> Yes
  if (thumbPointingUp && !indexOpen && !middleOpen && !ringOpen && !pinkyOpen) {
    return {
      handDetected: true,
      gesture: 'Yes',
      phrase: 'Yes',
      confidence: 0.89,
      uncertain: false,
      details: 'Thumbs-up orientation detected.',
    };
  }

  // 3. Thumbs Down -> No
  if (thumbPointingDown && !indexOpen && !middleOpen && !ringOpen && !pinkyOpen) {
    return {
      handDetected: true,
      gesture: 'No',
      phrase: 'No',
      confidence: 0.87,
      uncertain: false,
      details: 'Thumbs-down orientation detected.',
    };
  }

  // 4. Thumb + Index + Pinky extended -> I need assistance
  if (thumbOut && indexOpen && !middleOpen && !ringOpen && pinkyOpen) {
    return {
      handDetected: true,
      gesture: 'I need assistance',
      phrase: 'I need assistance.',
      confidence: 0.86,
      uncertain: false,
      details: 'Three-finger assistance sign detected.',
    };
  }

  // 5. Index + Middle V-sign -> Thank you
  if (indexOpen && middleOpen && !ringOpen && !pinkyOpen) {
    return {
      handDetected: true,
      gesture: 'Thank you',
      phrase: 'Thank you.',
      confidence: 0.83,
      uncertain: false,
      details: 'Two-finger upright V sign detected.',
    };
  }

  // 6. Single index finger -> Pointing Left / Pointing Right or Help (upright)
  if (indexOpen && !middleOpen && !ringOpen && !pinkyOpen && !thumbOut) {
    const idxTip = landmarks[8];
    const dxIdx = idxTip.x - indexMcp.x;
    const dyIdx = idxTip.y - indexMcp.y;
    if (Math.abs(dxIdx) > palmScale * 0.52 && Math.abs(dxIdx) > Math.abs(dyIdx) * 1.15) {
      if (dxIdx < 0) {
        return {
          handDetected: true,
          gesture: 'Pointing Left',
          phrase: 'Look or go left.',
          confidence: 0.84,
          uncertain: false,
          details: 'Index finger pointing left detected.',
        };
      }
      return {
        handDetected: true,
        gesture: 'Pointing Right',
        phrase: 'Look or go right.',
        confidence: 0.84,
        uncertain: false,
        details: 'Index finger pointing right detected.',
      };
    }
    return {
      handDetected: true,
      gesture: 'Help',
      phrase: 'I need help.',
      confidence: 0.82,
      uncertain: false,
      details: 'Single raised index finger detected.',
    };
  }

  return {
    handDetected: true,
    gesture: 'Unclear Gesture',
    phrase: '',
    confidence: 0.44,
    uncertain: true,
    details: 'Gesture not recognized clearly. Please try again or type your message.',
  };
}

/**
 * Smooths recent frame predictions so transient hand motion doesn't cause jittery outputs.
 */
export function stabilizeGestureHistory(
  recent: GestureClassificationResult[]
): GestureClassificationResult | null {
  if (recent.length === 0) return null;
  const counts = new Map<string, { item: GestureClassificationResult; count: number }>();
  for (const r of recent) {
    if (!r.handDetected || r.gesture === 'None') continue;
    const prev = counts.get(r.gesture);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(r.gesture, { item: r, count: 1 });
    }
  }
  let best: { item: GestureClassificationResult; count: number } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.count > best.count) {
      best = entry;
    }
  }
  if (!best) return recent[recent.length - 1];
  const stabilityRatio = best.count / recent.length;
  const calibratedConf = Number(Math.min(0.96, best.item.confidence * (0.75 + 0.25 * stabilityRatio)).toFixed(2));
  return {
    ...best.item,
    confidence: calibratedConf,
    uncertain: best.item.uncertain || calibratedConf < 0.72,
  };
}

export interface MediaPipeHandLandmarkerHandle {
  detectForVideo: (
    video: HTMLVideoElement,
    timestampMs: number
  ) => { landmarks?: NormalizedLandmark[][] };
  close?: () => void;
}

let cachedLandmarker: MediaPipeHandLandmarkerHandle | null = null;

export async function loadMediaPipeHandLandmarker(): Promise<{
  landmarker: MediaPipeHandLandmarkerHandle | null;
  status: HandModelStatus;
}> {
  if (cachedLandmarker) {
    return {
      landmarker: cachedLandmarker,
      status: { state: 'READY', message: 'MediaPipe Hand Landmarker model ready' },
    };
  }
  try {
    const vision = await import('@mediapipe/tasks-vision');
    const modelAssetPath =
      'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

    let filesetResolver;
    try {
      filesetResolver = await vision.FilesetResolver.forVisionTasks('/mediapipe/wasm');
    } catch {
      filesetResolver = await vision.FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm'
      );
    }

    let created;
    try {
      created = await vision.HandLandmarker.createFromOptions(filesetResolver, {
        baseOptions: { modelAssetPath, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.6,
      });
    } catch {
      created = await vision.HandLandmarker.createFromOptions(filesetResolver, {
        baseOptions: { modelAssetPath, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.6,
      });
    }

    cachedLandmarker = created as unknown as MediaPipeHandLandmarkerHandle;
    return {
      landmarker: cachedLandmarker,
      status: { state: 'READY', message: 'MediaPipe Hand Landmarker ready (21 keypoints)' },
    };
  } catch (err) {
    return {
      landmarker: null,
      status: {
        state: 'UNAVAILABLE',
        message:
          err instanceof Error
            ? `MediaPipe hand recognition unavailable (${err.message}). Quick Phrases and Gemini scene observation still work.`
            : 'MediaPipe hand recognition could not load.',
      },
    };
  }
}
