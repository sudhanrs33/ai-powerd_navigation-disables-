import type { NaviStructuredAction, UserRole } from '../types';

export interface ClientPageSection {
  id: string;
  title: string;
  summary: string;
}

export interface ClientPageInfo {
  route: string;
  title: string;
  requiresAuth: boolean;
  requiresAdmin?: boolean;
  summary: string;
  steps: string[];
  sections: ClientPageSection[];
}

export const CLIENT_PAGE_REGISTRY: ClientPageInfo[] = [
  {
    route: '/',
    title: 'Home',
    requiresAuth: false,
    summary: 'Welcome landing page introducing NAVIGUIDE AI accessibility modes and sign-in entry.',
    steps: ['Tap Sign In or Get Started to create or restore your accessible account.'],
    sections: [
      {
        id: 'hero',
        title: 'Welcome Overview',
        summary: 'Introduces NAVIGUIDE AI accessibility navigation and sign-in entry.',
      },
    ],
  },
  {
    route: '/auth',
    title: 'Sign In',
    requiresAuth: false,
    summary: 'Sign in with your email and password to restore your saved accessibility preferences.',
    steps: ['Enter your email address and password, then click Sign In.'],
    sections: [
      {
        id: 'auth-form',
        title: 'Account Sign In Form',
        summary: 'Enter your email and password or switch to Create Account.',
      },
    ],
  },
  {
    route: '/login',
    title: 'Sign In',
    requiresAuth: false,
    summary: 'Sign in to restore your saved accessibility preferences.',
    steps: ['Enter your email address and password, then click Sign In.'],
    sections: [
      {
        id: 'auth-form',
        title: 'Account Sign In Form',
        summary: 'Enter your email and password or switch to Create Account.',
      },
    ],
  },
  {
    route: '/register',
    title: 'Create Account',
    requiresAuth: false,
    summary: 'Create a new account and select your initial accessibility profile(s).',
    steps: [
      'Enter your full name, pick one or more accessibility profiles (or Standard), add email and password, and submit.',
    ],
    sections: [
      {
        id: 'auth-form',
        title: 'Create Account & Profile Picker',
        summary: 'Register an account and select initial accessibility profiles.',
      },
    ],
  },
  {
    route: '/onboarding',
    title: 'Accessibility Onboarding',
    requiresAuth: true,
    summary: 'Step-by-step detailed accessibility configuration wizard.',
    steps: ['Choose your primary profiles, customize alerts, and save to open your dashboard.'],
    sections: [
      {
        id: 'onboarding-wizard',
        title: 'Guided Accessibility Setup',
        summary: 'Pick primary accessibility modes and fine-tune preferences.',
      },
    ],
  },
  {
    route: '/dashboard',
    title: 'Dashboard',
    requiresAuth: true,
    summary: 'Your profile-adaptive home workspace with quick navigation, alerts, and nearby places.',
    steps: ['Search any destination, refresh GPS, or choose an accessible action card.'],
    sections: [
      {
        id: 'dashboard-search',
        title: 'Location & Quick Destination Search',
        summary: 'Checks GPS status and searches a destination to plan routes.',
      },
      {
        id: 'dashboard-actions',
        title: 'Quick Actions & Accessibility Strip',
        summary: 'Shows your active accessibility profile and launches key tools.',
      },
    ],
  },
  {
    route: '/routes',
    title: 'Accessible Route Planner',
    requiresAuth: false,
    summary:
      'Search any location worldwide using OpenStreetMap autocomplete or map pin selection, and compare Safest, Balanced, and Fastest pedestrian routes.',
    steps: [
      'Set your Starting Location using GPS, text search, or map click.',
      'Type your Destination and pick a verified OpenStreetMap suggestion.',
      'Tap Compare 3 Accessible Routes, inspect accessibility status, and start navigation.',
    ],
    sections: [
      {
        id: 'route-origin',
        title: 'Starting Location',
        summary: 'Set your starting point using GPS, address autocomplete, or a map pin.',
      },
      {
        id: 'route-dest',
        title: 'Destination Search',
        summary: 'Enter any landmark, station, hospital, or street and select a verified match.',
      },
      {
        id: 'route-filters',
        title: 'Step-Free & Surface Filters',
        summary: 'Customize Avoid Stairs, Avoid Steep Slopes, and Prefer Ramps.',
      },
      {
        id: 'route-results',
        title: 'Route Comparison Cards',
        summary: 'Compare Safest, Balanced, and Fastest pedestrian paths with honest accessibility status.',
      },
    ],
  },
  {
    route: '/navigate',
    title: 'Live Navigation',
    requiresAuth: false,
    summary:
      'Turn-by-turn guidance with remaining distance, ETA, live GPS tracking, off-route recalculation, and obstacle rerouting.',
    steps: [
      'Follow the current step banner, enable Live GPS Watch for off-route detection, or use Obstacle Ahead — Reroute.',
    ],
    sections: [
      {
        id: 'nav-card',
        title: 'Active Step & ETA Card',
        summary: 'Shows the current turn instruction, remaining distance, and estimated arrival time.',
      },
      {
        id: 'nav-controls',
        title: 'GPS Watch, Camera & Reroute Controls',
        summary: 'Toggle live GPS off-route tracking or report a barrier to recalculate.',
      },
      {
        id: 'nav-steps',
        title: 'Full Step-by-Step List',
        summary: 'Lists every upcoming pedestrian step along the selected route.',
      },
    ],
  },
  {
    route: '/vision',
    title: 'AI Vision Assistant',
    requiresAuth: false,
    summary:
      'On-device TensorFlow.js camera obstacle scanner with left/center/right cues and spoken or visual warnings.',
    steps: ['Press Start Camera to scan surroundings locally; frames stay in your browser.'],
    sections: [
      {
        id: 'vision-viewport',
        title: 'Camera Viewport & Controls',
        summary: 'Start the on-device AI obstacle detector and run manual or continuous scans.',
      },
      {
        id: 'vision-detections',
        title: 'Live Detections & History',
        summary: 'Displays detected obstacles with frame position and confidence.',
      },
    ],
  },
  {
    route: '/facilities',
    title: 'Nearby Accessible Places',
    requiresAuth: false,
    summary:
      'Find nearby hospitals, pharmacies, public and accessible toilets, bus stops, railways, colleges, and restaurants with honest accessibility tags.',
    steps: [
      'Select a category filter, confirm your GPS or manual area, tap Find Nearby Places, and choose Route to navigate.',
    ],
    sections: [
      {
        id: 'facilities-search',
        title: 'Area & Category Filter',
        summary: 'Choose your search city or GPS coordinates and filter by place category.',
      },
      {
        id: 'facilities-list',
        title: 'Nearby Results & Accessibility Tags',
        summary: 'Shows place names, addresses, distance, and verified or unknown accessibility status.',
      },
    ],
  },
  {
    route: '/sign-language',
    title: 'Camera Communication & Sign Assistant',
    requiresAuth: false,
    summary: 'Camera Communication Assistant for supported hand gestures, editable text-to-speech, quick phrases, and sign cards.',
    steps: ['Start Camera to recognize supported gestures, edit and speak phrases aloud, or tap quick communication cards.'],
    sections: [
      {
        id: 'signs-grid',
        title: 'Camera Communication Assistant & Sign Cards',
        summary: 'Detect supported hand gestures with confirmation before speaking, or use quick phrases and sign cards.',
      },
    ],
  },
  {
    route: '/emergency',
    title: 'Emergency SOS',
    requiresAuth: true,
    summary:
      'Manage trusted contacts, prepare emergency messages with optional GPS location, and trigger SOS alerts with cancel countdown.',
    steps: ['Configure trusted contacts, verify GPS consent, and trigger Emergency SOS when needed.'],
    sections: [
      {
        id: 'sos-trigger',
        title: 'Emergency Alert Composer',
        summary: 'Prepare your SOS message, optional location consent, and trigger/cancel countdown.',
      },
      {
        id: 'sos-contacts',
        title: 'Trusted Contacts Directory',
        summary: 'Manage emergency contacts authorized for alerts.',
      },
    ],
  },
  {
    route: '/reports',
    title: 'Community Barrier Reports',
    requiresAuth: true,
    summary: 'Report sidewalk barriers, broken ramps, and unsafe crossings to warn travelers.',
    steps: ['Select category, set location, describe the barrier, and submit.'],
    sections: [
      {
        id: 'reports-form',
        title: 'Report Accessibility Barrier',
        summary: 'Log a sidewalk hazard, broken ramp, or blocked crossing with optional photo.',
      },
    ],
  },
  {
    route: '/history',
    title: 'Navigation History',
    requiresAuth: true,
    summary: 'Review past completed trips and launch quick routes to saved destinations.',
    steps: ['Click any saved destination to open Route Planner prefilled with that place.'],
    sections: [
      {
        id: 'history-trips',
        title: 'Recent Trips & Saved Places',
        summary: 'Inspect trip distance, scores, and launch saved routes quickly.',
      },
    ],
  },
  {
    route: '/settings',
    title: 'Profile & Settings',
    requiresAuth: false,
    summary:
      'Edit accessibility profiles, visual/audio/vibration alert settings, contrast, text size, permissions, and password.',
    steps: [
      'Tap Edit Preferences under Accessibility Preferences to switch profiles, then Save Changes.',
    ],
    sections: [
      {
        id: 'settings-account',
        title: 'Account Info',
        summary: 'Manage display name and view account sync details.',
      },
      {
        id: 'settings-profiles',
        title: 'Accessibility Preferences',
        summary: 'Tap Edit Preferences to choose Deaf, Blind, Non-Speaking, Wheelchair, or Mobility profiles.',
      },
      {
        id: 'settings-interface',
        title: 'Interface & Alert Toggles',
        summary: 'Customize contrast, text size, reduced motion, speech speed, and vibration.',
      },
      {
        id: 'settings-navi',
        title: 'NAVI Voice Assistant & Camera AI',
        summary: 'Toggle NAVI, "Hey NAVI" wake-word, voice language, speed, voice selection, Test Voice, and Gemini Vision consent.',
      },
      {
        id: 'settings-privacy',
        title: 'Privacy & Permissions',
        summary: 'Review camera, microphone, and GPS permissions and clear local cache or history.',
      },
    ],
  },
  {
    route: '/admin',
    title: 'Admin Dashboard',
    requiresAuth: true,
    requiresAdmin: true,
    summary: 'Administrator moderation console for reports, facilities, users, and feedback.',
    steps: ['Switch tabs to moderate submitted barrier reports, facilities, and user roles.'],
    sections: [
      {
        id: 'admin-panel',
        title: 'Moderation Tabs',
        summary: 'Review pending barrier reports, facilities, and community feedback.',
      },
    ],
  },
];

