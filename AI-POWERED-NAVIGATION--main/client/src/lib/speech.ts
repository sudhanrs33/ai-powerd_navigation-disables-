import { audioPriorityManager, type AudioChannelPriority } from './audioPriorityManager';

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function getAvailableVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSynthesisSupported()) return [];
  try {
    return window.speechSynthesis.getVoices();
  } catch {
    return [];
  }
}

let clearSpeechWatchdog: (() => void) | null = null;
let activeMicReleasePromise: Promise<void> | null = null;
let resolveActiveMicRelease: (() => void) | null = null;
let micReleaseSafetyTimer: number | null = null;

function beginMicReleaseWait(maxWaitMs = 240): void {
  if (activeMicReleasePromise) return;
  activeMicReleasePromise = new Promise<void>((resolve) => {
    resolveActiveMicRelease = () => {
      if (micReleaseSafetyTimer !== null) {
        globalThis.clearTimeout(micReleaseSafetyTimer);
        micReleaseSafetyTimer = null;
      }
      activeMicReleasePromise = null;
      resolveActiveMicRelease = null;
      resolve();
    };
    micReleaseSafetyTimer = globalThis.setTimeout(() => {
      resolveActiveMicRelease?.();
    }, maxWaitMs) as unknown as number;
  });
}

function markMicReleased(): void {
  resolveActiveMicRelease?.();
}

export function resetSpeechStateForTests(): void {
  clearSpeechWatchdog?.();
  clearSpeechWatchdog = null;
  markMicReleased();
}

export function primeSpeechSynthesis(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.resume?.();
  } catch {
    // ignore
  }
}

function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#+\s*/gm, '')
    .trim();
}

function dispatchUtterance(
  text: string,
  priority: AudioChannelPriority,
  options?: {
    volume?: number;
    lang?: string;
    rate?: number;
    voiceName?: string;
    interrupt?: boolean;
    onStart?: () => void;
    onEnd?: () => void;
  }
): boolean {
  if (!isSpeechSynthesisSupported() || !text.trim()) return false;
  try {
    clearSpeechWatchdog?.();
    clearSpeechWatchdog = null;

    const requestedVolume = options?.volume ?? 85;
    const effectiveVolume = audioPriorityManager.computeEffectiveVolume(priority, requestedVolume);
    const shouldInterrupt =
      priority === 'CRITICAL_OBSTACLE' ||
      priority === 'SOS_EMERGENCY' ||
      (options?.interrupt !== false && audioPriorityManager.canInterrupt(priority));

    if (shouldInterrupt) {
      window.speechSynthesis.cancel();
    }

    const spokenText = stripMarkdownForSpeech(text) || text.trim();
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.volume = Math.max(0, Math.min(1, effectiveVolume / 100));
    utterance.lang = options?.lang ?? 'en-US';
    utterance.rate = Math.max(0.5, Math.min(2, options?.rate ?? 0.98));
    if (options?.voiceName) {
      const voices = getAvailableVoices();
      const matched = voices.find((v) => v.name === options.voiceName);
      if (matched) utterance.voice = matched;
    }

    let finished = false;
    let started = false;
    // Watchdog guarantees onEnd runs even if browser TTS autoplay policy drops onend/onerror
    const maxWaitMs = Math.max(4500, Math.min(18000, text.length * 105));
    const watchdogTimer = window.setTimeout(() => {
      handleFinish();
    }, maxWaitMs);

    const handleFinish = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(watchdogTimer);
      clearSpeechWatchdog = null;
      audioPriorityManager.markSpeechEnded(priority);
      options?.onEnd?.();
    };

    clearSpeechWatchdog = () => {
      finished = true;
      window.clearTimeout(watchdogTimer);
      clearSpeechWatchdog = null;
      audioPriorityManager.markSpeechEnded(priority);
    };

    audioPriorityManager.markSpeechStarted(priority);
    utterance.onstart = () => {
      if (finished || started) return;
      started = true;
      audioPriorityManager.markSpeechStarted(priority);
      options?.onStart?.();
    };
    utterance.onend = handleFinish;
    utterance.onerror = handleFinish;

    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    clearSpeechWatchdog?.();
    clearSpeechWatchdog = null;
    audioPriorityManager.markSpeechEnded(priority);
    return false;
  }
}

audioPriorityManager.registerFlushHandler((item) => {
  dispatchUtterance(item.text, item.priority, {
    volume: item.volume,
    lang: item.lang,
    rate: item.rate,
    voiceName: item.voiceName,
    interrupt: false,
  });
});

