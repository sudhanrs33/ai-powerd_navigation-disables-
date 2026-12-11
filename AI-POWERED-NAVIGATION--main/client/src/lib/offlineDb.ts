import { openDB, type DBSchema } from 'idb';
import type {
  AccessibilityFacility,
  ReportCategory,
  ScoredRouteOption,
} from '../types';

export interface PendingOfflineReport {
  localId: string;
  category: ReportCategory;
  description: string;
  latitude: number;
  longitude: number;
  address?: string;
  photo?: { mimeType: string; dataUrl: string };
  createdAt: string;
}

export interface CachedDestination {
  id: string;
  label: string;
  lat: number;
  lng: number;
  savedAt: string;
}

interface NaviGuideDB extends DBSchema {
  pendingReports: {
    key: string;
    value: PendingOfflineReport;
  };
  cachedRoutes: {
    key: string;
    value: {
      id: string;
      originLabel: string;
      destinationLabel: string;
      routes: ScoredRouteOption[];
      cachedAt: string;
    };
  };
  cachedFacilities: {
    key: string;
    value: AccessibilityFacility;
  };
  recentDestinations: {
    key: string;
    value: CachedDestination;
  };
}

const DB_NAME = 'naviguide-offline-db';
const DB_VERSION = 1;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

async function getOfflineDb() {
  if (!hasIndexedDb()) return null;
  return openDB<NaviGuideDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('pendingReports')) {
        db.createObjectStore('pendingReports', { keyPath: 'localId' });
      }
      if (!db.objectStoreNames.contains('cachedRoutes')) {
        db.createObjectStore('cachedRoutes', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('cachedFacilities')) {
        db.createObjectStore('cachedFacilities', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('recentDestinations')) {
        db.createObjectStore('recentDestinations', { keyPath: 'id' });
      }
    },
  });
}

export const offlineDb = {
  async queueReport(report: Omit<PendingOfflineReport, 'localId' | 'createdAt'>) {
    const record: PendingOfflineReport = {
      ...report,
      localId: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toISOString(),
    };
    const db = await getOfflineDb();
    if (!db) return record;
    await db.put('pendingReports', record);
    return record;
  },

  async getPendingReports(): Promise<PendingOfflineReport[]> {
    const db = await getOfflineDb();
    if (!db) return [];
    return db.getAll('pendingReports');
  },

  async clearPendingReports(localIds: string[]) {
    const db = await getOfflineDb();
    if (!db) return;
    const tx = db.transaction('pendingReports', 'readwrite');
    for (const id of localIds) {
      await tx.store.delete(id);
    }
    await tx.done;
  },

  async cacheRoutes(
    originLabel: string,
    destinationLabel: string,
    routes: ScoredRouteOption[]
  ) {
    const db = await getOfflineDb();
    if (!db) return;
    await db.put('cachedRoutes', {
      id: `${originLabel}::${destinationLabel}`,
      originLabel,
      destinationLabel,
      routes,
      cachedAt: new Date().toISOString(),
    });
  },

  async getCachedRoutes() {
    const db = await getOfflineDb();
    if (!db) return [];
    const items = await db.getAll('cachedRoutes');
    return items.sort((a, b) => b.cachedAt.localeCompare(a.cachedAt));
  },

  async cacheFacilities(facilities: AccessibilityFacility[]) {
    const db = await getOfflineDb();
    if (!db) return;
    const tx = db.transaction('cachedFacilities', 'readwrite');
    for (const f of facilities.slice(0, 60)) {
      await tx.store.put(f);
    }
    await tx.done;
  },

  async getCachedFacilities(): Promise<AccessibilityFacility[]> {
    const db = await getOfflineDb();
    if (!db) return [];
    return db.getAll('cachedFacilities');
  },

  async saveRecentDestination(dest: Omit<CachedDestination, 'id' | 'savedAt'>) {
    const db = await getOfflineDb();
    if (!db) return;
    const id = `${dest.lat.toFixed(4)}:${dest.lng.toFixed(4)}`;
    await db.put('recentDestinations', {
      ...dest,
      id,
      savedAt: new Date().toISOString(),
    });
  },

  async getRecentDestinations(): Promise<CachedDestination[]> {
    const db = await getOfflineDb();
    if (!db) return [];
    const list = await db.getAll('recentDestinations');
    return list.sort((a, b) => b.savedAt.localeCompare(a.savedAt)).slice(0, 10);
  },

  async clearAll() {
    const db = await getOfflineDb();
    if (!db) return;
    await Promise.all([
      db.clear('cachedRoutes'),
      db.clear('cachedFacilities'),
      db.clear('recentDestinations'),
    ]);
  },
};
