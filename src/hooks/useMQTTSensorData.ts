import { useEffect, useRef, useState } from 'react';
import mqtt, { MqttClient } from 'mqtt';

export interface SensorDataHistory {
  id: number;
  device_id: string;
  ec_val: number;        // µS/cm
  watertemp: number;     // °C
  waterlevel: number;    // mmH2O
  updated_at: string;    // ISO
}

const MAX_HISTORY = 50;
// Use secure WebSocket (wss://) in production (Railway, HTTPS), plain ws in development
const MQTT_BROKER = import.meta.env.PROD
  ? 'wss://broker.emqx.io:8084/mqtt'
  : 'ws://broker.emqx.io:8083/mqtt';

function deriveTopicFromDeviceName(deviceName: string | null): string | null {
  if (!deviceName) return null;
  const suffix = deviceName.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toLowerCase();
  if (!suffix) return null;
  return `am100/${suffix}/data`;
}

// Helper function to get localStorage key for a device
function getStorageKey(deviceName: string | null): string {
  if (!deviceName) return 'mqtt_sensor_data_default';
  const suffix = deviceName.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toLowerCase();
  return `mqtt_sensor_data_${suffix}`;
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
  const counterRef = useRef(1);
  const clientRef = useRef<MqttClient | null>(null);
  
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
    // Reset last message timestamp when device changes
    setLastMessageTimestamp(null);
    
    // If no device is selected, immediately clear data to show "no data" state
    if (!deviceMAC || !deviceName) {
      console.log('🧹 Clearing MQTT sensor data - no device selected');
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
    console.log('🔄 Initializing values for device:', deviceName, lastValues);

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
      console.log('✅ Connected to MQTT broker');
      setIsConnected(true);
      setError(null);
      
      client.subscribe(topic, (err) => {
        if (err) {
          console.error('Subscribe error:', err);
          setError(`Subscribe error: ${err.message}`);
        } else {
          console.log(`📡 Subscribed to: ${topic}`);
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
              console.log(`⚡ MQTT EC update: ${ecValue} mS/cm (${latestDataRef.current.ec_val} µS/cm)`);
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
              } else {
                console.log(`💧 MQTT water level: ${validatedWl} mmH₂O`);
              }
            }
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

          console.log(`📊 MQTT data updated - EC: ${(latestDataRef.current.ec_val / 1000).toFixed(2)} mS/cm, Water Level: ${latestDataRef.current.waterlevel} mmH₂O, Temp: ${latestDataRef.current.watertemp}°C`);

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
      console.log('🔌 Disconnected from MQTT broker');
      setIsConnected(false);
    });
    
    client.on('reconnect', () => {
      console.log('🔄 Reconnecting to MQTT broker...');
    });

    return () => {
      console.log('🛑 Cleaning up MQTT connection');
      client.end(true);
    };
  }, [deviceMAC, deviceName]); // Reconnect when device info changes

  return {
    dataHistory,
    isConnected,
    error,
    lastMessageTimestamp,
  };
}
