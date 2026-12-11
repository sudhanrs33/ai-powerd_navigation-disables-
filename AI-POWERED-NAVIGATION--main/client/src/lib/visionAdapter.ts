import type { CameraGuidanceResult } from '../types';

export type RelativePosition = 'LEFT' | 'CENTER' | 'RIGHT';

export interface DetectedObstacle {
  id: string;
  trackId?: string;
  label: string;
  confidence: number;
  bbox: [number, number, number, number]; // [x, y, width, height] in video pixels
  position: RelativePosition;
  alertMessage: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  riskLevel?: 'INFORMATIONAL' | 'CAUTION' | 'WARNING' | 'CRITICAL';
  movementState?: string;
  distanceBand?: 'IMMEDIATE' | 'NEAR' | 'MID' | 'FAR' | 'UNKNOWN';
  inCorridor?: boolean;
  source:
    | 'TFJS_COCO_SSD'
    | 'HEURISTIC_HAZARD'
    | 'SIMULATED_DEMO'
    | 'PYTHON_MEDIAPIPE'
    | 'PYTHON_OPENCV_HAZARD';
}

export interface VisionModelStatus {
  state: 'IDLE' | 'LOADING' | 'READY' | 'UNAVAILABLE';
  message: string;
  backendName?: string;
}

const ACCESSIBILITY_RELEVANT_LABELS = new Set([
  'person',
  'bicycle',
  'car',
  'motorcycle',
  'bus',
  'truck',
  'traffic light',
  'stop sign',
  'bench',
  'chair',
  'couch',
  'potted plant',
  'fire hydrant',
  'backpack',
  'suitcase',
  'dog',
  'door',
]);

const HIGH_PRIORITY_CLASSES = new Set([
  'car',
  'bus',
  'truck',
  'motorcycle',
  'bicycle',
]);

export function computeRelativePosition(
  bbox: [number, number, number, number],
  frameWidth: number
): RelativePosition {
  if (!frameWidth) return 'CENTER';
  const centerX = bbox[0] + bbox[2] / 2;
  const ratio = centerX / frameWidth;
  if (ratio < 0.35) return 'LEFT';
  if (ratio > 0.65) return 'RIGHT';
  return 'CENTER';
}

export function buildObstacleAlertMessage(
  label: string,
  position: RelativePosition,
  source: DetectedObstacle['source'],
  confidence = 0.8
): string {
  if (confidence < 0.5 && source !== 'SIMULATED_DEMO') {
    return 'I cannot confidently identify the object ahead. Please stop and check.';
  }
  const posPhrase =
    position === 'CENTER'
      ? 'ahead'
      : position === 'LEFT'
        ? 'on your left'
        : 'on your right';

  const normalized = label.toLowerCase();
  const prefix =
    source === 'SIMULATED_DEMO'
      ? 'Simulated alert: '
      : source === 'HEURISTIC_HAZARD'
        ? 'Possible surface hazard: '
        : '';

  if (normalized === 'person') return `${prefix}Person detected ${posPhrase}.`;
  if (['car', 'bus', 'truck', 'motorcycle'].includes(normalized)) {
    return `${prefix}A vehicle (${normalized}) is detected ${posPhrase}. Please be cautious.`;
  }
  if (normalized === 'bicycle') return `${prefix}Bicycle detected ${posPhrase}.`;
  if (normalized.includes('stair')) return `${prefix}Possible staircase ${posPhrase}.`;
  if (normalized.includes('pothole') || normalized.includes('drain')) {
    return `${prefix}${normalized} detected ${posPhrase}.`;
  }
  if (normalized.includes('ramp')) return `${prefix}Possible ramp ${posPhrase}.`;
  if (normalized.includes('door')) return `${prefix}Possible doorway ${posPhrase}.`;
  return `${prefix}There is a ${normalized} ${posPhrase}.`;
}

/**
 * Downscales and JPEG-compresses a live video frame for controlled Gemini Vision sampling.
 * Keeps images purely transient in memory and never saves them automatically.
 */
