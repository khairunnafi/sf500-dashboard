import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { userFacingError, logError } from '@/lib/errors';
import { ArrowLeft, Mail, Loader2 } from 'lucide-react';
import GoogleSignInButton from '@/components/GoogleSignInButton';

const Signup: React.FC = () => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  // Email confirmation state
  const [emailSent, setEmailSent] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [isResending, setIsResending] = useState(false);

  const navigate = useNavigate();
  const { toast } = useToast();

  const verifyRedirectTo = `${window.location.origin}${import.meta.env.PROD ? '/sf500' : ''}/login?verified=true`;

  const handleResend = async () => {
    setIsResending(true);
    try {
      const redirectTo = verifyRedirectTo;
      await supabase.auth.resend({
        type: 'signup',
        email: submittedEmail,
        options: { emailRedirectTo: redirectTo },
      });
      toast({ title: 'Email resent', description: 'Check your inbox again.' });
    } catch {
      toast({ title: 'Failed to resend email', variant: 'destructive' });
    } finally {
      setIsResending(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();

    if (password !== confirmPassword) {
      toast({
        title: 'Password Mismatch',
        description: 'Passwords do not match',
        variant: 'destructive',
      });
      return;
    }

    if (password.length < 8) {
      toast({
        title: 'Weak Password',
        description: 'Password must be at least 8 characters',
        variant: 'destructive',
      });
      return;
    }

    setIsLoading(true);

    try {
      const redirectTo = verifyRedirectTo;

      const capitalizedName = name.trim().replace(/\b\w/g, c => c.toUpperCase());

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: redirectTo,
          data: { full_name: capitalizedName },
        },
      });

      if (error) {
        logError('Signup', error);
        toast({
          title: 'Registration Failed',
          description: userFacingError(error),
          variant: 'destructive',
        });
        return;
      }

      // Supabase silently "succeeds" for existing emails when confirmation is on,
      // but returns an empty identities array instead of an error.
      if (data.user?.identities?.length === 0) {
        toast({
          title: 'Email already registered',
          description: 'An account with this email already exists. Try logging in instead.',
          variant: 'destructive',
        });
        return;
      }

      const userId = data.user?.id;

      if (userId) {
        const { error: profileError } = await supabase.from('user_profiles').insert([{
          user_id: userId,
          name: capitalizedName,
          email,
          role: 'user',
        }]);
        if (profileError) console.error('Profile insert failed:', profileError);
      }

      // Email confirmation is required — session will be null
      if (!data.session) {
        setSubmittedEmail(email);
        setEmailSent(true);
        return;
      }

      // Email confirmation is OFF — session exists, proceed directly
      toast({
        title: 'Account Created!',
        description: "Welcome! Let's set up your first device.",
      });
      setTimeout(() => navigate('/device-registration'), 1500);
    } catch {
      toast({
        title: 'Error',
        description: 'Something went wrong. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  // ── Check your inbox screen ───────────────────────────────────────────────
  if (emailSent) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-4">
        <div className="w-full max-w-md">
          <div className="bg-white rounded-2xl shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="bg-slate-900 text-white px-8 py-6">
              <img src={`${import.meta.env.BASE_URL}redtone-logo.png`} alt="REDtone" className="h-8 w-auto" />
            </div>

            {/* Body */}
            <div className="px-8 py-10 text-center">
              <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-5">
                <Mail className="h-8 w-8 text-green-600" />
              </div>
              <h2 className="text-2xl font-bold text-slate-900 mb-2">Check your inbox</h2>
              <p className="text-slate-500 text-sm mb-1">We sent a confirmation link to</p>
              <p className="text-slate-900 font-semibold text-base mb-4">{submittedEmail}</p>
              <p className="text-slate-400 text-xs mb-8">
                Click the link in the email to activate your account, then come back here and log in.
              </p>

              <div className="space-y-3">
                <Button
                  onClick={handleResend}
                  disabled={isResending}
                  variant="outline"
                  className="w-full border-slate-300"
                >
                  {isResending ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Sending...</>
                  ) : (
                    'Resend email'
                  )}
                </Button>
                <Button
                  onClick={() => navigate('/login')}
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-lg font-semibold"
                >
                  Go to login
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Signup form ───────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-4">
      <div className="w-full max-w-md">
        <div className="bg-white rounded-2xl shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="bg-slate-900 text-white px-8 py-6 relative flex items-center">
            <button
              onClick={() => navigate('/login')}
              className="text-white hover:text-slate-300 transition-colors mr-4"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <img src={`${import.meta.env.BASE_URL}redtone-logo.png`} alt="REDtone" className="h-8 w-auto" />
          </div>

          {/* Form */}
          <div className="px-8 py-8">
            <h2 className="text-2xl font-bold text-slate-900 mb-6">Sign up</h2>

            <form onSubmit={handleSignup} className="space-y-5">
              <div>
                <Label htmlFor="name" className="text-slate-600 text-sm font-medium mb-2 block">
                  Name
                </Label>
                <Input
                  id="name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-slate-400 focus:border-transparent transition-all"
                />
              </div>

              <div>
                <Label htmlFor="email" className="text-slate-600 text-sm font-medium mb-2 block">
                  Email
                </Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-slate-400 focus:border-transparent transition-all"
                />
              </div>

              <div>
                <Label htmlFor="password" className="text-slate-600 text-sm font-medium mb-2 block">
                  Password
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
                {isLoading ? 'Creating Account...' : 'Register'}
              </Button>

              {/* Divider */}
              <div className="relative my-2">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="bg-white px-3 text-slate-400">or</span>
                </div>
              </div>

              <GoogleSignInButton />
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Signup;
