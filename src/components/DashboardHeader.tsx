import { PhoneOff, LogOut, User, Shield, Settings, Bell, BellOff, Download, Smartphone, Calendar, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { supabase, getUserLocation, getUserSiteName } from '@/lib/supabase';
import { useCurrentUserProfile } from '@/hooks/useCurrentUserProfile';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { useEffect, useState } from 'react';

interface DashboardHeaderProps {
  lastUpdate: Date;
  isOnline: boolean;
  deviceStatus?: 'online' | 'offline' | 'connecting';
  // Settings dropdown props
  notificationsEnabled?: boolean;
  onNotificationToggle?: () => void;
  onScheduleClick?: () => void;
  onExportClick?: () => void;
  onDeviceManagementClick?: () => void;
}

const DashboardHeader = ({ 
  lastUpdate, 
  isOnline,
  deviceStatus = 'offline',
  notificationsEnabled = false,
  onNotificationToggle,
  onScheduleClick,
  onExportClick,
  onDeviceManagementClick
}: DashboardHeaderProps) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { data: userProfile } = useCurrentUserProfile();
  // Initialize site name and location from localStorage for immediate display, then update from database
  const [siteName, setSiteName] = useState(() => {
    const cached = localStorage.getItem('dashboard_siteName');
    return cached || '';
  });
  const [location, setLocation] = useState(() => {
    const cached = localStorage.getItem('dashboard_location');
    return cached || '';
  });

  useEffect(() => {
    // Load location and site name from device_management for the currently selected device
    const loadData = async () => {
      try {
        // Get the currently selected device from localStorage
        const selectedDeviceName = localStorage.getItem('selectedDeviceName');
        
        const [locationResult, siteNameResult] = await Promise.all([
          getUserLocation(selectedDeviceName || undefined),
          getUserSiteName(selectedDeviceName || undefined),
        ]);
        
        if (locationResult.success) {
          const city = locationResult.city || '';
          const state = locationResult.state || '';
          const formatted = city && state ? `${city}, ${state}` : city || state || '';
          setLocation(formatted);
          // Cache in localStorage for faster initial load next time
          if (formatted) {
            localStorage.setItem('dashboard_location', formatted);
          } else {
            localStorage.removeItem('dashboard_location');
          }
        }
        
        if (siteNameResult.success) {
          const newSiteName = siteNameResult.site_name || '';
          setSiteName(newSiteName);
          // Cache in localStorage for faster initial load next time
          if (newSiteName) {
            localStorage.setItem('dashboard_siteName', newSiteName);
          } else {
            localStorage.removeItem('dashboard_siteName');
          }
        }
      } catch (err) {
        console.error('Error loading dashboard data:', err);
      }
    };

    loadData();
    
    // Reload when selected device changes (cross-tab)
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'selectedDeviceName') {
        loadData();
      }
    };
    
    window.addEventListener('storage', handleStorageChange);
    
    // Also check for device changes periodically (for same-window changes)
    const intervalId = setInterval(() => {
      const currentDevice = localStorage.getItem('selectedDeviceName');
      if (currentDevice !== (window as any).__lastSelectedDevice) {
        (window as any).__lastSelectedDevice = currentDevice;
        loadData();
      }
    }, 1000); // Check every second
    
    return () => {
      window.removeEventListener('storage', handleStorageChange);
      clearInterval(intervalId);
    };
  }, []);


  const handleLogout = async () => {
    // Clear all user data before logout
    const { clearUserLocalStorage, clearReactQueryCache } = await import('@/lib/utils');
    clearUserLocalStorage();
    await clearReactQueryCache(); // Will import queryClient internally
    
    const { error } = await supabase.auth.signOut();
    
    if (error) {
      toast({
        title: "Error",
        description: "Failed to log out",
        variant: "destructive"
      });
    } else {
      toast({
        title: "Logged Out",
        description: "You have been successfully logged out",
      });
      navigate('/login');
    }
  };

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  };

  const formatDate = (date: Date) => {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  };

  return (
    <header className="bg-foreground text-background p-6 rounded-2xl mb-6 
      shadow border border-border backdrop-blur-sm
      transition-all duration-300 hover:shadow-md
      relative overflow-hidden">
      {/* Background overlay */}
      <div className="absolute inset-0 bg-foreground/95"></div>
      
      <div className="relative z-10 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="flex items-start gap-4 flex-1">
          <div className="flex flex-col flex-1">
            <div className="flex flex-col">
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight drop-shadow-sm text-background font-sans">
                {siteName}
              </h1>
              <p className="text-sm text-background/70 font-medium drop-shadow-sm mt-1 font-sans">
                {location}
              </p>
              <div className="text-sm text-background/70 font-medium drop-shadow-sm mt-1 font-sans">
                {formatDate(lastUpdate)}
              </div>
            </div>
          </div>
        </div>
        
        <div className="flex flex-col sm:items-end gap-3">
          <TooltipProvider>
            <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={onDeviceManagementClick}
              className={`
                w-10 h-10 p-0 rounded-lg border-0 relative
                ${onDeviceManagementClick ? 'cursor-pointer' : ''}
                ${deviceStatus === 'online' 
                  ? 'bg-emerald-500 text-white hover:bg-emerald-600' 
                  : deviceStatus === 'connecting'
                  ? 'bg-amber-500 text-white hover:bg-amber-600'
                  : 'bg-red-500 text-white hover:bg-red-600'}
                transition-all duration-200 hover:scale-105
              `}
              title={
                deviceStatus === 'online' 
                  ? onDeviceManagementClick ? 'Device online - Click to manage devices' : 'Device online'
                  : deviceStatus === 'connecting'
                  ? onDeviceManagementClick ? 'Connecting to device... - Click to manage devices' : 'Connecting to device...'
                  : onDeviceManagementClick ? 'Device offline - Click to manage devices' : 'Device offline'
              }
            >
              {deviceStatus === 'online' ? (
                <Smartphone className="h-5 w-5" />
              ) : deviceStatus === 'connecting' ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <div className="relative">
                  <Smartphone className="h-5 w-5" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="h-5 w-0.5 bg-white rotate-45 origin-center" />
                  </div>
                </div>
              )}
            </Button>
              
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-10 h-10 p-0 rounded-lg bg-background/10 hover:bg-background/20 text-background border-0 transition-all"
                  title="Settings"
                >
                  <Settings className="h-5 w-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 bg-card shadow-xl border-border p-2">
                {/* Admin (only for admin users) */}
                {userProfile?.role === 'admin' && (
                  <DropdownMenuItem
                    onClick={() => navigate('/admin')}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <Shield className="h-5 w-5 mr-3 text-destructive" />
                    <span className="font-medium text-foreground">Admin</span>
                  </DropdownMenuItem>
                )}

                {/* Schedule Manager */}
                {onScheduleClick && (
                  <DropdownMenuItem
                    onClick={onScheduleClick}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <Calendar className="h-5 w-5 mr-3 text-muted-foreground" />
                    <span className="font-medium text-foreground">Schedule</span>
                  </DropdownMenuItem>
                )}

                {/* Notification Toggle */}
                {onNotificationToggle && (
                  <DropdownMenuItem
                    onClick={onNotificationToggle}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    {notificationsEnabled ? (
                      <>
                        <Bell className="h-5 w-5 mr-3 text-primary" />
                        <span className="font-medium text-foreground">Notification</span>
                      </>
                    ) : (
                      <>
                        <BellOff className="h-5 w-5 mr-3 text-muted-foreground" />
                        <span className="font-medium text-foreground">Notification</span>
                      </>
                    )}
                  </DropdownMenuItem>
                )}

                {/* Export Data */}
                {onExportClick && (
                  <DropdownMenuItem
                    onClick={onExportClick}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <Download className="h-5 w-5 mr-3 text-muted-foreground" />
                    <span className="font-medium text-foreground">Export Data</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            
              <Button
                onClick={() => navigate('/profile')}
                variant="outline"
                size="sm"
                className="w-10 h-10 p-0 rounded-lg bg-background/10 hover:bg-background/20 text-background border-0 transition-all"
                title="Profile"
              >
                <User className="h-5 w-5" />
              </Button>
              
              <Button
                onClick={handleLogout}
                variant="outline"
                size="sm"
                className="w-10 h-10 p-0 rounded-lg bg-background/10 hover:bg-background/20 text-background border-0 transition-all"
                title="Logout"
              >
                <LogOut className="h-5 w-5" />
              </Button>
          </div>
          </TooltipProvider>
        </div>
      </div>
      
      {/* Last update moved to bottom right corner */}
      <div className="absolute bottom-4 right-6">
        <div className="text-sm text-background/80 font-medium">
          <span className="drop-shadow-sm">
            Last update: {formatTime(lastUpdate)}
          </span>
        </div>
      </div>
    </header>
  );
};

export default DashboardHeader;