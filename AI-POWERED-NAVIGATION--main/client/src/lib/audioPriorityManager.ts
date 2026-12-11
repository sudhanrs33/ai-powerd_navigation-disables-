export type AudioChannelPriority =
  | 'CRITICAL_OBSTACLE'
  | 'SOS_EMERGENCY'
  | 'NAVI_RESPONSE'
  | 'NAVIGATION_GUIDANCE'
  | 'INFO_CAMERA';

const PRIORITY_WEIGHTS: Record<AudioChannelPriority, number> = {
  CRITICAL_OBSTACLE: 5,
  SOS_EMERGENCY: 4,
  NAVI_RESPONSE: 3,
  NAVIGATION_GUIDANCE: 2,
  INFO_CAMERA: 1,
};

export interface AudioPrioritySnapshot {
  activeChannel: AudioChannelPriority | null;
  naviHoldActive: boolean;
  duckingActive: boolean;
  cameraVolumeMultiplier: number;
  lastNaviSpeechEndedAt: number;
}

type Listener = (snapshot: AudioPrioritySnapshot) => void;

export interface DeferredSpeechItem {
  text: string;
  volume: number;
  lang?: string;
  rate?: number;
  voiceName?: string;
  priority: AudioChannelPriority;
  createdAt: number;
}

class AudioPriorityManager {
  private activeChannel: AudioChannelPriority | null = null;
  private naviHoldActive = false;
  private naviHoldTimer: number | null = null;
  private lastNaviSpeechEndedAt = 0;
  private deferredItem: DeferredSpeechItem | null = null;
  private listeners = new Set<Listener>();
  private flushHandler: ((item: DeferredSpeechItem) => void) | null = null;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  registerFlushHandler(handler: ((item: DeferredSpeechItem) => void) | null): void {
    this.flushHandler = handler;
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const cb of this.listeners) {
      cb(snap);
    }
  }

  getPriorityWeight(priority: AudioChannelPriority): number {
    return PRIORITY_WEIGHTS[priority];
  }

  isDuckingActive(): boolean {
    return this.naviHoldActive || this.activeChannel === 'NAVI_RESPONSE';
  }

  getCameraVolumeMultiplier(priority: AudioChannelPriority): number {
    if (priority === 'CRITICAL_OBSTACLE' || priority === 'SOS_EMERGENCY') {
      return 1.0;
    }
    if (
      this.isDuckingActive() &&
      (priority === 'NAVIGATION_GUIDANCE' || priority === 'INFO_CAMERA')
    ) {
      return 0.25;
    }
    return 1.0;
  }

  computeEffectiveVolume(priority: AudioChannelPriority, configuredVolume: number): number {
    const base = Math.max(0, Math.min(100, configuredVolume));
    const factor = this.getCameraVolumeMultiplier(priority);
    if (factor < 1.0 && base > 0) {
      return Math.max(12, Math.round(base * factor));
    }
    return base;
  }

  /**
   * Begins a Hey NAVI listening/speaking hold which ducks non-critical guidance volume
   * without suppressing critical obstacle or SOS alerts.
   */
  beginNaviInteraction(autoExpireMs = 10_000): void {
    if (this.naviHoldTimer && typeof window !== 'undefined') {
      window.clearTimeout(this.naviHoldTimer);
      this.naviHoldTimer = null;
    }
    this.naviHoldActive = true;
    this.emit();
    if (typeof window !== 'undefined' && autoExpireMs > 0) {
      this.naviHoldTimer = window.setTimeout(() => {
        this.endNaviInteraction();
      }, autoExpireMs);
    }
  }

  endNaviInteraction(): void {
    if (this.naviHoldTimer && typeof window !== 'undefined') {
      window.clearTimeout(this.naviHoldTimer);
      this.naviHoldTimer = null;
    }
    if (this.activeChannel === 'NAVI_RESPONSE') {
      this.activeChannel = null;
      this.lastNaviSpeechEndedAt = Date.now();
    }
    this.naviHoldActive = false;
    this.emit();

    if (this.deferredItem) {
      const pending = this.deferredItem;
      this.deferredItem = null;
      if (Date.now() - pending.createdAt <= 10_000 && this.flushHandler) {
        this.flushHandler(pending);
      }
    }
  }

  canInterrupt(incoming: AudioChannelPriority): boolean {
    if (!this.activeChannel) return true;
    return PRIORITY_WEIGHTS[incoming] >= PRIORITY_WEIGHTS[this.activeChannel];
  }

  shouldDefer(incoming: AudioChannelPriority): boolean {
    if (incoming === 'CRITICAL_OBSTACLE' || incoming === 'SOS_EMERGENCY' || incoming === 'NAVI_RESPONSE') {
      return false;
    }
    return this.isDuckingActive();
  }

  queueDeferredSpeech(item: DeferredSpeechItem): void {
    // Only preserve the latest single deferred non-critical guidance item to prevent audio buildup
    this.deferredItem = item;
  }

  markSpeechStarted(priority: AudioChannelPriority): void {
    this.activeChannel = priority;
    if (priority === 'NAVI_RESPONSE') {
      this.naviHoldActive = true;
    }
    this.emit();
  }

  markSpeechEnded(priority: AudioChannelPriority): void {
    if (this.activeChannel === priority) {
      this.activeChannel = null;
    }
    if (priority === 'NAVI_RESPONSE') {
      this.lastNaviSpeechEndedAt = Date.now();
      this.naviHoldActive = false;
      if (this.naviHoldTimer && typeof window !== 'undefined') {
        window.clearTimeout(this.naviHoldTimer);
        this.naviHoldTimer = null;
      }
      this.emit();
      if (this.deferredItem) {
        const pending = this.deferredItem;
        this.deferredItem = null;
        if (Date.now() - pending.createdAt <= 10_000 && this.flushHandler) {
          this.flushHandler(pending);
        }
      }
      return;
    }
    this.emit();
  }

  /**
   * Prevents the wake-word microphone from triggering on NAVI's own TTS speech.
   */
  isAssistantSpeechEchoWindow(cooldownMs = 750): boolean {
    if (this.activeChannel === 'NAVI_RESPONSE') return true;
    if (this.lastNaviSpeechEndedAt > 0 && Date.now() - this.lastNaviSpeechEndedAt < cooldownMs) {
      return true;
    }
    return false;
  }

  reset(): void {
    if (this.naviHoldTimer && typeof window !== 'undefined') {
      window.clearTimeout(this.naviHoldTimer);
      this.naviHoldTimer = null;
    }
    this.activeChannel = null;
    this.naviHoldActive = false;
    this.deferredItem = null;
    this.lastNaviSpeechEndedAt = 0;
    this.emit();
  }

  getSnapshot(): AudioPrioritySnapshot {
    return {
      activeChannel: this.activeChannel,
      naviHoldActive: this.naviHoldActive,
      duckingActive: this.isDuckingActive(),
      cameraVolumeMultiplier: this.getCameraVolumeMultiplier('INFO_CAMERA'),
      lastNaviSpeechEndedAt: this.lastNaviSpeechEndedAt,
    };
  }
}

export const audioPriorityManager = new AudioPriorityManager();
