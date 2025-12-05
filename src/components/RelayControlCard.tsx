import React, { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Power, Sliders, Activity, Droplets, Play, Pause, Square, Save } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { logActivity } from '@/components/ActivityCard';
import { getDeviceDosingTime, saveDeviceDosingTime } from '@/lib/supabase';
import mqtt from 'mqtt';

interface RelayState {
  relay1_input: boolean;
  relay2_input: boolean;
  relay3_input: boolean;
  relay4_input: boolean;
  relay1_output: boolean;
  relay2_output: boolean;
  relay3_output: boolean;
  relay4_output: boolean;
  synced: boolean;
}

interface RelayControlCardProps {
  deviceMAC: string | null;
  deviceName: string | null;
  autoDosingEnabled?: boolean;
  onAutoDosingChange?: (enabled: boolean) => void;
}

// Use secure WebSocket (wss://) in production (Railway, HTTPS), plain ws in development
const MQTT_BROKER = import.meta.env.PROD
  ? 'wss://broker.emqx.io:8084/mqtt'
  : 'ws://broker.emqx.io:8083/mqtt';

// Derive 6 alphanumeric characters from device name (last 6 chars)
function deriveMacFromDeviceName(deviceName: string | null): string | null {
  if (!deviceName) return null;
  const suffix = deviceName.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toLowerCase();
  if (!suffix || suffix.length !== 6) return null;
  return suffix;
}

