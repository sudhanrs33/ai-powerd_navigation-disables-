import type { AccessibilityMode, UserPreferences } from '../types';
import type { DetectedObstacle } from './visionAdapter';
import {
  buildAccessibilityConfig,
  type AccessibilityProfileConfig,
} from './accessibilityConfig';
import { speakText } from './speech';
import type { AudioChannelPriority } from './audioPriorityManager';

export type NotificationPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type NotificationCategory =
  | 'OBSTACLE'
  | 'NAVIGATION'
  | 'ARRIVAL'
  | 'EMERGENCY'
  | 'COMMUNICATION'
  | 'SYSTEM';

export type AlertChannel = 'VISUAL' | 'VIBRATION' | 'SPEECH' | 'SCREEN_READER';

export interface PersonalizedAlert {
  id: string;
  title: string;
  message: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  priority: NotificationPriority;
  category: NotificationCategory;
  channels: AlertChannel[];
  vibrationPattern?: number[];
  source: DetectedObstacle['source'] | 'NAVIGATION' | 'EMERGENCY' | 'SYSTEM';
  repeatCritical?: boolean;
  acknowledged?: boolean;
  dedupeKey?: string;
  createdAt: string;
}

export interface NotificationInput {
  id?: string;
  title: string;
  message: string;
  priority: NotificationPriority;
  category: NotificationCategory;
  source?: PersonalizedAlert['source'];
  vibrationPattern?: number[];
  repeatCritical?: boolean;
  dedupeKey?: string;
}

export function triggerDeviceVibration(pattern: number[]): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      return navigator.vibrate(pattern);
    } catch {
      return false;
    }
  }
  return false;
}

export const VIBRATION_PATTERNS = {
  VEHICLE: [350, 120, 350, 120, 350],
  OBSTACLE: [220, 100, 220],
  STAIRS: [150, 80, 150, 80, 300],
  ROUTE_CHANGE: [120, 80, 120],
  ARRIVAL: [180, 90, 260],
  EMERGENCY: [500, 150, 500, 150, 500],
} as const;

export function hasMode(
  modes: AccessibilityMode[],
  target: 'DEAF' | 'BLIND' | 'NON_SPEAKING'
): boolean {
  if (target === 'BLIND') {
    return modes.includes('BLIND') || modes.includes('VISUALLY_IMPAIRED');
  }
  return modes.includes(target);
}

function priorityToSeverity(priority: NotificationPriority): 'HIGH' | 'MEDIUM' | 'LOW' {
  if (priority === 'CRITICAL' || priority === 'HIGH') return 'HIGH';
  if (priority === 'MEDIUM') return 'MEDIUM';
  return 'LOW';
}

function defaultVibrationForCategory(
  category: NotificationCategory,
  priority: NotificationPriority
): number[] {
  if (category === 'EMERGENCY' || priority === 'CRITICAL') {
    return [...VIBRATION_PATTERNS.EMERGENCY];
  }
  if (category === 'ARRIVAL') return [...VIBRATION_PATTERNS.ARRIVAL];
  if (category === 'NAVIGATION') return [...VIBRATION_PATTERNS.ROUTE_CHANGE];
  if (category === 'OBSTACLE') return [...VIBRATION_PATTERNS.OBSTACLE];
  return [100];
}

/**
 * Centralized Notification Builder:
 * Adapts every notification's delivery channels (Visual, Vibration, Speech, Screen Reader)
 * to the active AccessibilityProfileConfig and user preferences.
 */
