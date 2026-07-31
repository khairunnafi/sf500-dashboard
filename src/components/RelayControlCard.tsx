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

const RelayControlCard: React.FC<RelayControlCardProps> = ({ deviceMAC, deviceName, tasmotaPlugEnabled = false, tasmotaPlugTopic = null, tasmotaPlugMode = 'custom', tasmotaPlugName = null, ecValue = null, ecTarget, autoDosingEnabled: propAutoDosingEnabled, onAutoDosingChange, autoDosingInfo, tankHeightMm = 0, currentWlMm = null }) => {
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
  const [isFertigating, setIsFertigating] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [fertigationDuration, setFertigationDuration] = useState('3');
  const [selectedRelay, setSelectedRelay] = useState('1');
  const [fertigationTimer, setFertigationTimer] = useState<NodeJS.Timeout | null>(null);
  const [remainingTime, setRemainingTime] = useState<number | null>(null);
  const [startTime, setStartTime] = useState<number | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  // Track if relay is ON manually (without timer)
  const [isManuallyOn, setIsManuallyOn] = useState(false);
  // Track which relay is manually ON (to persist state)
  const manuallyOnRelayRef = useRef<string | null>(null);
  // Ref to prevent clearing state prematurely
  const shouldMaintainManualStateRef = useRef(false);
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

  // Per-relay end timestamps for auto-dosing timer display
  const [r1EndMs, setR1EndMs] = useState<number | null>(null);
  const [r2EndMs, setR2EndMs] = useState<number | null>(null);
  const [r3EndMs, setR3EndMs] = useState<number | null>(null);
  const [, setAutoTick] = useState(0);

  // 1-second tick while either auto relay is active; self-clears once both timestamps expire
  useEffect(() => {
    if (!r1EndMs && !r2EndMs && !r3EndMs) return;
    const id = setInterval(() => {
      const now = Date.now();
      if ((!r1EndMs || r1EndMs - now <= 500) && (!r2EndMs || r2EndMs - now <= 500) && (!r3EndMs || r3EndMs - now <= 500)) {
        clearInterval(id);
        return;
      }
      setAutoTick(t => t + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [r1EndMs, r2EndMs, r3EndMs]);

  // Refs to track timer state for MQTT message handler
  const timerStateRef = useRef({ isFertigating, isPaused, selectedRelay, startTime, remainingTime, fertigationTimer });
  // Ref to track if timer was manually stopped (prevents "Timer Complete" notification)
  const isManuallyStoppedRef = useRef(false);
  // Ref to track device-reported expected end time (ET) for robust timer sync
  const expectedEndTimeRef = useRef<number | null>(null);
  // Ref to always call the latest publishRelayCommand from the long-lived MQTT
  // message handler below, without making the connection effect depend on it
  // (publishRelayCommand itself depends on mqttClient, which this effect sets —
  // depending on it directly would tear down and reconnect the socket on every render).
  const publishRelayCommandRef = useRef<(relayNum: number, state: boolean, durationSeconds?: number, verifyAck?: boolean) => Promise<boolean>>(async () => false);
  // Update refs when state changes
  useEffect(() => {
    timerStateRef.current = { isFertigating, isPaused, selectedRelay, startTime, remainingTime, fertigationTimer };
  }, [isFertigating, isPaused, selectedRelay, startTime, remainingTime, fertigationTimer]);
  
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
    setIsManuallyOn(false);
    manuallyOnRelayRef.current = null;
    shouldMaintainManualStateRef.current = false;
    setR1EndMs(null);
    setR2EndMs(null);
    setR3EndMs(null);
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

          // Parse expected end time (et) if present
          let expectedEndTimeMs: number | null = null;
          if (data.et) {
            try {
              expectedEndTimeMs = new Date(data.et).getTime();
              expectedEndTimeRef.current = expectedEndTimeMs;
            } catch (e) {
              console.error('❌ Failed to parse expected end time:', e);
            }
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

          setRelayState((prevState) => {
            const newState = {
              relay1_input: data.r1 !== undefined ? data.r1 === 1 : prevState.relay1_input,
              relay2_input: data.r2 !== undefined ? data.r2 === 1 : prevState.relay2_input,
              relay1_output: data.r1 !== undefined ? data.r1 === 1 : prevState.relay1_output,
              relay2_output: data.r2 !== undefined ? data.r2 === 1 : prevState.relay2_output,
              relay3_output: data.r3 !== undefined ? data.r3 === 1 : prevState.relay3_output,
              synced: true
            };

            // Check timer state using refs (current values)
            const timerState = timerStateRef.current;
            
            // Handle expected end time (et) - device-reported timer sync
            if (expectedEndTimeMs !== null) {
              const now = Date.now();
              const remainingFromEt = expectedEndTimeMs - now;
              
              // Determine which relay has the timer (r1, r2, or r3 that is ON)
              let relayWithTimer: string | null = null;
              if (newState.relay1_output && data.r1 === 1) {
                relayWithTimer = '1';
              } else if (newState.relay2_output && data.r2 === 1) {
                relayWithTimer = '2';
              } else if (newState.relay3_output && data.r3 === 1 && data.et3) {
                relayWithTimer = '3';
                // Use et3 directly so the plug timer syncs even when r1/r2 aren't running
                try {
                  const et3Ms = new Date(data.et3).getTime();
                  expectedEndTimeMs = et3Ms;
                  expectedEndTimeRef.current = et3Ms;
                } catch (e) { /* keep expectedEndTimeMs from data.et */ }
              }
              
              if (relayWithTimer) {
                // Switch to the relay with timer if different
                if (timerState.selectedRelay !== relayWithTimer) {
                  setSelectedRelay(relayWithTimer);
                }
                
                // Check if et is different from what we have stored
                const storedEt = expectedEndTimeRef.current;
                const etChanged = storedEt === null || storedEt !== expectedEndTimeMs;
                
                if (remainingFromEt <= 0) {
                  // Timer expired - clear immediately
                  setIsFertigating(false);
                  setIsPaused(false);
                  setRemainingTime(null);
                  setStartTime(null);
                  setCountdown(null);
                  expectedEndTimeRef.current = null;
                  if (timerState.fertigationTimer) {
                    clearTimeout(timerState.fertigationTimer);
                    setFertigationTimer(null);
                  }
                  if (deviceName) {
                    localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
                  }
                } else if (etChanged || !timerState.isFertigating) {
                  // New et or timer not active - sync timer from device
                  const now = Date.now();
                  setIsFertigating(true);
                  setIsPaused(false);
                  setStartTime(now);
                  setRemainingTime(remainingFromEt);
                  setCountdown(remainingFromEt);
                  
                  // Clear manual state since this is a timer-based operation
                  setIsManuallyOn(false);
                  manuallyOnRelayRef.current = null;
                  shouldMaintainManualStateRef.current = false;
                  
                  // Store to localStorage with expectedEndTime
                  if (deviceName) {
                    localStorage.setItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`, JSON.stringify({
                      isFertigating: true,
                      isPaused: false,
                      selectedRelay: relayWithTimer,
                      startTime: now,
                      remainingTime: remainingFromEt,
                      expectedEndTime: expectedEndTimeMs
                    }));
                  }
                  
                  // Recreate auto-off timer
                  if (timerState.fertigationTimer) {
                    clearTimeout(timerState.fertigationTimer);
                  }
                  const relayNum = parseInt(relayWithTimer, 10);
                  const timer = setTimeout(() => {
                    if (isManuallyStoppedRef.current) {
                      return;
                    }
                    publishRelayCommandRef.current(relayNum, false);
                    setIsFertigating(false);
                    setIsPaused(false);
                    setRemainingTime(null);
                    setStartTime(null);
                    setCountdown(null);
                    expectedEndTimeRef.current = null;
                    if (deviceName) {
                      localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
                    }
                    toast({
                      title: "Timer Complete",
                      description: `Timer cycle finished`,
                    });
                  }, remainingFromEt);
                  setFertigationTimer(timer);
                } else if (timerState.isPaused) {
                  // Timer is paused but device sent new et - update remaining time
                  setRemainingTime(remainingFromEt);
                  setCountdown(remainingFromEt);
                  if (deviceName) {
                    const saved = localStorage.getItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
                    if (saved) {
                      const state = JSON.parse(saved);
                      localStorage.setItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`, JSON.stringify({
                        ...state,
                        remainingTime: remainingFromEt,
                        expectedEndTime: expectedEndTimeMs
                      }));
                    }
                  }
                }
                
                // Skip manual relay detection when et is present
                return newState;
              }
            }
            
            const relayKey = `relay${timerState.selectedRelay}_output` as keyof RelayState;
            const relayIsOn = newState[relayKey];

            // Check if timer state is active but relay is off (timer expired while away)
            // IMPORTANT: Don't reset if timer is paused - relay should be off when paused
            if (timerState.isFertigating && timerState.startTime && timerState.remainingTime && !timerState.isPaused) {
              if (!relayIsOn) {
                // Relay is off but timer thinks it should be on - timer expired
                setIsFertigating(false);
                setIsPaused(false);
                setRemainingTime(null);
                setStartTime(null);
                setCountdown(null);
                expectedEndTimeRef.current = null;
                if (timerState.fertigationTimer) {
                  clearTimeout(timerState.fertigationTimer);
                  setFertigationTimer(null);
                }
                if (deviceName) {
                  localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
                }
              }
            } else if (!timerState.isFertigating && !timerState.startTime) {
              // No timer state - check if any relay is ON manually
              if (newState.relay1_output) {
                manuallyOnRelayRef.current = '1';
                if (timerState.selectedRelay !== '1') {
                  setSelectedRelay('1');
                }
                shouldMaintainManualStateRef.current = true;
                setIsManuallyOn(true);
              } else if (newState.relay2_output) {
                manuallyOnRelayRef.current = '2';
                if (timerState.selectedRelay !== '2') {
                  setSelectedRelay('2');
                }
                shouldMaintainManualStateRef.current = true;
                setIsManuallyOn(true);
              } else {
                // Both relays are OFF - clear state if the tracked relay is now OFF
                const relayThatWasOn = manuallyOnRelayRef.current;
                if (relayThatWasOn) {
                  const relayKey = `relay${relayThatWasOn}_output` as keyof RelayState;
                  if (!newState[relayKey]) {
                    shouldMaintainManualStateRef.current = false;
                    setIsManuallyOn(false);
                    manuallyOnRelayRef.current = null;
                  } else {
                    shouldMaintainManualStateRef.current = true;
                    setIsManuallyOn(true);
                  }
                }
              }
            } else if (!timerState.isFertigating && timerState.startTime && timerState.remainingTime && deviceName) {
              // Timer state exists but isFertigating is false - check if relay is still on
              if (relayIsOn) {
                // Relay is on but timer state is lost - restore timer
                const elapsed = Date.now() - timerState.startTime;
                const newRemaining = Math.max(0, timerState.remainingTime - elapsed);
                if (newRemaining > 0) {
                  // CRITICAL FIX: Update startTime to NOW to prevent double-counting
                  const now = Date.now();
                  setIsFertigating(true);
                  setIsPaused(false); // Ensure not paused when restoring
                  setStartTime(now);
                  setRemainingTime(newRemaining);
                  setCountdown(newRemaining);
                  // Restart the auto-off timer
                  const timer = setTimeout(() => {
                    // Check if timer was manually stopped - if so, don't execute
                    if (isManuallyStoppedRef.current) {
                      return;
                    }
                    
                    const relayNum = parseInt(timerState.selectedRelay, 10);
                    publishRelayCommandRef.current(relayNum, false);
                    setIsFertigating(false);
                    setIsPaused(false);
                    setRemainingTime(null);
                    setStartTime(null);
                    setCountdown(null);
                    expectedEndTimeRef.current = null;
                    localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
                  }, newRemaining);
                  setFertigationTimer(timer);
                } else {
                  // Timer expired, turn off relay
                  const relayNum = parseInt(timerState.selectedRelay, 10);
                  publishRelayCommandRef.current(relayNum, false);
                    setRemainingTime(null);
                    setStartTime(null);
                    expectedEndTimeRef.current = null;
                    localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
                }
              }
            }

            return newState;
          });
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

  // Subscribe to Tasmota plug LWT + POWER topics when enabled
  useEffect(() => {
    if (!mqttClient || !isConnected || !tasmotaPlugEnabled || !tasmotaPlugTopic) {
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
  }, [mqttClient, isConnected, tasmotaPlugEnabled, tasmotaPlugTopic]);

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

  // Restore timer state on mount or device change
  useEffect(() => {
    if (!deviceName) {
      // Clear timer state when no device
      setIsFertigating(false);
      setIsPaused(false);
        setRemainingTime(null);
        setStartTime(null);
        setCountdown(null);
        expectedEndTimeRef.current = null;
        if (timerStateRef.current.fertigationTimer) {
          clearTimeout(timerStateRef.current.fertigationTimer);
          setFertigationTimer(null);
        }
      return;
    }

    // Load timer state from localStorage
    try {
      const saved = localStorage.getItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
      if (saved) {
        const state = JSON.parse(saved);
        
        // If we have expectedEndTime, use it to calculate remaining time (device is source of truth)
        if (state.expectedEndTime) {
          const now = Date.now();
          const remainingFromEt = state.expectedEndTime - now;
          
          if (remainingFromEt > 0) {
            // Timer is still valid, restore state using et
            setIsFertigating(true);
            setIsPaused(state.isPaused || false);
            setSelectedRelay(state.selectedRelay);
            const now = Date.now();
            setStartTime(now);
            setRemainingTime(remainingFromEt);
            setCountdown(remainingFromEt);
            expectedEndTimeRef.current = state.expectedEndTime;
            
            // Recreate auto-off timeout if not paused
            if (!state.isPaused && deviceName) {
              if (timerStateRef.current.fertigationTimer) {
                clearTimeout(timerStateRef.current.fertigationTimer);
              }
              const relayNum = parseInt(state.selectedRelay, 10);
              const timer = setTimeout(() => {
                if (isManuallyStoppedRef.current) {
                  return;
                }
                publishRelayCommandRef.current(relayNum, false);
                setIsFertigating(false);
                setIsPaused(false);
                setRemainingTime(null);
                setStartTime(null);
                setCountdown(null);
                expectedEndTimeRef.current = null;
                localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
                toast({
                  title: "Timer Complete",
                  description: `Timer cycle finished`,
                });
              }, remainingFromEt);
              setFertigationTimer(timer);
            }
          } else {
            // Timer expired, clear it
            setIsFertigating(false);
            setIsPaused(false);
            setRemainingTime(null);
            setStartTime(null);
            setCountdown(null);
            expectedEndTimeRef.current = null;
            localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
          }
        } else if (state.startTime && state.remainingTime) {
          // Fallback: Use old calculation method if expectedEndTime not available
          let newRemaining: number;
          
          if (state.isPaused) {
            newRemaining = state.remainingTime;
          } else {
            const elapsed = Date.now() - state.startTime;
            newRemaining = state.remainingTime - elapsed;
          }
          
          if (newRemaining > 0) {
            setIsFertigating(true);
            setIsPaused(state.isPaused || false);
            setSelectedRelay(state.selectedRelay);
            const now = Date.now();
            setStartTime(now);
            setRemainingTime(newRemaining);
            setCountdown(newRemaining);
            
            if (!state.isPaused && deviceName) {
              if (timerStateRef.current.fertigationTimer) {
                clearTimeout(timerStateRef.current.fertigationTimer);
              }
              const relayNum = parseInt(state.selectedRelay, 10);
              const timer = setTimeout(() => {
                if (isManuallyStoppedRef.current) {
                  return;
                }
                publishRelayCommandRef.current(relayNum, false);
                setIsFertigating(false);
                setIsPaused(false);
                setRemainingTime(null);
                setStartTime(null);
                setCountdown(null);
                expectedEndTimeRef.current = null;
                localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
                toast({
                  title: "Timer Complete",
                  description: `Timer cycle finished`,
                });
              }, newRemaining);
              setFertigationTimer(timer);
            }
          } else {
            setIsFertigating(false);
            setIsPaused(false);
            setRemainingTime(null);
            setStartTime(null);
            setCountdown(null);
            localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
          }
        }
      }
    } catch (e) {
      console.error('Error loading timer state:', e);
    }
  }, [deviceName, selectedRelay, toast]);

  // Monitor for manually turned-on relays (persist state)
  // Check BOTH relays and automatically switch to the one that's ON
  useEffect(() => {
    if (!deviceName) {
      setIsManuallyOn(false);
      return;
    }
    
    const hasTimer = isFertigating || startTime !== null;
    
    // If timer is active, don't check for manual ON
    if (hasTimer) {
      setIsManuallyOn(false);
      return;
    }
    
    // Check all relays - switch to the one that's ON and maintain state
    if (relayState.relay1_output) {
      manuallyOnRelayRef.current = '1';
      setSelectedRelay((current) => current !== '1' ? '1' : current);
      shouldMaintainManualStateRef.current = true;
      setIsManuallyOn(true);
    } else if (relayState.relay2_output) {
      manuallyOnRelayRef.current = '2';
      setSelectedRelay((current) => current !== '2' ? '2' : current);
      shouldMaintainManualStateRef.current = true;
      setIsManuallyOn(true);
    } else if (relayState.relay3_output && plugAvailable) {
      manuallyOnRelayRef.current = '3';
      setSelectedRelay((current) => current !== '3' ? '3' : current);
      shouldMaintainManualStateRef.current = true;
      setIsManuallyOn(true);
    } else {
      // All relays are OFF - only clear if tracked relay is now OFF
      const relayThatWasOn = manuallyOnRelayRef.current;
      if (relayThatWasOn) {
        const stillOn = relayThatWasOn === '1' ? relayState.relay1_output
          : relayThatWasOn === '2' ? relayState.relay2_output
          : relayThatWasOn === '3' ? relayState.relay3_output
          : false;
        if (!stillOn) {
          if (!shouldMaintainManualStateRef.current) {
            setIsManuallyOn(false);
            manuallyOnRelayRef.current = null;
          }
        } else {
          shouldMaintainManualStateRef.current = true;
          setIsManuallyOn(true);
        }
      }
    }
  }, [deviceName, relayState.relay1_output, relayState.relay2_output, relayState.relay3_output, plugAvailable, isFertigating, startTime]);

  // Countdown timer effect
  useEffect(() => {
    if (!isFertigating || !startTime || !remainingTime) {
      return;
    }

    if (isPaused) {
      // When paused, keep the countdown value as is (don't update it)
      // The countdown should already be set to the correct remaining time
      return;
    }

    // Initialize countdown immediately to prevent showing wrong value on resume
    // This ensures the correct countdown is shown as soon as resume happens
    const elapsed = Date.now() - startTime;
    const initialRemaining = Math.max(0, remainingTime - elapsed);
    setCountdown(initialRemaining);

    const interval = setInterval(() => {
      if (startTime && remainingTime) {
        const elapsed = Date.now() - startTime;
        const newRemaining = Math.max(0, remainingTime - elapsed);
        setCountdown(newRemaining);
        
        if (newRemaining <= 0) {
          setCountdown(0);
          clearInterval(interval);
          setIsFertigating(false);
          setIsPaused(false);
          setRemainingTime(null);
          setStartTime(null);
          if (deviceName) {
            localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
          }
        }
      }
    }, 100);

    return () => clearInterval(interval);
  }, [isFertigating, isPaused, remainingTime, startTime, deviceName]);

  // Publish relay command in JSON format: {"r1": 1, "t": 30} or {"r1": 0}
  // duration is in seconds, only included when turning relay ON
  // Returns a promise that resolves when command is acknowledged
  const publishRelayCommand = async (
    relayNum: number, 
    state: boolean, 
    durationSeconds?: number,
    verifyAck: boolean = true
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
    const commandObj: any = { [relayKey]: state ? 1 : 0 };
    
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
  publishRelayCommandRef.current = publishRelayCommand;

  const handleRelayToggle = (relayNum: number, state: boolean) => {
    publishRelayCommand(relayNum, state);
  };

  const handleStart = async () => {
      // Clear any existing timeout to prevent multiple timers
      if (fertigationTimer) {
        clearTimeout(fertigationTimer);
        setFertigationTimer(null);
      }
      
      // Reset manual stop flag when starting new timer
      isManuallyStoppedRef.current = false;
      
    // Turn on relay based on selected relay
    const relayNum = parseInt(selectedRelay, 10);
    // Calculate duration in seconds for MQTT message
    const durationSeconds = Math.round(parseFloat(fertigationDuration) * 60);
    
    // Calculate duration in ms (support fractional minutes)
    const durationMs = Math.round(parseFloat(fertigationDuration) * 60 * 1000);
    
    // Send command and WAIT for acknowledgment before starting timer
    const commandSent = await publishRelayCommand(relayNum, true, durationSeconds, true);
    
    if (!commandSent) {
      toast({
        title: "Command Failed",
        description: "Failed to send relay command or no acknowledgment received. Please check connection.",
        variant: "destructive"
      });
      // Don't start timer if command failed or no ACK received
      return;
    }
    
    // Only start timer AFTER receiving acknowledgment
    // Record the exact time when ACK was received (for accurate timer sync)
    const ackReceivedTime = Date.now();
    
    // Start timer now that we've confirmed the relay is ON
    setIsFertigating(true);
    setIsPaused(false);
    setRemainingTime(durationMs);
    setStartTime(ackReceivedTime);
    setCountdown(durationMs);

    // Save timer state to localStorage
    // Note: expectedEndTime will be set when we receive et from device
    if (deviceName) {
      localStorage.setItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`, JSON.stringify({
        isFertigating: true,
        isPaused: false,
        selectedRelay,
        startTime: ackReceivedTime,
        remainingTime: durationMs
      }));
    }
      let durationLabel = '';
      const min = Math.floor(parseFloat(fertigationDuration));
      const sec = Math.round((parseFloat(fertigationDuration) - min) * 60);
      if (min === 0 && sec === 0) durationLabel = '0 second';
      else if (min === 0) durationLabel = `${sec} seconds`;
      else if (sec === 0) durationLabel = `${min} minute${min > 1 ? 's' : ''}`;
      else durationLabel = `${min} minute${min > 1 ? 's' : ''} ${sec} seconds`;
      
      toast({
      title: "Timer Started",
        description: `Running for ${durationLabel}`,
      });
    
    logActivity({ device: deviceName, category: 'relay', action: `${getRelayName(selectedRelay)} turned ON for ${durationLabel}`, detail: { relay: selectedRelay, duration: fertigationDuration } });

      // Set auto-off timer
      const timer = setTimeout(() => {
        // Check if timer was manually stopped - if so, don't show "Timer Complete"
        if (isManuallyStoppedRef.current) {
          return;
        }
        
        const relayNum = parseInt(selectedRelay, 10);
        publishRelayCommand(relayNum, false);
        setIsFertigating(false);
      setIsPaused(false);
      setRemainingTime(null);
      setStartTime(null);
      setCountdown(null);
      expectedEndTimeRef.current = null;
        // Clear timer state from localStorage
        if (deviceName) {
          localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
        }
        toast({
        title: "Timer Complete",
        description: `Timer cycle finished`,
      });
      
      logActivity({ device: deviceName, category: 'relay', action: `${getRelayName(selectedRelay)} turned OFF (timer complete)`, detail: { relay: selectedRelay } });
      }, durationMs);

      clearTimeout(fertigationTimer ?? undefined);
      setFertigationTimer(timer);
  };

  const handlePause = async () => {
    if (isPaused) {
      // Resume
      // Clear any existing timeout to prevent multiple timers
      if (fertigationTimer) {
        clearTimeout(fertigationTimer);
        setFertigationTimer(null);
      }
      
      // Reset manual stop flag when resuming
      isManuallyStoppedRef.current = false;
      
      if (remainingTime && remainingTime > 0) {
        const relayNum = parseInt(selectedRelay, 10);
        // Convert remaining time from ms to seconds for MQTT message
        const remainingSeconds = Math.round(remainingTime / 1000);
        
        // Send command and verify acknowledgment
        const commandSent = await publishRelayCommand(relayNum, true, remainingSeconds, true);
        
        if (!commandSent) {
          toast({
            title: "Resume Failed",
            description: "Failed to resume relay. Please check connection.",
            variant: "destructive"
          });
          // Revert to paused state
          setIsPaused(true);
          setIsFertigating(true);
          return;
        }
        
        // CRITICAL: Set startTime and countdown BEFORE setting isPaused to false
        // This prevents the countdown effect from running with stale data
        const now = Date.now();
        setStartTime(now);
        setCountdown(remainingTime);
        
        // Now set isFertigating and isPaused after countdown is set
        // This ensures the countdown effect uses the correct values
        setIsFertigating(true);
        setIsPaused(false);
        
        // CRITICAL FIX: Save resumed state to localStorage
        // Note: expectedEndTime will be updated when we receive et from device
        if (deviceName) {
          const saved = localStorage.getItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
          const existingState = saved ? JSON.parse(saved) : {};
          localStorage.setItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`, JSON.stringify({
            ...existingState,
            isFertigating: true,
            isPaused: false,
            selectedRelay,
            startTime: now,
            remainingTime: remainingTime
          }));
        }
        
        const timer = setTimeout(() => {
          // Check if timer was manually stopped - if so, don't show "Timer Complete"
          if (isManuallyStoppedRef.current) {
            return;
          }
          
          publishRelayCommand(relayNum, false);
        setIsFertigating(false);
      setIsPaused(false);
      setRemainingTime(null);
      setStartTime(null);
      setCountdown(null);
      expectedEndTimeRef.current = null;
        // Clear timer state from localStorage
        if (deviceName) {
          localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
        }
        toast({
          title: "Timer Complete",
          description: `Timer cycle finished`,
        });
        }, remainingTime);

        clearTimeout(fertigationTimer ?? undefined);
        setFertigationTimer(timer);
        logActivity({ device: deviceName, category: 'relay', action: `${getRelayName(selectedRelay)} resumed`, detail: { relay: selectedRelay } });
      }
    } else {
      // Pause
      // IMPORTANT: Keep isFertigating as true so buttons remain visible
      // Set isPaused FIRST to stop the countdown effect from running
      // This prevents the effect from recalculating when we update remainingTime
      setIsPaused(true);
      // Ensure isFertigating stays true when paused
      setIsFertigating(true);
      
      if (fertigationTimer) {
        clearTimeout(fertigationTimer);
        setFertigationTimer(null);
      }
      
      // Capture the current countdown value as the remaining time
      // This is the exact time remaining at the moment of pause
      // Use countdown if available, otherwise fall back to remainingTime
      const pausedRemainingTime = countdown !== null && countdown > 0 ? countdown : (remainingTime || 0);
      
      // Update remainingTime to the current countdown value
      // This will be used when resuming to continue from the correct point
      // Since isPaused is already true, the countdown effect won't recalculate
      setRemainingTime(pausedRemainingTime);
      // Keep countdown at its current value (don't reset it)
      
      const relayNum = parseInt(selectedRelay, 10);
      
      // Send command to turn off relay (pause)
      const commandSent = await publishRelayCommand(relayNum, false, undefined, true);
      
      if (!commandSent) {
        toast({
          title: "Pause Failed",
          description: "Failed to pause relay. Please check connection.",
          variant: "destructive"
        });
        // Revert pause state
        setIsPaused(false);
        return;
      }
      
      // Update timer state in localStorage
      // Preserve expectedEndTime if it exists
      if (deviceName && startTime && pausedRemainingTime > 0) {
        const saved = localStorage.getItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
        const existingState = saved ? JSON.parse(saved) : {};
        localStorage.setItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`, JSON.stringify({
          ...existingState,
          isFertigating: true,
          isPaused: true,
          selectedRelay,
          startTime: startTime,
          remainingTime: pausedRemainingTime
        }));
      }
      logActivity({ device: deviceName, category: 'relay', action: `${getRelayName(selectedRelay)} paused`, detail: { relay: selectedRelay } });
    }
  };

  const handleStop = async () => {
      // Set flag to prevent "Timer Complete" notification
      isManuallyStoppedRef.current = true;
      
      if (fertigationTimer) {
        clearTimeout(fertigationTimer);
        setFertigationTimer(null);
      }
      
      const relayNum = parseInt(selectedRelay, 10);
      
      // Send command to turn off relay and verify acknowledgment
      const commandSent = await publishRelayCommand(relayNum, false, undefined, true);
      
      if (!commandSent) {
        toast({
          title: "Stop Failed",
          description: "Failed to stop relay. Please check connection.",
          variant: "destructive"
        });
        // Still clear the timer state even if command failed
      }
      setIsFertigating(false);
      setIsPaused(false);
      shouldMaintainManualStateRef.current = false;
      setIsManuallyOn(false); // Clear manual flag when stopping
      manuallyOnRelayRef.current = null; // Clear the ref
      setRemainingTime(null);
      setStartTime(null);
      setCountdown(null);
      expectedEndTimeRef.current = null;
    // Clear timer state from localStorage
    if (deviceName) {
      localStorage.removeItem(`${STORAGE_KEYS.TIMER_STATE_PREFIX}${deviceName}`);
    }
      
    logActivity({ device: deviceName, category: 'relay', action: `${getRelayName(selectedRelay)} turned OFF`, detail: { relay: selectedRelay } });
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
              const autoActiveStates = ['pre_mix', 'dosing', 'post_mix'];
              const isAutoActive = autoDosingInfo && autoActiveStates.includes(autoDosingInfo.state);
              const isAutoCooldown = autoDosingInfo?.state === 'cooldown';
              const isAutoSettling = autoDosingInfo?.state === 'stabilising';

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

              if (isAutoActive) {
                const r1ms = msRemaining(r1EndMs);
                const r2ms = msRemaining(r2EndMs);
                const timeMs = r1ms ?? r2ms;
                return (
                  <div className="text-right leading-none">
                    <div className="flex items-center justify-end gap-1.5 mb-0.5">
                      <span className="text-[11px] font-medium text-muted-foreground">Auto</span>
                      <div className="auto-dosing-loader"><div /><div /><div /><div /></div>
                    </div>
                    <div className="text-xl font-bold tabular-nums text-primary">
                      {timeMs ? fmt(timeMs) : '—'}
                    </div>
                  </div>
                );
              }

              if (isAutoCooldown || isAutoSettling) {
                return (
                  <div className="text-right leading-none">
                    <div className="flex items-center justify-end gap-1.5 mb-0.5">
                      <span className="text-[11px] font-medium text-muted-foreground">Auto</span>
                      <div className="auto-dosing-loader"><div /><div /><div /><div /></div>
                    </div>
                    <div className="text-sm font-medium text-muted-foreground">
                      {isAutoCooldown ? 'Cooldown' : 'Settling'}
                    </div>
                  </div>
                );
              }

              // Manual timer — unchanged behaviour
              if (isFertigating && countdown !== null) {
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
        <div className="p-5 rounded-xl border border-gray-300 bg-muted/30">
          <h3 className="text-lg font-bold text-foreground mb-4">
            Timer-based Control
          </h3>
          
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div>
              <label className={`text-sm font-semibold mb-2 block ${(() => {
                const selectedRelayNum = parseInt(selectedRelay, 10);
                const selectedRelayKey = `relay${selectedRelayNum}_output` as keyof RelayState;
                const relayIsOnManually = relayState[selectedRelayKey] && !isFertigating && !startTime;
                return (isFertigating || relayIsOnManually) ? 'text-muted-foreground' : 'text-foreground';
              })()}`}>
                Relay
              </label>
              <Select 
                value={selectedRelay} 
                onValueChange={(value) => {
                  setSelectedRelay(value);
                  // When relay changes, the monitoring useEffect will handle isManuallyOn
                  // Don't set it here to avoid conflicts
                }}
                disabled={isFertigating || isManuallyOn}
              >
                <SelectTrigger className={`bg-card border-2 border-border ${(isFertigating || isManuallyOn) ? 'opacity-50 cursor-not-allowed' : ''}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {!isAutoDosingEnabled && (
                    <SelectItem value="1">{relayNames['1'] || 'Relay 1'}</SelectItem>
                  )}
                  {!(isAutoDosingEnabled && isMixingPumpEnabled) && (
                    <SelectItem value="2">{relayNames['2'] || 'Relay 2'}</SelectItem>
                  )}
                  {plugAvailable && (
                    <SelectItem value="3">{plugLabel}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            
            <div>
              <label className={`text-sm font-semibold mb-2 block ${(isFertigating || isManuallyOn) ? 'text-muted-foreground' : 'text-foreground'}`}>
              Duration
            </label>
              <Select value={fertigationDuration} onValueChange={setFertigationDuration} disabled={isFertigating || isManuallyOn}>
                <SelectTrigger className={`bg-card border-2 border-border ${(isFertigating || isManuallyOn) ? 'opacity-50 cursor-not-allowed' : ''}`}>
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
            const showControls = isFertigating || isManuallyOn;

            if (showControls) {
              return (
                <div className="flex gap-3">
                  <Button
                    onClick={handlePause}
                    disabled={isManuallyOn} // Disable pause when relay is ON manually
                    className="flex-1 py-6 text-lg font-bold shadow-lg transition-all duration-300 border border-gray-600 bg-amber-500 text-white hover:bg-amber-600 hover:opacity-90 active:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isPaused ? (
                      <Play className="h-5 w-5 mr-2" />
                    ) : (
                      <Pause className="h-5 w-5 mr-2" />
                    )}
                    {isPaused ? 'Resume' : 'Pause'}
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

            const plugOffline = selectedRelay === '3' && plugAvailable && plugOnline === false;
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