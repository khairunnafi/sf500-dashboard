import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { MQTT_BROKER, MQTT_CREDENTIALS } from '@/lib/mqtt-config';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger, DialogPortal } from '@/components/ui/dialog';
import { getECConfig, getWaterLevelConfig, getDeviceAutoDosingConfig, saveDeviceAutoDosingConfig, getDeviceMixingPump, logActivity, getDeviceSensorPresence, getTasmotaPlugConfig, getDeviceAlertsEnabled, setDeviceAlertsEnabled, sensorNumericId, type SensorPresence } from '@/lib/supabase';
import DashboardHeader from '@/components/DashboardHeader';
import ECMonitorCard from '@/components/ECMonitorCard';
import WaterLevelCard from '@/components/WaterLevelCard';
import AmbientCard from '@/components/AmbientCard';
import RainCard from '@/components/RainCard';
import AqiCard from '@/components/AqiCard';
import NoiseCard from '@/components/NoiseCard';
import WindRoseCard from '@/components/WindRoseCard';
import { DatePicker } from '@/components/DatePicker';
import LoadingAnimation from '@/components/LoadingAnimation';
import { Skeleton } from '@/components/ui/skeleton';
import InstallPrompt from '@/components/InstallPrompt';
import RelayControlCard from '@/components/RelayControlCard';
import ScheduleManager from '@/components/Schedule.tsx';
import AlarmsCard from '@/components/alarms-card';
import AnalyticsCard from '@/components/AnalyticsCard';
import ForecastCard from '@/components/ForecastCard';
import FarmLogCard from '@/components/FarmLogCard';
import { useAlarms, type WlSensorReading } from '@/hooks/use-alarms';
import { useMaintenanceAlerts, type DisplayAlarm } from '@/hooks/use-maintenance-alerts';
import { useLayoutConfig } from '@/hooks/useLayoutConfig';
import { LayoutEditor } from '@/components/LayoutEditor';
import type { CardInstance } from '@/lib/card-registry';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Download, Bell, BellOff, Settings, Calendar, Plus, Trash2, MoreVertical, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { useNavigate } from 'react-router-dom';
import { useMqttSensorData, type SensorDataHistory } from '@/hooks/useMQTTSensorData';
import { deriveDeviceSuffix, supportsInstantAutoDosingReset } from '@/lib/device-utils';
import { useNotifications } from '@/hooks/useNotifications';
import { useCurrentUserProfile } from '@/hooks/useCurrentUserProfile';
import { useQueryClient } from '@tanstack/react-query';
import mqtt from 'mqtt';

