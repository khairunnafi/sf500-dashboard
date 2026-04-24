import { useQuery } from '@tanstack/react-query';
import { getCurrentUserProfile, type UserProfile } from '@/lib/supabase';

/**
 * Shared hook to load the current user's profile once and cache it.
 * Reused across Dashboard, Header, Admin, etc. to avoid duplicate Supabase calls.
 */
export function useCurrentUserProfile() {
  return useQuery<UserProfile | null, Error>({
    queryKey: ['currentUserProfile'],
    queryFn: getCurrentUserProfile,
    staleTime: 5 * 60 * 1000, // 5 minutes
    retry: 1,
  });
}


