import { AccessibilityMode, FacilityCategory, UserRole } from '../types/domain.js';
import { ServerAccessibilityConfig } from './accessibilityConfig.js';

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

export const ALLOWED_NAVI_ACTIONS: NaviActionType[] = [
  'navigateToPage',
  'setDestination',
  'setStartingLocation',
  'startNavigation',
  'openSettings',
  'updateAccessibilityProfile',
  'openCamera',
  'openSOS',
  'logout',
  'explainCurrentPage',
  'focusDestinationField',
  'none',
];

export const VALID_ACCESSIBILITY_MODES: AccessibilityMode[] = [
  'DEAF',
  'BLIND',
  'NON_SPEAKING',
  'OTHER',
  'VISUALLY_IMPAIRED',
  'WHEELCHAIR',
  'MOBILITY_ASSISTANCE',
  'STANDARD',
];

export interface AppPageSection {
  id: string;
  title: string;
  summary: string;
}

export interface AppPageDefinition {
  route: string;
  aliases: string[];
  title: string;
  requiresAuth: boolean;
  requiresAdmin?: boolean;
  description: string;
  howToUse: string[];
  controls: string[];
  sections: AppPageSection[];
}

export const VALID_FACILITY_CATEGORIES: FacilityCategory[] = [
  'HOSPITAL',
  'PHARMACY',
  'ACCESSIBLE_RESTROOM',
  'PUBLIC_TOILET',
  'BUS_STOP',
  'RAILWAY_STATION',
  'COLLEGE',
  'RESTAURANT',
  'EMERGENCY_SERVICE',
  'RAMP',
  'ELEVATOR',
  'WHEELCHAIR_ENTRANCE',
  'ACCESSIBLE_PARKING',
  'TRANSIT_STATION',
  'PEDESTRIAN_CROSSING',
];