export function speakText(
  text: string,
  options?: {
    volume?: number;
    lang?: string;
    rate?: number;
    voiceName?: string;
    interrupt?: boolean;
    priority?: AudioChannelPriority;
    onStart?: () => void;
    onEnd?: () => void;
  }
): boolean {
  if (!isSpeechSynthesisSupported() || !text.trim()) return false;
  const priority: AudioChannelPriority = options?.priority ?? 'NAVIGATION_GUIDANCE';

  if (audioPriorityManager.shouldDefer(priority)) {
    // Queue latest guidance cleanly at ducked/restorable level instead of interrupting active NAVI response
    audioPriorityManager.queueDeferredSpeech({
      text,
      volume: options?.volume ?? 85,
      lang: options?.lang,
      rate: options?.rate,
      voiceName: options?.voiceName,
      priority,
      createdAt: Date.now(),
    });
    return true;
  }

  return dispatchUtterance(text, priority, options);
}

export function pauseSpeaking(): void {
  if (isSpeechSynthesisSupported()) {
    window.speechSynthesis.pause();
  }
}

export function resumeSpeaking(): void {
  if (isSpeechSynthesisSupported()) {
    window.speechSynthesis.resume();
  }
}

export function stopSpeaking(): void {
  if (isSpeechSynthesisSupported()) {
    clearSpeechWatchdog?.();
    clearSpeechWatchdog = null;
    window.speechSynthesis.cancel();
  }
}

export type ParsedVoiceCommand =
  | { type: 'NAVIGATE_HOSPITAL' }
  | { type: 'FIND_RESTROOM' }
  | { type: 'REPEAT_DIRECTIONS' }
  | { type: 'STOP_NAVIGATION' }
  | { type: 'PAUSE_NAVIGATION' }
  | { type: 'RESUME_NAVIGATION' }
  | { type: 'DESCRIBE_SURROUNDINGS' }
  | { type: 'START_CAMERA' }
  | { type: 'STOP_CAMERA' }
  | { type: 'EMERGENCY_HELP' }
  | { type: 'SEARCH_DESTINATION'; query: string }
  | { type: 'UNKNOWN'; transcript: string };

