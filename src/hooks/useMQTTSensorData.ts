import { useCallback, useEffect, useRef, useState } from 'react';
import mqtt, { MqttClient } from 'mqtt';
import { STORAGE_KEYS } from '@/lib/storage-keys';

export interface SensorDataHistory {
  id: number;
  device_id: string;
  ec_val: number;        // µS/cm
  watertemp: number;     // °C
  waterlevel: number;    // mmH2O
  updated_at: string;    // ISO
}

const MAX_HISTORY = 50;
import { MQTT_BROKER } from '@/lib/mqtt-config';
import { deriveDeviceSuffix } from '@/lib/device-utils';

function deriveTopicFromDeviceName(deviceName: string | null): string | null {
  const suffix = deriveDeviceSuffix(deviceName);
  if (!suffix) return null;
  return `sf500/${suffix}/data`;
}

// Helper function to get localStorage key for a device
function getStorageKey(deviceName: string | null): string {
  const suffix = deriveDeviceSuffix(deviceName);
  if (!suffix) return `${STORAGE_KEYS.MQTT_SENSOR_DATA_PREFIX}default`;
  return `${STORAGE_KEYS.MQTT_SENSOR_DATA_PREFIX}${suffix}`;
}

// Helper function to load last values from localStorage
function loadLastValues(deviceName: string | null): { ec_val: number; watertemp: number; waterlevel: number } | null {
  try {
    const key = getStorageKey(deviceName);
    const saved = localStorage.getItem(key);
    if (saved) {
      const data = JSON.parse(saved);
      // Check if data is not too old (e.g., within last 5 minutes)
      const maxAge = 5 * 60 * 1000; // 5 minutes in milliseconds
      const now = Date.now();
      if (data.timestamp && (now - data.timestamp) < maxAge) {
        return {
          ec_val: data.ec_val || 0,
          watertemp: data.watertemp || 0,
          waterlevel: data.waterlevel || 0,
        };
      }
    }
  } catch (e) {
    console.error('Error loading last sensor values:', e);
  }
  return null;
}

// Helper function to save last values to localStorage
function saveLastValues(deviceName: string | null, values: { ec_val: number; watertemp: number; waterlevel: number }) {
  try {
    const key = getStorageKey(deviceName);
    localStorage.setItem(key, JSON.stringify({
      ...values,
      timestamp: Date.now(),
    }));
  } catch (e) {
    console.error('Error saving last sensor values:', e);
  }
}

