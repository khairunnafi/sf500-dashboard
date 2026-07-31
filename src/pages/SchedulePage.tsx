import React, { useEffect, useState, useCallback } from 'react';
import { useSelectedDevice } from '@/hooks/useSelectedDevice';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, PauseCircle, PlayCircle, Trash2, MoreVertical, Edit2 } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { fetchSchedules, RelaySchedule, toggleScheduleEnabled, deleteSchedule, createSchedule, getDeviceAutoDosingConfig, getDeviceMixingPump, getTasmotaPlugConfig, logActivity } from '@/lib/supabase';
import { ToastAction } from '@/components/ui/toast';
import ScheduleManager from '@/components/Schedule';

interface ExtendedSchedule extends RelaySchedule {
  name: string;
  relay: string;
  enabled: boolean;
}

// Helper function to format day array for display
const formatDayDisplay = (dayArray: string[] | null | undefined): string => {
  if (!dayArray || dayArray.length === 0) {
    return '—';
  }

  const FULL_WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
  const WEEKENDS = ['sat', 'sun'];

  // Check if all 7 days
  if (dayArray.length === 7 && FULL_WEEK.every(d => dayArray.includes(d))) {
    return 'Daily';
  }

  // Check if weekdays only
  if (dayArray.length === 5 && WEEKDAYS.every(d => dayArray.includes(d))) {
    return 'Weekdays';
  }

  // Check if weekends only
  if (dayArray.length === 2 && WEEKENDS.every(d => dayArray.includes(d))) {
    return 'Weekends';
  }

  // Custom selection - format as "Mon, Tue, Wed"
  const dayLabels: Record<string, string> = {
    'mon': 'Mon',
    'tue': 'Tue',
    'wed': 'Wed',
    'thu': 'Thu',
    'fri': 'Fri',
    'sat': 'Sat',
    'sun': 'Sun'
  };

  // Sort days according to week order
  const sortedDays = dayArray
    .filter(d => FULL_WEEK.includes(d))
    .sort((a, b) => FULL_WEEK.indexOf(a) - FULL_WEEK.indexOf(b))
    .map(d => dayLabels[d] || d);

  return sortedDays.join(', ');
};

const ITEMS_PER_PAGE = 6;