export function parseVoiceCommand(rawTranscript: string): ParsedVoiceCommand {
  const t = rawTranscript.trim().toLowerCase();
  if (t.includes('nearest hospital') || t.includes('navigate to hospital')) {
    return { type: 'NAVIGATE_HOSPITAL' };
  }
  if (t.includes('restroom') || t.includes('toilet') || t.includes('bathroom')) {
    return { type: 'FIND_RESTROOM' };
  }
  if (t.includes('describe') && (t.includes('surrounding') || t.includes('around'))) {
    return { type: 'DESCRIBE_SURROUNDINGS' };
  }
  if (t.includes('stop camera') || t.includes('close camera')) {
    return { type: 'STOP_CAMERA' };
  }
  if (t.includes('start camera') || t.includes('open camera')) {
    return { type: 'START_CAMERA' };
  }
  if (t.includes('emergency') || t.includes('sos') || t.includes('help me')) {
    return { type: 'EMERGENCY_HELP' };
  }
  if (t.includes('repeat')) {
    return { type: 'REPEAT_DIRECTIONS' };
  }
  if (t.includes('stop navigation') || t === 'stop') {
    return { type: 'STOP_NAVIGATION' };
  }
  if (t.includes('pause')) {
    return { type: 'PAUSE_NAVIGATION' };
  }
  if (t.includes('resume') || t.includes('continue')) {
    return { type: 'RESUME_NAVIGATION' };
  }
  const navMatch = t.match(/(?:navigate to|go to|take me to|find)\s+(.+)/i);
  if (navMatch?.[1]) {
    return { type: 'SEARCH_DESTINATION', query: navMatch[1].trim() };
  }
  return { type: 'UNKNOWN', transcript: rawTranscript };
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult:
    | ((event: {
        resultIndex?: number;
        results: ArrayLike<
          ArrayLike<{ transcript: string }> & { isFinal?: boolean }
        >;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export type MicrophonePermissionStatus = 'granted' | 'denied' | 'prompt' | 'unsupported';

export async function getMicrophonePermissionState(): Promise<MicrophonePermissionStatus> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unsupported';
  }
  try {
    const result = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    if (result.state === 'granted' || result.state === 'denied' || result.state === 'prompt') {
      return result.state;
    }
    return 'unsupported';
  } catch {
    return 'unsupported';
  }
}

export function startVoiceListener(callbacks: {
  lang?: string;
  onResult: (transcript: string) => void;
  onInterim?: (partialTranscript: string) => void;
  onNoSpeech?: () => void;
  onError: (message: string) => void;
  onEnd: () => void;
}): (() => void) | null {
  if (!isSpeechRecognitionSupported()) {
    callbacks.onError('Voice recognition is not supported in this browser.');
    return null;
  }
  const w = window as unknown as Record<string, new () => SpeechRecognitionInstance>;
  const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
  const recognition = new SpeechRec();
  recognition.lang = callbacks.lang ?? 'en-US';
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finished = false;
  let cancelled = false;
  let deliveredResult = false;
  let hadError = false;
  let hadAnySpeech = false;
  let abortRetries = 0;
  let retryTimer: number | null = null;
  let latestInterim = '';

  const timeoutId = window.setTimeout(() => {
    if (!finished) {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    }
  }, 12000);

  const deliverOnce = (text: string) => {
    const clean = text.trim();
    if (!clean || deliveredResult) return;
    deliveredResult = true;
    callbacks.onResult(clean);
  };

  const finalize = () => {
    if (finished) return;
    finished = true;
    window.clearTimeout(timeoutId);
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    markMicReleased();
    if (!deliveredResult && !hadError) {
      if (latestInterim.trim()) {
        deliverOnce(latestInterim);
      } else {
        callbacks.onNoSpeech?.();
      }
    }
    callbacks.onEnd();
  };

  recognition.onresult = (event) => {
    if (deliveredResult) return;
    hadAnySpeech = true;
    let finalChunk = '';
    let interimChunk = '';
    for (let i = 0; i < event.results.length; i++) {
      const res = event.results[i];
      const txt = res?.[0]?.transcript ?? '';
      if (!txt) continue;
      if (res?.isFinal !== false) {
        finalChunk += `${txt} `;
      } else {
        interimChunk += `${txt} `;
      }
    }
    if (interimChunk.trim()) {
      latestInterim = interimChunk.trim();
      callbacks.onInterim?.(latestInterim);
    }
    if (finalChunk.trim()) {
      deliverOnce(finalChunk);
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    }
  };
  recognition.onerror = (event) => {
    if (event.error === 'aborted' && deliveredResult) return;
    if (event.error === 'aborted' && !hadAnySpeech && !cancelled && abortRetries < 1) {
      // Transient audio-focus collision right after stopping wake listener -> retry cleanly once
      abortRetries += 1;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (!finished && !cancelled && !deliveredResult) {
          try {
            recognition.start();
          } catch {
            hadError = true;
            callbacks.onError('Could not start microphone listening.');
            finalize();
          }
        }
      }, 170);
      return;
    }
    hadError = true;
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      callbacks.onError('Microphone permission was denied.');
    } else if (event.error === 'no-speech') {
      callbacks.onError('No speech detected. Tap the microphone or say "Hey NAVI" again.');
    } else if (event.error === 'audio-capture') {
      callbacks.onError('Microphone is busy or unavailable.');
    } else if (event.error !== 'aborted') {
      callbacks.onError(`Voice recognition error: ${event.error}`);
    }
  };
  recognition.onend = () => {
    if (retryTimer !== null) return;
    finalize();
  };

  const beginStart = (): boolean => {
    if (cancelled || finished) return false;
    try {
      recognition.start();
      return true;
    } catch {
      if (abortRetries < 1) {
        abortRetries += 1;
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          if (!cancelled && !finished) {
            try {
              recognition.start();
            } catch {
              hadError = true;
              callbacks.onError('Could not start microphone listening.');
              finalize();
            }
          }
        }, 180);
        return true;
      }
      window.clearTimeout(timeoutId);
      callbacks.onError('Could not start microphone listening.');
      return false;
    }
  };

  if (activeMicReleasePromise) {
    void activeMicReleasePromise.then(() => {
      beginStart();
    });
  } else if (!beginStart()) {
    return null;
  }

  return () => {
    cancelled = true;
    finished = true;
    window.clearTimeout(timeoutId);
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    try {
      beginMicReleaseWait(220);
      recognition.stop();
    } catch {
      markMicReleased();
    }
  };
}

/**
 * Continuous Speech-to-Text stream for Deaf & Hard-of-Hearing live captions.
 * Does NOT record audio or store conversations on disk/server.
 */
