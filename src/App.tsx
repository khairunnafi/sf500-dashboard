import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { useEffect, useState, useRef, lazy, Suspense } from "react";
import { supabase } from "@/lib/supabase";
import Login from "./pages/Login";
import InstallPrompt from "./components/InstallPrompt";
import ErrorBoundary from "./components/ErrorBoundary";
import { getCurrentUserProfile } from "@/lib/supabase";
import { STORAGE_KEYS } from "@/lib/storage-keys";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Signup = lazy(() => import("./pages/Signup"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Profile = lazy(() => import("./pages/Profile"));
const Admin = lazy(() => import("./pages/Admin"));
const DeviceRegistration = lazy(() => import("./pages/DeviceRegistration"));
const SchedulePage = lazy(() => import("./pages/SchedulePage"));
const Helpdesk = lazy(() => import("./pages/Helpdesk"));
const Maintenance = lazy(() => import("./pages/Maintenance"));
const ActivityPage = lazy(() => import("./pages/ActivityPage"));

const RouteLoadingSpinner = () => (
  <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200">
    <div className="text-center">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-slate-900 mx-auto"></div>
      <p className="mt-4 text-slate-600">Loading...</p>
    </div>
  </div>
);

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

const APP_BASE_PATH = import.meta.env.PROD ? '/sf500' : '';

const App = () => {
  const [session, setSession] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [hasDevice, setHasDevice] = useState<boolean | null>(null);
  // Use ref to persist previousUserId across renders
  const previousUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    // Capture URL state synchronously — React Router may navigate away before auth events fire
    const initSearch = new URLSearchParams(window.location.search);
    const initHash = window.location.hash;
    const RECOVERY_HASH_MARKER = 'type=recovery';
    // Only treat ?code= as email verification when there is no OAuth provider state param.
    // Google OAuth also uses ?code= but always pairs it with ?state= in the URL.
    const isEmailVerifyLoad = initSearch.has('code') && !initSearch.has('state') && !initHash.includes(RECOVERY_HASH_MARKER);

    // Non-PKCE recovery hash: redirect straight to reset-password, preserving the hash tokens
    if (initHash.includes(RECOVERY_HASH_MARKER) && !window.location.pathname.includes('/reset-password')) {
      window.location.replace(`${window.location.origin}${APP_BASE_PATH}/reset-password${initHash}`);
      return;
    }

    supabase.auth.getSession().then(async ({ data: { session } }) => {
      // Non-PKCE fallback: if the verified param is still in the URL and a session exists,
      // sign out so the user sees the login page with the verified banner.
      if (new URLSearchParams(window.location.search).get(STORAGE_KEYS.VERIFIED_PARAM) === 'true' && session) {
        try { await supabase.auth.signOut(); } catch { /* no-op */ } finally { setLoading(false); }
        return;
      }

      setSession(session);
      previousUserIdRef.current = session?.user?.id || null;
      if (session) {
        checkUserDevice();
      } else {
        setLoading(false);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        if (!window.location.pathname.includes('/reset-password')) {
          window.location.replace(`${window.location.origin}${APP_BASE_PATH}/reset-password`);
        }
        return;
      }

      // PKCE email verification: SIGNED_IN fires after code exchange.
      // Redirect to /login?verified=true so the user sees the verified banner.
      // Must intercept here before checkUserDevice() can trigger device-registration routing.
      if (event === 'SIGNED_IN' && isEmailVerifyLoad && session) {
        window.location.replace(`${window.location.origin}${APP_BASE_PATH}/login?${STORAGE_KEYS.VERIFIED_PARAM}=true`);
        return;
      }

      // If the INITIAL page load on /login?verified=true already has a session (auto-signed-in
      // by Supabase after email verification), sign out so the user sees the login page with
      // the verified banner. Restrict to INITIAL_SESSION so manual logins on this URL are
      // not accidentally intercepted (SIGNED_IN also fires while ?verified=true is still in URL).
      if (event === 'INITIAL_SESSION' && session && new URLSearchParams(window.location.search).get(STORAGE_KEYS.VERIFIED_PARAM) === 'true') {
        setLoading(false);
        supabase.auth.signOut().catch(() => {});
        return;
      }

      const currentUserId = session?.user?.id || null;
      const previousUserId = previousUserIdRef.current;

      // If user changed (different user logged in), clear all caches
      if (currentUserId && previousUserId && currentUserId !== previousUserId) {
        console.log('🔄 User changed, clearing all caches...');
        const { clearUserLocalStorage, clearReactQueryCache } = await import('@/lib/utils');
        clearUserLocalStorage();
        await clearReactQueryCache(queryClient);
      }

      previousUserIdRef.current = currentUserId;
      setSession(session);

      if (session) {
        checkUserDevice();
      } else {
        setHasDevice(null);
        // Clear all caches on logout
        if (previousUserId) {
          console.log('🚪 User logged out, clearing all caches...');
          const { clearUserLocalStorage, clearReactQueryCache } = await import('@/lib/utils');
          clearUserLocalStorage();
          await clearReactQueryCache(queryClient);
        }
      }
    });

    const handleDeviceRegistered = () => { checkUserDevice(); };
    window.addEventListener('device-registered', handleDeviceRegistered);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('device-registered', handleDeviceRegistered);
    };
  }, []);

  useEffect(() => {
    // Speculatively fetch the Dashboard chunk once we know the user is signed in,
    // so the post-login navigation doesn't wait on a fresh network round trip.
    if (session) {
      import("./pages/Dashboard");
    }
  }, [session]);

  const checkUserDevice = async () => {
    try {
      // Don't check devices if user is on reset-password page
      // They need to complete password reset first
      if (window.location.pathname.includes('/reset-password')) {
        setLoading(false);
        return;
      }
      
      const profile = await getCurrentUserProfile();
      const hasDevices = Boolean(profile?.device && profile.device.length > 0);
      setHasDevice(hasDevices);
    } catch (error) {
      console.error('Error checking devices:', error);
      setHasDevice(false);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return <RouteLoadingSpinner />;
  }

  const needsDeviceRegistration =
    hasDevice === false &&
    !localStorage.getItem(`${STORAGE_KEYS.ONBOARDING_SKIPPED_PREFIX}${session?.user?.id}`);

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ErrorBoundary>
          <Toaster />
          <Sonner />
          <InstallPrompt />
          <BrowserRouter basename={APP_BASE_PATH ? APP_BASE_PATH + '/' : '/'} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Suspense fallback={<RouteLoadingSpinner />}>
              <Routes>
              {/* Public routes */}
              <Route
                path="/login"
                element={
                  !session ? <Login /> : (
                    needsDeviceRegistration
                      ? <Navigate to="/device-registration" replace />
                      : <Navigate to="/dashboard" replace />
                  )
                }
              />
              <Route
                path="/signup"
                element={
                  !session ? <Signup /> : (
                    needsDeviceRegistration
                      ? <Navigate to="/device-registration" replace />
                      : <Navigate to="/dashboard" replace />
                  )
                }
              />
              <Route path="/forgot-password" element={!session ? <ForgotPassword /> : <Navigate to="/dashboard" replace />} />
              <Route 
                path="/reset-password" 
                element={
                  // Allow reset password page even if user has session (from email link)
                  // Don't redirect based on device status - user needs to reset password first
                  <ResetPassword />
                } 
              />
              
              {/* Device Registration (protected but pre-dashboard) */}
              <Route 
                path="/device-registration" 
                element={session ? <DeviceRegistration /> : <Navigate to="/login" replace />} 
              />
              
              {/* Protected routes */}
              <Route
                path="/"
                element={
                  !session ? <Navigate to="/login" replace /> :
                  needsDeviceRegistration
                    ? <Navigate to="/device-registration" replace />
                    : <Navigate to="/dashboard" replace />
                }
              />
              <Route 
                path="/dashboard" 
                element={
                  !session ? <Navigate to="/login" replace /> :
                  <Dashboard />
                } 
              />
              <Route 
                path="/profile" 
                element={
                  !session ? <Navigate to="/login" replace /> :
                  <Profile />
                } 
              />
              <Route 
                path="/admin" 
                element={
                  !session ? <Navigate to="/login" replace /> :
                  <Admin />
                } 
              />
              <Route
                path="/schedule"
                element={
                  !session ? <Navigate to="/login" replace /> :
                  <SchedulePage />
                }
              />
              <Route
                path="/helpdesk"
                element={
                  !session ? <Navigate to="/login" replace /> :
                  <Helpdesk />
                }
              />
              <Route
                path="/maintenance"
                element={
                  !session ? <Navigate to="/login" replace /> :
                  <Maintenance />
                }
              />
              <Route
                path="/activity"
                element={
                  !session ? <Navigate to="/login" replace /> :
                  <ActivityPage />
                }
              />

              {/* 404 */}
              <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </ErrorBoundary>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