const RelayControlCard: React.FC<RelayControlCardProps> = ({ deviceMAC, deviceName, autoDosingEnabled: propAutoDosingEnabled, onAutoDosingChange }) => {
  const [mqttClient, setMqttClient] = useState<any>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [relayState, setRelayState] = useState<RelayState>({
    relay1_input: false,
    relay2_input: false,
    relay3_input: false,
    relay4_input: false,
    relay1_output: false,
    relay2_output: false,
    relay3_output: false,
    relay4_output: false,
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
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isDosingTimeDialogOpen, setIsDosingTimeDialogOpen] = useState(false);
  const [dosingTime, setDosingTime] = useState<number>(30); // Default to 30s
  const [isLoadingDosingTime, setIsLoadingDosingTime] = useState(false);
  
  // Refs to track timer state for MQTT message handler
  const timerStateRef = useRef({ isFertigating, isPaused, selectedRelay, startTime, remainingTime, fertigationTimer });
  // Ref to track if timer was manually stopped (prevents "Timer Complete" notification)
  const isManuallyStoppedRef = useRef(false);
  
  // Update refs when state changes
  useEffect(() => {
    timerStateRef.current = { isFertigating, isPaused, selectedRelay, startTime, remainingTime, fertigationTimer };
  }, [isFertigating, isPaused, selectedRelay, startTime, remainingTime, fertigationTimer]);
  
  // Relay names state - load from localStorage or use defaults
  const [relayNames, setRelayNames] = useState<{ [key: string]: string }>(() => {
    const saved = localStorage.getItem('relayNames');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return { '1': 'Relay 1', '2': 'Relay 2', '3': 'Relay 3', '4': 'Relay 4' };
      }
    }
    return { '1': 'Relay 1', '2': 'Relay 2', '3': 'Relay 3', '4': 'Relay 4' };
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

  // Load dosing_time when device changes
  useEffect(() => {
    if (deviceName) {
      loadDosingTime();
    }
  }, [deviceName]);

  const loadDosingTime = async () => {
    if (!deviceName) return;
    setIsLoadingDosingTime(true);
    try {
      const result = await getDeviceDosingTime(deviceName);
      if (result.success && result.dosing_time !== undefined) {
        setDosingTime(result.dosing_time);
      }
    } catch (error) {
      console.error('Error loading dosing time:', error);
    } finally {
      setIsLoadingDosingTime(false);
    }
  };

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
        setIsDosingTimeDialogOpen(false);
        logActivity('relay', `Dosing time set to ${dosingTime}s`, {
          dosing_time: dosingTime
        });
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
        description: "An unexpected error occurred",
        variant: "destructive"
      });
    } finally {
      setIsLoadingDosingTime(false);
    }
  };

  const handleDosingTimeDialogOpen = async (open: boolean) => {
    setIsDosingTimeDialogOpen(open);
    if (open && deviceName) {
      // Load current dosing_time when opening dialog
      await loadDosingTime();
    }
  };
  
  const { toast } = useToast();

  // Connect to MQTT broker
  useEffect(() => {
    // Derive MAC suffix from device name
    const macSuffix = deriveMacFromDeviceName(deviceName);
    if (!macSuffix) {
      return;
    }

    const MQTT_TOPIC_RELAY_UPDATE = `am100/${macSuffix}/relay_update`;
    const MQTT_TOPIC_RELAY_STATUS = `am100/${macSuffix}/relay_status`;
    
    const client = mqtt.connect(MQTT_BROKER, {
      clientId: `relay_control_${Math.random().toString(16).slice(2, 8)}`,
      clean: true,
      reconnectPeriod: 5000,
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
      if (topic === MQTT_TOPIC_RELAY_STATUS) {
        try {
          const data = JSON.parse(message.toString());
          
          // Parse relay status from JSON format: {"r1": 0, "r2": 1, ...}
          // Update only the relays that are present in the message, preserve others
          setRelayState((prevState) => {
            const newState = {
              relay1_input: data.r1 !== undefined ? data.r1 === 1 : prevState.relay1_input,
              relay2_input: data.r2 !== undefined ? data.r2 === 1 : prevState.relay2_input,
              relay3_input: data.r3 !== undefined ? data.r3 === 1 : prevState.relay3_input,
              relay4_input: data.r4 !== undefined ? data.r4 === 1 : prevState.relay4_input,
              relay1_output: data.r1 !== undefined ? data.r1 === 1 : prevState.relay1_output,
              relay2_output: data.r2 !== undefined ? data.r2 === 1 : prevState.relay2_output,
              relay3_output: data.r3 !== undefined ? data.r3 === 1 : prevState.relay3_output,
              relay4_output: data.r4 !== undefined ? data.r4 === 1 : prevState.relay4_output,
              synced: true
            };

            // Check timer state using refs (current values)
            const timerState = timerStateRef.current;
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
                if (timerState.fertigationTimer) {
                  clearTimeout(timerState.fertigationTimer);
                  setFertigationTimer(null);
                }
                if (deviceName) {
                  localStorage.removeItem(`timer_state_${deviceName}`);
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
                    publishRelayCommand(relayNum, false);
                    setIsFertigating(false);
                    setIsPaused(false);
                    setRemainingTime(null);
                    setStartTime(null);
                    setCountdown(null);
                    localStorage.removeItem(`timer_state_${deviceName}`);
                  }, newRemaining);
                  setFertigationTimer(timer);
                } else {
                  // Timer expired, turn off relay
                  const relayNum = parseInt(timerState.selectedRelay, 10);
                  publishRelayCommand(relayNum, false);
                  setRemainingTime(null);
                  setStartTime(null);
                  localStorage.removeItem(`timer_state_${deviceName}`);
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
      if (fertigationTimer) {
        clearTimeout(fertigationTimer);
        setFertigationTimer(null);
      }
      return;
    }

    // Load timer state from localStorage
    try {
      const saved = localStorage.getItem(`timer_state_${deviceName}`);
      if (saved) {
        const state = JSON.parse(saved);
        // Check if timer is still valid (not expired)
        if (state.startTime && state.remainingTime) {
          let newRemaining: number;
          
          if (state.isPaused) {
            // If paused, remainingTime is already correct - don't subtract elapsed time
            // The timer was paused, so the remaining time should stay the same
            newRemaining = state.remainingTime;
          } else {
            // If not paused, calculate elapsed time and subtract it
            const elapsed = Date.now() - state.startTime;
            newRemaining = state.remainingTime - elapsed;
          }
          
          if (newRemaining > 0) {
            // Timer is still valid, restore state
            // IMPORTANT: Set isFertigating to true if timer was active (even if paused)
            // This ensures the pause/resume buttons are visible
            setIsFertigating(true);
            setIsPaused(state.isPaused || false);
            setSelectedRelay(state.selectedRelay);
            // CRITICAL FIX: Set startTime to NOW, not the original startTime
            // This prevents double-counting elapsed time in the countdown effect
            const now = Date.now();
            setStartTime(now);
            setRemainingTime(newRemaining);
            setCountdown(newRemaining);
            
            // CRITICAL FIX: If timer is not paused, recreate the auto-off timeout
            // This ensures the relay turns off at the correct time even after navigation
            if (!state.isPaused && deviceName) {
              // Clear any existing timeout first
              if (fertigationTimer) {
                clearTimeout(fertigationTimer);
              }
              const relayNum = parseInt(state.selectedRelay, 10);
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
                localStorage.removeItem(`timer_state_${deviceName}`);
                toast({
                  title: "Timer Complete",
                  description: `Timer cycle finished`,
                });
              }, newRemaining);
              setFertigationTimer(timer);
            }
          } else {
            // Timer expired, clear it
            setIsFertigating(false);
            setIsPaused(false);
            setRemainingTime(null);
            setStartTime(null);
            setCountdown(null);
            localStorage.removeItem(`timer_state_${deviceName}`);
          }
        }
      }
    } catch (e) {
      console.error('Error loading timer state:', e);
    }
  }, [deviceName]);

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
            localStorage.removeItem(`timer_state_${deviceName}`);
          }
        }
      }
    }, 100);

    return () => clearInterval(interval);
  }, [isFertigating, isPaused, remainingTime, startTime, deviceName]);

  // Publish relay command in JSON format: {"r1": 1, "t": 30} or {"r1": 0}
  // duration is in seconds, only included when turning relay ON
  const publishRelayCommand = (relayNum: number, state: boolean, durationSeconds?: number) => {
    const macSuffix = deriveMacFromDeviceName(deviceName);
    if (!mqttClient || !isConnected || !macSuffix) {
      toast({
        title: "Not Connected",
        description: "MQTT connection not established or no device selected",
        variant: "destructive"
      });
      return;
    }

    const MQTT_TOPIC_RELAY_UPDATE = `am100/${macSuffix}/relay_update`;
    const relayKey = `r${relayNum}`;
    
    // Build command object
    const commandObj: any = { [relayKey]: state ? 1 : 0 };
    
    // Include duration (in seconds) when turning relay ON
    if (state && durationSeconds !== undefined && durationSeconds > 0) {
      commandObj.t = durationSeconds;
    }
    
    const command = JSON.stringify(commandObj);

    mqttClient.publish(MQTT_TOPIC_RELAY_UPDATE, command, { qos: 0 }, (err: any) => {
      if (err) {
        console.error('❌ Failed to publish relay command:', err);
        toast({
          title: "Command Failed",
          description: `Failed to send relay command`,
          variant: "destructive"
        });
      }
    });
  };

  const handleRelayToggle = (relayNum: number, state: boolean) => {
    publishRelayCommand(relayNum, state);
  };

  const handleStart = () => {
      // Clear any existing timeout to prevent multiple timers
      if (fertigationTimer) {
        clearTimeout(fertigationTimer);
        setFertigationTimer(null);
      }
      
      // Reset manual stop flag when starting new timer
      isManuallyStoppedRef.current = false;
      
      setIsFertigating(true);
    setIsPaused(false);
      
    // Turn on relay based on selected relay
    const relayNum = parseInt(selectedRelay, 10);
    // Calculate duration in seconds for MQTT message
    const durationSeconds = Math.round(parseFloat(fertigationDuration) * 60);
    publishRelayCommand(relayNum, true, durationSeconds);
      
      // Calculate duration in ms (support fractional minutes)
      const durationMs = Math.round(parseFloat(fertigationDuration) * 60 * 1000);
    setRemainingTime(durationMs);
    const now = Date.now();
    setStartTime(now);
    setCountdown(durationMs);

    // Save timer state to localStorage
    if (deviceName) {
      localStorage.setItem(`timer_state_${deviceName}`, JSON.stringify({
        isFertigating: true,
        isPaused: false,
        selectedRelay,
        startTime: now,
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
    
    // Log activity
    logActivity('relay', `${getRelayName(selectedRelay)} turned ON for ${durationLabel}`, {
      relay: selectedRelay,
      duration: fertigationDuration
    });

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
        // Clear timer state from localStorage
        if (deviceName) {
          localStorage.removeItem(`timer_state_${deviceName}`);
        }
        toast({
        title: "Timer Complete",
        description: `Timer cycle finished`,
      });
      
      // Log activity
      logActivity('relay', `${getRelayName(selectedRelay)} turned OFF (timer complete)`, {
        relay: selectedRelay
        });
      }, durationMs);
      
      setFertigationTimer(timer);
  };

  const handlePause = () => {
    if (isPaused) {
      // Resume
      // Clear any existing timeout to prevent multiple timers
      if (fertigationTimer) {
        clearTimeout(fertigationTimer);
        setFertigationTimer(null);
      }
      
      // Reset manual stop flag when resuming
      isManuallyStoppedRef.current = false;
      
      // Ensure isFertigating is true when resuming
      setIsFertigating(true);
      setIsPaused(false);
      if (remainingTime && remainingTime > 0) {
        const relayNum = parseInt(selectedRelay, 10);
        // Convert remaining time from ms to seconds for MQTT message
        const remainingSeconds = Math.round(remainingTime / 1000);
        publishRelayCommand(relayNum, true, remainingSeconds);
        
        // Update start time to now so the countdown calculation works correctly
        // The remainingTime is already set to the correct value from pause
        const now = Date.now();
        setStartTime(now);
        setCountdown(remainingTime); // Set countdown to the preserved remaining time
        
        // CRITICAL FIX: Save resumed state to localStorage
        // This ensures that if user navigates away, the resumed state is preserved
        if (deviceName) {
          localStorage.setItem(`timer_state_${deviceName}`, JSON.stringify({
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
          // Clear timer state from localStorage
          if (deviceName) {
            localStorage.removeItem(`timer_state_${deviceName}`);
          }
          toast({
            title: "Timer Complete",
            description: `Timer cycle finished`,
          });
        }, remainingTime);
        
        setFertigationTimer(timer);
        toast({
          title: "Timer Resumed",
          description: "Timer continues",
        });
        
        // Log activity
        logActivity('relay', `${getRelayName(selectedRelay)} resumed`, {
          relay: selectedRelay
        });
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
      publishRelayCommand(relayNum, false);
      
      // Update timer state in localStorage
      if (deviceName && startTime && pausedRemainingTime > 0) {
        localStorage.setItem(`timer_state_${deviceName}`, JSON.stringify({
          isFertigating: true,
          isPaused: true,
          selectedRelay,
          startTime: startTime, // Keep original startTime for reference
          remainingTime: pausedRemainingTime // Store the exact remaining time at pause
        }));
      }
      toast({
        title: "Timer Paused",
        description: "Timer paused",
      });
      
      // Log activity
      logActivity('relay', `${getRelayName(selectedRelay)} paused`, {
        relay: selectedRelay
      });
    }
  };

  const handleStop = () => {
      // Set flag to prevent "Timer Complete" notification
      isManuallyStoppedRef.current = true;
      
      if (fertigationTimer) {
        clearTimeout(fertigationTimer);
        setFertigationTimer(null);
      }
      
      const relayNum = parseInt(selectedRelay, 10);
      publishRelayCommand(relayNum, false);
      setIsFertigating(false);
    setIsPaused(false);
    setRemainingTime(null);
    setStartTime(null);
    setCountdown(null);
    // Clear timer state from localStorage
    if (deviceName) {
      localStorage.removeItem(`timer_state_${deviceName}`);
    }
      
      toast({
      title: "Timer Stopped",
      description: "Timer stopped",
        variant: "destructive"
      });
    
    // Log activity
    logActivity('relay', `${getRelayName(selectedRelay)} turned OFF`, {
      relay: selectedRelay
    });
  };

  const handleToggleAutoDosing = () => {
    const newValue = !isAutoDosingEnabled;
    setIsAutoDosingEnabled(newValue);
    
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

    logActivity('relay', `Auto-Dosing ${newValue ? 'enabled' : 'disabled'}`, {
      autoDosing: newValue,
    });
  };

  const relays = [
    { num: 1, name: relayNames['1'] || 'Relay 1', output: relayState.relay1_output },
    { num: 2, name: relayNames['2'] || 'Relay 2', output: relayState.relay2_output },
    { num: 3, name: relayNames['3'] || 'Relay 3', output: relayState.relay3_output },
    { num: 4, name: relayNames['4'] || 'Relay 4', output: relayState.relay4_output },
  ];

  const handleDialogOpenChange = (open: boolean) => {
    setIsDialogOpen(open);
    if (open) {
      // Reset edit names to current names when opening
      setEditRelayNames(relayNames);
    }
  };

  const handleSaveRelayNames = () => {
    setRelayNames(editRelayNames);
    localStorage.setItem('relayNames', JSON.stringify(editRelayNames));
    setIsDialogOpen(false);
    toast({
      title: "Relay names saved",
      description: "Relay names have been updated successfully",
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
            <div>
                <CardTitle className="text-xl font-bold text-foreground">
                Manual Control
              </CardTitle>
            </div>
          </div>
            {isFertigating && countdown !== null && (() => {
              const minutes = Math.floor(countdown / 60000);
              const seconds = Math.floor((countdown % 60000) / 1000);
              // Only turn red when 0 minutes and <= 10 seconds
              const isLowTime = minutes === 0 && seconds <= 10;
              return (
                <div className={`text-2xl font-bold tabular-nums ${isLowTime ? 'text-destructive' : 'text-primary'}`}>
                  {minutes}:{seconds.toString().padStart(2, '0')}
                </div>
              );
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
              <label className={`text-sm font-semibold mb-2 block ${isFertigating ? 'text-muted-foreground' : 'text-foreground'}`}>
                Relay
              </label>
              <Select value={selectedRelay} onValueChange={setSelectedRelay} disabled={isFertigating}>
                <SelectTrigger className={`bg-card border-2 border-border ${isFertigating ? 'opacity-50 cursor-not-allowed' : ''}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">{relayNames['1'] || 'Relay 1'}</SelectItem>
                  <SelectItem value="2">{relayNames['2'] || 'Relay 2'}</SelectItem>
                  <SelectItem value="3">{relayNames['3'] || 'Relay 3'}</SelectItem>
                  <SelectItem value="4">{relayNames['4'] || 'Relay 4'}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            
            <div>
              <label className={`text-sm font-semibold mb-2 block ${isFertigating ? 'text-muted-foreground' : 'text-foreground'}`}>
              Duration
            </label>
              <Select value={fertigationDuration} onValueChange={setFertigationDuration} disabled={isFertigating}>
                <SelectTrigger className={`bg-card border-2 border-border ${isFertigating ? 'opacity-50 cursor-not-allowed' : ''}`}>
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
                  <SelectItem value="15.5">15.5 minutes</SelectItem>
                  <SelectItem value="16">16 minutes</SelectItem>
                  <SelectItem value="16.5">16.5 minutes</SelectItem>
                  <SelectItem value="17">17 minutes</SelectItem>
                  <SelectItem value="17.5">17.5 minutes</SelectItem>
                  <SelectItem value="18">18 minutes</SelectItem>
                  <SelectItem value="18.5">18.5 minutes</SelectItem>
                  <SelectItem value="19">19 minutes</SelectItem>
                  <SelectItem value="19.5">19.5 minutes</SelectItem>
                  <SelectItem value="20">20 minutes</SelectItem>
                  <SelectItem value="20.5">20.5 minutes</SelectItem>
                  <SelectItem value="21">21 minutes</SelectItem>
                  <SelectItem value="21.5">21.5 minutes</SelectItem>
                  <SelectItem value="22">22 minutes</SelectItem>
                  <SelectItem value="22.5">22.5 minutes</SelectItem>
                  <SelectItem value="23">23 minutes</SelectItem>
                  <SelectItem value="23.5">23.5 minutes</SelectItem>
                  <SelectItem value="24">24 minutes</SelectItem>
                  <SelectItem value="24.5">24.5 minutes</SelectItem>
                  <SelectItem value="25">25 minutes</SelectItem>
                  <SelectItem value="25.5">25.5 minutes</SelectItem>
                  <SelectItem value="26">26 minutes</SelectItem>
                  <SelectItem value="26.5">26.5 minutes</SelectItem>
                  <SelectItem value="27">27 minutes</SelectItem>
                  <SelectItem value="27.5">27.5 minutes</SelectItem>
                  <SelectItem value="28">28 minutes</SelectItem>
                  <SelectItem value="28.5">28.5 minutes</SelectItem>
                  <SelectItem value="29">29 minutes</SelectItem>
                  <SelectItem value="29.5">29.5 minutes</SelectItem>
                  <SelectItem value="30">30 minutes</SelectItem>
                  <SelectItem value="30.5">30.5 minutes</SelectItem>
                  <SelectItem value="31">31 minutes</SelectItem>
                  <SelectItem value="31.5">31.5 minutes</SelectItem>
                  <SelectItem value="32">32 minutes</SelectItem>
                  <SelectItem value="32.5">32.5 minutes</SelectItem>
                  <SelectItem value="33">33 minutes</SelectItem>
                  <SelectItem value="33.5">33.5 minutes</SelectItem>
                  <SelectItem value="34">34 minutes</SelectItem>
                  <SelectItem value="34.5">34.5 minutes</SelectItem>
                  <SelectItem value="35">35 minutes</SelectItem>
                  <SelectItem value="35.5">35.5 minutes</SelectItem>
                  <SelectItem value="36">36 minutes</SelectItem>
                  <SelectItem value="36.5">36.5 minutes</SelectItem>
                  <SelectItem value="37">37 minutes</SelectItem>
                  <SelectItem value="37.5">37.5 minutes</SelectItem>
                  <SelectItem value="38">38 minutes</SelectItem>
                  <SelectItem value="38.5">38.5 minutes</SelectItem>
                  <SelectItem value="39">39 minutes</SelectItem>
                  <SelectItem value="39.5">39.5 minutes</SelectItem>
                  <SelectItem value="40">40 minutes</SelectItem>
                  <SelectItem value="40.5">40.5 minutes</SelectItem>
                  <SelectItem value="41">41 minutes</SelectItem>
                  <SelectItem value="41.5">41.5 minutes</SelectItem>
                  <SelectItem value="42">42 minutes</SelectItem>
                  <SelectItem value="42.5">42.5 minutes</SelectItem>
                  <SelectItem value="43">43 minutes</SelectItem>
                  <SelectItem value="43.5">43.5 minutes</SelectItem>
                  <SelectItem value="44">44 minutes</SelectItem>
                  <SelectItem value="44.5">44.5 minutes</SelectItem>
                  <SelectItem value="45">45 minutes</SelectItem>
                  <SelectItem value="45.5">45.5 minutes</SelectItem>
                  <SelectItem value="46">46 minutes</SelectItem>
                  <SelectItem value="46.5">46.5 minutes</SelectItem>
                  <SelectItem value="47">47 minutes</SelectItem>
                  <SelectItem value="47.5">47.5 minutes</SelectItem>
                  <SelectItem value="48">48 minutes</SelectItem>
                  <SelectItem value="48.5">48.5 minutes</SelectItem>
                  <SelectItem value="49">49 minutes</SelectItem>
                  <SelectItem value="49.5">49.5 minutes</SelectItem>
                  <SelectItem value="50">50 minutes</SelectItem>
                  <SelectItem value="50.5">50.5 minutes</SelectItem>
                  <SelectItem value="51">51 minutes</SelectItem>
                  <SelectItem value="51.5">51.5 minutes</SelectItem>
                  <SelectItem value="52">52 minutes</SelectItem>
                  <SelectItem value="52.5">52.5 minutes</SelectItem>
                  <SelectItem value="53">53 minutes</SelectItem>
                  <SelectItem value="53.5">53.5 minutes</SelectItem>
                  <SelectItem value="54">54 minutes</SelectItem>
                  <SelectItem value="54.5">54.5 minutes</SelectItem>
                  <SelectItem value="55">55 minutes</SelectItem>
                  <SelectItem value="55.5">55.5 minutes</SelectItem>
                  <SelectItem value="56">56 minutes</SelectItem>
                  <SelectItem value="56.5">56.5 minutes</SelectItem>
                  <SelectItem value="57">57 minutes</SelectItem>
                  <SelectItem value="57.5">57.5 minutes</SelectItem>
                  <SelectItem value="58">58 minutes</SelectItem>
                  <SelectItem value="58.5">58.5 minutes</SelectItem>
                  <SelectItem value="59">59 minutes</SelectItem>
                  <SelectItem value="59.5">59.5 minutes</SelectItem>
                  <SelectItem value="60">60 minutes</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {isFertigating ? (
            <div className="flex gap-3">
              <Button
                onClick={handlePause}
                className="flex-1 py-6 text-lg font-bold shadow-lg transition-all duration-300 border border-gray-600 hover:opacity-90 active:opacity-90"
                style={{
                  backgroundColor: isPaused ? '#0900E5' : '#0900E5',
                  color: 'white',
                  borderColor: '#4B5563'
                }}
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
          ) : (
            <Button
              onClick={handleStart}
              className="w-full py-6 text-lg font-bold shadow-lg transition-all duration-300 border border-gray-600 bg-primary text-primary-foreground hover:opacity-90 active:opacity-90"
              style={{
                borderColor: '#4B5563'
              }}
            >
              <Play className="h-5 w-5 mr-2" />
              Start
            </Button>
          )}
                  </div>
                </div>
                
        {/* Auto-Dosing Toggle */}
        <div className="px-4 py-3 rounded-xl border border-gray-300 bg-card mt-4">
          <div className="flex items-center justify-between gap-4">
            <Dialog open={isDosingTimeDialogOpen} onOpenChange={handleDosingTimeDialogOpen}>
              <DialogTrigger asChild>
                <h3 className="text-base font-semibold text-foreground cursor-pointer hover:text-primary transition-colors">
                  Auto-Dosing
                </h3>
              </DialogTrigger>
              <DialogContent className="sm:max-w-sm">
                <DialogHeader>
                  <DialogTitle>Configure Auto-Dosing</DialogTitle>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div>
                    <Label htmlFor="dosing-time" className="text-sm font-semibold mb-2 block">
                      Dosing time (s)
                    </Label>
                    <Select 
                      value={dosingTime.toString()} 
                      onValueChange={(value) => setDosingTime(parseInt(value, 10))}
                      disabled={isLoadingDosingTime}
                    >
                      <SelectTrigger className="bg-card border-2 border-border">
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
                  <div className="flex gap-3 pt-2">
                    <Button 
                      variant="outline" 
                      onClick={() => setIsDosingTimeDialogOpen(false)} 
                      className="flex-1 border-slate-300"
                      disabled={isLoadingDosingTime}
                    >
                      Cancel
                    </Button>
                    <Button 
                      onClick={handleSaveDosingTime} 
                      className="flex-1 bg-primary text-primary-foreground hover:opacity-90 border-slate-300"
                      disabled={isLoadingDosingTime}
                    >
                      {isLoadingDosingTime ? 'Saving...' : 'Save'}
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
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
          <DialogTitle className="flex flex-col text-xl font-bold text-foreground">
            <span className="text-lg font-semibold text-foreground">Manual Control</span>
            <span className="text-sm font-medium text-muted-foreground mt-0.5">Customize relay names</span>
          </DialogTitle>
        </DialogHeader>
        
        <div className="space-y-4 py-4">
          <div className="flex items-center gap-4">
            <Label htmlFor="relay-1" className="text-base font-semibold text-foreground w-20">
              Relay 1
            </Label>
            <Input
              id="relay-1"
              type="text"
              value={editRelayNames['1'] || 'Relay 1'}
              onChange={(e) => setEditRelayNames({ ...editRelayNames, '1': e.target.value })}
              placeholder="Relay 1"
              className="flex-1 text-lg py-3 border-border focus:border-primary focus:ring-primary/20"
            />
          </div>

          <div className="flex items-center gap-4">
            <Label htmlFor="relay-2" className="text-base font-semibold text-foreground w-20">
              Relay 2
            </Label>
            <Input
              id="relay-2"
              type="text"
              value={editRelayNames['2'] || 'Relay 2'}
              onChange={(e) => setEditRelayNames({ ...editRelayNames, '2': e.target.value })}
              placeholder="Relay 2"
              className="flex-1 text-lg py-3 border-border focus:border-primary focus:ring-primary/20"
            />
          </div>

          <div className="flex items-center gap-4">
            <Label htmlFor="relay-3" className="text-base font-semibold text-foreground w-20">
              Relay 3
            </Label>
            <Input
              id="relay-3"
              type="text"
              value={editRelayNames['3'] || 'Relay 3'}
              onChange={(e) => setEditRelayNames({ ...editRelayNames, '3': e.target.value })}
              placeholder="Relay 3"
              className="flex-1 text-lg py-3 border-border focus:border-primary focus:ring-primary/20"
            />
          </div>

          <div className="flex items-center gap-4">
            <Label htmlFor="relay-4" className="text-base font-semibold text-foreground w-20">
              Relay 4
            </Label>
            <Input
              id="relay-4"
              type="text"
              value={editRelayNames['4'] || 'Relay 4'}
              onChange={(e) => setEditRelayNames({ ...editRelayNames, '4': e.target.value })}
              placeholder="Relay 4"
              className="flex-1 text-lg py-3 border-border focus:border-primary focus:ring-primary/20"
            />
          </div>

          <div className="flex gap-3">
            <Button 
              variant="outline" 
              onClick={() => setIsDialogOpen(false)} 
              className="flex-1 py-3 border-border text-foreground hover:bg-muted"
            >
              Cancel
            </Button>
            <Button 
              onClick={handleSaveRelayNames} 
              className="flex-1 py-3 bg-primary text-primary-foreground hover:opacity-90
                shadow-lg hover:shadow-xl transition-all duration-200 border-0"
            >
              <Save className="h-4 w-4 mr-2" />
              Save Changes
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default RelayControlCard;