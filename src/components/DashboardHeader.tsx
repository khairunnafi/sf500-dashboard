import { LogOut, User, Shield, Settings, Download, Smartphone, Calendar, Loader2, HelpCircle, Wifi, ClipboardList, Wrench, LayoutGrid, RefreshCw } from 'lucide-react';
import DeviceConsole from '@/components/DeviceConsole';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { supabase, getUserLocation, getUserSiteName } from '@/lib/supabase';
import { useCurrentUserProfile } from '@/hooks/useCurrentUserProfile';
import { useSelectedDevice } from '@/hooks/useSelectedDevice';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { useEffect, useState } from 'react';
import WifiConfigDialog from '@/components/wifi-config-dialog';
import WeatherAnimation from '@/components/WeatherAnimation';
import { useWeather } from '@/hooks/useWeather';

interface WifiInfo {
  ssid: string;
  rssi: number;
  ip?: string;
}

interface DashboardHeaderProps {
  lastUpdate: Date;
  isOnline: boolean;
  deviceStatus?: 'online' | 'offline' | 'connecting';
  wifiInfo?: WifiInfo | null;
  onWifiForget?: () => void;
  onWifiPortal?: () => void;
  // Settings dropdown props
  onScheduleClick?: () => void;
  onRescanClick?: () => void;
  isRescanning?: boolean;
  onExportClick?: () => void;
  onDeviceManagementClick?: () => void;
  onActivityClick?: () => void;
  onEditLayoutClick?: () => void;
  logLines?: string[];
}

