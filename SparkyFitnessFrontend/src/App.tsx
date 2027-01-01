import type React from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useState, useEffect, Suspense } from 'react';
import {
  PreferencesProvider,
  usePreferences,
} from '@/contexts/PreferencesContext';
import { ChatbotVisibilityProvider } from '@/contexts/ChatbotVisibilityContext';
import { ChatToolCategoriesProvider } from '@/contexts/ChatToolCategoriesContext';
import LanguageHandler from '@/components/LanguageHandler';
import { WaterContainerProvider } from '@/contexts/WaterContainerContext';
import {
  ActiveUserProvider,
  useActiveUser,
} from '@/contexts/ActiveUserContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import DraggableChatbotButton from '@/components/DraggableChatbotButton';
import AboutDialog from '@/components/AboutDialog';
import NewReleaseDialog, { ReleaseInfo } from '@/components/NewReleaseDialog';
import AnnouncementDialog, {
  AnnouncementInfo,
} from '@/components/AnnouncementDialog';
import AppSetup from '@/components/AppSetup';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  createBrowserRouter,
  RouterProvider,
  Outlet,
  useNavigate,
  Navigate,
  useOutletContext,
} from 'react-router-dom';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import MfaRequirementGate from '@/components/MfaRequirementGate';
import { useInviteAcrossSignIn } from '@/hooks/Challenges/useInviteAcrossSignIn';
import { useSharedMealAcrossSignIn } from '@/hooks/Foods/useSharedMealAcrossSignIn';
import OidcCallback from '@/components/OidcCallback';
import { FeatureRoute } from '@/components/FeatureRoute';
import { SeasonalLayer } from '@/components/seasonal/SeasonalLayer';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import {
  useCurrentVersionQuery,
  useInvalidateGithubVersion,
} from './hooks/useGeneralQueries';
import {
  RootErrorBoundary,
  RouteErrorBoundary,
} from './pages/Errors/ErrorComponents';
import { error as logError } from '@/utils/logging';
import { getUserLoggingLevel } from '@/utils/userPreferences.ts';
import { lazyWithChunkRecovery } from '@/utils/chunkRecovery';
import { useTranslation } from 'react-i18next';
const Auth = lazyWithChunkRecovery(() => import('@/pages/Auth/Auth'));
const OAuthConsent = lazyWithChunkRecovery(
  () => import('@/pages/Auth/OAuthConsent')
);
const AcceptInvite = lazyWithChunkRecovery(
  () => import('@/pages/Auth/AcceptInvite')
);
const LiveShare = lazyWithChunkRecovery(
  () => import('@/pages/LiveShare/LiveShare')
);
const ForgotPassword = lazyWithChunkRecovery(
  () => import('@/pages/Auth/ForgotPassword')
);
const ResetPassword = lazyWithChunkRecovery(
  () => import('@/pages/Auth/ResetPassword')
);
const VerifyEmail = lazyWithChunkRecovery(
  () => import('@/pages/Auth/VerifyEmail')
);
const Index = lazyWithChunkRecovery(() => import('@/pages/Index'));
const Diary = lazyWithChunkRecovery(() => import('@/pages/Diary/Diary'));
const Journal = lazyWithChunkRecovery(() => import('@/pages/Journal/Journal'));
const CheckIn = lazyWithChunkRecovery(() => import('./pages/CheckIn/CheckIn'));
const FoodDatabaseManager = lazyWithChunkRecovery(
  () => import('./pages/Foods/Foods')
);
const Reports = lazyWithChunkRecovery(() => import('./pages/Reports/Reports'));
const Labs = lazyWithChunkRecovery(() => import('./pages/Labs/Labs'));
const Injuries = lazyWithChunkRecovery(
  () => import('./pages/Injuries/Injuries')
);
const InjuryDetail = lazyWithChunkRecovery(
  () => import('./pages/Injuries/InjuryDetail')
);
const Immunizations = lazyWithChunkRecovery(
  () => import('./pages/Immunizations/Immunizations')
);
const Social = lazyWithChunkRecovery(() => import('./pages/Social/Social'));
const Challenges = lazyWithChunkRecovery(
  () => import('./pages/Challenges/Challenges')
);
const Achievements = lazyWithChunkRecovery(
  () => import('./pages/Achievements/Achievements')
);
const SharedMealLink = lazyWithChunkRecovery(
  () => import('./pages/Foods/SharedMealLink')
);
const ChallengeJoinLink = lazyWithChunkRecovery(
  () => import('./pages/Challenges/ChallengeJoinLink')
);
const Symptoms = lazyWithChunkRecovery(
  () => import('./pages/Symptoms/Symptoms')
);
const Medications = lazyWithChunkRecovery(
  () => import('./pages/Medications/Medications')
);
const CyclePage = lazyWithChunkRecovery(
  () => import('./pages/Cycle/CyclePage')
);
const ExerciseDatabaseManager = lazyWithChunkRecovery(
  () => import('./pages/Exercises/Exercises')
);
const TrainingCalendar = lazyWithChunkRecovery(
  () => import('./pages/Exercises/TrainingCalendar/TrainingCalendar')
);
const TrainingPrograms = lazyWithChunkRecovery(
  () => import('./pages/Exercises/TrainingPrograms/TrainingPrograms')
);
const WorkoutSplits = lazyWithChunkRecovery(
  () => import('./pages/Exercises/WorkoutSplits/WorkoutSplits')
);
const WorkoutFinder = lazyWithChunkRecovery(
  () => import('./pages/Exercises/WorkoutSplits/WorkoutFinder')
);
const WorkoutPlaybackPage = lazyWithChunkRecovery(
  () => import('./pages/Diary/WorkoutPlaybackPage')
);
const GoalsSettings = lazyWithChunkRecovery(
  () => import('./pages/Goals/Goals')
);
const Settings = lazyWithChunkRecovery(
  () => import('./pages/Settings/SettingsPage')
);
const AdminPage = lazyWithChunkRecovery(() => import('./pages/Admin/Admin'));
const UserManagement = lazyWithChunkRecovery(
  () => import('@/pages/Admin/UserManagement')
);
const AuthenticationSettings = lazyWithChunkRecovery(
  () => import('@/pages/Admin/AuthenticationSettings')
);
const NotFound = lazyWithChunkRecovery(() => import('@/pages/Errors/NotFound'));
const WithingsCallback = lazyWithChunkRecovery(
  () => import('@/pages/Integrations/WithingsCallback')
);
const FitbitCallback = lazyWithChunkRecovery(
  () => import('@/pages/Integrations/FitbitCallback')
);
const OuraCallback = lazyWithChunkRecovery(
  () => import('@/pages/Integrations/OuraCallback')
);
const HuaweiCallback = lazyWithChunkRecovery(
  () => import('@/pages/Integrations/HuaweiCallback')
);
const DexcomCallback = lazyWithChunkRecovery(
  () => import('@/pages/Integrations/DexcomCallback')
);
const GoogleHealthCallback = lazyWithChunkRecovery(
  () => import('@/pages/Integrations/GoogleHealthCallback')
);
const PolarCallback = lazyWithChunkRecovery(
  () => import('@/pages/Integrations/PolarCallback')
);
const CorosCallback = lazyWithChunkRecovery(
  () => import('@/pages/Integrations/CorosCallback')
);
const StravaCallback = lazyWithChunkRecovery(
  () => import('@/pages/Integrations/StravaCallback')
);