export function captureCompressedVideoFrame(
  video: HTMLVideoElement,
  maxWidth = 640,
  quality = 0.72
): string | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const targetWidth = Math.max(1, Math.round(video.videoWidth * scale));
  const targetHeight = Math.max(1, Math.round(video.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
  return canvas.toDataURL('image/jpeg', quality);
}

export interface DeviceOrientationReading {
  beta: number | null;
  gamma: number | null;
}

export function evaluateDeviceTiltGuidance(
  orientationTilt?: DeviceOrientationReading | null
): Pick<CameraGuidanceResult, 'status' | 'message'> | null {
  if (!orientationTilt) return null;
  const { beta, gamma } = orientationTilt;
  if (beta === null || !Number.isFinite(beta)) return null;

  // Desktop / non-gyro browsers often emit static 0 / 0 — ignore unless a real tilt exists.
  const hasRealGyroSignal = Math.abs(beta) > 0.5 || (gamma !== null && Math.abs(gamma) > 0.5);
  if (!hasRealGyroSignal) return null;

  // Portrait upright rear-facing navigation angle is ~40°..130° (90° is straight ahead).
  if (beta > -15 && beta < 38) {
    return {
      status: 'POINTING_DOWN',
      message:
        'Phone is tilted too far down toward the floor. Lift the top edge of your phone so the rear camera faces straight ahead.',
    };
  }
  if (beta > 132 || beta < -25) {
    return {
      status: 'POINTING_UP',
      message:
        'Phone is tilted too far upward toward the ceiling or sky. Angle the camera straight ahead at chest height.',
    };
  }
  if (gamma !== null && Number.isFinite(gamma) && Math.abs(gamma) > 52 && beta >= 38 && beta <= 132) {
    return {
      status: 'TILTED_SIDEWAYS',
      message:
        'Phone is tilted sideways. Please hold the phone upright with the back camera facing forward.',
    };
  }
  return null;
}

export function evaluateCameraGuidanceFromRgba(params: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  orientationTilt?: DeviceOrientationReading | null;
  hasObjectDetections?: boolean;
}): CameraGuidanceResult {
  const { data, width, height, orientationTilt, hasObjectDetections = false } = params;
  const totalPixels = Math.max(1, width * height);
  const lum = new Float32Array(totalPixels);

  let sum = 0;
  let upperSum = 0;
  let upperCount = 0;
  const upperCutoffY = Math.max(1, Math.floor(height * 0.4));
  const lowerStartY = Math.min(height - 1, Math.floor(height * 0.6));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const idx = p * 4;
      const v = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      lum[p] = v;
      sum += v;
      if (y < upperCutoffY) {
        upperSum += v;
        upperCount++;
      }
    }
  }

  const brightness = sum / totalPixels;
  const upperMean = upperCount > 0 ? upperSum / upperCount : brightness;

  let sqDiffSum = 0;
  let upperSqDiffSum = 0;
  let gradSum = 0;
  let edgePixels = 0;
  let upperEdgePixels = 0;
  let lowerEdgePixels = 0;
  let interiorPixels = 0;
  let upperInterior = 0;
  let lowerInterior = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const d = lum[p] - brightness;
      sqDiffSum += d * d;
      if (y < upperCutoffY) {
        const ud = lum[p] - upperMean;
        upperSqDiffSum += ud * ud;
      }
      if (y > 0 && y < height - 1 && x > 0 && x < width - 1) {
        const gx = Math.abs(lum[p + 1] - lum[p - 1]);
        const gy = Math.abs(lum[p + width] - lum[p - width]);
        const mag = gx + gy;
        gradSum += mag;
        interiorPixels++;
        const isEdge = mag > 28;
        if (isEdge) edgePixels++;
        if (y < upperCutoffY) {
          upperInterior++;
          if (isEdge) upperEdgePixels++;
        } else if (y >= lowerStartY) {
          lowerInterior++;
          if (isEdge) lowerEdgePixels++;
        }
      }
    }
  }

  const contrastStd = Math.sqrt(sqDiffSum / totalPixels);
  const upperStd = Math.sqrt(upperSqDiffSum / Math.max(1, upperCount));
  const sharpness = interiorPixels > 0 ? gradSum / interiorPixels : 0;
  const edgeDensity = interiorPixels > 0 ? edgePixels / interiorPixels : 0;
  const upperEdgeDensity = upperInterior > 0 ? upperEdgePixels / upperInterior : 0;
  const lowerEdgeDensity = lowerInterior > 0 ? lowerEdgePixels / lowerInterior : 0;

  // Check hard lens obstructions first, then IMU tilt, then visual angle/close-surface cues
  let status: CameraGuidanceResult['status'] = 'OK';
  let message: string | null = null;

  if (brightness < 20 || (contrastStd < 12 && edgeDensity < 0.015)) {
    status = 'BLOCKED';
    message =
      'Camera lens appears covered or blocked. Please remove your hand, finger, or cover from the rear camera.';
  } else if (brightness < 30) {
    status = 'TOO_DARK';
    message =
      'Surroundings are too dark to see clearly. Move to a brighter area or check that the camera is uncovered.';
  } else {
    const tiltIssue = evaluateDeviceTiltGuidance(orientationTilt);
    if (tiltIssue) {
      status = tiltIssue.status;
      message = tiltIssue.message;
    } else if (!hasObjectDetections && contrastStd < 16 && edgeDensity < 0.022) {
      status = 'TOO_CLOSE';
      message =
        'Surroundings are not visible because the camera is facing a blank wall or is too close. Step back and point straight ahead.';
    } else if (
      !hasObjectDetections &&
      upperMean > 175 &&
      upperStd < 18 &&
      upperEdgeDensity < 0.015 &&
      lowerEdgeDensity < 0.03
    ) {
      status = 'POINTING_UP';
      message =
        'Camera appears angled too far up toward the ceiling or sky. Tilt the phone slightly down so it faces straight ahead at chest height.';
    } else if (
      !hasObjectDetections &&
      upperEdgeDensity < 0.015 &&
      upperStd < 16 &&
      edgeDensity < 0.032 &&
      upperMean <= 175
    ) {
      status = 'POINTING_DOWN';
      message =
        'Camera appears angled down toward the ground. Lift and tilt the phone upright so the camera faces straight ahead.';
    } else if (sharpness < 5.5 && edgeDensity < 0.025) {
      status = 'BLURRY';
      message = 'Camera view appears blurry. Please hold the phone steady at chest height.';
    }
  }

  return {
    status,
    isUsable: status === 'OK',
    message,
    brightness: Number(brightness.toFixed(1)),
    contrastStd: Number(contrastStd.toFixed(1)),
    sharpness: Number(sharpness.toFixed(1)),
    edgeDensity: Number(edgeDensity.toFixed(4)),
  };
}

