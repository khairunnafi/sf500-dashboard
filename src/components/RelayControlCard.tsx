import React, { useState, useEffect, useRef, useCallback } from 'react';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Power, Sliders, Activity, Droplets, Play, Pause, Square } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { logActivity } from '@/lib/supabase';
import { getDeviceDosingTime, saveDeviceDosingTime, getDeviceMixingPump, saveDeviceMixingPump, getDeviceSmartDosing, saveDeviceSmartDosing, getDeviceMinWlDosing, saveDeviceMinWlDosing, disableSchedulesByRelay, supabase } from '@/lib/supabase';
import mqtt from 'mqtt';
import AutoDosingTimeline, { PRE_MIX_MS, POST_MIX_MS, type CycleTimes } from '@/components/AutoDosingTimeline';

interface RelayState {
  relay1_input: boolean;
  relay2_input: boolean;
  relay1_output: boolean;
  relay2_output: boolean;
  relay3_output: boolean;
  synced: boolean;
}

interface RelayControlCardProps {
  deviceMAC: string | null;
  deviceName: string | null;
  tasmotaPlugEnabled?: boolean;
  tasmotaPlugTopic?: string | null;
  tasmotaPlugMode?: 'refill' | 'fertigate' | 'custom';
  tasmotaPlugName?: string | null;
  tasmotaPlugHost?: string | null;   // DB intent: non-empty => controller drives the plug over HTTP
  plugStatusFromController?: { transport: 'mqtt' | 'http'; online: boolean | null; power: boolean } | null;
  ecValue?: number | null;
  ecTarget?: number;
  autoDosingEnabled?: boolean;
  onAutoDosingChange?: (enabled: boolean) => void;
  autoDosingInfo?: {
    state: string;
    samples: number;
    avg: number;
    doses_today: number;
    last_dose?: string;
  } | null;
  tankHeightMm?: number;
  currentWlMm?: number | null;
}

import { MQTT_BROKER, MQTT_CREDENTIALS } from '@/lib/mqtt-config';
import { deriveDeviceSuffix } from '@/lib/device-utils';