const PrivateRoute = ({ children }: { children: React.ReactNode }) => {
  const { t } = useTranslation();
  const { user, loading } = useAuth();
  // A signed-out invite link resumes its join after sign-in.
  useInviteAcrossSignIn(!!user, loading);
  useSharedMealAcrossSignIn(!!user, loading);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        {t('common.loading', 'Loading...')}
      </div>
    );
  }

  return user ? <>{children}</> : <Navigate to="/login" />;
};

const OAuthConsentRoute = () => {
  const { t } = useTranslation();
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        {t('common.loading', 'Loading...')}
      </div>
    );
  }

  return user ? (
    <OAuthConsent />
  ) : (
    <Navigate to={{ pathname: '/login', search: window.location.search }} />
  );
};

const PermissionRoute = ({
  permission,
  children,
}: {
  permission: string;
  children: React.ReactNode;
}) => {
  const { hasPermission } = useActiveUser();

  if (hasPermission(permission)) {
    return <>{children}</>;
  }

  return <Navigate to="/" />;
};
export const ComponentFallback = () => {
  return <></>;
};
const Root = () => {
  const { t } = useTranslation();
  const [showAboutDialog, setShowAboutDialog] = useState(false);
  const [latestRelease, setLatestRelease] = useState<ReleaseInfo | null>(null);
  const [showNewReleaseDialog, setShowNewReleaseDialog] = useState(false);
  const [announcement, setAnnouncement] = useState<AnnouncementInfo | null>(
    null
  );
  const [showAnnouncementDialog, setShowAnnouncementDialog] = useState(false);
  const { data: appVersion } = useCurrentVersionQuery();
  const navigate = useNavigate();
  const invalidateGithubVersion = useInvalidateGithubVersion();

  const handleShowNewReleaseDialog = () => {
    invalidateGithubVersion();
    setShowNewReleaseDialog(true);
  };

  const handleDismissRelease = (version: string) => {
    localStorage.setItem('dismissedReleaseVersion', version);
    setShowNewReleaseDialog(false);
  };

  const handleDismissAnnouncement = (id: string) => {
    localStorage.setItem('dismissedAnnouncementId', id);
    setShowAnnouncementDialog(false);
  };

  useEffect(() => {
    if (window.location.pathname.includes('//')) {
      const normalizedPath = window.location.pathname.replace(/\/+/g, '/');
      navigate(normalizedPath + window.location.search, { replace: true });
    }
  }, [navigate]);

  return (
    <AuthProvider>
      <MfaRequirementGate>
        <TooltipProvider>
          <PreferencesProvider>
            <ThemeProvider>
              <ActiveUserProvider>
                <WaterContainerProvider>
                  <LanguageHandler />
                  <SeasonalLayer />
                  <AppSetup
                    setLatestRelease={setLatestRelease}
                    setShowNewReleaseDialog={setShowNewReleaseDialog}
                    setAnnouncement={setAnnouncement}
                    setShowAnnouncementDialog={setShowAnnouncementDialog}
                  />
                  <Suspense
                    fallback={
                      <div className="min-h-screen flex items-center justify-center">
                        {t('app.loadingSite', 'Loading Site...')}
                      </div>
                    }
                  >
                    <Outlet
                      context={{
                        setShowAboutDialog,
                        setShowNewReleaseDialog: handleShowNewReleaseDialog,
                      }}
                    />
                  </Suspense>
                  <ErrorBoundary
                    fallback={<ComponentFallback />}
                    onError={(error, { componentStack }) => {
                      logError(
                        getUserLoggingLevel(),
                        'DraggableChatbotButton failed:',
                        error,
                        componentStack
                      );
                    }}
                  >
                    <DraggableChatbotButton />
                  </ErrorBoundary>
                  <ErrorBoundary
                    fallback={<ComponentFallback />}
                    onError={(error, { componentStack }) => {
                      logError(
                        getUserLoggingLevel(),
                        'DraggableChatbotButton failed:',
                        error,
                        componentStack
                      );
                    }}
                  >
                    <AboutDialog
                      isOpen={showAboutDialog}
                      onClose={() => setShowAboutDialog(false)}
                      version={appVersion?.version ?? ''}
                    />
                  </ErrorBoundary>
                  <ErrorBoundary
                    fallback={<ComponentFallback />}
                    onError={(error, { componentStack }) => {
                      logError(
                        getUserLoggingLevel(),
                        'DraggableChatbotButton failed:',
                        error,
                        componentStack
                      );
                    }}
                  >
                    <NewReleaseDialog
                      key={
                        showNewReleaseDialog
                          ? latestRelease?.version || 'open'
                          : 'closed'
                      }
                      isOpen={showNewReleaseDialog}
                      onClose={() => setShowNewReleaseDialog(false)}
                      releaseInfo={latestRelease}
                      onDismissForVersion={handleDismissRelease}
                    />
                  </ErrorBoundary>
                  <ErrorBoundary
                    fallback={<ComponentFallback />}
                    onError={(error, { componentStack }) => {
                      logError(
                        getUserLoggingLevel(),
                        'AnnouncementDialog failed:',
                        error,
                        componentStack
                      );
                    }}
                  >
                    <AnnouncementDialog
                      isOpen={showAnnouncementDialog}
                      onClose={() => setShowAnnouncementDialog(false)}
                      announcement={announcement}
                      onDismiss={handleDismissAnnouncement}
                    />
                  </ErrorBoundary>
                </WaterContainerProvider>
              </ActiveUserProvider>
            </ThemeProvider>
          </PreferencesProvider>
        </TooltipProvider>
      </MfaRequirementGate>
      {/* Outside the gate, so the setup page can show its errors too. */}
      <Toaster />
    </AuthProvider>
  );
};