let visibilityCanvas: HTMLCanvasElement | null = null;

export function analyzeVideoFrameVisibility(
  video: HTMLVideoElement,
  orientationTilt?: DeviceOrientationReading | null,
  hasObjectDetections = false
): CameraGuidanceResult | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  const sampleW = 128;
  const sampleH = 72;
  if (!visibilityCanvas) {
    visibilityCanvas = document.createElement('canvas');
  }
  visibilityCanvas.width = sampleW;
  visibilityCanvas.height = sampleH;
  const ctx = visibilityCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, sampleW, sampleH);
  const imgData = ctx.getImageData(0, 0, sampleW, sampleH);
  return evaluateCameraGuidanceFromRgba({
    data: imgData.data,
    width: sampleW,
    height: sampleH,
    orientationTilt,
    hasObjectDetections,
  });
}

interface CocoSsdModel {
  detect: (
    img: HTMLVideoElement | HTMLCanvasElement,
    maxNumBoxes?: number,
    minScore?: number
  ) => Promise<
    Array<{
      class: string;
      score: number;
      bbox: [number, number, number, number];
    }>
  >;
}

let cachedModel: CocoSsdModel | null = null;

export async function loadCocoSsdDetector(): Promise<{
  model: CocoSsdModel | null;
  status: VisionModelStatus;
}> {
  if (cachedModel) {
    return {
      model: cachedModel,
      status: { state: 'READY', message: 'TensorFlow.js COCO-SSD model ready' },
    };
  }
  try {
    const tf = await import('@tensorflow/tfjs');
    await tf.ready();
    const cocoSsd = await import('@tensorflow-models/coco-ssd');
    cachedModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
    return {
      model: cachedModel,
      status: {
        state: 'READY',
        message: 'TensorFlow.js COCO-SSD model loaded',
        backendName: tf.getBackend(),
      },
    };
  } catch (err) {
    return {
      model: null,
      status: {
        state: 'UNAVAILABLE',
        message:
          err instanceof Error
            ? `AI vision model could not be loaded: ${err.message}`
            : 'AI vision model unavailable offline or on this device.',
      },
    };
  }
}

