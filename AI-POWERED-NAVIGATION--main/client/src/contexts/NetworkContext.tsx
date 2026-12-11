import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { api } from '../lib/api';
import { offlineDb } from '../lib/offlineDb';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface NetworkContextValue {
  isOnline: boolean;
  pendingReportsCount: number;
  isSyncing: boolean;
  lastSyncMessage: string | null;
  canInstallPwa: boolean;
  promptInstallPwa: () => Promise<void>;
  refreshPendingCount: () => Promise<void>;
  syncPendingReports: () => Promise<number>;
}

const NetworkContext = createContext<NetworkContextValue | null>(null);

export function NetworkProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingReportsCount, setPendingReportsCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncMessage, setLastSyncMessage] = useState<string | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(
    null
  );

  const refreshPendingCount = useCallback(async () => {
    const list = await offlineDb.getPendingReports();
    setPendingReportsCount(list.length);
  }, []);

  const syncPendingReports = useCallback(async (): Promise<number> => {
    if (!navigator.onLine) return 0;
    const pending = await offlineDb.getPendingReports();
    if (pending.length === 0) return 0;

    setIsSyncing(true);
    try {
      const payload = pending.map((p) => ({
        category: p.category,
        description: p.description,
        latitude: p.latitude,
        longitude: p.longitude,
        address: p.address,
        photo: p.photo,
      }));
      const res = await api.reports.syncBatch(payload);
      await offlineDb.clearPendingReports(pending.map((p) => p.localId));
      setPendingReportsCount(0);
      setLastSyncMessage(`Synced ${res.count} offline report(s) to server.`);
      return res.count;
    } catch {
      return 0;
    } finally {
      setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    refreshPendingCount();
    const handleOnline = () => {
      setIsOnline(true);
      void syncPendingReports();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, [refreshPendingCount, syncPendingReports]);

  const promptInstallPwa = useCallback(async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  }, [installPrompt]);

  return (
    <NetworkContext.Provider
      value={{
        isOnline,
        pendingReportsCount,
        isSyncing,
        lastSyncMessage,
        canInstallPwa: Boolean(installPrompt),
        promptInstallPwa,
        refreshPendingCount,
        syncPendingReports,
      }}
    >
      {children}
    </NetworkContext.Provider>
  );
}

export function useNetwork() {
  const ctx = useContext(NetworkContext);
  if (!ctx) throw new Error('useNetwork must be used inside NetworkProvider');
  return ctx;
}
