import { describe, expect, it } from 'vitest';
import { parseVoiceCommand } from '../lib/speech';
import {
  buildObstacleAlertMessage,
  computeRelativePosition,
  generateSimulatedDemoDetections,
} from '../lib/visionAdapter';
import {
  buildNotificationAlert,
  buildPersonalizedAlert,
  shouldDeduplicateAlert,
} from '../lib/alertEngine';
import {
  buildAccessibilityConfig,
  buildModeSwitchPreferences,
  resolveExperienceFromPreferences,
} from '../lib/accessibilityConfig';
import { DEFAULT_PREFERENCES } from '../contexts/AccessibilityContext';

describe('Voice Command Parser', () => {
  it('parses standard accessibility and Blind-mode navigation commands', () => {
    expect(parseVoiceCommand('Navigate to the nearest hospital')).toEqual({
      type: 'NAVIGATE_HOSPITAL',
    });
    expect(parseVoiceCommand('Find an accessible restroom')).toEqual({
      type: 'FIND_RESTROOM',
    });
    expect(parseVoiceCommand('Repeat directions')).toEqual({
      type: 'REPEAT_DIRECTIONS',
    });
    expect(parseVoiceCommand('Stop navigation')).toEqual({
      type: 'STOP_NAVIGATION',
    });
    expect(parseVoiceCommand('Describe my surroundings')).toEqual({
      type: 'DESCRIBE_SURROUNDINGS',
    });
    expect(parseVoiceCommand('Stop camera')).toEqual({
      type: 'STOP_CAMERA',
    });
    expect(parseVoiceCommand('Navigate to Civic Library')).toEqual({
      type: 'SEARCH_DESTINATION',
      query: 'civic library',
    });
  });
});

describe('AI Vision Adapter & Personalized Alert Engine', () => {
  it('classifies left, center, and right relative bounding box positions', () => {
    expect(computeRelativePosition([10, 20, 80, 100], 640)).toBe('LEFT');
    expect(computeRelativePosition([280, 20, 80, 100], 640)).toBe('CENTER');
    expect(computeRelativePosition([500, 20, 100, 100], 640)).toBe('RIGHT');
  });

  it('clearly labels simulated demo predictions', () => {
    const sims = generateSimulatedDemoDetections(640, 360);
    expect(sims.length).toBeGreaterThan(0);
    expect(sims[0].source).toBe('SIMULATED_DEMO');
    expect(sims[0].alertMessage).toContain('Simulated alert:');
    expect(buildObstacleAlertMessage('person', 'CENTER', 'TFJS_COCO_SSD')).toBe(
      'Person detected ahead.'
    );
  });

  it('routes alerts differently for Deaf, Blind, and Non-Speaking profiles', () => {
    const vehicleDetection = {
      id: 'd1',
      label: 'car',
      confidence: 0.92,
      bbox: [10, 10, 100, 100] as [number, number, number, number],
      position: 'LEFT' as const,
      severity: 'HIGH' as const,
      alertMessage: 'Vehicle (car) detected on your left.',
      source: 'TFJS_COCO_SSD' as const,
    };

    const deafAlert = buildPersonalizedAlert(vehicleDetection, {
      ...DEFAULT_PREFERENCES,
      modes: ['DEAF'],
      voiceInstructions: false,
    });
    expect(deafAlert.channels).toContain('VISUAL');
    expect(deafAlert.channels).toContain('VIBRATION');
    expect(deafAlert.channels).not.toContain('SPEECH');

    const blindAlert = buildPersonalizedAlert(vehicleDetection, {
      ...DEFAULT_PREFERENCES,
      modes: ['BLIND'],
      voiceInstructions: true,
    });
    expect(blindAlert.channels).toContain('SPEECH');

    const nonSpeakingAlert = buildPersonalizedAlert(vehicleDetection, {
      ...DEFAULT_PREFERENCES,
      modes: ['NON_SPEAKING'],
    });
    expect(nonSpeakingAlert.channels).toContain('VISUAL');
  });
});

