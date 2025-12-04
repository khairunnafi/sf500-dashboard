import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import Index from "./pages/Index";
import Dashboard from "./pages/Dashboard";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import NotFound from "./pages/NotFound";
import Profile from "./pages/Profile";
import Admin from "./pages/Admin";
import DeviceRegistration from "./pages/DeviceRegistration";
import SchedulePage from "./pages/SchedulePage";
import InstallPrompt from "./components/InstallPrompt";
import ErrorBoundary from "./components/ErrorBoundary";
import { getCurrentUserProfile } from "@/lib/supabase";

const queryClient = new QueryClient();

const App = () => {
  const [session, setSession] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [hasDevice, setHasDevice] = useState<boolean | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (session) {
        checkUserDevice();
      } else {
        setLoading(false);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      if (session) {
        checkUserDevice();
      } else {
        setHasDevice(null);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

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
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-slate-900 mx-auto"></div>
          <p className="mt-4 text-slate-600">Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ErrorBoundary>
          <Toaster />
          <Sonner />
          <InstallPrompt />
          <BrowserRouter basename={import.meta.env.PROD ? "/am100" : "/"}>
            <Routes>
              {/* Public routes */}
              <Route 
                path="/login" 
                element={
          !session ? <Login /> : (
            hasDevice === false ? <Navigate to="/device-registration" replace /> : 
            <Navigate to="/dashboard" replace />
          )
                } 
              />
              <Route 
                path="/signup" 
                element={
                  !session ? <Signup /> : (
                    hasDevice === false ? <Navigate to="/device-registration" replace /> : 
                    <Navigate to="/dashboard" replace />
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
                  hasDevice === false ? <Navigate to="/device-registration" replace /> :
                  <Navigate to="/dashboard" replace />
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
              
              {/* 404 */}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </BrowserRouter>
        </ErrorBoundary>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
