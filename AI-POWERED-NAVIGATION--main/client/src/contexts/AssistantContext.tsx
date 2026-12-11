import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getPageInfo, type ClientPageSection } from '../lib/pageRegistry';
import {
  audioPriorityManager,
  type AudioPrioritySnapshot,
} from '../lib/audioPriorityManager';
import {
  getMicrophonePermissionState,
  isSpeechRecognitionSupported,
  startWakeWordListener,
  type MicrophonePermissionStatus,
} from '../lib/speech';
import { useAccessibility, useAccessibilityConfig } from './AccessibilityContext';
import { useAuth } from './AuthContext';
import type { AccessibilityMode, AssistantPreferences, NaviStructuredAction } from '../types';

export interface AssistantChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  targetUrl?: string | null;
  targetLabel?: string | null;
  requiresSignIn?: boolean;
  actionSummary?: string | null;
  suggestions?: string[];
  timestamp: string;
}

export type AssistantStatus =
  | 'IDLE'
  | 'INITIALIZING'
  | 'LISTENING'
  | 'HEARING'
  | 'UNDERSTANDING'
  | 'PREPARING_ACTION'
  | 'PERFORMING_ACTION'
  | 'RESPONDING'
  | 'COMPLETED'
  | 'NEEDS_CONFIRMATION'
  | 'FAILED';

export interface PendingRouteCommand {
  id: string;
  type: 'SET_DESTINATION' | 'SET_STARTING_LOCATION' | 'FOCUS_DESTINATION' | 'START_NAVIGATION';
  value?: string;
  autoPlan?: boolean;
}

export interface PendingProfileCommand {
  id: string;
  modes: AccessibilityMode[];
}

export interface AssistantUiState {
  hasOrigin?: boolean;
  originLabel?: string;
  hasDestination?: boolean;
  destinationLabel?: string;
  isNavigating?: boolean;
}

export interface ActiveWalkthroughSection extends ClientPageSection {
  index: number;
  total: number;
}

export interface PendingConfirmationState {
  action: NaviStructuredAction;
  prompt: string;
  onConfirm: () => Promise<void> | void;
}

interface AssistantContextValue {
  actionStatus: AssistantStatus;
  statusDetail: string;
  setActionState: (status: AssistantStatus, detail?: string) => void;
  highlightedNavRoute: string | null;
  triggerNavHighlight: (route: string | null) => void;
  highlightedField: 'destination' | 'origin' | null;
  triggerFieldHighlight: (field: 'destination' | 'origin' | null) => void;
  highlightedSection: ActiveWalkthroughSection | null;
  walkthroughActive: boolean;
  startPageWalkthrough: (pathname: string) => ActiveWalkthroughSection | null;
  nextWalkthroughSection: () => ActiveWalkthroughSection | null;
  skipWalkthroughSection: () => ActiveWalkthroughSection | null;
  stopWalkthrough: () => void;
  pendingRouteCommand: PendingRouteCommand | null;
  dispatchRouteCommand: (cmd: Omit<PendingRouteCommand, 'id'>) => void;
  consumeRouteCommand: (id: string) => void;
  pendingProfileCommand: PendingProfileCommand | null;
  dispatchProfileCommand: (modes: AccessibilityMode[]) => void;
  consumeProfileCommand: (id: string) => void;
  uiState: AssistantUiState;
  reportUiState: (patch: AssistantUiState) => void;
  wakeWordEnabled: boolean;
  wakeWordPaused: boolean;
  wakeWordSupported: boolean;
  wakeListeningActive: boolean;
  wakeSuspendedForTurn: boolean;
  wakeWordError: string | null;
  micPermissionDenied: boolean;
  micPermissionStatus: MicrophonePermissionStatus;
  voiceConversationMode: boolean;
  setVoiceConversationMode: (enabled: boolean | ((prev: boolean) => boolean)) => void;
  globalHostMounted: boolean;
  registerGlobalHost: () => () => void;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  minimized: boolean;
  setMinimized: (min: boolean | ((prev: boolean) => boolean)) => void;
  messages: AssistantChatTurn[];
  setMessages: (next: AssistantChatTurn[] | ((prev: AssistantChatTurn[]) => AssistantChatTurn[])) => void;
  clearMessages: () => void;
  audioSnapshot: AudioPrioritySnapshot;
  enableWakeWord: () => void;
  disableWakeWord: () => void;
  setWakeWordPreferencePersistently: (enabled: boolean) => Promise<void>;
  togglePauseWakeWord: () => void;
  stopWakeListener: () => void;
  suspendWakeForTurn: () => void;
  resumeWakeAfterTurn: () => void;
  registerWakeHandler: (handler: ((command: string) => void) | null) => void;
  pendingConfirmation: PendingConfirmationState | null;
  setPendingConfirmation: (pending: PendingConfirmationState | null) => void;
  confirmPendingAction: () => Promise<void>;
  cancelPendingAction: () => void;
}

