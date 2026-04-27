import React, { useEffect, useState, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { Plus, Trash2, RefreshCw, Loader2, Search, X, Monitor } from 'lucide-react';

interface DeviceRow {
  id: number;
  device: string;
  mac: string;
  site_name: string | null;
  location: string | null;
}

interface SensorRow {
  id: number;
  device: string;
  sensor_id: string;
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
  lastSeen: string | null;
  isOnline: boolean;
}

const SENSOR_TYPES = [
  { value: 'r',    label: 'Relay (r)',        min: 0,  max: 2,  fixed: false },
  { value: 'ec',   label: 'EC (ec)',           min: 3,  max: 5,  fixed: false },
  { value: 'ph',   label: 'pH (ph)',           min: 6,  max: 8,  fixed: false },
  { value: 'wl',   label: 'Water Level (wl)', min: 13, max: 15, fixed: false },
  { value: 'amb',  label: 'Ambient (amb)',     min: 20, max: 22, fixed: false },
  { value: 'rain', label: 'Rain Sensor (rain)',min: 30, max: 30, fixed: true  },
];

function formatSensorId(type: string, num: string): string {
  const n = parseInt(num, 10);
  if (isNaN(n) || n < 0) return '';
  return `${type}_${String(n).padStart(2, '0')}`;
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
  const [loading, setLoading] = useState(true);
  const [devices, setDevices] = useState<DeviceWithMeta[]>([]);
  const [allUsers, setAllUsers] = useState<UserRow[]>([]);
  const [search, setSearch] = useState('');

  // Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selected, setSelected] = useState<DeviceWithMeta | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [savingUser, setSavingUser] = useState(false);
  const [sensorType, setSensorType] = useState('wl');
  const [sensorNum, setSensorNum] = useState('');
  const [addingSensor, setAddingSensor] = useState(false);
  const [deletingDevice, setDeletingDevice] = useState(false);

  // Create dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createMac, setCreateMac] = useState('');
  const [createUserSearch, setCreateUserSearch] = useState('');
  const [createAssignedUser, setCreateAssignedUser] = useState<UserRow | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => { load(); }, []);

  const load = async () => {
    setLoading(true);
    try {
      const [devRes, sensorRes, userRes] = await Promise.all([
        supabase.from('device_management').select('id, device, mac, site_name, location, updated_at').order('device'),
        supabase.from('sensor_config').select('id, device, sensor_id').order('sensor_id'),
        supabase.from('user_profiles').select('user_id, name, email, device').order('name'),
      ]);

      const devs: DeviceRow[] = devRes.data || [];
      const sensors: SensorRow[] = sensorRes.data || [];
      const users: UserRow[] = (userRes.data || []).map((u: any) => ({
        ...u,
        device: Array.isArray(u.device) ? u.device : [],
      }));

      let lastSeenMap: Record<string, string> = {};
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
        // Use sensor last seen, falling back to device_management.updated_at (firmware heartbeat every 30s)
        const lastSeen = lastSeenMap[d.device] || (d as any).updated_at || null;
        const isOnline = lastSeen ? now - new Date(lastSeen).getTime() < ONLINE_MS : false;
        const assignedUsers = users.filter((u) => u.device.includes(d.device));
        const devSensors = sensors.filter((s) => s.device === d.device);
        return { ...d, sensors: devSensors, assignedUsers, lastSeen, isOnline };
      });

      setDevices(merged);
      setAllUsers(users);
    } catch {
      toast({ title: 'Failed to load devices', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const filteredDevices = useMemo(() => {
    if (!search.trim()) return devices;
    const q = search.toLowerCase();
    return devices.filter((d) =>
      d.device.toLowerCase().includes(q) ||
      (d.site_name || '').toLowerCase().includes(q) ||
      d.assignedUsers.some(
        (u) => u.name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q)
      )
    );
  }, [devices, search]);

  // Users not yet assigned to the selected device
  const unassignedUsersForDrawer = useMemo(() => {
    if (!selected) return [];
    const assignedIds = new Set(selected.assignedUsers.map((u) => u.user_id));
    const pool = userSearch.trim()
      ? allUsers.filter((u) => u.name?.toLowerCase().includes(userSearch.toLowerCase()) || u.email?.toLowerCase().includes(userSearch.toLowerCase()))
      : allUsers;
    return pool.filter((u) => !assignedIds.has(u.user_id));
  }, [allUsers, selected, userSearch]);

  const filteredUsersForCreate = useMemo(() => {
    if (!createUserSearch.trim()) return allUsers;
    const q = createUserSearch.toLowerCase();
    return allUsers.filter((u) => u.name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q));
  }, [allUsers, createUserSearch]);

  const onlineCount = devices.filter((d) => d.isOnline).length;

  // ── Create Device ──────────────────────────────────────────────────────────
  const handleCreate = async () => {
    if (!createName.trim()) { toast({ title: 'Device name is required', variant: 'destructive' }); return; }
    if (!createMac.trim()) { toast({ title: 'MAC address is required', variant: 'destructive' }); return; }
    setCreating(true);
    try {
      const { data: newDevice, error: devErr } = await supabase
        .from('device_management')
        .insert({ device: createName.trim().toLowerCase(), mac: createMac.trim() })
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
      setCreateName(''); setCreateMac(''); setCreateAssignedUser(null); setCreateUserSearch('');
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
      const { error } = await supabase.from('sensor_config').insert({ device: selected.device, sensor_id: newId });
      if (error) throw error;
      toast({ title: 'Sensor added', description: newId });
      setSensorNum('');
      await load();
      setSelected((prev) =>
        prev ? { ...prev, sensors: [...prev.sensors, { id: Date.now(), device: prev.device, sensor_id: newId }] } : null
      );
    } catch (err: any) {
      toast({ title: 'Add sensor failed', description: err.message, variant: 'destructive' });
    } finally {
      setAddingSensor(false);
    }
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

  const openDrawer = (device: DeviceWithMeta) => {
    setSelected(device);
    setUserSearch('');
    setSensorType('wl');
    setSensorNum('');
    setDrawerOpen(true);
  };

  return (
    <div className="space-y-6">

      {/* Summary stats */}
      <div className="grid grid-cols-3 gap-4">
        {[
          { label: 'Total Devices', value: devices.length, color: 'text-foreground' },
          { label: 'Online', value: onlineCount, color: 'text-emerald-600' },
          { label: 'Offline', value: devices.length - onlineCount, color: 'text-red-500' },
        ].map((stat) => (
          <div key={stat.label} className="bg-muted/60 rounded-xl p-4 text-center border border-border">
            <div className={`text-2xl font-bold ${stat.color}`}>{stat.value}</div>
            <div className="text-xs text-muted-foreground font-medium mt-0.5">{stat.label}</div>
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search devices or users…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Button variant="outline" size="icon" onClick={load} title="Refresh">
          <RefreshCw className="h-4 w-4" />
        </Button>
        <Button onClick={() => setCreateOpen(true)} className="gap-2">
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
              <TableHead className="font-semibold">Status</TableHead>
              <TableHead className="font-semibold">Last Seen</TableHead>
              <TableHead className="w-20" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2" />
                  Loading devices…
                </TableCell>
              </TableRow>
            ) : filteredDevices.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">No devices found</TableCell>
              </TableRow>
            ) : (
              filteredDevices.map((d) => (
                <TableRow key={d.id} className="cursor-pointer hover:bg-muted/40 transition-colors" onClick={() => openDrawer(d)}>
                  <TableCell>
                    <div className="font-semibold text-foreground">{d.device.replace(/_/g, '-').toUpperCase()}</div>
                    {d.site_name && <div className="text-xs text-muted-foreground">{d.site_name}</div>}
                  </TableCell>
                  <TableCell>
                    {d.assignedUsers.length === 0 ? (
                      <span className="text-xs text-muted-foreground italic">Unassigned</span>
                    ) : (
                      <div className="space-y-0.5">
                        {d.assignedUsers.map((u) => (
                          <div key={u.user_id} className="text-sm">{u.name || u.email}</div>
                        ))}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {d.sensors.length === 0 ? (
                        <span className="text-xs text-muted-foreground italic">None</span>
                      ) : (
                        d.sensors.map((s) => (
                          <Badge key={s.id} variant="secondary" className="text-xs font-mono">{s.sensor_id}</Badge>
                        ))
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <div className={`w-2 h-2 rounded-full ${d.isOnline ? 'bg-emerald-500' : 'bg-red-400'}`} />
                      <span className={`text-sm font-medium ${d.isOnline ? 'text-emerald-600' : 'text-red-500'}`}>
                        {d.isOnline ? 'Online' : 'Offline'}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {d.lastSeen ? timeAgo(d.lastSeen) : '—'}
                  </TableCell>
                  <TableCell>
                    <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground"
                      onClick={(e) => { e.stopPropagation(); openDrawer(d); }}>
                      Edit
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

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
                  <h3 className="text-sm font-semibold text-foreground uppercase tracking-wide">
                    User Access
                    {selected.assignedUsers.length > 0 && (
                      <span className="ml-2 text-xs font-normal text-muted-foreground normal-case">
                        ({selected.assignedUsers.length} {selected.assignedUsers.length === 1 ? 'user' : 'users'})
                      </span>
                    )}
                  </h3>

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
                        className="pl-8 h-9 text-sm"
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
                </section>

                {/* ── Sensors ── */}
                <section className="space-y-3">
                  <h3 className="text-sm font-semibold text-foreground uppercase tracking-wide">Sensors</h3>

                  {selected.sensors.length === 0 ? (
                    <p className="text-sm text-muted-foreground italic">No sensors configured</p>
                  ) : (
                    <div className="space-y-2">
                      {selected.sensors.map((s) => (
                        <div key={s.id} className="flex items-center justify-between px-3 py-2.5 bg-muted rounded-lg border border-border">
                          <div className="flex items-center gap-2.5">
                            <Badge variant="secondary" className="font-mono text-xs">{s.sensor_id}</Badge>
                            <span className="text-sm text-muted-foreground">
                              {SENSOR_TYPES.find((t) => s.sensor_id.startsWith(t.value + '_'))?.label.split(' (')[0] ?? 'Unknown'}
                            </span>
                          </div>
                          <Button variant="ghost" size="icon" className="h-7 w-7 text-red-400 hover:text-red-600 hover:bg-red-50"
                            onClick={() => handleDeleteSensor(s)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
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
                              <SelectTrigger className="w-48 h-9 text-sm"><SelectValue /></SelectTrigger>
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
                              className="w-20 h-9 text-sm"
                              onKeyDown={(e) => e.key === 'Enter' && handleAddSensor()}
                            />
                            <Button size="sm" onClick={handleAddSensor} disabled={addingSensor || (!typeDef.fixed && !sensorNum)} className="h-9">
                              {addingSensor ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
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
                </section>

                {/* ── Danger Zone ── */}
                <section className="pt-4 border-t border-border">
                  <Button variant="outline"
                    className="w-full border-red-200 text-red-600 hover:bg-red-50 hover:border-red-300"
                    onClick={handleDeleteDevice} disabled={deletingDevice}>
                    {deletingDevice ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Trash2 className="h-4 w-4 mr-2" />}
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
          </DialogHeader>
          <div className="space-y-5 pt-2">
            <div className="space-y-2">
              <Label>Device Name</Label>
              <Input placeholder="e.g. sf500_1078bc" value={createName} onChange={(e) => setCreateName(e.target.value)} />
              <p className="text-xs text-muted-foreground">Lowercase with underscores (e.g. sf500_1078bc)</p>
            </div>
            <div className="space-y-2">
              <Label>MAC Address</Label>
              <Input placeholder="e.g. 10:78:bc:00:00:00" value={createMac} onChange={(e) => setCreateMac(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Grant access to user <span className="text-muted-foreground font-normal">(optional)</span></Label>
              {createAssignedUser ? (
                <div className="flex items-center justify-between p-2.5 bg-muted rounded-lg border border-border">
                  <div>
                    <div className="text-sm font-medium">{createAssignedUser.name || '—'}</div>
                    <div className="text-xs text-muted-foreground">{createAssignedUser.email}</div>
                  </div>
                  <Button variant="ghost" size="icon" className="h-7 w-7"
                    onClick={() => { setCreateAssignedUser(null); setCreateUserSearch(''); }}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input placeholder="Search by name or email…" value={createUserSearch}
                      onChange={(e) => setCreateUserSearch(e.target.value)} className="pl-8" />
                  </div>
                  {createUserSearch.trim() && (
                    <div className="border border-border rounded-lg overflow-hidden max-h-36 overflow-y-auto">
                      {filteredUsersForCreate.length === 0 ? (
                        <div className="p-3 text-sm text-muted-foreground text-center">No users found</div>
                      ) : (
                        filteredUsersForCreate.map((u) => (
                          <button key={u.user_id} type="button"
                            onClick={() => { setCreateAssignedUser(u); setCreateUserSearch(''); }}
                            className="w-full text-left px-3 py-2.5 hover:bg-muted transition-colors border-b border-border last:border-0">
                            <div className="text-sm font-medium">{u.name || '—'}</div>
                            <div className="text-xs text-muted-foreground">{u.email}</div>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="flex gap-3 pt-2">
              <Button variant="outline" className="flex-1" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button className="flex-1" onClick={handleCreate} disabled={creating}>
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
