import React, { useEffect, useState } from 'react';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { CitySearchInput } from '@/components/CitySearchInput';
import NotificationSettingsDialog from '@/components/NotificationSettingsDialog';
import { useToast } from '@/hooks/use-toast';
import { getCurrentUserProfile, supabase, UserProfile, updateUserProfile, getUserLocation, saveUserLocation, getUserSiteName, saveUserSiteName } from '@/lib/supabase';
import { userFacingError, logError } from '@/lib/errors';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Edit2,
  Loader2,
  Camera,
  User,
  Mail,
  Shield,
  MapPin,
  Building,
  Key,
  LogOut,
  CheckCircle2,
  Map,
  Phone
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

// Accepts digits with an optional leading +, spaces, hyphens; 7-15 digits
// covers real-world international numbers (E.164 max length is 15).
const PHONE_FORMAT_REGEX = /^\+?[0-9\s-]+$/;
function isValidPhoneNumber(phone: string): boolean {
  const digitCount = phone.replace(/[^\d]/g, '').length;
  return PHONE_FORMAT_REGEX.test(phone) && digitCount >= 7 && digitCount <= 15;
}

const Profile: React.FC = () => {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editedName, setEditedName] = useState('');
  const [editedSiteName, setEditedSiteName] = useState('');
  const [editedCity, setEditedCity] = useState('');
  const [editedState, setEditedState] = useState('');
  const [editedCountry, setEditedCountry] = useState('');
  const [editedPhoneNumber, setEditedPhoneNumber] = useState('');

  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [showNotificationSettings, setShowNotificationSettings] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();

  useEffect(() => {
    loadProfile();
    checkEmailVerification();
  }, []);


  const checkEmailVerification = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        setIsEmailVerified(!!user.email_confirmed_at);
      }
    } catch (err) {
      console.error('Error checking email verification:', err);
    }
  };

  const loadProfile = async () => {
    setLoading(true);
    setError(null);
    try {
      // Get the currently selected device from localStorage
      const selectedDeviceName = localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME);
      
      // Fetch profile, location, and site name in parallel to reduce wait time
      const [data, locationResult, siteNameResult] = await Promise.all([
        getCurrentUserProfile(),
        getUserLocation(selectedDeviceName || undefined),
        getUserSiteName(selectedDeviceName || undefined),
      ]);
      if (!data) {
        setProfile(null);
        setEditedName('');
        setEditedSiteName('');
        setEditedCity('');
        setEditedState('');
        setEditedCountry('');
        setEditedPhoneNumber('');
        setError('User not found.');
        return;
      }
      const city = locationResult.city || '';
      const state = locationResult.state || '';
      const country = locationResult.country || '';
      const siteName = siteNameResult.site_name || '';

      setProfile(data);
      setEditedName(data.full_name || '');
      setEditedSiteName(siteName);
      setEditedCity(city);
      setEditedState(state);
      setEditedCountry(country);
      setEditedPhoneNumber(data.phone_number || '');
    } catch (err) {
      console.error('loadProfile error', err);
      setProfile(null);
      setError('Unable to load profile. Please try again later.');
      setEditedName('');
      setEditedSiteName('');
      setEditedCity('');
      setEditedState('');
      setEditedCountry('');
      setEditedPhoneNumber('');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!profile) return;

    const sanitizedName = editedName.trim();
    if (!sanitizedName) {
      toast({
        title: 'Name required',
        description: 'Please enter a name before saving.',
        variant: 'destructive'
      });
      return;
    }

    const sanitizedPhone = editedPhoneNumber.trim();
    if (sanitizedPhone && !isValidPhoneNumber(sanitizedPhone)) {
      toast({
        title: 'Invalid Phone Number',
        description: 'Enter a valid phone number, e.g. +60 12-345 6789.',
        variant: 'destructive'
      });
      return;
    }

    setIsSaving(true);
    
    // Get the current user's ID to ensure we use the correct identifier
    let userIdToUse = profile.id;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        userIdToUse = user.id;
      }
    } catch (err) {
      console.error('Error getting user ID:', err);
    }
    
    // Update profile name and phone number
    const profileSuccess = await updateUserProfile(userIdToUse, {
      full_name: sanitizedName,
      phone_number: sanitizedPhone || null
    });

    // Update location for the currently selected device only
    const selectedDevice = localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME) || undefined;
    const locationSuccess = await saveUserLocation(
      editedCity.trim(),
      editedState.trim(),
      editedCountry.trim(),
      selectedDevice
    );

    // Update localStorage cache for dashboard header
    if (locationSuccess.success) {
      const formatted = [editedCity.trim(), editedState.trim(), editedCountry.trim()].filter(Boolean).join(', ');
      if (formatted) {
        localStorage.setItem(STORAGE_KEYS.DASHBOARD_LOCATION, formatted);
      } else {
        localStorage.removeItem(STORAGE_KEYS.DASHBOARD_LOCATION);
      }
    }

    // Update site name for the currently selected device only
    const siteNameSuccess = await saveUserSiteName(editedSiteName.trim(), selectedDevice);
    
    // Update localStorage cache for dashboard header
    if (siteNameSuccess.success) {
      const trimmedSiteName = editedSiteName.trim();
      if (trimmedSiteName) {
        localStorage.setItem(STORAGE_KEYS.DASHBOARD_SITE_NAME, trimmedSiteName);
      } else {
        localStorage.removeItem(STORAGE_KEYS.DASHBOARD_SITE_NAME);
      }
    }

    if (profileSuccess && locationSuccess.success && siteNameSuccess.success) {
      toast({
        title: 'Profile Updated',
        description: 'Your profile has been updated successfully'
      });
      setIsEditing(false);
      
      // Force reload from database immediately to get fresh data
      await loadProfile();
    } else {
      const errors = [];
      if (!profileSuccess) errors.push('Failed to update profile name');
      if (!locationSuccess.success) errors.push(locationSuccess.error || 'Failed to update location');
      if (!siteNameSuccess.success) errors.push(siteNameSuccess.error || 'Failed to update site name');
      
      toast({
        title: 'Update Failed',
        description: errors.join('. ') || 'Failed to update profile',
        variant: 'destructive'
      });
    }
    setIsSaving(false);
  };

  const handleCancel = () => {
    // Reload location and site name from device_management when canceling
    const loadData = async () => {
      // Get the currently selected device from localStorage
      const selectedDeviceName = localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME);
      
      const [locationResult, siteNameResult] = await Promise.all([
        getUserLocation(selectedDeviceName || undefined),
        getUserSiteName(selectedDeviceName || undefined),
      ]);
      setEditedCity(locationResult.city || '');
      setEditedState(locationResult.state || '');
      setEditedCountry(locationResult.country || '');
      setEditedSiteName(siteNameResult.site_name || '');
    };
    loadData();

    setEditedName(profile?.full_name || '');
    setEditedPhoneNumber(profile?.phone_number || '');
    setIsEditing(false);
  };

  const handleResetPassword = async () => {
    if (!profile?.email) {
      toast({ title: 'No Email', description: 'Unable to send reset email. No email address found.', variant: 'destructive' });
      return;
    }
    setIsSendingReset(true);
    // Use root URL so the PASSWORD_RECOVERY handler in App.tsx can redirect to /reset-password.
    const basePath = import.meta.env.PROD ? '/sf500' : '';
    const redirectTo = `${window.location.origin}${basePath ? basePath + '/' : '/'}`;
    const { error } = await supabase.auth.resetPasswordForEmail(profile.email, { redirectTo });
    setIsSendingReset(false);
    if (error) {
      logError('Profile.resetPassword', error);
      toast({ title: 'Error', description: userFacingError(error), variant: 'destructive' });
    } else {
      toast({ title: 'Reset Email Sent', description: 'Please check your email for the password reset link.' });
    }
  };

  const formatDate = (dateString?: string) => {
    if (!dateString) return 'N/A';
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  };

  const getRoleDisplay = (role?: string) => {
    if (!role) return 'User';
    return role.charAt(0).toUpperCase() + role.slice(1);
  };

  const defaultAvatar =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(`
      <svg width="120" height="120" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
        <rect width="120" height="120" rx="60" fill="#d1d5db"/>
        <circle cx="60" cy="45" r="24" fill="#f3f4f6"/>
        <path d="M25 102c4-22 26-30 35-30s31 8 35 30" fill="#f3f4f6"/>
      </svg>
    `);

  // While loading, show skeleton version of the profile layout (no error message)
  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-100 to-slate-200 py-10 px-4">
        <div className="max-w-lg mx-auto space-y-6">
          {/* Back Button and Title */}
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="text-sm text-foreground hover:text-primary transition-colors underline-offset-4 hover:underline inline-flex items-center gap-2"
            >
              ← Back
            </button>
            <div className="text-center">
              <h1 className="text-4xl font-bold text-foreground">User Profile</h1>
              <p className="text-sm text-muted-foreground mt-2">View your account details.</p>
            </div>
          </div>

          {/* Skeleton card - matches exact layout */}
          <Card className="shadow-md border border-slate-200 rounded-2xl bg-white">
            <CardContent className="p-8">
              {/* Profile Picture Skeleton - matches exact size and position */}
              <div className="flex justify-center mb-6">
                <div className="relative">
                  <Skeleton className="w-28 h-28 rounded-full" />
                  {/* Camera button overlay skeleton */}
                  <Skeleton className="absolute -bottom-1 -right-1 w-9 h-9 rounded-full" />
                </div>
              </div>

              {/* User Information Skeleton - matches exact field structure */}
              <div className="space-y-5 mb-8">
                {/* Full Name */}
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <Skeleton className="h-4 w-4 rounded" />
                    <Skeleton className="h-3 w-20" />
                  </div>
                  <Skeleton className="h-7 w-3/4" />
                </div>

                {/* Email Address */}
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <Skeleton className="h-4 w-4 rounded" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-5 w-48" />
                    <Skeleton className="h-5 w-5 rounded-full" />
                  </div>
                </div>

                {/* Phone Number */}
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <Skeleton className="h-4 w-4 rounded" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                  <Skeleton className="h-5 w-40" />
                </div>

                {/* Role */}
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <Skeleton className="h-4 w-4 rounded" />
                    <Skeleton className="h-3 w-12" />
                  </div>
                  <Skeleton className="h-6 w-16 rounded-full" />
                </div>

                {/* Site Name */}
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <Skeleton className="h-4 w-4 rounded" />
                    <Skeleton className="h-3 w-20" />
                  </div>
                  <Skeleton className="h-5 w-32" />
                </div>

                {/* City */}
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <Skeleton className="h-4 w-4 rounded" />
                    <Skeleton className="h-3 w-12" />
                  </div>
                  <Skeleton className="h-5 w-32" />
                </div>

                {/* State */}
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <Skeleton className="h-4 w-4 rounded" />
                    <Skeleton className="h-3 w-14" />
                  </div>
                  <Skeleton className="h-5 w-32" />
                </div>
              </div>

              {/* Action Buttons Skeleton - matches exact button sizes */}
              <div className="space-y-3 mb-6">
                <Skeleton className="h-11 w-full rounded-lg" />
                <Skeleton className="h-11 w-full rounded-lg" />
                <Skeleton className="h-11 w-full rounded-lg" />
              </div>

              {/* Last Updated Skeleton */}
              <div className="pt-4 border-t border-slate-200">
                <Skeleton className="h-4 w-48 mx-auto" />
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // Only show the "Profile information is unavailable" message when we are NOT loading
  // and we truly failed to load a profile.
  if (!profile) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-100 to-slate-200 py-10 px-4 font-['Inter',sans-serif] text-slate-900">
        <div className="max-w-3xl mx-auto space-y-8">
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="text-sm text-foreground hover:text-primary transition-colors underline-offset-4 hover:underline inline-flex items-center gap-2"
            >
              ← Back
            </button>
            <div className="text-center">
              <h1 className="text-4xl font-bold text-foreground">User Profile</h1>
              <p className="text-sm text-muted-foreground mt-2">View your account details.</p>
            </div>
          </div>
          <Card className="shadow-md border border-slate-200 rounded-xl bg-white/90 backdrop-blur">
            <CardContent className="p-10 text-center space-y-4">
              <p className="text-lg text-slate-800">{error || 'Profile information is unavailable.'}</p>
              <Button
                variant="outline"
                className="border-slate-300"
                onClick={loadProfile}
              >
                Retry
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const displayName = profile.full_name?.trim() || profile.email?.split('@')[0] || 'User';
  const avatarSrc = profile.avatar_url || defaultAvatar;

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 to-slate-200 py-10 px-4">
      <div className="max-w-lg mx-auto space-y-6">
        {/* Back Button and Title */}
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="text-sm text-foreground hover:text-primary transition-colors underline-offset-4 hover:underline inline-flex items-center gap-2"
          >
            ← Back
          </button>
          <div className="text-center">
            <h1 className="text-4xl font-bold text-foreground">User Profile</h1>
            <p className="text-sm text-muted-foreground mt-2">View your account details.</p>
          </div>
        </div>

        <Card className="shadow-md border border-slate-200 rounded-2xl bg-white">
          <CardContent className="p-8">
            {/* Profile Picture - Centered at top */}
            <div className="flex justify-center mb-6">
              <div className="relative">
                <div className="w-28 h-28 rounded-full overflow-hidden border-2 border-slate-200 flex items-center justify-center bg-slate-100">
                  <img src={avatarSrc} alt="Profile" className="w-full h-full object-cover" />
                </div>
                {/* Camera Button Overlay - bottom right */}
                <button
                  type="button"
                  disabled
                  className="absolute -bottom-1 -right-1 w-9 h-9 rounded-full bg-slate-300 border-2 border-white flex items-center justify-center shadow-sm opacity-50 cursor-not-allowed"
                  aria-label="Profile picture upload coming soon"
                >
                  <Camera className="h-4 w-4 text-slate-700" />
                </button>
              </div>
            </div>

            {/* User Information - All fields listed vertically */}
            <div className="space-y-5 mb-8">
              {/* FULL NAME */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <User className="h-4 w-4 text-slate-600" />
                  <label className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                    Full Name
                  </label>
                </div>
                {isEditing ? (
                  <Input
                    value={editedName}
                    onChange={(e) => setEditedName(e.target.value)}
                    placeholder="Enter full name"
                    className="h-10 text-base border-slate-300"
                  />
                ) : (
                  <p className="text-lg font-bold text-slate-900">{displayName}</p>
                )}
              </div>

              {/* EMAIL ADDRESS */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <Mail className="h-4 w-4 text-slate-600" />
                  <label className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                    Email Address
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <p className="text-base text-slate-900">{profile.email || 'N/A'}</p>
                  {isEmailVerified && (
                    <div className="w-5 h-5 rounded-full bg-green-500 flex items-center justify-center">
                      <CheckCircle2 className="h-3.5 w-3.5 text-white" aria-label="Email verified" />
                    </div>
                  )}
                </div>
              </div>

              {/* PHONE NUMBER */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <Phone className="h-4 w-4 text-slate-600" />
                  <label className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                    Phone Number
                  </label>
                </div>
                {isEditing ? (
                  <Input
                    value={editedPhoneNumber}
                    onChange={(e) => setEditedPhoneNumber(e.target.value)}
                    placeholder="e.g. +60 12-345 6789"
                    className="h-10 text-base border-slate-300"
                  />
                ) : (
                  <p className="text-base text-slate-900">{editedPhoneNumber || 'Not set'}</p>
                )}
              </div>

              {/* ROLE */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <Shield className="h-4 w-4 text-slate-600" />
                  <label className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                    Role
                  </label>
                </div>
                <Badge className="bg-slate-200 text-slate-700 border-none px-3 py-1 text-sm font-medium rounded-full">
                  {getRoleDisplay(profile.role)}
                </Badge>
              </div>

              {/* SITE NAME */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <Map className="h-4 w-4 text-slate-600" />
                  <label className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                    Site Name
                  </label>
                </div>
                {isEditing ? (
                  <Input
                    value={editedSiteName}
                    onChange={(e) => setEditedSiteName(e.target.value)}
                    placeholder="Enter site name"
                    className="h-10 text-base border-slate-300"
                  />
                ) : (
                  <p className="text-base text-slate-900">{editedSiteName || 'Not set'}</p>
                )}
              </div>

              {/* CITY */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <MapPin className="h-4 w-4 text-slate-600" />
                  <label className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                    City
                  </label>
                </div>
                {isEditing ? (
                  <CitySearchInput
                    value={editedCity}
                    onChange={setEditedCity}
                    onSelect={(city, state, country) => {
                      setEditedCity(city);
                      setEditedState(state);
                      setEditedCountry(country);
                    }}
                    placeholder="Search city..."
                    className="w-full"
                  />
                ) : (
                  <p className="text-base text-slate-900">{editedCity || 'Not set'}</p>
                )}
              </div>

              {/* STATE */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <Building className="h-4 w-4 text-slate-600" />
                  <label className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                    State
                  </label>
                </div>
                {isEditing ? (
                  <Input
                    value={editedState}
                    onChange={(e) => setEditedState(e.target.value)}
                    placeholder="Enter state"
                    className="h-10 text-base border-slate-300"
                  />
                ) : (
                  <p className="text-base text-slate-900">{editedState || 'Not set'}</p>
                )}
              </div>

              {/* COUNTRY */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <Map className="h-4 w-4 text-slate-600" />
                  <label className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                    Country
                  </label>
                </div>
                {isEditing ? (
                  <Input
                    value={editedCountry}
                    onChange={(e) => setEditedCountry(e.target.value)}
                    placeholder="Auto-filled from city & state"
                    className="h-10 text-base border-slate-300"
                  />
                ) : (
                  <p className="text-base text-slate-900">{editedCountry || 'Not set'}</p>
                )}
              </div>
            </div>

            {/* Action Buttons - Stacked vertically */}
            <div className="space-y-3 mb-6">
              {isEditing ? (
                <div className="flex gap-3">
                  <Button
                    className="flex-1 h-11 bg-emerald-600 hover:bg-emerald-700 text-white"
                    onClick={handleSave}
                    disabled={isSaving}
                  >
                    {isSaving ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      'Save Changes'
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1 h-11 border-slate-300"
                    onClick={handleCancel}
                    disabled={isSaving}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <>
                  <Button
                    variant="outline"
                    className="w-full h-11 border-slate-300"
                    onClick={() => setIsEditing(true)}
                  >
                    Edit Profile
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full h-11 border-slate-300"
                    disabled={isSendingReset}
                    onClick={() => setShowResetConfirm(true)}
                  >
                    {isSendingReset ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Sending...</> : 'Reset Password'}
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full h-11 border-slate-300"
                    onClick={() => setShowNotificationSettings(true)}
                  >
                    Notifications
                  </Button>
                  <Button
                    className="w-full h-11 bg-red-600 text-white hover:bg-red-700"
                    onClick={async () => {
                      // Clear all user data before logout
                      const { clearUserLocalStorage, clearReactQueryCache } = await import('@/lib/utils');
                      clearUserLocalStorage();
                      await clearReactQueryCache(); // Will import queryClient internally
                      await supabase.auth.signOut();
                    }}
                  >
                    Log Out
                  </Button>
                </>
              )}
            </div>

            {/* Last Updated - At the very bottom */}
            {profile.updated_at && (
              <div className="pt-4 border-t border-slate-200">
                <p className="text-sm text-slate-500 text-center">
                  Last updated: {formatDate(profile.updated_at)}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={showResetConfirm} onOpenChange={setShowResetConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset your password?</AlertDialogTitle>
            <AlertDialogDescription>
              A password reset link will be sent to{' '}
              <span className="font-semibold text-slate-900">{profile.email}</span>.
              You will need to click the link in the email to set a new password.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleResetPassword}>Send reset email</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <NotificationSettingsDialog
        open={showNotificationSettings}
        onOpenChange={setShowNotificationSettings}
        profile={profile}
        onProfileUpdate={(updates) => setProfile((prev) => (prev ? { ...prev, ...updates } : prev))}
      />
    </div>
  );
};

export default Profile;