const NOOP = () => {};
const NOOP_ASYNC = async () => {};

const FALLBACK_ASSISTANT_CONTEXT: AssistantContextValue = {
  actionStatus: 'IDLE',
  statusDetail: 'Ready',
  setActionState: NOOP,
  highlightedNavRoute: null,
  triggerNavHighlight: NOOP,
  highlightedField: null,
  triggerFieldHighlight: NOOP,
  highlightedSection: null,
  walkthroughActive: false,
  startPageWalkthrough: () => null,
  nextWalkthroughSection: () => null,
  skipWalkthroughSection: () => null,
  stopWalkthrough: NOOP,
  pendingRouteCommand: null,
  dispatchRouteCommand: NOOP,
  consumeRouteCommand: NOOP,
  pendingProfileCommand: null,
  dispatchProfileCommand: NOOP,
  consumeProfileCommand: NOOP,
  uiState: {},
  reportUiState: NOOP,
  wakeWordEnabled: false,
  wakeWordPaused: false,
  wakeWordSupported: false,
  wakeListeningActive: false,
  wakeSuspendedForTurn: false,
  wakeWordError: null,
  micPermissionDenied: false,
  micPermissionStatus: 'unsupported',
  voiceConversationMode: false,
  setVoiceConversationMode: NOOP,
  globalHostMounted: false,
  registerGlobalHost: () => NOOP,
  isOpen: false,
  setIsOpen: NOOP,
  minimized: false,
  setMinimized: NOOP,
  messages: [],
  setMessages: NOOP,
  clearMessages: NOOP,
  audioSnapshot: {
    activeChannel: null,
    naviHoldActive: false,
    duckingActive: false,
    cameraVolumeMultiplier: 1.0,
    lastNaviSpeechEndedAt: 0,
  },
  enableWakeWord: NOOP,
  disableWakeWord: NOOP,
  setWakeWordPreferencePersistently: NOOP_ASYNC,
  togglePauseWakeWord: NOOP,
  stopWakeListener: NOOP,
  suspendWakeForTurn: NOOP,
  resumeWakeAfterTurn: NOOP,
  registerWakeHandler: NOOP,
  pendingConfirmation: null,
  setPendingConfirmation: NOOP,
  confirmPendingAction: NOOP_ASYNC,
  cancelPendingAction: NOOP,
};

const AssistantContext = createContext<AssistantContextValue | null>(null);

const GUEST_WAKE_STORAGE_KEY = 'naviguide_guest_wake_word';