const SchedulePage: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();

  const [schedules, setSchedules] = useState<ExtendedSchedule[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const selectedDeviceId = useSelectedDevice();
  const [page, setPage] = useState(1);
  const [scheduleToEdit, setScheduleToEdit] = useState<RelaySchedule | null>(null);

  // Auto-dosing and mixing pump state for the selected device
  const [autoDosingEnabled, setAutoDosingEnabled] = useState(false);
  const [mixingPumpEnabled, setMixingPumpEnabled] = useState(false);
  const [tasmotaPlugEnabled, setTasmotaPlugEnabled] = useState(false);
  const [tasmotaPlugMode, setTasmotaPlugMode] = useState<'refill' | 'fertigate' | 'custom'>('custom');
  const [tasmotaPlugName, setTasmotaPlugName] = useState<string | null>(null);

  const [relayNames, setRelayNames] = useState<Record<string, string>>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.RELAY_NAMES);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return {
          '1': parsed['1'] || 'Dosing',
          '2': parsed['2'] || 'Mixing',
          '3': parsed['3'] || 'Plug',
        };
      } catch {
        return { '1': 'Dosing', '2': 'Mixing', '3': 'Plug' };
      }
    }
    return { '1': 'Dosing', '2': 'Mixing', '3': 'Plug' };
  });

  const loadRelayNames = () => {
    const saved = localStorage.getItem(STORAGE_KEYS.RELAY_NAMES);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setRelayNames({
          '1': parsed['1'] || 'Dosing',
          '2': parsed['2'] || 'Mixing',
          '3': parsed['3'] || 'Plug',
        });
      } catch {
        // ignore
      }
    }
  };

  const loadSchedules = useCallback(async (deviceFilter?: string | null) => {
    if (!deviceFilter) {
      setSchedules([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const data = await fetchSchedules(deviceFilter);
    const mapped: ExtendedSchedule[] = data.map((schedule) => ({
      ...schedule,
      name: schedule.schedule_name,
      relay: schedule.relay_id,
      enabled: schedule.status,
    }));
    setSchedules(mapped);
    setPage(1);
    setIsLoading(false);
  }, []);

  // Load auto-dosing and mixing pump config for the selected device
  const loadDeviceConfig = useCallback(async (deviceName?: string | null) => {
    if (!deviceName) {
      setAutoDosingEnabled(false);
      setMixingPumpEnabled(false);
      return;
    }

    try {
      const [autoResult, mixingResult, plugResult] = await Promise.all([
        getDeviceAutoDosingConfig(deviceName),
        getDeviceMixingPump(deviceName),
        getTasmotaPlugConfig(deviceName),
      ]);

      if (autoResult.success && autoResult.auto_dosing !== undefined) {
        setAutoDosingEnabled(autoResult.auto_dosing);
      } else {
        setAutoDosingEnabled(false);
      }

      if (mixingResult.success && mixingResult.mixing_pump !== undefined) {
        setMixingPumpEnabled(mixingResult.mixing_pump);
      } else {
        setMixingPumpEnabled(false);
      }

      if (plugResult.success) {
        setTasmotaPlugEnabled(plugResult.tasmota_plug_enabled ?? false);
        setTasmotaPlugMode(plugResult.tasmota_plug_mode ?? 'custom');
        setTasmotaPlugName(plugResult.tasmota_plug_name ?? null);
      }
    } catch (err) {
      console.error('Error loading device auto-dosing / mixing config:', err);
      setAutoDosingEnabled(false);
      setMixingPumpEnabled(false);
    }
  }, []);

  useEffect(() => {
    loadRelayNames();
    loadSchedules(selectedDeviceId);
    loadDeviceConfig(selectedDeviceId);
  }, [selectedDeviceId, loadSchedules, loadDeviceConfig]);

  useEffect(() => {
    if (selectedDeviceId) {
      loadSchedules(selectedDeviceId);
      loadDeviceConfig(selectedDeviceId);
    }
  }, [selectedDeviceId, loadSchedules, loadDeviceConfig]);

  const formatTime = (schedule: ExtendedSchedule) => {
    const date = new Date();
    date.setHours(schedule.hour || 0);
    date.setMinutes(schedule.minute || 0);
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  };

  const plugLabel = tasmotaPlugMode === 'refill'
    ? 'Refill'
    : tasmotaPlugMode === 'fertigate'
      ? 'Fertigate'
      : (tasmotaPlugName || relayNames['3'] || 'Plug');

  const resolvedRelayNames = { ...relayNames, '3': plugLabel };

  const totalPages = Math.max(1, Math.ceil(schedules.length / ITEMS_PER_PAGE));

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const paginatedSchedules = schedules.slice(
    (page - 1) * ITEMS_PER_PAGE,
    page * ITEMS_PER_PAGE
  );

  const handleToggleSchedule = async (schedule: ExtendedSchedule) => {
    const nextEnabled = !schedule.enabled;
    const success = await toggleScheduleEnabled(schedule.id, nextEnabled);
    if (success) {
      toast({
        title: `Schedule ${nextEnabled ? 'Activated' : 'Deactivated'}`,
        description: `${schedule.name} is now ${nextEnabled ? 'active' : 'inactive'}.`,
      });
      logActivity({ device: selectedDeviceId, category: 'schedule', action: `Schedule "${schedule.name}" ${nextEnabled ? 'activated' : 'deactivated'}`, detail: { id: schedule.id } });
      await loadSchedules(selectedDeviceId);
    } else {
      toast({
        title: 'Update failed',
        description: 'Unable to update schedule status.',
        variant: 'destructive',
      });
    }
  };

  const handleDeleteSchedule = async (schedule: ExtendedSchedule) => {
    const confirmDelete = window.confirm(`Delete ${schedule.name}?`);
    if (!confirmDelete) return;

    // Capture full schedule data before deletion for undo
    const snapshot: RelaySchedule = {
      id: schedule.id,
      schedule_name: schedule.schedule_name,
      device: schedule.device,
      relay_id: schedule.relay_id,
      hour: schedule.hour,
      minute: schedule.minute,
      duration: schedule.duration,
      interval: schedule.interval,
      repeat: schedule.repeat,
      day: schedule.day,
      status: schedule.status,
    };

    const success = await deleteSchedule(schedule.id);
    if (success) {
      logActivity({ device: selectedDeviceId, category: 'schedule', action: `Schedule "${schedule.name}" deleted`, detail: { id: schedule.id } });
      await loadSchedules(selectedDeviceId);
      toast({
        title: 'Schedule deleted',
        description: `${schedule.name} has been removed.`,
        action: (
          <ToastAction
            altText="Undo delete"
            onClick={async () => {
              const restored = await createSchedule({
                schedule_name: snapshot.schedule_name,
                device: snapshot.device,
                relay_id: snapshot.relay_id,
                hour: snapshot.hour,
                minute: snapshot.minute,
                duration: snapshot.duration,
                interval: snapshot.interval ?? undefined,
                repeat: snapshot.repeat ?? undefined,
                day: snapshot.day ?? undefined,
                status: snapshot.status,
              });
              if (restored) {
                await loadSchedules(selectedDeviceId);
                toast({ title: 'Schedule restored', description: `${snapshot.schedule_name} has been restored.` });
              } else {
                toast({ title: 'Restore failed', description: 'Could not restore the schedule.', variant: 'destructive' });
              }
            }}
          >
            Undo
          </ToastAction>
        ),
      });
    } else {
      toast({
        title: 'Delete failed',
        description: 'Unable to delete schedule.',
        variant: 'destructive',
      });
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 to-slate-200 py-10 px-4">
      <div className="max-w-4xl mx-auto space-y-8">
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="text-sm text-foreground hover:text-primary transition-colors underline-offset-4 hover:underline inline-flex items-center gap-2"
            >
              ← Back
            </button>
          </div>
          <div className="text-center">
            <h1 className="text-4xl font-bold text-foreground">Schedule</h1>
            <p className="text-sm text-muted-foreground mt-2">Create and manage automated relay schedules.</p>
          </div>
        </div>

        <Card className="shadow-md border border-slate-200 rounded-xl bg-white/90 backdrop-blur">
          <CardHeader className="flex items-center justify-between">
            <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3">
              Active Schedules
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="h-8 w-8 rounded-full bg-white text-foreground border-slate-200 hover:bg-emerald-600 hover:text-white transition-colors text-lg"
                onClick={() => setIsDialogOpen(true)}
                title="Add schedule"
                aria-label="Add schedule"
              >
                +
              </Button>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {!selectedDeviceId ? (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center text-muted-foreground">
                Select or register a device to manage schedules.
              </div>
            ) : isLoading ? (
              // Skeleton — mirrors real schedule card: name · detail line · badge + 3-dot menu
              <div className="grid gap-4 md:grid-cols-2">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="relative p-2.5 rounded-2xl border border-slate-200 bg-white flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <div className="space-y-1.5 pl-1.5 flex-1">
                        <Skeleton className="h-4 w-36" />              {/* schedule name */}
                        <Skeleton className="h-3 w-48 max-w-full" />   {/* time · relay · duration · days */}
                      </div>
                      <div className="flex items-center gap-2 shrink-0 ml-2">
                        <Skeleton className="h-5 w-14 rounded-full" /> {/* Active / Inactive badge */}
                        <Skeleton className="h-7 w-7 rounded-md" />    {/* 3-dot menu */}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : schedules.length === 0 ? (
              <div className="text-center py-10 text-muted-foreground">
                No schedules created yet.
              </div>
            ) : (
              <>
              <div className="grid gap-4 md:grid-cols-2">
                {paginatedSchedules.map((schedule) => (
                  <div
                    key={schedule.id}
                    className="relative p-2.5 rounded-2xl border border-slate-200 bg-white flex flex-col gap-2 hover:shadow-sm transition-shadow"
                  >
                    <div className="flex items-center justify-between">
                      <div className="space-y-1 pl-1.5 flex-1">
                        <p className="font-semibold text-foreground text-sm">
                          {schedule.name || 'Untitled Schedule'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatTime(schedule)}, {' '}
                          {resolvedRelayNames[schedule.relay.replace(/\D/g, '').replace(/^0+/, '') || ''] ||
                            schedule.relay}
                          , {schedule.duration}s, {formatDayDisplay(schedule.day)}
                        </p>
                      </div>
                      
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={schedule.enabled ? 'default' : 'outline'}
                          className={`${schedule.enabled ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
                        >
                          {schedule.enabled ? 'Active' : 'Inactive'}
                        </Badge>
                        
                        {/* 3-dot menu */}
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex items-center justify-center text-slate-500 hover:text-slate-800 transition-colors"
                              aria-label="More actions"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-40">
                            <DropdownMenuItem
                              onClick={() => handleToggleSchedule(schedule)}
                              className="cursor-pointer"
                            >
                              {schedule.enabled ? (
                                <>
                                  <PauseCircle className="h-3 w-3 mr-2" />
                                  Pause
                                </>
                              ) : (
                                <>
                                  <PlayCircle className="h-3 w-3 mr-2" />
                                  Resume
                                </>
                              )}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => {
                                setScheduleToEdit(schedule);
                                setIsDialogOpen(true);
                              }}
                              className="cursor-pointer"
                            >
                              <Edit2 className="h-3 w-3 mr-2" />
                              Edit
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => handleDeleteSchedule(schedule)}
                              className="cursor-pointer text-rose-600 focus:text-rose-600"
                            >
                              <Trash2 className="h-3 w-3 mr-2" />
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {schedules.length > ITEMS_PER_PAGE && (
                <div className="flex justify-between items-center mt-4 text-sm text-muted-foreground">
                  <span>
                    Page {page} of {totalPages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={page === 1}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={page === totalPages}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
      <ScheduleManager
        open={isDialogOpen}
        onOpenChange={(open) => {
          setIsDialogOpen(open);
          if (!open) {
            setScheduleToEdit(null);
          }
        }}
        onScheduleCreated={() => {
          if (selectedDeviceId) loadSchedules(selectedDeviceId);
          setScheduleToEdit(null);
        }}
        deviceId={selectedDeviceId}
        scheduleToEdit={scheduleToEdit}
        autoDosingEnabled={autoDosingEnabled}
        mixingPumpEnabled={mixingPumpEnabled}
        tasmotaPlugEnabled={tasmotaPlugEnabled}
        tasmotaPlugMode={tasmotaPlugMode}
        tasmotaPlugName={tasmotaPlugName}
      />
    </div>
  );
};

export default SchedulePage;