const RelayControlCard: React.FC<RelayControlCardProps> = ({ deviceMAC, deviceName, tasmotaPlugEnabled = false, tasmotaPlugTopic = null, tasmotaPlugMode = 'custom', tasmotaPlugName = null, tasmotaPlugHost = null, plugStatusFromController = null, ecValue = null, ecTarget, autoDosingEnabled: propAutoDosingEnabled, onAutoDosingChange, autoDosingInfo, tankHeightMm = 0, currentWlMm = null }) => {
  const [mqttClient, setMqttClient] = useState<any>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [relayState, setRelayState] = useState<RelayState>({
    relay1_input: false,
    relay2_input: false,
    relay1_output: false,
    relay2_output: false,
    relay3_output: false,
    synced: true
  });
  
  // Timer-based Control state
  const [fertigationDuration, setFertigationDuration] = useState('3');
  const [selectedRelay, setSelectedRelay] = useState('1');
  // The device runs every relay timer; the dashboard never switches a relay off
  // on its own clock. Pause is the one exception: the device has no pause, so a
  // paused timer is an OFF relay plus the time left, held here until Resume.
  // resumedAt: set when Resume is pressed, so the countdown keeps moving while
  // the command makes its round trip instead of freezing then jumping.
  // pausing: set while the Pause command is in flight (relay still on).
  const [paused, setPaused] = useState<{ relay: string; remainingMs: number; resumedAt?: number; pausing?: boolean } | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [dosingTime, setDosingTime] = useState<number>(30); // Default to 30s
  const [isLoadingDosingTime, setIsLoadingDosingTime] = useState(false);
  const [isMixingPumpEnabled, setIsMixingPumpEnabled] = useState(false);
  const [isSmartDosingEnabled, setIsSmartDosingEnabled] = useState(false);
  const [minWlPercent, setMinWlPercent] = useState<number>(20); // Default to 20%
  const dialogOriginalValues = useRef<{ dosingTime: number; mixingPump: boolean; smartDosing: boolean; minWlPercent: number } | null>(null);

  // Tasmota plug status: null = unknown, true = online, false = offline
  const [plugOnline, setPlugOnline] = useState<boolean | null>(null);
  const plugAvailable = tasmotaPlugEnabled && !!tasmotaPlugTopic;
  const plugTopicRef = useRef<string | null>(null);
  plugTopicRef.current = plugAvailable ? tasmotaPlugTopic : null;

  // Which transport the plug is actually on. The controller's reported value wins
  // (version-skew guard: DB may say http but old firmware ignores it and stays MQTT);
  // fall back to the DB intent (a plug address set => http).
  const effectiveTransport: 'mqtt' | 'http' =
    plugStatusFromController?.transport ?? (tasmotaPlugHost ? 'http' : 'mqtt');
  // In http mode plug liveness comes from the controller's payload, not the plug's LWT.
  const effectivePlugOnline: boolean | null =
    effectiveTransport === 'http' ? (plugStatusFromController?.online ?? null) : plugOnline;

  // Per-relay end timestamps for auto-dosing timer display
  const [r1EndMs, setR1EndMs] = useState<number | null>(null);
  const [r2EndMs, setR2EndMs] = useState<number | null>(null);
  const [r3EndMs, setR3EndMs] = useState<number | null>(null);
  // Timer start times (firmware >= 1.3.2 sends st1/st2/st3; older firmware doesn't).
  const [r1StartMs, setR1StartMs] = useState<number | null>(null);
  // Paused timers as reported by the device (pr1/pr2/pr3, firmware >= 1.3.2):
  // relay -> ms left. Lets a reload or another tab show the pause.
  const [devicePaused, setDevicePaused] = useState<Record<string, number>>({});
  const [devicePauseAware, setDevicePauseAware] = useState(false);
  // The pause this tab acts on: its own (in flight or old firmware), else the device's.
  const devicePausedRelay = (['1', '2', '3'] as const).find(r => devicePaused[r] != null);
  const effPaused: { relay: string; remainingMs: number; resumedAt?: number; pausing?: boolean } | null =
    paused ?? (devicePausedRelay ? { relay: devicePausedRelay, remainingMs: devicePaused[devicePausedRelay] } : null);
  const [r3StartMs, setR3StartMs] = useState<number | null>(null);
  const [, setAutoTick] = useState(0);
  // Plug ring progress = 1 - remaining / total, where total is the timer's full
  // planned length. It survives Pause/Resume (the device reports a resumed timer
  // as a new, shorter one) and resets when a new, longer timer starts.
  const plugPause = effPaused?.relay === '3' ? effPaused : null;
  const plugRemainingMs = plugPause
    ? Math.max(0, plugPause.remainingMs - (plugPause.resumedAt ? Date.now() - plugPause.resumedAt : 0))
    : relayState.relay3_output && r3EndMs ? Math.max(0, r3EndMs - Date.now()) : null;
  const plugTotalRef = useRef<number | null>(null);
  if (plugRemainingMs == null) plugTotalRef.current = null;
  else if (plugTotalRef.current == null || plugRemainingMs > plugTotalRef.current + 2000) {
    // Firmware >= 1.3.2 reports the start; older firmware: count from first sight.
    plugTotalRef.current = !plugPause && r3StartMs != null && r3EndMs != null ? r3EndMs - r3StartMs : plugRemainingMs;
  }

  // Auto-dosing phase tracking. The payload says which phase is running but not
  // when it started, so note when each phase was first seen. `observed` is false
  // for the phase already running when the page loaded (its start is unknown).
  const autoPhase = autoDosingInfo?.state ?? null;
  const phaseSeenRef = useRef<{ device: string | null; state: string | null; at: number; observed: boolean }>({ device: null, state: null, at: 0, observed: false });
  if (phaseSeenRef.current.device !== deviceName || phaseSeenRef.current.state !== autoPhase) {
    const sameDevice = phaseSeenRef.current.device === deviceName;
    phaseSeenRef.current = { device: deviceName, state: autoPhase, at: Date.now(), observed: sameDevice && phaseSeenRef.current.state !== null };
  }
  // Dose start/end carried across phases so post-mix and cooldown can be timed.
  const doseTimesRef = useRef<{ device: string | null; doseStart: number | null; doseEnd: number | null }>({ device: null, doseStart: null, doseEnd: null });
  if (doseTimesRef.current.device !== deviceName) doseTimesRef.current = { device: deviceName, doseStart: null, doseEnd: null };
  const resuming = !!paused?.resumedAt;
  const autoTicking = resuming || autoPhase === 'startup_wait' || autoPhase === 'pre_mix' || autoPhase === 'dosing'
    || autoPhase === 'post_mix' || autoPhase === 'cooldown';

  // 1-second tick while a relay timer or a timed auto-dosing phase is running
  useEffect(() => {
    if (!autoTicking && !r1EndMs && !r2EndMs && !r3EndMs) return;
    const id = setInterval(() => {
      const now = Date.now();
      if (!autoTicking && (!r1EndMs || r1EndMs - now <= 500) && (!r2EndMs || r2EndMs - now <= 500) && (!r3EndMs || r3EndMs - now <= 500)) {
        clearInterval(id);
        return;
      }
      setAutoTick(t => t + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [autoTicking, r1EndMs, r2EndMs, r3EndMs]);

  
  // Relay names state - load from localStorage or use defaults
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
  
  // Get relay display name
  const getRelayName = (relayNum: string) => {
    return relayNames[relayNum] || `Relay ${relayNum}`;
  };
  
  // Temporary state for editing relay names in dialog
  const [editRelayNames, setEditRelayNames] = useState<{ [key: string]: string }>(relayNames);
  const [isAutoDosingEnabled, setIsAutoDosingEnabled] = useState(propAutoDosingEnabled ?? false);
  const [showManualDuringCycle, setShowManualDuringCycle] = useState(false);
  // Each new dosing cycle opens on the cycle view.
  useEffect(() => {
    if (autoPhase !== 'pre_mix' && autoPhase !== 'dosing' && autoPhase !== 'post_mix') setShowManualDuringCycle(false);
  }, [autoPhase]);

  // Update local state when prop changes (e.g., device change or refresh)
  useEffect(() => {
    if (propAutoDosingEnabled !== undefined) {
      setIsAutoDosingEnabled(propAutoDosingEnabled);
    }
  }, [propAutoDosingEnabled]);

  // Reset selectedRelay if it becomes unavailable
  useEffect(() => {
    if (isAutoDosingEnabled && isMixingPumpEnabled && (selectedRelay === '1' || selectedRelay === '2')) {
      // Both R1 and R2 taken — switch to plug if available, otherwise stay put
      if (plugAvailable) setSelectedRelay('3');
    } else if (isAutoDosingEnabled && selectedRelay === '1' && !isMixingPumpEnabled) {
      setSelectedRelay('2');
    } else if (isMixingPumpEnabled && selectedRelay === '2' && !isAutoDosingEnabled) {
      setSelectedRelay('1');
    }
  }, [isAutoDosingEnabled, isMixingPumpEnabled, plugAvailable, selectedRelay]);

  // Handle schedule disabling when auto-dosing or mixing pump changes
  useEffect(() => {
    if (!deviceName) return;

    const handleScheduleDisabling = async () => {
      if (isAutoDosingEnabled) {
        // Auto-dosing on: disable Relay 1 schedules
        await disableSchedulesByRelay(deviceName, 'relay01');
      }
      if (isMixingPumpEnabled) {
        // Mixing pump on: disable Relay 2 schedules
        await disableSchedulesByRelay(deviceName, 'relay02');
      }
    };

    handleScheduleDisabling();
  }, [deviceName, isAutoDosingEnabled, isMixingPumpEnabled]);

  const loadDosingTime = useCallback(async (): Promise<number | undefined> => {
    if (!deviceName) return;
    setIsLoadingDosingTime(true);
    try {
      const result = await getDeviceDosingTime(deviceName);
      if (result.success && result.dosing_time !== undefined) {
        setDosingTime(result.dosing_time);
        return result.dosing_time;
      }
    } catch (error) {
      console.error('Error loading dosing time:', error);
    } finally {
      setIsLoadingDosingTime(false);
    }
  }, [deviceName]);

  const loadMixingPump = useCallback(async (): Promise<boolean | undefined> => {
    if (!deviceName) return;
    try {
      const result = await getDeviceMixingPump(deviceName);
      if (result.success && result.mixing_pump !== undefined) {
        setIsMixingPumpEnabled(result.mixing_pump);
        return result.mixing_pump;
      }
    } catch (error) {
      console.error('Error loading mixing pump:', error);
    }
  }, [deviceName]);

  const loadSmartDosing = useCallback(async (): Promise<boolean | undefined> => {
    if (!deviceName) return;
    try {
      const result = await getDeviceSmartDosing(deviceName);
      if (result.success && result.smart_dosing !== undefined) {
        setIsSmartDosingEnabled(result.smart_dosing);
        return result.smart_dosing;
      }
    } catch (error) {
      console.error('Error loading smart dosing:', error);
    }
  }, [deviceName]);

  const loadMinWlDosing = useCallback(async (): Promise<number | undefined> => {
    if (!deviceName) return;
    try {
      const result = await getDeviceMinWlDosing(deviceName);
      if (result.success && result.min_wl_dosing !== undefined) {
        // Convert stored mm back to nearest % option using tankHeightMm
        const storedMm = result.min_wl_dosing;
        if (storedMm === 0 || tankHeightMm === 0) {
          setMinWlPercent(20);
        } else {
          const pct = Math.round((storedMm / tankHeightMm) * 100);
          // Snap to nearest valid option: 10, 15, 20, 25, 30
          const options = [10, 15, 20, 25, 30];
          const nearest = options.reduce((a, b) => Math.abs(b - pct) < Math.abs(a - pct) ? b : a);
          setMinWlPercent(nearest);
        }
        return storedMm;
      }
    } catch (error) {
      console.error('Error loading min WL dosing:', error);
    }
  }, [deviceName, tankHeightMm]);

  // Load dosing_time, mixing_pump, smart_dosing, and min_wl_dosing when device changes
  useEffect(() => {
    if (deviceName) {
      loadDosingTime();
      loadMixingPump();
      loadSmartDosing();
      loadMinWlDosing();
    }
  }, [deviceName, loadDosingTime, loadMixingPump, loadSmartDosing, loadMinWlDosing]);

  const handleSaveDosingTime = async () => {
    if (!deviceName) {
      toast({
        title: "Error",
        description: "No device selected",
        variant: "destructive"
      });
      return;
    }

    setIsLoadingDosingTime(true);
    try {
      const result = await saveDeviceDosingTime(deviceName, dosingTime);
      if (result.success) {
        toast({
          title: "Dosing Time Saved",
          description: `Dosing time set to ${dosingTime}s`,
        });
        logActivity({ device: deviceName, category: 'config', action: `Dosing time set to ${dosingTime}s`, detail: { dosing_time: dosingTime } });
      } else {
        toast({
          title: "Error",
          description: result.error || "Failed to save dosing time",
          variant: "destructive"
        });
      }
    } catch (error) {
      console.error('Error saving dosing time:', error);
      toast({
        title: "Error",
        description: "Failed to save dosing time. Please try again.",
        variant: "destructive"
      });
    } finally {
      setIsLoadingDosingTime(false);
    }
  };

  const { toast } = useToast();

  // Reset all relay tracking state when device changes to prevent cross-device bleed
  useEffect(() => {
    setRelayState({
      relay1_input: false,
      relay2_input: false,
      relay1_output: false,
      relay2_output: false,
      relay3_output: false,
      synced: true
    });
    setPaused(null);
    setR1EndMs(null);
    setR2EndMs(null);
    setR3EndMs(null);
    setR1StartMs(null);
    setR3StartMs(null);
    setDevicePaused({});
    setDevicePauseAware(false);
    setSelectedRelay('1');
  }, [deviceName]);

  // Connect to MQTT broker
  useEffect(() => {
    // Derive MAC suffix from device name
    const macSuffix = deriveDeviceSuffix(deviceName);
    if (!macSuffix) {
      return;
    }

    const MQTT_TOPIC_RELAY_UPDATE = `sf500/${macSuffix}/relay_update`;
    const MQTT_TOPIC_RELAY_STATUS = `sf500/${macSuffix}/relay_status`;
    
    const client = mqtt.connect(MQTT_BROKER, {
      clientId: `relay_control_${Math.random().toString(16).slice(2, 8)}`,
      clean: true,
      reconnectPeriod: 5000,
      ...MQTT_CREDENTIALS,
    });

    client.on('connect', () => {
      setIsConnected(true);
      
      // Subscribe to relay status updates
      client.subscribe(MQTT_TOPIC_RELAY_STATUS, (err) => {
        if (err) {
          console.error('❌ Failed to subscribe to relay status:', err);
        }
      });
    });

    client.on('message', (topic, message) => {
      // Tasmota plug LWT and power state
      const currentPlugTopic = plugTopicRef.current;
      if (currentPlugTopic) {
        if (topic === `tele/${currentPlugTopic}/LWT`) {
          setPlugOnline(message.toString().trim() === 'Online');
          return;
        }
        if (topic === `stat/${currentPlugTopic}/POWER`) {
          const isOn = message.toString().trim() === 'ON';
          setRelayState(prev => ({ ...prev, relay3_output: isOn }));
          return;
        }
      }

      if (topic === MQTT_TOPIC_RELAY_STATUS) {
        try {
          const data = JSON.parse(message.toString());

          if (data.r3_reason === 'refill_complete') {
            toast({ title: 'Refill stopped', description: 'Water level reached 95% — tank is full.' });
          }

          if (data.et1) {
            const ms = new Date(data.et1).getTime();
            setR1EndMs(prev => prev === ms ? prev : ms);
          } else if (data.r1 === 0) setR1EndMs(null);

          if (data.et2) {
            const ms = new Date(data.et2).getTime();
            setR2EndMs(prev => prev === ms ? prev : ms);
          } else if (data.r2 === 0) setR2EndMs(null);

          if (data.et3) {
            const ms = new Date(data.et3).getTime();
            setR3EndMs(prev => prev === ms ? prev : ms);
          } else if (data.r3 === 0) setR3EndMs(null);

          const st1 = data.st1 ? new Date(data.st1).getTime() : null;
          const st3 = data.st3 ? new Date(data.st3).getTime() : null;
          setR1StartMs(prev => prev === st1 ? prev : st1);
          setR3StartMs(prev => prev === st3 ? prev : st3);

          const pausedNow: Record<string, number> = {};
          (['1', '2', '3'] as const).forEach(r => {
            const sec = data[`pr${r}`];
            if (typeof sec === 'number' && sec > 0) pausedNow[r] = sec * 1000;
          });
          setDevicePaused(prev => JSON.stringify(prev) === JSON.stringify(pausedNow) ? prev : pausedNow);
          // Firmware that knows st*/pr* also keeps pauses itself.
          if (data.st1 || data.st2 || data.st3 || data.pr1 || data.pr2 || data.pr3) setDevicePauseAware(true);

          setRelayState((prevState) => ({
            relay1_input: data.r1 !== undefined ? data.r1 === 1 : prevState.relay1_input,
            relay2_input: data.r2 !== undefined ? data.r2 === 1 : prevState.relay2_input,
            relay1_output: data.r1 !== undefined ? data.r1 === 1 : prevState.relay1_output,
            relay2_output: data.r2 !== undefined ? data.r2 === 1 : prevState.relay2_output,
            relay3_output: data.r3 !== undefined ? data.r3 === 1 : prevState.relay3_output,
            synced: true,
          }));
        } catch (error) {
          console.error('❌ Failed to parse relay status:', error);
        }
      }
    });

    client.on('error', (error) => {
      console.error('❌ MQTT Error:', error);
      setIsConnected(false);
    });

    client.on('close', () => {
      setIsConnected(false);
    });

    setMqttClient(client);

    return () => {
      if (client) {
        client.end();
      }
    };
  }, [deviceName, toast]);

  // Subscribe to Tasmota plug LWT + POWER topics when enabled (MQTT transport only —
  // in http mode the plug isn't on the broker; liveness comes from the controller payload).
  useEffect(() => {
    if (!mqttClient || !isConnected || !tasmotaPlugEnabled || !tasmotaPlugTopic || effectiveTransport === 'http') {
      setPlugOnline(null);
      return;
    }
    const lwtTopic = `tele/${tasmotaPlugTopic}/LWT`;
    const powerTopic = `stat/${tasmotaPlugTopic}/POWER`;
    mqttClient.subscribe(lwtTopic);
    mqttClient.subscribe(powerTopic);
    return () => {
      if (mqttClient.disconnecting) return;
      mqttClient.unsubscribe(lwtTopic);
      mqttClient.unsubscribe(powerTopic);
    };
  }, [mqttClient, isConnected, tasmotaPlugEnabled, tasmotaPlugTopic, effectiveTransport]);

  // Poll relay status from database every 3 seconds to catch external changes
  // Single initial fetch from DB on device change — MQTT is the real-time source of truth
  // after that; continuous polling was redundant and caused race conditions.
  useEffect(() => {
    if (!deviceName) return;

    const loadInitialRelayStatus = async () => {
      try {
        const { data, error } = await supabase
          .from('relay_metrics')
          .select('relay_id, status, updated_at')
          .eq('device', deviceName)
          .order('updated_at', { ascending: false })
          .limit(50);

        if (error || !data || data.length === 0) return;

        const latestStatus = new Map<string, boolean>();
        data.forEach((row) => {
          const relayId = row.relay_id || '';
          const relayMatch = relayId.match(/(\d+)/);
          if (!relayMatch) return;
          const relayNum = relayMatch[1].replace(/^0+/, '') || relayMatch[1];
          const relayKey = `r${relayNum}`;
          if ((relayNum === '1' || relayNum === '2' || relayNum === '3') && !latestStatus.has(relayKey)) {
            latestStatus.set(relayKey, row.status === 1);
          }
        });

        setRelayState((prevState) => {
          const r1Status = latestStatus.get('r1') ?? prevState.relay1_output;
          const r2Status = latestStatus.get('r2') ?? prevState.relay2_output;
          const r3Status = latestStatus.get('r3') ?? prevState.relay3_output;
          if (r1Status === prevState.relay1_output && r2Status === prevState.relay2_output && r3Status === prevState.relay3_output) return prevState;
          return { relay1_input: r1Status, relay2_input: r2Status, relay1_output: r1Status, relay2_output: r2Status, relay3_output: r3Status, synced: true };
        });
      } catch (err) {
        console.error('❌ Error loading initial relay status:', err);
      }
    };

    loadInitialRelayStatus();
  }, [deviceName]);

  // Older builds cached timer state in localStorage; clear any leftover entry.
  useEffect(() => {
    if (!deviceName) return;
    try {
      localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
    } catch {
      // storage unavailable: nothing to clear
    }
  }, [deviceName]);

  // Device keeps pauses (firmware >= 1.3.2): once it stops reporting this relay as
  // paused (resumed or stopped from another tab), drop this tab's copy.
  useEffect(() => {
    if (devicePauseAware && paused && !paused.pausing && !paused.resumedAt && devicePaused[paused.relay] == null) setPaused(null);
  }, [devicePauseAware, paused, devicePaused]);

  // A paused relay that comes back on (Resume, a schedule, another tab) is no longer paused.
  useEffect(() => {
    if (!paused || paused.pausing) return;
    const on = paused.relay === '1' ? relayState.relay1_output
      : paused.relay === '2' ? relayState.relay2_output : relayState.relay3_output;
    if (on) setPaused(null);
  }, [paused, relayState.relay1_output, relayState.relay2_output, relayState.relay3_output]);

  // Publish relay command in JSON format: {"r1": 1, "t": 30} or {"r1": 0}
  // duration is in seconds, only included when turning relay ON
  // Returns a promise that resolves when command is acknowledged
  const publishRelayCommand = async (
    relayNum: number, 
    state: boolean, 
    durationSeconds?: number,
    verifyAck: boolean = true,
    extra?: Record<string, string>
  ): Promise<boolean> => {
    const macSuffix = deriveDeviceSuffix(deviceName);
    if (!mqttClient || !isConnected || !macSuffix) {
      toast({
        title: "Not Connected",
        description: "MQTT connection not established or no device selected",
        variant: "destructive"
      });
      return false;
    }

    const MQTT_TOPIC_RELAY_UPDATE = `sf500/${macSuffix}/relay_update`;
    const MQTT_TOPIC_RELAY_STATUS = `sf500/${macSuffix}/relay_status`;
    const relayKey = `r${relayNum}`;
    
    // Check current relay status before sending command (if turning ON)
    if (state && verifyAck) {
      const currentRelayKey = `relay${relayNum}_output` as keyof RelayState;
      const currentState = relayState[currentRelayKey];
      
      if (currentState) {
        console.log(`⚠️ Relay ${relayNum} is already ON. Current state:`, relayState);
        // Still send command to ensure it's set correctly
      }
    }
    
    // Build command object
    // extra: e.g. { pause: 'r3' }. Firmware >= 1.3.2 acts on it; older firmware
    // ignores it and just applies the plain rN/t fields sent alongside.
    const commandObj: any = { ...extra, [relayKey]: state ? 1 : 0 };
    
    // Include duration (in seconds) when turning relay ON
    if (state && durationSeconds !== undefined && durationSeconds > 0) {
      commandObj.t = durationSeconds;
    }
    
    const command = JSON.stringify(commandObj);

    return new Promise((resolve) => {
      // Set up one-time listener for relay status acknowledgment
      let ackTimeout: NodeJS.Timeout | null = null;
      let statusListener: ((topic: string, message: Buffer) => void) | null = null;

      if (verifyAck && mqttClient) {
        statusListener = (topic: string, message: Buffer) => {
          if (topic === MQTT_TOPIC_RELAY_STATUS) {
            try {
              const data = JSON.parse(message.toString());
              const relayStatus = data[relayKey];
              
              // Check if relay status matches expected state
              const expectedStatus = state ? 1 : 0;
              if (relayStatus === expectedStatus) {
                console.log(`✅ Relay ${relayNum} acknowledged: ${state ? 'ON' : 'OFF'}`);
                
                // Clean up
                if (ackTimeout) clearTimeout(ackTimeout);
                if (statusListener && mqttClient) {
                  mqttClient.removeListener('message', statusListener);
                }
                resolve(true);
              }
            } catch (error) {
              console.error('❌ Failed to parse relay status acknowledgment:', error);
            }
          }
        };

        // Listen for status update
        mqttClient.on('message', statusListener);

        // Wait up to 5 seconds for ACK — MQTT round-trip through broker can exceed 1-2s
        ackTimeout = setTimeout(() => {
          console.warn(`⚠️ No acknowledgment received for relay ${relayNum} within 5 seconds`);
          if (statusListener && mqttClient) {
            mqttClient.removeListener('message', statusListener);
          }
          resolve(false);
        }, 5000);
      }

      // Publish the command
      mqttClient.publish(MQTT_TOPIC_RELAY_UPDATE, command, { qos: 0 }, (err: any) => {
        if (err) {
          console.error('❌ Failed to publish relay command:', err);
          toast({
            title: "Command Failed",
            description: `Failed to send relay command`,
            variant: "destructive"
          });
          
          // Clean up
          if (ackTimeout) clearTimeout(ackTimeout);
          if (statusListener && mqttClient) {
            mqttClient.removeListener('message', statusListener);
          }
          resolve(false);
        } else {
          console.log(`📤 Relay command sent: ${relayKey} = ${state ? 1 : 0}${durationSeconds ? `, duration: ${durationSeconds}s` : ''}`);
          
          // If not verifying ack, resolve immediately
          if (!verifyAck) {
            resolve(true);
          }
        }
      });
    });
  };

  const handleRelayToggle = (relayNum: number, state: boolean) => {
    publishRelayCommand(relayNum, state);
  };

  const handleStart = async () => {
    const relayNum = parseInt(selectedRelay, 10);
    const durationSeconds = Math.round(parseFloat(fertigationDuration) * 60);
    const commandSent = await publishRelayCommand(relayNum, true, durationSeconds, true);
    if (!commandSent) {
      toast({
        title: "Command Failed",
        description: "Failed to send relay command or no acknowledgment received. Please check connection.",
        variant: "destructive"
      });
      return;
    }
    setPaused(null);

    const min = Math.floor(parseFloat(fertigationDuration));
    const sec = Math.round((parseFloat(fertigationDuration) - min) * 60);
    const durationLabel = min === 0 ? `${sec} seconds`
      : sec === 0 ? `${min} minute${min > 1 ? 's' : ''}`
      : `${min} minute${min > 1 ? 's' : ''} ${sec} seconds`;
    toast({ title: "Timer Started", description: `Running for ${durationLabel}` });
    logActivity({ device: deviceName, category: 'relay', action: `${getRelayName(selectedRelay)} turned ON for ${durationLabel}`, detail: { relay: selectedRelay, duration: fertigationDuration } });
  };

  const handlePause = async () => {
    if (effPaused) {
      const { relay, remainingMs } = effPaused;
      setPaused({ relay, remainingMs, resumedAt: Date.now() });
      const commandSent = await publishRelayCommand(parseInt(relay, 10), true, Math.max(1, Math.round(remainingMs / 1000)), true, { resume: `r${relay}` });
      if (!commandSent) {
        setPaused({ relay, remainingMs });
        toast({ title: "Resume Failed", description: "Failed to resume relay. Please check connection.", variant: "destructive" });
        return;
      }
      setPaused(null);
      logActivity({ device: deviceName, category: 'relay', action: `${getRelayName(relay)} resumed`, detail: { relay } });
      return;
    }
    if (!activeRelay || activeRemainingMs === null) return;
    const relay = activeRelay;
    // Measured at the click, not at the last 1s render tick.
    const remainingMs = activeEndMs != null ? Math.max(0, activeEndMs - Date.now()) : activeRemainingMs;
    setPaused({ relay, remainingMs, pausing: true });
    const commandSent = await publishRelayCommand(parseInt(relay, 10), false, undefined, true, { pause: `r${relay}` });
    if (!commandSent) {
      setPaused(null);
      toast({ title: "Pause Failed", description: "Failed to pause relay. Please check connection.", variant: "destructive" });
      return;
    }
    setPaused({ relay, remainingMs });
    logActivity({ device: deviceName, category: 'relay', action: `${getRelayName(relay)} paused`, detail: { relay } });
  };

  const handleStop = async () => {
    const relay = effPaused?.relay ?? activeRelay;
    if (!relay) return;
    setPaused(null);
    // Always send OFF, even for a paused relay: firmware >= 1.3.2 holds the pause
    // and only clears it on an explicit OFF (older firmware: relay is already off).
    const commandSent = await publishRelayCommand(parseInt(relay, 10), false, undefined, true);
    if (!commandSent) {
      toast({ title: "Stop Failed", description: "Failed to stop relay. Please check connection.", variant: "destructive" });
      return;
    }
    logActivity({ device: deviceName, category: 'relay', action: `${getRelayName(relay)} turned OFF`, detail: { relay } });
  };

  const handleToggleAutoDosing = async () => {
    const newValue = !isAutoDosingEnabled;
    setIsAutoDosingEnabled(newValue);
    
    // If auto-dosing is turned off, also turn off mixing pump and smart dosing
    if (!newValue) {
      if (isMixingPumpEnabled) {
        setIsMixingPumpEnabled(false);
        if (deviceName) await saveDeviceMixingPump(deviceName, false);
      }
      if (isSmartDosingEnabled) {
        setIsSmartDosingEnabled(false);
        if (deviceName) await saveDeviceSmartDosing(deviceName, false);
      }
    }
    
    // Handle schedule disabling - disable Relay 1 schedules when auto-dosing is enabled
    if (deviceName && newValue) {
      await disableSchedulesByRelay(deviceName, 'relay01');

      // Restore last explicit mixing pump preference set by the user
      const pref = localStorage.getItem(`${STORAGE_KEYS.MIXING_PUMP_PREF_PREFIX}${deviceName}`);
      if (pref !== null) {
        const prefValue = JSON.parse(pref) as boolean;
        setIsMixingPumpEnabled(prefValue);
        await saveDeviceMixingPump(deviceName, prefValue);
        if (prefValue) {
          await disableSchedulesByRelay(deviceName, 'relay02');
        }
      }
    }
    
    // Call parent callback to save to database
    if (onAutoDosingChange) {
      onAutoDosingChange(newValue);
    }

    toast({
      title: `Auto-Dosing ${newValue ? 'Enabled' : 'Disabled'}`,
      description: newValue
        ? 'System will now run in auto-dosing mode'
        : 'Auto-dosing has been paused',
    });

    logActivity({ device: deviceName, category: 'dosing', action: `Auto-Dosing ${newValue ? 'enabled' : 'disabled'}`, detail: { autoDosing: newValue } });
  };

  const plugLabel = tasmotaPlugMode === 'refill'
    ? 'Refill'
    : tasmotaPlugMode === 'fertigate'
      ? 'Fertigate'
      : (tasmotaPlugName || 'Plug');

  const relays = [
    { num: 1, name: relayNames['1'] || 'Relay 1', output: relayState.relay1_output },
    { num: 2, name: relayNames['2'] || 'Relay 2', output: relayState.relay2_output },
    ...(plugAvailable ? [{ num: 3, name: plugLabel, output: relayState.relay3_output }] : []),
  ];

  const noRelayAvailable = isAutoDosingEnabled && isMixingPumpEnabled && !plugAvailable;

  const handleDialogOpenChange = async (open: boolean) => {
    setIsDialogOpen(open);
    if (open) {
      setEditRelayNames(relayNames);
      if (deviceName) {
        const [freshDosingTime, freshMixingPump, freshSmartDosing] = await Promise.all([
          loadDosingTime(), loadMixingPump(), loadSmartDosing(), loadMinWlDosing(),
        ]);
        dialogOriginalValues.current = {
          dosingTime: freshDosingTime ?? dosingTime,
          mixingPump: freshMixingPump ?? isMixingPumpEnabled,
          smartDosing: freshSmartDosing ?? isSmartDosingEnabled,
          minWlPercent: minWlPercent,
        };
      }
    }
  };

  const handleSaveRelayNames = async () => {
    setRelayNames(editRelayNames);
    localStorage.setItem(STORAGE_KEYS.RELAY_NAMES, JSON.stringify(editRelayNames));
    
    // Also save dosing time and mixing pump if device is selected
    if (deviceName) {
      setIsLoadingDosingTime(true);
      try {
        const orig = dialogOriginalValues.current;
        const result = await saveDeviceDosingTime(deviceName, dosingTime);
        if (result.success && orig?.dosingTime !== dosingTime) {
          logActivity({ device: deviceName, category: 'config', action: `Dosing time set to ${dosingTime}s`, detail: { dosing_time: dosingTime } });
        }
        const mixingPumpResult = await saveDeviceMixingPump(deviceName, isMixingPumpEnabled);
        if (mixingPumpResult.success && orig?.mixingPump !== isMixingPumpEnabled) {
          logActivity({ device: deviceName, category: 'config', action: `Mixing pump ${isMixingPumpEnabled ? 'enabled' : 'disabled'}`, detail: { mixing_pump: isMixingPumpEnabled } });
        }
        const smartDosingResult = await saveDeviceSmartDosing(deviceName, isSmartDosingEnabled);
        if (smartDosingResult.success && orig?.smartDosing !== isSmartDosingEnabled) {
          logActivity({ device: deviceName, category: 'config', action: `Smart dosing ${isSmartDosingEnabled ? 'enabled' : 'disabled'}`, detail: { smart_dosing: isSmartDosingEnabled } });
        }
        const minWlMm = tankHeightMm > 0 ? Math.round((minWlPercent / 100) * tankHeightMm) : 0;
        const minWlResult = await saveDeviceMinWlDosing(deviceName, minWlMm);
        if (minWlResult.success && orig?.minWlPercent !== minWlPercent) {
          logActivity({ device: deviceName, category: 'config', action: `Min water level for dosing set to ${minWlPercent}% (${minWlMm}mm)`, detail: { min_wl_dosing: minWlMm, min_wl_percent: minWlPercent } });
        }
      } catch (error) {
        console.error('Error saving settings:', error);
      } finally {
        setIsLoadingDosingTime(false);
      }
    }
    
    setIsDialogOpen(false);
    toast({
      title: "Settings saved",
      description: "Relay names and auto-dosing settings have been updated successfully",
    });
  };

  // ── Auto-dosing status (header slot + cycle view) ──────────────────────────
  // Firmware timings (Microcontroller config.h): INITIAL_WAIT, POST_DOSE_DELAY_*,
  // EC_SAMPLES. Cooldown ends a fixed delay after the dose ends, not after post-mix.
  const STARTUP_WAIT_MS = 60_000;
  const COOLDOWN_AFTER_DOSE_MS = isMixingPumpEnabled ? 60_000 : 120_000;
  const EC_SAMPLES = 30;
  const nowMs = Date.now();

  // ── Manual timer state, derived from the device (relay_status r*/et*) ──────
  const endMsByRelay: Record<string, number | null> = { '1': r1EndMs, '2': r2EndMs, '3': r3EndMs };
  const isRelayOn = (r: string) => r === '1' ? relayState.relay1_output : r === '2' ? relayState.relay2_output : relayState.relay3_output;
  // While a dosing cycle runs, the relays it drives belong to the cycle view, not
  // the manual timer. Outside a cycle any running relay stays stoppable here (e.g.
  // a manual R2 timer that was running when the mixing pump got switched on).
  const inCycle = isAutoDosingEnabled && (autoPhase === 'pre_mix' || autoPhase === 'dosing' || autoPhase === 'post_mix');
  const autoOwns = (r: string) => inCycle && (r === '1' || (r === '2' && isMixingPumpEnabled));
  const runningManual = ['1', '2', ...(plugAvailable ? ['3'] : [])].filter(r => !autoOwns(r) && isRelayOn(r));
  const activeRelay: string | null = effPaused?.relay
    ?? (runningManual.includes(selectedRelay) ? selectedRelay : runningManual[0] ?? null);
  const activeEndMs = activeRelay && !effPaused ? endMsByRelay[activeRelay] : null;
  const activeRemainingMs: number | null = effPaused
    ? Math.max(0, effPaused.remainingMs - (effPaused.resumedAt ? nowMs - effPaused.resumedAt : 0))
    : activeEndMs != null ? Math.max(0, activeEndMs - nowMs) : null;
  const timerBusy = activeRelay !== null;
  const displayRelay = activeRelay ?? selectedRelay;
  const seen = phaseSeenRef.current;
  const fmtClock = (ms: number) => {
    const sec = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };
  const cycleActive = isAutoDosingEnabled && (autoPhase === 'pre_mix' || autoPhase === 'dosing' || autoPhase === 'post_mix');

  const cycleTimes: CycleTimes | null = (() => {
    if (!cycleActive) return null;
    const doseMs = dosingTime * 1000;
    const carried = doseTimesRef.current;
    if (autoPhase === 'pre_mix') {
      // Unobserved start: anchor to when the phase was first seen, so the view
      // keeps counting (it may run long by the part of the phase we missed).
      const preStart = seen.at;
      const doseStart = preStart + PRE_MIX_MS;
      return { preStart, doseStart, doseEnd: doseStart + doseMs, postEnd: doseStart + doseMs + POST_MIX_MS };
    }
    if (autoPhase === 'dosing') {
      const doseEnd = r1EndMs ?? seen.at + doseMs;
      const doseStart = r1StartMs ?? (seen.observed ? seen.at : doseEnd - doseMs);
      doseTimesRef.current = { device: deviceName, doseStart, doseEnd };
      return { preStart: doseStart - PRE_MIX_MS, doseStart, doseEnd, postEnd: r2EndMs ?? doseEnd + POST_MIX_MS };
    }
    const postEnd = r2EndMs ?? seen.at + POST_MIX_MS;
    const doseEnd = seen.observed ? seen.at : (carried.doseEnd ?? postEnd - POST_MIX_MS);
    const doseStart = carried.doseStart ?? doseEnd - doseMs;
    doseTimesRef.current = { device: deviceName, doseStart, doseEnd };
    return { preStart: doseStart - PRE_MIX_MS, doseStart, doseEnd, postEnd };
  })();

  const autoStatus: { label: string; value: string; tone: 'time' | 'reading' | 'stopped'; busy: boolean } | null = (() => {
    if (!isAutoDosingEnabled || !autoDosingInfo) return null;
    const left = (endMs: number | null | undefined) => (endMs != null && endMs > nowMs ? fmtClock(endMs - nowMs) : '');
    switch (autoPhase) {
      case 'startup_wait':
        return { label: 'Starting up', value: seen.observed ? left(seen.at + STARTUP_WAIT_MS) : '', tone: 'time', busy: true };
      case 'sampling':
        return autoDosingInfo.samples < EC_SAMPLES
          ? { label: 'Sampling', value: `${autoDosingInfo.samples}/${EC_SAMPLES}`, tone: 'reading', busy: true }
          : { label: 'Monitoring', value: `EC ${Number(autoDosingInfo.avg).toFixed(2)}`, tone: 'reading', busy: false };
      case 'pre_mix':
        return { label: 'Pre-mix', value: seen.observed ? left(cycleTimes?.doseStart) : '', tone: 'time', busy: true };
      case 'dosing':
        return { label: 'Dosing', value: left(cycleTimes?.doseEnd), tone: 'time', busy: true };
      case 'post_mix':
        return { label: 'Post-mix', value: left(cycleTimes?.postEnd), tone: 'time', busy: true };
      case 'cooldown': {
        const end = doseTimesRef.current.doseEnd != null
          ? doseTimesRef.current.doseEnd + COOLDOWN_AFTER_DOSE_MS
          : seen.observed ? seen.at + (isMixingPumpEnabled ? COOLDOWN_AFTER_DOSE_MS - POST_MIX_MS : COOLDOWN_AFTER_DOSE_MS) : null;
        return { label: 'Cooldown', value: left(end), tone: 'time', busy: true };
      }
      case 'stabilising':
        return { label: 'Settling', value: ecValue != null ? `EC ${ecValue.toFixed(2)}` : '', tone: 'reading', busy: true };
      case 'alarm':
        return { label: 'Auto-dosing', value: 'Stopped', tone: 'stopped', busy: false };
      default:
        return null;
    }
  })();

  // Manual timer during a cycle: only relays auto-dosing isn't driving.
  const manualRelayFree = plugAvailable || !isMixingPumpEnabled;
  const cycleVisible = cycleActive && cycleTimes !== null && !showManualDuringCycle;
  // Cycle view <-> timer controls swap: the outgoing layer fades out first
  // (100ms), then the incoming one fades in, so the two never overlap. Hidden
  // layers keep their layout (the box keeps its height) but can't be focused.
  const swapLayer = (visible: boolean): React.CSSProperties => visible
    ? { opacity: 1, visibility: 'visible', transition: 'opacity 150ms ease-out 100ms, visibility 0s linear 100ms' }
    : { opacity: 0, visibility: 'hidden', transition: 'opacity 100ms ease-out, visibility 0s linear 100ms' };

  return (
    <Dialog open={isDialogOpen} onOpenChange={handleDialogOpenChange}>
      <Card className="shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm 
        transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1
        rounded-2xl overflow-hidden relative group h-full flex flex-col">
        {/* Background overlay */}
        <div className="absolute inset-0 bg-muted/20"></div>
      
        <CardHeader className="pb-6 bg-muted/50 relative z-10">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
              <DialogTrigger asChild>
                <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg cursor-pointer hover:bg-primary/20 transition-colors">
                  <Sliders className="h-6 w-6 text-primary" />
            </div>
              </DialogTrigger>
            <CardTitle className="text-xl font-bold text-foreground">
                Manual Control
            </CardTitle>
          </div>
            {(() => {
              const msRemaining = (endMs: number | null) => {
                if (!endMs) return null;
                const r = endMs - Date.now();
                return r > 500 ? r : null;
              };
              const fmt = (ms: number) => {
                const m = Math.floor(ms / 60000);
                const s = Math.floor((ms % 60000) / 1000);
                return `${m}:${s.toString().padStart(2, '0')}`;
              };

              if (autoStatus) {
                const toneClass = autoStatus.tone === 'time' ? 'text-primary'
                  : autoStatus.tone === 'stopped' ? 'text-destructive' : 'text-foreground';
                return (
                  <div className="text-right leading-none">
                    <div className="flex items-center justify-end gap-1.5 mb-1">
                      {autoStatus.busy && <div className="auto-dosing-loader"><div /><div /><div /><div /></div>}
                      <span className="text-xs font-medium text-muted-foreground">{autoStatus.label}</span>
                    </div>
                    <div className={`text-2xl font-bold tabular-nums ${toneClass}`}>
                      {autoStatus.value || '—'}
                    </div>
                  </div>
                );
              }

              // Manual timer — unchanged behaviour
              if (activeRelay && activeRemainingMs !== null) {
                const countdown = activeRemainingMs;
                const minutes = Math.floor(countdown / 60000);
                const seconds = Math.floor((countdown % 60000) / 1000);
                const isLowTime = minutes === 0 && seconds <= 10;
                return (
                  <div className={`text-2xl font-bold tabular-nums ${isLowTime ? 'text-destructive' : 'text-primary'}`}>
                    {minutes}:{seconds.toString().padStart(2, '0')}
                  </div>
                );
              }

              // Plug timer running via schedule or external trigger (no manual timer active)
              if (plugAvailable && r3EndMs) {
                const r3ms = msRemaining(r3EndMs);
                if (r3ms) {
                  return (
                    <div className="text-right leading-none">
                      <div className="flex items-center justify-end gap-1.5 mb-0.5">
                        <span className="text-[11px] font-medium text-muted-foreground">{plugLabel}</span>
                        <div className="auto-dosing-loader"><div /><div /><div /><div /></div>
                      </div>
                      <div className="text-xl font-bold tabular-nums text-primary">
                        {fmt(r3ms)}
                      </div>
                    </div>
                  );
                }
              }

              return null;
            })()}
        </div>
      </CardHeader>

      <CardContent className="relative z-10 flex-1">
        <div className="space-y-6">
        {/* Timer-based Control Section */}
        <div className="relative p-5 rounded-xl border border-gray-300 bg-muted/30">
          {/* The cycle view overlays the timer controls, which stay in the DOM
              (invisible) so the box, and the card, keep their exact height. */}
          {cycleActive && cycleTimes && (
            <div className="absolute inset-0 p-5" style={swapLayer(cycleVisible)} aria-hidden={!cycleVisible || undefined}>
              <AutoDosingTimeline
                phase={autoPhase as 'pre_mix' | 'dosing' | 'post_mix'}
                mixing={isMixingPumpEnabled}
                times={cycleTimes}
                now={nowMs}
                dosingName={getRelayName('1')}
                mixingName={getRelayName('2')}
                plug={plugAvailable && plugRemainingMs != null && plugTotalRef.current
                  ? { name: plugLabel, remainingMs: plugRemainingMs, totalMs: plugTotalRef.current, paused: !!plugPause && !plugPause.resumedAt && !plugPause.pausing }
                  : null}
                action={manualRelayFree ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowManualDuringCycle(true)}
                    className="h-7 rounded-full border-slate-300 px-3 text-xs font-medium active:scale-[0.96] transition-transform"
                  >
                    Manual timer
                  </Button>
                ) : null}
              />
            </div>
          )}
          <div style={swapLayer(!cycleVisible)} aria-hidden={cycleVisible || undefined}>
          <div className="flex items-center justify-between gap-3 mb-4">
            <h3 className="text-lg font-bold text-foreground">
              Timer-based Control
            </h3>
            {cycleActive && showManualDuringCycle ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowManualDuringCycle(false)}
                className="h-7 rounded-full border-slate-300 px-3 text-xs font-medium active:scale-[0.96] transition-transform"
              >
                Back to cycle
              </Button>
            ) : isAutoDosingEnabled && activeRelay && activeRemainingMs !== null ? (
              // The header shows the auto-dosing phase, so the manual countdown lives here.
              <span className="text-lg font-bold tabular-nums text-primary">
                {getRelayName(activeRelay)} {fmtClock(activeRemainingMs)}
              </span>
            ) : null}
          </div>
          
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div>
              <label className={`text-sm font-semibold mb-2 block ${timerBusy ? 'text-muted-foreground' : 'text-foreground'}`}>
                Relay
              </label>
              <Select 
                value={displayRelay} 
                onValueChange={(value) => {
                  setSelectedRelay(value);
                  // When relay changes, the monitoring useEffect will handle isManuallyOn
                  // Don't set it here to avoid conflicts
                }}
                disabled={timerBusy}
              >
                <SelectTrigger className={`bg-card border-2 border-border ${timerBusy ? 'opacity-50 cursor-not-allowed' : ''}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(!isAutoDosingEnabled || activeRelay === '1') && (
                    <SelectItem value="1">{relayNames['1'] || 'Relay 1'}</SelectItem>
                  )}
                  {(!(isAutoDosingEnabled && isMixingPumpEnabled) || activeRelay === '2') && (
                    <SelectItem value="2">{relayNames['2'] || 'Relay 2'}</SelectItem>
                  )}
                  {plugAvailable && (
                    <SelectItem value="3">{plugLabel}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            
            <div>
              <label className={`text-sm font-semibold mb-2 block ${timerBusy ? 'text-muted-foreground' : 'text-foreground'}`}>
              Duration
            </label>
              <Select value={fertigationDuration} onValueChange={setFertigationDuration} disabled={timerBusy}>
                <SelectTrigger className={`bg-card border-2 border-border ${timerBusy ? 'opacity-50 cursor-not-allowed' : ''}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0.5">30 seconds</SelectItem>
                  <SelectItem value="1">1 minute</SelectItem>
                  <SelectItem value="1.5">1.5 minutes</SelectItem>
                  <SelectItem value="2">2 minutes</SelectItem>
                  <SelectItem value="2.5">2.5 minutes</SelectItem>
                  <SelectItem value="3">3 minutes</SelectItem>
                  <SelectItem value="3.5">3.5 minutes</SelectItem>
                  <SelectItem value="4">4 minutes</SelectItem>
                  <SelectItem value="4.5">4.5 minutes</SelectItem>
                  <SelectItem value="5">5 minutes</SelectItem>
                  <SelectItem value="5.5">5.5 minutes</SelectItem>
                  <SelectItem value="6">6 minutes</SelectItem>
                  <SelectItem value="6.5">6.5 minutes</SelectItem>
                  <SelectItem value="7">7 minutes</SelectItem>
                  <SelectItem value="7.5">7.5 minutes</SelectItem>
                  <SelectItem value="8">8 minutes</SelectItem>
                  <SelectItem value="8.5">8.5 minutes</SelectItem>
                  <SelectItem value="9">9 minutes</SelectItem>
                  <SelectItem value="9.5">9.5 minutes</SelectItem>
                  <SelectItem value="10">10 minutes</SelectItem>
                  <SelectItem value="10.5">10.5 minutes</SelectItem>
                  <SelectItem value="11">11 minutes</SelectItem>
                  <SelectItem value="11.5">11.5 minutes</SelectItem>
                  <SelectItem value="12">12 minutes</SelectItem>
                  <SelectItem value="12.5">12.5 minutes</SelectItem>
                  <SelectItem value="13">13 minutes</SelectItem>
                  <SelectItem value="13.5">13.5 minutes</SelectItem>
                  <SelectItem value="14">14 minutes</SelectItem>
                  <SelectItem value="14.5">14.5 minutes</SelectItem>
                  <SelectItem value="15">15 minutes</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {(() => {
            // Check if selected relay is ON manually (no timer active)
            // Use isManuallyOn flag which is maintained by the monitoring useEffect
            const showControls = timerBusy;

            if (showControls) {
              return (
                <div className="flex gap-3">
                  <Button
                    onClick={handlePause}
                    disabled={activeRemainingMs === null || resuming || !!paused?.pausing} // nothing to pause when a relay is simply on
                    className="flex-1 py-6 text-lg font-bold shadow-lg transition-all duration-300 border border-gray-600 bg-amber-500 text-white hover:bg-amber-600 hover:opacity-90 active:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {effPaused && !resuming ? (
                      <Play className="h-5 w-5 mr-2" />
                    ) : (
                      <Pause className="h-5 w-5 mr-2" />
                    )}
                    {effPaused && !resuming ? 'Resume' : 'Pause'}
                  </Button>
                  <Button
                    onClick={handleStop}
                    className="flex-1 py-6 text-lg font-bold shadow-lg transition-all duration-300 border border-gray-600 bg-red-600 text-white hover:bg-red-600 hover:opacity-90 active:bg-red-600 active:opacity-90"
                    style={{
                      borderColor: '#4B5563'
                    }}
                  >
                    <Square className="h-5 w-5 mr-2" />
                    Stop
                  </Button>
                </div>
              );
            }

            const plugOffline = selectedRelay === '3' && plugAvailable && (
              effectiveTransport === 'http' ? effectivePlugOnline !== true : effectivePlugOnline === false
            );
            const refillFull = selectedRelay === '3' && plugAvailable && tasmotaPlugMode === 'refill'
              && tankHeightMm > 0 && currentWlMm !== null && (currentWlMm / tankHeightMm) >= 0.95;
            const fertigateOutOfRange = selectedRelay === '3' && plugAvailable && tasmotaPlugMode === 'fertigate'
              && ecValue !== null && ecTarget !== undefined && Math.abs(ecValue - ecTarget) > 0.1;
            const startDisabled = noRelayAvailable || plugOffline || refillFull || fertigateOutOfRange;
            const startTooltip = noRelayAvailable
              ? 'Managed by Auto-dosing'
              : plugOffline
                ? 'Plug is offline'
                : refillFull
                  ? 'Tank already full'
                  : fertigateOutOfRange
                    ? 'EC out of range'
                    : null;

            return (
              <div className={startTooltip ? 'relative group/start' : undefined}>
                {startTooltip && (
                  <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2.5 py-1.5 bg-popover border border-border text-xs text-foreground rounded-md shadow-lg whitespace-nowrap pointer-events-none opacity-0 group-hover/start:opacity-100 transition-opacity z-10">
                    {startTooltip}
                  </div>
                )}
                <Button
                  onClick={handleStart}
                  disabled={startDisabled}
                  className="w-full py-6 text-lg font-bold shadow-lg transition-all duration-300 bg-emerald-600 hover:bg-emerald-700 text-white active:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Play className="h-5 w-5 mr-2" />
                  Start
                </Button>
              </div>
            );
          })()}
          </div>
          </div>
        </div>
                
        {/* Auto-Dosing Toggle */}
        <div className="px-4 py-5 rounded-xl border border-gray-300 bg-card mt-4">
          <div className="flex items-center justify-between gap-4">
            <h3 className="text-base font-semibold text-foreground">
              Auto-Dosing (A/B Mixing)
            </h3>
            <button
              type="button"
              onClick={handleToggleAutoDosing}
              className={`relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                isAutoDosingEnabled
                  ? 'bg-primary focus-visible:ring-primary/50'
                  : 'bg-slate-300 focus-visible:ring-slate-400'
              }`}
              aria-pressed={isAutoDosingEnabled}
              aria-label="Toggle auto dosing"
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-300 ${
                  isAutoDosingEnabled ? 'translate-x-7' : 'translate-x-2'
                }`}
              />
            </button>
              </div>
            </div>

      </CardContent>
    </Card>

      {/* Configuration Dialog */}
      <DialogContent className="sm:max-w-lg shadow-2xl border-border bg-card rounded-2xl">
        <DialogHeader className="pb-6">
          <DialogTitle className="text-lg font-semibold text-foreground">Manual Control</DialogTitle>
          <DialogDescription className="text-sm font-medium text-muted-foreground mt-0.5">Customize control settings</DialogDescription>
        </DialogHeader>
        
        <div className="space-y-4 py-4">
          {/* Relay Names Section */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-foreground">Relay Names</h3>
            <div className="flex items-center gap-4">
              <Label htmlFor="relay-1" className="text-sm font-medium text-foreground w-20">
                Relay 1
              </Label>
              <Input
                id="relay-1"
                type="text"
                value={editRelayNames['1'] || 'Relay 1'}
                onChange={(e) => setEditRelayNames({ ...editRelayNames, '1': e.target.value })}
                placeholder="Relay 1"
                className="flex-1 text-sm py-2.5 border-border focus:border-primary focus:ring-primary/20"
              />
            </div>

            <div className="flex items-center gap-4">
              <Label htmlFor="relay-2" className="text-sm font-medium text-foreground w-20">
                Relay 2
              </Label>
              <Input
                id="relay-2"
                type="text"
                value={editRelayNames['2'] || 'Relay 2'}
                onChange={(e) => setEditRelayNames({ ...editRelayNames, '2': e.target.value })}
                placeholder="Relay 2"
                className="flex-1 text-sm py-2.5 border-border focus:border-primary focus:ring-primary/20"
              />
            </div>
          </div>

          {/* Auto-Dosing Configuration Section */}
          <div className="space-y-3 pt-4">
            <h3 className="text-sm font-semibold text-foreground">Auto-Dosing Configuration</h3>
            <div className="grid grid-cols-2 gap-3">

              {/* LEFT: Dosing time — stretches to match combined right-column height */}
              <div className="p-4 rounded-lg border border-border bg-muted/30 flex flex-col gap-2.5">
                <Label htmlFor="dosing-time" className="text-sm font-medium text-foreground">
                  Dosing time (s)
                </Label>
                <Select
                  value={dosingTime.toString()}
                  onValueChange={(value) => setDosingTime(parseInt(value, 10))}
                  disabled={isLoadingDosingTime}
                >
                  <SelectTrigger className="bg-card border-border">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="15">15s</SelectItem>
                    <SelectItem value="30">30s</SelectItem>
                    <SelectItem value="60">60s</SelectItem>
                    <SelectItem value="90">90s</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* RIGHT: Mixing Pump + Smart Dosing stacked */}
              <div className="flex flex-col gap-[6px]">

                {/* Mixing Pump */}
                <div className={`relative flex-1 ${!isAutoDosingEnabled ? 'group/mixing' : ''}`}>
                  {!isAutoDosingEnabled && (
                    <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2.5 py-1.5 bg-popover border border-border text-xs text-foreground rounded-md shadow-lg whitespace-nowrap pointer-events-none opacity-0 group-hover/mixing:opacity-100 transition-opacity z-10">
                      Require auto-dosing enabled
                    </div>
                  )}
                  <div className={`p-4 rounded-lg border border-border bg-muted/30 flex items-center justify-between gap-2 h-full ${!isAutoDosingEnabled ? 'opacity-40 cursor-not-allowed' : ''}`}>
                    <Label className={`text-sm font-medium ${!isAutoDosingEnabled ? 'text-muted-foreground' : 'text-foreground'}`}>
                      Mixing Pump
                    </Label>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!isAutoDosingEnabled) return;
                        const newValue = !isMixingPumpEnabled;
                        setIsMixingPumpEnabled(newValue);
                        if (deviceName) {
                          localStorage.setItem(
                            `${STORAGE_KEYS.MIXING_PUMP_PREF_PREFIX}${deviceName}`,
                            JSON.stringify(newValue)
                          );
                        }
                        if (deviceName && newValue) {
                          await disableSchedulesByRelay(deviceName, 'relay02');
                        }
                        if (deviceName) {
                          await saveDeviceMixingPump(deviceName, newValue);
                        }
                      }}
                      disabled={!isAutoDosingEnabled}
                      className={`relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                        !isAutoDosingEnabled
                          ? 'bg-slate-200 cursor-not-allowed opacity-50'
                          : isMixingPumpEnabled
                          ? 'bg-primary focus-visible:ring-primary/50'
                          : 'bg-slate-300 focus-visible:ring-slate-400'
                      }`}
                      aria-pressed={isMixingPumpEnabled}
                      aria-label="Toggle mixing pump"
                      aria-disabled={!isAutoDosingEnabled}
                    >
                      <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-300 ${isMixingPumpEnabled ? 'translate-x-7' : 'translate-x-2'}`} />
                    </button>
                  </div>
                </div>

                {/* Smart Dosing — grayed when auto-dosing is off, tooltip on hover */}
                <div className={`relative flex-1 ${!isAutoDosingEnabled ? 'group/smart' : ''}`}>
                  {!isAutoDosingEnabled && (
                    <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2.5 py-1.5 bg-popover border border-border text-xs text-foreground rounded-md shadow-lg whitespace-nowrap pointer-events-none opacity-0 group-hover/smart:opacity-100 transition-opacity z-10">
                      Require auto-dosing enabled
                    </div>
                  )}
                  <div className={`p-4 rounded-lg border border-border bg-muted/30 flex items-center justify-between gap-2 h-full ${!isAutoDosingEnabled ? 'opacity-40 cursor-not-allowed' : ''}`}>
                    <Label className={`text-sm font-medium ${!isAutoDosingEnabled ? 'text-muted-foreground' : 'text-foreground'}`}>
                      Smart Dosing
                    </Label>
                    <button
                      type="button"
                      onClick={() => {
                        if (!isAutoDosingEnabled) return;
                        setIsSmartDosingEnabled(!isSmartDosingEnabled);
                      }}
                      disabled={!isAutoDosingEnabled}
                      className={`relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                        !isAutoDosingEnabled
                          ? 'bg-slate-200 cursor-not-allowed opacity-50'
                          : isSmartDosingEnabled
                          ? 'bg-primary focus-visible:ring-primary/50'
                          : 'bg-slate-300 focus-visible:ring-slate-400'
                      }`}
                      aria-pressed={isSmartDosingEnabled}
                      aria-label="Toggle smart dosing"
                      aria-disabled={!isAutoDosingEnabled}
                    >
                      <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-300 ${isSmartDosingEnabled ? 'translate-x-7' : 'translate-x-2'}`} />
                    </button>
                  </div>
                </div>

              </div>
            </div>

            {/* Min Water Level row */}
            <div className={`relative ${!isAutoDosingEnabled ? 'group/minwl' : ''}`}>
              {!isAutoDosingEnabled && (
                <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2.5 py-1.5 bg-popover border border-border text-xs text-foreground rounded-md shadow-lg whitespace-nowrap pointer-events-none opacity-0 group-hover/minwl:opacity-100 transition-opacity z-10">
                  Requires auto-dosing enabled
                </div>
              )}
              <div className={`p-4 rounded-lg border border-border bg-muted/30 ${!isAutoDosingEnabled ? 'opacity-40 cursor-not-allowed' : ''}`}>
                <div className="flex items-center justify-between gap-4">
                  <div className="flex flex-col gap-0.5">
                    <Label className={`text-sm font-medium ${!isAutoDosingEnabled ? 'text-muted-foreground' : 'text-foreground'}`}>
                      Min water level to dose
                    </Label>
                    <span className="text-xs text-muted-foreground">Dosing paused below this level</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {currentWlMm !== null && tankHeightMm > 0 && (
                      <span className="text-xs text-muted-foreground whitespace-nowrap">
                        Current: {Math.round((currentWlMm / tankHeightMm) * 100)}%
                      </span>
                    )}
                    <Select
                      value={minWlPercent.toString()}
                      onValueChange={(v) => setMinWlPercent(parseInt(v, 10))}
                      disabled={!isAutoDosingEnabled}
                    >
                      <SelectTrigger className="w-24 bg-card border-border">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="10">10%</SelectItem>
                        <SelectItem value="15">15%</SelectItem>
                        <SelectItem value="20">20%</SelectItem>
                        <SelectItem value="25">25%</SelectItem>
                        <SelectItem value="30">30%</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            </div>

          </div>

          <div className="flex gap-3">
            <Button
              variant="outline"
              onClick={() => setIsDialogOpen(false)}
              className="flex-1 border-slate-300"
              disabled={isLoadingDosingTime}
            >
              Cancel
            </Button>
            <Button
              onClick={handleSaveRelayNames}
              className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg hover:shadow-xl transition-all duration-200"
              disabled={isLoadingDosingTime}
            >
              {isLoadingDosingTime ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default RelayControlCard;