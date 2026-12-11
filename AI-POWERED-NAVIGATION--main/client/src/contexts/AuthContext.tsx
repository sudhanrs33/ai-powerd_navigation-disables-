import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AccessibilityMode, PublicUser, UserPreferences } from '../types';
import { api, getStoredToken, setStoredToken } from '../lib/api';
import { useAccessibility } from './AccessibilityContext';

interface AuthContextValue {
  user: PublicUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<PublicUser>;
  register: (
    email: string,
    password: string,
    fullName: string,
    options?: {
      modes?: AccessibilityMode[];
      onboarded?: boolean;
      onboardingStatus?: 'PENDING' | 'COMPLETED' | 'SKIPPED';
    }
  ) => Promise<PublicUser>;
  logout: () => void;
  refreshUser: () => Promise<PublicUser | null>;
  updatePreferences: (
    prefs: Partial<UserPreferences> & { fullName?: string; onboarded?: boolean }
  ) => Promise<PublicUser>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState<boolean>(() => Boolean(getStoredToken()));
  const { replacePreferences, resetPreferences } = useAccessibility();
  const queryClient = useQueryClient();

  const refreshUser = useCallback(async () => {
    const token = getStoredToken();
    if (!token) return null;
    const { user: loaded } = await api.auth.me();
    setUser(loaded);
    replacePreferences(loaded.preferences);
    return loaded;
  }, [replacePreferences]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    api.auth
      .me()
      .then(({ user: loaded }) => {
        setUser(loaded);
        replacePreferences(loaded.preferences);
      })
      .catch(() => {
        setStoredToken(null);
        setUser(null);
        resetPreferences();
      })
      .finally(() => setLoading(false));
  }, [replacePreferences, resetPreferences]);

  const login = useCallback(
    async (email: string, password: string) => {
      const { user: loggedUser, token } = await api.auth.login({ email, password });
      queryClient.clear();
      setStoredToken(token);
      setUser(loggedUser);
      replacePreferences(loggedUser.preferences);
      return loggedUser;
    },
    [replacePreferences, queryClient]
  );

  const register = useCallback(
    async (
      email: string,
      password: string,
      fullName: string,
      options?: {
        modes?: AccessibilityMode[];
        onboarded?: boolean;
        onboardingStatus?: 'PENDING' | 'COMPLETED' | 'SKIPPED';
      }
    ) => {
      const { user: newUser, token } = await api.auth.register({
        email,
        password,
        fullName,
        ...(options ?? {}),
      });
      queryClient.clear();
      setStoredToken(token);
      setUser(newUser);
      replacePreferences(newUser.preferences);
      return newUser;
    },
    [replacePreferences, queryClient]
  );

  const logout = useCallback(() => {
    setStoredToken(null);
    setUser(null);
    resetPreferences();
    queryClient.clear();
    try {
      localStorage.removeItem('naviguide_active_route');
    } catch {
      // ignore
    }
  }, [resetPreferences, queryClient]);

  const updatePreferences = useCallback(
    async (
      prefs: Partial<UserPreferences> & { fullName?: string; onboarded?: boolean }
    ) => {
      if (!getStoredToken()) {
        throw new Error('Sign in to save preferences to your account.');
      }
      // Persist to backend database first; preserve previous valid config on failure.
      const { user: updated } = await api.auth.updatePreferences(prefs);
      setUser(updated);
      replacePreferences(updated.preferences);
      return updated;
    },
    [replacePreferences]
  );

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      await api.auth.changePassword({ currentPassword, newPassword });
    },
    []
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        register,
        logout,
        refreshUser,
        updatePreferences,
        changePassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