export const PAGE_REGISTRY: AppPageDefinition[] = [
  {
    route: '/',
    aliases: ['home', 'landing', 'start'],
    title: 'Home',
    requiresAuth: false,
    description:
      'NAVIGUIDE AI welcome landing page introducing accessible navigation for Blind, Deaf, Non-Speaking, Wheelchair, and Mobility travelers.',
    howToUse: [
      'Review accessibility modes or select Sign In / Get Started to open your workspace.',
    ],
    controls: ['Sign In', 'Get Started', 'Theme Toggle'],
    sections: [
      { id: 'hero', title: 'Welcome Overview', summary: 'Introduces NAVIGUIDE AI accessibility navigation and sign-in entry.' },
    ],
  },
  {
    route: '/auth',
    aliases: ['login', 'log in', 'sign in', 'signin'],
    title: 'Sign In',
    requiresAuth: false,
    description: 'Sign in page to restore your saved accessibility profile and synced settings.',
    howToUse: ['Enter your registered email address and password, then choose Sign In.'],
    controls: ['Email Address (#auth-email)', 'Password (#auth-password)', 'Sign In button', 'Create Account tab'],
    sections: [
      { id: 'auth-form', title: 'Account Sign In Form', summary: 'Enter your email and password or switch to Create Account.' },
    ],
  },
  {
    route: '/register',
    aliases: ['create account', 'create a new account', 'new account', 'signup', 'sign up', 'register'],
    title: 'Create Account',
    requiresAuth: false,
    description:
      'Registration view where you create a NAVIGUIDE AI account and select initial accessibility profile(s).',
    howToUse: [
      'Enter your full name, select one or more accessibility profiles (or Standard Navigation), enter email and password, and tap Create Account.',
    ],
    controls: ['Full Name (#auth-fullname)', 'Accessibility Profile choices', 'Email Address', 'Password'],
    sections: [
      { id: 'auth-form', title: 'Create Account & Profile Picker', summary: 'Register an account and select initial accessibility profiles.' },
    ],
  },
  {
    route: '/dashboard',
    aliases: ['home dashboard', 'workspace', 'audio home', 'visual hub', 'comm board'],
    title: 'Dashboard',
    requiresAuth: true,
    description:
      'Your accessibility-tailored home hub: Audio Home for Blind mode, Visual Hub for Deaf mode, Comm Board for Non-Speaking mode, or Combined/Standard workspace.',
    howToUse: [
      'Search a destination directly, refresh your GPS location, review nearby accessible facilities, or jump to Live Navigation, Camera, and Emergency SOS.',
    ],
    controls: ['Destination Search (#dashboard-dest-search)', 'Refresh GPS', 'Quick Actions', 'Manage Preferences'],
    sections: [
      { id: 'dashboard-search', title: 'Location & Quick Destination Search', summary: 'Checks GPS status and searches a destination to plan routes.' },
      { id: 'dashboard-actions', title: 'Quick Actions & Accessibility Strip', summary: 'Shows your active accessibility profile and launches key tools.' },
    ],
  },
  {
    route: '/routes',
    aliases: ['route planner', 'routes', 'navigation', 'directions', 'search destination', 'plan route'],
    title: 'Accessible Route Planner',
    requiresAuth: false,
    description:
      'Search any city, street, hospital, college, landmark, or address worldwide, pick points on the map, and compare Safest, Balanced, and Fastest pedestrian routes.',
    howToUse: [
      '1. Set your Starting Location (#origin-input) using GPS, address search, or map click.',
      '2. Type your Destination (#dest-input) to view OpenStreetMap suggestions and pick the exact match.',
      '3. Tap Compare 3 Accessible Routes, inspect accessibility verification badges, and tap Start to begin Live Navigation.',
    ],
    controls: [
      'Starting Location input (#origin-input) & Use Current GPS button',
      'Destination input (#dest-input)',
      'Map pin picker',
      'Route Surface & Step-Free Filters',
      'Compare 3 Accessible Routes button',
    ],
    sections: [
      { id: 'route-origin', title: 'Starting Location', summary: 'Set your starting point using GPS, address autocomplete, or a map pin.' },
      { id: 'route-dest', title: 'Destination Search', summary: 'Enter any landmark, station, hospital, or street and select a verified match.' },
      { id: 'route-filters', title: 'Step-Free & Surface Filters', summary: 'Customize Avoid Stairs, Avoid Steep Slopes, and Prefer Ramps.' },
      { id: 'route-results', title: 'Route Comparison Cards', summary: 'Compare Safest, Balanced, and Fastest pedestrian paths with honest accessibility status.' },
    ],
  },
  {
    route: '/navigate',
    aliases: ['live navigation', 'turn by turn', 'start navigation', 'guidance'],
    title: 'Live Navigation',
    requiresAuth: false,
    description:
      'Active turn-by-turn navigation screen showing distance remaining, estimated arrival time (ETA), live GPS tracking, automatic off-route recalculation, and obstacle rerouting.',
    howToUse: [
      'Start by selecting a route from the Route Planner.',
      'Use Pause/Resume, Next Step, or Repeat during guidance.',
      'Enable Live GPS Watch for off-route detection and tap Obstacle Ahead — Reroute if a pathway is blocked.',
    ],
    controls: ['Repeat', 'Pause/Resume', 'Next Step / Finish', 'Stop', 'Enable Live GPS Watch', 'Obstacle Ahead — Reroute'],
    sections: [
      { id: 'nav-card', title: 'Active Step & ETA Card', summary: 'Shows the current turn instruction, remaining distance, and estimated arrival time.' },
      { id: 'nav-controls', title: 'GPS Watch, Camera & Reroute Controls', summary: 'Toggle live GPS off-route tracking or report a barrier to recalculate.' },
      { id: 'nav-steps', title: 'Full Step-by-Step List', summary: 'Lists every upcoming pedestrian step along the selected route.' },
    ],
  },
  {
    route: '/vision',
    aliases: ['camera', 'ai vision', 'vision assistant', 'obstacle camera', 'scan surroundings'],
    title: 'AI Vision Assistant',
    requiresAuth: false,
    description:
      'On-device TensorFlow.js camera obstacle detector with left/center/right position warnings and spoken or visual alerts.',
    howToUse: [
      'Tap Start Camera (grant camera permission when prompted), then tap Scan Surroundings or Auto-Scan Loop to detect obstacles locally.',
    ],
    controls: ['Start Camera', 'Stop Camera', 'Scan Surroundings', 'Auto-Scan Loop', 'Voice Alerts toggle'],
    sections: [
      { id: 'vision-viewport', title: 'Camera Viewport & Controls', summary: 'Start the on-device AI obstacle detector and run manual or continuous scans.' },
      { id: 'vision-detections', title: 'Live Detections & History', summary: 'Displays detected obstacles with frame position and confidence.' },
    ],
  },
  {
    route: '/facilities',
    aliases: [
      'nearby places',
      'nearby',
      'hospitals',
      'restrooms',
      'pharmacies',
      'facilities',
      'accessible places',
    ],
    title: 'Nearby Accessible Places & Facilities',
    requiresAuth: false,
    description:
      'Find nearby hospitals, pharmacies, public and accessible toilets, bus stops, railway stations, colleges, restaurants, emergency services, ramps, and elevators using OpenStreetMap Overpass.',
    howToUse: [
      'Enter an area or tap Use My GPS, pick a category filter, tap Find Nearby Places, and select Route on any result.',
    ],
    controls: ['Area search (#facilities-area-search)', 'Use My GPS', 'Category filter pills', 'Find Nearby Places', 'Route button'],
    sections: [
      { id: 'facilities-search', title: 'Area & Category Filter', summary: 'Choose your search city or GPS coordinates and filter by place category.' },
      { id: 'facilities-list', title: 'Nearby Results & Accessibility Tags', summary: 'Shows place names, addresses, distance, and verified or unknown accessibility status.' },
    ],
  },
  {
    route: '/sign-language',
    aliases: ['sign language', 'signs', 'deaf guide', 'speech to text', 'communication assistance', 'camera communication', 'gesture communication'],
    title: 'Camera Communication & Sign Assistant',
    requiresAuth: false,
    description:
      'Camera Communication Assistant using MediaPipe 21-point hand landmarks for 7 supported gestures, editable text-to-speech, quick phrases, and illustrated signs.',
    howToUse: ['Press Start Camera to recognize supported gestures, edit and speak phrases aloud, or tap Quick Communication Phrases.'],
    controls: ['Start Camera', 'Stop Camera', 'Speak Result', 'Show as Text', 'Describe Action', 'Category filters'],
    sections: [
      { id: 'signs-grid', title: 'Camera Communication Assistant & Sign Cards', summary: 'Detect supported hand gestures, speak editable phrases, or browse visual sign cards.' },
    ],
  },
  {
    route: '/emergency',
    aliases: ['sos', 'emergency', 'help me', 'trusted contacts', 'emergency assistance'],
    title: 'Emergency SOS',
    requiresAuth: true,
    description:
      'High-priority emergency assistance page to manage trusted contacts, compose or speak an emergency message, optionally attach consented GPS location, and open communication cards.',
    howToUse: [
      'Add trusted contacts, review the emergency message and GPS sharing toggle, and press Trigger Emergency SOS (with cancel countdown).',
    ],
    controls: ['Trigger Emergency SOS', 'Trusted Contacts form', 'GPS Consent toggle', 'Emergency Card'],
    sections: [
      { id: 'sos-trigger', title: 'Emergency Alert Composer', summary: 'Prepare your SOS message, optional location consent, and trigger/cancel countdown.' },
      { id: 'sos-contacts', title: 'Trusted Contacts Directory', summary: 'Manage emergency contacts authorized for alerts.' },
    ],
  },
  {
    route: '/reports',
    aliases: ['reports', 'report barrier', 'community reports', 'obstacles'],
    title: 'Community Barrier Reports',
    requiresAuth: true,
    description:
      'Report broken ramps, blocked sidewalks, unsafe crossings, or non-functional elevators so routing scores avoid active hazards.',
    howToUse: ['Choose obstacle category, set location, describe the barrier, and submit (queues offline automatically if needed).'],
    controls: ['Obstacle Category', 'Description', 'GPS / Map Location', 'Photo upload', 'Submit Report'],
    sections: [
      { id: 'reports-form', title: 'Report Accessibility Barrier', summary: 'Log a sidewalk hazard, broken ramp, or blocked crossing with optional photo.' },
    ],
  },
  {
    route: '/history',
    aliases: ['history', 'navigation history', 'past trips', 'saved places'],
    title: 'Navigation History & Saved Places',
    requiresAuth: true,
    description: 'Review completed accessible trips and launch quick routes to saved destinations.',
    howToUse: ['Review past trip metrics or save a frequent address for one-tap route planning.'],
    controls: ['Recent Trips list', 'Saved Destinations form'],
    sections: [
      { id: 'history-trips', title: 'Recent Trips & Saved Places', summary: 'Inspect trip distance, scores, and launch saved routes quickly.' },
    ],
  },
  {
    route: '/settings',
    aliases: [
      'settings',
      'profile',
      'accessibility preferences',
      'preferences',
      'voice settings',
      'change accessibility preference',
      'help',
    ],
    title: 'Profile & Accessibility Settings',
    requiresAuth: false,
    description:
      'Manage your account profile, edit accessibility mode(s), configure voice speed, high contrast, text size, vibration, permissions, and password.',
    howToUse: [
      'Under Accessibility Preferences, tap Edit Preferences to change your accessibility profile(s), then tap Save Changes.',
      'Adjust contrast, text size, audio/visual/vibration alerts, and save.',
    ],
    controls: ['Edit Preferences', 'Save Changes / Cancel', 'Interface toggles', 'Privacy & Permissions', 'Change Password'],
    sections: [
      { id: 'settings-account', title: 'Account Info', summary: 'Manage display name and view account sync details.' },
      { id: 'settings-profiles', title: 'Accessibility Preferences', summary: 'Tap Edit Preferences to choose Deaf, Blind, Non-Speaking, Wheelchair, or Mobility profiles.' },
      { id: 'settings-interface', title: 'Interface & Alert Toggles', summary: 'Customize contrast, text size, reduced motion, speech speed, and vibration.' },
      { id: 'settings-navi', title: 'NAVI Voice Assistant & Camera AI', summary: 'Configure "Hey NAVI" wake-word detection, language, speech speed, voice selection, Test Voice, and Gemini Vision consent.' },
      { id: 'settings-privacy', title: 'Privacy & Permissions', summary: 'Review camera, microphone, and GPS permissions and clear local cache or history.' },
    ],
  },
  {
    route: '/onboarding',
    aliases: ['onboarding', 'setup wizard'],
    title: 'Accessibility Onboarding',
    requiresAuth: true,
    description: 'Guided accessibility preference setup flow.',
    howToUse: ['Select one or more accessibility profiles or Skip for now, fine-tune alerts, and save.'],
    controls: ['Profile cards', 'Continue', 'Skip for now'],
    sections: [
      { id: 'onboarding-wizard', title: 'Guided Accessibility Setup', summary: 'Pick primary accessibility modes and fine-tune preferences.' },
    ],
  },
  {
    route: '/admin',
    aliases: ['admin', 'moderation', 'admin dashboard'],
    title: 'Admin Dashboard',
    requiresAuth: true,
    requiresAdmin: true,
    description: 'Administrator-only moderation queue for reports, facilities, user roles, and feedback.',
    howToUse: ['Review pending barrier reports, facilities, and feedback submissions.'],
    controls: ['Reports tab', 'Facilities tab', 'Users tab', 'Feedback tab'],
    sections: [
      { id: 'admin-console', title: 'Moderation Console', summary: 'Moderate reports, facilities, user roles, and feedback.' },
    ],
  },
];

