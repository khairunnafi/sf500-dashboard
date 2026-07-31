import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Calendar } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { logActivity, fetchSchedules, createSchedule, updateSchedule, RelaySchedule } from '@/lib/supabase';
import { scheduleFormSchema } from '@/lib/schemas';

interface Schedule {
  id: number;
  name: string;
  hour: string;
  minute: string;
  relay: string;
  state: 'on' | 'off';
  duration: number;
  enabled: boolean;
  interval?: 'hourly' | 'daily';
  repeat?: number;
}

interface ScheduleManagerProps {
  onScheduleExecute?: (relay: string, state: boolean, duration?: number) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onScheduleCreated?: () => void;
  deviceId?: string | null;
  scheduleToEdit?: RelaySchedule | null;
  autoDosingEnabled?: boolean;
  mixingPumpEnabled?: boolean;
  tasmotaPlugEnabled?: boolean;
  tasmotaPlugMode?: 'refill' | 'fertigate' | 'custom';
  tasmotaPlugName?: string | null;
}

const ScheduleManager: React.FC<ScheduleManagerProps> = ({
  onScheduleExecute,
  open: controlledOpen,
  onOpenChange,
  onScheduleCreated,
  deviceId,
  scheduleToEdit,
  autoDosingEnabled = false,
  mixingPumpEnabled = false,
  tasmotaPlugEnabled = false,
  tasmotaPlugMode = 'custom',
  tasmotaPlugName = null,
}) => {
  const normalizeRelayId = (relayId: string) => {
    const match = relayId?.match(/\d+/);
    if (match) {
      const numeric = parseInt(match[0], 10);
      return `relay${numeric}`;
    }
    return relayId;
  };

  const formatRelayIdForSave = (relayValue: string) => {
    const match = relayValue.match(/\d+/);
    const numeric = match ? parseInt(match[0], 10) : 1;
    return `relay${numeric.toString().padStart(2, '0')}`;
  };

  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setIsOpen = onOpenChange || setInternalOpen;
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const { toast } = useToast();


  // Form state
  const [scheduleName, setScheduleName] = useState('');
  const [hour, setHour] = useState('08');
  const [minute, setMinute] = useState('00');
  const [selectedRelay, setSelectedRelay] = useState('relay1');

  // Reset selectedRelay if it becomes unavailable
  useEffect(() => {
    if (autoDosingEnabled && selectedRelay === 'relay1') {
      if (!mixingPumpEnabled) setSelectedRelay('relay2');
      else if (tasmotaPlugEnabled) setSelectedRelay('relay3');
    } else if (mixingPumpEnabled && selectedRelay === 'relay2') {
      if (!autoDosingEnabled) setSelectedRelay('relay1');
      else if (tasmotaPlugEnabled) setSelectedRelay('relay3');
    }
  }, [autoDosingEnabled, mixingPumpEnabled, tasmotaPlugEnabled, selectedRelay]);
  const [duration, setDuration] = useState(20);
  const [durationStr, setDurationStr] = useState('20');
  const [day, setDay] = useState<'Daily' | 'Weekdays' | 'Weekends' | 'Custom'>('Daily');
  const [customDays, setCustomDays] = useState<string[]>([]); // Used when day === 'Custom'

  // Load relay names from localStorage (same as manual control card) - only relays 1 & 3
  const [relayNames, setRelayNames] = useState<{ [key: string]: string }>(() => {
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

  // Update relay names when localStorage changes or dialog opens
  useEffect(() => {
    const updateRelayNames = () => {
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
          // Ignore parse errors
        }
      }
    };
    
    // Check on mount
    updateRelayNames();
    
    // Check when dialog opens
    if (isOpen) {
      updateRelayNames();
    }
    
    // Listen for storage events (cross-tab updates)
    window.addEventListener('storage', updateRelayNames);
    return () => window.removeEventListener('storage', updateRelayNames);
  }, [isOpen]);

  const plugLabel = tasmotaPlugMode === 'refill'
    ? 'Refill'
    : tasmotaPlugMode === 'fertigate'
      ? 'Fertigate'
      : (tasmotaPlugName || relayNames['3'] || 'Plug');

  const availableRelays = useMemo(() => {
    const relays: { value: string; label: string }[] = [];

    if (!autoDosingEnabled) {
      relays.push({ value: 'relay1', label: relayNames['1'] || 'Relay 1' });
    }
    if (!mixingPumpEnabled) {
      relays.push({ value: 'relay2', label: relayNames['2'] || 'Relay 2' });
    }
    if (tasmotaPlugEnabled) {
      relays.push({ value: 'relay3', label: plugLabel });
    }

    return relays;
  }, [relayNames, autoDosingEnabled, mixingPumpEnabled, tasmotaPlugEnabled, plugLabel]);

  // Load schedules from Supabase
  const loadSchedules = useCallback(async (targetDevice?: string | null) => {
    const data = await fetchSchedules(targetDevice);
    setSchedules(data.map(s => ({
      id: s.id,
      name: s.schedule_name,
      hour: s.hour.toString().padStart(2, '0'),
      minute: s.minute.toString().padStart(2, '0'),
      relay: normalizeRelayId(s.relay_id),
      state: s.status ? 'on' : 'off',
      duration: s.duration,
      enabled: s.status,
      interval: (s.interval === 'hourly' || s.interval === 'daily') ? s.interval : undefined,
      repeat: typeof s.repeat === 'number' ? s.repeat : undefined
    })));
  }, []);

  useEffect(() => {
    loadSchedules(deviceId);
  }, [deviceId, loadSchedules]);

  // Populate form when editing a schedule
  useEffect(() => {
    if (scheduleToEdit && isOpen) {
      setScheduleName(scheduleToEdit.schedule_name || '');
      setHour(scheduleToEdit.hour?.toString().padStart(2, '0') || '08');
      setMinute(scheduleToEdit.minute?.toString().padStart(2, '0') || '00');
      setSelectedRelay(normalizeRelayId(scheduleToEdit.relay_id || 'relay1'));
      setDuration(scheduleToEdit.duration || 20);
      setDurationStr(String(scheduleToEdit.duration || 20));
      
      // Determine day selection from day array
      const dayArray = scheduleToEdit.day || [];
      const FULL_WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
      const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
      const WEEKENDS = ['sat', 'sun'];
      
      if (dayArray.length === 7 && FULL_WEEK.every(d => dayArray.includes(d))) {
        setDay('Daily');
        setCustomDays([]);
      } else if (dayArray.length === 5 && WEEKDAYS.every(d => dayArray.includes(d))) {
        setDay('Weekdays');
        setCustomDays([]);
      } else if (dayArray.length === 2 && WEEKENDS.every(d => dayArray.includes(d))) {
        setDay('Weekends');
        setCustomDays([]);
      } else {
        setDay('Custom');
        setCustomDays(dayArray.filter(d => FULL_WEEK.includes(d)));
      }
    } else if (!scheduleToEdit && isOpen) {
      // Reset form when creating new schedule
      setScheduleName('');
      setHour('08');
      setMinute('00');
      // Set default relay based on availability
      if (!autoDosingEnabled) {
        setSelectedRelay('relay1'); // Relay 1 available
      } else if (!mixingPumpEnabled) {
        setSelectedRelay('relay2'); // Only Relay 2 available
      } else {
        // Both unavailable - set to relay1 but it won't be in dropdown
        setSelectedRelay('relay1');
      }
      setDuration(20);
      setDurationStr('20');
      setDay('Daily');
      setCustomDays([]);
    }
  }, [scheduleToEdit, isOpen, autoDosingEnabled, mixingPumpEnabled]);

  // Check schedules every second. checkSchedules is re-created every render
  // (it closes over `schedules`, `toast`, etc.), so it's kept in a ref rather
  // than the effect's own deps — otherwise the interval would be torn down
  // and restarted on every render (e.g. from live MQTT updates elsewhere on
  // the page) and could be starved before ever reaching 1000ms.
  const checkSchedulesRef = useRef(checkSchedules);
  checkSchedulesRef.current = checkSchedules;

  useEffect(() => {
    const interval = setInterval(() => {
      checkSchedulesRef.current();
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  function checkSchedules() {
    const now = new Date();
    const currentHour = now.getHours();
    const currentMinute = now.getMinutes();
    const currentSecond = now.getSeconds();

    schedules.forEach(schedule => {
      if (!schedule.enabled) return;

      const scheduleHour = parseInt(schedule.hour);
      const scheduleMinute = parseInt(schedule.minute);

      // Check if it's time to execute (within the same second)
      if (currentHour === scheduleHour && 
          currentMinute === scheduleMinute && 
          currentSecond === 0) {
        
        executeSchedule(schedule);
      }
    });
  }

  const executeSchedule = (schedule: Schedule) => {
    toast({
      title: "Schedule Triggered",
      description: `${schedule.name} - ${schedule.relay.toUpperCase()} turning ${schedule.state.toUpperCase()}`,
    });

    // Cross-tab deduplication: keyed by device + schedule id + hour + minute + date
    // so only one tab triggers per scheduled fire, even if multiple tabs are open.
    try {
      const now = new Date();
      const marker = `${now.toDateString()}_${schedule.hour}_${schedule.minute}`;
      const key = `${STORAGE_KEYS.SCHEDULE_EXEC_PREFIX}${deviceId}_${schedule.id}_${marker}`;
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, String(Date.now()));
    } catch {
      // ignore storage errors
    }

    if (onScheduleExecute) {
      onScheduleExecute(schedule.relay, schedule.state === 'on', schedule.state === 'on' ? schedule.duration : undefined);
    }

    // If state is ON with duration, schedule auto-off
    if (schedule.state === 'on' && schedule.duration > 0 && onScheduleExecute) {
      setTimeout(() => {
        toast({
          title: "Schedule Auto-Off",
          description: `${schedule.relay.toUpperCase()} turned OFF after ${schedule.duration}s`,
        });
        onScheduleExecute(schedule.relay, false);
      }, schedule.duration * 1000);
    }
  };

  const handleSaveSchedule = async () => {
    const validation = scheduleFormSchema.safeParse({ duration, day, customDays });
    if (!validation.success) {
      toast({
        title: 'Validation Error',
        description: validation.error.issues[0]?.message ?? 'Invalid input',
        variant: 'destructive',
      });
      return;
    }

    const FULL_WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
    const WEEKENDS = ['sat', 'sun'];

    let dayArray: string[] = [];

    if (day === 'Daily') {
      dayArray = FULL_WEEK;
    } else if (day === 'Weekdays') {
      dayArray = WEEKDAYS;
    } else if (day === 'Weekends') {
      dayArray = WEEKENDS;
    } else if (day === 'Custom') {
      dayArray = FULL_WEEK.filter(d => customDays.includes(d));
    }

    // Auto-generate schedule name if empty (only for new schedules)
    let finalScheduleName = scheduleName.trim();
    if (!finalScheduleName && !scheduleToEdit) {
      // Find the highest schedule number and increment
      const scheduleNumbers = schedules
        .map(s => {
          const match = s.name.match(/^Schedule_(\d+)$/);
          return match ? parseInt(match[1]) : 0;
        })
        .filter(n => n > 0);
      
      const nextNumber = scheduleNumbers.length > 0 
        ? Math.max(...scheduleNumbers) + 1 
        : 1;
      
      finalScheduleName = `Schedule_${nextNumber.toString().padStart(2, '0')}`;
    }

    const resolvedDeviceId = deviceId ?? localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME) ?? 'sf500_9ad3ec';

    if (!resolvedDeviceId) {
      toast({
        title: 'No device',
        description: 'Please select or register a device before creating schedules.',
        variant: 'destructive'
      });
      return;
    }

    // Map day selection to day array
    // Day array is stored in the new "day" column (dow[])
    const scheduleData = {
      schedule_name: finalScheduleName || scheduleToEdit?.schedule_name || 'Untitled Schedule',
      device: resolvedDeviceId,
      hour: parseInt(hour),
      minute: parseInt(minute),
      relay_id: formatRelayIdForSave(selectedRelay),
      duration: duration,
      day: dayArray, // Store the actual days selected
      status: scheduleToEdit?.status ?? true,
    };

    // Update or create schedule
    let result;
    if (scheduleToEdit) {
      result = await updateSchedule(scheduleToEdit.id, scheduleData);
    } else {
      result = await createSchedule(scheduleData);
    }

    if (result) {
      toast({
        title: scheduleToEdit ? "Schedule Updated" : "Schedule Created",
        description: `${finalScheduleName || scheduleToEdit?.schedule_name} will run at ${hour}:${minute}`,
      });
      
      if (scheduleToEdit) {
        logActivity({ device: resolvedDeviceId, category: 'schedule', action: `Schedule "${finalScheduleName || scheduleToEdit.schedule_name}" updated`, detail: { hour, minute, relay: selectedRelay } });
      } else {
        logActivity({ device: resolvedDeviceId, category: 'schedule', action: `Schedule "${finalScheduleName}" created`, detail: { hour, minute, relay: selectedRelay } });
      }

      // Reload schedules from database
      await loadSchedules(deviceId);
      onScheduleCreated?.();

      // Reset form
      setScheduleName('');
      setHour('08');
      setMinute('00');
      setSelectedRelay('relay1');
      setDuration(20);
      setDurationStr('20');
      setDay('Daily');
      setCustomDays([]);

      // Close dialog
      setIsOpen(false);
    } else {
      toast({
        title: "Error",
        description: `Failed to ${scheduleToEdit ? 'update' : 'create'} schedule. Please try again.`,
        variant: "destructive"
      });
    }
  };


  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      {controlledOpen === undefined && (
        <DialogTrigger asChild>
          <button className="w-full text-left p-3 rounded-lg hover:bg-teal-50 transition-colors flex items-center">
            <Calendar className="h-5 w-5 mr-3 text-slate-600" />
            <span className="font-medium text-slate-700">Schedule</span>
          </button>
        </DialogTrigger>
      )}

      <DialogContent
        className="sm:max-w-4xl bg-white rounded-2xl max-h-[90vh] overflow-y-auto font-sans [&_button[aria-label='Close']]:hidden"
        style={{ fontFamily: "'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" }}
      >
        <DialogDescription className="sr-only">
          {scheduleToEdit ? 'Edit an automated relay schedule.' : 'Create a new automated relay schedule.'}
        </DialogDescription>

        {/* Create/Edit Schedule Form */}
        <div className="space-y-4 p-4 bg-slate-50 rounded-xl border border-slate-200">
          <DialogTitle className="font-bold text-lg text-slate-800">
            {scheduleToEdit ? 'Edit Schedule' : 'Create New Schedule'}
          </DialogTitle>

          {/* Schedule Name */}
          <div>
            <Label htmlFor="schedule-name">Schedule Name</Label>
            <Input
              id="schedule-name"
              type="text"
              value={scheduleName}
              onChange={(e) => setScheduleName(e.target.value)}
              className="mt-1 bg-white border-slate-300"
              placeholder="Schedule_01"
            />
          </div>

          {/* Time Selection */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="hour">Hour * <span className="text-xs text-muted-foreground font-normal">(0–23)</span></Label>
              <Input
                id="hour"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                placeholder="08"
                value={hour}
                onChange={(e) => {
                  const val = e.target.value.replace(/[^0-9]/g, '').slice(0, 2);
                  setHour(val);
                }}
                onBlur={() => {
                  const num = parseInt(hour, 10);
                  const clamped = Number.isNaN(num) ? 8 : Math.min(23, Math.max(0, num));
                  setHour(clamped.toString().padStart(2, '0'));
                }}
                className="mt-1 bg-white border-slate-300"
              />
            </div>

            <div>
              <Label htmlFor="minute">Minute * <span className="text-xs text-muted-foreground font-normal">(0–59)</span></Label>
              <Input
                id="minute"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                placeholder="00"
                value={minute}
                onChange={(e) => {
                  const val = e.target.value.replace(/[^0-9]/g, '').slice(0, 2);
                  setMinute(val);
                }}
                onBlur={() => {
                  const num = parseInt(minute, 10);
                  const clamped = Number.isNaN(num) ? 0 : Math.min(59, Math.max(0, num));
                  setMinute(clamped.toString().padStart(2, '0'));
                }}
                className="mt-1 bg-white border-slate-300"
              />
            </div>
          </div>

          {/* Relay & Duration Selection */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="relay">Relay *</Label>
              <Select
                key={`relay-select-${autoDosingEnabled}-${mixingPumpEnabled}`}
                value={selectedRelay}
                onValueChange={setSelectedRelay}
              >
                <SelectTrigger id="relay" className="mt-1 bg-white border-slate-300">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {availableRelays.map((relay) => (
                    <SelectItem key={relay.value} value={relay.value}>
                      {relay.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label htmlFor="duration">Duration (seconds) *</Label>
              <Input
                id="duration"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={durationStr}
                onChange={(e) => {
                  const val = e.target.value.replace(/[^0-9]/g, '');
                  setDurationStr(val);
                  const num = parseInt(val, 10);
                  if (!Number.isNaN(num)) {
                    setDuration(Math.min(900, Math.max(1, num)));
                  }
                }}
                onBlur={() => {
                  const num = parseInt(durationStr, 10);
                  const clamped = Number.isNaN(num) || num < 1 ? 1 : Math.min(900, num);
                  setDurationStr(String(clamped));
                  setDuration(clamped);
                }}
                className="mt-1 bg-white border-slate-300"
                required
              />
            </div>
          </div>

          {/* Day Selection */}
          <div className="space-y-3">
            <div>
              <Label htmlFor="day">Day *</Label>
              <Select
                value={day}
                onValueChange={(value) => setDay(value as 'Daily' | 'Weekdays' | 'Weekends' | 'Custom')}
              >
                <SelectTrigger id="day" className="mt-1 bg-white border-slate-300">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Daily">Daily</SelectItem>
                  <SelectItem value="Weekdays">Weekdays</SelectItem>
                  <SelectItem value="Weekends">Weekends</SelectItem>
                  <SelectItem value="Custom">Custom</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Custom Day Toggles */}
            {day === 'Custom' && (
              <div>
                <p className="text-sm text-slate-600 mb-2 text-center">
                  Choose which day...
                </p>
                <div className="flex gap-2 mt-2 justify-center">
                  {[
                    { code: 'mon', label: 'M' },
                    { code: 'tue', label: 'T' },
                    { code: 'wed', label: 'W' },
                    { code: 'thu', label: 'T' },
                    { code: 'fri', label: 'F' },
                    { code: 'sat', label: 'S' },
                    { code: 'sun', label: 'S' },
                  ].map((d) => {
                    const isSelected = customDays.includes(d.code);
                    return (
                      <button
                        key={d.code}
                        type="button"
                        onClick={() => {
                          setCustomDays((prev) =>
                            prev.includes(d.code)
                              ? prev.filter((code) => code !== d.code)
                              : [...prev, d.code]
                          );
                        }}
                        className={`w-8 h-8 rounded-full border text-xs font-semibold flex items-center justify-center transition-colors ${
                          isSelected
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                        }`}
                        aria-pressed={isSelected}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Live schedule summary */}
          {(() => {
            const displayName = scheduleName.trim() || (scheduleToEdit?.schedule_name ?? 'This schedule');
            const relayLabel = selectedRelay.replace(/\D/g, '') === '3'
              ? plugLabel
              : (relayNames[selectedRelay.replace(/\D/g, '')] ?? selectedRelay);
            const h = Math.min(23, Math.max(0, parseInt(hour, 10) || 0));
            const timeStr = `${h % 12 || 12}:${minute.padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
            const dur = parseInt(durationStr, 10) || duration;
            const durDisplay = dur < 60
              ? `${dur}s`
              : dur % 60 === 0
                ? `${dur / 60}m`
                : `${Math.floor(dur / 60)}m ${dur % 60}s`;
            const DAY_LABELS: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
            const dayText = day === 'Daily' ? 'every day'
              : day === 'Weekdays' ? 'on weekdays'
              : day === 'Weekends' ? 'on weekends'
              : customDays.length > 0 ? `on ${customDays.map(d => DAY_LABELS[d] ?? d).join(', ')}`
              : 'on selected days';
            return (
              <p className="text-sm text-slate-500 leading-relaxed text-center italic">
                "<span className="font-semibold text-slate-700 not-italic">{displayName}</span>{' '}
                will run{' '}
                <span className="font-semibold text-slate-700 not-italic">{relayLabel}</span>{' '}
                for <span className="font-semibold text-slate-700 not-italic">{durDisplay}</span>{' '}
                at <span className="font-semibold text-slate-700 not-italic">{timeStr}</span>{' '}
                {dayText}"
              </p>
            );
          })()}

          <div className="grid grid-cols-2 gap-3 pt-2">
            <Button
              variant="outline"
              onClick={() => setIsOpen(false)}
              className="w-full border-slate-300 bg-white"
            >
              Cancel
            </Button>
            <Button onClick={handleSaveSchedule} className="w-full bg-emerald-600 hover:bg-emerald-700 text-white">
              {scheduleToEdit ? 'Update Schedule' : 'Save Schedule'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ScheduleManager;