export function normalizeClientPath(path: string): string {
  return path.trim().split('?')[0].split('#')[0] || '/';
}

export function getPageInfo(path: string): ClientPageInfo | null {
  if (/tab=register/i.test(path)) {
    return CLIENT_PAGE_REGISTRY.find((p) => p.route === '/register') ?? null;
  }
  const clean = normalizeClientPath(path);
  return CLIENT_PAGE_REGISTRY.find((p) => p.route === clean) ?? null;
}

export function validateClientRouteTarget(
  rawUrl: string | null | undefined,
  auth: { isAuthenticated: boolean; role?: UserRole | null }
): { valid: boolean; navigateTo: string | null; reason?: string } {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, navigateTo: null };
  }
  const trimmed = rawUrl.trim();
  // Strictly allow only relative registered paths (no external origins or javascript:)
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return {
      valid: false,
      navigateTo: null,
      reason: 'Blocked unsafe or external navigation target.',
    };
  }
  const [pathname, query = ''] = trimmed.split('?');
  if (/tab=register/i.test(query) && normalizeClientPath(pathname) === '/auth') {
    return { valid: true, navigateTo: '/register' };
  }
  const page = getPageInfo(pathname);
  if (!page) {
    return {
      valid: false,
      navigateTo: null,
      reason: `Page "${pathname}" does not exist in NAVIGUIDE AI.`,
    };
  }
  if (page.requiresAuth && !auth.isAuthenticated) {
    return {
      valid: false,
      navigateTo: '/auth',
      reason: `${page.title} requires signing in first.`,
    };
  }
  if (page.requiresAdmin && auth.role !== 'ADMIN') {
    return {
      valid: false,
      navigateTo: null,
      reason: 'Administrator access is required for Admin Dashboard.',
    };
  }
  if (page.route === '/register') {
    return { valid: true, navigateTo: '/register' };
  }
  if (page.route === '/login') {
    return { valid: true, navigateTo: '/auth' };
  }
  return {
    valid: true,
    navigateTo: query ? `${page.route}?${query}` : page.route,
  };
}

