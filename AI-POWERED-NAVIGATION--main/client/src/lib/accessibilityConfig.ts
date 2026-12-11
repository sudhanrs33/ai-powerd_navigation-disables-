import type { AccessibilityMode, UserPreferences } from '../types';

export type ProfileConfigKey =
  | 'BLIND_PROFILE'
  | 'DEAF_PROFILE'
  | 'NON_SPEAKING_PROFILE'
  | 'COMBINED_PROFILE'
  | 'STANDARD_PROFILE';

export type FeatureCapability = 'enabled' | 'optional' | 'disabled';

export type InterfaceMode =
  | 'audio-first'
  | 'visual-first'
  | 'communication-first'
  | 'combined'
  | 'standard';

export type ResolvedExperience =
  | 'DEAF'
  | 'BLIND'
  | 'NON_SPEAKING'
  | 'COMBINED'
  | 'STANDARD';

export interface AccessibilityProfileConfig {
  profileKey: ProfileConfigKey;
  resolvedExperience: ResolvedExperience;
  interfaceMode: InterfaceMode;
  activeDisabilities: Array<'BLIND' | 'DEAF' | 'NON_SPEAKING'>;
  isBlind: boolean;
  isDeaf: boolean;
  isNonSpeaking: boolean;
  hasMobilityPreference: boolean;

  // Core capabilities driven by user profile + settings
  voiceNavigation: FeatureCapability;
  cameraAssistance: FeatureCapability;
  spokenAlerts: FeatureCapability;
  visualAlerts: FeatureCapability;
  screenReaderSupport: 'enabled' | 'standard';
  visualInstructions: 'simplified' | 'enhanced' | 'standard';
  vibrationAlerts: 'enabled' | 'disabled';
  speechInput: FeatureCapability;
  speechToText: FeatureCapability;
  visualNavigation: 'enabled' | 'simplified' | 'standard';
  textToSpeech: FeatureCapability;
  textCommunication: 'enabled' | 'optional';
  pictureCommunication: 'enabled' | 'optional';
  quickPhrases: 'enabled' | 'optional';

  // Presentation & UI adaptation
  navigationPresentation: 'AUDIO_FIRST' | 'VISUAL_FIRST' | 'COMMUNICATION_FIRST' | 'COMBINED';
  alertStyle: 'SPOKEN_PRIORITY' | 'VISUAL_VIBRATION_FLASH' | 'COMMUNICATION_BANNER' | 'MULTI_MODAL';
  requireVoiceInput: false; // Never force voice input for essential operations
  preferAudioFeedbackOnActions: boolean;
  navOrder: string[];
  dashboardPriority: string[];
  summaryLabel: string;
}

export function resolveExperienceFromPreferences(
  preferences: UserPreferences
): ResolvedExperience {
  const modes = preferences.modes ?? ['STANDARD'];
  const deaf = modes.includes('DEAF');
  const blind = modes.includes('BLIND') || modes.includes('VISUALLY_IMPAIRED');
  const nonSpeaking = modes.includes('NON_SPEAKING');
  const count = [deaf, blind, nonSpeaking].filter(Boolean).length;

  if (preferences.activeExperience && preferences.activeExperience !== 'AUTO') {
    if (preferences.activeExperience === 'DEAF' && deaf) return 'DEAF';
    if (preferences.activeExperience === 'BLIND' && blind) return 'BLIND';
    if (preferences.activeExperience === 'NON_SPEAKING' && nonSpeaking)
      return 'NON_SPEAKING';
    if (preferences.activeExperience === 'COMBINED' && count > 1)
      return 'COMBINED';
  }

  if (count > 1) return 'COMBINED';
  if (deaf) return 'DEAF';
  if (blind) return 'BLIND';
  if (nonSpeaking) return 'NON_SPEAKING';
  return 'STANDARD';
}

const BLIND_NAV_ORDER = [
  '/dashboard',
  '/navigate',
  '/vision',
  '/routes',
  '/emergency',
  '/facilities',
  '/reports',
  '/history',
  '/settings',
  '/sign-language',
  '/admin',
];