export function buildNotificationAlert(
  input: NotificationInput,
  preferences: UserPreferences,
  configOverride?: AccessibilityProfileConfig
): PersonalizedAlert {
  const config = configOverride ?? buildAccessibilityConfig(preferences);
  const channels: AlertChannel[] = [];

  const wantsVisual =
    config.visualAlerts === 'enabled' ||
    (config.visualAlerts === 'optional' && (preferences.alertSettings?.visualAlerts ?? true));

  const wantsVibration =
    config.vibrationAlerts === 'enabled' &&
    (preferences.alertSettings?.vibrationAlerts ?? true);

  const wantsSpeech =
    config.spokenAlerts === 'enabled' ||
    (config.spokenAlerts === 'optional' &&
      preferences.voiceInstructions &&
      (preferences.alertSettings?.audioAlerts ?? true));

  if (wantsVisual) {
    channels.push('VISUAL');
  }
  if (wantsVibration) {
    channels.push('VIBRATION');
  }
  if (wantsSpeech) {
    // Respect Deaf users: never rely exclusively on speech, and do not play speech for Deaf-only
    // unless audioAlerts is explicitly enabled alongside visual alerts
    if (!config.isDeaf || config.isBlind || preferences.alertSettings?.audioAlerts) {
      channels.push('SPEECH');
    }
  }
  if (config.screenReaderSupport === 'enabled' || input.priority === 'CRITICAL' || input.priority === 'HIGH') {
    channels.push('SCREEN_READER');
  }

  // Guarantee at least one non-empty feedback channel
  if (channels.length === 0) {
    channels.push('VISUAL');
  }

  const vibrationPattern = wantsVibration
    ? input.vibrationPattern ?? defaultVibrationForCategory(input.category, input.priority)
    : undefined;

  return {
    id: input.id ?? `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: input.title,
    message: input.message,
    severity: priorityToSeverity(input.priority),
    priority: input.priority,
    category: input.category,
    channels,
    vibrationPattern,
    source: input.source ?? 'SYSTEM',
    repeatCritical:
      input.repeatCritical ?? (input.priority === 'CRITICAL' && (input.category === 'OBSTACLE' || input.category === 'EMERGENCY')),
    acknowledged: false,
    dedupeKey: input.dedupeKey ?? `${input.category}:${input.title}:${input.message}`,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Prevents excessive or duplicate notifications within a cooldown window.
 */
export function shouldDeduplicateAlert(
  recentMap: Map<string, number>,
  dedupeKey: string,
  priority: NotificationPriority,
  nowMs = Date.now()
): boolean {
  const cooldownMs =
    priority === 'CRITICAL' ? 2000 : priority === 'HIGH' ? 3000 : 4500;
  const lastTs = recentMap.get(dedupeKey);
  if (lastTs !== undefined && nowMs - lastTs < cooldownMs) {
    return true;
  }
  recentMap.set(dedupeKey, nowMs);
  return false;
}

/**
 * Converts raw obstacle detections into profile-appropriate PersonalizedAlerts.
 */
export function buildPersonalizedAlert(
  detection: DetectedObstacle,
  preferences: UserPreferences
): PersonalizedAlert {
  const isDeaf = hasMode(preferences.modes, 'DEAF');
  const isBlind = hasMode(preferences.modes, 'BLIND');
  const isNonSpeaking = hasMode(preferences.modes, 'NON_SPEAKING');

  const normalized = detection.label.toLowerCase();
  const isVehicle = ['car', 'bus', 'truck', 'motorcycle', 'bicycle'].some((v) =>
    normalized.includes(v)
  );
  const isStairs = normalized.includes('stair');

  let title = 'Obstacle Detected Ahead';
  if (isVehicle) title = 'Possible Vehicle Approaching';
  else if (isStairs) title = 'Possible Stairway Detected';
  else if (normalized === 'person') title = 'Person Detected Nearby';

  const priority: NotificationPriority =
    detection.severity === 'HIGH'
      ? isVehicle || isStairs
        ? 'CRITICAL'
        : 'HIGH'
      : detection.severity === 'MEDIUM'
        ? 'MEDIUM'
        : 'LOW';

  const vibrationPattern = isVehicle
    ? [...VIBRATION_PATTERNS.VEHICLE]
    : isStairs
      ? [...VIBRATION_PATTERNS.STAIRS]
      : [...VIBRATION_PATTERNS.OBSTACLE];

  const channels: AlertChannel[] = [];
  const wantsVisual =
    isDeaf || isNonSpeaking || !isBlind || Boolean(preferences.alertSettings?.visualAlerts);
  const wantsVibration =
    (isDeaf && (preferences.hearingPreferences?.vibrationAlerts ?? true)) ||
    (isBlind && (preferences.visionPreferences?.vibrationAlerts ?? true)) ||
    Boolean(preferences.alertSettings?.vibrationAlerts);
  const wantsSpeech =
    (isBlind && (preferences.visionPreferences?.autoObstacleWarnings ?? true)) ||
    preferences.voiceInstructions ||
    Boolean(preferences.alertSettings?.audioAlerts);

  if (wantsVisual) channels.push('VISUAL');
  if (wantsVibration) channels.push('VIBRATION');
  if (wantsSpeech && (!isDeaf || isBlind)) {
    channels.push('SPEECH');
  }
  if (isBlind || priority === 'CRITICAL') {
    channels.push('SCREEN_READER');
  }

  return {
    id: detection.id,
    title,
    message: detection.alertMessage,
    severity: detection.severity,
    priority,
    category: 'OBSTACLE',
    channels,
    vibrationPattern: wantsVibration ? vibrationPattern : undefined,
    source: detection.source,
    repeatCritical: priority === 'CRITICAL',
    acknowledged: false,
    dedupeKey: `OBSTACLE:${detection.label}:${detection.position}`,
    createdAt: new Date().toISOString(),
  };
}

export function dispatchPersonalizedAlert(
  alert: PersonalizedAlert,
  preferences: UserPreferences
): void {
  if (alert.channels.includes('VIBRATION') && alert.vibrationPattern) {
    triggerDeviceVibration(alert.vibrationPattern);
  }
  if (alert.channels.includes('SPEECH')) {
    const audioPriority: AudioChannelPriority =
      alert.category === 'EMERGENCY'
        ? 'SOS_EMERGENCY'
        : alert.category === 'OBSTACLE' && (alert.priority === 'CRITICAL' || alert.severity === 'HIGH')
          ? 'CRITICAL_OBSTACLE'
          : alert.category === 'OBSTACLE'
            ? 'INFO_CAMERA'
            : 'NAVIGATION_GUIDANCE';
    speakText(alert.message, {
      volume: preferences.alertVolume,
      lang: preferences.preferredLanguage,
      rate: preferences.communicationPreferences?.speechRate ?? 0.98,
      voiceName: preferences.communicationPreferences?.voiceName,
      interrupt: alert.severity === 'HIGH' || alert.priority === 'CRITICAL',
      priority: audioPriority,
    });
  }
}