describe('Experience Resolution for Single and Multiple Disabilities', () => {
  it('resolves Deaf, Blind, Non-Speaking, and Combined experiences accurately', () => {
    expect(
      resolveExperienceFromPreferences({ ...DEFAULT_PREFERENCES, modes: ['DEAF'] })
    ).toBe('DEAF');
    expect(
      resolveExperienceFromPreferences({ ...DEFAULT_PREFERENCES, modes: ['BLIND'] })
    ).toBe('BLIND');
    expect(
      resolveExperienceFromPreferences({ ...DEFAULT_PREFERENCES, modes: ['NON_SPEAKING'] })
    ).toBe('NON_SPEAKING');
    expect(
      resolveExperienceFromPreferences({
        ...DEFAULT_PREFERENCES,
        modes: ['DEAF', 'NON_SPEAKING'],
      })
    ).toBe('COMBINED');
  });
});

describe('Global Accessibility Config & Dynamic Notification Engine', () => {
  it('generates distinct BLIND_PROFILE, DEAF_PROFILE, NON_SPEAKING_PROFILE, and COMBINED_PROFILE configs', () => {
    const blindCfg = buildAccessibilityConfig({
      ...DEFAULT_PREFERENCES,
      modes: ['BLIND'],
      voiceInstructions: true,
    });
    expect(blindCfg.profileKey).toBe('BLIND_PROFILE');
    expect(blindCfg.interfaceMode).toBe('audio-first');
    expect(blindCfg.voiceNavigation).toBe('enabled');
    expect(blindCfg.cameraAssistance).toBe('enabled');
    expect(blindCfg.spokenAlerts).toBe('enabled');
    expect(blindCfg.screenReaderSupport).toBe('enabled');
    expect(blindCfg.visualInstructions).toBe('simplified');
    expect(blindCfg.navigationPresentation).toBe('AUDIO_FIRST');
    expect(blindCfg.dashboardPriority[0]).toBe('Start Navigation');

    const deafCfg = buildAccessibilityConfig({
      ...DEFAULT_PREFERENCES,
      modes: ['DEAF'],
      voiceInstructions: false,
    });
    expect(deafCfg.profileKey).toBe('DEAF_PROFILE');
    expect(deafCfg.interfaceMode).toBe('visual-first');
    expect(deafCfg.visualAlerts).toBe('enabled');
    expect(deafCfg.vibrationAlerts).toBe('enabled');
    expect(deafCfg.speechToText).toBe('enabled');
    expect(deafCfg.visualNavigation).toBe('enabled');
    expect(deafCfg.speechInput).toBe('optional'); // Never assume Deaf cannot speak
    expect(deafCfg.dashboardPriority[0]).toBe('Interactive Map');

    const nsCfg = buildAccessibilityConfig({
      ...DEFAULT_PREFERENCES,
      modes: ['NON_SPEAKING'],
    });
    expect(nsCfg.profileKey).toBe('NON_SPEAKING_PROFILE');
    expect(nsCfg.interfaceMode).toBe('communication-first');
    expect(nsCfg.textToSpeech).toBe('enabled');
    expect(nsCfg.textCommunication).toBe('enabled');
    expect(nsCfg.pictureCommunication).toBe('enabled');
    expect(nsCfg.quickPhrases).toBe('enabled');
    expect(nsCfg.requireVoiceInput).toBe(false);
    expect(nsCfg.dashboardPriority[0]).toBe('Communication Board');

    const combinedCfg = buildAccessibilityConfig({
      ...DEFAULT_PREFERENCES,
      modes: ['DEAF', 'BLIND'],
    });
    expect(combinedCfg.profileKey).toBe('COMBINED_PROFILE');
    expect(combinedCfg.interfaceMode).toBe('combined');
    expect(combinedCfg.spokenAlerts).toBe('enabled');
    expect(combinedCfg.visualAlerts).toBe('enabled');
    expect(combinedCfg.vibrationAlerts).toBe('enabled');
  });

  it('adapts notification channels by profile and deduplicates repeated alerts', () => {
    const deafNotif = buildNotificationAlert(
      {
        title: 'Obstacle Ahead',
        message: 'Construction barrier detected.',
        priority: 'CRITICAL',
        category: 'OBSTACLE',
      },
      {
        ...DEFAULT_PREFERENCES,
        modes: ['DEAF'],
        voiceInstructions: false,
        alertSettings: {
          visualAlerts: true,
          vibrationAlerts: true,
          audioAlerts: false,
          flashBanner: true,
        },
      }
    );
    expect(deafNotif.channels).toContain('VISUAL');
    expect(deafNotif.channels).toContain('VIBRATION');
    expect(deafNotif.channels).not.toContain('SPEECH');
    expect(deafNotif.repeatCritical).toBe(true);

    const blindNotif = buildNotificationAlert(
      {
        title: 'Obstacle Ahead',
        message: 'Construction barrier detected.',
        priority: 'HIGH',
        category: 'OBSTACLE',
      },
      { ...DEFAULT_PREFERENCES, modes: ['BLIND'], voiceInstructions: true }
    );
    expect(blindNotif.channels).toContain('SPEECH');
    expect(blindNotif.channels).toContain('SCREEN_READER');

    const recentMap = new Map<string, number>();
    expect(shouldDeduplicateAlert(recentMap, 'OBSTACLE:car:LEFT', 'HIGH', 1000)).toBe(false);
    expect(shouldDeduplicateAlert(recentMap, 'OBSTACLE:car:LEFT', 'HIGH', 2000)).toBe(true);
    expect(shouldDeduplicateAlert(recentMap, 'OBSTACLE:car:LEFT', 'HIGH', 5000)).toBe(false);
  });

  it('switches mode defaults cleanly without stale flags', () => {
    const switchedToDeaf = buildModeSwitchPreferences(DEFAULT_PREFERENCES, ['DEAF']);
    expect(switchedToDeaf.modes).toEqual(['DEAF']);
    expect(switchedToDeaf.voiceInstructions).toBe(false);
    expect(switchedToDeaf.alertSettings?.flashBanner).toBe(true);
  });

  it('handles every two-profile and three-profile disability combination cleanly', () => {
    const blindPlusNs = buildAccessibilityConfig({
      ...DEFAULT_PREFERENCES,
      modes: ['BLIND', 'NON_SPEAKING'],
    });
    expect(blindPlusNs.profileKey).toBe('COMBINED_PROFILE');
    expect(blindPlusNs.voiceNavigation).toBe('enabled');
    expect(blindPlusNs.cameraAssistance).toBe('enabled');
    expect(blindPlusNs.textCommunication).toBe('enabled');
    expect(blindPlusNs.speechInput).toBe('optional');

    const deafPlusNs = buildAccessibilityConfig({
      ...DEFAULT_PREFERENCES,
      modes: ['DEAF', 'NON_SPEAKING'],
    });
    expect(deafPlusNs.profileKey).toBe('COMBINED_PROFILE');
    expect(deafPlusNs.visualAlerts).toBe('enabled');
    expect(deafPlusNs.speechToText).toBe('enabled');
    expect(deafPlusNs.textCommunication).toBe('enabled');
    expect(deafPlusNs.pictureCommunication).toBe('enabled');

    const allThree = buildAccessibilityConfig({
      ...DEFAULT_PREFERENCES,
      modes: ['DEAF', 'BLIND', 'NON_SPEAKING'],
    });
    expect(allThree.profileKey).toBe('COMBINED_PROFILE');
    expect(allThree.activeDisabilities).toEqual(['BLIND', 'DEAF', 'NON_SPEAKING']);
    expect(allThree.textCommunication).toBe('enabled');
    expect(allThree.visualAlerts).toBe('enabled');
    expect(allThree.spokenAlerts).toBe('enabled');
  });
});