const DEAF_NAV_ORDER = [
  '/dashboard',
  '/routes',
  '/navigate',
  '/sign-language',
  '/emergency',
  '/facilities',
  '/vision',
  '/reports',
  '/history',
  '/settings',
  '/admin',
];

const NON_SPEAKING_NAV_ORDER = [
  '/dashboard',
  '/routes',
  '/navigate',
  '/emergency',
  '/facilities',
  '/reports',
  '/vision',
  '/sign-language',
  '/history',
  '/settings',
  '/admin',
];

const STANDARD_NAV_ORDER = [
  '/dashboard',
  '/routes',
  '/navigate',
  '/vision',
  '/facilities',
  '/sign-language',
  '/emergency',
  '/reports',
  '/history',
  '/settings',
  '/admin',
];

/**
 * Centralized Global Accessibility Configuration Generator.
 * Dynamically computes the application-wide configuration from saved user preferences
 * and combines capabilities intelligently when multiple disabilities are selected.
 */
export function buildAccessibilityConfig(
  preferences: UserPreferences
): AccessibilityProfileConfig {
  const modes = preferences.modes ?? ['STANDARD'];
  const isDeaf = modes.includes('DEAF');
  const isBlind = modes.includes('BLIND') || modes.includes('VISUALLY_IMPAIRED');
  const isNonSpeaking = modes.includes('NON_SPEAKING');
  const hasMobilityPreference =
    modes.includes('OTHER') ||
    modes.includes('WHEELCHAIR') ||
    modes.includes('MOBILITY_ASSISTANCE');

  const activeDisabilities: Array<'BLIND' | 'DEAF' | 'NON_SPEAKING'> = [];
  if (isBlind) activeDisabilities.push('BLIND');
  if (isDeaf) activeDisabilities.push('DEAF');
  if (isNonSpeaking) activeDisabilities.push('NON_SPEAKING');

  const resolvedExperience = resolveExperienceFromPreferences(preferences);
  const vibrationOn = preferences.alertSettings?.vibrationAlerts ?? true;
  const audioOn =
    preferences.voiceInstructions && (preferences.alertSettings?.audioAlerts ?? true);
  const visualAlertsOn = preferences.alertSettings?.visualAlerts ?? true;

  // Never assume Deaf cannot speak, Blind cannot hear, or Non-Speaking cannot hear or see
  const speechInputAllowed = !isNonSpeaking
    ? isBlind
      ? 'enabled'
      : 'optional'
    : preferences.speechPreferences?.typedToSpeech === false
      ? 'optional'
      : 'optional';

  if (resolvedExperience === 'BLIND') {
    return {
      profileKey: 'BLIND_PROFILE',
      resolvedExperience,
      interfaceMode: 'audio-first',
      activeDisabilities,
      isBlind,
      isDeaf,
      isNonSpeaking,
      hasMobilityPreference,
      voiceNavigation: preferences.visionPreferences?.voiceInstructions === false ? 'optional' : 'enabled',
      cameraAssistance: 'enabled',
      spokenAlerts: audioOn || preferences.visionPreferences?.autoObstacleWarnings !== false ? 'enabled' : 'optional',
      visualAlerts: visualAlertsOn ? 'optional' : 'disabled',
      screenReaderSupport: preferences.visionPreferences?.screenReader === false ? 'standard' : 'enabled',
      visualInstructions: 'simplified',
      vibrationAlerts:
        vibrationOn && (preferences.visionPreferences?.vibrationAlerts ?? true)
          ? 'enabled'
          : 'disabled',
      speechInput: 'enabled',
      speechToText: 'optional',
      visualNavigation: 'simplified',
      textToSpeech: 'enabled',
      textCommunication: 'optional',
      pictureCommunication: 'optional',
      quickPhrases: 'optional',
      navigationPresentation: 'AUDIO_FIRST',
      alertStyle: 'SPOKEN_PRIORITY',
      requireVoiceInput: false,
      preferAudioFeedbackOnActions: true,
      navOrder: BLIND_NAV_ORDER,
      dashboardPriority: [
        'Start Navigation',
        'Search Destination using Voice',
        'Start AI Camera',
        'Describe Surroundings',
        'Emergency Assistance',
        'Repeat Last Instruction',
      ],
      summaryLabel: 'Blind / Low-Vision Audio-First Profile',
    };
  }

  if (resolvedExperience === 'DEAF') {
    return {
      profileKey: 'DEAF_PROFILE',
      resolvedExperience,
      interfaceMode: 'visual-first',
      activeDisabilities,
      isBlind,
      isDeaf,
      isNonSpeaking,
      hasMobilityPreference,
      voiceNavigation: preferences.voiceInstructions ? 'optional' : 'disabled',
      cameraAssistance: 'optional',
      spokenAlerts: preferences.alertSettings?.audioAlerts ? 'optional' : 'disabled',
      visualAlerts: preferences.hearingPreferences?.visualAlerts === false ? 'optional' : 'enabled',
      screenReaderSupport: 'standard',
      visualInstructions: 'enhanced',
      vibrationAlerts:
        vibrationOn && (preferences.hearingPreferences?.vibrationAlerts ?? true)
          ? 'enabled'
          : 'disabled',
      speechInput: speechInputAllowed, // Never assume Deaf users cannot speak
      speechToText: preferences.hearingPreferences?.speechToText === false ? 'optional' : 'enabled',
      visualNavigation: 'enabled',
      textToSpeech: 'optional',
      textCommunication: 'optional',
      pictureCommunication: 'optional',
      quickPhrases: 'optional',
      navigationPresentation: 'VISUAL_FIRST',
      alertStyle: 'VISUAL_VIBRATION_FLASH',
      requireVoiceInput: false,
      preferAudioFeedbackOnActions: false,
      navOrder: DEAF_NAV_ORDER,
      dashboardPriority: [
        'Interactive Map',
        'Destination Search',
        'Visual Navigation',
        'Live Alerts',
        'Speech-to-Text',
        'Emergency Assistance',
      ],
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
      isBlind,
      isDeaf,
      isNonSpeaking,
      hasMobilityPreference,
      voiceNavigation: canHear && audioOn ? 'optional' : 'disabled',
      cameraAssistance: 'optional',
      spokenAlerts: canHear && audioOn ? 'optional' : 'disabled',
      visualAlerts: visualAlertsOn ? 'enabled' : 'optional',
      screenReaderSupport: 'standard',
      visualInstructions: 'enhanced',
      vibrationAlerts: vibrationOn ? 'enabled' : 'disabled',
      speechInput: 'optional', // Never required for Non-Speaking users
      speechToText: 'optional',
      visualNavigation: 'enabled',
      textToSpeech: preferences.speechPreferences?.typedToSpeech === false ? 'optional' : 'enabled',
      textCommunication: 'enabled',
      pictureCommunication:
        preferences.speechPreferences?.commMethod === 'TYPING' ? 'optional' : 'enabled',
      quickPhrases:
        preferences.speechPreferences?.quickCommButtons === false ? 'optional' : 'enabled',
      navigationPresentation: 'COMMUNICATION_FIRST',
      alertStyle: 'COMMUNICATION_BANNER',
      requireVoiceInput: false,
      preferAudioFeedbackOnActions: false,
      navOrder: NON_SPEAKING_NAV_ORDER,
      dashboardPriority: [
        'Communication Board',
        'Type a Message',
        'Speak Message',
        'Quick Help',
        'Search Destination',
        'Emergency Assistance',
      ],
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
      isBlind,
      isDeaf,
      isNonSpeaking,
      hasMobilityPreference,
      voiceNavigation: isBlind ? 'enabled' : 'optional',
      cameraAssistance: isBlind ? 'enabled' : 'optional',
      spokenAlerts: isBlind || (canHearSpeechAlerts && audioOn) ? 'enabled' : 'optional',
      visualAlerts: isDeaf || isNonSpeaking || visualAlertsOn ? 'enabled' : 'optional',
      screenReaderSupport: isBlind ? 'enabled' : 'standard',
      visualInstructions: isDeaf || isNonSpeaking ? 'enhanced' : 'simplified',
      vibrationAlerts: vibrationOn ? 'enabled' : 'disabled',
      speechInput: isNonSpeaking ? 'optional' : isBlind ? 'enabled' : 'optional',
      speechToText: isDeaf ? 'enabled' : 'optional',
      visualNavigation: isDeaf || isNonSpeaking ? 'enabled' : 'simplified',
      textToSpeech: isNonSpeaking || isBlind ? 'enabled' : 'optional',
      textCommunication: isNonSpeaking ? 'enabled' : 'optional',
      pictureCommunication: isNonSpeaking && !isBlind ? 'enabled' : 'optional',
      quickPhrases: isNonSpeaking ? 'enabled' : 'optional',
      navigationPresentation: 'COMBINED',
      alertStyle: 'MULTI_MODAL',
      requireVoiceInput: false,
      preferAudioFeedbackOnActions: isBlind,
      navOrder: isBlind ? BLIND_NAV_ORDER : isNonSpeaking ? NON_SPEAKING_NAV_ORDER : DEAF_NAV_ORDER,
      dashboardPriority: [
        ...(isBlind ? ['Start Navigation', 'Start AI Camera'] : []),
        ...(isNonSpeaking ? ['Communication Board', 'Quick Help'] : []),
        ...(isDeaf ? ['Live Alerts', 'Speech-to-Text'] : []),
        'Emergency Assistance',
      ].slice(0, 6),
      summaryLabel: `Combined Profile (${activeDisabilities.map((d) => d.replace(/_/g, ' ')).join(' + ')})`,
    };
  }

  return {
    profileKey: 'STANDARD_PROFILE',
    resolvedExperience: 'STANDARD',
    interfaceMode: 'standard',
    activeDisabilities,
    isBlind,
    isDeaf,
    isNonSpeaking,
    hasMobilityPreference,
    voiceNavigation: audioOn ? 'optional' : 'disabled',
    cameraAssistance: 'optional',
    spokenAlerts: audioOn ? 'optional' : 'disabled',
    visualAlerts: visualAlertsOn ? 'enabled' : 'optional',
    screenReaderSupport: 'standard',
    visualInstructions: 'standard',
    vibrationAlerts: vibrationOn ? 'enabled' : 'disabled',
    speechInput: 'optional',
    speechToText: 'optional',
    visualNavigation: 'standard',
    textToSpeech: 'optional',
    textCommunication: 'optional',
    pictureCommunication: 'optional',
    quickPhrases: 'optional',
    navigationPresentation: 'VISUAL_FIRST',
    alertStyle: 'MULTI_MODAL',
    requireVoiceInput: false,
    preferAudioFeedbackOnActions: false,
    navOrder: STANDARD_NAV_ORDER,
    dashboardPriority: [
      'Interactive Map',
      'Destination Search',
      'AI Vision',
      'Live Navigation',
      'Facilities',
      'Emergency Assistance',
    ],
    summaryLabel: 'Standard Accessible Mobility Profile',
  };
}

/**
 * Computes sensible preference defaults when a user switches disability modes
 * while preserving unrelated user choices.
 */
export function buildModeSwitchPreferences(
  current: UserPreferences,
  nextModes: AccessibilityMode[]
): Partial<UserPreferences> {
  const safeModes: AccessibilityMode[] = nextModes.length > 0 ? nextModes : ['STANDARD'];
  const blind = safeModes.includes('BLIND') || safeModes.includes('VISUALLY_IMPAIRED');
  const deaf = safeModes.includes('DEAF');
  const nonSpeaking = safeModes.includes('NON_SPEAKING');

  return {
    modes: safeModes,
    voiceInstructions: blind ? true : deaf ? false : current.voiceInstructions,
    alertSettings: {
      visualAlerts: deaf || nonSpeaking ? true : current.alertSettings?.visualAlerts ?? true,
      vibrationAlerts: blind || deaf ? true : current.alertSettings?.vibrationAlerts ?? true,
      audioAlerts: blind ? true : deaf ? false : current.alertSettings?.audioAlerts ?? true,
      flashBanner: deaf ? true : current.alertSettings?.flashBanner ?? false,
    },
    activeExperience: 'AUTO',
  };
}