function readGuestWakePreference(): boolean {
  try {
    return localStorage.getItem(GUEST_WAKE_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function writeGuestWakePreference(enabled: boolean): void {
  try {
    localStorage.setItem(GUEST_WAKE_STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // ignore storage errors
  }
}

function makeCommandId(): string {
  return `navi-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function AssistantProvider({ children }: { children: ReactNode }) {
  const { user, updatePreferences } = useAuth();
  const { preferences } = useAccessibility();
  const config = useAccessibilityConfig();
  const [actionStatus, setActionStatus] = useState<AssistantStatus>('IDLE');
  const [statusDetail, setStatusDetail] = useState('NAVI Ready');
  const [highlightedNavRoute, setHighlightedNavRoute] = useState<string | null>(null);
  const [highlightedField, setHighlightedField] = useState<'destination' | 'origin' | null>(null);

  const [walkthroughSections, setWalkthroughSections] = useState<ClientPageSection[]>([]);
  const [walkthroughIndex, setWalkthroughIndex] = useState<number>(-1);

  const [pendingRouteCommand, setPendingRouteCommand] = useState<PendingRouteCommand | null>(null);
  const [pendingProfileCommand, setPendingProfileCommand] = useState<PendingProfileCommand | null>(null);
  const [uiState, setUiState] = useState<AssistantUiState>({});
  const [pendingConfirmation, setPendingConfirmationState] = useState<PendingConfirmationState | null>(null);

  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);
  const [wakeWordPaused, setWakeWordPaused] = useState(false);
  const [wakeListeningActive, setWakeListeningActive] = useState(false);
  const [wakeSuspendedForTurn, setWakeSuspendedForTurn] = useState(false);
  const [wakeWordError, setWakeWordError] = useState<string | null>(null);
  const [micPermissionDenied, setMicPermissionDenied] = useState(false);
  const [micPermissionStatus, setMicPermissionStatus] = useState<MicrophonePermissionStatus>(() =>
    isSpeechRecognitionSupported() ? 'prompt' : 'unsupported'
  );
  const [voiceConversationMode, setVoiceConversationMode] = useState(false);
  const [globalHostCount, setGlobalHostCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [messages, setMessages] = useState<AssistantChatTurn[]>([]);
  const [audioSnapshot, setAudioSnapshot] = useState<AudioPrioritySnapshot>(() =>
    audioPriorityManager.getSnapshot()
  );
  const wakeWordSupported = isSpeechRecognitionSupported();
  const prevDesiredWakeRef = useRef<{ key: string; wanted: boolean } | null>(null);

  const registerGlobalHost = useCallback(() => {
    setGlobalHostCount((prev) => prev + 1);
    return () => {
      setGlobalHostCount((prev) => Math.max(0, prev - 1));
    };
  }, []);

  useEffect(() => {
    return audioPriorityManager.subscribe(setAudioSnapshot);
  }, []);

  const clearMessages = useCallback(() => {
    setMessages([]);
  }, []);

  const stopWakeRef = useRef<(() => void) | null>(null);
  const wakeHandlerRef = useRef<((command: string) => void) | null>(null);
  const navTimerRef = useRef<number | null>(null);
  const fieldTimerRef = useRef<number | null>(null);

  const setActionState = useCallback((status: AssistantStatus, detail?: string) => {
    setActionStatus(status);
    if (detail !== undefined) {
      setStatusDetail(detail);
    }
  }, []);

  const triggerNavHighlight = useCallback((route: string | null) => {
    if (navTimerRef.current) {
      window.clearTimeout(navTimerRef.current);
      navTimerRef.current = null;
    }
    setHighlightedNavRoute(route);
    if (route) {
      navTimerRef.current = window.setTimeout(() => {
        setHighlightedNavRoute(null);
      }, 2800);
    }
  }, []);

  const triggerFieldHighlight = useCallback((field: 'destination' | 'origin' | null) => {
    if (fieldTimerRef.current) {
      window.clearTimeout(fieldTimerRef.current);
      fieldTimerRef.current = null;
    }
    setHighlightedField(field);
    if (field) {
      fieldTimerRef.current = window.setTimeout(() => {
        setHighlightedField(null);
      }, 3200);
    }
  }, []);

  const highlightedSection: ActiveWalkthroughSection | null =
    walkthroughIndex >= 0 && walkthroughIndex < walkthroughSections.length
      ? {
          ...walkthroughSections[walkthroughIndex],
          index: walkthroughIndex,
          total: walkthroughSections.length,
        }
      : null;

  const focusSectionElement = useCallback((sectionId: string) => {
    if (typeof document === 'undefined') return;
    const el = document.querySelector(`[data-navi-section="${sectionId}"]`) as HTMLElement | null;
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch {
        el.scrollIntoView();
      }
    }
  }, []);

  const startPageWalkthrough = useCallback(
    (pathname: string): ActiveWalkthroughSection | null => {
      const info = getPageInfo(pathname);
      const sections = info?.sections ?? [];
      if (sections.length === 0) {
        setWalkthroughSections([]);
        setWalkthroughIndex(-1);
        return null;
      }
      setWalkthroughSections(sections);
      setWalkthroughIndex(0);
      focusSectionElement(sections[0].id);
      return {
        ...sections[0],
        index: 0,
        total: sections.length,
      };
    },
    [focusSectionElement]
  );

  const nextWalkthroughSection = useCallback((): ActiveWalkthroughSection | null => {
    if (walkthroughSections.length === 0) return null;
    const nextIdx = walkthroughIndex + 1;
    if (nextIdx >= walkthroughSections.length) {
      setWalkthroughSections([]);
      setWalkthroughIndex(-1);
      setActionStatus('COMPLETED');
      setStatusDetail('Completed page walkthrough.');
      return null;
    }
    setWalkthroughIndex(nextIdx);
    focusSectionElement(walkthroughSections[nextIdx].id);
    return {
      ...walkthroughSections[nextIdx],
      index: nextIdx,
      total: walkthroughSections.length,
    };
  }, [focusSectionElement, walkthroughIndex, walkthroughSections]);

  const stopWalkthrough = useCallback(() => {
    setWalkthroughSections([]);
    setWalkthroughIndex(-1);
  }, []);

  const dispatchRouteCommand = useCallback((cmd: Omit<PendingRouteCommand, 'id'>) => {
    setPendingRouteCommand({ ...cmd, id: makeCommandId() });
  }, []);

  const consumeRouteCommand = useCallback((id: string) => {
    setPendingRouteCommand((prev) => (prev?.id === id ? null : prev));
  }, []);

  const dispatchProfileCommand = useCallback((modes: AccessibilityMode[]) => {
    setPendingProfileCommand({ id: makeCommandId(), modes });
  }, []);

  const consumeProfileCommand = useCallback((id: string) => {
    setPendingProfileCommand((prev) => (prev?.id === id ? null : prev));
  }, []);

  const reportUiState = useCallback((patch: AssistantUiState) => {
    setUiState((prev) => ({ ...prev, ...patch }));
  }, []);

  const stopWakeListener = useCallback(() => {
    if (stopWakeRef.current) {
      stopWakeRef.current();
      stopWakeRef.current = null;
    }
    setWakeListeningActive(false);
    setWakeSuspendedForTurn(false);
    setWakeWordEnabled(false);
    setWakeWordPaused(false);
  }, []);

  const suspendWakeForTurn = useCallback(() => {
    setWakeSuspendedForTurn(true);
    if (stopWakeRef.current) {
      stopWakeRef.current();
      stopWakeRef.current = null;
    }
    setWakeListeningActive(false);
  }, []);

  const resumeWakeAfterTurn = useCallback(() => {
    setWakeSuspendedForTurn(false);
  }, []);

  const enableWakeWord = useCallback(() => {
    if (!isSpeechRecognitionSupported()) {
      setWakeWordError('Voice recognition is not supported in this browser.');
      setMicPermissionStatus('unsupported');
      setWakeListeningActive(false);
      setWakeWordEnabled(false);
      setActionStatus('FAILED');
      setStatusDetail('Voice recognition unavailable — use text commands below.');
      return;
    }
    setWakeWordError(null);
    setMicPermissionDenied(false);
    setWakeSuspendedForTurn(false);
    setWakeWordPaused(false);
    setActionStatus('INITIALIZING');
    setStatusDetail('Initializing microphone listener for "Hey NAVI"...');
    setWakeWordEnabled(true);
  }, []);

  const disableWakeWord = useCallback(() => {
    stopWakeListener();
    setWakeWordError(null);
    setActionStatus('IDLE');
    setStatusDetail('Wake-word listener stopped');
  }, [stopWakeListener]);

  const setWakeWordPreferencePersistently = useCallback(
    async (enabled: boolean) => {
      if (enabled) {
        enableWakeWord();
      } else {
        disableWakeWord();
      }
      if (!user) {
        writeGuestWakePreference(enabled);
        return;
      }
      if (user) {
        const currentAssistantPrefs: AssistantPreferences = {
          naviEnabled: preferences.assistantPreferences?.naviEnabled ?? true,
          wakeWordEnabled: enabled,
          wakePhrase: preferences.assistantPreferences?.wakePhrase ?? 'Hey NAVI',
          voiceLanguage: preferences.assistantPreferences?.voiceLanguage ?? 'en-US',
          speechSpeed: preferences.assistantPreferences?.speechSpeed ?? 0.98,
          voiceName: preferences.assistantPreferences?.voiceName ?? '',
          cameraAssistanceEnabled: preferences.assistantPreferences?.cameraAssistanceEnabled ?? true,
          allowGeminiVision: preferences.assistantPreferences?.allowGeminiVision ?? false,
          gestureCommunicationEnabled:
            preferences.assistantPreferences?.gestureCommunicationEnabled ?? true,
          hapticAlerts: preferences.assistantPreferences?.hapticAlerts ?? true,
          privacyConsentAccepted: preferences.assistantPreferences?.privacyConsentAccepted ?? false,
        };
        try {
          await updatePreferences({ assistantPreferences: currentAssistantPrefs });
        } catch {
          // Non-blocking: local wake listener state stays responsive
        }
      }
    },
    [disableWakeWord, enableWakeWord, preferences.assistantPreferences, updatePreferences, user]
  );

  const togglePauseWakeWord = useCallback(() => {
    if (!wakeWordEnabled) return;
    setWakeWordPaused((prev) => {
      const next = !prev;
      setActionStatus(next ? 'IDLE' : 'LISTENING');
      setStatusDetail(next ? 'Wake-word listener muted' : 'Listening for "Hey NAVI"...');
      return next;
    });
  }, [wakeWordEnabled]);

  const registerWakeHandler = useCallback((handler: ((command: string) => void) | null) => {
    wakeHandlerRef.current = handler;
  }, []);

  const setPendingConfirmation = useCallback((pending: PendingConfirmationState | null) => {
    setPendingConfirmationState(pending);
    if (pending) {
      setActionStatus('NEEDS_CONFIRMATION');
      setStatusDetail(pending.prompt);
    }
  }, []);

  const confirmPendingAction = useCallback(async () => {
    if (!pendingConfirmation) return;
    const handler = pendingConfirmation.onConfirm;
    setPendingConfirmationState(null);
    setActionStatus('PERFORMING_ACTION');
    setStatusDetail('Performing confirmed action...');
    try {
      await handler();
      setActionStatus('COMPLETED');
      setStatusDetail('Confirmed action completed');
    } catch {
      setActionStatus('FAILED');
      setStatusDetail('Could not complete confirmed action');
    }
  }, [pendingConfirmation]);

  const cancelPendingAction = useCallback(() => {
    setPendingConfirmationState(null);
    setActionStatus('IDLE');
    setStatusDetail('Action cancelled');
  }, []);

  // Monitor microphone permission changes honestly so "Listening" is never shown when denied
  useEffect(() => {
    let mounted = true;
    let statusObj: PermissionStatus | null = null;

    const syncPermissionState = (state: string) => {
      if (!mounted) return;
      if (state === 'denied') {
        setMicPermissionStatus('denied');
        setMicPermissionDenied(true);
        setWakeListeningActive(false);
        setWakeWordEnabled(false);
        setActionStatus('FAILED');
        setStatusDetail('Microphone permission denied');
        setWakeWordError(
          'Microphone permission is denied. Enable microphone access in browser settings or use text commands.'
        );
      } else if (state === 'granted') {
        setMicPermissionStatus('granted');
        setMicPermissionDenied(false);
        setWakeWordError(null);
      } else if (state === 'prompt') {
        setMicPermissionStatus('prompt');
      }
    };

    void getMicrophonePermissionState().then((permState) => {
      if (!mounted) return;
      if (permState !== 'unsupported') {
        setMicPermissionStatus(permState);
      }
      if (permState === 'denied') {
        syncPermissionState('denied');
      }
    });

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((perm) => {
          if (!mounted) return;
          statusObj = perm;
          syncPermissionState(perm.state);
          perm.onchange = () => syncPermissionState(perm.state);
        })
        .catch(() => {
          // Permissions API unavailable in this browser
        });
    }

    return () => {
      mounted = false;
      if (statusObj) {
        statusObj.onchange = null;
      }
    };
  }, []);

  // Auto-initialize and sync NAVI wake-word detection from Settings or guest preference
  useEffect(() => {
    const activeSessionKey = user ? user.id : 'guest';
    const storedAssistantPrefs = user
      ? user.preferences.assistantPreferences ?? preferences.assistantPreferences
      : preferences.assistantPreferences;
    const naviOn = storedAssistantPrefs?.naviEnabled ?? true;
    const wakePrefOn = user
      ? storedAssistantPrefs?.wakeWordEnabled ?? true
      : readGuestWakePreference() && (storedAssistantPrefs?.wakeWordEnabled ?? true);
    const wanted = Boolean(
      naviOn && wakePrefOn && wakeWordSupported && !config.isNonSpeaking && !micPermissionDenied
    );

    const prev = prevDesiredWakeRef.current;
    prevDesiredWakeRef.current = { key: activeSessionKey, wanted };

    if (!wanted) {
      if (wakeWordEnabled) {
        stopWakeListener();
      }
      return;
    }

    const sessionChanged = !prev || prev.key !== activeSessionKey;
    const reenabled = Boolean(prev && !prev.wanted && wanted);
    if ((sessionChanged || reenabled) && !wakeWordEnabled) {
      enableWakeWord();
    }
  }, [
    config.isNonSpeaking,
    enableWakeWord,
    micPermissionDenied,
    preferences.assistantPreferences,
    stopWakeListener,
    user,
    wakeWordEnabled,
    wakeWordSupported,
  ]);

  // Manage continuous foreground Web Speech Recognition lifecycle cleanly without holding lock during TTS/follow-up capture
  useEffect(() => {
    const naviAllowed = preferences.assistantPreferences?.naviEnabled ?? true;
    if (
      !wakeWordEnabled ||
      wakeWordPaused ||
      wakeSuspendedForTurn ||
      !wakeWordSupported ||
      !naviAllowed ||
      micPermissionDenied
    ) {
      if (stopWakeRef.current) {
        stopWakeRef.current();
        stopWakeRef.current = null;
      }
      setWakeListeningActive(false);
      return;
    }

    const voiceLang =
      preferences.assistantPreferences?.voiceLanguage ||
      (preferences.preferredLanguage === 'en' ? 'en-US' : preferences.preferredLanguage) ||
      'en-US';
    const wakeSensitivity = preferences.assistantPreferences?.wakeSensitivity ?? 'normal';

    const stopFn = startWakeWordListener({
      lang: voiceLang,
      sensitivity: wakeSensitivity,
      onWakePhrase: (commandText) => {
        wakeHandlerRef.current?.(commandText);
      },
      onStatusChange: (active) => {
        setWakeListeningActive(active);
        if (active) {
          setMicPermissionStatus('granted');
          setActionStatus('LISTENING');
          setStatusDetail('Listening for "Hey NAVI"...');
        }
      },
      onError: (msg, permissionDenied) => {
        setWakeListeningActive(false);
        setWakeWordError(msg);
        if (permissionDenied) {
          setMicPermissionStatus('denied');
          setMicPermissionDenied(true);
          setWakeWordEnabled(false);
        } else {
          setMicPermissionDenied(false);
          // Do not disable wakeWordEnabled permanently on transient network/audio hiccups
        }
        setActionStatus('FAILED');
        setStatusDetail(msg);
      },
    });
    stopWakeRef.current = stopFn;

    return () => {
      if (stopFn) stopFn();
      if (stopWakeRef.current === stopFn) {
        stopWakeRef.current = null;
      }
      setWakeListeningActive(false);
    };
  }, [
    micPermissionDenied,
    preferences.assistantPreferences?.naviEnabled,
    preferences.assistantPreferences?.voiceLanguage,
    preferences.assistantPreferences?.wakeSensitivity,
    preferences.preferredLanguage,
    wakeSuspendedForTurn,
    wakeWordEnabled,
    wakeWordPaused,
    wakeWordSupported,
  ]);

  // Clear pending sensitive confirmations on sign-out while allowing guest wake-word preference
  useEffect(() => {
    if (!user) {
      setPendingConfirmationState(null);
      setPendingRouteCommand(null);
      setPendingProfileCommand(null);
      setWalkthroughSections([]);
      setWalkthroughIndex(-1);
    }
  }, [user]);

  useEffect(() => {
    return () => {
      if (stopWakeRef.current) stopWakeRef.current();
      if (navTimerRef.current) window.clearTimeout(navTimerRef.current);
      if (fieldTimerRef.current) window.clearTimeout(fieldTimerRef.current);
    };
  }, []);

  return (
    <AssistantContext.Provider
      value={{
        actionStatus,
        statusDetail,
        setActionState,
        highlightedNavRoute,
        triggerNavHighlight,
        highlightedField,
        triggerFieldHighlight,
        highlightedSection,
        walkthroughActive: highlightedSection !== null,
        startPageWalkthrough,
        nextWalkthroughSection,
        skipWalkthroughSection: nextWalkthroughSection,
        stopWalkthrough,
        pendingRouteCommand,
        dispatchRouteCommand,
        consumeRouteCommand,
        pendingProfileCommand,
        dispatchProfileCommand,
        consumeProfileCommand,
        uiState,
        reportUiState,
        wakeWordEnabled,
        wakeWordPaused,
        wakeWordSupported,
        wakeListeningActive,
        wakeSuspendedForTurn,
        wakeWordError,
        micPermissionDenied,
        micPermissionStatus,
        voiceConversationMode,
        setVoiceConversationMode,
        globalHostMounted: globalHostCount > 0,
        registerGlobalHost,
        isOpen,
        setIsOpen,
        minimized,
        setMinimized,
        messages,
        setMessages,
        clearMessages,
        audioSnapshot,
        enableWakeWord,
        disableWakeWord,
        setWakeWordPreferencePersistently,
        togglePauseWakeWord,
        stopWakeListener,
        suspendWakeForTurn,
        resumeWakeAfterTurn,
        registerWakeHandler,
        pendingConfirmation,
        setPendingConfirmation,
        confirmPendingAction,
        cancelPendingAction,
      }}
    >
      {children}
    </AssistantContext.Provider>
  );
}

export function useAssistant(): AssistantContextValue {
  const ctx = useContext(AssistantContext);
  return ctx ?? FALLBACK_ASSISTANT_CONTEXT;
}
