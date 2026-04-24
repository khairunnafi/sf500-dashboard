import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase';
import { ArrowLeft } from 'lucide-react';

const Signup: React.FC = () => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();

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
      // Build redirect URL with base path for production
      const basePath = import.meta.env.PROD ? '/sf500' : '';
      const redirectTo = `${window.location.origin}${basePath}/login`;
      
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: redirectTo,
          data: {
            full_name: name,
            role: 'user' // Default role is user
          }
        }
      });

      if (error) {
        toast({
          title: "Registration Failed",
          description: error.message,
          variant: "destructive"
        });
        return;
      }

      const userId = data.user?.id;
      if (userId) {
        // Build profile data with only fields that exist in the database
        // Note: created_at and updated_at may be auto-generated, so we'll try without them first
        const profileData: any = {
          user_id: userId,
          name,
          role: 'user'
        };

        // Only include email if the column exists (it might not in all schemas)
        // Try with email first, will retry without if it fails
        if (email) {
          profileData.email = email;
        }

        // Try to insert profile - use insert first, if conflict then update
        let { error: profileError } = await supabase
          .from('user_profiles')
          .insert([profileData]);

        // If insert fails due to conflict (user already exists), try update instead
        if (profileError) {
          const isConflictError = profileError.code === '23505' || // PostgreSQL unique violation
            profileError.code === 'PGRST116' || // PostgREST conflict
            profileError.message?.includes('duplicate') ||
            profileError.message?.includes('already exists') ||
            profileError.message?.includes('unique constraint') ||
            profileError.message?.includes('conflict');

          if (isConflictError) {
            // User profile already exists, try to update it
            const updateData: any = {
              name,
              role: 'user'
            };
            if (email) {
              updateData.email = email;
            }
            
            const { error: updateError } = await supabase
              .from('user_profiles')
              .update(updateData)
              .eq('user_id', userId);

            if (updateError) {
              console.error('Profile update error:', updateError);
              // If update also fails, it might be a column issue
              const isColumnError = updateError.code === 'PGRST204' ||
                updateError.message?.includes("Could not find the") ||
                updateError.message?.includes("column") ||
                updateError.message?.includes("does not exist");

              if (isColumnError) {
                // Retry update without potentially missing columns
                const { error: retryError } = await supabase
                  .from('user_profiles')
                  .update({
                    name,
                    role: 'user'
                  })
                  .eq('user_id', userId);

                if (retryError) {
                  console.error('Profile creation error (retry failed):', retryError);
                  toast({
                    title: "Profile Setup Failed",
                    description: "We created your account, but couldn't save your profile details.",
                    variant: "destructive"
                  });
                  return;
                }
              } else {
                console.error('Profile update error:', updateError);
                toast({
                  title: "Profile Setup Failed",
                  description: "We created your account, but couldn't save your profile details.",
                  variant: "destructive"
                });
                return;
              }
            }
          }
        } else {
          // Check if it's a column error
          const isColumnError = profileError.code === 'PGRST204' ||
            profileError.message?.includes("Could not find the") ||
            profileError.message?.includes("column") ||
            profileError.message?.includes("does not exist");

          if (isColumnError) {
            // Remove potentially missing columns and retry
            const retryData: any = {
              user_id: userId,
              name,
              role: 'user'
            };

            const { error: retryError } = await supabase
              .from('user_profiles')
              .insert([retryData]);

            if (retryError) {
              console.error('Profile creation error (retry failed):', retryError);
              toast({
                title: "Profile Setup Failed",
                description: "We created your account, but couldn't save your profile details.",
                variant: "destructive"
              });
              return;
            }
          } else {
            console.error('Profile creation error:', profileError);
            toast({
              title: "Profile Setup Failed",
              description: "We created your account, but couldn't save your profile details.",
              variant: "destructive"
            });
            return;
          }
        }
      }

      toast({
        title: "Account Created! 🎉",
        description: "Welcome! Let's set up your first device.",
      });
      // Navigate to device registration after successful signup
      setTimeout(() => {
        navigate('/device-registration');
      }, 1500);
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
            <img 
              src="/sf500/redtone-logo.png" 
              alt="REDtone" 
              className="h-8 w-auto"
            />
          </div>

          {/* Signup Form */}
          <div className="px-8 py-8">
            <h2 className="text-2xl font-bold text-slate-900 mb-6">Sign up</h2>

            <form onSubmit={handleSignup} className="space-y-5">
              {/* Name */}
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

              {/* Email */}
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

              {/* Password */}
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
                {isLoading ? 'Creating Account...' : 'Register'}
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Signup;