export function useMqttSensorData(deviceMAC: string | null = null, deviceName: string | null = null) {
  // Load last values from localStorage - use lazy initialization in useState
  const [dataHistory, setDataHistory] = useState<SensorDataHistory[]>(() => {
    const lastValues = loadLastValues(deviceName);
    if (lastValues) {
      // Create initial history entry with last values
      return [{
        id: 0,
        device_id: deviceMAC || 'unknown',
        ec_val: lastValues.ec_val,
        watertemp: lastValues.watertemp,
        waterlevel: lastValues.waterlevel,
        updated_at: new Date().toISOString(),
      }];
    }
    return [];
  });
  
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastMessageTimestamp, setLastMessageTimestamp] = useState<number | null>(null);
  const [wifiInfo, setWifiInfo] = useState<{ ssid: string; rssi: number; ip?: string } | null>(null);
  const [autoDosingInfo, setAutoDosingInfo] = useState<{
    state: string; samples: number; avg: number; doses_today: number; last_dose?: string;
  } | null>(null);
  const [sensorStatus, setSensorStatus] = useState<{ ec: boolean; wl: boolean } | null>(null);
  const counterRef = useRef(1);
  const clientRef = useRef<MqttClient | null>(null);
  const forgettingRef = useRef(false);
  
  // State to accumulate sensor readings - initialize with last values if available
  const initializeLatestData = () => {
    const lastValues = loadLastValues(deviceName);
    return {
      ec_val: lastValues?.ec_val || 0,
      watertemp: lastValues?.watertemp || 0,
      waterlevel: lastValues?.waterlevel || 0,
    };
  };
  const latestDataRef = useRef<{ ec_val: number; watertemp: number; waterlevel: number }>(initializeLatestData());
  
  // Update latestDataRef and dataHistory when device changes or on mount
  useEffect(() => {
    // Reset all transient state when device changes
    setLastMessageTimestamp(null);
    setWifiInfo(null);
    setAutoDosingInfo(null);
    setSensorStatus(null);
    forgettingRef.current = false;

    // If no device is selected, immediately clear data to show "no data" state
    if (!deviceMAC || !deviceName) {
      latestDataRef.current = {
        ec_val: 0,
        watertemp: 0,
        waterlevel: 0,
      };
      setDataHistory([]);
      setIsConnected(false);
      setError(null);
      return;
    }

    // Device has changed/been selected:
    // reset history to avoid showing old device data while new data is loading
    const lastValues = loadLastValues(deviceName);

    if (lastValues) {
      latestDataRef.current = {
        ec_val: lastValues.ec_val,
        watertemp: lastValues.watertemp,
        waterlevel: lastValues.waterlevel,
      };

      setDataHistory([{
        id: 0,
        device_id: deviceMAC || 'unknown',
        ec_val: lastValues.ec_val,
        watertemp: lastValues.watertemp,
        waterlevel: lastValues.waterlevel,
        updated_at: new Date().toISOString(),
      }]);
    } else {
      // No cached values — start from zeros, no history
      latestDataRef.current = {
        ec_val: 0,
        watertemp: 0,
        waterlevel: 0,
      };
      setDataHistory([]);
    }
  }, [deviceName, deviceMAC]);

  useEffect(() => {
    const topic = deriveTopicFromDeviceName(deviceName);
    if (!deviceMAC || !topic) {
      setError(null);
      return;
    }
    
    const client = mqtt.connect(MQTT_BROKER, {
      clientId: 'dashboard_' + Math.random().toString(16).slice(2, 8),
      clean: true,
      reconnectPeriod: 1000,
    });
    clientRef.current = client;

    client.on('connect', () => {
      setIsConnected(true);
      setError(null);
      
      client.subscribe(topic, (err) => {
        if (err) {
          console.error('Subscribe error:', err);
          setError(`Subscribe error: ${err.message}`);
        }
      });
    });

    client.on('message', (_topic, msg) => {
      try {
        const msgStr = msg.toString();
        let updated = false;

        const jsonData = JSON.parse(msgStr);

        if (jsonData && typeof jsonData === 'object') {
          if (jsonData.ec !== undefined) {
            const ecValue = Number(jsonData.ec);
            if (!Number.isNaN(ecValue)) {
              latestDataRef.current.ec_val = ecValue * 1000; // convert mS/cm → µS/cm
              updated = true;
            }
          }

          if (jsonData.temp !== undefined) {
            const tempValue = Number(jsonData.temp);
            if (!Number.isNaN(tempValue)) {
              latestDataRef.current.watertemp = tempValue;
              updated = true;
            }
          }

          if (jsonData.wl !== undefined) {
            const wlValue = Number(jsonData.wl);
            if (!Number.isNaN(wlValue)) {
              // Validate water level: if > 30,000, treat as invalid and set to 0
              const validatedWl = wlValue > 30000 ? 0 : wlValue;
              latestDataRef.current.waterlevel = validatedWl;
              updated = true;
              if (wlValue > 30000) {
                console.warn(`⚠️ Invalid water level received: ${wlValue} mmH₂O (set to 0)`);
              }
            }
          }

          if (jsonData.wifi !== undefined && typeof jsonData.wifi === 'object' && !forgettingRef.current) {
            setWifiInfo({
              ssid: String(jsonData.wifi.ssid || ''),
              rssi: Number(jsonData.wifi.rssi) || 0,
              ip: jsonData.wifi.ip ? String(jsonData.wifi.ip) : undefined,
            });
          }

          if (jsonData.auto !== undefined && typeof jsonData.auto === 'object') {
            setAutoDosingInfo({
              state: String(jsonData.auto.state || 'idle'),
              samples: Number(jsonData.auto.samples) || 0,
              avg: Number(jsonData.auto.avg) || 0,
              doses_today: Number(jsonData.auto.doses_today) || 0,
              last_dose: jsonData.auto.last_dose ? String(jsonData.auto.last_dose) : undefined,
            });
          }

          if (jsonData.sensors !== undefined && typeof jsonData.sensors === 'object') {
            setSensorStatus({
              ec: Boolean(jsonData.sensors.ec),
              wl: Boolean(jsonData.sensors.wl),
            });
          }
        }

        if (updated) {
          const now = Date.now();
          setLastMessageTimestamp(now); // Update last message timestamp
          
          const item: SensorDataHistory = {
            id: counterRef.current++,
            device_id: deviceMAC || 'unknown',
            ec_val: latestDataRef.current.ec_val,
            watertemp: latestDataRef.current.watertemp,
            waterlevel: latestDataRef.current.waterlevel,
            updated_at: new Date().toISOString(),
          };

          // Save latest values to localStorage for persistence
          saveLastValues(deviceName, {
            ec_val: latestDataRef.current.ec_val,
            watertemp: latestDataRef.current.watertemp,
            waterlevel: latestDataRef.current.waterlevel,
          });

          setDataHistory((prev) => {
            const next = [item, ...prev];
            if (next.length > MAX_HISTORY) next.pop();
            return next;
          });
        }
      } catch (e: any) {
        console.error('Parse error:', e);
        setError(`Parse error: ${e.message}`);
      }
    });

    client.on('error', (err) => {
      console.error('MQTT error:', err);
      setError(err.message);
      setIsConnected(false);
    });
    
    client.on('close', () => {
      setIsConnected(false);
    });
    
    client.on('reconnect', () => {
      // Reconnecting to MQTT broker
    });

    return () => {
      client.end(true);
    };
  }, [deviceMAC, deviceName]); // Reconnect when device info changes

  // Clear wifiInfo if no MQTT message arrives for 8 seconds (device disconnected)
  useEffect(() => {
    if (!lastMessageTimestamp) return;
    const timer = setTimeout(() => setWifiInfo(null), 8000);
    return () => clearTimeout(timer);
  }, [lastMessageTimestamp]);

  const clearWifiInfo = useCallback(() => {
    setWifiInfo(null);
    forgettingRef.current = true;
    setTimeout(() => { forgettingRef.current = false; }, 5000);
  }, []);

  return {
    dataHistory,
    isConnected,
    error,
    lastMessageTimestamp,
    wifiInfo,
    autoDosingInfo,
    sensorStatus,
    clearWifiInfo,
  };
}