const DashboardHeader = ({
  lastUpdate,
  isOnline,
  deviceStatus = 'offline',
  wifiInfo = null,
  onWifiForget,
  onWifiPortal,
  onScheduleClick,
  onRescanClick,
  isRescanning = false,
  onExportClick,
  onDeviceManagementClick,
  onActivityClick,
  onEditLayoutClick,
  logLines = [],
}: DashboardHeaderProps) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { data: userProfile } = useCurrentUserProfile();
  const selectedDeviceName = useSelectedDevice();
  const [wifiDialogOpen, setWifiDialogOpen] = useState(false);
  // Initialize site name and location from localStorage for immediate display, then update from database
  const [siteName, setSiteName] = useState(() => {
    const cached = localStorage.getItem(STORAGE_KEYS.DASHBOARD_SITE_NAME);
    return cached || '';
  });
  const [location, setLocation] = useState(() => {
    const cached = localStorage.getItem(STORAGE_KEYS.DASHBOARD_LOCATION);
    return cached || '';
  });

  // Derive city/state/country from "City, State, Country" string for weather lookup
  const [weatherCity, weatherState, weatherCountry] = location
    ? location.split(',').map(s => s.trim())
    : ['', '', ''];
  const { weatherCode, isDay } = useWeather(weatherCity || null, weatherState || null, weatherCountry || null);

  useEffect(() => {
    const loadData = async () => {
      try {
        const [locationResult, siteNameResult] = await Promise.all([
          getUserLocation(selectedDeviceName || undefined),
          getUserSiteName(selectedDeviceName || undefined),
        ]);

        if (locationResult.success) {
          const city = locationResult.city || '';
          const state = locationResult.state || '';
          const country = locationResult.country || '';
          const formatted = [city, state, country].filter(Boolean).join(', ');
          setLocation(formatted);
          if (formatted) {
            localStorage.setItem(STORAGE_KEYS.DASHBOARD_LOCATION, formatted);
          } else {
            localStorage.removeItem(STORAGE_KEYS.DASHBOARD_LOCATION);
          }
        }

        if (siteNameResult.success) {
          const newSiteName = siteNameResult.site_name || '';
          setSiteName(newSiteName);
          if (newSiteName) {
            localStorage.setItem(STORAGE_KEYS.DASHBOARD_SITE_NAME, newSiteName);
          } else {
            localStorage.removeItem(STORAGE_KEYS.DASHBOARD_SITE_NAME);
          }
        }
      } catch (err) {
        console.error('Error loading dashboard data:', err);
      }
    };

    loadData();
  }, [selectedDeviceName]);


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

  const formatLastSeen = (date: Date): string => {
    const diff = Date.now() - date.getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 48) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
    const days = Math.floor(hrs / 24);
    return `${days} days ago`;
  };

  const formatDate = (date: Date) => {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  };

  const deviceStatusLabel =
    deviceStatus === 'online'
      ? onDeviceManagementClick ? 'Device online - Click to manage devices' : 'Device online'
      : deviceStatus === 'connecting'
      ? onDeviceManagementClick ? 'Connecting to device... - Click to manage devices' : 'Connecting to device...'
      : onDeviceManagementClick ? 'Device offline - Click to manage devices' : 'Device offline';

  const wifiStatusLabel = wifiInfo ? `WiFi: ${wifiInfo.ssid}` : 'Not connected';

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
              {selectedDeviceName && (
                <div className="inline-flex items-center mt-2 px-2.5 py-1 rounded-full bg-background/15 w-fit">
                  <span className="text-xs font-medium text-background/80 tracking-wide">
                    {selectedDeviceName.replace(/_/g, '-').toUpperCase()}
                  </span>
                </div>
              )}
            </div>
          </div>
          {weatherCode !== null && (
            <div className="flex-shrink-0 opacity-80 pointer-events-none select-none self-start">
              <WeatherAnimation weatherCode={weatherCode} isDay={isDay} width={75} height={49} />
            </div>
          )}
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
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : deviceStatus === 'connecting'
                  ? 'bg-amber-500 text-white hover:bg-amber-600'
                  : 'bg-red-500 text-white hover:bg-red-600'}
                transition-all duration-200 hover:scale-105
              `}
              title={deviceStatusLabel}
              aria-label={deviceStatusLabel}
            >
              {deviceStatus === 'online' ? (
                <Smartphone className="h-5 w-5" aria-hidden="true" />
              ) : deviceStatus === 'connecting' ? (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              ) : (
                <div className="relative" aria-hidden="true">
                  <Smartphone className="h-5 w-5" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="h-5 w-0.5 bg-white rotate-45 origin-center" />
                  </div>
                </div>
              )}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setWifiDialogOpen(true)}
              className={`
                w-10 h-10 p-0 rounded-lg border-0 relative
                ${wifiInfo
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-red-500 text-white hover:bg-red-600'}
                transition-all duration-200 hover:scale-105
              `}
              title={wifiStatusLabel}
              aria-label={wifiStatusLabel}
            >
              {wifiInfo ? (
                <Wifi className="h-5 w-5" aria-hidden="true" />
              ) : (
                <div className="relative" aria-hidden="true">
                  <Wifi className="h-5 w-5" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="h-5 w-0.5 bg-white rotate-45 origin-center" />
                  </div>
                </div>
              )}
            </Button>

            <WifiConfigDialog
              open={wifiDialogOpen}
              onOpenChange={setWifiDialogOpen}
              wifiInfo={wifiInfo}
              onForget={onWifiForget ?? (() => {})}
              onPortal={onWifiPortal ?? (() => {})}
            />

            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-10 h-10 p-0 rounded-lg bg-background/10 hover:bg-background/20 text-background border-0 transition-all"
                  title="Settings"
                  aria-label="Settings"
                >
                  <Settings className="h-5 w-5" aria-hidden="true" />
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

                {/* Edit Layout */}
                {onEditLayoutClick && (
                  <DropdownMenuItem
                    onClick={onEditLayoutClick}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <LayoutGrid className="h-5 w-5 mr-3 text-muted-foreground" />
                    <span className="font-medium text-foreground">Layout</span>
                  </DropdownMenuItem>
                )}

                {/* Activity Log */}
                {onActivityClick && (
                  <DropdownMenuItem
                    onClick={onActivityClick}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <ClipboardList className="h-5 w-5 mr-3 text-muted-foreground" />
                    <span className="font-medium text-foreground">Activity Log</span>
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

                {/* Rescan Sensors */}
                {onRescanClick && (
                  <DropdownMenuItem
                    onClick={onRescanClick}
                    disabled={isRescanning}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors data-[disabled]:opacity-50 data-[disabled]:cursor-not-allowed"
                  >
                    {isRescanning ? (
                      <Loader2 className="h-5 w-5 mr-3 text-muted-foreground animate-spin" />
                    ) : (
                      <RefreshCw className="h-5 w-5 mr-3 text-muted-foreground" />
                    )}
                    <span className="font-medium text-foreground">
                      {isRescanning ? 'Rescanning...' : 'Rescan Sensors'}
                    </span>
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

            <DeviceConsole
              lines={logLines}
              deviceName={selectedDeviceName}
              role={userProfile?.role}
            />

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-10 h-10 p-0 rounded-lg bg-background/10 hover:bg-background/20 text-background border-0 transition-all font-semibold text-sm tracking-wide"
                    title="Account"
                    aria-label="Account"
                  >
                    <User className="h-5 w-5" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52 bg-card shadow-xl border-border p-2">
                  {/* User info header */}
                  <div className="px-3 py-2 mb-1">
                    <p className="text-sm font-semibold text-foreground truncate">{userProfile?.name ?? 'Account'}</p>
                    <p className="text-xs text-muted-foreground truncate">{userProfile?.email ?? ''}</p>
                  </div>
                  <DropdownMenuSeparator className="mb-1" />

                  <DropdownMenuItem
                    onClick={() => navigate('/profile')}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <User className="h-4 w-4 mr-3 text-muted-foreground" />
                    <span className="font-medium text-foreground">Profile</span>
                  </DropdownMenuItem>

                  <DropdownMenuItem
                    onClick={() => navigate('/maintenance')}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <Wrench className="h-4 w-4 mr-3 text-muted-foreground" />
                    <span className="font-medium text-foreground">Maintenance</span>
                  </DropdownMenuItem>

                  <DropdownMenuItem
                    onClick={() => navigate('/helpdesk')}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <HelpCircle className="h-4 w-4 mr-3 text-muted-foreground" />
                    <span className="font-medium text-foreground">Help & Support</span>
                  </DropdownMenuItem>

                  <DropdownMenuSeparator className="my-1" />

                  <DropdownMenuItem
                    onClick={handleLogout}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <LogOut className="h-4 w-4 mr-3 text-destructive" />
                    <span className="font-medium text-destructive">Log Out</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
          </div>
          </TooltipProvider>
        </div>
      </div>
      
      {/* Last seen — only shown when device is offline */}
      {deviceStatus !== 'online' && (
        <div className="absolute bottom-3 right-5">
          <span className="text-xs text-background/50 drop-shadow-sm">
            Last seen: {formatLastSeen(lastUpdate)}
          </span>
        </div>
      )}
    </header>
  );
};

export default DashboardHeader;