import { UserPreferences } from '../types/domain.js';

export type ServerResolvedExperience =
  | 'DEAF'
  | 'BLIND'
  | 'NON_SPEAKING'
  | 'COMBINED'
  | 'STANDARD';

export interface ServerAccessibilityConfig {
  profileKey:
    | 'BLIND_PROFILE'
    | 'DEAF_PROFILE'
    | 'NON_SPEAKING_PROFILE'
    | 'COMBINED_PROFILE'
    | 'STANDARD_PROFILE';
  resolvedExperience: ServerResolvedExperience;
  interfaceMode:
    | 'audio-first'
    | 'visual-first'
    | 'communication-first'
    | 'combined'
    | 'standard';
  activeDisabilities: Array<'BLIND' | 'DEAF' | 'NON_SPEAKING'>;
  capabilities: {
    voiceNavigation: 'enabled' | 'optional' | 'disabled';
    cameraAssistance: 'enabled' | 'optional' | 'disabled';
    spokenAlerts: 'enabled' | 'optional' | 'disabled';
    visualAlerts: 'enabled' | 'optional' | 'disabled';
    vibrationAlerts: 'enabled' | 'disabled';
    speechToText: 'enabled' | 'optional' | 'disabled';
    textToSpeech: 'enabled' | 'optional' | 'disabled';
    textCommunication: 'enabled' | 'optional';
    pictureCommunication: 'enabled' | 'optional';
    quickPhrases: 'enabled' | 'optional';
  };
  summaryLabel: string;
}

export function resolveServerExperience(
  preferences: UserPreferences
): ServerResolvedExperience {
  const modes = preferences.modes ?? ['STANDARD'];
  const deaf = modes.includes('DEAF');
  const blind = modes.includes('BLIND') || modes.includes('VISUALLY_IMPAIRED');
  const nonSpeaking = modes.includes('NON_SPEAKING');
  const count = [deaf, blind, nonSpeaking].filter(Boolean).length;

  if (preferences.activeExperience && preferences.activeExperience !== 'AUTO') {
    if (preferences.activeExperience === 'DEAF' && deaf) return 'DEAF';
    if (preferences.activeExperience === 'BLIND' && blind) return 'BLIND';
    if (preferences.activeExperience === 'NON_SPEAKING' && nonSpeaking) {
      return 'NON_SPEAKING';
    }
    if (preferences.activeExperience === 'COMBINED' && count > 1) return 'COMBINED';
  }

  if (count > 1) return 'COMBINED';
  if (deaf) return 'DEAF';
  if (blind) return 'BLIND';
  if (nonSpeaking) return 'NON_SPEAKING';
  return 'STANDARD';
}