export async function detectWithCocoSsd(
  model: CocoSsdModel,
  video: HTMLVideoElement
): Promise<DetectedObstacle[]> {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return [];
  const predictions = await model.detect(video, 8, 0.52);
  const frameArea = Math.max(1, video.videoWidth * video.videoHeight);

  return predictions
    .filter((p) => ACCESSIBILITY_RELEVANT_LABELS.has(p.class) || p.score >= 0.65)
    .map((p, idx) => {
      const position = computeRelativePosition(p.bbox, video.videoWidth);
      const boxAreaRatio = (p.bbox[2] * p.bbox[3]) / frameArea;
      const isCloseInFrame = boxAreaRatio >= 0.22;
      const severity: DetectedObstacle['severity'] = HIGH_PRIORITY_CLASSES.has(p.class)
        ? 'HIGH'
        : isCloseInFrame || p.class === 'person' || p.score >= 0.75
          ? 'MEDIUM'
          : 'LOW';
      const baseMsg = buildObstacleAlertMessage(p.class, position, 'TFJS_COCO_SSD', p.score);
      return {
        id: `tfjs-${Date.now()}-${idx}`,
        label: p.class,
        confidence: Number(p.score.toFixed(2)),
        bbox: p.bbox,
        position,
        severity,
        alertMessage: isCloseInFrame ? `${baseMsg} (close in frame)` : baseMsg,
        source: 'TFJS_COCO_SSD' as const,
      };
    });
}

/**
 * Specialized ground-plane hazard analyzer (heuristic scan for horizontal stair-like edges
 * or dark depression anomalies such as potholes/open drains in the lower camera frame).
 * Clearly labeled HEURISTIC_HAZARD because standard RGB cameras lack a trained specialized ONNX/depth model.
 */
