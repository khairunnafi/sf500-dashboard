import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { UserManagement, AdminDevicePanel } from '@/components/admin';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { useCurrentUserProfile } from '@/hooks/useCurrentUserProfile';
type AdminTab = 'devices' | 'users';

const Admin: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>('devices');
  const navigate = useNavigate();
  const { toast } = useToast();
  const { data: profile, isLoading: profileLoading } = useCurrentUserProfile();

  useEffect(() => {
    if (profileLoading) return;

    if (!profile) {
      toast({ title: 'Access Denied', description: 'Failed to load user profile', variant: 'destructive' });
      navigate('/dashboard');
      return;
    }

    if (profile.role !== 'admin') {
      toast({ title: 'Access Denied', description: "You don't have permission to access this page", variant: 'destructive' });
      navigate('/dashboard');
      return;
    }

    setIsAdmin(true);
    setLoading(false);
  }, [profile, profileLoading, navigate, toast]);

  if (!isAdmin && !loading) return null;

  const tabs: { id: AdminTab; label: string }[] = [
    { id: 'devices', label: 'Devices' },
    { id: 'users', label: 'Users' },
  ];

  return (
    <div className="min-h-screen p-4 sm:p-6 font-sans relative overflow-hidden bg-gradient-to-br from-slate-100 to-slate-200">
      <div className="relative z-10 max-w-7xl mx-auto">

        {/* Header */}
        <div className="mb-6 space-y-4">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="text-sm text-foreground hover:text-primary transition-colors underline-offset-4 hover:underline inline-flex items-center gap-2"
          >
            ← Back
          </button>
          <div className="text-center">
            <h1 className="text-4xl font-bold text-foreground">Admin Panel</h1>
          </div>
        </div>

        {loading ? (
          <div className="bg-white/90 backdrop-blur-sm rounded-2xl p-6 shadow-lg border border-slate-200">
            <div className="space-y-4">
              <Skeleton className="h-8 w-48" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          </div>
        ) : (
          <div className="bg-white/90 backdrop-blur-sm rounded-2xl shadow-lg border border-slate-200 overflow-hidden">
            {/* Tab bar */}
            <div className="flex border-b border-border relative">
              <div
                className="absolute bottom-0 h-0.5 bg-primary transition-transform duration-300 ease-in-out"
                style={{
                  width: `${100 / tabs.length}%`,
                  transform: `translateX(${tabs.findIndex((t) => t.id === activeTab) * 100}%)`,
                }}
              />
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex-1 px-6 py-4 text-sm font-medium transition-colors
                    ${activeTab === tab.id
                      ? 'text-primary'
                      : 'text-muted-foreground hover:text-foreground'
                    }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Tab content */}
            <div className="p-6">
              {activeTab === 'devices' && <AdminDevicePanel />}
              {activeTab === 'users' && <UserManagement />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Admin;
