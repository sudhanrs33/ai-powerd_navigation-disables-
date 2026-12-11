import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AccessibilityMode, UserPreferences } from '../types';
import {
  buildAccessibilityConfig,
  resolveExperienceFromPreferences,
  type AccessibilityProfileConfig,
  type ResolvedExperience,
} from '../lib/accessibilityConfig';
import { speakText } from '../lib/speech';
import {
  buildNotificationAlert,
  dispatchPersonalizedAlert,
  shouldDeduplicateAlert,
  triggerDeviceVibration,
  type NotificationInput,
  type PersonalizedAlert,
} from '../lib/alertEngine';

const LOCAL_PREFS_KEY = 'naviguide_local_preferences';

export { resolveExperienceFromPreferences, type ResolvedExperience };

export const DEFAULT_PREFERENCES: UserPreferences = {
  modes: ['STANDARD'],
  voiceInstructions: true,
  highContrast: false,
  largeText: false,
  textSize: 'normal',
  reducedMotion: false,
  theme: 'light',
  preferredLanguage: 'en',
  alertVolume: 85,
  avoidStairs: true,
  avoidSteepSlopes: true,
  preferRampsElevators: true,
  communicationPreferences: {
    speechRate: 0.98,
    voiceName: '',
    storeTranscripts: false,
  },
  alertSettings: {
    visualAlerts: true,
    vibrationAlerts: true,
    audioAlerts: true,
    flashBanner: true,
  },
  assistantPreferences: {
    naviEnabled: true,
    wakeWordEnabled: true,
    wakePhrase: 'Hey NAVI',
    wakeSensitivity: 'normal',
    voiceResponseEnabled: true,
    voiceLanguage: 'en-US',
    speechSpeed: 0.98,
    voiceName: '',
    cameraAssistanceEnabled: true,
    allowGeminiVision: false,
    gestureCommunicationEnabled: true,
    hapticAlerts: true,
    privacyConsentAccepted: false,
  },
  activeExperience: 'AUTO',
};

interface AccessibilityContextValue {
  preferences: UserPreferences;
  config: AccessibilityProfileConfig;
  primaryMode: AccessibilityMode;
  isDeaf: boolean;
  isBlind: boolean;
  isNonSpeaking: boolean;
  hasOtherMobility: boolean;
  selectedCoreCount: number;
  resolvedExperience: ResolvedExperience;
  setPreferencesLocal: (next: Partial<UserPreferences>) => void;
  replacePreferences: (next: UserPreferences) => void;
  resetPreferences: () => void;
  announce: (
    message: string,
    options?: { speak?: boolean; interrupt?: boolean }
  ) => void;
  liveMessage: string;
  activeVisualAlert: PersonalizedAlert | null;
  alertHistory: PersonalizedAlert[];
  notify: (input: NotificationInput) => PersonalizedAlert | null;
  pushVisualAlert: (alert: PersonalizedAlert) => void;
  clearVisualAlert: () => void;
  acknowledgeAlert: (id: string) => void;
  clearAlertHistory: () => void;
}

const AccessibilityContext = createContext<AccessibilityContextValue | null>(
  null
);

