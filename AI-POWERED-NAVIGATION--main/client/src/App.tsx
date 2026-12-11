import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AccessibilityProvider } from './contexts/AccessibilityContext';
import { AssistantProvider } from './contexts/AssistantContext';
import { AuthProvider } from './contexts/AuthContext';
import { NetworkProvider } from './contexts/NetworkContext';
import { AiAssistantWidget } from './components/assistant/AiAssistantWidget';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { DashboardPage } from './pages/DashboardPage';
import { RoutePlannerPage } from './pages/RoutePlannerPage';
import { LiveNavigationPage } from './pages/LiveNavigationPage';
import { VisionAssistantPage } from './pages/VisionAssistantPage';
import { FacilitiesPage } from './pages/FacilitiesPage';
import { ReportsPage } from './pages/ReportsPage';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { SignLanguagePage } from './pages/SignLanguagePage';
import { EmergencyPage } from './pages/EmergencyPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AccessibilityProvider>
        <AuthProvider>
          <NetworkProvider>
            <AssistantProvider>
              <BrowserRouter>
                <Routes>
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/auth" element={<AuthPage />} />
                  <Route path="/login" element={<AuthPage defaultMode="login" />} />
                  <Route path="/register" element={<AuthPage defaultMode="register" />} />
                  <Route path="/onboarding" element={<OnboardingPage />} />
                  <Route path="/dashboard" element={<DashboardPage />} />
                  <Route path="/routes" element={<RoutePlannerPage />} />
                  <Route path="/navigate" element={<LiveNavigationPage />} />
                  <Route path="/vision" element={<VisionAssistantPage />} />
                  <Route path="/facilities" element={<FacilitiesPage />} />
                  <Route path="/reports" element={<ReportsPage />} />
                  <Route path="/history" element={<HistoryPage />} />
                  <Route path="/sign-language" element={<SignLanguagePage />} />
                  <Route path="/emergency" element={<EmergencyPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/admin" element={<AdminDashboardPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
                <AiAssistantWidget isGlobalHost />
              </BrowserRouter>
            </AssistantProvider>
          </NetworkProvider>
        </AuthProvider>
      </AccessibilityProvider>
    </QueryClientProvider>
  );
}

export default App;