export function scanSpecializedGroundHazards(
  video: HTMLVideoElement
): DetectedObstacle[] {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return [];
  }
  const sampleW = 160;
  const sampleH = 90;
  const offscreen = document.createElement('canvas');
  offscreen.width = sampleW;
  offscreen.height = sampleH;
  const ctx = offscreen.getContext('2d');
  if (!ctx) return [];

  ctx.drawImage(video, 0, 0, sampleW, sampleH);
  const imgData = ctx.getImageData(0, Math.floor(sampleH * 0.55), sampleW, Math.floor(sampleH * 0.45));
  const data = imgData.data;
  const rows = imgData.height;

  // Compute row-wise luminance gradient to spot strong repeated horizontal step/stair edges
  let strongHorizontalEdgeRows = 0;
  let darkDepressionPixels = 0;
  const rowAvgs: number[] = [];

  for (let y = 0; y < rows; y++) {
    let rowSum = 0;
    for (let x = 0; x < sampleW; x++) {
      const idx = (y * sampleW + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      rowSum += lum;
      if (lum < 26) darkDepressionPixels++;
    }
    rowAvgs.push(rowSum / sampleW);
  }

  for (let y = 1; y < rowAvgs.length; y++) {
    if (Math.abs(rowAvgs[y] - rowAvgs[y - 1]) > 22) {
      strongHorizontalEdgeRows++;
    }
  }

  const results: DetectedObstacle[] = [];
  const scaleX = video.videoWidth / sampleW;
  const scaleY = video.videoHeight / sampleH;

  if (strongHorizontalEdgeRows >= 10) {
    const bbox: [number, number, number, number] = [
      Math.round(sampleW * 0.2 * scaleX),
      Math.round(sampleH * 0.6 * scaleY),
      Math.round(sampleW * 0.6 * scaleX),
      Math.round(sampleH * 0.35 * scaleY),
    ];
    results.push({
      id: `hazard-stair-${Date.now()}`,
      label: 'possible stairs / step edges',
      confidence: 0.62,
      bbox,
      position: 'CENTER',
      severity: 'HIGH',
      alertMessage: buildObstacleAlertMessage('stairs', 'CENTER', 'HEURISTIC_HAZARD'),
      source: 'HEURISTIC_HAZARD',
    });
  } else if (darkDepressionPixels / (rows * sampleW) > 0.35) {
    const bbox: [number, number, number, number] = [
      Math.round(sampleW * 0.25 * scaleX),
      Math.round(sampleH * 0.65 * scaleY),
      Math.round(sampleW * 0.5 * scaleX),
      Math.round(sampleH * 0.28 * scaleY),
    ];
    results.push({
      id: `hazard-ground-${Date.now()}`,
      label: 'possible ground depression / drain',
      confidence: 0.56,
      bbox,
      position: 'CENTER',
      severity: 'MEDIUM',
      alertMessage: buildObstacleAlertMessage(
        'pothole or open drain',
        'CENTER',
        'HEURISTIC_HAZARD'
      ),
      source: 'HEURISTIC_HAZARD',
    });
  }

  return results;
}

/**
 * Honest demo detections used ONLY when Demo Mode is explicitly selected
 * or camera/model is unavailable. Clearly labeled SIMULATED_DEMO.
 */
export function generateSimulatedDemoDetections(
  width: number,
  height: number
): DetectedObstacle[] {
  const presets: Array<{
    label: string;
    confidence: number;
    severity: DetectedObstacle['severity'];
    relBox: [number, number, number, number];
  }> = [
    { label: 'person', confidence: 0.91, severity: 'MEDIUM', relBox: [0.42, 0.25, 0.18, 0.55] },
    { label: 'car', confidence: 0.89, severity: 'HIGH', relBox: [0.06, 0.42, 0.26, 0.36] },
    {
      label: 'possible stairway (demo)',
      confidence: 0.78,
      severity: 'HIGH',
      relBox: [0.36, 0.54, 0.28, 0.3],
    },
    { label: 'bench', confidence: 0.86, severity: 'LOW', relBox: [0.7, 0.5, 0.22, 0.28] },
  ];

  const pickA = presets[Math.floor(Date.now() / 4000) % presets.length];
  const pickB = presets[(Math.floor(Date.now() / 4000) + 1) % presets.length];

  return [pickA, pickB].map((p, i) => {
    const bbox: [number, number, number, number] = [
      Math.round(p.relBox[0] * width),
      Math.round(p.relBox[1] * height),
      Math.round(p.relBox[2] * width),
      Math.round(p.relBox[3] * height),
    ];
    const position = computeRelativePosition(bbox, width);
    return {
      id: `sim-${Date.now()}-${i}`,
      label: p.label,
      confidence: p.confidence,
      bbox,
      position,
      severity: p.severity,
      alertMessage: buildObstacleAlertMessage(p.label, position, 'SIMULATED_DEMO'),
      source: 'SIMULATED_DEMO',
    };
  });
}