function timeAgo(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} days ago`;
}

const NO_DEVICE_TOAST = {
  title: "No device selected",
  variant: "destructive" as const,
};

// One tank config (height + capacity) per WL sensor ID (e.g. 'wl_13').
interface TankConfig { tankHeightMm: number; maxCapacityLitres: number }
const DEFAULT_TANK_CONFIG: TankConfig = { tankHeightMm: 200, maxCapacityLitres: 0 };

const Dashboard = () => {
  const [wlConfigs, setWlConfigs] = useState<Record<string, TankConfig>>({});
  const [lastUpdate, setLastUpdate] = useState(new Date());
  const [showLoadingAnimation, setShowLoadingAnimation] = useState(false);
  const [ecThreshold, setECThreshold] = useState({ min: 1.2, max: 4.0 });
  const [waterlevelMin, setWaterlevelMin] = useState(50);
  const [exportStart, setExportStart] = useState(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.toISOString().slice(0, 10);
  });
  const [exportEnd, setExportEnd] = useState(() => {
    const d = new Date();
    return d.toISOString().slice(0, 10);
  });
  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [isDeviceSettingsOpen, setIsDeviceSettingsOpen] = useState(false);
  const [isScheduleOpen, setIsScheduleOpen] = useState(false);
  const [userDevices, setUserDevices] = useState<any[]>([]);
  const [deviceAlertsEnabled, setDeviceAlertsEnabledSet] = useState<Set<string>>(new Set());
  const [togglingDeviceAlert, setTogglingDeviceAlert] = useState<string | null>(null);
  const [selectedDeviceMAC, setSelectedDeviceMAC] = useState<string | null>(
    () => localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_MAC),
  );
  const [selectedDeviceName, setSelectedDeviceName] = useState<string | null>(
    () => localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME),
  );
  const [deviceLoading, setDeviceLoading] = useState(true);
  const [devicePage, setDevicePage] = useState(1);
  const [deviceSearch, setDeviceSearch] = useState('');
  const DEVICE_PAGE_SIZE = 5;
  const [sensorPresence, setSensorPresence] = useState<SensorPresence | null>(null);
  const [autoDosingEnabled, setAutoDosingEnabled] = useState(false);
  const [tasmotaPlugEnabled, setTasmotaPlugEnabled] = useState(false);
  const [tasmotaPlugTopic, setTasmotaPlugTopic] = useState<string | null>(null);
  const [tasmotaPlugMode, setTasmotaPlugMode] = useState<'refill' | 'fertigate' | 'custom'>('custom');
  const [tasmotaPlugName, setTasmotaPlugName] = useState<string | null>(null);
  const [tasmotaPlugHost, setTasmotaPlugHost] = useState<string | null>(null);
  const [mixingPumpEnabled, setMixingPumpEnabled] = useState(false);
  const [ecTarget, setECTarget] = useState(1.6);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const hasInitiallyLoaded = useRef(false);
  const { toast } = useToast();
  const navigate = useNavigate();
  const { data: currentProfile, isLoading: profileLoading } = useCurrentUserProfile();
  const queryClient = useQueryClient();
  
  // Use MQTT data from broker with user's device MAC
  const { dataHistory, isConnected, lastMessageTimestamp, wifiInfo, cellularInfo, autoDosingInfo, sensorStatus, plugStatus, rainfall, fwVersion, logLines, clearWifiInfo } = useMqttSensorData(selectedDeviceMAC, selectedDeviceName);
  const { permission, requestPermission, sendNotification } = useNotifications();

  const displayData = dataHistory && dataHistory.length > 0 ? dataHistory : [];

  const {
    visibleCards,
    hiddenCards,
    isEditMode,
    enterEditMode,
    cancelEdit,
    moveCard,
    toggleVisibility,
    columns,
    setColumns,
    saveLayout,
    isSaving,
    isSavedVisible,
  } = useLayoutConfig(selectedDeviceName, sensorPresence);

  const gridColsClass = columns === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-2';

  const handleDeviceSelect = (deviceMac: string, deviceName?: string | null) => {
    setSelectedDeviceMAC(deviceMac);
    localStorage.setItem(STORAGE_KEYS.SELECTED_DEVICE_MAC, deviceMac);

    if (deviceName) {
      setSelectedDeviceName(deviceName);
      localStorage.setItem(STORAGE_KEYS.SELECTED_DEVICE_NAME, deviceName);
    }

    // Notify useSelectedDevice (and any other listeners) in the same tab
    window.dispatchEvent(new Event('device-selected'));
  };

  const loadUserDevices = useCallback(async () => {
    setDeviceLoading(true);
    try {
      const { supabase } = await import('@/lib/supabase');

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        return;
      }

      // Query the profile's device list directly rather than trusting the React
      // Query–cached `currentProfile` — that cache can still be stale for a moment
      // right after this component mounts (e.g. navigating back from Device
      // Registration), which was causing a freshly-linked device to go missing
      // from this list until a manual page reload.
      const { data: profileRow, error: profileRowError } = await supabase
        .from('user_profiles')
        .select('device')
        .eq('user_id', user.id)
        .maybeSingle();
      if (profileRowError) {
        console.error('Error fetching profile devices:', profileRowError);
      }

      // Fall back to the last selected device (localStorage) so that a freshly
      // linked device is picked up even if the profile row read above fails.
      let allowedDevices: string[] = Array.isArray(profileRow?.device) ? profileRow.device.filter(Boolean) : [];
      if (!allowedDevices || allowedDevices.length === 0) {
        const savedDeviceName = localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME);
        if (savedDeviceName) {
          allowedDevices = [savedDeviceName];
        }
      }

      let devices: any[] = [];
      if (allowedDevices && allowedDevices.length > 0) {
        const { data, error: devicesError } = await supabase
          .from('device_management')
          .select('id, device, mac, status, site_name, updated_at, last_heartbeat_at')
          .in('device', allowedDevices);

        if (devicesError) {
          console.error('Error fetching devices:', devicesError);
        } else {
          devices = data || [];
        }

        // Fetch true "last seen" from sensor_metrics (firmware-only writes) so that
        // dashboard config changes don't pollute the online/offline timestamp.
        const lastSeenMap: Record<string, string> = {};
        const { data: rpcData, error: rpcError } = await supabase.rpc('get_device_last_seen');
        if (!rpcError && rpcData) {
          (rpcData as any[]).forEach((row) => { lastSeenMap[row.device] = row.last_seen; });
        } else {
          const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
          const { data: lsData } = await supabase
            .from('sensor_metrics')
            .select('device, updated_at')
            .in('device', allowedDevices)
            .gte('updated_at', since)
            .order('updated_at', { ascending: false })
            .limit(200);
          if (lsData) {
            lsData.forEach((row: { device: string; updated_at: string }) => {
              if (!lastSeenMap[row.device]) lastSeenMap[row.device] = row.updated_at;
            });
          }
        }

        // Prefer whichever is more recent: sensor last seen, or last_heartbeat_at.
        // last_heartbeat_at is written only by firmware's updateDeviceStatus(), never by
        // config writes, so — unlike updated_at — it's safe to use here too.
        devices = devices.map((d) => {
          const sensorLastSeen = lastSeenMap[d.device] || null;
          const heartbeat = d.last_heartbeat_at || null;
          const last_seen = sensorLastSeen && heartbeat
            ? (new Date(sensorLastSeen).getTime() > new Date(heartbeat).getTime() ? sensorLastSeen : heartbeat)
            : (sensorLastSeen || heartbeat || null);
          return { ...d, last_seen };
        });
      }

      setUserDevices(devices || []);

      if (devices && devices.length > 0) {
        // Prefer the device previously selected in localStorage, if present
        const savedMac = localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_MAC);
        const savedName = localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME);
        const preferred =
          devices.find((d) => savedMac && d.mac === savedMac) ||
          devices.find((d) => savedName && d.device === savedName) ||
          devices[0];

        if (preferred) {
          handleDeviceSelect(preferred.mac, preferred.device);
        }
      } else {
        // Truly no devices – clear selection
        setSelectedDeviceMAC(null);
        setSelectedDeviceName(null);
        localStorage.removeItem(STORAGE_KEYS.SELECTED_DEVICE_MAC);
        localStorage.removeItem(STORAGE_KEYS.SELECTED_DEVICE_NAME);
      }
    } catch (error) {
      // Never leave deviceLoading (and therefore the skeleton) stuck on — an
      // uncaught rejection here used to leave setDeviceLoading(false) unreached.
      console.error('Failed to load user devices', error);
    } finally {
      setDeviceLoading(false);
    }
  }, []);

  useEffect(() => {
    // Reset loading state once, on true mount (navigating back to dashboard) —
    // must NOT depend on `loadUserDevices` identity, which changes on every
    // React Query cache patch (e.g. removing a device) and would otherwise
    // re-trigger this and unmount the dashboard (and any open dialog) back to skeleton.
    setIsInitialLoading(true);
  }, []);

  useEffect(() => {
    // Only load devices once the profile has finished loading (or failed)
    if (!profileLoading) {
      loadUserDevices();
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEYS.SELECTED_DEVICE_MAC || event.key === STORAGE_KEYS.SELECTED_DEVICE_NAME) {
        loadUserDevices();
      }
    };
    // DeviceRegistration.tsx dispatches this after linking a new device to the
    // profile — refresh the list directly instead of relying on the React Query
    // cache invalidation to win its race against this component's own mount.
    const handleDeviceRegistered = () => loadUserDevices();

    window.addEventListener('storage', handleStorage);
    window.addEventListener('device-registered', handleDeviceRegistered);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('device-registered', handleDeviceRegistered);
    };
  }, [loadUserDevices, profileLoading]);

  useEffect(() => {
    // Don't let a dialog-triggered device list refresh flash the skeleton.
    if (isDeviceSettingsOpen) return;

    if (deviceLoading) {
      setIsInitialLoading(true);
      return;
    }

    if (!selectedDeviceMAC) {
      setIsInitialLoading(false);
      return;
    }

    if (dataHistory.length === 0) {
      // After first successful load, device switches should never show the
      // skeleton — the cards just update as MQTT data arrives.
      if (hasInitiallyLoaded.current) {
        setIsInitialLoading(false);
        return;
      }
      setIsInitialLoading(true);
      const timeout = setTimeout(() => {
        setIsInitialLoading(false);
      }, 1000);
      return () => clearTimeout(timeout);
    }

    hasInitiallyLoaded.current = true;
    setIsInitialLoading(false);
  }, [deviceLoading, selectedDeviceMAC, dataHistory.length, isDeviceSettingsOpen]);

  useEffect(() => {
    if (isDeviceSettingsOpen) {
      loadUserDevices();
    }
  }, [isDeviceSettingsOpen, loadUserDevices]);

  useEffect(() => {
    if (!isDeviceSettingsOpen || !currentProfile?.id) return;
    let cancelled = false;
    getDeviceAlertsEnabled(currentProfile.id).then((devices) => {
      if (!cancelled) setDeviceAlertsEnabledSet(new Set(devices));
    });
    return () => {
      cancelled = true;
    };
  }, [isDeviceSettingsOpen, currentProfile?.id]);

  const handleToggleDeviceAlerts = async (device: string, enabled: boolean) => {
    if (!currentProfile?.id) return;
    setTogglingDeviceAlert(device);
    const success = await setDeviceAlertsEnabled(currentProfile.id, device, enabled);
    if (success) {
      setDeviceAlertsEnabledSet((prev) => {
        const next = new Set(prev);
        if (enabled) next.add(device);
        else next.delete(device);
        return next;
      });
    } else {
      toast({
        title: 'Error',
        description: 'Could not update alert preference for this device. Please try again.',
        variant: 'destructive',
      });
    }
    setTogglingDeviceAlert(null);
  };

  const handleRemoveDevice = async (deviceName?: string | null) => {
    if (!deviceName) return;
    setDeviceLoading(true);
    try {
      const { supabase } = await import('@/lib/supabase');
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('Please sign in again to manage devices.');
      }

      const { data: profileData, error: profileError } = await supabase
        .from('user_profiles')
        .select('device')
        .eq('user_id', user.id)
        .maybeSingle();

      if (profileError || !profileData) {
        throw new Error('Unable to load profile');
      }

      const currentDevices = Array.isArray(profileData.device) ? profileData.device : [];
      const updatedDevices = currentDevices.filter(
        (name) => (name || '').toLowerCase() !== deviceName.toLowerCase()
      );

      const { error: updateError } = await supabase
        .from('user_profiles')
        .update({ device: updatedDevices, updated_at: new Date().toISOString() })
        .eq('user_id', user.id);

      if (updateError) {
        throw updateError;
      }

      // Keep React Query cache in sync so loadUserDevices uses the latest device list
      queryClient.setQueryData(['currentUserProfile'], (old: any) => {
        if (!old) return old;
        return {
          ...old,
          device: updatedDevices,
        };
      });

      if (updatedDevices.length === 0 || (selectedDeviceName && selectedDeviceName.toLowerCase() === deviceName.toLowerCase())) {
        // Clear selected device so MQTT, header, and cards immediately reflect "no device"
        setSelectedDeviceMAC(null);
        setSelectedDeviceName(null);
        localStorage.removeItem(STORAGE_KEYS.SELECTED_DEVICE_MAC);
        localStorage.removeItem(STORAGE_KEYS.SELECTED_DEVICE_NAME);
      }

      // Immediately update local device list so dialog reflects removal without refresh
      setUserDevices((prev) =>
        prev.filter((d) => (d.device || '').toLowerCase() !== deviceName.toLowerCase())
      );

      toast({
        title: 'Device removed',
        description: `${deviceName.replace(/_/g, '-').toUpperCase()} has been unlinked.`,
      });
    } catch (error: any) {
      console.error('Failed to remove device', error);
      toast({
        title: 'Removal failed',
        description: error?.message || 'Could not remove device. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setDeviceLoading(false);
    }
  };

  // Load config from Supabase when device is selected
  useEffect(() => {
    if (!selectedDeviceName) {
      // Reset to defaults if no device selected
      setWlConfigs({});
      setECThreshold({ min: 1.2, max: 4.0 });
      setSensorPresence(null);
      return;
    }

    // Tank configs are keyed by sensor ID only ('wl_13'), so they must not survive a
    // device switch — a device whose sensor_config row doesn't exist yet would
    // otherwise inherit the previous device's height/capacity.
    setWlConfigs({});

    getDeviceSensorPresence(selectedDeviceName).then(setSensorPresence);

    const loadConfigs = async () => {
      const [ecResult, deviceConfigResult, mixingPumpResult, plugResult] = await Promise.all([
        getECConfig(selectedDeviceName),
        getDeviceAutoDosingConfig(selectedDeviceName),
        getDeviceMixingPump(selectedDeviceName),
        getTasmotaPlugConfig(selectedDeviceName),
      ]);

      if (ecResult.success && ecResult.min !== undefined && ecResult.max !== undefined) {
        setECThreshold({ min: ecResult.min, max: ecResult.max });
      }
      if (deviceConfigResult.success) {
        if (deviceConfigResult.auto_dosing !== undefined) setAutoDosingEnabled(deviceConfigResult.auto_dosing);
        if (deviceConfigResult.ec_target !== undefined) setECTarget(deviceConfigResult.ec_target);
      }
      if (plugResult.success) {
        setTasmotaPlugEnabled(plugResult.tasmota_plug_enabled ?? false);
        setTasmotaPlugTopic(plugResult.tasmota_plug_topic ?? null);
        setTasmotaPlugMode(plugResult.tasmota_plug_mode ?? 'custom');
        setTasmotaPlugName(plugResult.tasmota_plug_name ?? null);
        setTasmotaPlugHost(plugResult.tasmota_plug_host ?? null);
      }
      if (mixingPumpResult.success && mixingPumpResult.mixing_pump !== undefined) {
        setMixingPumpEnabled(mixingPumpResult.mixing_pump);
      }
    };

    loadConfigs();
  }, [selectedDeviceName]);

  // Fetch tank config (height + capacity) per WL sensor once presence resolves —
  // a multi-tank device needs one independent config per sensor_id, not a single
  // device-wide value.
  useEffect(() => {
    const wlEntries = sensorPresence?.wl ?? [];
    if (!selectedDeviceName || wlEntries.length === 0) return;
    let cancelled = false;
    (async () => {
      const results = await Promise.all(wlEntries.map(e => getWaterLevelConfig(selectedDeviceName, e.id)));
      if (cancelled) return;
      setWlConfigs(prev => {
        const next = { ...prev };
        wlEntries.forEach((entry, i) => {
          const r = results[i];
          next[entry.id] = {
            tankHeightMm: r.success && r.tankMax !== undefined ? r.tankMax : (prev[entry.id]?.tankHeightMm ?? DEFAULT_TANK_CONFIG.tankHeightMm),
            maxCapacityLitres: r.success && r.tankCapacityLitres !== undefined ? r.tankCapacityLitres : (prev[entry.id]?.maxCapacityLitres ?? DEFAULT_TANK_CONFIG.maxCapacityLitres),
          };
        });
        return next;
      });
    })();
    return () => { cancelled = true; };
  }, [selectedDeviceName, sensorPresence]);

  const getWlConfig = useCallback((sensorId?: string): TankConfig => {
    if (!sensorId) return DEFAULT_TANK_CONFIG;
    return wlConfigs[sensorId] ?? DEFAULT_TANK_CONFIG;
  }, [wlConfigs]);

  // Lowest Modbus ID = the dosing/mixing tank (matches firmware's own primary-WL
  // rule) — used wherever a single device-wide tank value is still needed
  // (RelayControlCard's refill-plug display).
  const primaryWlSensorId = useMemo(() => {
    const entries = sensorPresence?.wl ?? [];
    if (entries.length === 0) return undefined;
    return [...entries].sort((a, b) => parseInt(sensorNumericId(a.id), 10) - parseInt(sensorNumericId(b.id), 10))[0].id;
  }, [sensorPresence]);

  // Check if device is online based on MQTT data freshness
  // - If no device selected: offline
  // - If device selected but no message received yet: connecting (first 5s)
  // - If last message was <5s ago: online
  // - If last message was >5s ago: offline
  const getDeviceStatus = () => {
    if (!selectedDeviceMAC) {
      return { status: 'offline' as const, isOnline: false };
    }
    
    if (lastMessageTimestamp === null) {
      // Device selected but no MQTT message received yet
      // Check if we've been waiting less than 5 seconds
      // For initial state, we'll show "connecting" for the first 5 seconds
      return { status: 'connecting' as const, isOnline: false };
    }
    
    const now = Date.now();
    const timeSinceLastMessage = now - lastMessageTimestamp;
    const OFFLINE_THRESHOLD = 3 * 60_000; // 3 minutes
    
    if (timeSinceLastMessage < OFFLINE_THRESHOLD) {
      return { status: 'online' as const, isOnline: true };
    } else {
      return { status: 'offline' as const, isOnline: false };
    }
  };
  
  const deviceStatus = getDeviceStatus();
  const isOnline = deviceStatus.isOnline;
  
  // Periodically check device status to update UI when device goes offline
  // (when no new messages arrive for >5 seconds)
  // We use a state variable to force re-renders every second
  const [, setStatusCheck] = useState(0);
  
  useEffect(() => {
    if (!selectedDeviceMAC) return;
    
    const interval = setInterval(() => {
      // Force re-render to check if device status changed (went offline after 5s)
      setStatusCheck(prev => prev + 1);
    }, 1000); // Check every second
    
    return () => clearInterval(interval);
  }, [selectedDeviceMAC, lastMessageTimestamp]);

  // Seed lastUpdate from sensor_metrics last_seen when the selected device changes.
  // last_seen is firmware-only (sensor_metrics), so config writes don't pollute the timestamp.
  // When the device comes online and real MQTT messages arrive, lastMessageTimestamp takes over.
  useEffect(() => {
    if (!selectedDeviceMAC) return;
    const selectedDevice = userDevices.find((d) => d.mac === selectedDeviceMAC);
    const seed = selectedDevice?.last_seen || selectedDevice?.updated_at;
    if (seed) {
      setLastUpdate(new Date(seed));
    }
  }, [selectedDeviceMAC, userDevices]);

  useEffect(() => {
    if (lastMessageTimestamp !== null) {
      setLastUpdate(new Date(lastMessageTimestamp));
    }
  }, [lastMessageTimestamp]);

  // Format timestamp to DD/MM/YYYY HH:mm:ss
  function formatTimestamp(ts: string) {
    const date = new Date(ts);
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  const handleDownload = async () => {
    // Guard: device selected
    if (!selectedDeviceName) {
      toast({
        ...NO_DEVICE_TOAST,
        description: "Please select a device before exporting data.",
      });
      return;
    }

    // Date range
    const startDate = new Date(exportStart);
    startDate.setHours(0, 0, 0, 0);
    const endDate = new Date(exportEnd);
    endDate.setHours(23, 59, 59, 999);

    const { supabase } = await import('@/lib/supabase');

    // Detect all sensor categories present on this device
    const presence = await getDeviceSensorPresence(selectedDeviceName);

    // Build ordered column list: one entry per exportable sensor_id
    type ExportColumn = { sensorId: string; label: string };
    const columns: ExportColumn[] = [];

    for (const entry of presence.ec) {
      const readable = entry.name || 'EC';
      columns.push({ sensorId: entry.id, label: `${readable} (${entry.id})` });
    }
    for (const entry of presence.wl) {
      const readable = entry.name || 'Water Level';
      columns.push({ sensorId: entry.id, label: `${readable} (${entry.id})` });
    }
    const ambientLikeEntry = presence.ambient[0] ?? presence.weather[0];
    if (ambientLikeEntry) {
      const numId = sensorNumericId(ambientLikeEntry.id);
      columns.push({ sensorId: `at_${numId}`, label: `Temperature (at_${numId})` });
      columns.push({ sensorId: `ah_${numId}`, label: `Humidity (ah_${numId})`    });
      columns.push({ sensorId: `al_${numId}`, label: `Light (al_${numId})`       });
    }
    for (const entry of presence.rain) {
      columns.push({ sensorId: entry.id, label: `Rainfall (${entry.id})` });
    }
    const weatherEntry = presence.weather[0];
    if (weatherEntry) {
      const numId = sensorNumericId(weatherEntry.id);
      columns.push({ sensorId: `p1_${numId}`, label: `PM2.5 (p1_${numId})`       });
      columns.push({ sensorId: `p2_${numId}`, label: `PM10 (p2_${numId})`        });
      columns.push({ sensorId: `no_${numId}`, label: `Noise (no_${numId})`       });
      columns.push({ sensorId: `ws_${numId}`, label: `Wind Speed (ws_${numId})`  });
      columns.push({ sensorId: `wd_${numId}`, label: `Wind Direction (wd_${numId})` });
    }

    if (columns.length === 0) {
      toast({
        title: "No exportable sensors",
        description: "No sensors found for this device.",
        variant: "destructive",
      });
      return;
    }

    const sensorIds = columns.map(c => c.sensorId);

    // Fetch all readings in batches (handles > 1000 rows)
    let allReadings: { sensor_id: string; value: number; updated_at: string }[] = [];
    const batchSize = 1000;
    let hasMore = true;
    let from = 0;

    while (hasMore) {
      const { data, error } = await supabase
        .from('sensor_metrics')
        .select('sensor_id, value, updated_at')
        .eq('device', selectedDeviceName)
        .in('sensor_id', sensorIds)
        .gte('updated_at', startDate.toISOString())
        .lte('updated_at', endDate.toISOString())
        .order('updated_at', { ascending: true })
        .range(from, from + batchSize - 1);

      if (error) {
        toast({
          title: "Export failed",
          description: error.message || "Failed to query sensor data.",
          variant: "destructive",
        });
        return;
      }

      if (data && data.length > 0) {
        allReadings = allReadings.concat(data);
        from += batchSize;
        hasMore = data.length === batchSize;
      } else {
        hasMore = false;
      }
    }

    if (allReadings.length === 0) {
      toast({
        title: "No data available",
        description: `No sensor data found for ${selectedDeviceName} in the selected date range.`,
        variant: "destructive",
      });
      return;
    }

    // Pivot: group all values by timestamp
    const readingsByTime = new Map<string, Record<string, number>>();
    for (const reading of allReadings) {
      if (!readingsByTime.has(reading.updated_at)) {
        readingsByTime.set(reading.updated_at, {});
      }
      readingsByTime.get(reading.updated_at)![reading.sensor_id] = reading.value;
    }

    // Build CSV with dynamic headers
    const headers = ['Timestamp', ...columns.map(c => c.label)];
    const rows = Array.from(readingsByTime.entries())
      .sort(([a], [b]) => new Date(a).getTime() - new Date(b).getTime())
      .map(([ts, values]) => [
        formatTimestamp(ts),
        ...columns.map(c => {
          const v = values[c.sensorId];
          return v !== undefined ? v.toFixed(2) : '';
        })
      ]);

    const csvContent = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const sanitizedDeviceName = selectedDeviceName.replace(/[^a-zA-Z0-9_-]/g, '_');
    a.download = `${sanitizedDeviceName}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);

    toast({
      title: "Download complete",
      description: `Exported ${readingsByTime.size} records for ${selectedDeviceName}.`,
    });
  };

  const handleThresholdUpdate = async (newRange: { min: number; max: number }) => {
    setECThreshold(newRange);
    // Save to new sensor_config table
    if (selectedDeviceName) {
      const { saveECConfig } = await import('@/lib/supabase');
      const result = await saveECConfig(selectedDeviceName, newRange.min, newRange.max);
      if (result.success) {
        toast({
          title: "Threshold updated",
          description: `EC range set to ${newRange.min} - ${newRange.max} mS/cm`,
        });
        // Config is already updated in state, no need to reload
      } else {
        toast({
          title: "Update failed",
          description: result.error || "Could not save EC configuration. Please check the browser console for details.",
          variant: "destructive",
        });
        // Reload config on error to revert to saved values
        const ecResult = await getECConfig(selectedDeviceName);
        if (ecResult.success && ecResult.min !== undefined && ecResult.max !== undefined) {
          setECThreshold({ min: ecResult.min, max: ecResult.max });
        }
      }
    } else {
      toast({
        ...NO_DEVICE_TOAST,
        description: "Please select a device before updating thresholds.",
      });
    }
  };

  const handleTankConfigChange = async (sensorId: string, newHeight: number, newCapacity: number) => {
    const prevConfig = getWlConfig(sensorId);
    setWlConfigs(prev => ({ ...prev, [sensorId]: { tankHeightMm: newHeight, maxCapacityLitres: newCapacity } }));
    if (selectedDeviceName) {
      const { saveTankConfig } = await import('@/lib/supabase');
      const result = await saveTankConfig(selectedDeviceName, newHeight, newCapacity, sensorId);
      if (result.success) {
        toast({
          title: "Tank settings updated",
          description: `Height: ${newHeight} mm · Capacity: ${newCapacity} L`,
        });
      } else {
        toast({
          title: "Update failed",
          description: result.error || "Could not save tank configuration.",
          variant: "destructive",
        });
        const wlResult = await getWaterLevelConfig(selectedDeviceName, sensorId);
        setWlConfigs(prev => ({
          ...prev,
          [sensorId]: {
            tankHeightMm: wlResult.success && wlResult.tankMax !== undefined ? wlResult.tankMax : prevConfig.tankHeightMm,
            maxCapacityLitres: wlResult.success && wlResult.tankCapacityLitres !== undefined ? wlResult.tankCapacityLitres : prevConfig.maxCapacityLitres,
          },
        }));
      }
    } else {
      toast({
        ...NO_DEVICE_TOAST,
        description: "Please select a device before updating tank settings.",
      });
    }
  };

  const handleQuickSelect = (days: number) => {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - days);
    setExportStart(start.toISOString().slice(0, 10));
    setExportEnd(end.toISOString().slice(0, 10));
  };

  const handleNotificationToggle = async () => {
    if (!notificationsEnabled) {
      // Turning ON
      const result = await requestPermission();
      if (result === 'granted') {
        setNotificationsEnabled(true);
        // Send welcome notification
        await sendNotification({
          title: '🌱 Notifications Enabled!',
          body: 'You will now receive real-time alerts from your farm monitoring system.',
          requireInteraction: false
        });
      } else {
        toast({
          title: "Permission Denied",
          description: "Please enable notifications in your browser settings",
          variant: "destructive"
        });
      }
    } else {
      // Turning OFF
      setNotificationsEnabled(false);
    }
  };

  const publishWifiCommand = (cmd: 'forget' | 'portal') => {
    if (!selectedDeviceName) return;
    const suffix = deriveDeviceSuffix(selectedDeviceName);
    if (!suffix) return;
    const topic = `sf500/${suffix}/wifi_cmd`;
    const client = mqtt.connect(MQTT_BROKER, {
      clientId: 'dash_wifi_' + Math.random().toString(16).slice(2, 8),
      clean: true,
      ...MQTT_CREDENTIALS,
    });
    client.once('connect', () => {
      client.publish(topic, JSON.stringify({ cmd }), { qos: 1 }, () => {
        client.end();
      });
    });
    client.once('error', () => client.end());
  };

  const handleResetAutoDosing = async () => {
    if (!selectedDeviceName) return;
    const suffix = deriveDeviceSuffix(selectedDeviceName);

    if (suffix && supportsInstantAutoDosingReset(fwVersion)) {
      const topic = `sf500/${suffix}/device_cmd`;
      const client = mqtt.connect(MQTT_BROKER, {
        clientId: 'dash_autoreset_' + Math.random().toString(16).slice(2, 8),
        clean: true,
        ...MQTT_CREDENTIALS,
      });
      client.once('connect', () => {
        client.publish(topic, JSON.stringify({ cmd: 'reset_auto_dosing' }), { qos: 1 }, () => {
          client.end();
        });
      });
      client.once('error', () => client.end());

      logActivity({
        device: selectedDeviceName,
        category: 'dosing',
        action: 'Auto-dosing alarm reset',
        source: 'user',
      });
      return;
    }

    // Fallback for firmware < 1.2.1: today's off-only behavior
    const result = await saveDeviceAutoDosingConfig(selectedDeviceName, false, ecTarget);
    if (result.success) {
      setAutoDosingEnabled(false);
      logActivity({ device: selectedDeviceName, category: 'dosing', action: 'Auto-dosing reset after alarm. Re-enable manually when ready.', source: 'user' });
      toast({ title: 'Auto-dosing turned off', description: 'Re-enable it manually when ready.' });
    } else {
      toast({ title: 'Reset failed', description: result.error || 'Could not turn off auto-dosing', variant: 'destructive' });
    }
  };

  // One entry per detected WL sensor (multi-tank support). Empty until
  // sensorPresence resolves at least once: sensorPresence starts null on
  // mount/device-switch, and falling back to a synthetic 'wl' id during that
  // window used to fire wl_sensor_missing under a different trackingKey than
  // the real sensorId (e.g. 'wl_13') moments later — duplicate alarm rows +
  // duplicate notifications for one real condition.
  const waterLevelSensors = useMemo<WlSensorReading[]>(() => {
    if (sensorPresence === null) return [];
    const wlEntries = sensorPresence.wl;
    if (wlEntries.length === 0) return [];
    const latest = dataHistory.length > 0 ? dataHistory[0] : null;
    return wlEntries.map((entry) => {
      const isPrimary = entry.id === primaryWlSensorId;
      const bareId = sensorNumericId(entry.id);
      const byId = latest?.waterlevelsBySensorId;
      const value = byId?.[bareId] !== undefined
        ? byId[bareId]
        : (isPrimary && latest ? latest.waterlevel : null);
      // The primary sensor has a real boot-time presence flag from firmware
      // (sensorStatus.wl); extras have no such flag yet, so derive "still
      // reporting" from whether this cycle's live payload included its ID.
      const present = isPrimary ? (sensorStatus?.wl ?? false) : byId?.[bareId] !== undefined;
      const config = getWlConfig(entry.id);
      return {
        sensorId: entry.id,
        sensorName: entry.name || undefined,
        present,
        value,
        minThreshold: waterlevelMin,
        tankHeightMm: config.tankHeightMm,
        maxCapacityLitres: config.maxCapacityLitres,
      };
    });
  }, [sensorPresence, dataHistory, sensorStatus, waterlevelMin, primaryWlSensorId, getWlConfig]);

  const { alarmEvents, ackAlarm, dataReady: alarmsDataReady } = useAlarms({
    dataHistory,
    sensorStatus,
    autoDosingInfo,
    deviceStatus: deviceStatus.status,
    ecThreshold,
    waterLevelSensors,
    waterLevelSensorsReady: sensorPresence !== null,
    deviceName: selectedDeviceName,
    currentUserName: currentProfile?.full_name ?? currentProfile?.name ?? null,
    notificationsEnabled,
    sendNotification,
  });

  const { events: maintenanceEvents, ack: ackMaintenance } = useMaintenanceAlerts(selectedDeviceName);
  const displayAlarms = useMemo<DisplayAlarm[]>(() => [...alarmEvents, ...maintenanceEvents], [alarmEvents, maintenanceEvents]);
  const ackAny = useCallback((eventId: string) => {
    if (eventId.startsWith('maint:')) ackMaintenance(eventId); else ackAlarm(eventId);
  }, [ackAlarm, ackMaintenance]);

  // ─── Dynamic card renderer ────────────────────────────────────────────────────

  const renderCard = (card: CardInstance) => {
    const isConn = !!(isConnected && selectedDeviceMAC);

    switch (card.definitionId) {
      case 'ec':
        return (
          <ECMonitorCard
            key={card.instanceId}
            sensorId={card.sensorId}
            sensorName={card.sensorName}
            deviceName={selectedDeviceName}
            isConnected={isConn}
            unit="mS/cm"
            optimalRange={ecThreshold}
            targetValue={ecTarget}
            onRangeUpdate={handleThresholdUpdate}
            onTargetUpdate={async (newTarget) => {
              setECTarget(newTarget);
              if (selectedDeviceName) {
                const result = await saveDeviceAutoDosingConfig(selectedDeviceName, autoDosingEnabled, newTarget);
                if (!result.success) {
                  toast({ title: 'Update failed', description: result.error || 'Could not save EC target', variant: 'destructive' });
                  const cfg = await getDeviceAutoDosingConfig(selectedDeviceName);
                  if (cfg.success && cfg.ec_target !== undefined) setECTarget(cfg.ec_target);
                }
              }
            }}
            sensorData={displayData}
            loading={false}
            error={null}
          />
        );

      case 'wl': {
        const wlConfig = getWlConfig(card.sensorId);
        return (
          <WaterLevelCard
            key={card.instanceId}
            sensorId={card.sensorId}
            sensorName={card.sensorName}
            deviceName={selectedDeviceName}
            isConnected={isConn}
            tankHeightMm={wlConfig.tankHeightMm}
            maxCapacityLitres={wlConfig.maxCapacityLitres}
            lowThreshold={25}
            onTankConfigChange={(heightMm, capacityLitres) => {
              if (card.sensorId) handleTankConfigChange(card.sensorId, heightMm, capacityLitres);
            }}
            sensorData={displayData}
            loading={false}
            error={null}
          />
        );
      }

      case 'ambient':
        return (
          <AmbientCard
            key={card.instanceId}
            sensorId={card.sensorId}
            sensorName={card.sensorName}
            deviceName={selectedDeviceName}
            isConnected={isConn}
            sensorData={displayData}
            loading={false}
            error={null}
          />
        );

      case 'rain':
        return (
          <RainCard
            key={card.instanceId}
            sensorId={card.sensorId}
            sensorName={card.sensorName}
            deviceName={selectedDeviceName}
            liveRainfall={rainfall}
          />
        );

      case 'aqi':
        return (
          <AqiCard
            key={card.instanceId}
            sensorId={card.sensorId}
            sensorName={card.sensorName}
            deviceName={selectedDeviceName}
            sensorData={displayData}
          />
        );

      case 'noise':
        return (
          <NoiseCard
            key={card.instanceId}
            sensorId={card.sensorId}
            sensorName={card.sensorName}
            deviceName={selectedDeviceName}
            sensorData={displayData}
          />
        );

      case 'windrose':
        return (
          <WindRoseCard
            key={card.instanceId}
            sensorId={card.sensorId}
            sensorName={card.sensorName}
            deviceName={selectedDeviceName}
            sensorData={displayData}
          />
        );

      case 'relay':
        return (
          <RelayControlCard
            key="relay"
            deviceMAC={selectedDeviceMAC}
            deviceName={selectedDeviceName}
            tasmotaPlugEnabled={tasmotaPlugEnabled}
            tasmotaPlugTopic={tasmotaPlugTopic}
            tasmotaPlugMode={tasmotaPlugMode}
            tasmotaPlugName={tasmotaPlugName}
            tasmotaPlugHost={tasmotaPlugHost}
            plugStatusFromController={plugStatus}
            ecValue={dataHistory.length > 0 ? dataHistory[0].ec_val / 1000 : null}
            ecTarget={ecTarget}
            autoDosingEnabled={autoDosingEnabled}
            autoDosingInfo={autoDosingInfo}
            tankHeightMm={getWlConfig(primaryWlSensorId).tankHeightMm}
            currentWlMm={dataHistory.length > 0 ? dataHistory[0].waterlevel : null}
            onAutoDosingChange={async (newValue) => {
              setAutoDosingEnabled(newValue);
              if (selectedDeviceName) {
                const result = await saveDeviceAutoDosingConfig(selectedDeviceName, newValue, ecTarget);
                if (!result.success) {
                  toast({ title: 'Update failed', description: result.error || 'Could not save auto-dosing setting', variant: 'destructive' });
                  const cfg = await getDeviceAutoDosingConfig(selectedDeviceName);
                  if (cfg.success && cfg.auto_dosing !== undefined) setAutoDosingEnabled(cfg.auto_dosing);
                }
              }
            }}
          />
        );

      case 'alarms':
        return (
          <AlarmsCard
            key="alarms"
            alarmEvents={displayAlarms}
            onAck={ackAny}
            dataReady={alarmsDataReady}
            onResetAutoDosing={handleResetAutoDosing}
          />
        );

      case 'analytics':
        return (
          <AnalyticsCard
            key="analytics"
            deviceName={selectedDeviceName}
            sensorPresence={sensorPresence}
            ecTarget={ecTarget}
          />
        );

      case 'forecast':
        return (
          <ForecastCard
            key="forecast"
            deviceName={selectedDeviceName}
          />
        );

      case 'farmlog':
        return (
          <FarmLogCard
            key="farmlog"
            deviceName={selectedDeviceName}
          />
        );

      default:
        return null;
    }
  };

  // Handle schedule execution - sends MQTT commands for automated relay control
  const handleScheduleExecute = (relay: string, state: boolean, duration?: number) => {
    // Check if device is selected
    if (!selectedDeviceMAC) {
      toast({
        ...NO_DEVICE_TOAST,
        description: "Please select a device to execute schedule commands",
      });
      return;
    }

    // Get relay names from localStorage for activity logging
    const relayNames: { [key: string]: string } = (() => {
      const saved = localStorage.getItem(STORAGE_KEYS.RELAY_NAMES);
      if (saved) {
        try {
          return JSON.parse(saved);
        } catch {
          return {};
        }
      }
      return {};
    })();

    // Convert relay1 → R1, relay2 → R2, etc.
    const relayNum = relay.replace('relay', '');
    const command = `R${relayNum}${state ? 'ON' : 'OFF'}`;
    
    // Get relay display name for activity logging
    const getRelayName = (relayNum: string) => {
      return relayNames[relayNum] || `Relay ${relayNum}`;
    };
    
    // MQTT broker configuration with dynamic device MAC
    const MQTT_TOPIC_RELAY = `dtu/${selectedDeviceMAC}/relay`;
    
    // Create MQTT client and publish command
    const client = mqtt.connect(MQTT_BROKER, {
      clientId: `dashboard_schedule_${Math.random().toString(16).slice(2, 10)}`,
      clean: true,
      reconnectPeriod: 0,
      ...MQTT_CREDENTIALS,
    });
    
    client.on('connect', () => {
      client.publish(MQTT_TOPIC_RELAY, command, { qos: 1 }, (err) => {
        if (err) {
          console.error('[Schedule] Publish error:', err);
          toast({
            title: "Schedule Command Failed",
            description: `Failed to send ${command}`,
            variant: "destructive"
          });
        } else {
          toast({
            title: "Schedule Executed",
            description: `${getRelayName(relayNum)} turned ${state ? 'on' : 'off'}${duration ? ` for ${duration}s` : ''}`,
          });
          
        }
        client.end();
      });
    });
    
    client.on('error', (err) => {
      console.error('[Schedule] MQTT error:', err);
      toast({
        title: "MQTT Connection Error",
        description: "Failed to connect to broker",
        variant: "destructive"
      });
      client.end();
    });
  };

  // Selected device always surfaces first in the device management dialog list.
  const sortedUserDevices = useMemo(() => {
    return [...userDevices].sort((a, b) => {
      const aSelected = a.mac === selectedDeviceMAC ? 0 : 1;
      const bSelected = b.mac === selectedDeviceMAC ? 0 : 1;
      return aSelected - bSelected;
    });
  }, [userDevices, selectedDeviceMAC]);
  const searchFilteredDevices = useMemo(() => {
    const q = deviceSearch.trim().toLowerCase();
    if (!q) return sortedUserDevices;
    return sortedUserDevices.filter((d) => {
      const displayName = d.site_name || d.device?.replace(/_/g, '-').toUpperCase() || 'UNKNOWN DEVICE';
      return displayName.toLowerCase().includes(q);
    });
  }, [sortedUserDevices, deviceSearch]);
  const deviceTotalPages = Math.max(1, Math.ceil(searchFilteredDevices.length / DEVICE_PAGE_SIZE));
  const pagedUserDevices = searchFilteredDevices.slice(
    (devicePage - 1) * DEVICE_PAGE_SIZE,
    devicePage * DEVICE_PAGE_SIZE,
  );
  useEffect(() => {
    if (devicePage > deviceTotalPages) setDevicePage(deviceTotalPages);
  }, [devicePage, deviceTotalPages]);

  return (
    <>
      {/* Loading Animation Overlay */}
      <LoadingAnimation isVisible={showLoadingAnimation} duration={1000} />
      
      {/* PWA Install Prompt */}
      <InstallPrompt />
      
      <div className="min-h-screen p-4 sm:p-6 font-sans relative overflow-hidden bg-gradient-to-br from-slate-100 to-slate-200">
        
        <div className={`relative z-10 mx-auto space-y-8 ${columns === 3 ? 'max-w-none' : 'max-w-7xl'}`}>
          {isInitialLoading ? (
            // Skeleton loader - mirrors exact layout, card anatomy, and grid structure of the real dashboard
            <>
              {/* ── Header skeleton ── mirrors DashboardHeader: dark bg, weather box, site/location/date/device-pill left; action buttons right */}
              <header className="bg-foreground text-background p-6 rounded-2xl mb-6 shadow border border-border backdrop-blur-sm relative overflow-hidden">
                <div className="absolute inset-0 bg-foreground/95" />
                <div className="relative z-10 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                  {/* Left: text + weather animation box */}
                  <div className="flex items-start gap-4 flex-1">
                    <div className="flex flex-col flex-1 gap-2">
                      <Skeleton className="h-9 w-52 bg-background/20" />   {/* site name h1 */}
                      <Skeleton className="h-4 w-40 bg-background/20" />   {/* location */}
                      <Skeleton className="h-4 w-32 bg-background/20" />   {/* date */}
                      <Skeleton className="h-6 w-36 rounded-full bg-background/15 mt-1" /> {/* device pill */}
                    </div>
                    <Skeleton className="h-12 w-20 rounded-xl bg-background/15 flex-shrink-0 self-start" /> {/* weather animation */}
                  </div>
                  {/* Right: action icon buttons */}
                  <div className="flex flex-col sm:items-end gap-3">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-10 w-10 rounded-lg bg-background/20" />
                      <Skeleton className="h-10 w-10 rounded-lg bg-background/20" />
                      <Skeleton className="h-10 w-10 rounded-lg bg-background/20" />
                      <Skeleton className="h-10 w-10 rounded-lg bg-background/20" />
                    </div>
                  </div>
                </div>
              </header>

              {/*
                Card grid skeleton — single grid matching the real dashboard's
                `grid grid-cols-1 lg:grid-cols-2 gap-8 auto-rows-fr` container.
                Cards can't be ordered/filtered to match a user's actual saved
                layout here (visibleCards depends on sensorPresence, which
                itself isn't known until the same data this skeleton is
                covering for has loaded) — this uses the renderCard() switch's
                default order as a reasonable stand-in. Keep this list in sync
                with the `case` list in renderCard() when a new card type is
                added, so it can't go stale the way it did before (Ambient,
                Rain, and Analytics were previously missing entirely).
              */}
              <div className={`grid grid-cols-1 ${gridColsClass} gap-8 auto-rows-fr`}>

                {/* EC Monitor Card Skeleton */}
                <div className="shadow border border-gray-300 bg-card rounded-2xl overflow-hidden h-full flex flex-col">
                  {/* Card header — bg-muted/50 strip with icon box + title + status badge */}
                  <div className="bg-muted/50 px-6 pt-6 pb-5 flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-12 w-12 rounded-xl" />   {/* icon box */}
                      <Skeleton className="h-6 w-24" />               {/* "EC Level" */}
                    </div>
                    <Skeleton className="h-7 w-20 rounded-full" />    {/* Normal / Low / High badge */}
                  </div>
                  {/* Card content */}
                  <div className="px-6 py-5 space-y-5 flex-1">
                    {/* Large reading + unit */}
                    <div className="flex items-baseline gap-3 mt-2">
                      <Skeleton className="h-9 w-20" />               {/* e.g. "1.84" */}
                      <Skeleton className="h-5 w-16" />               {/* "mS/cm" */}
                    </div>
                    {/* Chart area */}
                    <Skeleton className="h-48 w-full rounded-lg" />
                    {/* Range info + time-range selector row */}
                    <div className="flex items-center justify-between">
                      <Skeleton className="h-4 w-28" />
                      <div className="flex gap-1.5">
                        <Skeleton className="h-7 w-10 rounded-md" />
                        <Skeleton className="h-7 w-10 rounded-md" />
                        <Skeleton className="h-7 w-10 rounded-md" />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Water Level Card Skeleton — same anatomy as EC */}
                <div className="shadow border border-gray-300 bg-card rounded-2xl overflow-hidden h-full flex flex-col">
                  <div className="bg-muted/50 px-6 pt-6 pb-5 flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-12 w-12 rounded-xl" />
                      <Skeleton className="h-6 w-28" />               {/* "Water Level" */}
                    </div>
                    <Skeleton className="h-7 w-20 rounded-full" />
                  </div>
                  <div className="px-6 py-5 space-y-5 flex-1">
                    <div className="flex items-baseline gap-3 mt-2">
                      <Skeleton className="h-9 w-24" />               {/* depth/volume */}
                      <Skeleton className="h-5 w-10" />               {/* "mm" */}
                    </div>
                    <Skeleton className="h-48 w-full rounded-lg" />
                    <div className="flex items-center justify-between">
                      <Skeleton className="h-4 w-28" />
                      <div className="flex gap-1.5">
                        <Skeleton className="h-7 w-10 rounded-md" />
                        <Skeleton className="h-7 w-10 rounded-md" />
                        <Skeleton className="h-7 w-10 rounded-md" />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Ambient Card Skeleton — icon+title+subtitle, metric pill selector, hero value, chart, footer */}
                <div className="shadow border border-gray-300 bg-card rounded-2xl overflow-hidden h-full flex flex-col">
                  <div className="bg-muted/50 px-6 pt-6 pb-5 flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-12 w-12 rounded-xl" />
                      <Skeleton className="h-6 w-24" />               {/* "Ambient" */}
                    </div>
                    <Skeleton className="h-7 w-28 rounded-full" />    {/* Temp / Humid / Lux pill selector */}
                  </div>
                  <div className="px-6 py-5 space-y-5 flex-1">
                    <div className="flex items-baseline gap-3 mt-2">
                      <Skeleton className="h-9 w-16" />               {/* e.g. "28.4" */}
                      <Skeleton className="h-5 w-10" />               {/* °C / % / lux */}
                    </div>
                    <Skeleton className="h-48 w-full rounded-lg" />
                    <div className="flex items-center justify-between">
                      <Skeleton className="h-4 w-36" />               {/* other-metrics footer text */}
                      <Skeleton className="h-4 w-16" />               {/* range */}
                    </div>
                  </div>
                </div>

                {/* Rainfall Card Skeleton — icon+title+subtitle, dry-days badge, hero value, chart, footer */}
                <div className="shadow border border-gray-300 bg-card rounded-2xl overflow-hidden h-full flex flex-col">
                  <div className="bg-muted/50 px-6 pt-6 pb-5 flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-12 w-12 rounded-xl" />
                      <Skeleton className="h-6 w-24" />               {/* "Rainfall" */}
                    </div>
                    <Skeleton className="h-7 w-24 rounded-full" />    {/* "Dry: N days" badge */}
                  </div>
                  <div className="px-6 py-5 space-y-5 flex-1">
                    <div className="flex items-baseline gap-3 mt-2">
                      <Skeleton className="h-9 w-16" />               {/* e.g. "3.2" */}
                      <Skeleton className="h-5 w-10" />               {/* "mm" */}
                    </div>
                    <Skeleton className="h-48 w-full rounded-lg" />
                    <div className="flex items-center justify-between">
                      <Skeleton className="h-4 w-32" />               {/* "This week: X mm" */}
                      <Skeleton className="h-4 w-16" />               {/* "Range: 7d" */}
                    </div>
                  </div>
                </div>

                {/* Manual Control Card Skeleton */}
                <div className="shadow border border-gray-300 bg-card rounded-2xl overflow-hidden h-full flex flex-col">
                  {/* Header */}
                  <div className="bg-muted/50 px-6 pt-6 pb-5 flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-12 w-12 rounded-xl" />
                      <div className="space-y-1.5">
                        <Skeleton className="h-5 w-32" />             {/* "Manual Control" */}
                        <Skeleton className="h-4 w-20" />             {/* description */}
                      </div>
                    </div>
                  </div>
                  {/* Content */}
                  <div className="px-6 py-5 flex-1">
                    {/* Inner panel — bg-muted/30 rounded panel that wraps all controls */}
                    <div className="p-5 rounded-xl border border-gray-200 bg-muted/30 space-y-4">
                      <Skeleton className="h-5 w-40" />               {/* "Timer-based Control" section title */}
                      <div className="grid grid-cols-2 gap-4">
                        <Skeleton className="h-10 w-full rounded-md" />  {/* relay selector */}
                        <Skeleton className="h-10 w-full rounded-md" />  {/* duration selector */}
                      </div>
                      <Skeleton className="h-14 w-full rounded-md" />   {/* big START button */}
                      <div className="flex gap-3">
                        <Skeleton className="h-10 flex-1 rounded-md" /> {/* Stop */}
                        <Skeleton className="h-10 flex-1 rounded-md" /> {/* Pause */}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Alarms Card Skeleton — mirrors table-row anatomy: icon · name · time · badge · ack-button */}
                <div className="shadow border border-gray-300 bg-card rounded-2xl overflow-hidden h-full flex flex-col">
                  {/* Header */}
                  <div className="bg-muted/50 px-6 pt-6 pb-5 flex items-center gap-3 shrink-0">
                    <Skeleton className="h-12 w-12 rounded-xl" />
                    <Skeleton className="h-6 w-20" />                  {/* "Alarms" */}
                  </div>
                  {/* Content — each row: severity icon · alarm name · since · status badge · ack btn */}
                  <div className="px-6 py-5 space-y-3 flex-1">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <div key={i} className="flex items-center gap-3 py-2 border-b border-slate-100 last:border-0">
                        <Skeleton className="h-7 w-7 rounded-full shrink-0" />   {/* severity icon */}
                        <div className="flex-1 space-y-1.5 min-w-0">
                          <Skeleton className="h-4 w-3/4" />                     {/* alarm title */}
                        </div>
                        <Skeleton className="h-4 w-12 shrink-0" />               {/* since time */}
                        <Skeleton className="h-5 w-20 rounded-full shrink-0" />  {/* status badge */}
                        <Skeleton className="h-7 w-7 rounded-md shrink-0" />     {/* ack button */}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Analytics Card Skeleton — icon+title+subtitle, month nav, stat+dropdown row, heatmap */}
                <div className="shadow border border-gray-300 bg-card rounded-2xl overflow-hidden h-full flex flex-col">
                  <div className="bg-muted/50 px-6 pt-6 pb-5 flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-12 w-12 rounded-xl" />
                      <div className="space-y-1.5">
                        <Skeleton className="h-5 w-20" />             {/* "Analytics" */}
                        <Skeleton className="h-3 w-24" />             {/* metric label */}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Skeleton className="h-8 w-8 rounded-md" />     {/* prev month */}
                      <Skeleton className="h-4 w-16" />               {/* month label */}
                      <Skeleton className="h-8 w-8 rounded-md" />     {/* next month */}
                    </div>
                  </div>
                  <div className="px-6 py-5 space-y-4 flex-1">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-baseline gap-1.5">
                        <Skeleton className="h-7 w-14" />             {/* summary stat */}
                        <Skeleton className="h-4 w-20" />             {/* sub label */}
                      </div>
                      <Skeleton className="h-8 w-32 rounded-md" />    {/* metric dropdown */}
                    </div>
                    <Skeleton className="h-48 w-full rounded-lg" />   {/* heatmap grid */}
                  </div>
                </div>

                {/* Farm Log Card Skeleton — only when the saved layout shows it (the card is hidden by default): icon+title+subtitle, filter + Add, timeline rows */}
                {isSavedVisible('farmlog') && (
                  <div className="shadow border border-gray-300 bg-card rounded-2xl overflow-hidden h-full flex flex-col">
                    <div className="bg-muted/50 px-6 pt-6 pb-5 flex items-center justify-between shrink-0">
                      <div className="flex items-center gap-3">
                        <Skeleton className="h-12 w-12 rounded-xl" />
                        <div className="space-y-1.5">
                          <Skeleton className="h-5 w-24" />             {/* "Farm Log" */}
                          <Skeleton className="h-3 w-20" />             {/* total logs */}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Skeleton className="h-8 w-8 rounded-md" />     {/* filter */}
                        <Skeleton className="h-8 w-16 rounded-full" />  {/* Add */}
                      </div>
                    </div>
                    <div className="px-6 py-5 space-y-5 flex-1">
                      {[1, 2, 3, 4].map((i) => (
                        <div key={i} className="flex items-start gap-3">
                          <Skeleton className="h-5 w-5 rounded-full shrink-0" />   {/* timeline ring */}
                          <div className="flex-1 space-y-1.5 min-w-0">
                            <Skeleton className="h-3 w-24" />                      {/* date and time */}
                            <Skeleton className="h-4 w-3/4" />                     {/* sentence */}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <DashboardHeader
            lastUpdate={lastUpdate}
            isOnline={isOnline}
            deviceStatus={deviceStatus.status}
            wifiInfo={wifiInfo}
            cellularInfo={cellularInfo}
            onWifiForget={() => {
              publishWifiCommand('forget');
              clearWifiInfo();
              toast({ title: "WiFi Reset", description: "Device is restarting into setup mode." });
            }}
            onWifiPortal={() => publishWifiCommand('portal')}
            alarmEvents={displayAlarms}
            alarmsCardVisible={visibleCards.some(c => c.definitionId === 'alarms')}
            onAckAlarm={ackAny}
            onResetAutoDosing={handleResetAutoDosing}
            onScheduleClick={() => navigate('/schedule')}
            onExportClick={() => setIsExportDialogOpen(true)}
            onDeviceManagementClick={() => setIsDeviceSettingsOpen(true)}
            onActivityClick={() => navigate('/activity')}
            onEditLayoutClick={enterEditMode}
            logLines={logLines}
          />

        {/* Schedule Manager Dialog */}
        <ScheduleManager 
          onScheduleExecute={handleScheduleExecute}
          open={isScheduleOpen}
          onOpenChange={async (open) => {
            setIsScheduleOpen(open);
            // Reload mixing pump state when dialog opens to ensure it's up to date
            if (open && selectedDeviceName) {
              const mixingPumpResult = await getDeviceMixingPump(selectedDeviceName);
              if (mixingPumpResult.success && mixingPumpResult.mixing_pump !== undefined) {
                setMixingPumpEnabled(mixingPumpResult.mixing_pump);
              }
            }
          }}
          deviceId={selectedDeviceName}
          autoDosingEnabled={autoDosingEnabled}
          mixingPumpEnabled={mixingPumpEnabled}
          tasmotaPlugEnabled={tasmotaPlugEnabled}
          tasmotaPlugMode={tasmotaPlugMode}
          tasmotaPlugName={tasmotaPlugName}
        />

        {/* Export Data Dialog */}
        <Dialog open={isExportDialogOpen} onOpenChange={setIsExportDialogOpen}>
          <DialogContent className="sm:max-w-lg shadow-2xl border-border bg-card rounded-2xl">
            <DialogHeader className="pb-6">
              <DialogTitle className="text-lg font-semibold text-foreground">Select Date Range for Export</DialogTitle>
              <DialogDescription className="text-sm font-medium text-muted-foreground mt-0.5">Export sensor data to CSV</DialogDescription>
            </DialogHeader>
            
            <DatePicker
              startDate={exportStart}
              endDate={exportEnd}
              onStartDateChange={setExportStart}
              onEndDateChange={setExportEnd}
              onQuickSelect={handleQuickSelect}
              showQuickSelect={true}
            />

            <div className="flex gap-3 pt-4">
              <Button
                variant="outline"
                onClick={() => setIsExportDialogOpen(false)}
                className="flex-1 border-slate-300"
              >
                Cancel
              </Button>
              <Button
                onClick={() => {
                  setIsExportDialogOpen(false);
                  handleDownload();
                }}
                disabled={!exportStart || !exportEnd}
                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white
                  disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200"
              >
                Export CSV
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Device Management Dialog */}
        <Dialog
          modal={false}
          open={isDeviceSettingsOpen}
          onOpenChange={(open) => {
            setIsDeviceSettingsOpen(open);
            if (open) { setDevicePage(1); setDeviceSearch(''); }
          }}
        >
          {isDeviceSettingsOpen && (
            <DialogPortal>
              <div className="fixed inset-0 z-50 bg-black/80 animate-in fade-in-0" />
            </DialogPortal>
          )}
          <DialogContent
            hideClose
            onInteractOutside={(event) => {
              const target = event.target as HTMLElement | null;
              const originalType = (event as unknown as { detail?: { originalEvent?: Event } }).detail?.originalEvent?.type;
              if (target?.closest('[data-radix-popper-content-wrapper]') || originalType === 'focusin') {
                event.preventDefault();
              }
            }}
            className="sm:max-w-xl bg-white rounded-2xl max-h-[90vh] overflow-y-auto"
          >
            <DialogHeader className="text-center sm:text-center">
              <DialogTitle className="text-2xl font-bold text-slate-800">
                Device
              </DialogTitle>
              <DialogDescription>Select, add, or remove monitoring devices linked to your account.</DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-3">
              {/* Device Selection */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold text-slate-700">
                    {userDevices.length > 1 ? 'Registered Devices' : 'Current Device'}
                  </h3>
                  <Button
                    onClick={() => {
                      setIsDeviceSettingsOpen(false);
                      navigate('/device-registration');
                    }}
                    size="sm"
                    variant="outline"
                    className="w-8 h-8 p-0 rounded-full bg-primary text-primary-foreground hover:opacity-90 border-0"
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>

                {!deviceLoading && userDevices.length > 5 && (
                  <div className="relative">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" aria-hidden="true" />
                    <Input
                      placeholder="Search your devices…"
                      value={deviceSearch}
                      onChange={(e) => { setDeviceSearch(e.target.value); setDevicePage(1); }}
                      className="pl-9 rounded-full border-slate-300"
                      aria-label="Search your devices"
                    />
                  </div>
                )}

                {deviceLoading ? (
                  <div className="space-y-2">
                    {[...Array(2)].map((_, i) => (
                      <div key={i} className="p-2.5 rounded-2xl border border-slate-200 bg-white flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0 space-y-1.5 pl-1.5 flex-1">
                            <Skeleton className="h-4 w-32" />
                            <Skeleton className="h-3 w-24" />
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Skeleton className="h-5 w-14 rounded-full" />
                            <Skeleton className="h-4 w-4" />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : userDevices.length === 0 ? (
                  <div className="bg-orange-50 border-2 border-orange-200 rounded-xl p-6 text-center">
                    <p className="text-orange-800 font-medium">No devices registered</p>
                    <p className="text-sm text-orange-600 mt-1">Add a device to start monitoring</p>
                  </div>
                ) : searchFilteredDevices.length === 0 ? (
                  <div className="bg-slate-50 border-2 border-slate-200 rounded-xl p-6 text-center">
                    <p className="text-slate-700 font-medium">No devices match "{deviceSearch}"</p>
                  </div>
                ) : (
                  <>
                    <div className="space-y-2">
                      {pagedUserDevices.map((device) => {
                        const isSelected = selectedDeviceMAC === device.mac;
                        const isOnlineDevice = device.last_seen
                          ? Date.now() - new Date(device.last_seen).getTime() < 5 * 60 * 1000
                          : false;
                        const displayName = device.site_name || device.device?.replace(/_/g, '-').toUpperCase() || 'UNKNOWN DEVICE';
                        const lastSeenText = device.last_seen ? timeAgo(device.last_seen) : null;
                        const alertsOn = deviceAlertsEnabled.has(device.device);
                        const alertsLabel = alertsOn ? 'Alerts on for this device' : 'Alerts muted for this device';

                        return (
                          <div
                            key={device.id}
                            className={`relative p-2.5 rounded-2xl border cursor-pointer transition-all hover:shadow-sm ${
                              isSelected
                                ? 'border-primary bg-primary/5'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                            onClick={() => handleDeviceSelect(device.mac, device.device)}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0 space-y-1 pl-1.5 flex-1">
                                <p className="font-semibold text-foreground text-sm truncate">
                                  {displayName}
                                </p>
                                {lastSeenText && (
                                  <p className="text-xs text-muted-foreground">
                                    Last seen: {lastSeenText}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <Badge
                                  variant={isOnlineDevice ? 'default' : 'outline'}
                                  className={isOnlineDevice ? 'bg-primary text-primary-foreground' : 'border-red-200 text-red-600 bg-red-50'}
                                >
                                  {isOnlineDevice ? 'Online' : 'Offline'}
                                </Badge>
                                <DropdownMenu modal={false}>
                                  <DropdownMenuTrigger asChild>
                                    <button
                                      type="button"
                                      className="inline-flex items-center justify-center text-slate-500 hover:text-slate-800 transition-colors"
                                      onClick={(event) => event.stopPropagation()}
                                      title="Device options"
                                      aria-label="Device options"
                                    >
                                      <MoreVertical className="h-4 w-4" aria-hidden="true" />
                                    </button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end" className="w-44">
                                    <DropdownMenuItem
                                      disabled={togglingDeviceAlert === device.device}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        handleToggleDeviceAlerts(device.device, !alertsOn);
                                      }}
                                      className="cursor-pointer"
                                      aria-label={alertsLabel}
                                    >
                                      {alertsOn ? (
                                        <BellOff className="h-3.5 w-3.5 mr-2" />
                                      ) : (
                                        <Bell className="h-3.5 w-3.5 mr-2" />
                                      )}
                                      {alertsOn ? 'Mute alerts' : 'Enable alerts'}
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        handleRemoveDevice(device.device);
                                      }}
                                      className="cursor-pointer text-red-600 focus:text-red-600"
                                    >
                                      <Trash2 className="h-3.5 w-3.5 mr-2" />
                                      Remove device
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {searchFilteredDevices.length > DEVICE_PAGE_SIZE && (
                      <div className="flex items-center justify-between px-1 pt-1 text-sm text-muted-foreground">
                        <span>Page {devicePage} of {deviceTotalPages} · {searchFilteredDevices.length} devices</span>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => setDevicePage((p) => p - 1)}
                            disabled={devicePage === 1}
                            className="p-1.5 rounded hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDevicePage((p) => p + 1)}
                            disabled={devicePage >= deviceTotalPages}
                            className="p-1.5 rounded hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Dynamic card grid — driven by useLayoutConfig */}
        {isEditMode ? (
          <LayoutEditor
            visibleCards={visibleCards}
            hiddenCards={hiddenCards}
            onMove={moveCard}
            onToggle={toggleVisibility}
            columns={columns}
            onColumnsChange={setColumns}
            onSave={async () => {
              const ok = await saveLayout();
              if (!ok) toast({ title: 'Failed to save layout', description: 'Please try again.', variant: 'destructive' });
            }}
            onCancel={cancelEdit}
            isSaving={isSaving}
          />
        ) : (
          <div className={`grid grid-cols-1 ${gridColsClass} gap-8 auto-rows-fr`}>
            {visibleCards.map(card => renderCard(card))}
          </div>
        )}

              {/* Footer - Teal theme */}
              <footer className="text-center pt-12 pb-6 border-t border-gray-100 mt-12">
                <div className="flex flex-col items-center gap-2">
                  <p className="text-base font-semibold text-gray-700 drop-shadow-sm">
                    Powered by REDtone IOT
                  </p>
                  <p className="text-sm font-medium text-gray-500">
                    © 2025 All Rights Reserved{fwVersion ? ` · v${fwVersion}` : ''}
                  </p>
                  <div className="flex items-center gap-2 mt-2">
                    <div className="w-2 h-2 bg-primary rounded-full"></div>
                    <div className="w-2 h-2 bg-primary/70 rounded-full"></div>
                    <div className="w-2 h-2 bg-primary/50 rounded-full"></div>
                  </div>
                </div>
              </footer>
            </>
          )}
        </div>
      </div>
    </>
  );
};

export default Dashboard;
