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
  coordinates: Array<[number, number]>;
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

export type NaviActionType =
  | 'navigateToPage'
  | 'setDestination'
  | 'setStartingLocation'
  | 'startNavigation'
  | 'openSettings'
  | 'updateAccessibilityProfile'
  | 'openCamera'
  | 'openSOS'
  | 'logout'
  | 'explainCurrentPage'
  | 'focusDestinationField'
  | 'none';

export type GeminiHealthCode =
  | 'READY'
  | 'MISSING_API_KEY'
  | 'INVALID_API_KEY'
  | 'MODEL_UNAVAILABLE'
  | 'QUOTA_EXCEEDED'
  | 'NETWORK_FAILURE'
  | 'AUTHENTICATION_FAILURE'
  | 'SERVER_ERROR';

export interface GeminiHealthStatus {
  configured: boolean;
  reachable: boolean;
  status: GeminiHealthCode;
  model: string;
  message: string;
  misconfiguredModelEnv?: boolean;
  checkedAt: string;
}

export interface NaviStructuredAction {
  type: NaviActionType;
  route: string | null;
  targetUrl: string | null;
  destination?: string | null;
  origin?: string | null;
  category?: string | null;
  modes?: AccessibilityMode[] | null;
  autoSearch?: boolean;
  requiresConfirmation: boolean;
  confirmationPrompt?: string | null;
}

export interface AssistantChatResponse {
  reply: string;
  intent:
    | 'NAVIGATE'
    | 'SEARCH_DESTINATION'
    | 'EXPLAIN_PAGE'
    | 'ACCESSIBILITY_HELP'
    | 'FIND_NEARBY'
    | 'ACTIVATE_VOICE_GUIDANCE'
    | 'ANSWER_QUESTION';
  action?: NaviStructuredAction;
  targetRoute: string | null;
  targetUrl: string | null;
  followUpSuggestions: string[];
  shouldSpeak: boolean;
  model: string;
}

export interface VisionAnalysisResult {
  description: string;
  observation: string;
  interpretationNote: string;
  safetyNotice: string;
  confidenceLevel: 'HIGH' | 'MEDIUM' | 'UNCERTAIN';
  shouldSpeak: boolean;
  model: string;
}

export interface PythonVisionStatus {
  configured: boolean;
  available: boolean;
  engine: string;
  opencvVersion?: string;
  mediapipeVersion?: string;
  models?: {
    objectDetectorReady: boolean;
    handLandmarkerReady: boolean;
  };
  message: string;
}

export type CameraGuidanceStatus =
  | 'OK'
  | 'BLOCKED'
  | 'TOO_DARK'
  | 'TOO_CLOSE'
  | 'POINTING_UP'
  | 'POINTING_DOWN'
  | 'TILTED_SIDEWAYS'
  | 'BLURRY';

export interface CameraGuidanceResult {
  status: CameraGuidanceStatus;
  isUsable: boolean;
  message: string | null;
  brightness: number;
  contrastStd: number;
  sharpness: number;
  edgeDensity?: number;
}

export interface PythonObstacleResponse {
  sessionId?: string;
  width: number;
  height: number;
  brightness: number;
  sharpness: number;
  lowQualityWarning: string | null;
  cameraGuidance?: CameraGuidanceResult;
  cameraStatus?: string;
  stabilization?: {
    status: string;
    shakeLevel: 'LOW' | 'MODERATE' | 'HIGH';
    shakeMagnitudePx: number;
    egoShiftPx: [number, number];
    egoRotationDeg: number;
    featureCount: number;
    inlierRatio: number;
    smoothedApplied: boolean;
  };
  corridorAnalysis?: {
    pathStatus: 'CLEAR' | 'CAUTION' | 'BLOCKED_WARNING' | 'BLOCKED_CRITICAL' | 'UNCERTAIN';
    corridorClear: boolean;
    freeCorridorSummary: string;
    regions: {
      leftCount: number;
      centerCount: number;
      rightCount: number;
    };
    suggestedShift: 'SLIGHTLY_LEFT' | 'SLIGHTLY_RIGHT' | null;
    stairsDetected?: boolean;
    roadEdgeDetected?: boolean;
    potholeRisk?: boolean;
  };
  voiceAlert?: {
    shouldSpeak: boolean;
    interrupt: boolean;
    priority: 'INFORMATIONAL' | 'CAUTION' | 'WARNING' | 'CRITICAL';
    message: string;
    hapticPattern: number[] | null;
    reason: string;
  };
  metrics?: {
    processingMs: number;
    avgProcessingMs: number;
    estimatedFps: number;
    recommendedCaptureWidth: number;
    frameNumber: number;
    activeTracks: number;
    droppedFrames: number;
  };
  detections: Array<{
    id: string;
    trackId?: string;
    label: string;
    confidence: number;
    bbox: [number, number, number, number];
    position: 'LEFT' | 'CENTER' | 'RIGHT';
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
    riskLevel?: 'INFORMATIONAL' | 'CAUTION' | 'WARNING' | 'CRITICAL';
    movementState?: string;
    distanceBand?: 'IMMEDIATE' | 'NEAR' | 'MID' | 'FAR' | 'UNKNOWN';
    inCorridor?: boolean;
    framesTracked?: number;
    alertMessage: string;
    source: 'PYTHON_MEDIAPIPE' | 'PYTHON_OPENCV_HAZARD';
  }>;
  processingMs: number;
  engine: string;
}

export interface PythonHandResponse {
  handDetected: boolean;
  landmarks: Array<{ x: number; y: number; z?: number }>;
  gesture: string;
  phrase: string;
  confidence: number;
  uncertain: boolean;
  details: string;
  expressionCue?: {
    faceDetected: boolean;
    cue: string;
    confidence: number;
    uncertain: boolean;
    disclaimer: string;
  };
  processingMs: number;
  engine: string;
}

export interface AdminDashboardStats {
  registeredUsers: number;
  totalReports: number;
  verifiedReports: number;
  unresolvedObstacles: number;
  totalFacilities: number;
  verifiedFacilities: number;
  mostReportedAreas: Array<{ area: string; count: number }>;
  facilityByCategory: Array<{ category: string; count: number }>;
  recentActivity: Array<{
    id: string;
    adminId: string;
    action: string;
    targetType: string;
    targetId: string;
    note: string | null;
    createdAt: string;
  }>;
}
