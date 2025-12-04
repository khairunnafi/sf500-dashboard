import { PhoneOff, LogOut, User, Shield, Edit2, Check, X, Settings, Bell, BellOff, Download, Smartphone, Calendar, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { supabase, getUserLocation } from '@/lib/supabase';
import { useCurrentUserProfile } from '@/hooks/useCurrentUserProfile';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { useEffect, useState } from 'react';

interface DashboardHeaderProps {
  farmName?: string;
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
  farmName: initialFarmName = "Hydroponic Farm", 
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
  const [isEditing, setIsEditing] = useState(false);
  const [farmName, setFarmName] = useState(() => {
    const saved = localStorage.getItem('dashboard_farmName');
    return saved || initialFarmName;
  });
  const [location, setLocation] = useState('');
  const [editFarmName, setEditFarmName] = useState(farmName);

  useEffect(() => {
    // Load location from device_management via user profile devices
    const loadLocation = async () => {
      try {
        const locationResult = await getUserLocation();
        if (locationResult.success) {
          const city = locationResult.city || '';
          const state = locationResult.state || '';
          const formatted = city && state ? `${city}, ${state}` : city || state || '';
          setLocation(formatted);
        }
      } catch (err) {
        console.error('Error loading dashboard location:', err);
      }
    };

    loadLocation();
  }, []);

  const handleSave = () => {
    if (!editFarmName.trim()) {
      toast({
        title: "Error",
        description: "Farm name cannot be empty",
        variant: "destructive"
      });
      return;
    }
    
    setFarmName(editFarmName.trim());
    localStorage.setItem('dashboard_farmName', editFarmName.trim());
    setIsEditing(false);
    
    toast({
      title: "Saved",
      description: "Dashboard information updated",
    });
  };

  const handleCancel = () => {
    setEditFarmName(farmName);
    setIsEditing(false);
  };

  const handleLogout = async () => {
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
            {isEditing ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Input
                    value={editFarmName}
                    onChange={(e) => setEditFarmName(e.target.value)}
                    className="text-2xl font-bold bg-background/10 text-background border-background/20 focus:border-background/40 h-10 w-[300px]"
                    placeholder="Farm Name"
                  />
                  <Button
                    onClick={handleSave}
                    size="sm"
                    className="w-8 h-8 p-0 bg-primary text-primary-foreground hover:opacity-90"
                    title={isOnline ? 'Connected' : 'Disconnected'}
                  >
                    <Check className="h-4 w-4" />
                  </Button>
                  <Button
                    onClick={handleCancel}
                    size="sm"
                    variant="outline"
                    className="w-8 h-8 p-0 bg-background/10 text-background border-background/20 hover:bg-background/20"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2">
                <div className="flex flex-col">
                  <h1 className="text-3xl sm:text-4xl font-bold tracking-tight drop-shadow-sm text-background font-sans">
                    {farmName}
                  </h1>
                  <p className="text-sm text-background/70 font-medium drop-shadow-sm mt-1 font-sans">
                    {location}
                  </p>
                  <div className="text-sm text-background/70 font-medium drop-shadow-sm mt-1 font-sans">
                    {formatDate(lastUpdate)}
                  </div>
                </div>
                <Button
                  onClick={() => setIsEditing(true)}
                  size="sm"
                  variant="ghost"
                  className="w-8 h-8 p-0 text-background/60 hover:text-background hover:bg-background/10 mt-1"
                >
                  <Edit2 className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        </div>
        
        <div className="flex flex-col sm:items-end gap-3">
          <TooltipProvider>
            <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              className={`
                w-10 h-10 p-0 rounded-lg border-0 relative
                ${deviceStatus === 'online' 
                  ? 'bg-emerald-500 text-white hover:bg-emerald-600' 
                  : deviceStatus === 'connecting'
                  ? 'bg-amber-500 text-white hover:bg-amber-600'
                  : 'bg-red-500 text-white hover:bg-red-600'}
                transition-all duration-200 hover:scale-105
              `}
              title={
                deviceStatus === 'online' 
                  ? 'Device online' 
                  : deviceStatus === 'connecting'
                  ? 'Connecting to device...'
                  : 'Device offline'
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

                {/* Device Management */}
                {onDeviceManagementClick && (
                  <DropdownMenuItem
                    onClick={onDeviceManagementClick}
                    className="cursor-pointer p-3 rounded-lg hover:bg-muted transition-colors"
                  >
                    <Smartphone className="h-5 w-5 mr-3 text-muted-foreground" />
                    <span className="font-medium text-foreground">Device</span>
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