export function normalizeRoutePath(rawPath: string): string {
  const clean = rawPath.trim().split('?')[0].split('#')[0] || '/';
  if (clean === '/login') return '/auth';
  return clean;
}

export function findPageByRoute(rawPath: string): AppPageDefinition | null {
  const normalized = normalizeRoutePath(rawPath);
  return PAGE_REGISTRY.find((p) => p.route === normalized) ?? null;
}

export function sanitizeRouteQueryParam(
  route: string,
  queryParam: string | null | undefined
): string | null {
  if (!queryParam) return null;
  const trimmed = queryParam.trim().slice(0, 140);
  if (!trimmed) return null;
  if (/javascript:|data:|<|>|script/i.test(trimmed)) return null;

  if (route === '/facilities') {
    const upper = trimmed.toUpperCase().replace(/\s+/g, '_');
    const matched = VALID_FACILITY_CATEGORIES.find((c) => c === upper);
    if (matched) return `category=${encodeURIComponent(matched)}`;
    if (/hospital|clinic|medical/i.test(trimmed)) return 'category=HOSPITAL';
    if (/pharmacy|medicine|chemist/i.test(trimmed)) return 'category=PHARMACY';
    if (/accessible.*(toilet|restroom|bathroom)/i.test(trimmed)) {
      return 'category=ACCESSIBLE_RESTROOM';
    }
    if (/toilet|restroom|bathroom/i.test(trimmed)) return 'category=PUBLIC_TOILET';
    if (/bus/i.test(trimmed)) return 'category=BUS_STOP';
    if (/rail|train|metro/i.test(trimmed)) return 'category=RAILWAY_STATION';
    if (/college|university/i.test(trimmed)) return 'category=COLLEGE';
    if (/restaurant|food|cafe/i.test(trimmed)) return 'category=RESTAURANT';
    if (/emergency|police|fire/i.test(trimmed)) return 'category=EMERGENCY_SERVICE';
    return null;
  }

  if (route === '/routes') {
    return `q=${encodeURIComponent(trimmed)}`;
  }

  return null;
}

