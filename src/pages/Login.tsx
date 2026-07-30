import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { userFacingError, logError } from '@/lib/errors';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { CheckCircle2 } from 'lucide-react';
import GoogleSignInButton from '@/components/GoogleSignInButton';

const Login: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const isVerified = searchParams.get(STORAGE_KEYS.VERIFIED_PARAM) === 'true';

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        logError('Login', error);
        toast({
          title: "Login Failed",
          description: userFacingError(error),
          variant: "destructive"
        });
      } else {
        toast({
          title: "Welcome Back!",
          description: "Successfully logged in",
        });
        // Use replace to avoid back button issues
        navigate('/dashboard', { replace: true });
      }
    } catch (error) {
      toast({
        title: "Error",
        description: "Something went wrong. Please try again.",
        variant: "destructive"
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-4">
      <div className="w-full max-w-md">
        {/* Card Container */}
        <div className="bg-white rounded-2xl shadow-2xl overflow-hidden">
          {/* Header Section with Logo */}
          <div className="bg-slate-900 text-white px-8 py-6 relative">
            <div className="flex items-center justify-between">
              {/* REDtone Logo */}
              <div className="flex-1">
                <img
                  src={`${import.meta.env.BASE_URL}redtone-logo.png`}
                  alt="REDtone"
                  className="h-8 w-auto"
                />
              </div>
              {/* Organic GIF Logo */}
              <div className="w-16 h-16 bg-white rounded-full flex items-center justify-center shadow-lg overflow-hidden">
                <img
                  src={`${import.meta.env.BASE_URL}organic.gif`}
                  alt="Logo"
                  className="w-12 h-12 object-contain"
                />
              </div>
            </div>
          </div>

          {/* Login Form */}
          <div className="px-8 py-8">
            {isVerified && (
              <div className="mb-6 rounded-lg bg-green-50 border border-green-200 p-3 flex items-center gap-3">
                <CheckCircle2 className="h-5 w-5 text-green-600 flex-shrink-0" />
                <p className="text-sm text-green-800 font-medium">Email verified! Please sign in to continue.</p>
              </div>
            )}
            <h2 className="text-2xl font-bold text-slate-900 mb-6">Login</h2>
            
            <form onSubmit={handleLogin} className="space-y-5">
              {/* Email Field */}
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

              {/* Password Field */}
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
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-slate-400 focus:border-transparent transition-all"
                />
              </div>

              {/* Footer Links */}
              <div className="flex items-center justify-between text-sm pt-2">
                <button
                  type="button"
                  onClick={() => navigate('/forgot-password')}
                  className="text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Forgot password?
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/signup')}
                  className="text-slate-900 font-medium hover:text-slate-700 transition-colors"
                >
                  Create an account
                </button>
              </div>

              {/* Submit Button */}
              <Button
                type="submit"
                disabled={isLoading}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-lg font-semibold transition-all mt-6"
              >
                {isLoading ? 'Signing in...' : 'Sign in'}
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

export default Login;