/**
 * Deterministic safe local command matcher used ONLY when the user is signed out
 * or when Gemini AI is unavailable/unconfigured. Never executes arbitrary routes.
 */
export function resolveSafeOfflineAssistantCommand(
  rawInput: string,
  currentPath: string,
  auth: { isAuthenticated: boolean; role?: UserRole | null }
): {
  reply: string;
  targetUrl: string | null;
  requiresSignIn?: boolean;
  action?: Partial<NaviStructuredAction>;
} {
  const trimmed = rawInput.trim();
  const text = trimmed.toLowerCase();
  const page = getPageInfo(currentPath);

  if (
    text.includes('what is this page') ||
    text.includes('explain this page') ||
    text.includes('explain current page') ||
    text.includes('walk me through') ||
    text.includes('what does this page')
  ) {
    if (page) {
      return {
        reply: `You are on ${page.title}. ${page.summary} Steps: ${page.steps.join(' ')}`,
        targetUrl: null,
        action: { type: 'explainCurrentPage' },
      };
    }
    return {
      reply: 'You are using NAVIGUIDE AI. Ask to open Dashboard, Routes, Nearby Places, Camera, Emergency SOS, or Settings.',
      targetUrl: null,
      action: { type: 'explainCurrentPage' },
    };
  }

  if (text.includes('how do i use') || text === 'help' || text.startsWith('help me')) {
    if (page) {
      return {
        reply: `How to use ${page.title}: ${page.steps.join(' ')}`,
        targetUrl: null,
        action: { type: 'explainCurrentPage' },
      };
    }
  }

  if (auth.isAuthenticated && /\b(log out|logout|sign out)\b/i.test(trimmed)) {
    return {
      reply: 'Are you sure you want to sign out of NAVIGUIDE AI? Confirm below to sign out.',
      targetUrl: null,
      action: {
        type: 'logout',
        requiresConfirmation: true,
        confirmationPrompt: 'Confirm signing out of NAVIGUIDE AI?',
      },
    };
  }

  if (/\b(focus destination|destination box|destination field|where do i type)\b/i.test(trimmed)) {
    return {
      reply: 'Opening Route Planner and focusing the Destination field.',
      targetUrl: '/routes',
      action: {
        type: 'focusDestinationField',
        route: '/routes',
        targetUrl: '/routes',
      },
    };
  }

  const startLocMatch = trimmed.match(
    /(?:set|change|use)\s+(?:my\s+)?(?:starting location|start point|origin)\s+(?:to\s+)?(.+)/i
  );
  if (startLocMatch && startLocMatch[1].trim().length >= 2) {
    const origin = startLocMatch[1].trim().replace(/[.!?]+$/, '');
    const normalizedOrigin = /\b(gps|current location|my location)\b/i.test(origin) ? 'CURRENT_GPS' : origin;
    return {
      reply:
        normalizedOrigin === 'CURRENT_GPS'
          ? 'Opening Route Planner to use your current GPS as Starting Location.'
          : `Opening Route Planner and setting your Starting Location to ${origin}.`,
      targetUrl: '/routes',
      action: {
        type: 'setStartingLocation',
        route: '/routes',
        targetUrl: '/routes',
        origin: normalizedOrigin,
      },
    };
  }

  const destMatch = trimmed.match(
    /(?:take me to|go to|navigate to|find route to|route to|directions to|set destination to|search destination)\s+(.+)/i
  );
  if (
    destMatch &&
    destMatch[1].trim().length >= 2 &&
    !/^(home|login|sign in|register|create account|create a new account|dashboard|navigation|routes|route planner|settings|preferences|camera|vision|emergency|sos|facilities|nearby|reports|history|sign language|camera communication|admin)$/i.test(
      destMatch[1].trim()
    )
  ) {
    const destination = destMatch[1].trim().replace(/[.!?]+$/, '');
    const autoStart = /\bstart navigation\b/i.test(trimmed);
    return {
      reply: `Opening Route Planner and filling "${destination}" into your Destination field.`,
      targetUrl: '/routes',
      action: {
        type: 'setDestination',
        route: '/routes',
        targetUrl: '/routes',
        destination,
        autoSearch: autoStart,
      },
    };
  }

  if (/\bstart navigation\b/i.test(trimmed)) {
    return {
      reply: 'Preparing to start turn-by-turn navigation for your selected route.',
      targetUrl: '/navigate',
      action: {
        type: 'startNavigation',
        route: '/navigate',
        targetUrl: '/navigate',
      },
    };
  }

  if (
    /^(?:open\s+|go\s+to\s+)?(?:my\s+)?account[.!?]*$/i.test(trimmed)
  ) {
    return {
      reply: 'Would you like to open Sign In for an existing account or Create Account to register?',
      targetUrl: null,
      action: { type: 'none' },
    };
  }

  const intentRoutes: Array<{
    pattern: RegExp;
    url: string;
    label: string;
    actionType: NaviStructuredAction['type'];
    requiresConfirmation?: boolean;
    confirmationPrompt?: string;
  }> = [
    { pattern: /\b(register|create(\s+a)?(\s+new)?\s+account|new account|sign up|signup)\b/i, url: '/register', label: 'Create Account', actionType: 'navigateToPage' },
    { pattern: /\b(login|log in|sign in|signin)\b/i, url: '/auth', label: 'Sign In', actionType: 'navigateToPage' },
    { pattern: /\b(home|landing)\b/i, url: '/', label: 'Home', actionType: 'navigateToPage' },
    { pattern: /\b(dashboard|workspace)\b/i, url: '/dashboard', label: 'Dashboard', actionType: 'navigateToPage' },
    { pattern: /\b(hospital|clinic|medical)\b/i, url: '/facilities?category=HOSPITAL', label: 'Nearby Hospitals', actionType: 'navigateToPage' },
    { pattern: /\b(restroom|toilet|bathroom)\b/i, url: '/facilities?category=ACCESSIBLE_RESTROOM', label: 'Nearby Restrooms', actionType: 'navigateToPage' },
    { pattern: /\b(facilities|nearby|places)\b/i, url: '/facilities', label: 'Nearby Accessible Places', actionType: 'navigateToPage' },
    { pattern: /\b(camera communication|sign language|signs|communication assistance|gesture)\b/i, url: '/sign-language', label: 'Camera Communication & Sign Assistant', actionType: 'navigateToPage' },
    { pattern: /\b(camera|vision|obstacle)\b/i, url: '/vision', label: 'AI Vision Assistant', actionType: 'openCamera' },
    {
      pattern: /\b(emergency|sos)\b/i,
      url: '/emergency',
      label: 'Emergency SOS',
      actionType: 'openSOS',
      requiresConfirmation: true,
      confirmationPrompt: 'Open the Emergency SOS assistance page now?',
    },
    { pattern: /\b(live navigation|navigate page)\b/i, url: '/navigate', label: 'Live Navigation', actionType: 'navigateToPage' },
    { pattern: /\b(open navigation|navigation page|navigation|routes?|route planner|find my destination)\b/i, url: '/routes', label: 'Accessible Route Planner', actionType: 'navigateToPage' },
    { pattern: /\b(settings|preference|profile|accessibility|voice guidance)\b/i, url: '/settings', label: 'Profile & Settings', actionType: 'openSettings' },
    { pattern: /\b(report|barrier)\b/i, url: '/reports', label: 'Community Reports', actionType: 'navigateToPage' },
    { pattern: /\b(history|past trips)\b/i, url: '/history', label: 'Navigation History', actionType: 'navigateToPage' },
  ];

  for (const item of intentRoutes) {
    if (item.pattern.test(text)) {
      const check = validateClientRouteTarget(item.url, auth);
      if (!check.valid) {
        return {
          reply: check.reason ?? 'Please sign in first to open this page.',
          targetUrl: null,
          requiresSignIn: !auth.isAuthenticated,
        };
      }
      if (item.requiresConfirmation) {
        return {
          reply: item.confirmationPrompt ?? `Confirm opening ${item.label}?`,
          targetUrl: null,
          action: {
            type: item.actionType,
            route: check.navigateTo,
            targetUrl: check.navigateTo,
            requiresConfirmation: true,
            confirmationPrompt: item.confirmationPrompt,
          },
        };
      }
      return {
        reply: `Opening ${item.label}.`,
        targetUrl: check.navigateTo,
        action: {
          type: item.actionType,
          route: check.navigateTo,
          targetUrl: check.navigateTo,
        },
      };
    }
  }

  if (!auth.isAuthenticated) {
    return {
      reply:
        'I am temporarily in offline command mode because Gemini AI could not be reached. Please tap Retry in a moment, or ask me to open any public page or explain this screen.',
      targetUrl: null,
      requiresSignIn: false,
      action: { type: 'none' },
    };
  }

  return {
    reply:
      'I can explain this page, fill a destination in Route Planner, open Dashboard, Live Navigation, AI Vision Camera, Nearby Places, Emergency SOS, or Settings.',
    targetUrl: null,
    action: { type: 'none' },
  };
}
