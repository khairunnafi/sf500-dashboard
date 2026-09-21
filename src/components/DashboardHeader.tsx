import { LogOut, User, Shield, Settings, Download, Smartphone, Calendar, Loader2, HelpCircle, Wifi, SignalHigh, ClipboardList, Wrench, LayoutGrid, RefreshCw, Bell, Terminal, ChevronsDown, ChevronsUp, Check } from 'lucide-react';
import DeviceConsole from '@/components/DeviceConsole';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator, DropdownMenuLabel } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { supabase, getUserLocation, getUserSiteName, getOverdueMaintenanceCount, getOpenCaseCount } from '@/lib/supabase';
import { useCurrentUserProfile } from '@/hooks/useCurrentUserProfile';
import { useSelectedDevice } from '@/hooks/useSelectedDevice';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { clearUserLocalStorage, clearReactQueryCache } from '@/lib/utils';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { useEffect, useState } from 'react';
import WifiConfigDialog from '@/components/wifi-config-dialog';
import WeatherAnimation from '@/components/WeatherAnimation';
import { useWeather } from '@/hooks/useWeather';
import type { AlarmEvent } from '@/hooks/use-alarms';
import { severityIcon, severityIconColor, fmtTime } from '@/lib/alarm-display';
import { useIsMobile } from '@/hooks/use-mobile';
import type { CellularInfo } from '@/hooks/useMQTTSensorData';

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
  cellularInfo?: CellularInfo | null;
  onWifiForget?: () => void;
  onWifiPortal?: () => void;
  alarmEvents?: AlarmEvent[];
  alarmsCardVisible?: boolean;
  onAckAlarm?: (eventId: string) => void;
  onResetAutoDosing?: () => Promise<void>;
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
  cellularInfo = null,
  onWifiForget,
  onWifiPortal,
  alarmEvents = [],
  alarmsCardVisible = true,
  onAckAlarm,
  onResetAutoDosing,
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
  const isMobile = useIsMobile();
  const [wifiDialogOpen, setWifiDialogOpen] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [actionsExpanded, setActionsExpanded] = useState(false);
  const [acking, setAcking] = useState(false);
  // Initialize site name and location from localStorage for immediate display, then update from database
  const [siteName, setSiteName] = useState(() => {
    const cached = localStorage.getItem(STORAGE_KEYS.DASHBOARD_SITE_NAME);
    return cached || '';
  });
  const [location, setLocation] = useState(() => {
    const cached = localStorage.getItem(STORAGE_KEYS.DASHBOARD_LOCATION);
    return cached || '';
  });
  const [maintenanceAlertCount, setMaintenanceAlertCount] = useState(0);
  const [supportAlertCount, setSupportAlertCount] = useState(0);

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

  useEffect(() => {
    if (!selectedDeviceName) {
      setMaintenanceAlertCount(0);
      return;
    }
    let cancelled = false;
    getOverdueMaintenanceCount(selectedDeviceName)
      .then((count) => { if (!cancelled) setMaintenanceAlertCount(count); })
      .catch((err) => console.error('Error loading maintenance alert count:', err));
    return () => { cancelled = true; };
  }, [selectedDeviceName]);

  const isStaff = userProfile?.role === 'admin' || userProfile?.role === 'technical';
  // Primitive, not the userProfile object itself — an unrelated cache patch
  // to the profile query (e.g. name/email edited elsewhere) changes the
  // object's reference without changing isStaff, and depending on the
  // object would re-fire this effect and its network call for no reason.
  const profileLoaded = userProfile !== undefined;

  useEffect(() => {
    // Wait for the profile query to resolve so we don't fire once as a
    // regular user and again once staff status is known.
    if (!profileLoaded) return;
    let cancelled = false;
    getOpenCaseCount(isStaff)
      .then((count) => { if (!cancelled) setSupportAlertCount(count); })
      .catch((err) => console.error('Error loading support alert count:', err));
    return () => { cancelled = true; };
  }, [profileLoaded, isStaff]);

  const accountAlertCount = maintenanceAlertCount + supportAlertCount;
  const formatBadgeCount = (count: number) => (count > 99 ? '99+' : String(count));

  const handleLogout = async () => {
    // Clear all user data before logout
    clearUserLocalStorage();
    clearReactQueryCache();
    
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

  const isOnCellular = Boolean(cellularInfo?.active);
  const wifiStatusLabel = isOnCellular
    ? `Cellular (4G)${cellularInfo?.apn ? `: ${cellularInfo.apn}` : ''}`
    : wifiInfo
    ? `WiFi: ${wifiInfo.ssid}`
    : 'Not connected';

  const activeAlarms = alarmEvents.filter(a => a.status === 'active');
  const hasCriticalAlarm = activeAlarms.some(a => a.severity === 'critical');
  const alarmStatusLabel = activeAlarms.length === 0
    ? 'No active alarms'
    : `${activeAlarms.length} active alarm${activeAlarms.length === 1 ? '' : 's'}${hasCriticalAlarm ? ' (critical)' : ''}. Click to view.`;

  const handleViewFullAlarmsCard = () => {
    const el = document.getElementById('alarms-card');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      toast({
        title: 'Alarms card is hidden',
        description: 'Enable it from the Layout menu to see full alarm details.',
      });
    }
  };

  const handleAckAll = async () => {
    if (acking || !onAckAlarm) return;
    setAcking(true);
    try {
      if (activeAlarms.some(a => a.alarmId === 'auto_dosing_alarm') && onResetAutoDosing) {
        await onResetAutoDosing();
      }
      activeAlarms.forEach(a => onAckAlarm(a.eventId));
    } finally {
      setAcking(false);
    }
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
            <div className="flex items-center gap-5">
            <div className="flex items-center gap-2">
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
                ${isOnCellular || wifiInfo
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-red-500 text-white hover:bg-red-600'}
                transition-all duration-200 hover:scale-105
              `}
              title={wifiStatusLabel}
              aria-label={wifiStatusLabel}
            >
              {isOnCellular ? (
                <SignalHigh className="h-5 w-5" aria-hidden="true" />
              ) : wifiInfo ? (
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

            {alarmsCardVisible ? (
              <Button
                variant="outline"
                size="sm"
                onClick={handleViewFullAlarmsCard}
                className={`
                  w-10 h-10 p-0 rounded-lg border-0 relative
                  ${hasCriticalAlarm
                    ? 'bg-red-500 text-white hover:bg-red-600'
                    : activeAlarms.length > 0
                    ? 'bg-amber-500 text-white hover:bg-amber-600'
                    : 'bg-background/10 hover:bg-background/20 text-background'}
                  transition-all duration-200 hover:scale-105
                `}
                title={alarmStatusLabel}
                aria-label={alarmStatusLabel}
              >
                <Bell className="h-5 w-5" aria-hidden="true" />
                {activeAlarms.length > 0 && (
                  <span className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-white text-red-600 text-[10px] font-bold flex items-center justify-center">
                    {activeAlarms.length}
                  </span>
                )}
              </Button>
            ) : (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className={`
                      w-10 h-10 p-0 rounded-lg border-0 relative
                      ${hasCriticalAlarm
                        ? 'bg-red-500 text-white hover:bg-red-600'
                        : activeAlarms.length > 0
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'bg-background/10 hover:bg-background/20 text-background'}
                      transition-all duration-200 hover:scale-105
                    `}
                    title={alarmStatusLabel}
                    aria-label={alarmStatusLabel}
                  >
                    <Bell className="h-5 w-5" aria-hidden="true" />
                    {activeAlarms.length > 0 && (
                      <span className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-white text-red-600 text-[10px] font-bold flex items-center justify-center">
                        {activeAlarms.length}
                      </span>
                    )}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align={isMobile ? 'start' : 'end'} collisionPadding={12} className="w-80 max-w-[calc(100vw-24px)] bg-card shadow-xl border-border p-2">
                  <div className="flex items-center justify-between px-3 py-2">
                    <p className="text-sm font-semibold text-foreground">Alarms</p>
                    {activeAlarms.length > 0 && onAckAlarm && (
                      <button
                        type="button"
                        onClick={handleAckAll}
                        disabled={acking}
                        title="Acknowledge all"
                        aria-label="Acknowledge all"
                        className="h-6 w-6 flex items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  {activeAlarms.length === 0 ? (
                    <div className="px-3 py-4 text-center text-sm text-muted-foreground">No active alarms</div>
                  ) : (
                    <div className="max-h-[260px] overflow-y-auto space-y-1">
                      {activeAlarms.map((a) => {
                        const Icon = severityIcon[a.severity];
                        return (
                          <div key={a.eventId} className="flex items-start gap-2 px-3 py-2 rounded-lg hover:bg-muted transition-colors">
                            <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${severityIconColor[a.severity]}`} aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm text-foreground break-words">
                                {a.message.replace(/\s*\((?:min|max)[^)]*\)$/i, '')}
                              </p>
                              <p className="text-xs text-muted-foreground">{fmtTime(a.triggeredAt)}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            </div>

            <WifiConfigDialog
              open={wifiDialogOpen}
              onOpenChange={setWifiDialogOpen}
              wifiInfo={wifiInfo}
              cellularInfo={cellularInfo}
              onForget={onWifiForget ?? (() => {})}
              onPortal={onWifiPortal ?? (() => {})}
            />

            <div className="flex items-center gap-2">
            <DropdownMenu modal={false} onOpenChange={(open) => { if (!open) setActionsExpanded(false); }}>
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
              <DropdownMenuContent
                align="end"
                className="w-64 bg-card shadow-xl border-border p-2 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto"
              >
                {/* Admin section: Admin page (admin only) + Device Console (admin/technical) */}
                {(userProfile?.role === 'admin' || userProfile?.role === 'technical') && (
                  <>
                    <DropdownMenuLabel className="px-3 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">
                      Admin
                    </DropdownMenuLabel>

                    {userProfile?.role === 'admin' && (
                      <DropdownMenuItem
                        onClick={() => navigate('/admin')}
                        className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                      >
                        <Shield className="h-5 w-5 mr-3 text-destructive" />
                        <span className="font-medium text-foreground">Admin</span>
                      </DropdownMenuItem>
                    )}

                    <DropdownMenuItem
                      onClick={() => setConsoleOpen(true)}
                      className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                    >
                      <Terminal className="h-5 w-5 mr-3 text-muted-foreground" />
                      <span className="font-medium text-foreground">Device Console</span>
                    </DropdownMenuItem>

                    <DropdownMenuSeparator className="my-1" />
                  </>
                )}

                {/* Views section */}
                {(onEditLayoutClick || onActivityClick || onScheduleClick) && (
                  <DropdownMenuLabel className="px-3 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">
                    Views
                  </DropdownMenuLabel>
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

                {/* Actions section: collapsed behind a chevron toggle to keep the menu short by default */}
                {(onRescanClick || onExportClick) && (
                  <>
                    {actionsExpanded && (
                      <>
                        <DropdownMenuSeparator className="my-1" />
                        <DropdownMenuLabel className="px-3 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">
                          Actions
                        </DropdownMenuLabel>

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
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => setActionsExpanded((v) => !v)}
                      aria-expanded={actionsExpanded}
                      aria-label={actionsExpanded ? 'Show fewer options' : 'Show more options'}
                      className="w-full flex items-center justify-center py-1.5 mt-0.5 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    >
                      {actionsExpanded ? (
                        <ChevronsUp className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ChevronsDown className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            <DeviceConsole
              lines={logLines}
              deviceName={selectedDeviceName}
              role={userProfile?.role}
              open={consoleOpen}
              onOpenChange={setConsoleOpen}
            />

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-10 h-10 p-0 rounded-lg bg-background/10 hover:bg-background/20 text-background border-0 transition-all font-semibold text-sm tracking-wide relative group"
                    title="Account"
                    aria-label="Account"
                  >
                    <User className="h-5 w-5" aria-hidden="true" />
                    {accountAlertCount > 0 && (
                      <span className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center group-data-[state=open]:hidden">
                        {formatBadgeCount(accountAlertCount)}
                      </span>
                    )}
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
                    {maintenanceAlertCount > 0 && (
                      <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold">
                        {formatBadgeCount(maintenanceAlertCount)}
                      </span>
                    )}
                  </DropdownMenuItem>

                  <DropdownMenuItem
                    onClick={() => navigate('/helpdesk')}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <HelpCircle className="h-4 w-4 mr-3 text-muted-foreground" />
                    <span className="font-medium text-foreground">Help & Support</span>
                    {supportAlertCount > 0 && (
                      <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold">
                        {formatBadgeCount(supportAlertCount)}
                      </span>
                    )}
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