export function validateAssistantRouteDecision(params: {
  targetRoute: string | null | undefined;
  queryParam?: string | null;
  isAuthenticated: boolean;
  userRole: UserRole;
}): {
  allowed: boolean;
  finalRoute: string | null;
  finalUrl: string | null;
  blockedReason?: string;
} {
  if (!params.targetRoute) {
    return { allowed: false, finalRoute: null, finalUrl: null };
  }

  const page = findPageByRoute(params.targetRoute);
  if (!page) {
    return {
      allowed: false,
      finalRoute: null,
      finalUrl: null,
      blockedReason: `Route "${params.targetRoute}" is not a registered NAVIGUIDE AI page.`,
    };
  }

  if (page.requiresAuth && !params.isAuthenticated) {
    return {
      allowed: false,
      finalRoute: '/auth',
      finalUrl: '/auth',
      blockedReason: `${page.title} requires an authenticated session. Please sign in first.`,
    };
  }

  if (page.requiresAdmin && params.userRole !== 'ADMIN') {
    return {
      allowed: false,
      finalRoute: null,
      finalUrl: null,
      blockedReason: 'Admin Dashboard requires administrator privileges.',
    };
  }

  const trimmedQuery = (params.queryParam ?? '').trim().toLowerCase();
  if (page.route === '/auth' && trimmedQuery.includes('tab=register')) {
    return {
      allowed: true,
      finalRoute: '/register',
      finalUrl: '/register',
    };
  }

  const qs = sanitizeRouteQueryParam(page.route, params.queryParam);
  const baseRoute = page.route === '/login' ? '/auth' : page.route;
  const finalQs =
    page.route === '/register' || page.route === '/login' || page.route === '/auth'
      ? null
      : qs;

  const finalUrl = finalQs ? `${baseRoute}?${finalQs}` : baseRoute;
  return {
    allowed: true,
    finalRoute: page.route,
    finalUrl,
  };
}

