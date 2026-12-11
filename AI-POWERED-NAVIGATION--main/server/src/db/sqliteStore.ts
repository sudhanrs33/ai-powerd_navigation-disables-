import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  AccessibilityFacility,
  AccessibilityMode,
  AccessibilityReport,
  AdminAuditLog,
  EmergencyEvent,
  FacilityCategory,
  NavigationHistoryItem,
  ObstacleDetectionRecord,
  PublicUser,
  ReportCategory,
  ReportPhoto,
  SavedDestination,
  SavedPhrase,
  TrustedContact,
  UserFeedback,
  UserPreferences,
  UserRole,
  VerificationStatus,
} from '../types/domain.js';
import { hashPassword } from '../utils/password.js';
import { haversineDistanceMeters } from '../utils/geo.js';

export interface CreateUserInput {
  email: string;
  password: string;
  fullName: string;
  role?: UserRole;
  modes?: AccessibilityMode[];
  onboarded?: boolean;
  onboardingStatus?: 'PENDING' | 'COMPLETED' | 'SKIPPED';
}

export interface StoredUser extends PublicUser {
  passwordHash: string;
}

export class SqliteStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedDefaults();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'USER',
        onboarded INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_preferences (
        id TEXT PRIMARY KEY,
        user_id TEXT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        modes_json TEXT NOT NULL,
        voice_instructions INTEGER NOT NULL DEFAULT 1,
        high_contrast INTEGER NOT NULL DEFAULT 0,
        large_text INTEGER NOT NULL DEFAULT 0,
        reduced_motion INTEGER NOT NULL DEFAULT 0,
        theme TEXT NOT NULL DEFAULT 'light',
        preferred_language TEXT NOT NULL DEFAULT 'en',
        alert_volume INTEGER NOT NULL DEFAULT 85,
        avoid_stairs INTEGER NOT NULL DEFAULT 1,
        avoid_steep_slopes INTEGER NOT NULL DEFAULT 1,
        prefer_ramps_elevators INTEGER NOT NULL DEFAULT 1,
        onboarding_completed INTEGER NOT NULL DEFAULT 0,
        onboarding_status TEXT NOT NULL DEFAULT 'PENDING',
        profile_details_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS trusted_contacts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        contact_name TEXT NOT NULL,
        contact_details TEXT NOT NULL,
        relationship TEXT NOT NULL DEFAULT 'Trusted Contact',
        permission_settings_json TEXT NOT NULL DEFAULT '{"shareLocation":true,"allowEmergencyAlerts":true}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS emergency_events (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'SENT',
        method TEXT NOT NULL DEFAULT 'ONE_TAP',
        message TEXT NOT NULL,
        latitude REAL,
        longitude REAL,
        location_shared INTEGER NOT NULL DEFAULT 0,
        contacts_notified_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_phrases (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        phrase TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'PERSONAL',
        is_quick_button INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_feedback (
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        category TEXT NOT NULL DEFAULT 'EXPERIENCE',
        message TEXT NOT NULL,
        rating INTEGER NOT NULL DEFAULT 5,
        status TEXT NOT NULL DEFAULT 'OPEN',
        admin_note TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_destinations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        address TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        category TEXT NOT NULL DEFAULT 'CUSTOM',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS routes (
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        origin_label TEXT NOT NULL,
        origin_lat REAL NOT NULL,
        origin_lng REAL NOT NULL,
        destination_label TEXT NOT NULL,
        destination_lat REAL NOT NULL,
        destination_lng REAL NOT NULL,
        mode TEXT NOT NULL,
        route_profile TEXT NOT NULL,
        distance_meters INTEGER NOT NULL,
        duration_seconds INTEGER NOT NULL,
        accessibility_score INTEGER NOT NULL,
        geometry_json TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        explanation TEXT NOT NULL,
        data_source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS navigation_history (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        route_id TEXT REFERENCES routes(id) ON DELETE SET NULL,
        origin_label TEXT NOT NULL,
        destination_label TEXT NOT NULL,
        destination_lat REAL NOT NULL,
        destination_lng REAL NOT NULL,
        mode TEXT NOT NULL,
        route_profile TEXT NOT NULL,
        distance_meters INTEGER NOT NULL,
        duration_seconds INTEGER NOT NULL,
        accessibility_score INTEGER NOT NULL,
        rerouted_count INTEGER NOT NULL DEFAULT 0,
        completed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS accessibility_facilities (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        address TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        details TEXT NOT NULL,
        verification_status TEXT NOT NULL DEFAULT 'PENDING',
        source TEXT NOT NULL DEFAULT 'COMMUNITY',
        reviews_json TEXT NOT NULL DEFAULT '[]',
        submitted_by_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS accessibility_reports (
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        category TEXT NOT NULL,
        description TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        verification_status TEXT NOT NULL DEFAULT 'PENDING',
        admin_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS report_photos (
        id TEXT PRIMARY KEY,
        report_id TEXT NOT NULL REFERENCES accessibility_reports(id) ON DELETE CASCADE,
        mime_type TEXT NOT NULL,
        data_url TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS obstacle_detections (
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        label TEXT NOT NULL,
        confidence REAL NOT NULL,
        position TEXT NOT NULL,
        source TEXT NOT NULL,
        latitude REAL,
        longitude REAL,
        snapshot_note TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_audit_logs (
        id TEXT PRIMARY KEY,
        admin_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_facilities_coords ON accessibility_facilities(latitude, longitude);
      CREATE INDEX IF NOT EXISTS idx_reports_coords ON accessibility_reports(latitude, longitude);
      CREATE INDEX IF NOT EXISTS idx_reports_status ON accessibility_reports(verification_status);
      CREATE INDEX IF NOT EXISTS idx_history_user ON navigation_history(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_contacts_user ON trusted_contacts(user_id);
      CREATE INDEX IF NOT EXISTS idx_emergency_user ON emergency_events(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_phrases_user ON saved_phrases(user_id);
    `);

    // Safe migration for existing SQLite databases created before profile_details_json existed
    const cols = this.db
      .prepare('PRAGMA table_info(user_preferences)')
      .all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'profile_details_json')) {
      this.db.exec(
        `ALTER TABLE user_preferences ADD COLUMN profile_details_json TEXT NOT NULL DEFAULT '{}'`
      );
    }
    if (!cols.some((c) => c.name === 'onboarding_completed')) {
      this.db.exec(
        `ALTER TABLE user_preferences ADD COLUMN onboarding_completed INTEGER NOT NULL DEFAULT 0`
      );
    }
    if (!cols.some((c) => c.name === 'onboarding_status')) {
      this.db.exec(
        `ALTER TABLE user_preferences ADD COLUMN onboarding_status TEXT NOT NULL DEFAULT 'PENDING'`
      );
    }
  }

  private seedDefaults(): void {
    const adminRow = this.db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('admin@naviguide.ai') as { id: string } | undefined;

    if (!adminRow) {
      const now = new Date().toISOString();
      const adminId = crypto.randomUUID();
      this.db
        .prepare(
          `INSERT INTO users (id, email, password_hash, full_name, role, onboarded, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'ADMIN', 1, ?, ?)`
        )
        .run(adminId, 'admin@naviguide.ai', hashPassword('AdminPass123!'), 'NaviGuide Admin', now, now);
      this.insertDefaultPreferences(adminId, ['STANDARD'], now);
    }

    const demoUser = this.db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('alex@naviguide.ai') as { id: string } | undefined;

    let demoUserId: string;
    if (demoUser?.id) {
      demoUserId = demoUser.id;
    } else {
      const now = new Date().toISOString();
      const createdDemoUserId = crypto.randomUUID();
      demoUserId = createdDemoUserId;
      this.db
        .prepare(
          `INSERT INTO users (id, email, password_hash, full_name, role, onboarded, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'USER', 1, ?, ?)`
        )
        .run(
          createdDemoUserId,
          'alex@naviguide.ai',
          hashPassword('DemoPass123!'),
          'Alex Rivera',
          now,
          now
        );
      this.insertDefaultPreferences(createdDemoUserId, ['WHEELCHAIR'], now);
    }

    const demoAccounts: Array<{
      email: string;
      name: string;
      modes: AccessibilityMode[];
      details: Record<string, unknown>;
      voice: number;
    }> = [
      {
        email: 'deaf@naviguide.ai',
        name: 'Maya Chen',
        modes: ['DEAF'],
        voice: 0,
        details: {
          hearingPreferences: {
            level: 'COMPLETELY_DEAF',
            visualAlerts: true,
            vibrationAlerts: true,
            usesSignLanguage: true,
            speechToText: true,
            preferredLanguage: 'en',
          },
          alertSettings: {
            visualAlerts: true,
            vibrationAlerts: true,
            audioAlerts: false,
            flashBanner: true,
          },
        },
      },
      {
        email: 'blind@naviguide.ai',
        name: 'David Okafor',
        modes: ['BLIND'],
        voice: 1,
        details: {
          visionPreferences: {
            level: 'COMPLETELY_BLIND',
            voiceInstructions: true,
            screenReader: true,
            autoObstacleWarnings: true,
            vibrationAlerts: true,
            preferredLanguage: 'en',
          },
          alertSettings: {
            visualAlerts: false,
            vibrationAlerts: true,
            audioAlerts: true,
            flashBanner: false,
          },
        },
      },
      {
        email: 'nonspeaking@naviguide.ai',
        name: 'Samira Patel',
        modes: ['NON_SPEAKING'],
        voice: 1,
        details: {
          speechPreferences: {
            hearsNormally: true,
            seesNormally: true,
            commMethod: 'BOTH',
            typedToSpeech: true,
            quickCommButtons: true,
            preferredLanguage: 'en',
          },
          communicationPreferences: {
            speechRate: 0.98,
            voiceName: '',
            storeTranscripts: false,
          },
        },
      },
    ];

    for (const acc of demoAccounts) {
      const existing = this.db
        .prepare('SELECT id FROM users WHERE email = ?')
        .get(acc.email) as { id: string } | undefined;
      if (!existing) {
        const now = new Date().toISOString();
        const uid = crypto.randomUUID();
        this.db
          .prepare(
            `INSERT INTO users (id, email, password_hash, full_name, role, onboarded, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'USER', 1, ?, ?)`
          )
          .run(uid, acc.email, hashPassword('DemoPass123!'), acc.name, now, now);
        this.db
          .prepare(
            `INSERT INTO user_preferences
             (id, user_id, modes_json, voice_instructions, high_contrast, large_text, reduced_motion, theme, preferred_language, alert_volume, avoid_stairs, avoid_steep_slopes, prefer_ramps_elevators, profile_details_json, updated_at)
             VALUES (?, ?, ?, ?, 0, 0, 0, 'light', 'en', 85, 1, 1, 1, ?, ?)`
          )
          .run(crypto.randomUUID(), uid, JSON.stringify(acc.modes), acc.voice, JSON.stringify(acc.details), now);
      }
    }

    const facilityCount = (
      this.db.prepare('SELECT COUNT(*) as cnt FROM accessibility_facilities').get() as { cnt: number }
    ).cnt;

    if (facilityCount === 0) {
      const now = new Date().toISOString();
      const facilities: Array<{
        name: string;
        category: FacilityCategory;
        address: string;
        lat: number;
        lng: number;
        details: string;
        status: VerificationStatus;
        source: 'VERIFIED' | 'COMMUNITY' | 'OSM';
      }> = [
        {
          name: 'Central Civic Hospital — Step-Free East Entrance',
          category: 'HOSPITAL',
          address: '100 Civic Center Plaza',
          lat: 37.7793,
          lng: -122.4192,
          details: 'Automatic sliding doors, 1:12 concrete ramp, tactile guide path, 24/7 accessible emergency drop-off.',
          status: 'VERIFIED',
          source: 'VERIFIED',
        },
        {
          name: 'Metro Transit Station — North Elevator & Tactile Platform',
          category: 'ELEVATOR',
          address: 'Market St & 8th St',
          lat: 37.7776,
          lng: -122.4148,
          details: 'Braille elevator controls, audio floor announcements, tactile paving along platform edge.',
          status: 'VERIFIED',
          source: 'VERIFIED',
        },
        {
          name: 'Civic Library Accessible Restroom & Ramp',
          category: 'ACCESSIBLE_RESTROOM',
          address: '100 Larkin St',
          lat: 37.7785,
          lng: -122.4159,
          details: 'Ground-floor spacious unisex accessible restroom with grab bars and emergency pull cord.',
          status: 'VERIFIED',
          source: 'VERIFIED',
        },
        {
          name: 'CarePlus 24h Pharmacy — Curb Cut & Level Entry',
          category: 'PHARMACY',
          address: '450 Grove St',
          lat: 37.7768,
          lng: -122.4215,
          details: 'Zero-step entry, wide 110cm aisles, accessible counter height.',
          status: 'VERIFIED',
          source: 'COMMUNITY',
        },
        {
          name: 'City Hall Accessible Ramp & Drop-Off',
          category: 'RAMP',
          address: '1 Dr Carlton B Goodlett Pl',
          lat: 37.7792,
          lng: -122.4191,
          details: 'Dual-handrail low-gradient ramp leading directly to security screening and elevator lobby.',
          status: 'VERIFIED',
          source: 'OSM',
        },
        {
          name: 'Market & 7th Audible Tactile Pedestrian Crossing',
          category: 'PEDESTRIAN_CROSSING',
          address: 'Market St & 7th St',
          lat: 37.7790,
          lng: -122.4131,
          details: 'Vibrotactile push button, audible walk beacon, high-visibility zebra markings, flush curb cuts.',
          status: 'VERIFIED',
          source: 'VERIFIED',
        },
        {
          name: 'Civic Center Accessible Parking Garage (Level 1)',
          category: 'ACCESSIBLE_PARKING',
          address: '355 McAllister St',
          lat: 37.7802,
          lng: -122.4178,
          details: '18 van-accessible bays adjacent to street-level elevator lobby with visual & audio height warning.',
          status: 'VERIFIED',
          source: 'VERIFIED',
        },
        {
          name: 'Civic Center Multimodal Transit Station',
          category: 'TRANSIT_STATION',
          address: '1150 Market St',
          lat: 37.7797,
          lng: -122.4137,
          details: 'Electronic visual arrival displays for deaf passengers, tactile warning strips, step-free concourse.',
          status: 'VERIFIED',
          source: 'VERIFIED',
        },
        {
          name: 'Main Auditorium Step-Free Accessible Entrance',
          category: 'WHEELCHAIR_ENTRANCE',
          address: '99 Grove St',
          lat: 37.7780,
          lng: -122.4163,
          details: 'Wide automatic double doors, flush threshold, visual emergency strobe alarms.',
          status: 'VERIFIED',
          source: 'VERIFIED',
        },
      ];

      const stmt = this.db.prepare(
        `INSERT INTO accessibility_facilities
          (id, name, category, address, latitude, longitude, details, verification_status, source, reviews_json, submitted_by_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?)`
      );
      for (const f of facilities) {
        stmt.run(
          crypto.randomUUID(),
          f.name,
          f.category,
          f.address,
          f.lat,
          f.lng,
          f.details,
          f.status,
          f.source,
          demoUserId,
          now,
          now
        );
      }
    }

    const reportCount = (
      this.db.prepare('SELECT COUNT(*) as cnt FROM accessibility_reports').get() as { cnt: number }
    ).cnt;

    if (reportCount === 0) {
      const now = new Date().toISOString();
      const seedReports: Array<{
        category: ReportCategory;
        description: string;
        lat: number;
        lng: number;
        address: string;
        status: VerificationStatus;
      }> = [
        {
          category: 'CONSTRUCTION_BARRIER',
          description: 'Sidewalk narrowed to <75cm by utility scaffolding; temporary tactile cone barrier placed.',
          lat: 37.7781,
          lng: -122.4172,
          address: 'Polk St near Grove St',
          status: 'VERIFIED',
        },
        {
          category: 'NON_FUNCTIONAL_ELEVATOR',
          description: 'South mezzanine elevator out of service for maintenance; north elevator operational.',
          lat: 37.7771,
          lng: -122.4152,
          address: 'Civic Center Station South',
          status: 'PENDING',
        },
        {
          category: 'DAMAGED_FOOTPATH',
          description: 'Tree root upheaval creating ~4cm lip across curb ramp approach.',
          lat: 37.7799,
          lng: -122.4204,
          address: 'McAllister St & Van Ness Ave',
          status: 'VERIFIED',
        },
      ];

      const stmt = this.db.prepare(
        `INSERT INTO accessibility_reports
          (id, user_id, category, description, latitude, longitude, address, verification_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const r of seedReports) {
        stmt.run(
          crypto.randomUUID(),
          demoUserId,
          r.category,
          r.description,
          r.lat,
          r.lng,
          r.address,
          r.status,
          now,
          now
        );
      }
    }
  }

  private insertDefaultPreferences(
    userId: string,
    modes: AccessibilityMode[],
    now: string,
    onboardingCompleted = false,
    onboardingStatus: 'PENDING' | 'COMPLETED' | 'SKIPPED' = 'PENDING'
  ): void {
    const isBlind = modes.includes('BLIND') || modes.includes('VISUALLY_IMPAIRED');
    const isDeaf = modes.includes('DEAF');
    const isNonSpeaking = modes.includes('NON_SPEAKING');
    const voiceInstructions = isBlind ? 1 : isDeaf ? 0 : 1;
    const detailsJson = JSON.stringify({
      onboardingStatus,
      alertSettings: {
        visualAlerts: isDeaf || isNonSpeaking || !isBlind,
        vibrationAlerts: isBlind || isDeaf || true,
        audioAlerts: isBlind ? true : isDeaf ? false : true,
        flashBanner: isDeaf,
      },
      activeExperience: 'AUTO',
    });
    this.db
      .prepare(
        `INSERT INTO user_preferences
         (id, user_id, modes_json, voice_instructions, high_contrast, large_text, reduced_motion, theme, preferred_language, alert_volume, avoid_stairs, avoid_steep_slopes, prefer_ramps_elevators, onboarding_completed, onboarding_status, profile_details_json, updated_at)
         VALUES (?, ?, ?, ?, 0, 0, 0, 'light', 'en', 85, 1, 1, 1, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        userId,
        JSON.stringify(modes),
        voiceInstructions,
        onboardingCompleted ? 1 : 0,
        onboardingStatus,
        detailsJson,
        now
      );
  }

  private mapPreferences(row: Record<string, unknown> | undefined): UserPreferences {
    const defaultAssistantPrefs = {
      naviEnabled: true,
      wakeWordEnabled: true,
      wakePhrase: 'Hey NAVI',
      voiceLanguage: 'en-US',
      speechSpeed: 0.98,
      voiceName: '',
      cameraAssistanceEnabled: true,
      allowGeminiVision: false,
      gestureCommunicationEnabled: true,
      hapticAlerts: true,
      privacyConsentAccepted: false,
    };
    if (!row) {
      return {
        modes: ['STANDARD'],
        voiceInstructions: true,
        highContrast: false,
        largeText: false,
        reducedMotion: false,
        theme: 'light',
        preferredLanguage: 'en',
        alertVolume: 85,
        avoidStairs: true,
        avoidSteepSlopes: true,
        preferRampsElevators: true,
        onboardingStatus: 'PENDING',
        assistantPreferences: defaultAssistantPrefs,
      };
    }
    let details: Record<string, unknown> = {};
    try {
      details = JSON.parse(String(row.profile_details_json ?? '{}'));
    } catch {
      details = {};
    }
    const onboardingStatus =
      row.onboarding_status === 'COMPLETED' || row.onboarding_status === 'SKIPPED'
        ? row.onboarding_status
        : 'PENDING';
    return {
      modes: JSON.parse(String(row.modes_json)) as AccessibilityMode[],
      voiceInstructions: Boolean(row.voice_instructions),
      highContrast: Boolean(row.high_contrast),
      largeText: Boolean(row.large_text),
      reducedMotion: Boolean(row.reduced_motion),
      theme: (row.theme === 'dark' ? 'dark' : 'light') as 'light' | 'dark',
      preferredLanguage: String(row.preferred_language ?? 'en'),
      alertVolume: Number(row.alert_volume ?? 85),
      avoidStairs: Boolean(row.avoid_stairs),
      avoidSteepSlopes: Boolean(row.avoid_steep_slopes),
      preferRampsElevators: Boolean(row.prefer_ramps_elevators),
      onboardingStatus,
      ...(details as Partial<UserPreferences>),
      assistantPreferences: {
        ...defaultAssistantPrefs,
        ...((details as Partial<UserPreferences>).assistantPreferences ?? {}),
      },
    };
  }

  createUser(input: CreateUserInput): PublicUser {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const email = input.email.trim().toLowerCase();
    const role: UserRole = input.role ?? 'USER';
    const initialModes: AccessibilityMode[] =
      input.modes && input.modes.length > 0 ? input.modes : ['STANDARD'];
    const onboarded = Boolean(input.onboarded);
    const onboardingStatus =
      input.onboardingStatus ?? (onboarded ? 'COMPLETED' : 'PENDING');
    this.db
      .prepare(
        `INSERT INTO users (id, email, password_hash, full_name, role, onboarded, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        email,
        hashPassword(input.password),
        input.fullName.trim(),
        role,
        onboarded ? 1 : 0,
        now,
        now
      );
    this.insertDefaultPreferences(id, initialModes, now, onboarded, onboardingStatus);
    return this.getUserById(id)!;
  }

  findUserByEmail(email: string): StoredUser | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(email.trim().toLowerCase()) as Record<string, unknown> | undefined;
    if (!row) return null;
    const prefRow = this.db
      .prepare('SELECT * FROM user_preferences WHERE user_id = ?')
      .get(String(row.id)) as Record<string, unknown> | undefined;
    return {
      id: String(row.id),
      email: String(row.email),
      passwordHash: String(row.password_hash),
      fullName: String(row.full_name),
      role: row.role as UserRole,
      onboarded: Boolean(row.onboarded),
      createdAt: String(row.created_at),
      preferencesUpdatedAt: prefRow?.updated_at
        ? String(prefRow.updated_at)
        : String(row.updated_at ?? row.created_at),
      preferences: this.mapPreferences(prefRow),
    };
  }

  getUserById(id: string): PublicUser | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    const prefRow = this.db
      .prepare('SELECT * FROM user_preferences WHERE user_id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return {
      id: String(row.id),
      email: String(row.email),
      fullName: String(row.full_name),
      role: row.role as UserRole,
      onboarded: Boolean(row.onboarded),
      createdAt: String(row.created_at),
      preferencesUpdatedAt: prefRow?.updated_at
        ? String(prefRow.updated_at)
        : String(row.updated_at ?? row.created_at),
      preferences: this.mapPreferences(prefRow),
    };
  }

  updateUserPreferences(
    userId: string,
    prefs: Partial<UserPreferences>,
    options?: { fullName?: string; onboarded?: boolean }
  ): PublicUser | null {
    const existing = this.getUserById(userId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const merged: UserPreferences = { ...existing.preferences, ...prefs };
    const nextOnboarded =
      options?.onboarded !== undefined ? options.onboarded : existing.onboarded;
    const nextOnboardingStatus =
      prefs.onboardingStatus ??
      existing.preferences.onboardingStatus ??
      (nextOnboarded ? 'COMPLETED' : 'PENDING');
    merged.onboardingStatus = nextOnboardingStatus;
    const profileDetails = {
      textSize: merged.textSize,
      hearingPreferences: merged.hearingPreferences,
      visionPreferences: merged.visionPreferences,
      speechPreferences: merged.speechPreferences,
      communicationPreferences: merged.communicationPreferences,
      alertSettings: merged.alertSettings,
      assistantPreferences: {
        naviEnabled: true,
        wakeWordEnabled: true,
        wakePhrase: 'Hey NAVI',
        voiceLanguage: 'en-US',
        speechSpeed: 0.98,
        voiceName: '',
        cameraAssistanceEnabled: true,
        allowGeminiVision: false,
        gestureCommunicationEnabled: true,
        hapticAlerts: true,
        privacyConsentAccepted: false,
        ...existing.preferences.assistantPreferences,
        ...prefs.assistantPreferences,
      },
      otherRequirementsNote: merged.otherRequirementsNote,
      activeExperience: merged.activeExperience,
      onboardingStatus: nextOnboardingStatus,
    };

    this.db
      .prepare(
        `UPDATE user_preferences SET
          modes_json = ?,
          voice_instructions = ?,
          high_contrast = ?,
          large_text = ?,
          reduced_motion = ?,
          theme = ?,
          preferred_language = ?,
          alert_volume = ?,
          avoid_stairs = ?,
          avoid_steep_slopes = ?,
          prefer_ramps_elevators = ?,
          onboarding_completed = ?,
          onboarding_status = ?,
          profile_details_json = ?,
          updated_at = ?
        WHERE user_id = ?`
      )
      .run(
        JSON.stringify(merged.modes),
        merged.voiceInstructions ? 1 : 0,
        merged.highContrast ? 1 : 0,
        merged.largeText ? 1 : 0,
        merged.reducedMotion ? 1 : 0,
        merged.theme,
        merged.preferredLanguage,
        merged.alertVolume,
        merged.avoidStairs ? 1 : 0,
        merged.avoidSteepSlopes ? 1 : 0,
        merged.preferRampsElevators ? 1 : 0,
        nextOnboarded ? 1 : 0,
        nextOnboardingStatus,
        JSON.stringify(profileDetails),
        now,
        userId
      );

    if (options?.fullName !== undefined || options?.onboarded !== undefined) {
      this.db
        .prepare(
          `UPDATE users SET full_name = ?, onboarded = ?, updated_at = ? WHERE id = ?`
        )
        .run(
          options.fullName ?? existing.fullName,
          nextOnboarded ? 1 : 0,
          now,
          userId
        );
    }

    return this.getUserById(userId);
  }

  updateUserPassword(userId: string, newPassword: string): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(hashPassword(newPassword), now, userId);
    return Number(res.changes ?? 0) > 0;
  }

  listFacilities(filters?: {
    category?: FacilityCategory;
    lat?: number;
    lng?: number;
    radiusMeters?: number;
  }): AccessibilityFacility[] {
    let sql = 'SELECT * FROM accessibility_facilities';
    const params: unknown[] = [];
    if (filters?.category) {
      sql += ' WHERE category = ?';
      params.push(filters.category);
    }
    sql += ' ORDER BY created_at DESC';
    const rows = this.db.prepare(sql).all(...(params as string[])) as Array<Record<string, unknown>>;

    const mapped = rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      category: r.category as FacilityCategory,
      address: String(r.address),
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      details: String(r.details),
      verificationStatus: r.verification_status as VerificationStatus,
      source: r.source as 'VERIFIED' | 'COMMUNITY' | 'OSM',
      reviews: JSON.parse(String(r.reviews_json ?? '[]')),
      submittedById: r.submitted_by_id ? String(r.submitted_by_id) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));

    if (
      filters?.lat !== undefined &&
      filters?.lng !== undefined &&
      filters?.radiusMeters !== undefined
    ) {
      return mapped.filter(
        (f) =>
          haversineDistanceMeters(filters.lat!, filters.lng!, f.latitude, f.longitude) <=
          filters.radiusMeters!
      );
    }
    return mapped;
  }

  createFacility(input: {
    name: string;
    category: FacilityCategory;
    address: string;
    latitude: number;
    longitude: number;
    details: string;
    submittedById: string | null;
  }): AccessibilityFacility {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO accessibility_facilities
         (id, name, category, address, latitude, longitude, details, verification_status, source, reviews_json, submitted_by_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', 'COMMUNITY', '[]', ?, ?, ?)`
      )
      .run(
        id,
        input.name,
        input.category,
        input.address,
        input.latitude,
        input.longitude,
        input.details,
        input.submittedById,
        now,
        now
      );
    return this.listFacilities().find((f) => f.id === id)!;
  }

  addFacilityReview(
    facilityId: string,
    review: { authorName: string; rating: number; comment: string }
  ): AccessibilityFacility | null {
    const row = this.db
      .prepare('SELECT * FROM accessibility_facilities WHERE id = ?')
      .get(facilityId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const reviews = JSON.parse(String(row.reviews_json ?? '[]'));
    reviews.unshift({
      id: crypto.randomUUID(),
      authorName: review.authorName,
      rating: review.rating,
      comment: review.comment,
      createdAt: new Date().toISOString(),
    });
    this.db
      .prepare('UPDATE accessibility_facilities SET reviews_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(reviews), new Date().toISOString(), facilityId);
    return this.listFacilities().find((f) => f.id === facilityId)!;
  }

  updateFacilityStatus(facilityId: string, status: VerificationStatus): AccessibilityFacility | null {
    const res = this.db
      .prepare(
        `UPDATE accessibility_facilities
         SET verification_status = ?, source = CASE WHEN ? = 'VERIFIED' THEN 'VERIFIED' ELSE source END, updated_at = ?
         WHERE id = ?`
      )
      .run(status, status, new Date().toISOString(), facilityId);
    if (res.changes === 0) return null;
    return this.listFacilities().find((f) => f.id === facilityId)!;
  }

  listReports(filters?: {
    status?: VerificationStatus;
    lat?: number;
    lng?: number;
    radiusMeters?: number;
  }): AccessibilityReport[] {
    let sql = `
      SELECT r.*, u.full_name as reporter_name
      FROM accessibility_reports r
      LEFT JOIN users u ON r.user_id = u.id
    `;
    const params: string[] = [];
    if (filters?.status) {
      sql += ' WHERE r.verification_status = ?';
      params.push(filters.status);
    }
    sql += ' ORDER BY r.created_at DESC';
    const rows = this.db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

    const photosStmt = this.db.prepare('SELECT * FROM report_photos WHERE report_id = ?');
    const mapped: AccessibilityReport[] = rows.map((r) => {
      const photos = (photosStmt.all(String(r.id)) as Array<Record<string, unknown>>).map((p) => ({
        id: String(p.id),
        reportId: String(p.report_id),
        mimeType: String(p.mime_type),
        dataUrl: String(p.data_url),
        createdAt: String(p.created_at),
      }));
      return {
        id: String(r.id),
        userId: r.user_id ? String(r.user_id) : null,
        reporterName: r.reporter_name ? String(r.reporter_name) : 'Community Member',
        category: r.category as ReportCategory,
        description: String(r.description),
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        address: String(r.address ?? ''),
        verificationStatus: r.verification_status as VerificationStatus,
        adminNote: r.admin_note ? String(r.admin_note) : null,
        photos,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      };
    });

    if (
      filters?.lat !== undefined &&
      filters?.lng !== undefined &&
      filters?.radiusMeters !== undefined
    ) {
      return mapped.filter(
        (rep) =>
          haversineDistanceMeters(filters.lat!, filters.lng!, rep.latitude, rep.longitude) <=
          filters.radiusMeters!
      );
    }
    return mapped;
  }

  createReport(input: {
    userId: string | null;
    category: ReportCategory;
    description: string;
    latitude: number;
    longitude: number;
    address?: string;
    photo?: { mimeType: string; dataUrl: string };
  }): AccessibilityReport {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO accessibility_reports
         (id, user_id, category, description, latitude, longitude, address, verification_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
      )
      .run(
        id,
        input.userId,
        input.category,
        input.description,
        input.latitude,
        input.longitude,
        input.address ?? '',
        now,
        now
      );

    if (input.photo) {
      this.db
        .prepare(
          `INSERT INTO report_photos (id, report_id, mime_type, data_url, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(crypto.randomUUID(), id, input.photo.mimeType, input.photo.dataUrl, now);
    }

    return this.listReports().find((r) => r.id === id)!;
  }

  updateReportStatus(
    reportId: string,
    status: VerificationStatus,
    adminNote?: string
  ): AccessibilityReport | null {
    const res = this.db
      .prepare(
        `UPDATE accessibility_reports
         SET verification_status = ?, admin_note = COALESCE(?, admin_note), updated_at = ?
         WHERE id = ?`
      )
      .run(status, adminNote ?? null, new Date().toISOString(), reportId);
    if (res.changes === 0) return null;
    return this.listReports().find((r) => r.id === reportId)!;
  }

  saveRouteRecord(input: {
    userId: string | null;
    originLabel: string;
    originLat: number;
    originLng: number;
    destinationLabel: string;
    destinationLat: number;
    destinationLng: number;
    mode: AccessibilityMode;
    routeProfile: string;
    distanceMeters: number;
    durationSeconds: number;
    accessibilityScore: number;
    geometryJson: string;
    stepsJson: string;
    explanation: string;
    dataSource: string;
  }): string {
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO routes
         (id, user_id, origin_label, origin_lat, origin_lng, destination_label, destination_lat, destination_lng, mode, route_profile, distance_meters, duration_seconds, accessibility_score, geometry_json, steps_json, explanation, data_source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.userId,
        input.originLabel,
        input.originLat,
        input.originLng,
        input.destinationLabel,
        input.destinationLat,
        input.destinationLng,
        input.mode,
        input.routeProfile,
        input.distanceMeters,
        input.durationSeconds,
        input.accessibilityScore,
        input.geometryJson,
        input.stepsJson,
        input.explanation,
        input.dataSource,
        new Date().toISOString()
      );
    return id;
  }

  listNavigationHistory(userId: string): NavigationHistoryItem[] {
    const rows = this.db
      .prepare('SELECT * FROM navigation_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      routeId: r.route_id ? String(r.route_id) : null,
      originLabel: String(r.origin_label),
      destinationLabel: String(r.destination_label),
      destinationLat: Number(r.destination_lat),
      destinationLng: Number(r.destination_lng),
      mode: r.mode as AccessibilityMode,
      routeProfile: r.route_profile as 'SAFEST' | 'FASTEST' | 'BALANCED',
      distanceMeters: Number(r.distance_meters),
      durationSeconds: Number(r.duration_seconds),
      accessibilityScore: Number(r.accessibility_score),
      reroutedCount: Number(r.rerouted_count),
      completed: Boolean(r.completed),
      createdAt: String(r.created_at),
    }));
  }

  createNavigationHistory(
    input: Omit<NavigationHistoryItem, 'id' | 'createdAt'>
  ): NavigationHistoryItem {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO navigation_history
         (id, user_id, route_id, origin_label, destination_label, destination_lat, destination_lng, mode, route_profile, distance_meters, duration_seconds, accessibility_score, rerouted_count, completed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.userId,
        input.routeId,
        input.originLabel,
        input.destinationLabel,
        input.destinationLat,
        input.destinationLng,
        input.mode,
        input.routeProfile,
        input.distanceMeters,
        input.durationSeconds,
        input.accessibilityScore,
        input.reroutedCount,
        input.completed ? 1 : 0,
        now
      );
    return this.listNavigationHistory(input.userId).find((h) => h.id === id)!;
  }

  clearNavigationHistory(userId: string): number {
    const res = this.db
      .prepare('DELETE FROM navigation_history WHERE user_id = ?')
      .run(userId);
    return Number(res.changes ?? 0);
  }

  listSavedDestinations(userId: string): SavedDestination[] {
    const rows = this.db
      .prepare('SELECT * FROM saved_destinations WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      label: String(r.label),
      address: String(r.address),
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      category: String(r.category),
      createdAt: String(r.created_at),
    }));
  }

  createSavedDestination(
    input: Omit<SavedDestination, 'id' | 'createdAt'>
  ): SavedDestination {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO saved_destinations (id, user_id, label, address, latitude, longitude, category, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.userId,
        input.label,
        input.address,
        input.latitude,
        input.longitude,
        input.category,
        now
      );
    return this.listSavedDestinations(input.userId).find((d) => d.id === id)!;
  }

  deleteSavedDestination(id: string, userId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM saved_destinations WHERE id = ? AND user_id = ?')
      .run(id, userId);
    return res.changes > 0;
  }

  logDetection(
    input: Omit<ObstacleDetectionRecord, 'id' | 'createdAt'>
  ): ObstacleDetectionRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO obstacle_detections (id, user_id, label, confidence, position, source, latitude, longitude, snapshot_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.userId,
        input.label,
        input.confidence,
        input.position,
        input.source,
        input.latitude,
        input.longitude,
        input.snapshotNote,
        now
      );
    return { id, ...input, createdAt: now };
  }

  listDetections(userId?: string | null): ObstacleDetectionRecord[] {
    const sql = userId
      ? 'SELECT * FROM obstacle_detections WHERE user_id = ? ORDER BY created_at DESC LIMIT 50'
      : 'SELECT * FROM obstacle_detections WHERE user_id IS NULL ORDER BY created_at DESC LIMIT 50';
    const rows = (userId ? this.db.prepare(sql).all(userId) : this.db.prepare(sql).all()) as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => ({
      id: String(r.id),
      userId: r.user_id ? String(r.user_id) : null,
      label: String(r.label),
      confidence: Number(r.confidence),
      position: r.position as 'LEFT' | 'CENTER' | 'RIGHT',
      source: r.source as 'TFJS_COCO_SSD' | 'SIMULATED_DEMO',
      latitude: r.latitude !== null ? Number(r.latitude) : null,
      longitude: r.longitude !== null ? Number(r.longitude) : null,
      snapshotNote: r.snapshot_note ? String(r.snapshot_note) : null,
      createdAt: String(r.created_at),
    }));
  }

  logAdminAction(input: Omit<AdminAuditLog, 'id' | 'createdAt'>): void {
    this.db
      .prepare(
        `INSERT INTO admin_audit_logs (id, admin_id, action, target_type, target_id, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        input.adminId,
        input.action,
        input.targetType,
        input.targetId,
        input.note,
        new Date().toISOString()
      );
  }

  getAdminDashboardStats(): {
    registeredUsers: number;
    totalReports: number;
    verifiedReports: number;
    unresolvedObstacles: number;
    totalFacilities: number;
    verifiedFacilities: number;
    mostReportedAreas: Array<{ area: string; count: number }>;
    facilityByCategory: Array<{ category: string; count: number }>;
    recentActivity: AdminAuditLog[];
  } {
    const registeredUsers = (
      this.db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }
    ).cnt;
    const totalReports = (
      this.db.prepare('SELECT COUNT(*) as cnt FROM accessibility_reports').get() as { cnt: number }
    ).cnt;
    const verifiedReports = (
      this.db
        .prepare(
          "SELECT COUNT(*) as cnt FROM accessibility_reports WHERE verification_status = 'VERIFIED'"
        )
        .get() as { cnt: number }
    ).cnt;
    const unresolvedObstacles = (
      this.db
        .prepare(
          "SELECT COUNT(*) as cnt FROM accessibility_reports WHERE verification_status IN ('PENDING', 'VERIFIED')"
        )
        .get() as { cnt: number }
    ).cnt;
    const totalFacilities = (
      this.db.prepare('SELECT COUNT(*) as cnt FROM accessibility_facilities').get() as {
        cnt: number;
      }
    ).cnt;
    const verifiedFacilities = (
      this.db
        .prepare(
          "SELECT COUNT(*) as cnt FROM accessibility_facilities WHERE verification_status = 'VERIFIED'"
        )
        .get() as { cnt: number }
    ).cnt;

    const areaRows = this.db
      .prepare(
        `SELECT COALESCE(NULLIF(address, ''), printf('%.3f, %.3f', latitude, longitude)) as area, COUNT(*) as count
         FROM accessibility_reports
         GROUP BY area
         ORDER BY count DESC
         LIMIT 5`
      )
      .all() as Array<{ area: string; count: number }>;

    const catRows = this.db
      .prepare(
        `SELECT category, COUNT(*) as count
         FROM accessibility_facilities
         GROUP BY category
         ORDER BY count DESC`
      )
      .all() as Array<{ category: string; count: number }>;

    const recentRows = this.db
      .prepare('SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 15')
      .all() as Array<Record<string, unknown>>;

    return {
      registeredUsers,
      totalReports,
      verifiedReports,
      unresolvedObstacles,
      totalFacilities,
      verifiedFacilities,
      mostReportedAreas: areaRows,
      facilityByCategory: catRows,
      recentActivity: recentRows.map((r) => ({
        id: String(r.id),
        adminId: String(r.admin_id),
        action: String(r.action),
        targetType: String(r.target_type),
        targetId: String(r.target_id),
        note: r.note ? String(r.note) : null,
        createdAt: String(r.created_at),
      })),
    };
  }

  listTrustedContacts(userId: string): TrustedContact[] {
    const rows = this.db
      .prepare('SELECT * FROM trusted_contacts WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      contactName: String(r.contact_name),
      contactDetails: String(r.contact_details),
      relationship: String(r.relationship ?? 'Trusted Contact'),
      permissionSettings: JSON.parse(
        String(r.permission_settings_json ?? '{"shareLocation":true,"allowEmergencyAlerts":true}')
      ),
      createdAt: String(r.created_at),
    }));
  }

  createTrustedContact(
    input: Omit<TrustedContact, 'id' | 'createdAt'>
  ): TrustedContact {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO trusted_contacts (id, user_id, contact_name, contact_details, relationship, permission_settings_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.userId,
        input.contactName,
        input.contactDetails,
        input.relationship,
        JSON.stringify(input.permissionSettings),
        now
      );
    return this.listTrustedContacts(input.userId).find((c) => c.id === id)!;
  }

  deleteTrustedContact(id: string, userId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM trusted_contacts WHERE id = ? AND user_id = ?')
      .run(id, userId);
    return res.changes > 0;
  }

  listEmergencyEvents(userId: string): EmergencyEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM emergency_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 25')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      status: r.status as 'ACTIVE' | 'SENT' | 'CANCELLED',
      method: r.method as 'TEXT' | 'VOICE' | 'ONE_TAP',
      message: String(r.message),
      latitude: r.latitude !== null ? Number(r.latitude) : null,
      longitude: r.longitude !== null ? Number(r.longitude) : null,
      locationShared: Boolean(r.location_shared),
      contactsNotified: JSON.parse(String(r.contacts_notified_json ?? '[]')),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  createEmergencyEvent(
    input: Omit<EmergencyEvent, 'id' | 'createdAt' | 'updatedAt'>
  ): EmergencyEvent {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO emergency_events (id, user_id, status, method, message, latitude, longitude, location_shared, contacts_notified_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.userId,
        input.status,
        input.method,
        input.message,
        input.latitude,
        input.longitude,
        input.locationShared ? 1 : 0,
        JSON.stringify(input.contactsNotified),
        now,
        now
      );
    return this.listEmergencyEvents(input.userId).find((e) => e.id === id)!;
  }

  updateEmergencyEventStatus(
    id: string,
    userId: string,
    status: 'ACTIVE' | 'SENT' | 'CANCELLED'
  ): EmergencyEvent | null {
    const res = this.db
      .prepare('UPDATE emergency_events SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(status, new Date().toISOString(), id, userId);
    if (res.changes === 0) return null;
    return this.listEmergencyEvents(userId).find((e) => e.id === id) ?? null;
  }

  listSavedPhrases(userId: string): SavedPhrase[] {
    const rows = this.db
      .prepare('SELECT * FROM saved_phrases WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      phrase: String(r.phrase),
      category: String(r.category),
      isQuickButton: Boolean(r.is_quick_button),
      createdAt: String(r.created_at),
    }));
  }

  createSavedPhrase(
    input: Omit<SavedPhrase, 'id' | 'createdAt'>
  ): SavedPhrase {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO saved_phrases (id, user_id, phrase, category, is_quick_button, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.userId, input.phrase, input.category, input.isQuickButton ? 1 : 0, now);
    return this.listSavedPhrases(input.userId).find((p) => p.id === id)!;
  }

  deleteSavedPhrase(id: string, userId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM saved_phrases WHERE id = ? AND user_id = ?')
      .run(id, userId);
    return res.changes > 0;
  }

  listUsersForAdmin(): PublicUser[] {
    const rows = this.db
      .prepare('SELECT * FROM users ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => {
      const prefRow = this.db
        .prepare('SELECT * FROM user_preferences WHERE user_id = ?')
        .get(String(row.id)) as Record<string, unknown> | undefined;
      return {
        id: String(row.id),
        email: String(row.email),
        fullName: String(row.full_name),
        role: row.role as UserRole,
        onboarded: Boolean(row.onboarded),
        createdAt: String(row.created_at),
        preferences: this.mapPreferences(prefRow),
      };
    });
  }

  updateUserRole(userId: string, role: UserRole): PublicUser | null {
    const res = this.db
      .prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?')
      .run(role, new Date().toISOString(), userId);
    if (res.changes === 0) return null;
    return this.getUserById(userId);
  }

  listFeedback(): UserFeedback[] {
    const rows = this.db
      .prepare(
        `SELECT f.*, u.full_name as author_name
         FROM user_feedback f
         LEFT JOIN users u ON f.user_id = u.id
         ORDER BY f.created_at DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: r.user_id ? String(r.user_id) : null,
      authorName: r.author_name ? String(r.author_name) : 'Community Member',
      category: r.category as UserFeedback['category'],
      message: String(r.message),
      rating: Number(r.rating),
      status: r.status as UserFeedback['status'],
      adminNote: r.admin_note ? String(r.admin_note) : null,
      createdAt: String(r.created_at),
    }));
  }

  createFeedback(input: {
    userId: string | null;
    category: UserFeedback['category'];
    message: string;
    rating: number;
  }): UserFeedback {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO user_feedback (id, user_id, category, message, rating, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'OPEN', ?)`
      )
      .run(id, input.userId, input.category, input.message, input.rating, now);
    return this.listFeedback().find((f) => f.id === id)!;
  }

  updateFeedbackStatus(
    id: string,
    status: UserFeedback['status'],
    adminNote?: string
  ): UserFeedback | null {
    const res = this.db
      .prepare(
        `UPDATE user_feedback SET status = ?, admin_note = COALESCE(?, admin_note) WHERE id = ?`
      )
      .run(status, adminNote ?? null, id);
    if (res.changes === 0) return null;
    return this.listFeedback().find((f) => f.id === id) ?? null;
  }

  healthCheck(): boolean {
    const row = this.db.prepare('SELECT 1 as ok').get() as { ok: number } | undefined;
    return row?.ok === 1;
  }
}