export function startLiveSpeechTranscription(callbacks: {
  lang?: string;
  onTranscript: (finalText: string, interimText: string) => void;
  onError: (message: string) => void;
  onStatusChange: (listening: boolean) => void;
}): (() => void) | null {
  if (!isSpeechRecognitionSupported()) {
    callbacks.onError(
      'Speech-to-text recognition is unavailable in this browser. Try Chrome or Edge, or use manual text input.'
    );
    return null;
  }
  const w = window as unknown as Record<string, new () => SpeechRecognitionInstance>;
  const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
  const recognition = new SpeechRec();
  recognition.lang = callbacks.lang ?? 'en-US';
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let active = true;

  recognition.onresult = (event) => {
    let finalChunk = '';
    let interimChunk = '';
    const startIdx = event.resultIndex ?? 0;
    for (let i = startIdx; i < event.results.length; i++) {
      const res = event.results[i];
      const text = res?.[0]?.transcript ?? '';
      if (res?.isFinal) {
        finalChunk += `${text.trim()} `;
      } else {
        interimChunk += text;
      }
    }
    callbacks.onTranscript(finalChunk.trim(), interimChunk.trim());
  };

  recognition.onerror = (event) => {
    if (event.error === 'aborted') return;
    callbacks.onError(
      event.error === 'not-allowed'
        ? 'Microphone permission was denied. Enable microphone access in browser settings.'
        : `Live captioning error: ${event.error}`
    );
    active = false;
    callbacks.onStatusChange(false);
  };

  recognition.onend = () => {
    if (active) {
      try {
        recognition.start();
        return;
      } catch {
        active = false;
      }
    }
    callbacks.onStatusChange(false);
  };

  try {
    recognition.start();
    callbacks.onStatusChange(true);
    return () => {
      active = false;
      try {
        recognition.stop();
      } catch {
        // ignore
      }
      callbacks.onStatusChange(false);
    };
  } catch {
    callbacks.onError('Could not start live microphone transcription.');
    callbacks.onStatusChange(false);
    return null;
  }
}

const WAKE_PHRASE_LOW_RE = /^\s*(?:hey)\s+(?:navi)\b[,\s:.!?-]*(.*)$/i;
const WAKE_PHRASE_NORMAL_RE = /^(?:.*\b)?(?:hey|hi|ok|okay)\s+(?:navi|navy)\b[,\s:.!?-]*(.*)$/i;
const WAKE_PHRASE_HIGH_RE =
  /^(?:.*\b)?(?:hey|hi|ok|okay|a)\s+(?:navi|navy|navvy|naavi|nabi)\b[,\s:.!?-]*(.*)$/i;

export function extractWakeWordCommand(
  transcript: string,
  sensitivity: 'low' | 'normal' | 'high' = 'normal'
): {
  woke: boolean;
  command: string;
} {
  const clean = transcript.trim();
  if (!clean) return { woke: false, command: '' };
  const pattern =
    sensitivity === 'low'
      ? WAKE_PHRASE_LOW_RE
      : sensitivity === 'high'
        ? WAKE_PHRASE_HIGH_RE
        : WAKE_PHRASE_NORMAL_RE;
  const match = clean.match(pattern);
  if (!match) return { woke: false, command: '' };
  return { woke: true, command: (match[1] ?? '').trim() };
}

/**
 * Foreground-only local wake-word ("Hey NAVI") listener using browser SpeechRecognition.
 * Ordinary speech without the wake phrase is ignored locally and never transmitted.
 * Automatically ignores transcripts during NAVI TTS playback echo windows.
 */
