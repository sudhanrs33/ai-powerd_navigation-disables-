export type UserRole = 'USER' | 'ADMIN';

export type AccessibilityMode =
  | 'DEAF'
  | 'BLIND'
  | 'NON_SPEAKING'
  | 'OTHER'
  | 'VISUALLY_IMPAIRED'
  | 'WHEELCHAIR'
  | 'MOBILITY_ASSISTANCE'
  | 'STANDARD';

export type ExperienceMode = 'DEAF' | 'BLIND' | 'NON_SPEAKING' | 'COMBINED' | 'MOBILITY';

export type FacilityCategory =
  | 'WHEELCHAIR_ENTRANCE'
  | 'RAMP'
  | 'ELEVATOR'
  | 'ACCESSIBLE_RESTROOM'
  | 'PUBLIC_TOILET'
  | 'HOSPITAL'
  | 'PHARMACY'
  | 'BUS_STOP'
  | 'RAILWAY_STATION'
  | 'COLLEGE'
  | 'RESTAURANT'
  | 'EMERGENCY_SERVICE'
  | 'ACCESSIBLE_PARKING'
  | 'TRANSIT_STATION'
  | 'PEDESTRIAN_CROSSING';

export type VerificationStatus = 'PENDING' | 'VERIFIED' | 'RESOLVED' | 'REJECTED';

export type ReportCategory =
  | 'BLOCKED_PATHWAY'
  | 'BROKEN_RAMP'
  | 'MISSING_FACILITY'
  | 'CONSTRUCTION_BARRIER'
  | 'DAMAGED_FOOTPATH'
  | 'UNSAFE_CROSSING'
  | 'NON_FUNCTIONAL_ELEVATOR';

export interface HearingPreferences {
  level: 'COMPLETELY_DEAF' | 'HARD_OF_HEARING' | 'UNSPECIFIED';
  visualAlerts: boolean;
  vibrationAlerts: boolean;
  usesSignLanguage: boolean;
  speechToText: boolean;
  preferredLanguage: string;
}

export interface VisionPreferences {
  level: 'COMPLETELY_BLIND' | 'LOW_VISION' | 'UNSPECIFIED';
  voiceInstructions: boolean;
  screenReader: boolean;
  autoObstacleWarnings: boolean;
  vibrationAlerts: boolean;
  preferredLanguage: string;
}

export interface SpeechPreferences {
  hearsNormally: boolean | null;
  seesNormally: boolean | null;
  commMethod: 'TYPING' | 'PICTURES' | 'BOTH';
  typedToSpeech: boolean;
  quickCommButtons: boolean;
  preferredLanguage: string;
}

export interface CommunicationPreferences {
  speechRate: number;
  voiceName: string;
  storeTranscripts: boolean;
}

export interface AlertSettings {
  visualAlerts: boolean;
  vibrationAlerts: boolean;
  audioAlerts: boolean;
  flashBanner: boolean;
}

export interface AssistantPreferences {
  naviEnabled: boolean;
  wakeWordEnabled: boolean;
  wakePhrase: string;
  wakeSensitivity?: 'low' | 'normal' | 'high';
  voiceResponseEnabled?: boolean;
  voiceLanguage: string;
  speechSpeed: number;
  voiceName: string;
  cameraAssistanceEnabled: boolean;
  allowGeminiVision: boolean;
  gestureCommunicationEnabled: boolean;
  hapticAlerts: boolean;
  privacyConsentAccepted: boolean;
}

export interface UserPreferences {
  modes: AccessibilityMode[];
  voiceInstructions: boolean;
  highContrast: boolean;
  largeText: boolean;
  textSize?: 'normal' | 'large' | 'xlarge';
  reducedMotion: boolean;
  theme: 'light' | 'dark';
  preferredLanguage: string;
  alertVolume: number;
  avoidStairs: boolean;
  avoidSteepSlopes: boolean;
  preferRampsElevators: boolean;
  hearingPreferences?: HearingPreferences;
  visionPreferences?: VisionPreferences;
  speechPreferences?: SpeechPreferences;
  communicationPreferences?: CommunicationPreferences;
  alertSettings?: AlertSettings;
  assistantPreferences?: Partial<AssistantPreferences>;
  otherRequirementsNote?: string;
  activeExperience?: 'AUTO' | 'DEAF' | 'BLIND' | 'NON_SPEAKING' | 'COMBINED';
  onboardingStatus?: 'PENDING' | 'COMPLETED' | 'SKIPPED';
}

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  onboarded: boolean;
  createdAt: string;
  preferencesUpdatedAt?: string;
  preferences: UserPreferences;
}

export interface TrustedContact {
  id: string;
  userId: string;
  contactName: string;
  contactDetails: string;
  relationship: string;
  permissionSettings: {
    shareLocation: boolean;
    allowEmergencyAlerts: boolean;
  };
  createdAt: string;
}