export function AccessibilityProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_PREFS_KEY);
      if (saved) {
        return { ...DEFAULT_PREFERENCES, ...JSON.parse(saved) };
      }
    } catch {
      // ignore
    }
    return DEFAULT_PREFERENCES;
  });

  const [liveMessage, setLiveMessage] = useState('');
  const [activeVisualAlert, setActiveVisualAlert] =
    useState<PersonalizedAlert | null>(null);
  const [alertHistory, setAlertHistory] = useState<PersonalizedAlert[]>([]);

  const recentAlertMapRef = useRef<Map<string, number>>(new Map());
  const repeatTimersRef = useRef<Map<string, number>>(new Map());

  const config = useMemo(
    () => buildAccessibilityConfig(preferences),
    [preferences]
  );

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', preferences.theme);
    root.setAttribute(
      'data-contrast',
      preferences.highContrast ? 'high' : 'normal'
    );
    const effectiveTextSize =
      preferences.textSize ?? (preferences.largeText ? 'large' : 'normal');
    root.setAttribute('data-text-size', effectiveTextSize);
    root.setAttribute(
      'data-reduced-motion',
      preferences.reducedMotion ? 'true' : 'false'
    );
    root.setAttribute(
      'data-experience',
      config.resolvedExperience.toLowerCase()
    );
    root.lang = preferences.preferredLanguage || 'en';
    try {
      localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(preferences));
    } catch {
      // ignore storage quota errors
    }
  }, [preferences, config.resolvedExperience]);

  useEffect(() => {
    return () => {
      repeatTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
      repeatTimersRef.current.clear();
    };
  }, []);

  const setPreferencesLocal = useCallback((next: Partial<UserPreferences>) => {
    setPreferences((prev) => ({ ...prev, ...next }));
  }, []);

  const replacePreferences = useCallback((next: UserPreferences) => {
    setPreferences({ ...DEFAULT_PREFERENCES, ...next });
  }, []);

  const resetPreferences = useCallback(() => {
    setPreferences(DEFAULT_PREFERENCES);
    setActiveVisualAlert(null);
    setAlertHistory([]);
    setLiveMessage('');
    repeatTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    repeatTimersRef.current.clear();
    recentAlertMapRef.current.clear();
    try {
      localStorage.removeItem(LOCAL_PREFS_KEY);
    } catch {
      // ignore
    }
  }, []);

  const flags = useMemo(() => {
    const modes = preferences.modes ?? ['STANDARD'];
    const isDeaf = modes.includes('DEAF');
    const isBlind =
      modes.includes('BLIND') || modes.includes('VISUALLY_IMPAIRED');
    const isNonSpeaking = modes.includes('NON_SPEAKING');
    const hasOtherMobility =
      modes.includes('OTHER') ||
      modes.includes('WHEELCHAIR') ||
      modes.includes('MOBILITY_ASSISTANCE');
    const selectedCoreCount = [isDeaf, isBlind, isNonSpeaking].filter(
      Boolean
    ).length;
    const resolvedExperience = config.resolvedExperience;
    return {
      isDeaf,
      isBlind,
      isNonSpeaking,
      hasOtherMobility,
      selectedCoreCount,
      resolvedExperience,
    };
  }, [preferences.modes, config.resolvedExperience]);

  const announce = useCallback(
    (
      message: string,
      options?: { speak?: boolean; interrupt?: boolean }
    ) => {
      setLiveMessage(message);
      const shouldSpeak =
        options?.speak ??
        (config.spokenAlerts === 'enabled' ||
          (preferences.voiceInstructions && !flags.isDeaf));
      if (shouldSpeak) {
        speakText(message, {
          volume: preferences.alertVolume,
          lang: preferences.preferredLanguage,
          rate: preferences.communicationPreferences?.speechRate ?? 0.98,
          voiceName: preferences.communicationPreferences?.voiceName,
          interrupt: options?.interrupt ?? true,
        });
      }
    },
    [
      config.spokenAlerts,
      preferences.voiceInstructions,
      preferences.alertVolume,
      preferences.preferredLanguage,
      preferences.communicationPreferences?.speechRate,
      preferences.communicationPreferences?.voiceName,
      flags.isDeaf,
    ]
  );

  const pushVisualAlert = useCallback(
    (alert: PersonalizedAlert) => {
      const dedupeKey = alert.dedupeKey ?? `${alert.category}:${alert.title}:${alert.message}`;
      if (shouldDeduplicateAlert(recentAlertMapRef.current, dedupeKey, alert.priority)) {
        return;
      }

      setActiveVisualAlert(alert);
      setAlertHistory((prev) => [alert, ...prev].slice(0, 50));

      if (alert.channels.includes('SCREEN_READER')) {
        setLiveMessage(`${alert.title}: ${alert.message}`);
      }
      if (alert.channels.includes('VIBRATION') && alert.vibrationPattern) {
        triggerDeviceVibration(alert.vibrationPattern);
      }
      if (alert.channels.includes('SPEECH')) {
        const audioPriority =
          alert.category === 'EMERGENCY'
            ? 'SOS_EMERGENCY'
            : alert.category === 'OBSTACLE' &&
                (alert.severity === 'HIGH' || alert.priority === 'CRITICAL')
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

      if (alert.repeatCritical && !alert.acknowledged) {
        const timerId = window.setTimeout(() => {
          repeatTimersRef.current.delete(alert.id);
          dispatchPersonalizedAlert(alert, preferences);
        }, 3500);
        repeatTimersRef.current.set(alert.id, timerId);
      }
    },
    [preferences]
  );

  const notify = useCallback(
    (input: NotificationInput): PersonalizedAlert | null => {
      const alert = buildNotificationAlert(input, preferences, config);
      const dedupeKey = alert.dedupeKey ?? `${alert.category}:${alert.title}`;
      if (shouldDeduplicateAlert(recentAlertMapRef.current, dedupeKey, alert.priority)) {
        return null;
      }
      setActiveVisualAlert(alert);
      setAlertHistory((prev) => [alert, ...prev].slice(0, 50));

      if (alert.channels.includes('SCREEN_READER')) {
        setLiveMessage(`${alert.title}: ${alert.message}`);
      }
      dispatchPersonalizedAlert(alert, preferences);

      if (alert.repeatCritical) {
        const timerId = window.setTimeout(() => {
          repeatTimersRef.current.delete(alert.id);
          dispatchPersonalizedAlert(alert, preferences);
        }, 3500);
        repeatTimersRef.current.set(alert.id, timerId);
      }
      return alert;
    },
    [preferences, config]
  );

  const acknowledgeAlert = useCallback((id: string) => {
    const timer = repeatTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      repeatTimersRef.current.delete(id);
    }
    setAlertHistory((prev) =>
      prev.map((item) => (item.id === id ? { ...item, acknowledged: true } : item))
    );
    setActiveVisualAlert((curr) => (curr?.id === id ? null : curr));
  }, []);

  const clearVisualAlert = useCallback(() => {
    setActiveVisualAlert((curr) => {
      if (curr) {
        const timer = repeatTimersRef.current.get(curr.id);
        if (timer) {
          window.clearTimeout(timer);
          repeatTimersRef.current.delete(curr.id);
        }
      }
      return null;
    });
  }, []);

  const clearAlertHistory = useCallback(() => {
    repeatTimersRef.current.forEach((t) => window.clearTimeout(t));
    repeatTimersRef.current.clear();
    setAlertHistory([]);
    setActiveVisualAlert(null);
  }, []);

  const primaryMode: AccessibilityMode = preferences.modes[0] ?? 'STANDARD';

  return (
    <AccessibilityContext.Provider
      value={{
        preferences,
        config,
        primaryMode,
        ...flags,
        setPreferencesLocal,
        replacePreferences,
        resetPreferences,
        announce,
        liveMessage,
        activeVisualAlert,
        alertHistory,
        notify,
        pushVisualAlert,
        clearVisualAlert,
        acknowledgeAlert,
        clearAlertHistory,
      }}
    >
      {children}
      <div
        role="status"
        aria-live={config.isBlind ? 'assertive' : 'polite'}
        aria-atomic="true"
        className="sr-only"
      >
        {liveMessage}
      </div>
    </AccessibilityContext.Provider>
  );
}

export function useAccessibility() {
  const ctx = useContext(AccessibilityContext);
  if (!ctx) {
    throw new Error(
      'useAccessibility must be used inside AccessibilityProvider'
    );
  }
  return ctx;
}

export function useAccessibilityConfig(): AccessibilityProfileConfig {
  return useAccessibility().config;
}

export function useNotificationEngine() {
  const {
    notify,
    alertHistory,
    activeVisualAlert,
    pushVisualAlert,
    clearVisualAlert,
    acknowledgeAlert,
    clearAlertHistory,
  } = useAccessibility();
  return {
    notify,
    alertHistory,
    activeVisualAlert,
    pushVisualAlert,
    clearVisualAlert,
    acknowledgeAlert,
    clearAlertHistory,
  };
}