export function startWakeWordListener(callbacks: {
  lang?: string;
  sensitivity?: 'low' | 'normal' | 'high';
  onWakePhrase: (inlineCommand: string) => void;
  onError: (message: string, permissionDenied?: boolean) => void;
  onStatusChange: (active: boolean) => void;
}): (() => void) | null {
  if (!isSpeechRecognitionSupported()) {
    callbacks.onStatusChange(false);
    callbacks.onError(
      'Background wake-word listening is not supported in this browser. Use Push-to-Talk or text commands instead.'
    );
    return null;
  }

  const w = window as unknown as Record<string, new () => SpeechRecognitionInstance>;
  const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
  const recognition = new SpeechRec();
  recognition.lang = callbacks.lang ?? 'en-US';
  recognition.continuous = true;
  // Enable interimResults for normal and high sensitivity so "Hey NAVI" fires promptly on mobile & desktop Chrome
  recognition.interimResults = callbacks.sensitivity !== 'low';
  recognition.maxAlternatives = 1;

  let active = true;
  let lastWakeTs = 0;
  let restartTimer: number | null = null;
  let coalesceTimer: number | null = null;
  let lastCoalesceText = '';
  let consecutiveFailures = 0;

  const triggerWake = (inlineCommand: string) => {
    if (coalesceTimer !== null) {
      window.clearTimeout(coalesceTimer);
      coalesceTimer = null;
    }
    lastCoalesceText = '';
    const now = Date.now();
    if (now - lastWakeTs < 1600) return;
    lastWakeTs = now;
    callbacks.onWakePhrase(inlineCommand);
  };

  recognition.onresult = (event) => {
    consecutiveFailures = 0;
    if (audioPriorityManager.isAssistantSpeechEchoWindow(900)) {
      return;
    }
    const startIdx = event.resultIndex ?? 0;
    for (let i = startIdx; i < event.results.length; i++) {
      const res = event.results[i];
      if (!res?.isFinal && callbacks.sensitivity === 'low') continue;
      const text = res[0]?.transcript ?? '';
      const parsed = extractWakeWordCommand(text, callbacks.sensitivity ?? 'normal');
      if (parsed.woke) {
        if (res?.isFinal === false) {
          // Reset debounce whenever trailing words arrive so inline commands aren't clipped mid-sentence
          if (text !== lastCoalesceText || coalesceTimer === null) {
            lastCoalesceText = text;
            if (coalesceTimer !== null) window.clearTimeout(coalesceTimer);
            const waitMs = parsed.command ? 950 : 680;
            coalesceTimer = window.setTimeout(() => {
              coalesceTimer = null;
              if (active) triggerWake(parsed.command);
            }, waitMs);
          }
          continue;
        }
        triggerWake(parsed.command);
        return;
      }
    }
  };

  recognition.onerror = (event) => {
    if (!active) return;
    if (event.error === 'aborted' || event.error === 'no-speech') return;
    const denied = event.error === 'not-allowed' || event.error === 'service-not-allowed';
    if (denied || event.error === 'audio-capture') {
      active = false;
      if (restartTimer !== null) {
        window.clearTimeout(restartTimer);
        restartTimer = null;
      }
      callbacks.onStatusChange(false);
      callbacks.onError(
        denied
          ? 'Microphone permission denied. Enable microphone access in browser settings or use text commands.'
          : 'Microphone audio capture is unavailable right now.',
        denied
      );
      return;
    }

    consecutiveFailures += 1;
    if (consecutiveFailures >= 4) {
      active = false;
      if (restartTimer !== null) {
        window.clearTimeout(restartTimer);
        restartTimer = null;
      }
      callbacks.onStatusChange(false);
      callbacks.onError(`Voice wake-word listener error: ${event.error}`, false);
    }
  };

  recognition.onend = () => {
    markMicReleased();
    if (!active) {
      callbacks.onStatusChange(false);
      return;
    }
    // Defer restart slightly so Chromium releases the previous SpeechRecognition session cleanly
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
    }
    restartTimer = window.setTimeout(() => {
      restartTimer = null;
      if (!active) return;
      try {
        recognition.start();
        callbacks.onStatusChange(true);
      } catch {
        consecutiveFailures += 1;
        if (consecutiveFailures >= 3) {
          active = false;
          callbacks.onStatusChange(false);
          callbacks.onError('Could not resume wake-word listening. Tap the microphone to talk.');
        } else {
          restartTimer = window.setTimeout(() => {
            restartTimer = null;
            if (!active) return;
            try {
              recognition.start();
              callbacks.onStatusChange(true);
            } catch {
              active = false;
              callbacks.onStatusChange(false);
            }
          }, 500);
        }
      }
    }, 260);
  };

  try {
    recognition.start();
    callbacks.onStatusChange(true);
    return () => {
      active = false;
      if (restartTimer !== null) {
        window.clearTimeout(restartTimer);
        restartTimer = null;
      }
      if (coalesceTimer !== null) {
        window.clearTimeout(coalesceTimer);
        coalesceTimer = null;
      }
      try {
        beginMicReleaseWait(240);
        recognition.stop();
      } catch {
        markMicReleased();
      }
      callbacks.onStatusChange(false);
    };
  } catch {
    callbacks.onStatusChange(false);
    callbacks.onError('Could not start wake-word microphone listener.');
    return null;
  }
}