export interface EmergencyEvent {
  id: string;
  userId: string;
  status: 'ACTIVE' | 'SENT' | 'CANCELLED';
  method: 'TEXT' | 'VOICE' | 'ONE_TAP';
  message: string;
  latitude: number | null;
  longitude: number | null;
  locationShared: boolean;
  contactsNotified: Array<{ contactName: string; contactDetails: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface SavedPhrase {
  id: string;
  userId: string;
  phrase: string;
  category: string;
  isQuickButton: boolean;
  createdAt: string;
}

export interface UserFeedback {
  id: string;
  userId: string | null;
  authorName: string;
  category: 'EXPERIENCE' | 'BUG' | 'ACCESSIBILITY' | 'SUGGESTION';
  message: string;
  rating: number;
  status: 'OPEN' | 'REVIEWED' | 'RESOLVED';
  adminNote: string | null;
  createdAt: string;
}

export interface SavedDestination {
  id: string;
  userId: string;
  label: string;
  address: string;
  latitude: number;
  longitude: number;
  category: string;
  createdAt: string;
}

export interface AccessibilityFacility {
  id: string;
  name: string;
  category: FacilityCategory;
  address: string;
  latitude: number;
  longitude: number;
  details: string;
  accessibilityStatus?: 'VERIFIED' | 'ESTIMATED' | 'UNKNOWN';
  accessibilitySummary?: string;
  verificationStatus: VerificationStatus;
  source: 'VERIFIED' | 'COMMUNITY' | 'OSM';
  reviews: Array<{
    id: string;
    authorName: string;
    rating: number;
    comment: string;
    createdAt: string;
  }>;
  submittedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReportPhoto {
  id: string;
  reportId: string;
  mimeType: string;
  dataUrl: string;
  createdAt: string;
}

export interface AccessibilityReport {
  id: string;
  userId: string | null;
  reporterName?: string;
  category: ReportCategory;
  description: string;
  latitude: number;
  longitude: number;
  address: string;
  verificationStatus: VerificationStatus;
  adminNote: string | null;
  photos: ReportPhoto[];
  createdAt: string;
  updatedAt: string;
}

export interface NavigationHistoryItem {
  id: string;
  userId: string;
  routeId: string | null;
  originLabel: string;
  destinationLabel: string;
  destinationLat: number;
  destinationLng: number;
  mode: AccessibilityMode;
  routeProfile: 'SAFEST' | 'FASTEST' | 'BALANCED';
  distanceMeters: number;
  durationSeconds: number;
  accessibilityScore: number;
  reroutedCount: number;
  completed: boolean;
  createdAt: string;
}

export interface ObstacleDetectionRecord {
  id: string;
  userId: string | null;
  label: string;
  confidence: number;
  position: 'LEFT' | 'CENTER' | 'RIGHT';
  source: 'TFJS_COCO_SSD' | 'SIMULATED_DEMO';
  latitude: number | null;
  longitude: number | null;
  snapshotNote: string | null;
  createdAt: string;
}

export interface AdminAuditLog {
  id: string;
  adminId: string;
  action: string;
  targetType: string;
  targetId: string;
  note: string | null;
  createdAt: string;
}

export type ProvenanceTag = 'VERIFIED_REPORT' | 'OSM_DATA' | 'ESTIMATED' | 'UNKNOWN';

export interface RouteFactorBreakdown {
  stairsCount: number | null;
  stairsSource: ProvenanceTag;
  rampsAvailable: number | null;
  rampsSource: ProvenanceTag;
  surfaceCondition: 'SMOOTH' | 'MODERATE' | 'ROUGH' | 'UNKNOWN';
  surfaceSource: ProvenanceTag;
  maxSlopePercent: number | null;
  slopeSource: ProvenanceTag;
  reportedObstaclesCount: number;
  obstaclesSource: ProvenanceTag;
  accessibleCrossingsCount: number | null;
  crossingsSource: ProvenanceTag;
}

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  latitude: number;
  longitude: number;
  maneuverType: string;
  accessibilityCue?: string;
}

export interface ScoredRouteOption {
  id: string;
  profile: 'SAFEST' | 'FASTEST' | 'BALANCED';
  title: string;
  distanceMeters: number;
  durationSeconds: number;
  accessibilityScore: number;
  coordinates: Array<[number, number]>; // [lat, lng]
  steps: RouteStep[];
  knownBarriers: Array<{
    id: string;
    category: string;
    description: string;
    latitude: number;
    longitude: number;
    verificationStatus: VerificationStatus;
    provenance: ProvenanceTag;
  }>;
  availableFacilities: Array<{
    id: string;
    name: string;
    category: FacilityCategory;
    latitude: number;
    longitude: number;
    verificationStatus: VerificationStatus;
  }>;
  factors: RouteFactorBreakdown;
  explanation: string;
  accessibilityVerification?: 'VERIFIED' | 'ESTIMATED' | 'UNKNOWN';
  accessibilityWarning?: string;
  dataSource: 'OSM_OSRM' | 'FALLBACK_ESTIMATE';
  isFallbackEstimate: boolean;
}

export interface GeocodeResult {
  label: string;
  name?: string;
  address?: string;
  lat: number;
  lng: number;
  type: string;
  source?: 'NOMINATIM_OSM' | 'PHOTON_OSM' | 'LOCAL_DIRECTORY';
  isApproximateSuggestion?: boolean;
}

export interface ReverseGeocodeResult {
  label: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  source: 'NOMINATIM_OSM' | 'COORDINATE_FALLBACK';
}
