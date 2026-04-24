import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { ArrowLeft } from 'lucide-react';

const ResetPassword: React.FC = () => {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isValidating, setIsValidating] = useState(true);
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const hasProcessedHash = useRef(false);

  // Check if we have a valid reset token
  useEffect(() => {
    const checkSession = async () => {
      // Check if there's a hash fragment in the URL (from email link)
      const hasHash = window.location.hash && window.location.hash.includes('access_token');
      
      if (hasHash && !hasProcessedHash.current) {
        hasProcessedHash.current = true;
        // Supabase should automatically process the hash, but give it time
        // Wait for Supabase to process the hash fragment
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      
      // Check for session after processing hash
      const { data: { session } } = await supabase.auth.getSession();
      
      if (session) {
        // We have a session from the reset link - allow user to reset password
        // IMPORTANT: Don't navigate away - user needs to complete password reset
        setIsValidating(false);
      } else {
        // No session found
        if (!hasHash) {
          // No hash in URL means this is not a valid reset link
          // But don't redirect immediately - user might be testing the page
          // Only show error if they try to submit without a valid session
          setIsValidating(false);
        } else {
          // Hash exists but no session after waiting - link might be expired
          // Give it one more try
          await new Promise(resolve => setTimeout(resolve, 1000));
          const { data: { session: finalSession } } = await supabase.auth.getSession();
          if (finalSession) {
            setIsValidating(false);
          } else {
            toast({
              title: "Invalid Link",
              description: "This password reset link is invalid or has expired.",
              variant: "destructive"
            });
            setIsValidating(false); // Still show the form, but it won't work
          }
        }
      }
    };
    checkSession();
  }, [navigate, toast]);
  
  // Prevent App.tsx from redirecting us away during password reset
  useEffect(() => {
    // Listen for auth state changes but don't let them redirect us
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      // When session is created from hash, we're already on the right page
      // Don't do anything - let the user complete the password reset
      if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') {
        // This is expected - user clicked reset link
        // Stay on this page
      }
    });
    
    return () => subscription.unsubscribe();
  }, []);

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();

    // Check if we have a valid session before allowing password reset
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      toast({
        title: "Invalid Session",
        description: "This password reset link is invalid or has expired. Please request a new one.",
        variant: "destructive"
      });
      navigate('/forgot-password');
      return;
    }

    if (password !== confirmPassword) {
      toast({
        title: "Password Mismatch",
        description: "Passwords do not match",
        variant: "destructive"
      });
      return;
    }

    if (password.length < 8) {
      toast({
        title: "Weak Password",
        description: "Password must be at least 8 characters",
        variant: "destructive"
      });
      return;
    }

    setIsLoading(true);

    try {
      const { error } = await supabase.auth.updateUser({
        password: password
      });

      if (error) {
        toast({
          title: "Error",
          description: error.message,
          variant: "destructive"
        });
      } else {
        toast({
          title: "Password Updated!",
          description: "Your password has been successfully updated.",
        });
        // Sign out and redirect to login
        await supabase.auth.signOut();
        setTimeout(() => {
          navigate('/login');
        }, 1500);
      }
    } catch (error) {
      toast({
        title: "Error",
        description: "An unexpected error occurred",
        variant: "destructive"
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (isValidating) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-4">
        <div className="text-center">
          <p className="text-slate-600">Validating reset link...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-4">
      <div className="w-full max-w-md">
        {/* Card Container */}
        <div className="bg-white rounded-2xl shadow-2xl overflow-hidden">
          {/* Header Section */}
          <div className="bg-slate-900 text-white px-8 py-6 relative flex items-center">
            <button
              onClick={() => navigate('/login')}
              className="text-white hover:text-slate-300 transition-colors mr-4"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h2 className="text-2xl font-bold">Reset Password</h2>
          </div>

          {/* Reset Password Form */}
          <div className="px-8 py-8">
            <p className="text-slate-600 mb-6">
              Enter your new password below.
            </p>

            <form onSubmit={handleResetPassword} className="space-y-5">
              {/* New Password */}
              <div>
                <Label htmlFor="password" className="text-slate-600 text-sm font-medium mb-2 block">
                  New Password
                </Label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-slate-400 focus:border-transparent transition-all"
                />
              </div>

              {/* Confirm Password */}
              <div>
                <Label htmlFor="confirmPassword" className="text-slate-600 text-sm font-medium mb-2 block">
                  Confirm Password
                </Label>
                <Input
                  id="confirmPassword"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={8}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-slate-400 focus:border-transparent transition-all"
                />
              </div>

              {/* Submit Button */}
              <Button
                type="submit"
                disabled={isLoading}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-lg font-semibold transition-all mt-6"
              >
                {isLoading ? 'Updating Password...' : 'Update Password'}
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ResetPassword;

