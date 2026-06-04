import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { userFacingError, logError } from '@/lib/errors';
import { ArrowLeft } from 'lucide-react';

const ResetPassword: React.FC = () => {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isValidating, setIsValidating] = useState(true);
  const [linkExpired, setLinkExpired] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();
  const resolvedRef = useRef(false);

  const markValid = useCallback(() => {
    if (resolvedRef.current) return;
    resolvedRef.current = true;
    setIsValidating(false);
    setLinkExpired(false);
  }, []);

  const markExpired = useCallback(() => {
    if (resolvedRef.current) return;
    resolvedRef.current = true;
    setIsValidating(false);
    setLinkExpired(true);
  }, []);

  useEffect(() => {
    // PASSWORD_RECOVERY fires for PKCE flow; SIGNED_IN covers the non-PKCE hash flow
    // where Supabase has already exchanged the token before this component mounts.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') {
        markValid();
      }
    });

    // Non-PKCE: hash was already processed by App.tsx before redirect, session may exist.
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) markValid();
    });

    // If no valid signal arrives within 5s the link is expired or invalid.
    const expiry = setTimeout(markExpired, 5000);

    return () => {
      subscription.unsubscribe();
      clearTimeout(expiry);
    };
  }, [markValid, markExpired]);

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();

    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      toast({
        title: "Link Expired",
        description: "This password reset link is invalid or has expired. Please request a new one.",
        variant: "destructive",
      });
      navigate('/forgot-password');
      return;
    }

    if (password !== confirmPassword) {
      toast({
        title: "Password Mismatch",
        description: "Passwords do not match.",
        variant: "destructive",
      });
      return;
    }

    if (password.length < 8) {
      toast({
        title: "Weak Password",
        description: "Password must be at least 8 characters.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);

    try {
      const { error } = await supabase.auth.updateUser({ password });

      if (error) {
        logError('ResetPassword', error);
        toast({
          title: "Error",
          description: userFacingError(error),
          variant: "destructive",
        });
      } else {
        toast({
          title: "Password Updated",
          description: "Your password has been successfully updated.",
        });
        await supabase.auth.signOut();
        setTimeout(() => navigate('/login'), 1500);
      }
    } catch {
      toast({
        title: "Error",
        description: "Something went wrong. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (isValidating) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-4">
        <div className="text-center space-y-2">
          <div className="w-6 h-6 border-2 border-slate-400 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-slate-600 text-sm">Validating reset link…</p>
        </div>
      </div>
    );
  }

  if (linkExpired) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-4">
        <div className="w-full max-w-md">
          <div className="bg-white rounded-2xl shadow-2xl overflow-hidden">
            <div className="bg-slate-900 text-white px-8 py-6 flex items-center">
              <button
                onClick={() => navigate('/login')}
                className="text-white hover:text-slate-300 transition-colors mr-4"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <h2 className="text-2xl font-bold">Link Expired</h2>
            </div>
            <div className="px-8 py-8 space-y-4">
              <p className="text-slate-600">
                This password reset link is invalid or has expired. Reset links are valid for 1 hour.
              </p>
              <Button
                onClick={() => navigate('/forgot-password')}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-lg font-semibold transition-all"
              >
                Request a New Link
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-4">
      <div className="w-full max-w-md">
        <div className="bg-white rounded-2xl shadow-2xl overflow-hidden">
          <div className="bg-slate-900 text-white px-8 py-6 flex items-center">
            <button
              onClick={() => navigate('/login')}
              className="text-white hover:text-slate-300 transition-colors mr-4"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h2 className="text-2xl font-bold">Reset Password</h2>
          </div>

          <div className="px-8 py-8">
            <p className="text-slate-600 mb-6">Enter your new password below.</p>

            <form onSubmit={handleResetPassword} className="space-y-5">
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

              <Button
                type="submit"
                disabled={isLoading}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-lg font-semibold transition-all mt-6"
              >
                {isLoading ? 'Updating Password…' : 'Update Password'}
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ResetPassword;
