import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { supabase, saveTasmotaPlugConfig, saveTasmotaPlugMode, saveTasmotaPlugName, saveTasmotaPlugHost, logActivity, getDeviceSensorPresence, syncSensorConfigFromPresence } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { useCurrentUserProfile } from '@/hooks/useCurrentUserProfile';
import { createDeviceSchema } from '@/lib/schemas';
import { formatMacAddress, unformatMacAddress } from '@/lib/deviceApi';
import { Plus, Filter, Loader2, Search, X, Monitor, ChevronDown, Check, ChevronLeft, ChevronRight, Wifi, SignalHigh, HardDrive, Pencil } from 'lucide-react';
import MalaysiaDeviceMap from './MalaysiaDeviceMap';
import { normalizeStateName } from '@/lib/malaysia-states';
import { MQTT_BROKER, MQTT_CREDENTIALS } from '@/lib/mqtt-config';
import { deriveDeviceSuffix } from '@/lib/device-utils';
import mqtt from 'mqtt';

// Plug IP field guard: empty (=> MQTT), a dotted-quad IPv4, or a dotted hostname
// (e.g. sf500-1078bc-plug.local). Bare single-label strings are rejected.
const isValidPlugHost = (v: string): boolean => {
  if (v === '') return true;
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v)) {
    return v.split('.').every((o) => Number(o) <= 255);
  }
  return /^(?=.{1,253}$)([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(v);
};

interface DeviceRow {
  id: number;
  device: string;
  mac: string;
  site_name: string | null;
  location: string | null;
  tasmota_plug_enabled: boolean | null;
  tasmota_plug_topic: string | null;
  tasmota_plug_mode: string | null;
  tasmota_plug_name: string | null;
  tasmota_plug_host: string | null;
  last_heartbeat_at: string | null;
  fw_version: string | null;
  connectivity: 'wifi' | 'cellular' | null;
  sd_state: 'ok' | 'absent' | 'unreadable' | null;
  sd_free_mb: number | null;
  sd_total_mb: number | null;
}

interface SensorRow {
  id: number;
  device: string;
  sensor_id: string;
  sensor_name: string | null;
  lora_node_id: string | null;
  is_active: boolean;
  last_detected_at: string | null;
}

interface LoraNodeRow {
  id: string;
  device: string;
  channel: number;
  address: number;
  label: string | null;
  is_active: boolean;
  last_seen: string | null;
}

interface UserRow {
  user_id: string;
  name: string;
  email: string;
  device: string[];
}

interface DeviceWithMeta extends DeviceRow {
  sensors: SensorRow[];
  assignedUsers: UserRow[];
  loraNodes: LoraNodeRow[];
  lastSeen: string | null;
  isOnline: boolean;
}

// Worst-case, not typical-case: a full negative Modbus scan (every probed ID
// times out) plus uploadSensorConfig()'s own HTTP call can run well past 10s.
const RESCAN_POLL_DELAY_MS = 25000; // measured 17s command-to-upload on a device with no ambient/rain/MET (three negative scans)

const SENSOR_TYPES = [
  { value: 'r',    label: 'Relay (r)',        min: 0,  max: 2,  fixed: false },
  { value: 'ec',   label: 'EC (ec)',           min: 3,  max: 5,  fixed: false },
  { value: 'ph',   label: 'pH (ph)',           min: 6,  max: 8,  fixed: false },
  { value: 'wl',   label: 'Water Level (wl)', min: 13, max: 15, fixed: false },
  { value: 'amb',  label: 'Ambient (amb)',     min: 20, max: 22, fixed: false },
  { value: 'rain', label: 'Rain Sensor (rain)',min: 30, max: 30, fixed: true  },
  { value: 'met',  label: 'Weather Station (met)', min: 33, max: 35, fixed: false },
];

// Business rule: every device ships with exactly one wired EC and one wired
// water-level sensor. Anything else (Ambient, Rain, and any future type) can
// only be reached via a LoRa transparent bridge - the firmware can't tell a
// wired sensor from a LoRa-relayed one, so we infer it from sensor type
// instead of requiring a manual lora_node_id assignment just to know
// "is this LoRa or wired." A manual lora_node_id link is still separately
// used for grouping into a specific named/addressed node.
function isLoraSensorType(sensorId: string): boolean {
  return !sensorId.startsWith('ec_') && !sensorId.startsWith('wl_');
}

function formatSensorId(type: string, num: string): string {
  const n = parseInt(num, 10);
  if (isNaN(n) || n < 0) return '';
  return `${type}_${String(n).padStart(2, '0')}`;
}

function extractStateLabel(location: string | null): string {
  if (!location) return '—';
  const parts = location.split(',').map((p) => p.trim());
  return parts[1] || '—';
}

function timeAgo(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const AdminDevicePanel: React.FC = () => {
  const { toast } = useToast();
  const { data: currentUserProfile } = useCurrentUserProfile();
  const [loading, setLoading] = useState(true);
  const [devices, setDevices] = useState<DeviceWithMeta[]>([]);
  const [allUsers, setAllUsers] = useState<UserRow[]>([]);
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [statusFilter, setStatusFilter] = useState<Set<'online' | 'offline'>>(new Set());
  const [stateFilter, setStateFilter] = useState<Set<string>>(new Set());
  const [connectivityFilter, setConnectivityFilter] = useState<Set<'wifi' | 'cellular'>>(new Set());
  const [filterOpen, setFilterOpen] = useState(false);

  // Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selected, setSelected] = useState<DeviceWithMeta | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [savingUser, setSavingUser] = useState(false);
  const [sensorType, setSensorType] = useState('wl');
  const [sensorNum, setSensorNum] = useState('');
  const [addingSensor, setAddingSensor] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  // Tracks the device the pending post-rescan refresh (see handleRescan) belongs
  // to, so reopening that same device's drawer before the 6s timer fires still
  // shows it as busy, and switching to a different device doesn't fight it.
  const pendingRescanRef = useRef<{ device: string; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const [renamingSensorId, setRenamingSensorId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [deletingDevice, setDeletingDevice] = useState(false);
  const [userAccessOpen, setUserAccessOpen] = useState(false);
  const [sensorsOpen, setSensorsOpen] = useState(true);
  const [loraNodesOpen, setLoraNodesOpen] = useState(false);
  const [loraChannel, setLoraChannel] = useState('');
  const [loraAddress, setLoraAddress] = useState('');
  const [loraLabel, setLoraLabel] = useState('');
  const [addingLoraNode, setAddingLoraNode] = useState(false);
  const [plugOpen, setPlugOpen] = useState(false);
  const [plugEnabled, setPlugEnabled] = useState(false);
  const [plugEditing, setPlugEditing] = useState(false);
  const [plugTopic, setPlugTopic] = useState('');
  const [savingPlug, setSavingPlug] = useState(false);
  const [plugMode, setPlugMode] = useState<'refill' | 'fertigate' | 'custom'>('custom');
  const [plugName, setPlugName] = useState('');
  const [plugHost, setPlugHost] = useState('');

  // Pagination
  const PAGE_SIZE = 5;
  const [devPage, setDevPage] = useState(1);

  // Create dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createMac, setCreateMac] = useState('');
  const [createAssignedUser, setCreateAssignedUser] = useState<UserRow | null>(null);
  const [creating, setCreating] = useState(false);

  // No reactive dependencies (fixed table queries + stable setters/toast), so
  // this identity never changes and the mount-once effect below is unaffected.
  const load = useCallback(async (silent = false): Promise<DeviceWithMeta[]> => {
    if (!silent) setLoading(true);
    try {
      const [devRes, sensorRes, userRes, loraRes] = await Promise.all([
        supabase.from('device_management').select('id, device, mac, site_name, location, updated_at, tasmota_plug_enabled, tasmota_plug_topic, tasmota_plug_mode, tasmota_plug_name, tasmota_plug_host, last_heartbeat_at, fw_version, connectivity, sd_state, sd_free_mb, sd_total_mb').order('device'),
        supabase.from('sensor_config').select('id, device, sensor_id, sensor_name, lora_node_id, is_active, last_detected_at').eq('is_active', true).order('sensor_id'),
        supabase.from('user_profiles').select('user_id, name, email, device').order('name'),
        supabase.from('lora_nodes').select('id, device, channel, address, label, is_active, last_seen').eq('is_active', true).order('channel'),
      ]);

      const devs: DeviceRow[] = devRes.data || [];
      const sensors: SensorRow[] = sensorRes.data || [];
      const users: UserRow[] = (userRes.data || []).map((u: any) => ({
        ...u,
        device: Array.isArray(u.device) ? u.device : [],
      }));
      const loraNodes: LoraNodeRow[] = loraRes.data || [];

      const lastSeenMap: Record<string, string> = {};
      const { data: rpcData, error: rpcError } = await supabase.rpc('get_device_last_seen');
      if (!rpcError && rpcData) {
        (rpcData as any[]).forEach((row) => { lastSeenMap[row.device] = row.last_seen; });
      } else {
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { data: lsData } = await supabase
          .from('sensor_metrics')
          .select('device, updated_at')
          .gte('updated_at', since)
          .order('updated_at', { ascending: false })
          .limit(500);
        if (lsData) {
          lsData.forEach((row: { device: string; updated_at: string }) => {
            if (!lastSeenMap[row.device]) lastSeenMap[row.device] = row.updated_at;
          });
        }
      }

      const now = Date.now();
      const ONLINE_MS = 5 * 60 * 1000;

      const merged: DeviceWithMeta[] = devs.map((d) => {
        // Prefer whichever is more recent: sensor last seen, or last_heartbeat_at.
        // Unlike device_management.updated_at, last_heartbeat_at is written ONLY by
        // firmware's updateDeviceStatus() — never touched by admin/config writes — so
        // it's safe to use as a genuine "device is reachable" signal.
        const sensorLastSeen = lastSeenMap[d.device] || null;
        const heartbeat = (d as any).last_heartbeat_at || null;
        const lastSeen = sensorLastSeen && heartbeat
          ? (new Date(sensorLastSeen).getTime() > new Date(heartbeat).getTime() ? sensorLastSeen : heartbeat)
          : (sensorLastSeen || heartbeat || null);
        const isOnline = lastSeen ? now - new Date(lastSeen).getTime() < ONLINE_MS : false;
        const assignedUsers = users.filter((u) => u.device.includes(d.device));
        const devSensors = sensors.filter((s) => s.device === d.device);
        const devLoraNodes = loraNodes.filter((n) => n.device === d.device);
        return { ...d, sensors: devSensors, assignedUsers, loraNodes: devLoraNodes, lastSeen, isOnline };
      });

      setDevices(merged);
      setAllUsers(users);
      return merged;
    } catch {
      toast({ title: 'Failed to load devices', variant: 'destructive' });
      return [];
    } finally {
      if (!silent) setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
    const interval = setInterval(() => load(true), 30_000);
    return () => clearInterval(interval);
  }, [load]);

  useEffect(() => { setDevPage(1); }, [search, statusFilter, stateFilter, connectivityFilter]);

  // Autofill suggestions for the toolbar search — device/site name matches
  // only (not users; the search input already filters on users too, but a
  // dropdown mixing device names and person names reads as cluttered).
  const searchSuggestions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return devices
      .filter((d) => d.device.toLowerCase().includes(q) || (d.site_name || '').toLowerCase().includes(q))
      .slice(0, 6);
  }, [devices, search]);

  const availableStates = useMemo(() => {
    const set = new Set<string>();
    devices.forEach((d) => {
      const s = extractStateLabel(d.location);
      if (s !== '—') set.add(s);
    });
    return Array.from(set).sort();
  }, [devices]);

  const activeFilterCount = statusFilter.size + stateFilter.size + connectivityFilter.size;

  const toggleInSet = <T,>(setter: React.Dispatch<React.SetStateAction<Set<T>>>, value: T) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value); else next.add(value);
      return next;
    });
  };

  const filteredDevices = useMemo(() => {
    let result = devices;
    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((d) =>
        d.device.toLowerCase().includes(q) ||
        (d.site_name || '').toLowerCase().includes(q) ||
        d.assignedUsers.some(
          (u) => u.name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q)
        )
      );
    }
    if (statusFilter.size > 0) {
      result = result.filter((d) => statusFilter.has(d.isOnline ? 'online' : 'offline'));
    }
    if (stateFilter.size > 0) {
      result = result.filter((d) => stateFilter.has(extractStateLabel(d.location)));
    }
    if (connectivityFilter.size > 0) {
      result = result.filter((d) => d.connectivity !== null && connectivityFilter.has(d.connectivity));
    }
    return result;
  }, [devices, search, statusFilter, stateFilter, connectivityFilter]);

  // Users not yet assigned to the selected device
  const unassignedUsersForDrawer = useMemo(() => {
    if (!selected) return [];
    const assignedIds = new Set(selected.assignedUsers.map((u) => u.user_id));
    const pool = userSearch.trim()
      ? allUsers.filter((u) => u.name?.toLowerCase().includes(userSearch.toLowerCase()) || u.email?.toLowerCase().includes(userSearch.toLowerCase()))
      : allUsers;
    return pool.filter((u) => !assignedIds.has(u.user_id));
  }, [allUsers, selected, userSearch]);

  const devTotalPages = Math.max(1, Math.ceil(filteredDevices.length / PAGE_SIZE));
  const pagedDevices = filteredDevices.slice((devPage - 1) * PAGE_SIZE, devPage * PAGE_SIZE);

  const onlineCount = devices.filter((d) => d.isOnline).length;

  // ── Create Device ──────────────────────────────────────────────────────────
  const handleCreate = async () => {
    const normalizedName = createName.trim().toLowerCase().replace(/-/g, '_');
    const normalizedMac = formatMacAddress(unformatMacAddress(createMac.trim()));
    const validation = createDeviceSchema.safeParse({ name: normalizedName, mac: normalizedMac });
    if (!validation.success) {
      toast({ title: 'Invalid device', description: validation.error.issues[0]?.message, variant: 'destructive' });
      return;
    }
    setCreating(true);
    try {
      const { data: newDevice, error: devErr } = await supabase
        .from('device_management')
        .insert({ device: validation.data.name, mac: validation.data.mac })
        .select('id, device, mac, site_name, location')
        .single();
      if (devErr) throw devErr;

      if (createAssignedUser && newDevice) {
        const updated = [...new Set([...(createAssignedUser.device || []), newDevice.device])];
        await supabase
          .from('user_profiles')
          .update({ device: updated, updated_at: new Date().toISOString() })
          .eq('user_id', createAssignedUser.user_id);
      }

      toast({ title: 'Device created', description: newDevice.device });
      setCreateOpen(false);
      setCreateName(''); setCreateMac(''); setCreateAssignedUser(null);
      load();
    } catch (err: any) {
      toast({ title: 'Create failed', description: err.message, variant: 'destructive' });
    } finally {
      setCreating(false);
    }
  };

  // ── Add User Access ────────────────────────────────────────────────────────
  const handleAddUserAccess = async (user: UserRow) => {
    if (!selected) return;
    setSavingUser(true);
    try {
      const updated = [...new Set([...(user.device || []), selected.device])];
      await supabase
        .from('user_profiles')
        .update({ device: updated, updated_at: new Date().toISOString() })
        .eq('user_id', user.user_id);

      toast({ title: 'Access granted', description: `${user.name || user.email} can now view ${selected.device.replace(/_/g, '-').toUpperCase()}` });
      setUserSearch('');
      await load();
      setSelected((prev) => prev ? { ...prev, assignedUsers: [...prev.assignedUsers, user] } : null);
    } catch (err: any) {
      toast({ title: 'Failed to grant access', description: err.message, variant: 'destructive' });
    } finally {
      setSavingUser(false);
    }
  };

  // ── Remove User Access ─────────────────────────────────────────────────────
  const handleRemoveUserAccess = async (user: UserRow) => {
    if (!selected) return;
    setSavingUser(true);
    try {
      const cleaned = (user.device || []).filter((d) => d !== selected.device);
      await supabase
        .from('user_profiles')
        .update({ device: cleaned, updated_at: new Date().toISOString() })
        .eq('user_id', user.user_id);

      toast({ title: 'Access removed', description: `${user.name || user.email}` });
      await load();
      setSelected((prev) =>
        prev ? { ...prev, assignedUsers: prev.assignedUsers.filter((u) => u.user_id !== user.user_id) } : null
      );
    } catch (err: any) {
      toast({ title: 'Failed to remove access', description: err.message, variant: 'destructive' });
    } finally {
      setSavingUser(false);
    }
  };

  // ── Add / Delete Sensor ────────────────────────────────────────────────────
  const handleAddSensor = async () => {
    if (!selected) return;
    const typeDef = SENSOR_TYPES.find((t) => t.value === sensorType)!;
    const numToUse = typeDef.fixed ? String(typeDef.min) : sensorNum;
    const newId = formatSensorId(sensorType, numToUse);
    if (!newId) { toast({ title: 'Invalid sensor number', variant: 'destructive' }); return; }
    const n = parseInt(numToUse, 10);
    if (n < typeDef.min || n > typeDef.max) {
      toast({ title: `ID must be between ${typeDef.min} and ${typeDef.max} for ${typeDef.label}`, variant: 'destructive' });
      return;
    }
    if (selected.sensors.some((s) => s.sensor_id === newId)) { toast({ title: 'Sensor already exists', variant: 'destructive' }); return; }
    setAddingSensor(true);
    try {
      // Stamp last_detected_at on manual add too — the admin is asserting this
      // sensor exists right now, and the Sensors list only displays sensors
      // with last_detected_at set (undetected ones are hidden).
      const now = new Date().toISOString();
      // Use upsert with onConflict to handle any race-condition duplicates gracefully
      const { error } = await supabase.from('sensor_config').upsert({ device: selected.device, sensor_id: newId, last_detected_at: now }, { onConflict: 'device,sensor_id' });
      if (error) throw error;
      toast({ title: 'Sensor added', description: newId });
      setSensorNum('');
      await load();
      setSelected((prev) =>
        prev ? { ...prev, sensors: [...prev.sensors, { id: Date.now(), device: prev.device, sensor_id: newId, sensor_name: null, lora_node_id: null, is_active: true, last_detected_at: now }] } : null
      );
    } catch (err: any) {
      toast({ title: 'Add sensor failed', description: err.message, variant: 'destructive' });
    } finally {
      setAddingSensor(false);
    }
  };

  const handleRescan = () => {
    if (!selected || rescanning) return;
    const deviceName = selected.device;
    const suffix = deriveDeviceSuffix(deviceName);
    if (!suffix) return;

    setRescanning(true);
    // Mark in-flight immediately, before the async connect/publish even
    // starts (not just once it succeeds) - otherwise closing and reopening
    // this same device's drawer during the connect handshake would see no
    // pending entry yet, wrongly clear `rescanning`, and let a second
    // concurrent rescan fire for the same device.
    pendingRescanRef.current = { device: deviceName, timer: null };
    const topic = `sf500/${suffix}/device_cmd`;
    const client = mqtt.connect(MQTT_BROKER, {
      clientId: 'admin_rescan_' + Math.random().toString(16).slice(2, 8),
      clean: true,
      connectTimeout: 5000,
      ...MQTT_CREDENTIALS,
    });
    client.once('connect', () => {
      client.publish(topic, JSON.stringify({ cmd: 'rescan' }), { qos: 1 }, (err) => {
        client.end();
        if (err) {
          // Only clear if this rescan is still the tracked one for this
          // device - a stale callback from an attempt superseded by a newer
          // rescan (this device reopened, or a different device's own
          // in-flight rescan now occupying the single pendingRescanRef) must
          // not clobber that newer attempt's state.
          if (pendingRescanRef.current?.device === deviceName) {
            pendingRescanRef.current = null;
            setRescanning(false);
          }
          toast({ title: 'Rescan failed', description: 'Could not reach the broker.', variant: 'destructive' });
          return;
        }
        logActivity({
          device: deviceName,
          category: 'system',
          action: 'Sensor rescan requested',
          source: 'user',
        });
        toast({ title: 'Rescan requested', description: 'Command sent to the device.' });
        // Firmware needs time to re-scan Modbus and upload the result
        // (main.cpp: initSensors() + uploadSensorConfig() run off the MQTT
        // command, not tracked live here) — one delayed poll picks it up.
        // RESCAN_POLL_DELAY_MS is sized for the worst case, not the common
        // case: a full negative scan (no sensor responds) can burn several
        // seconds of per-ID Modbus timeouts before uploadSensorConfig()'s own
        // (up to 3s) HTTP call even starts. rescanning stays true until then
        // (tracked per-device via pendingRescanRef so switching drawers away
        // and back restores the right busy state, and a stale timer from a
        // device switched away from can't clobber a different device's own
        // in-flight rescan).
        const timer = setTimeout(() => {
          const isCurrent = pendingRescanRef.current?.timer === timer;
          if (isCurrent) {
            pendingRescanRef.current = null;
            setRescanning(false);
          }
          refreshSensorPresence(deviceName);
        }, RESCAN_POLL_DELAY_MS);
        if (pendingRescanRef.current?.device === deviceName) {
          pendingRescanRef.current.timer = timer;
        }
      });
    });
    client.once('error', () => {
      client.end();
      // Same staleness guard as the publish-error path above.
      if (pendingRescanRef.current?.device === deviceName) {
        pendingRescanRef.current = null;
        setRescanning(false);
      }
      toast({ title: 'Rescan failed', description: 'Could not connect to the broker.', variant: 'destructive' });
    });
  };

  const handleDeleteSensor = async (sensor: SensorRow) => {
    if (!selected) return;
    if (!window.confirm(`Remove sensor ${sensor.sensor_id} from ${selected.device}?`)) return;
    try {
      const { error } = await supabase.from('sensor_config').delete().eq('id', sensor.id);
      if (error) throw error;
      toast({ title: 'Sensor removed', description: sensor.sensor_id });
      await load();
      setSelected((prev) => prev ? { ...prev, sensors: prev.sensors.filter((s) => s.id !== sensor.id) } : null);
    } catch (err: any) {
      toast({ title: 'Delete sensor failed', description: err.message, variant: 'destructive' });
    }
  };

  const handleRenameSensor = async (sensor: SensorRow) => {
    setSavingRename(true);
    try {
      const { error } = await supabase
        .from('sensor_config')
        .update({ sensor_name: renameValue.trim() || null })
        .eq('id', sensor.id);
      if (error) throw error;
      toast({ title: 'Name saved', description: renameValue.trim() || 'Name cleared' });
      setRenamingSensorId(null);
      setRenameValue('');
      // Update local state immediately without full reload
      setSelected((prev) =>
        prev ? {
          ...prev,
          sensors: prev.sensors.map((s) =>
            s.id === sensor.id ? { ...s, sensor_name: renameValue.trim() || null } : s
          ),
        } : null
      );
    } catch (err: any) {
      toast({ title: 'Rename failed', description: err.message, variant: 'destructive' });
    } finally {
      setSavingRename(false);
    }
  };

  // ── LoRa Nodes ────────────────────────────────────────────────────────────
  const handleAddLoraNode = async () => {
    if (!selected) return;
    const ch = parseInt(loraChannel, 10);
    const addr = parseInt(loraAddress, 10);
    if (isNaN(ch) || ch < 0 || isNaN(addr) || addr < 0) {
      toast({ title: 'Invalid channel or address', variant: 'destructive' });
      return;
    }
    setAddingLoraNode(true);
    const sel = selected;
    try {
      const { error } = await supabase.from('lora_nodes').upsert(
        { device: sel.device, channel: ch, address: addr, label: loraLabel.trim() || null, is_active: true },
        { onConflict: 'device,channel,address' }
      );
      if (error) throw error;
      toast({ title: 'LoRa node added', description: `Ch${ch} Addr${addr}` });
      setLoraChannel('');
      setLoraAddress('');
      setLoraLabel('');
      const updated = await load();
      setSelected(updated.find((d) => d.device === sel.device) ?? null);
    } catch (err: any) {
      toast({ title: 'Failed to add LoRa node', description: err.message, variant: 'destructive' });
    } finally {
      setAddingLoraNode(false);
    }
  };

  const handleRemoveLoraNode = async (node: LoraNodeRow) => {
    if (!selected) return;
    if (!window.confirm(`Remove LoRa node Ch${node.channel} Addr${node.address}?`)) return;
    const sel = selected;
    try {
      await supabase.from('sensor_config').update({ is_active: false }).eq('lora_node_id', node.id);
      const { error } = await supabase.from('lora_nodes').update({ is_active: false }).eq('id', node.id);
      if (error) throw error;
      toast({ title: 'LoRa node removed', description: 'Node removed from device configuration.' });
      const updated = await load();
      setSelected(updated.find((d) => d.device === sel.device) ?? null);
    } catch (err: any) {
      toast({ title: 'Failed to remove LoRa node', description: err.message, variant: 'destructive' });
    }
  };

  // ── Smart Plug ────────────────────────────────────────────────────────────
  const handleAddPlug = async () => {
    if (!selected || !plugTopic.trim()) return;
    setSavingPlug(true);
    const sel = selected;
    const topic = plugTopic.trim();
    try {
      const configRes = await saveTasmotaPlugConfig(sel.device, true, topic);
      if (!configRes.success) throw new Error(configRes.error);
      const modeRes = await saveTasmotaPlugMode(sel.device, plugMode);
      if (!modeRes.success) throw new Error(modeRes.error);
      setPlugEnabled(true);
      setPlugTopic(topic);
      toast({ title: 'Smart plug added' });
      const updated = await load();
      setSelected(updated.find((d) => d.device === sel.device) ?? null);
    } catch (err: any) {
      toast({ title: 'Failed to add smart plug', description: err.message, variant: 'destructive' });
    } finally {
      setSavingPlug(false);
    }
  };

  const handleRemovePlug = async () => {
    if (!selected) return;
    if (!window.confirm('Remove this device\'s smart plug configuration?')) return;
    setSavingPlug(true);
    const sel = selected;
    try {
      const configRes = await saveTasmotaPlugConfig(sel.device, false, null);
      if (!configRes.success) throw new Error(configRes.error);
      const modeRes = await saveTasmotaPlugMode(sel.device, 'custom');
      if (!modeRes.success) throw new Error(modeRes.error);
      const nameRes = await saveTasmotaPlugName(sel.device, null);
      if (!nameRes.success) throw new Error(nameRes.error);
      const hostRes = await saveTasmotaPlugHost(sel.device, null);
      if (!hostRes.success) throw new Error(hostRes.error);
      setPlugEnabled(false);
      setPlugEditing(false);
      setPlugMode('custom');
      setPlugName('');
      setPlugHost('');
      setPlugTopic(`${sel.device}_plug`);
      toast({ title: 'Smart plug removed' });
      const updated = await load();
      setSelected(updated.find((d) => d.device === sel.device) ?? null);
    } catch (err: any) {
      toast({ title: 'Failed to remove smart plug', description: err.message, variant: 'destructive' });
    } finally {
      setSavingPlug(false);
    }
  };

  // ── Delete Device ──────────────────────────────────────────────────────────
  const handleDeleteDevice = async () => {
    if (!selected) return;
    if (!window.confirm(`Permanently delete ${selected.device}? This will revoke access for all assigned users.`)) return;
    setDeletingDevice(true);
    try {
      // Unlink from all assigned users
      await Promise.all(
        selected.assignedUsers.map((u) => {
          const cleaned = (u.device || []).filter((d) => d !== selected.device);
          return supabase
            .from('user_profiles')
            .update({ device: cleaned, updated_at: new Date().toISOString() })
            .eq('user_id', u.user_id);
        })
      );
      await supabase.from('sensor_config').delete().eq('device', selected.device);
      const { error } = await supabase.from('device_management').delete().eq('id', selected.id);
      if (error) throw error;

      toast({ title: 'Device deleted', description: selected.device });
      setDrawerOpen(false);
      setSelected(null);
      load();
    } catch (err: any) {
      toast({ title: 'Delete failed', description: err.message, variant: 'destructive' });
    } finally {
      setDeletingDevice(false);
    }
  };

  // Refreshes sensor_config.last_detected_at from the device's current
  // firmware-reported sensor presence (device_management.sensor). Firmware
  // rewrites that column on every boot AND after every rescan it runs
  // (initSensors() + uploadSensorConfig() in main.cpp), regardless of which
  // client asked for the rescan — so polling it here (on drawer open, and
  // once after a Rescan click) is what keeps last_detected_at meaningful now
  // that the admin's Rescan button is fire-and-forget with no live signal.
  const refreshSensorPresence = useCallback(async (deviceName: string) => {
    try {
      const presence = await getDeviceSensorPresence(deviceName);
      await syncSensorConfigFromPresence(deviceName, presence);
      const updated = await load(true);
      setSelected((prev) => (prev && prev.device === deviceName ? updated.find((d) => d.device === deviceName) ?? prev : prev));
    } catch (err: any) {
      toast({ title: 'Sensor refresh failed', description: err.message, variant: 'destructive' });
    }
  }, [load, toast]);

  // Clear any in-flight post-rescan timer on unmount
  useEffect(() => {
    return () => {
      if (pendingRescanRef.current?.timer) clearTimeout(pendingRescanRef.current.timer);
    };
  }, []);

  const openDrawer = (device: DeviceWithMeta) => {
    setSelected(device);
    setUserSearch('');
    setSensorType('wl');
    setSensorNum('');
    setUserAccessOpen(false);
    setSensorsOpen(true);
    setLoraNodesOpen(false);
    setLoraChannel('');
    setLoraAddress('');
    setLoraLabel('');
    setPlugOpen(false);
    setPlugEditing(false);
    setPlugEnabled(device.tasmota_plug_enabled ?? false);
    setPlugTopic(device.tasmota_plug_topic ?? `${device.device}_plug`);
    setPlugMode((device.tasmota_plug_mode as 'refill' | 'fertigate' | 'custom') ?? 'custom');
    setPlugName(device.tasmota_plug_name ?? '');
    setPlugHost(device.tasmota_plug_host ?? '');
    // Restore the busy indicator if a rescan for THIS device is still in flight
    // (e.g. the drawer was closed and reopened before the 6s timer fired).
    setRescanning(pendingRescanRef.current?.device === device.device);
    setDrawerOpen(true);
    refreshSensorPresence(device.device);
  };

  // getDeviceSensorPresence() only ever parses ec/wl/amb/rain/met out of
  // device_management.sensor (firmware's Modbus/LoRa scan result) — relay
  // (r_xx) and pH (ph_xx) are valid SENSOR_TYPES an admin can add below, but
  // presence-detection structurally can never confirm or deny them. Exempt
  // those prefixes from the "hide undetected" filter entirely instead of
  // permanently hiding every relay/pH row the moment it's added.
  const isDetectableType = (sensorId: string) =>
    sensorId.startsWith('ec_') || sensorId.startsWith('wl_') || sensorId.startsWith('amb_') || sensorId.startsWith('rain_') || sensorId.startsWith('met_');
  const detectedSensors = selected?.sensors.filter((s) => s.last_detected_at || !isDetectableType(s.sensor_id)) ?? [];

  return (
    <div className="space-y-6">

      {/* Summary stats — Online/Offline double as quick status filters */}
      <div className="grid grid-cols-3 gap-4">
        {([
          { label: 'Total Devices', value: devices.length, color: 'text-foreground', filterValue: null },
          { label: 'Online', value: onlineCount, color: 'text-emerald-600', filterValue: 'online' },
          { label: 'Offline', value: devices.length - onlineCount, color: 'text-red-500', filterValue: 'offline' },
        ] as const).map((stat) => {
          const isActive = stat.filterValue !== null && statusFilter.has(stat.filterValue);
          const handleClick = () => {
            if (stat.filterValue === null) setStatusFilter(new Set());
            else toggleInSet(setStatusFilter, stat.filterValue);
          };
          return (
            <div
              key={stat.label}
              role="button"
              tabIndex={0}
              aria-pressed={stat.filterValue !== null ? isActive : undefined}
              aria-label={stat.filterValue === null ? 'Clear status filter' : undefined}
              onClick={handleClick}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleClick(); }
              }}
              className={`bg-muted/60 rounded-xl p-4 text-center border cursor-pointer hover:bg-muted transition-colors ${
                isActive ? 'border-emerald-600 ring-1 ring-emerald-600' : 'border-border'
              }`}
            >
              <div className={`text-2xl font-bold ${stat.color}`}>{stat.value}</div>
              <div className="text-xs text-muted-foreground font-medium mt-0.5">{stat.label}</div>
            </div>
          );
        })}
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search devices or users…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onFocus={() => setSearchFocused(true)}
            // Delayed so a click on a suggestion below fires before the
            // dropdown unmounts (blur fires before click in the DOM order).
            onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
            className="pl-9"
          />
          {searchFocused && search.trim() && searchSuggestions.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-1 z-20 border border-border rounded-lg bg-background shadow-md overflow-hidden">
              {searchSuggestions.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => { setSearch(d.device); setSearchFocused(false); }}
                  className="w-full text-left px-3 py-2 hover:bg-muted transition-colors border-b border-border last:border-0"
                >
                  <div className="text-sm font-medium">{d.device}</div>
                  {d.site_name && <div className="text-xs text-muted-foreground">{d.site_name}</div>}
                </button>
              ))}
            </div>
          )}
        </div>
        <Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" size="icon" className="relative border-slate-300" title="Filter" aria-label="Filter">
              <Filter className="h-4 w-4" aria-hidden="true" />
              {activeFilterCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-emerald-600 text-[10px] font-semibold text-white flex items-center justify-center">
                  {activeFilterCount}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-52 space-y-4">
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-muted-foreground">Status</Label>
              <div className="flex flex-wrap gap-1.5">
                {(['online', 'offline'] as const).map((s) => {
                  const isActive = statusFilter.has(s);
                  return (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => toggleInSet(setStatusFilter, s)}
                      className={`capitalize rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                        isActive
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-transparent border-slate-300 text-foreground hover:bg-muted'
                      }`}
                    >
                      {s}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-muted-foreground">Connectivity</Label>
              <div className="flex flex-wrap gap-1.5">
                {([
                  { value: 'wifi', label: 'WiFi' },
                  { value: 'cellular', label: '4G' },
                ] as const).map(({ value, label }) => {
                  const isActive = connectivityFilter.has(value);
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => toggleInSet(setConnectivityFilter, value)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                        isActive
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-transparent border-slate-300 text-foreground hover:bg-muted'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
            {availableStates.length > 0 && (
              <div className="space-y-2">
                <Label className="text-xs font-semibold text-muted-foreground">State</Label>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {availableStates.map((s) => (
                    <label key={s} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        checked={stateFilter.has(s)}
                        onChange={() => toggleInSet(setStateFilter, s)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-emerald-600"
                      />
                      {s}
                    </label>
                  ))}
                </div>
              </div>
            )}
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => { setStatusFilter(new Set()); setStateFilter(new Set()); setConnectivityFilter(new Set()); }}
                className="text-xs text-muted-foreground hover:text-foreground underline"
              >
                Clear filters
              </button>
            )}
          </PopoverContent>
        </Popover>
        <Button
          onClick={() => {
            const self = currentUserProfile
              ? allUsers.find((u) => u.user_id === currentUserProfile.id) ?? null
              : null;
            setCreateAssignedUser(self);
            setCreateOpen(true);
          }}
          className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
        >
          <Plus className="h-4 w-4" /> Add Device
        </Button>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-border overflow-hidden bg-card">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/50">
              <TableHead className="font-semibold">Device</TableHead>
              <TableHead className="font-semibold">Users</TableHead>
              <TableHead className="font-semibold">Sensors</TableHead>
              <TableHead className="font-semibold">State</TableHead>
              <TableHead className="font-semibold">Firmware</TableHead>
              <TableHead className="font-semibold">Connectivity</TableHead>
              <TableHead className="font-semibold">SD Card</TableHead>
              <TableHead className="font-semibold">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-12 text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2" />
                  Loading devices…
                </TableCell>
              </TableRow>
            ) : filteredDevices.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-12 text-muted-foreground">No devices found</TableCell>
              </TableRow>
            ) : (
              pagedDevices.map((d) => (
                <TableRow key={d.id} className="cursor-pointer hover:bg-muted/40 transition-colors" onClick={() => openDrawer(d)}>
                  <TableCell>
                    <div className="font-semibold text-foreground">{d.device.replace(/_/g, '-').toUpperCase()}</div>
                    {d.site_name && <div className="text-xs text-muted-foreground">{d.site_name}</div>}
                  </TableCell>
                  <TableCell>
                    {d.assignedUsers.length === 0 ? (
                      <span className="text-xs text-muted-foreground italic">Unassigned</span>
                    ) : (
                      <span className="text-sm text-muted-foreground">
                        {d.assignedUsers.length}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {d.sensors.filter((s) => s.last_detected_at).length === 0 ? (
                        <span className="text-xs text-muted-foreground italic">None</span>
                      ) : (
                        d.sensors.filter((s) => s.last_detected_at).map((s) =>
                          (s.lora_node_id || isLoraSensorType(s.sensor_id)) ? (
                            <Badge key={s.id} variant="secondary"
                              title={!s.lora_node_id ? 'LoRa (inferred from sensor type) - not yet linked to a specific node' : undefined}
                              className="text-xs font-mono bg-blue-50 border border-blue-200 text-blue-700">
                              {s.sensor_id}
                            </Badge>
                          ) : (
                            <Badge key={s.id} variant="secondary" className="text-xs font-mono">
                              {s.sensor_id}
                            </Badge>
                          )
                        )
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {extractStateLabel(d.location)}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground font-mono">
                    {d.fw_version ? `v${d.fw_version}` : '—'}
                  </TableCell>
                  <TableCell>
                    {d.connectivity ? (
                      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                        {d.connectivity === 'cellular'
                          ? <SignalHigh className="h-3.5 w-3.5" aria-hidden="true" />
                          : <Wifi className="h-3.5 w-3.5" aria-hidden="true" />}
                        {d.connectivity === 'cellular' ? '4G' : 'WiFi'}
                      </div>
                    ) : (
                      <span className="text-sm text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {d.sd_state === 'ok' ? (
                      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                        <HardDrive className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        {d.sd_free_mb != null && d.sd_total_mb != null
                          ? `${d.sd_free_mb.toLocaleString()}/${d.sd_total_mb.toLocaleString()} MB`
                          : d.sd_free_mb != null ? `${d.sd_free_mb} MB free` : 'Mounted'}
                      </div>
                    ) : d.sd_state === 'absent' ? (
                      <span className="text-sm text-muted-foreground">Not mounted</span>
                    ) : d.sd_state === 'unreadable' ? (
                      <span className="text-sm text-amber-600">Unreadable</span>
                    ) : (
                      <span className="text-sm text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary" className={d.isOnline
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                      : 'bg-red-50 border border-red-200 text-red-600'}>
                      {d.isOnline ? 'Online' : 'Offline'}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        {!loading && filteredDevices.length > 0 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-border text-sm text-muted-foreground">
            <span>Page {devPage} of {devTotalPages} · {filteredDevices.length} records</span>
            <div className="flex items-center gap-0.5">
              <button type="button" onClick={() => setDevPage((p) => p - 1)} disabled={devPage === 1}
                className="p-1.5 rounded hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => setDevPage((p) => p + 1)} disabled={devPage >= devTotalPages}
                className="p-1.5 rounded hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Map — highlight reflects stateFilter regardless of how it was set
          (map click, Filter popover checkboxes, or cleared via the Total
          Devices tile). Only representable when exactly one state is
          active: the map can only ever highlight a single region. */}
      <MalaysiaDeviceMap
        devices={devices}
        selectedStateKey={stateFilter.size === 1 ? normalizeStateName([...stateFilter][0]) : null}
        onStateSelect={(stateDisplay) => setStateFilter(stateDisplay ? new Set([stateDisplay]) : new Set())}
      />

      {/* ── Device Drawer ─────────────────────────────────────────────────────── */}
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          {selected && (
            <>
              <SheetHeader className="mb-6">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-primary/10 rounded-xl border border-primary/20">
                    <Monitor className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <SheetTitle className="text-lg">
                      {selected.device.replace(/_/g, '-').toUpperCase()}
                    </SheetTitle>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <div className={`w-2 h-2 rounded-full ${selected.isOnline ? 'bg-emerald-500' : 'bg-red-400'}`} />
                      <span className={`text-xs font-medium ${selected.isOnline ? 'text-emerald-600' : 'text-red-500'}`}>
                        {selected.isOnline ? 'Online' : 'Offline'}
                        {selected.lastSeen && ` · ${timeAgo(selected.lastSeen)}`}
                      </span>
                    </div>
                  </div>
                </div>
              </SheetHeader>

              <div className="space-y-8">

                {/* ── User Access ── */}
                <section className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setUserAccessOpen((o) => !o)}
                    className="flex items-center justify-between w-full text-left group"
                  >
                    <h3 className="text-sm font-semibold text-foreground tracking-wide">
                      User Access
                      {selected.assignedUsers.length > 0 && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground normal-case">
                          ({selected.assignedUsers.length})
                        </span>
                      )}
                    </h3>
                    <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${userAccessOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {userAccessOpen && (
                    <>
                      {selected.assignedUsers.length === 0 ? (
                        <p className="text-sm text-muted-foreground italic">No users have access</p>
                      ) : (
                        <div className="space-y-2">
                          {selected.assignedUsers.map((u) => (
                            <div key={u.user_id} className="flex items-center justify-between p-3 bg-muted rounded-xl border border-border">
                              <div>
                                <div className="font-medium text-sm">{u.name || '—'}</div>
                                <div className="text-xs text-muted-foreground">{u.email}</div>
                              </div>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-red-400 hover:text-red-600 hover:bg-red-50"
                                onClick={() => handleRemoveUserAccess(u)}
                                disabled={savingUser}
                              >
                                {savingUser ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Add user access */}
                      <div className="space-y-2 pt-1">
                        <Label className="text-xs text-muted-foreground">Grant access to a user</Label>
                        <div className="relative">
                          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                          <Input
                            placeholder="Search by name or email…"
                            value={userSearch}
                            onChange={(e) => setUserSearch(e.target.value)}
                            className="pl-8 h-9 text-sm border-slate-300"
                          />
                        </div>
                        {userSearch.trim() && (
                          <div className="border border-border rounded-lg overflow-hidden max-h-40 overflow-y-auto">
                            {unassignedUsersForDrawer.length === 0 ? (
                              <div className="p-3 text-sm text-muted-foreground text-center">
                                No other users found
                              </div>
                            ) : (
                              unassignedUsersForDrawer.map((u) => (
                                <button
                                  key={u.user_id}
                                  type="button"
                                  onClick={() => handleAddUserAccess(u)}
                                  disabled={savingUser}
                                  className="w-full text-left px-3 py-2.5 hover:bg-muted transition-colors border-b border-border last:border-0"
                                >
                                  <div className="text-sm font-medium">{u.name || '—'}</div>
                                  <div className="text-xs text-muted-foreground">{u.email}</div>
                                </button>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </section>

                {/* ── Sensors ── */}
                <section className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setSensorsOpen((o) => !o)}
                    className="flex items-center justify-between w-full text-left group"
                  >
                    <h3 className="text-sm font-semibold text-foreground tracking-wide">
                      Sensors
                      {detectedSensors.length > 0 && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground normal-case">
                          ({detectedSensors.length})
                        </span>
                      )}
                    </h3>
                    <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${sensorsOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {sensorsOpen && (
                    <>
                      {selected.sensors.length === 0 ? (
                        <p className="text-sm text-muted-foreground italic">No sensors configured</p>
                      ) : detectedSensors.length === 0 ? (
                        <p className="text-sm text-muted-foreground italic">No sensors detected yet</p>
                      ) : (
                        <div className="space-y-2">
                          {detectedSensors.map((s) => (
                            <div key={s.id} className="px-3 py-2.5 bg-muted rounded-xl border border-border space-y-1.5">
                              {/* Click row to open/close rename input */}
                              <button
                                type="button"
                                className="flex items-center gap-2.5 w-full text-left min-w-0 group"
                                title={renamingSensorId === s.id ? 'Click to cancel' : 'Click to set a name'}
                                onClick={() => {
                                  if (renamingSensorId === s.id) {
                                    setRenamingSensorId(null);
                                    setRenameValue('');
                                  } else {
                                    setRenamingSensorId(s.id);
                                    setRenameValue(s.sensor_name ?? '');
                                  }
                                }}
                              >
                                <Badge variant="secondary"
                                  title={s.last_detected_at && !s.lora_node_id && isLoraSensorType(s.sensor_id)
                                    ? 'LoRa (inferred from sensor type) - not yet linked to a specific node' : undefined}
                                  className={`font-mono text-xs flex-shrink-0${
                                    !s.last_detected_at
                                      ? ' bg-muted/50 border border-dashed border-muted-foreground/40 text-muted-foreground line-through'
                                      : (s.lora_node_id || isLoraSensorType(s.sensor_id)) ? ' bg-blue-50 border border-blue-200 text-blue-700' : ''
                                  }`}>
                                  {s.sensor_id}
                                </Badge>
                                <span className="text-sm text-muted-foreground group-hover:text-foreground transition-colors truncate">
                                  {s.sensor_name
                                    ? s.sensor_name
                                    : SENSOR_TYPES.find((t) => s.sensor_id.startsWith(t.value + '_'))?.label.split(' (')[0] ?? 'Unknown'}
                                </span>
                                {!s.last_detected_at && (
                                  <span className="text-xs text-amber-600 flex-shrink-0 ml-auto">Not detected</span>
                                )}
                              </button>

                              {/* Inline rename input — tick to save, click row again to cancel */}
                              {renamingSensorId === s.id && (
                                <div className="flex items-center gap-2 pt-0.5">
                                  <Input
                                    autoFocus
                                    placeholder="e.g. Mixing Tank"
                                    value={renameValue}
                                    onChange={(e) => setRenameValue(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') handleRenameSensor(s);
                                      if (e.key === 'Escape') { setRenamingSensorId(null); setRenameValue(''); }
                                    }}
                                    className="h-8 text-sm border-slate-300 flex-1"
                                  />
                                  <Button size="sm" onClick={() => handleRenameSensor(s)} disabled={savingRename}
                                    className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white px-2">
                                    {savingRename ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                                  </Button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="pt-2 space-y-2">
                        <Label className="text-xs text-muted-foreground">Add sensor</Label>
                        {(() => {
                          const typeDef = SENSOR_TYPES.find((t) => t.value === sensorType)!;
                          const displayNum = typeDef.fixed ? String(typeDef.min) : sensorNum;
                          const previewId = formatSensorId(sensorType, displayNum);
                          return (
                            <>
                              <div className="flex gap-2">
                                <Select value={sensorType} onValueChange={(v) => {
                                  setSensorType(v);
                                  setSensorNum('');
                                }}>
                                  <SelectTrigger className="w-48 h-9 text-sm border-slate-300"><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    {SENSOR_TYPES.map((t) => (
                                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <Input
                                  type="number"
                                  min={typeDef.min}
                                  max={typeDef.max}
                                  placeholder={typeDef.fixed ? String(typeDef.min) : `${typeDef.min}–${typeDef.max}`}
                                  value={typeDef.fixed ? String(typeDef.min) : sensorNum}
                                  onChange={(e) => !typeDef.fixed && setSensorNum(e.target.value)}
                                  disabled={typeDef.fixed}
                                  className="w-20 h-9 text-sm border-slate-300"
                                  onKeyDown={(e) => e.key === 'Enter' && handleAddSensor()}
                                />
                                <Button size="sm" onClick={handleAddSensor} disabled={addingSensor || (!typeDef.fixed && !sensorNum)} className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white">
                                  {addingSensor ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                                </Button>
                                <Button size="sm" variant="outline" onClick={handleRescan} disabled={rescanning}
                                  className="h-9 border-slate-300 flex-1" title="Rescan sensors">
                                  {rescanning ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Scan'}
                                </Button>
                              </div>
                              <p className="text-xs text-muted-foreground">
                                {!typeDef.fixed && <span>Valid ID: {typeDef.min}–{typeDef.max} · </span>}
                                {previewId && <span>Will create: <span className="font-mono font-medium">{previewId}</span></span>}
                              </p>
                            </>
                          );
                        })()}
                      </div>
                    </>
                  )}
                </section>

                {/* ── LoRa Nodes ── */}
                <section className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setLoraNodesOpen((o) => !o)}
                    className="flex items-center justify-between w-full text-left group"
                  >
                    <h3 className="text-sm font-semibold text-foreground tracking-wide">
                      LoRa Nodes
                      {selected.loraNodes.length > 0 && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground normal-case">
                          ({selected.loraNodes.length})
                        </span>
                      )}
                    </h3>
                    <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${loraNodesOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {loraNodesOpen && (
                    <>
                      {selected.loraNodes.length === 0 ? null : (
                        <div className="space-y-2">
                          {selected.loraNodes.map((node) => {
                            const nodeSensors = selected.sensors.filter((s) => s.lora_node_id === node.id);
                            return (
                              <div key={node.id} className="p-3 bg-muted rounded-xl border border-border space-y-2">
                                <div className="flex items-center justify-between">
                                  <div>
                                    <div className="font-medium text-sm">
                                      {node.label || `Node Ch${node.channel} Addr${node.address}`}
                                    </div>
                                    <div className="text-xs text-muted-foreground">Ch {node.channel} · Addr {node.address}</div>
                                  </div>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="text-red-400 hover:text-red-600 hover:bg-red-50"
                                    onClick={() => handleRemoveLoraNode(node)}
                                  >
                                    <X className="h-4 w-4" />
                                  </Button>
                                </div>
                                {nodeSensors.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {nodeSensors.map((s) => (
                                      <Badge key={s.id} variant="secondary"
                                        title={!s.last_detected_at ? 'Not confirmed by the most recent scan - may be stale' : undefined}
                                        className={`font-mono text-xs ${
                                          !s.last_detected_at
                                            ? 'bg-muted/50 border border-dashed border-muted-foreground/40 text-muted-foreground line-through'
                                            : 'bg-blue-50 border border-blue-200 text-blue-700'
                                        }`}>
                                        {s.sensor_id}
                                      </Badge>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="pt-2 space-y-2">
                        <Label className="text-xs text-muted-foreground">Add LoRa Node</Label>
                        <div className="flex gap-2">
                          <Input
                            placeholder="Label (optional)"
                            value={loraLabel}
                            onChange={(e) => setLoraLabel(e.target.value)}
                            className="flex-1 h-9 text-sm border-slate-300"
                          />
                          <Input
                            type="number"
                            placeholder="Ch"
                            value={loraChannel}
                            onChange={(e) => setLoraChannel(e.target.value)}
                            className="w-16 h-9 text-sm border-slate-300"
                          />
                          <Input
                            type="number"
                            placeholder="Addr"
                            value={loraAddress}
                            onChange={(e) => setLoraAddress(e.target.value)}
                            className="w-20 h-9 text-sm border-slate-300"
                          />
                          <Button
                            size="sm"
                            onClick={handleAddLoraNode}
                            disabled={addingLoraNode || !loraChannel || !loraAddress}
                            className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white"
                          >
                            {addingLoraNode ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                          </Button>
                        </div>
                      </div>
                    </>
                  )}
                </section>

                {/* ── Smart Plug ── */}
                <section className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setPlugOpen((o) => !o)}
                    className="flex items-center justify-between w-full text-left group"
                  >
                    <h3 className="text-sm font-semibold text-foreground tracking-wide">
                      Smart Plug
                      {plugEnabled && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground normal-case">
                          (1)
                        </span>
                      )}
                    </h3>
                    <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${plugOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {plugOpen && (() => {
                    const hasWlSensor = detectedSensors.some((s) => s.sensor_id.startsWith('wl_'));
                    const hasEcSensor = detectedSensors.some((s) => s.sensor_id.startsWith('ec_'));
                    const modeLabel = plugMode === 'refill' ? 'Refill' : plugMode === 'fertigate' ? 'Fertigate' : 'Custom';
                    const modeSelect = (
                      <Select
                        value={plugMode}
                        onValueChange={async (val: 'refill' | 'fertigate' | 'custom') => {
                          setPlugMode(val);
                          if (!plugEnabled) return;   // add-row: saved together on "+"
                          setSavingPlug(true);
                          try {
                            await saveTasmotaPlugMode(selected.device, val);
                          } finally {
                            setSavingPlug(false);
                          }
                        }}
                        disabled={savingPlug}
                      >
                        <SelectTrigger className="h-9 text-sm border-slate-300">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="refill" disabled={!hasWlSensor} title={!hasWlSensor ? 'Requires water-level sensor' : undefined}>
                            Refill
                          </SelectItem>
                          <SelectItem value="fertigate" disabled={!hasEcSensor} title={!hasEcSensor ? 'Requires EC sensor' : undefined}>
                            Fertigate
                          </SelectItem>
                          <SelectItem value="custom">Custom</SelectItem>
                        </SelectContent>
                      </Select>
                    );

                    // Rendered as a list (like selected.loraNodes) even though the schema
                    // (single device_management columns) caps it at one item today. If a
                    // future smart_plugs table lifts that cap, only the data source and the
                    // `plugs.length === 0` add-row gate below need to change — not this JSX.
                    const plugs = plugEnabled
                      ? [{ mode: plugMode, name: plugName, topic: plugTopic, host: plugHost }]
                      : [];

                    return (
                      <>
                        {plugs.length > 0 && !plugEditing && (
                          <div className="space-y-2">
                            {plugs.map((plug, idx) => (
                              // ── Configured — summary card, mirrors a LoRa node card ──
                              <div key={idx} className="p-3 bg-muted rounded-xl border border-border">
                                <div className="flex items-center justify-between">
                                  <div>
                                    <div className="font-medium text-sm">{plug.name || 'Plug'}</div>
                                    <div className="text-xs text-muted-foreground">
                                      {modeLabel} · <span className="font-mono">{plug.host || 'MQTT'}</span>
                                    </div>
                                  </div>
                                  <div className="flex items-center">
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="text-muted-foreground hover:text-foreground"
                                      onClick={() => setPlugEditing(true)}
                                    >
                                      <Pencil className="h-4 w-4" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="text-red-400 hover:text-red-600 hover:bg-red-50"
                                      onClick={handleRemovePlug}
                                    >
                                      <X className="h-4 w-4" />
                                    </Button>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {plugs.length === 0 && (
                          // ── Not configured — compact inline add-row, mirrors "Add LoRa Node" ──
                          <div className="pt-2 space-y-2">
                            <Label className="text-xs text-muted-foreground">Add Smart Plug</Label>
                            <div className="flex gap-2">
                              <div className="w-28 shrink-0">{modeSelect}</div>
                              <Input
                                placeholder={`${selected.device}_plug`}
                                value={plugTopic}
                                onChange={(e) => setPlugTopic(e.target.value)}
                                className="flex-1 h-9 text-sm font-mono border-slate-300"
                              />
                              <Button
                                size="sm"
                                onClick={handleAddPlug}
                                disabled={savingPlug || !plugTopic.trim()}
                                className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white"
                              >
                                {savingPlug ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                              </Button>
                            </div>
                          </div>
                        )}

                        {plugs.length > 0 && plugEditing && (
                          // ── Editing — one card holding the full field set ──
                          <div className="rounded-xl border border-border p-4 space-y-3">
                            <div className="flex items-center gap-3">
                              <Label className="text-sm font-medium w-24 shrink-0">Mode</Label>
                              <div className="flex-1">{modeSelect}</div>
                            </div>

                            {plugMode === 'custom' && (
                              <div className="flex items-center gap-3">
                                <Label className="text-sm font-medium w-24 shrink-0">Plug Name</Label>
                                <Input
                                  value={plugName}
                                  onChange={(e) => setPlugName(e.target.value)}
                                  onBlur={async () => {
                                    if (plugMode !== 'custom') return;
                                    await saveTasmotaPlugName(selected.device, plugName.trim() || null);
                                  }}
                                  placeholder="Plug"
                                  className="h-8 text-sm border-slate-300"
                                />
                              </div>
                            )}

                            <div className="flex items-center gap-3">
                              <Label className="text-sm font-medium w-24 shrink-0">MQTT Topic</Label>
                              <Input
                                value={plugTopic}
                                onChange={(e) => setPlugTopic(e.target.value)}
                                onBlur={async () => {
                                  await saveTasmotaPlugConfig(selected.device, true, plugTopic.trim() || null);
                                }}
                                className="h-8 text-sm border-slate-300 font-mono"
                              />
                            </div>

                            <div className="flex items-center gap-3">
                              <Label className="text-sm font-medium w-24 shrink-0">Plug IP</Label>
                              <Input
                                value={plugHost}
                                onChange={(e) => setPlugHost(e.target.value)}
                                onBlur={async () => {
                                  if (!isValidPlugHost(plugHost.trim())) return;
                                  const res = await saveTasmotaPlugHost(selected.device, plugHost.trim() || null);
                                  if (res.success) {
                                    const updated = await load(true);
                                    setSelected(updated.find((d) => d.device === selected.device) ?? null);
                                  }
                                }}
                                className={`h-8 text-sm font-mono ${isValidPlugHost(plugHost.trim()) ? 'border-slate-300' : 'border-red-500'}`}
                              />
                            </div>

                            <div className="flex justify-end pt-1">
                              <Button variant="ghost" size="sm" onClick={() => setPlugEditing(false)}>
                                Done
                              </Button>
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </section>

                {/* ── Danger Zone ── */}
                <section className="pt-4 border-t border-border">
                  <Button
                    className="w-full bg-red-600 hover:bg-red-700 text-white"
                    onClick={handleDeleteDevice} disabled={deletingDevice}>
                    {deletingDevice && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                    Delete Device
                  </Button>
                  <p className="text-xs text-muted-foreground text-center mt-2">
                    Removes device and revokes access for all users
                  </p>
                </section>

              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* ── Create Device Dialog ─────────────────────────────────────────────── */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md bg-card rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">Add Device</DialogTitle>
            <DialogDescription>Register a new device.</DialogDescription>
          </DialogHeader>
          <div className="space-y-5 pt-2">
            <div className="space-y-2">
              <Label>Device Name</Label>
              <Input placeholder="e.g. sf500_1078bc" value={createName} onChange={(e) => setCreateName(e.target.value)} />
              <p className="text-xs text-muted-foreground">Dashes are converted to underscores automatically</p>
            </div>
            <div className="space-y-2">
              <Label>MAC Address</Label>
              <Input placeholder="e.g. 34:EA:E7:F0:70:1C" value={createMac} onChange={(e) => setCreateMac(e.target.value)} />
              <p className="text-xs text-muted-foreground">From the device label or serial WIFIINFO output</p>
            </div>
            {createAssignedUser && (
              <div className="space-y-2">
                <Label>Grant access to user</Label>
                <div className="p-2.5 bg-muted rounded-lg border border-border">
                  <div className="text-sm font-medium">{createAssignedUser.name || '—'}</div>
                  <div className="text-xs text-muted-foreground">{createAssignedUser.email}</div>
                </div>
              </div>
            )}
            <div className="flex gap-3 pt-2">
              <Button variant="outline" className="flex-1 border-slate-300" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={handleCreate} disabled={creating}>
                {creating && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                Create Device
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

    </div>
  );
};

export default AdminDevicePanel;