export function buildServerAccessibilityConfig(
  preferences: UserPreferences
): ServerAccessibilityConfig {
  const modes = preferences.modes ?? ['STANDARD'];
  const isDeaf = modes.includes('DEAF');
  const isBlind = modes.includes('BLIND') || modes.includes('VISUALLY_IMPAIRED');
  const isNonSpeaking = modes.includes('NON_SPEAKING');

  const activeDisabilities: Array<'BLIND' | 'DEAF' | 'NON_SPEAKING'> = [];
  if (isBlind) activeDisabilities.push('BLIND');
  if (isDeaf) activeDisabilities.push('DEAF');
  if (isNonSpeaking) activeDisabilities.push('NON_SPEAKING');

  const resolvedExperience = resolveServerExperience(preferences);
  const vibrationOn = preferences.alertSettings?.vibrationAlerts ?? true;
  const audioOn =
    preferences.voiceInstructions && (preferences.alertSettings?.audioAlerts ?? true);
  const visualAlertsOn = preferences.alertSettings?.visualAlerts ?? true;

  if (resolvedExperience === 'BLIND') {
    return {
      profileKey: 'BLIND_PROFILE',
      resolvedExperience,
      interfaceMode: 'audio-first',
      activeDisabilities,
      capabilities: {
        voiceNavigation:
          preferences.visionPreferences?.voiceInstructions === false ? 'optional' : 'enabled',
        cameraAssistance: 'enabled',
        spokenAlerts:
          audioOn || preferences.visionPreferences?.autoObstacleWarnings !== false
            ? 'enabled'
            : 'optional',
        visualAlerts: visualAlertsOn ? 'optional' : 'disabled',
        vibrationAlerts:
          vibrationOn && (preferences.visionPreferences?.vibrationAlerts ?? true)
            ? 'enabled'
            : 'disabled',
        speechToText: 'optional',
        textToSpeech: 'enabled',
        textCommunication: 'optional',
        pictureCommunication: 'optional',
        quickPhrases: 'optional',
      },
      summaryLabel: 'Blind / Low-Vision Audio-First Profile',
    };
  }

  if (resolvedExperience === 'DEAF') {
    return {
      profileKey: 'DEAF_PROFILE',
      resolvedExperience,
      interfaceMode: 'visual-first',
      activeDisabilities,
      capabilities: {
        voiceNavigation: preferences.voiceInstructions ? 'optional' : 'disabled',
        cameraAssistance: 'optional',
        spokenAlerts: preferences.alertSettings?.audioAlerts ? 'optional' : 'disabled',
        visualAlerts:
          preferences.hearingPreferences?.visualAlerts === false ? 'optional' : 'enabled',
        vibrationAlerts:
          vibrationOn && (preferences.hearingPreferences?.vibrationAlerts ?? true)
            ? 'enabled'
            : 'disabled',
        speechToText:
          preferences.hearingPreferences?.speechToText === false ? 'optional' : 'enabled',
        textToSpeech: 'optional',
        textCommunication: 'optional',
        pictureCommunication: 'optional',
        quickPhrases: 'optional',
      },
      summaryLabel: 'Deaf / Hard-of-Hearing Visual-First Profile',
    };
  }

  if (resolvedExperience === 'NON_SPEAKING') {
    const canHear = preferences.speechPreferences?.hearsNormally ?? true;
    return {
      profileKey: 'NON_SPEAKING_PROFILE',
      resolvedExperience,
      interfaceMode: 'communication-first',
      activeDisabilities,
      capabilities: {
        voiceNavigation: canHear && audioOn ? 'optional' : 'disabled',
        cameraAssistance: 'optional',
        spokenAlerts: canHear && audioOn ? 'optional' : 'disabled',
        visualAlerts: visualAlertsOn ? 'enabled' : 'optional',
        vibrationAlerts: vibrationOn ? 'enabled' : 'disabled',
        speechToText: 'optional',
        textToSpeech:
          preferences.speechPreferences?.typedToSpeech === false ? 'optional' : 'enabled',
        textCommunication: 'enabled',
        pictureCommunication:
          preferences.speechPreferences?.commMethod === 'TYPING' ? 'optional' : 'enabled',
        quickPhrases:
          preferences.speechPreferences?.quickCommButtons === false ? 'optional' : 'enabled',
      },
      summaryLabel: 'Non-Speaking Communication-First Profile',
    };
  }

  if (resolvedExperience === 'COMBINED') {
    const canHearSpeechAlerts =
      isBlind || (!isDeaf && (preferences.speechPreferences?.hearsNormally ?? true));
    return {
      profileKey: 'COMBINED_PROFILE',
      resolvedExperience,
      interfaceMode: 'combined',
      activeDisabilities,
      capabilities: {
        voiceNavigation: isBlind ? 'enabled' : 'optional',
        cameraAssistance: isBlind ? 'enabled' : 'optional',
        spokenAlerts: isBlind || (canHearSpeechAlerts && audioOn) ? 'enabled' : 'optional',
        visualAlerts: isDeaf || isNonSpeaking || visualAlertsOn ? 'enabled' : 'optional',
        vibrationAlerts: vibrationOn ? 'enabled' : 'disabled',
        speechToText: isDeaf ? 'enabled' : 'optional',
        textToSpeech: isNonSpeaking || isBlind ? 'enabled' : 'optional',
        textCommunication: isNonSpeaking ? 'enabled' : 'optional',
        pictureCommunication: isNonSpeaking && !isBlind ? 'enabled' : 'optional',
        quickPhrases: isNonSpeaking ? 'enabled' : 'optional',
      },
      summaryLabel: `Combined Profile (${activeDisabilities
        .map((d) => d.replace(/_/g, ' '))
        .join(' + ')})`,
    };
  }

  return {
    profileKey: 'STANDARD_PROFILE',
    resolvedExperience: 'STANDARD',
    interfaceMode: 'standard',
    activeDisabilities,
    capabilities: {
      voiceNavigation: audioOn ? 'optional' : 'disabled',
      cameraAssistance: 'optional',
      spokenAlerts: audioOn ? 'optional' : 'disabled',
      visualAlerts: visualAlertsOn ? 'enabled' : 'optional',
      vibrationAlerts: vibrationOn ? 'enabled' : 'disabled',
      speechToText: 'optional',
      textToSpeech: 'optional',
      textCommunication: 'optional',
      pictureCommunication: 'optional',
      quickPhrases: 'optional',
    },
    summaryLabel: 'Standard Accessible Mobility Profile',
  };
}
