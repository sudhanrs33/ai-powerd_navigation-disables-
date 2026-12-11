import { useState, useRef } from 'react';
import { Mic, MicOff, Sparkles, Volume2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  parseVoiceCommand,
  startVoiceListener,
} from '../../lib/speech';
import { useAccessibility } from '../../contexts/AccessibilityContext';
import { Button } from '../ui/Primitives';

interface VoiceAssistantWidgetProps {
  onRepeatDirections?: () => void;
  onPauseNavigation?: () => void;
  onResumeNavigation?: () => void;
  onStopNavigation?: () => void;
  onSearchQuery?: (query: string) => void;
  compact?: boolean;
}

export function VoiceAssistantWidget({
  onRepeatDirections,
  onPauseNavigation,
  onResumeNavigation,
  onStopNavigation,
  onSearchQuery,
  compact = false,
}: VoiceAssistantWidgetProps) {
  const navigate = useNavigate();
  const { preferences, announce } = useAccessibility();
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const speechRecSupported = isSpeechRecognitionSupported();
  const ttsSupported = isSpeechSynthesisSupported();

  function toggleListening() {
    if (listening) {
      stopRef.current?.();
      setListening(false);
      return;
    }

    setError(null);
    setTranscript(null);
    setListening(true);

    const cancel = startVoiceListener({
      lang: preferences.preferredLanguage === 'en' ? 'en-US' : preferences.preferredLanguage,
      onResult: (spoken) => {
        setTranscript(spoken);
        const cmd = parseVoiceCommand(spoken);
        switch (cmd.type) {
          case 'NAVIGATE_HOSPITAL':
            announce('Searching accessible routes to the nearest hospital.', { speak: true });
            if (onSearchQuery) onSearchQuery('hospital');
            else navigate('/routes?q=hospital');
            break;
          case 'FIND_RESTROOM':
            announce('Opening nearby accessible restrooms.', { speak: true });
            navigate('/facilities?category=ACCESSIBLE_RESTROOM');
            break;
          case 'REPEAT_DIRECTIONS':
            if (onRepeatDirections) onRepeatDirections();
            else announce('No active navigation instruction to repeat.', { speak: true });
            break;
          case 'PAUSE_NAVIGATION':
            onPauseNavigation?.();
            announce('Navigation paused.', { speak: true });
            break;
          case 'RESUME_NAVIGATION':
            onResumeNavigation?.();
            announce('Navigation resumed.', { speak: true });
            break;
          case 'STOP_NAVIGATION':
            onStopNavigation?.();
            announce('Navigation stopped.', { speak: true });
            break;
          case 'DESCRIBE_SURROUNDINGS':
            announce('Opening facilities and surroundings overview.', { speak: true });
            navigate('/facilities');
            break;
          case 'START_CAMERA':
            announce('Opening AI Camera Vision Assistant.', { speak: true });
            navigate('/vision?autostart=1');
            break;
          case 'STOP_CAMERA':
            announce('Camera stopped.', { speak: true });
            break;
          case 'EMERGENCY_HELP':
            announce('Opening Emergency Assistance.', { speak: true });
            navigate('/emergency');
            break;
          case 'SEARCH_DESTINATION':
            announce(`Searching accessible route to ${cmd.query}.`, { speak: true });
            if (onSearchQuery) onSearchQuery(cmd.query);
            else navigate(`/routes?q=${encodeURIComponent(cmd.query)}`);
            break;
          case 'UNKNOWN':
            announce(
              `Heard: ${cmd.transcript}. Try saying "Navigate to the nearest hospital" or "Find an accessible restroom".`,
              { speak: true }
            );
        }
      },
      onError: (msg) => {
        setError(msg);
        setListening(false);
      },
      onEnd: () => {
        setListening(false);
      },
    });

    if (!cancel) {
      setListening(false);
    } else {
      stopRef.current = cancel;
    }
  }

  return (
    <div
      className="elevated-card rounded-2xl p-4 space-y-2.5 border border-[#3867FF]/25"
      role="region"
      aria-label="Voice Assistant Controls"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className={`inline-flex h-3 w-3 rounded-full ${
              listening
                ? 'bg-[#FF9B54] animate-pulse'
                : speechRecSupported
                  ? 'bg-[#12BFA5]'
                  : 'bg-slate-400'
            }`}
            aria-hidden="true"
          />
          <Sparkles className="h-4 w-4 text-[#8057F5]" aria-hidden="true" />
          <span className="text-sm font-bold">
            {listening
              ? 'Listening for voice command...'
              : speechRecSupported
                ? 'Voice Assistant Ready'
                : 'Voice Input Unsupported in Browser'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={listening ? 'danger' : 'primary'}
            size="sm"
            onClick={toggleListening}
            disabled={!speechRecSupported}
            aria-pressed={listening}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            {listening ? 'Stop Mic' : 'Speak Command'}
          </Button>
          {onRepeatDirections && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRepeatDirections}
              disabled={!ttsSupported}
            >
              <Volume2 className="h-4 w-4" />
              Repeat
            </Button>
          )}
        </div>
      </div>

      {!compact && (
        <p className="text-xs text-[var(--text-secondary)]">
          Try: &ldquo;Navigate to the nearest hospital&rdquo;, &ldquo;Find an accessible restroom&rdquo;, &ldquo;Repeat directions&rdquo;, or &ldquo;Stop navigation&rdquo;.
        </p>
      )}

      {transcript && (
        <p className="text-xs font-semibold text-[#3867FF] dark:text-[#7FA2FF]">
          Heard: &ldquo;{transcript}&rdquo;
        </p>
      )}
      {error && (
        <p className="text-xs font-semibold text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
