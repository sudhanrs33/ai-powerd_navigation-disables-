import { PrismaClient } from '@prisma/client';
import {
  AccessibilityFacility,
  AccessibilityMode,
  AccessibilityReport,
  EmergencyEvent,
  FacilityCategory,
  NavigationHistoryItem,
  ObstacleDetectionRecord,
  PublicUser,
  ReportCategory,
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
import type { CreateUserInput, StoredUser } from './sqliteStore.js';

export class PrismaStore {
  private prisma: PrismaClient;

  constructor() {
    this.prisma = new PrismaClient();
  }

  private mapUser(u: {
    id: string;
    email: string;
    fullName: string;
    role: string;
    onboarded: boolean;
    createdAt: Date;
    preferences: {
      modes: string[];
      voiceInstructions: boolean;
      highContrast: boolean;
      largeText: boolean;
      reducedMotion: boolean;
      theme: string;
      preferredLanguage: string;
      alertVolume: number;
      avoidStairs: boolean;
      avoidSteepSlopes: boolean;
      preferRampsElevators: boolean;
      onboardingCompleted?: boolean;
      onboardingStatus?: string;
      profileDetailsJson?: string;
      updatedAt?: Date;
    } | null;
  }): PublicUser {
    let details: Partial<UserPreferences> = {};
    if (u.preferences?.profileDetailsJson) {
      try {
        details = JSON.parse(u.preferences.profileDetailsJson);
      } catch {
        details = {};
      }
    }
    const statusFromCol =
      u.preferences?.onboardingStatus === 'COMPLETED' ||
      u.preferences?.onboardingStatus === 'SKIPPED'
        ? u.preferences.onboardingStatus
        : 'PENDING';
    const defaultAssistantPrefs = {
      naviEnabled: true,
      wakeWordEnabled: true,
      wakePhrase: 'Hey NAVI',
      voiceLanguage: u.preferences?.preferredLanguage === 'hi' ? 'hi-IN' : u.preferences?.preferredLanguage === 'es' ? 'es-ES' : u.preferences?.preferredLanguage === 'fr' ? 'fr-FR' : 'en-US',
      speechSpeed: 0.98,
      voiceName: '',
      cameraAssistanceEnabled: true,
      allowGeminiVision: false,
      gestureCommunicationEnabled: true,
      hapticAlerts: true,
      privacyConsentAccepted: false,
    };
    return {
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      role: u.role as UserRole,
      onboarded: u.onboarded,
      createdAt: u.createdAt.toISOString(),
      preferencesUpdatedAt: u.preferences?.updatedAt
        ? u.preferences.updatedAt.toISOString()
        : u.createdAt.toISOString(),
      preferences: u.preferences
        ? {
            modes: u.preferences.modes as AccessibilityMode[],
            voiceInstructions: u.preferences.voiceInstructions,
            highContrast: u.preferences.highContrast,
            largeText: u.preferences.largeText,
            reducedMotion: u.preferences.reducedMotion,
            theme: u.preferences.theme === 'dark' ? 'dark' : 'light',
            preferredLanguage: u.preferences.preferredLanguage,
            alertVolume: u.preferences.alertVolume,
            avoidStairs: u.preferences.avoidStairs,
            avoidSteepSlopes: u.preferences.avoidSteepSlopes,
            preferRampsElevators: u.preferences.preferRampsElevators,
            onboardingStatus: statusFromCol,
            ...details,
            assistantPreferences: {
              ...defaultAssistantPrefs,
              ...details.assistantPreferences,
            },
          }
        : {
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
          },
    };
  }

  async createUser(input: CreateUserInput): Promise<PublicUser> {
    const initialModes =
      input.modes && input.modes.length > 0 ? input.modes : (['STANDARD'] as AccessibilityMode[]);
    const onboarded = Boolean(input.onboarded);
    const onboardingStatus =
      input.onboardingStatus ?? (onboarded ? 'COMPLETED' : 'PENDING');
    const isBlind =
      initialModes.includes('BLIND') || initialModes.includes('VISUALLY_IMPAIRED');
    const isDeaf = initialModes.includes('DEAF');
    const isNonSpeaking = initialModes.includes('NON_SPEAKING');
    const voiceInstructions = isBlind ? true : isDeaf ? false : true;
    const profileDetailsJson = JSON.stringify({
      onboardingStatus,
      alertSettings: {
        visualAlerts: isDeaf || isNonSpeaking || !isBlind,
        vibrationAlerts: true,
        audioAlerts: isBlind ? true : isDeaf ? false : true,
        flashBanner: isDeaf,
      },
      activeExperience: 'AUTO',
    });
    const user = await this.prisma.user.create({
      data: {
        email: input.email.trim().toLowerCase(),
        passwordHash: hashPassword(input.password),
        fullName: input.fullName.trim(),
        role: input.role ?? 'USER',
        onboarded,
        preferences: {
          create: {
            modes: initialModes as never,
            voiceInstructions,
            onboardingCompleted: onboarded,
            onboardingStatus,
            profileDetailsJson,
          },
        },
      },
      include: { preferences: true },
    });
    return this.mapUser(user);
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const u = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      include: { preferences: true },
    });
    if (!u) return null;
    return {
      ...this.mapUser(u),
      passwordHash: u.passwordHash,
    };
  }

  async getUserById(id: string): Promise<PublicUser | null> {
    const u = await this.prisma.user.findUnique({
      where: { id },
      include: { preferences: true },
    });
    return u ? this.mapUser(u) : null;
  }

  async updateUserPreferences(
    userId: string,
    prefs: Partial<UserPreferences>,
    options?: { fullName?: string; onboarded?: boolean }
  ): Promise<PublicUser | null> {
    const existing = await this.getUserById(userId);
    const merged: UserPreferences = {
      ...(existing?.preferences ?? {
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
      }),
      ...prefs,
    };
    const nextOnboarded =
      options?.onboarded !== undefined ? options.onboarded : existing?.onboarded ?? false;
    const nextOnboardingStatus =
      prefs.onboardingStatus ??
      existing?.preferences.onboardingStatus ??
      (nextOnboarded ? 'COMPLETED' : 'PENDING');
    merged.onboardingStatus = nextOnboardingStatus;
    const profileDetailsJson = JSON.stringify({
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
        ...existing?.preferences.assistantPreferences,
        ...prefs.assistantPreferences,
      },
      otherRequirementsNote: merged.otherRequirementsNote,
      activeExperience: merged.activeExperience,
      onboardingStatus: nextOnboardingStatus,
    });
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(options?.fullName !== undefined ? { fullName: options.fullName } : {}),
        ...(options?.onboarded !== undefined ? { onboarded: options.onboarded } : {}),
        preferences: {
          upsert: {
            create: {
              modes: (prefs.modes ?? ['STANDARD']) as never,
              voiceInstructions: prefs.voiceInstructions ?? true,
              highContrast: prefs.highContrast ?? false,
              largeText: prefs.largeText ?? false,
              reducedMotion: prefs.reducedMotion ?? false,
              theme: prefs.theme ?? 'light',
              preferredLanguage: prefs.preferredLanguage ?? 'en',
              alertVolume: prefs.alertVolume ?? 85,
              avoidStairs: prefs.avoidStairs ?? true,
              avoidSteepSlopes: prefs.avoidSteepSlopes ?? true,
              preferRampsElevators: prefs.preferRampsElevators ?? true,
              onboardingCompleted: nextOnboarded,
              onboardingStatus: nextOnboardingStatus,
              profileDetailsJson,
            },
            update: {
              ...(prefs.modes ? { modes: prefs.modes as never } : {}),
              ...(prefs.voiceInstructions !== undefined
                ? { voiceInstructions: prefs.voiceInstructions }
                : {}),
              ...(prefs.highContrast !== undefined ? { highContrast: prefs.highContrast } : {}),
              ...(prefs.largeText !== undefined ? { largeText: prefs.largeText } : {}),
              ...(prefs.reducedMotion !== undefined ? { reducedMotion: prefs.reducedMotion } : {}),
              ...(prefs.theme !== undefined ? { theme: prefs.theme } : {}),
              ...(prefs.preferredLanguage !== undefined
                ? { preferredLanguage: prefs.preferredLanguage }
                : {}),
              ...(prefs.alertVolume !== undefined ? { alertVolume: prefs.alertVolume } : {}),
              ...(prefs.avoidStairs !== undefined ? { avoidStairs: prefs.avoidStairs } : {}),
              ...(prefs.avoidSteepSlopes !== undefined
                ? { avoidSteepSlopes: prefs.avoidSteepSlopes }
                : {}),
              ...(prefs.preferRampsElevators !== undefined
                ? { preferRampsElevators: prefs.preferRampsElevators }
                : {}),
              ...(options?.onboarded !== undefined
                ? { onboardingCompleted: options.onboarded }
                : {}),
              ...(prefs.onboardingStatus !== undefined
                ? { onboardingStatus: prefs.onboardingStatus }
                : {}),
              profileDetailsJson,
            },
          },
        },
      },
      include: { preferences: true },
    });
    return this.mapUser(updated);
  }

  async updateUserPassword(userId: string, newPassword: string): Promise<boolean> {
    const res = await this.prisma.user.updateMany({
      where: { id: userId },
      data: { passwordHash: hashPassword(newPassword) },
    });
    return res.count > 0;
  }

  async listFacilities(filters?: {
    category?: FacilityCategory;
    lat?: number;
    lng?: number;
    radiusMeters?: number;
  }): Promise<AccessibilityFacility[]> {
    const rows = await this.prisma.accessibilityFacility.findMany({
      where: filters?.category ? { category: filters.category } : undefined,
      orderBy: { createdAt: 'desc' },
    });
    const mapped: AccessibilityFacility[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category as FacilityCategory,
      address: r.address,
      latitude: r.latitude,
      longitude: r.longitude,
      details: r.details,
      verificationStatus: r.verificationStatus as VerificationStatus,
      source: r.source as 'VERIFIED' | 'COMMUNITY' | 'OSM',
      reviews: JSON.parse(r.reviewsJson || '[]'),
      submittedById: r.submittedById,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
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

  async createFacility(input: {
    name: string;
    category: FacilityCategory;
    address: string;
    latitude: number;
    longitude: number;
    details: string;
    submittedById: string | null;
  }): Promise<AccessibilityFacility> {
    const r = await this.prisma.accessibilityFacility.create({
      data: {
        name: input.name,
        category: input.category,
        address: input.address,
        latitude: input.latitude,
        longitude: input.longitude,
        details: input.details,
        submittedById: input.submittedById,
      },
    });
    return {
      id: r.id,
      name: r.name,
      category: r.category as FacilityCategory,
      address: r.address,
      latitude: r.latitude,
      longitude: r.longitude,
      details: r.details,
      verificationStatus: r.verificationStatus as VerificationStatus,
      source: r.source as 'VERIFIED' | 'COMMUNITY' | 'OSM',
      reviews: [],
      submittedById: r.submittedById,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async addFacilityReview(
    facilityId: string,
    review: { authorName: string; rating: number; comment: string }
  ): Promise<AccessibilityFacility | null> {
    const existing = await this.prisma.accessibilityFacility.findUnique({ where: { id: facilityId } });
    if (!existing) return null;
    const reviews = JSON.parse(existing.reviewsJson || '[]');
    reviews.unshift({
      id: crypto.randomUUID(),
      ...review,
      createdAt: new Date().toISOString(),
    });
    const r = await this.prisma.accessibilityFacility.update({
      where: { id: facilityId },
      data: { reviewsJson: JSON.stringify(reviews) },
    });
    return {
      id: r.id,
      name: r.name,
      category: r.category as FacilityCategory,
      address: r.address,
      latitude: r.latitude,
      longitude: r.longitude,
      details: r.details,
      verificationStatus: r.verificationStatus as VerificationStatus,
      source: r.source as 'VERIFIED' | 'COMMUNITY' | 'OSM',
      reviews,
      submittedById: r.submittedById,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async updateFacilityStatus(
    facilityId: string,
    status: VerificationStatus
  ): Promise<AccessibilityFacility | null> {
    const r = await this.prisma.accessibilityFacility.update({
      where: { id: facilityId },
      data: {
        verificationStatus: status,
        ...(status === 'VERIFIED' ? { source: 'VERIFIED' } : {}),
      },
    });
    return {
      id: r.id,
      name: r.name,
      category: r.category as FacilityCategory,
      address: r.address,
      latitude: r.latitude,
      longitude: r.longitude,
      details: r.details,
      verificationStatus: r.verificationStatus as VerificationStatus,
      source: r.source as 'VERIFIED' | 'COMMUNITY' | 'OSM',
      reviews: JSON.parse(r.reviewsJson || '[]'),
      submittedById: r.submittedById,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async listReports(filters?: {
    status?: VerificationStatus;
    lat?: number;
    lng?: number;
    radiusMeters?: number;
  }): Promise<AccessibilityReport[]> {
    const rows = await this.prisma.accessibilityReport.findMany({
      where: filters?.status ? { verificationStatus: filters.status } : undefined,
      include: { photos: true, user: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const mapped: AccessibilityReport[] = rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      reporterName: r.user?.fullName ?? 'Community Member',
      category: r.category as ReportCategory,
      description: r.description,
      latitude: r.latitude,
      longitude: r.longitude,
      address: r.address,
      verificationStatus: r.verificationStatus as VerificationStatus,
      adminNote: r.adminNote,
      photos: r.photos.map((p) => ({
        id: p.id,
        reportId: p.reportId,
        mimeType: p.mimeType,
        dataUrl: p.dataUrl,
        createdAt: p.createdAt.toISOString(),
      })),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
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

  async createReport(input: {
    userId: string | null;
    category: ReportCategory;
    description: string;
    latitude: number;
    longitude: number;
    address?: string;
    photo?: { mimeType: string; dataUrl: string };
  }): Promise<AccessibilityReport> {
    const r = await this.prisma.accessibilityReport.create({
      data: {
        userId: input.userId,
        category: input.category,
        description: input.description,
        latitude: input.latitude,
        longitude: input.longitude,
        address: input.address ?? '',
        photos: input.photo
          ? { create: { mimeType: input.photo.mimeType, dataUrl: input.photo.dataUrl } }
          : undefined,
      },
      include: { photos: true, user: { select: { fullName: true } } },
    });
    return {
      id: r.id,
      userId: r.userId,
      reporterName: r.user?.fullName ?? 'Community Member',
      category: r.category as ReportCategory,
      description: r.description,
      latitude: r.latitude,
      longitude: r.longitude,
      address: r.address,
      verificationStatus: r.verificationStatus as VerificationStatus,
      adminNote: r.adminNote,
      photos: r.photos.map((p) => ({
        id: p.id,
        reportId: p.reportId,
        mimeType: p.mimeType,
        dataUrl: p.dataUrl,
        createdAt: p.createdAt.toISOString(),
      })),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async updateReportStatus(
    reportId: string,
    status: VerificationStatus,
    adminNote?: string
  ): Promise<AccessibilityReport | null> {
    const r = await this.prisma.accessibilityReport.update({
      where: { id: reportId },
      data: {
        verificationStatus: status,
        ...(adminNote !== undefined ? { adminNote } : {}),
      },
      include: { photos: true, user: { select: { fullName: true } } },
    });
    return {
      id: r.id,
      userId: r.userId,
      reporterName: r.user?.fullName ?? 'Community Member',
      category: r.category as ReportCategory,
      description: r.description,
      latitude: r.latitude,
      longitude: r.longitude,
      address: r.address,
      verificationStatus: r.verificationStatus as VerificationStatus,
      adminNote: r.adminNote,
      photos: r.photos.map((p) => ({
        id: p.id,
        reportId: p.reportId,
        mimeType: p.mimeType,
        dataUrl: p.dataUrl,
        createdAt: p.createdAt.toISOString(),
      })),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async saveRouteRecord(input: {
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
  }): Promise<string> {
    const r = await this.prisma.routeRecord.create({ data: input });
    return r.id;
  }

  async listNavigationHistory(userId: string): Promise<NavigationHistoryItem[]> {
    const rows = await this.prisma.navigationHistory.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      routeId: r.routeId,
      originLabel: r.originLabel,
      destinationLabel: r.destinationLabel,
      destinationLat: r.destinationLat,
      destinationLng: r.destinationLng,
      mode: r.mode as AccessibilityMode,
      routeProfile: r.routeProfile as 'SAFEST' | 'FASTEST' | 'BALANCED',
      distanceMeters: r.distanceMeters,
      durationSeconds: r.durationSeconds,
      accessibilityScore: r.accessibilityScore,
      reroutedCount: r.reroutedCount,
      completed: r.completed,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async createNavigationHistory(
    input: Omit<NavigationHistoryItem, 'id' | 'createdAt'>
  ): Promise<NavigationHistoryItem> {
    const r = await this.prisma.navigationHistory.create({ data: input });
    return {
      ...input,
      id: r.id,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async clearNavigationHistory(userId: string): Promise<number> {
    const res = await this.prisma.navigationHistory.deleteMany({
      where: { userId },
    });
    return res.count;
  }

  async listSavedDestinations(userId: string): Promise<SavedDestination[]> {
    const rows = await this.prisma.savedDestination.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  async createSavedDestination(
    input: Omit<SavedDestination, 'id' | 'createdAt'>
  ): Promise<SavedDestination> {
    const r = await this.prisma.savedDestination.create({ data: input });
    return { ...r, createdAt: r.createdAt.toISOString() };
  }

  async deleteSavedDestination(id: string, userId: string): Promise<boolean> {
    const res = await this.prisma.savedDestination.deleteMany({ where: { id, userId } });
    return res.count > 0;
  }

  async logDetection(
    input: Omit<ObstacleDetectionRecord, 'id' | 'createdAt'>
  ): Promise<ObstacleDetectionRecord> {
    const r = await this.prisma.obstacleDetection.create({ data: input });
    return { ...input, id: r.id, createdAt: r.createdAt.toISOString() };
  }

  async listDetections(userId?: string | null): Promise<ObstacleDetectionRecord[]> {
    const rows = await this.prisma.obstacleDetection.findMany({
      where: userId ? { userId } : { userId: null },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      label: r.label,
      confidence: r.confidence,
      position: r.position as 'LEFT' | 'CENTER' | 'RIGHT',
      source: r.source as 'TFJS_COCO_SSD' | 'SIMULATED_DEMO',
      latitude: r.latitude,
      longitude: r.longitude,
      snapshotNote: r.snapshotNote,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async logAdminAction(input: {
    adminId: string;
    action: string;
    targetType: string;
    targetId: string;
    note: string | null;
  }): Promise<void> {
    await this.prisma.adminAuditLog.create({ data: input });
  }

  async getAdminDashboardStats() {
    const [
      registeredUsers,
      totalReports,
      verifiedReports,
      unresolvedObstacles,
      totalFacilities,
      verifiedFacilities,
      recentActivity,
      allReports,
      allFacilities,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.accessibilityReport.count(),
      this.prisma.accessibilityReport.count({ where: { verificationStatus: 'VERIFIED' } }),
      this.prisma.accessibilityReport.count({
        where: { verificationStatus: { in: ['PENDING', 'VERIFIED'] } },
      }),
      this.prisma.accessibilityFacility.count(),
      this.prisma.accessibilityFacility.count({ where: { verificationStatus: 'VERIFIED' } }),
      this.prisma.adminAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 15 }),
      this.prisma.accessibilityReport.findMany({
        select: { address: true, latitude: true, longitude: true },
      }),
      this.prisma.accessibilityFacility.findMany({ select: { category: true } }),
    ]);

    const areaMap = new Map<string, number>();
    for (const r of allReports) {
      const key = r.address || `${r.latitude.toFixed(3)}, ${r.longitude.toFixed(3)}`;
      areaMap.set(key, (areaMap.get(key) ?? 0) + 1);
    }
    const mostReportedAreas = [...areaMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([area, count]) => ({ area, count }));

    const catMap = new Map<string, number>();
    for (const f of allFacilities) {
      catMap.set(f.category, (catMap.get(f.category) ?? 0) + 1);
    }
    const facilityByCategory = [...catMap.entries()].map(([category, count]) => ({
      category,
      count,
    }));

    return {
      registeredUsers,
      totalReports,
      verifiedReports,
      unresolvedObstacles,
      totalFacilities,
      verifiedFacilities,
      mostReportedAreas,
      facilityByCategory,
      recentActivity: recentActivity.map((a) => ({
        ...a,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  async listTrustedContacts(userId: string): Promise<TrustedContact[]> {
    const rows = await this.prisma.trustedContact.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      contactName: r.contactName,
      contactDetails: r.contactDetails,
      relationship: r.relationship,
      permissionSettings: JSON.parse(r.permissionSettingsJson || '{"shareLocation":true,"allowEmergencyAlerts":true}'),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async createTrustedContact(
    input: Omit<TrustedContact, 'id' | 'createdAt'>
  ): Promise<TrustedContact> {
    const r = await this.prisma.trustedContact.create({
      data: {
        userId: input.userId,
        contactName: input.contactName,
        contactDetails: input.contactDetails,
        relationship: input.relationship,
        permissionSettingsJson: JSON.stringify(input.permissionSettings),
      },
    });
    return {
      id: r.id,
      userId: r.userId,
      contactName: r.contactName,
      contactDetails: r.contactDetails,
      relationship: r.relationship,
      permissionSettings: input.permissionSettings,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async deleteTrustedContact(id: string, userId: string): Promise<boolean> {
    const res = await this.prisma.trustedContact.deleteMany({ where: { id, userId } });
    return res.count > 0;
  }

  async listEmergencyEvents(userId: string): Promise<EmergencyEvent[]> {
    const rows = await this.prisma.emergencyEvent.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      status: r.status as EmergencyEvent['status'],
      method: r.method as EmergencyEvent['method'],
      message: r.message,
      latitude: r.latitude,
      longitude: r.longitude,
      locationShared: r.locationShared,
      contactsNotified: JSON.parse(r.contactsNotifiedJson || '[]'),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async createEmergencyEvent(
    input: Omit<EmergencyEvent, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<EmergencyEvent> {
    const r = await this.prisma.emergencyEvent.create({
      data: {
        userId: input.userId,
        status: input.status,
        method: input.method,
        message: input.message,
        latitude: input.latitude,
        longitude: input.longitude,
        locationShared: input.locationShared,
        contactsNotifiedJson: JSON.stringify(input.contactsNotified),
      },
    });
    return {
      ...input,
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async updateEmergencyEventStatus(
    id: string,
    userId: string,
    status: 'ACTIVE' | 'SENT' | 'CANCELLED'
  ): Promise<EmergencyEvent | null> {
    const existing = await this.prisma.emergencyEvent.findFirst({ where: { id, userId } });
    if (!existing) return null;
    const r = await this.prisma.emergencyEvent.update({
      where: { id },
      data: { status },
    });
    return {
      id: r.id,
      userId: r.userId,
      status: r.status as EmergencyEvent['status'],
      method: r.method as EmergencyEvent['method'],
      message: r.message,
      latitude: r.latitude,
      longitude: r.longitude,
      locationShared: r.locationShared,
      contactsNotified: JSON.parse(r.contactsNotifiedJson || '[]'),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async listSavedPhrases(userId: string): Promise<SavedPhrase[]> {
    const rows = await this.prisma.savedPhrase.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  async createSavedPhrase(input: Omit<SavedPhrase, 'id' | 'createdAt'>): Promise<SavedPhrase> {
    const r = await this.prisma.savedPhrase.create({ data: input });
    return { ...r, createdAt: r.createdAt.toISOString() };
  }

  async deleteSavedPhrase(id: string, userId: string): Promise<boolean> {
    const res = await this.prisma.savedPhrase.deleteMany({ where: { id, userId } });
    return res.count > 0;
  }

  async listUsersForAdmin(): Promise<PublicUser[]> {
    const rows = await this.prisma.user.findMany({
      include: { preferences: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((u) => this.mapUser(u));
  }

  async updateUserRole(userId: string, role: UserRole): Promise<PublicUser | null> {
    const u = await this.prisma.user.update({
      where: { id: userId },
      data: { role },
      include: { preferences: true },
    });
    return this.mapUser(u);
  }

  async listFeedback(): Promise<UserFeedback[]> {
    const rows = await this.prisma.userFeedback.findMany({
      include: { user: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      authorName: r.user?.fullName ?? 'Community Member',
      category: r.category as UserFeedback['category'],
      message: r.message,
      rating: r.rating,
      status: r.status as UserFeedback['status'],
      adminNote: r.adminNote,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async createFeedback(input: {
    userId: string | null;
    category: UserFeedback['category'];
    message: string;
    rating: number;
  }): Promise<UserFeedback> {
    const r = await this.prisma.userFeedback.create({
      data: {
        userId: input.userId,
        category: input.category,
        message: input.message,
        rating: input.rating,
      },
      include: { user: { select: { fullName: true } } },
    });
    return {
      id: r.id,
      userId: r.userId,
      authorName: r.user?.fullName ?? 'Community Member',
      category: r.category as UserFeedback['category'],
      message: r.message,
      rating: r.rating,
      status: r.status as UserFeedback['status'],
      adminNote: r.adminNote,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async updateFeedbackStatus(
    id: string,
    status: UserFeedback['status'],
    adminNote?: string
  ): Promise<UserFeedback | null> {
    const r = await this.prisma.userFeedback.update({
      where: { id },
      data: { status, ...(adminNote !== undefined ? { adminNote } : {}) },
      include: { user: { select: { fullName: true } } },
    });
    return {
      id: r.id,
      userId: r.userId,
      authorName: r.user?.fullName ?? 'Community Member',
      category: r.category as UserFeedback['category'],
      message: r.message,
      rating: r.rating,
      status: r.status as UserFeedback['status'],
      adminNote: r.adminNote,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async healthCheck(): Promise<boolean> {
    await this.prisma.$queryRaw`SELECT 1`;
    return true;
  }

  async ensureSeeded(): Promise<void> {
    const existingUsers = await this.prisma.user.count();
    if (existingUsers === 0) {
      const admin = await this.prisma.user.create({
        data: {
          email: 'admin@naviguide.ai',
          passwordHash: hashPassword('AdminPass123!'),
          fullName: 'NaviGuide Admin',
          role: 'ADMIN',
          onboarded: true,
          preferences: { create: { modes: ['STANDARD'] } },
        },
      });
      const alex = await this.prisma.user.create({
        data: {
          email: 'alex@naviguide.ai',
          passwordHash: hashPassword('DemoPass123!'),
          fullName: 'Alex Rivera',
          role: 'USER',
          onboarded: true,
          preferences: { create: { modes: ['WHEELCHAIR'] } },
        },
      });
      await this.prisma.user.create({
        data: {
          email: 'deaf@naviguide.ai',
          passwordHash: hashPassword('DemoPass123!'),
          fullName: 'Maya Chen',
          role: 'USER',
          onboarded: true,
          preferences: {
            create: {
              modes: ['DEAF'],
              voiceInstructions: false,
              profileDetailsJson: JSON.stringify({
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
              }),
            },
          },
        },
      });
      await this.prisma.user.create({
        data: {
          email: 'blind@naviguide.ai',
          passwordHash: hashPassword('DemoPass123!'),
          fullName: 'David Okafor',
          role: 'USER',
          onboarded: true,
          preferences: {
            create: {
              modes: ['BLIND'],
              voiceInstructions: true,
              profileDetailsJson: JSON.stringify({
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
              }),
            },
          },
        },
      });
      await this.prisma.user.create({
        data: {
          email: 'nonspeaking@naviguide.ai',
          passwordHash: hashPassword('DemoPass123!'),
          fullName: 'Samira Patel',
          role: 'USER',
          onboarded: true,
          preferences: {
            create: {
              modes: ['NON_SPEAKING'],
              voiceInstructions: true,
              profileDetailsJson: JSON.stringify({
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
              }),
            },
          },
        },
      });
      void admin;

      const facCount = await this.prisma.accessibilityFacility.count();
      if (facCount === 0) {
        await this.prisma.accessibilityFacility.createMany({
          data: [
            {
              name: 'Central Civic Hospital — Step-Free East Entrance',
              category: 'HOSPITAL',
              address: '100 Civic Center Plaza',
              latitude: 37.7793,
              longitude: -122.4192,
              details: 'Automatic sliding doors, 1:12 concrete ramp, tactile guide path, 24/7 accessible emergency drop-off.',
              verificationStatus: 'VERIFIED',
              source: 'VERIFIED',
              submittedById: alex.id,
            },
            {
              name: 'Metro Transit Station — North Elevator & Tactile Platform',
              category: 'ELEVATOR',
              address: 'Market St & 8th St',
              latitude: 37.7776,
              longitude: -122.4148,
              details: 'Braille elevator controls, audio floor announcements, tactile paving along platform edge.',
              verificationStatus: 'VERIFIED',
              source: 'VERIFIED',
              submittedById: alex.id,
            },
            {
              name: 'Civic Library Accessible Restroom & Ramp',
              category: 'ACCESSIBLE_RESTROOM',
              address: '100 Larkin St',
              latitude: 37.7785,
              longitude: -122.4159,
              details: 'Ground-floor spacious unisex accessible restroom with grab bars and emergency pull cord.',
              verificationStatus: 'VERIFIED',
              source: 'VERIFIED',
              submittedById: alex.id,
            },
            {
              name: 'Market & 7th Audible Tactile Pedestrian Crossing',
              category: 'PEDESTRIAN_CROSSING',
              address: 'Market St & 7th St',
              latitude: 37.779,
              longitude: -122.4131,
              details: 'Vibrotactile push button, audible walk beacon, high-visibility zebra markings, flush curb cuts.',
              verificationStatus: 'VERIFIED',
              source: 'VERIFIED',
              submittedById: alex.id,
            },
          ],
        });
      }

      const repCount = await this.prisma.accessibilityReport.count();
      if (repCount === 0) {
        await this.prisma.accessibilityReport.createMany({
          data: [
            {
              userId: alex.id,
              category: 'CONSTRUCTION_BARRIER',
              description: 'Sidewalk narrowed to <75cm by utility scaffolding; temporary tactile cone barrier placed.',
              latitude: 37.7781,
              longitude: -122.4172,
              address: 'Polk St near Grove St',
              verificationStatus: 'VERIFIED',
            },
            {
              userId: alex.id,
              category: 'NON_FUNCTIONAL_ELEVATOR',
              description: 'South mezzanine elevator out of service for maintenance; north elevator operational.',
              latitude: 37.7771,
              longitude: -122.4152,
              address: 'Civic Center Station South',
              verificationStatus: 'PENDING',
            },
          ],
        });
      }
    }
  }
}