export function validateAccessibilityModesPayload(
  rawModes: string[] | null | undefined
): AccessibilityMode[] | null {
  if (!Array.isArray(rawModes) || rawModes.length === 0) return null;
  const valid = rawModes
    .map((m) => m.trim().toUpperCase())
    .filter((m): m is AccessibilityMode =>
      VALID_ACCESSIBILITY_MODES.includes(m as AccessibilityMode)
    );
  return valid.length > 0 ? [...new Set(valid)] : null;
}

export function buildPageContextSummary(
  currentPath: string,
  config: ServerAccessibilityConfig,
  userRole: UserRole,
  isAuthenticated = true
): string {
  const page = findPageByRoute(currentPath);
  const availablePages = PAGE_REGISTRY.filter((p) => {
    if (p.requiresAdmin && userRole !== 'ADMIN') return false;
    if (p.requiresAuth && !isAuthenticated) return false;
    if (
      p.route === '/sign-language' &&
      !config.activeDisabilities.includes('DEAF') &&
      !config.activeDisabilities.includes('NON_SPEAKING') &&
      config.profileKey !== 'STANDARD_PROFILE'
    ) {
      return false;
    }
    return true;
  });

  const unavailableHints: string[] = [];
  if (config.capabilities.spokenAlerts === 'disabled') {
    unavailableHints.push(
      'Audio-only instructions and spoken alerts are OFF in this user profile (prioritize visual cues and written instructions).'
    );
  }
  if (config.activeDisabilities.includes('NON_SPEAKING')) {
    unavailableHints.push(
      'User has Non-Speaking profile: NEVER require microphone voice input; prioritize typed commands, quick suggestion buttons, text-to-speech, and communication cards.'
    );
  }
  if (config.activeDisabilities.includes('BLIND')) {
    unavailableHints.push(
      'User has Blind / Low-Vision profile: give concise, screen-reader-friendly spoken instructions, describe controls by exact label without relying on map visuals, and highlight voice & AI camera warnings.'
    );
  }
  if (config.activeDisabilities.includes('DEAF')) {
    unavailableHints.push(
      'User has Deaf / Hard-of-Hearing profile: give clear visual text steps, mention visual banners/vibration/captions/Sign Language Guide, and NEVER rely on sound-only cues.'
    );
  }

  const pageText = page
    ? [
        `Current Page: ${page.title} (${page.route})`,
        `Purpose: ${page.description}`,
        `Actual Controls on This Page: ${page.controls.join(', ')}`,
        `Sections: ${page.sections.map((s) => `${s.title} (${s.summary})`).join(' | ')}`,
        `How to use: ${page.howToUse.join(' ')}`,
      ].join('\n')
    : `Current Path: ${currentPath}`;

  return [
    pageText,
    `User Accessibility Profile: ${config.summaryLabel} (interface: ${config.interfaceMode})`,
    ...unavailableHints,
    `Allowed Pages for this user: ${availablePages
      .map((p) => `${p.route} (${p.title})`)
      .join(', ')}`,
  ].join('\n\n');
}