interface OutletContextType {
  setShowAboutDialog: (show: boolean) => void;
  setShowNewReleaseDialog: (show: boolean) => void;
}

const IndexWrapper = () => {
  const { setShowAboutDialog, setShowNewReleaseDialog } =
    useOutletContext<OutletContextType>();
  return (
    <Index
      onShowAboutDialog={() => setShowAboutDialog(true)}
      onShowNewReleaseDialog={() => setShowNewReleaseDialog(true)}
    />
  );
};

const ReportsWrapper = () => {
  const { timezone } = usePreferences();
  return <Reports key={timezone} />;
};

const router = createBrowserRouter([
  {
    // Public, and outside Root on purpose: nothing about a signed-in person may
    // load on it.
    path: '/live',
    element: (
      <Suspense fallback={null}>
        <LiveShare />
      </Suspense>
    ),
    ErrorBoundary: RootErrorBoundary,
  },
  {
    Component: Root,
    ErrorBoundary: RootErrorBoundary,
    children: [
      { path: '/login', Component: Auth, ErrorBoundary: RootErrorBoundary },
      {
        path: '/oauth/consent',
        Component: OAuthConsentRoute,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/forgot-password',
        Component: ForgotPassword,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/reset-password',
        Component: ResetPassword,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/invite/:token',
        Component: AcceptInvite,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/verify-email',
        Component: VerifyEmail,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/login/magic-link',
        Component: Auth,
        ErrorBoundary: RootErrorBoundary,
      },
      { path: '/error', Component: Auth, ErrorBoundary: RootErrorBoundary },
      {
        path: '/withings/callback',
        Component: WithingsCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/fitbit/callback',
        Component: FitbitCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/oura/callback',
        Component: OuraCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/huawei/callback',
        Component: HuaweiCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/dexcom/callback',
        Component: DexcomCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/polar/callback',
        Component: PolarCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/coros/callback',
        Component: CorosCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/coros-mcp/callback',
        Component: CorosCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/strava/callback',
        Component: StravaCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/googlehealth/callback',
        Component: GoogleHealthCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/oidc-callback',
        Component: OidcCallback,
        ErrorBoundary: RootErrorBoundary,
      },
      {
        path: '/',
        element: (
          <PrivateRoute>
            <IndexWrapper />
          </PrivateRoute>
        ),
        ErrorBoundary: RootErrorBoundary,
        children: [
          { index: true, Component: Diary, ErrorBoundary: RouteErrorBoundary },
          {
            path: 'journal',
            element: <Journal />,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'checkin',
            Component: CheckIn,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'reports',
            element: (
              <PermissionRoute permission="reports">
                <ReportsWrapper />
              </PermissionRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'foods',
            Component: FoodDatabaseManager,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            // A meal share link; the code is in the fragment.
            path: 'foods/shared-meal',
            Component: SharedMealLink,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'exercises',
            Component: ExerciseDatabaseManager,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'exercises/training-calendar',
            element: (
              <PermissionRoute permission="reports">
                <TrainingCalendar />
              </PermissionRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'exercises/training-programs',
            Component: TrainingPrograms,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'exercises/workout-splits',
            Component: WorkoutSplits,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'exercises/workout-splits/finder',
            Component: WorkoutFinder,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'workout-playback',
            Component: WorkoutPlaybackPage,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'goals',
            Component: GoalsSettings,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'labs',
            element: (
              <FeatureRoute feature="labResults">
                <Labs />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'injuries',
            element: (
              <FeatureRoute feature="injuries">
                <Injuries />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'injuries/:id',
            element: (
              <FeatureRoute feature="injuries">
                <InjuryDetail />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'immunizations',
            element: (
              <FeatureRoute feature="immunizations">
                <Immunizations />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'social',
            element: (
              <FeatureRoute feature="social">
                <Social />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'social/people',
            element: (
              <FeatureRoute feature="social">
                <Social />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'social/notifications',
            element: (
              <FeatureRoute feature="social">
                <Social />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'social/u/:handle',
            element: (
              <FeatureRoute feature="social">
                <Social />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'social/post/:postId',
            element: (
              <FeatureRoute feature="social">
                <Social />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'achievements',
            element: (
              <FeatureRoute feature="achievements">
                <Achievements />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'challenges',
            Component: Challenges,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            // An invite link; the code is in the fragment.
            path: 'challenges/join',
            Component: ChallengeJoinLink,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'challenges/:challengeId',
            Component: Challenges,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'symptoms',
            element: (
              <FeatureRoute feature="symptoms">
                <Symptoms />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'medications',
            element: (
              <FeatureRoute feature="medications">
                <Medications />
              </FeatureRoute>
            ),
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'cycle',
            Component: CyclePage,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'settings',
            Component: Settings,
            ErrorBoundary: RouteErrorBoundary,
          },
          {
            path: 'admin',
            ErrorBoundary: RouteErrorBoundary,
            children: [
              {
                index: true,
                element: (
                  <PermissionRoute permission="admin">
                    <AdminPage />
                  </PermissionRoute>
                ),
                ErrorBoundary: RouteErrorBoundary,
              },
              {
                path: 'oidc-settings',
                element: (
                  <PermissionRoute permission="admin">
                    <AuthenticationSettings />
                  </PermissionRoute>
                ),
                ErrorBoundary: RouteErrorBoundary,
              },
              {
                path: 'user-management',
                element: (
                  <PermissionRoute permission="admin">
                    <UserManagement />
                  </PermissionRoute>
                ),
                ErrorBoundary: RouteErrorBoundary,
              },
            ],
          },
        ],
      },
      { path: '*', Component: NotFound },
    ],
  },
]);

const App = () => {
  return (
    <>
      <ReactQueryDevtools buttonPosition="top-left" initialIsOpen={false} />
      <ChatbotVisibilityProvider>
        <ChatToolCategoriesProvider>
          <RouterProvider router={router} />
        </ChatToolCategoriesProvider>
      </ChatbotVisibilityProvider>
    </>
  );
};

export default App;
