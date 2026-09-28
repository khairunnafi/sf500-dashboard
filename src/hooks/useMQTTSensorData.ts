import { useCallback, useEffect, useRef, useState } from 'react';
import mqtt, { MqttClient } from 'mqtt';
import { STORAGE_KEYS } from '@/lib/storage-keys';

export interface SensorDataHistory {
  id: number;
  device_id: string;
  ec_val: number;        // µS/cm
  watertemp: number;     // °C
  waterlevel: number;    // mmH2O — the primary (lowest-ID) WL sensor, for single-value consumers
  waterlevelsBySensorId?: Record<string, number>; // mmH2O per WL sensor ID string, e.g. {"13": 450, "14": 610} — unset on legacy scalar payloads
  amb_temp?: number;     // °C
  amb_humid?: number;    // %
  amb_lux?: number;      // lux
  met_ws?: number;       // m/s
  met_wd?: number;       // degrees
  met_noise?: number;    // dB
  met_pm25?: number;     // ug/m3
  met_pm10?: number;     // ug/m3
  updated_at: string;    // ISO
}

export interface CellularInfo {
  active: boolean;
  apn?: string;
  signal?: number;
}

const MAX_HISTORY = 50;
const MAX_LOG_LINES = 300;
import { MQTT_BROKER, MQTT_CREDENTIALS } from '@/lib/mqtt-config';
import { deriveDeviceSuffix } from '@/lib/device-utils';
import { logError } from '@/lib/errors';
import { mqttPayloadSchema } from '@/lib/schemas';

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
type CachedSensorValues = { ec_val: number; watertemp: number; waterlevel: number; waterlevelsBySensorId?: Record<string, number>; amb_temp?: number; amb_humid?: number; amb_lux?: number; met_ws?: number; met_wd?: number; met_noise?: number; met_pm25?: number; met_pm10?: number };

function loadLastValues(deviceName: string | null): CachedSensorValues | null {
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
          waterlevelsBySensorId: data.waterlevelsBySensorId,
          amb_temp: data.amb_temp,
          amb_humid: data.amb_humid,
          amb_lux: data.amb_lux,
          met_ws: data.met_ws,
          met_wd: data.met_wd,
          met_noise: data.met_noise,
          met_pm25: data.met_pm25,
          met_pm10: data.met_pm10,
        };
      }
    }
  } catch (e) {
    console.error('Error loading last sensor values:', e);
  }
  return null;
}

// Helper function to save last values to localStorage
function saveLastValues(deviceName: string | null, values: CachedSensorValues) {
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
  // On initial mount, load last known values from cache for fast page load.
  // On device switch, we always clear immediately (handled in the effect below).
  const [dataHistory, setDataHistory] = useState<SensorDataHistory[]>(() => {
    const lastValues = loadLastValues(deviceName);
    if (lastValues) {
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
  const [cellularInfo, setCellularInfo] = useState<CellularInfo | null>(null);
  const [autoDosingInfo, setAutoDosingInfo] = useState<{
    state: string; samples: number; avg: number; doses_today: number; last_dose?: string;
  } | null>(null);
  const [sensorStatus, setSensorStatus] = useState<{ ec: boolean; wl: boolean; amb?: boolean; rain?: boolean } | null>(null);
  const [plugStatus, setPlugStatus] = useState<{ transport: 'mqtt' | 'http'; online: boolean | null; power: boolean } | null>(null);
  const [rainfall, setRainfall] = useState<number | null>(null);
  const [fwVersion, setFwVersion] = useState<string | null>(null);
  const [logLines, setLogLines] = useState<string[]>([]);
  const counterRef = useRef(1);
  const clientRef = useRef<MqttClient | null>(null);
  const forgettingRef = useRef(false);

  const latestDataRef = useRef<{ ec_val: number; watertemp: number; waterlevel: number; waterlevelsBySensorId?: Record<string, number>; amb_temp?: number; amb_humid?: number; amb_lux?: number; met_ws?: number; met_wd?: number; met_noise?: number; met_pm25?: number; met_pm10?: number }>({
    ec_val: 0, watertemp: 0, waterlevel: 0,
  });

  // Reset transient state and load cached values when device changes
  useEffect(() => {
    setLastMessageTimestamp(null);
    setWifiInfo(null);
    setCellularInfo(null);
    setAutoDosingInfo(null);
    setSensorStatus(null);
    setPlugStatus(null);
    setRainfall(null);
    setFwVersion(null);
    setLogLines([]);
    forgettingRef.current = false;

    if (!deviceMAC || !deviceName) {
      latestDataRef.current = { ec_val: 0, watertemp: 0, waterlevel: 0 };
      setDataHistory([]);
      setIsConnected(false);
      setError(null);
      return;
    }

    // Load last known values for this device (per-device cache key).
    // Shown immediately on both page load and device switch so the user
    // always sees something while waiting for live MQTT data.
    const lastValues = loadLastValues(deviceName);
    if (lastValues) {
      latestDataRef.current = { ...lastValues };
      setDataHistory([{
        id: 0,
        device_id: deviceMAC,
        ec_val: lastValues.ec_val,
        watertemp: lastValues.watertemp,
        waterlevel: lastValues.waterlevel,
        waterlevelsBySensorId: lastValues.waterlevelsBySensorId,
        amb_temp: lastValues.amb_temp,
        amb_humid: lastValues.amb_humid,
        amb_lux: lastValues.amb_lux,
        met_ws: lastValues.met_ws,
        met_wd: lastValues.met_wd,
        met_noise: lastValues.met_noise,
        met_pm25: lastValues.met_pm25,
        met_pm10: lastValues.met_pm10,
        updated_at: new Date().toISOString(),
      }]);
    } else {
      latestDataRef.current = { ec_val: 0, watertemp: 0, waterlevel: 0 };
      setDataHistory([]);
    }
  }, [deviceName, deviceMAC]);

  useEffect(() => {
    const topic = deriveTopicFromDeviceName(deviceName);
    if (!deviceMAC || !topic) {
      setError(null);
      return;
    }

    const suffix = deriveDeviceSuffix(deviceName);
    const logTopic = suffix ? `sf500/${suffix}/logs` : null;

    const client = mqtt.connect(MQTT_BROKER, {
      clientId: 'dashboard_' + Math.random().toString(16).slice(2, 8),
      clean: true,
      reconnectPeriod: 4000,
      ...MQTT_CREDENTIALS,
    });
    clientRef.current = client;

    client.on('connect', () => {
      setIsConnected(true);
      setError(null);

      client.subscribe(topic, (err) => {
        if (err) console.error('Subscribe error:', err);
      });

      if (logTopic) {
        client.subscribe(logTopic, (err) => {
          if (err) console.error('Log subscribe error:', err);
        });
      }
    });

    client.on('message', (receivedTopic, msg) => {
      if (logTopic && receivedTopic === logTopic) {
        const lines = msg.toString().split('\n').filter(l => l.trim().length > 0);
        if (lines.length > 0) {
          setLogLines(prev => {
            const next = [...prev, ...lines];
            return next.length > MAX_LOG_LINES ? next.slice(-MAX_LOG_LINES) : next;
          });
        }
        return;
      }

      try {
        const msgStr = msg.toString();
        let updated = false;

        const parseResult = mqttPayloadSchema.safeParse(JSON.parse(msgStr));
        if (!parseResult.success) return;
        const jsonData = parseResult.data;

        // Any valid payload on the data topic is proof the device is alive —
        // mark it online even on cycles where the Modbus sensors failed to read
        // and only wifi/fw/auto/sensors fields are present (no ec/wl/temp).
        setLastMessageTimestamp(Date.now());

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

          if (jsonData.wl !== undefined || jsonData.wls !== undefined) {
            const validate = (raw: number): number => {
              if (raw > 30000) {
                console.warn(`⚠️ Invalid water level received: ${raw} mmH₂O (set to 0)`);
                return 0;
              }
              return raw;
            };

            if (jsonData.wls !== undefined) {
              // Multi-tank payload: per-ID map. Lowest ID is the primary/dosing tank,
              // mirrored into `waterlevel` so every single-value consumer keeps working.
              const byId: Record<string, number> = {};
              for (const [id, raw] of Object.entries(jsonData.wls)) {
                const v = Number(raw);
                if (!Number.isNaN(v)) byId[id] = validate(v);
              }
              const lowestId = Object.keys(byId).sort((a, b) => Number(a) - Number(b))[0];
              if (lowestId !== undefined) {
                latestDataRef.current.waterlevel = byId[lowestId];
                latestDataRef.current.waterlevelsBySensorId = byId;
                updated = true;
              }
            } else if (jsonData.wl !== undefined) {
              // Single-tank / legacy payload: scalar only. Clear any per-ID map left
              // over from an earlier multi-tank message or the localStorage cache, so
              // a stale map can't outrank this fresher scalar.
              const wlValue = Number(jsonData.wl);
              if (!Number.isNaN(wlValue)) {
                latestDataRef.current.waterlevel = validate(wlValue);
                latestDataRef.current.waterlevelsBySensorId = undefined;
                updated = true;
              }
            }
          }

          // wifi and cellular blocks are NOT mutually exclusive: firmware includes
          // `wifi` whenever WiFi is connected and `cellular` whenever the modem has
          // ever been detected this boot (sticky `cellularCapable`), independent of
          // which transport is actually carrying traffic. Only `cellular.active`
          // tells us which one is live.
          if (jsonData.wifi !== undefined && typeof jsonData.wifi === 'object' && !forgettingRef.current) {
            setWifiInfo({
              ssid: String(jsonData.wifi.ssid || ''),
              rssi: Number(jsonData.wifi.rssi) || 0,
              ip: jsonData.wifi.ip ? String(jsonData.wifi.ip) : undefined,
            });
          }

          // Deliberately don't clear wifiInfo when cellular is active: every consumer
          // (DashboardHeader, WifiConfigDialog) already checks cellularInfo.active first
          // for display, and keeping the last-known WiFi info alive is what lets the
          // WiFi dialog's "Forget" button (which also forces the portal open, even over
          // cellular) stay reachable — exactly when a stale WiFi credential is the reason
          // the device fell back to cellular in the first place.
          if (jsonData.cellular !== undefined && typeof jsonData.cellular === 'object') {
            setCellularInfo({
              active: Boolean(jsonData.cellular.active),
              apn: jsonData.cellular.apn ? String(jsonData.cellular.apn) : undefined,
              signal: jsonData.cellular.signal !== undefined ? Number(jsonData.cellular.signal) : undefined,
            });
          }

          if (jsonData.plug !== undefined && typeof jsonData.plug === 'object') {
            setPlugStatus({
              transport: jsonData.plug.transport === 'http' ? 'http' : 'mqtt',
              online: jsonData.plug.online === undefined ? null : Boolean(jsonData.plug.online),
              power: Boolean(jsonData.plug.power),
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

          if (jsonData.amb !== undefined && typeof jsonData.amb === 'object') {
            if (jsonData.amb.temp !== undefined) latestDataRef.current.amb_temp = Number(jsonData.amb.temp);
            if (jsonData.amb.humid !== undefined) latestDataRef.current.amb_humid = Number(jsonData.amb.humid);
            if (jsonData.amb.lux !== undefined) latestDataRef.current.amb_lux = Number(jsonData.amb.lux);
            updated = true;
          }

          if (jsonData.met !== undefined && typeof jsonData.met === 'object') {
            if (jsonData.met.ws !== undefined) latestDataRef.current.met_ws = Number(jsonData.met.ws);
            if (jsonData.met.wd !== undefined) latestDataRef.current.met_wd = Number(jsonData.met.wd);
            if (jsonData.met.noise !== undefined) latestDataRef.current.met_noise = Number(jsonData.met.noise);
            if (jsonData.met.pm25 !== undefined) latestDataRef.current.met_pm25 = Number(jsonData.met.pm25);
            if (jsonData.met.pm10 !== undefined) latestDataRef.current.met_pm10 = Number(jsonData.met.pm10);
            updated = true;
          }

          if (jsonData.rain !== undefined) {
            const rainValue = Number(jsonData.rain);
            if (!Number.isNaN(rainValue)) setRainfall(rainValue);
          }

          if (jsonData.sensors !== undefined && typeof jsonData.sensors === 'object') {
            setSensorStatus({
              ec: Boolean(jsonData.sensors.ec),
              wl: Boolean(jsonData.sensors.wl),
              amb: Boolean(jsonData.sensors.amb),
              rain: Boolean(jsonData.sensors.rain),
            });
          }

          if (jsonData.fw) {
            setFwVersion(String(jsonData.fw));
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
            waterlevelsBySensorId: latestDataRef.current.waterlevelsBySensorId,
            amb_temp: latestDataRef.current.amb_temp,
            amb_humid: latestDataRef.current.amb_humid,
            amb_lux: latestDataRef.current.amb_lux,
            met_ws: latestDataRef.current.met_ws,
            met_wd: latestDataRef.current.met_wd,
            met_noise: latestDataRef.current.met_noise,
            met_pm25: latestDataRef.current.met_pm25,
            met_pm10: latestDataRef.current.met_pm10,
            updated_at: new Date().toISOString(),
          };

          // Save latest values to localStorage for persistence
          saveLastValues(deviceName, {
            ec_val: latestDataRef.current.ec_val,
            watertemp: latestDataRef.current.watertemp,
            waterlevel: latestDataRef.current.waterlevel,
            waterlevelsBySensorId: latestDataRef.current.waterlevelsBySensorId,
            amb_temp: latestDataRef.current.amb_temp,
            amb_humid: latestDataRef.current.amb_humid,
            amb_lux: latestDataRef.current.amb_lux,
            met_ws: latestDataRef.current.met_ws,
            met_wd: latestDataRef.current.met_wd,
            met_noise: latestDataRef.current.met_noise,
            met_pm25: latestDataRef.current.met_pm25,
            met_pm10: latestDataRef.current.met_pm10,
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
      logError('MQTT', err);
      setIsConnected(false);
    });

    client.on('offline', () => {
      logError('MQTT', 'client went offline');
      setIsConnected(false);
    });

    client.on('close', () => {
      setIsConnected(false);
    });

    client.on('reconnect', () => {
      // intentionally empty — reconnect loop is handled by mqtt.js internally
    });

    return () => {
      client.end(true);
    };
  }, [deviceMAC, deviceName]); // Reconnect when device info changes

  // Clear wifiInfo / plugStatus if no MQTT message arrives for 8 seconds (device disconnected)
  useEffect(() => {
    if (!lastMessageTimestamp) return;
    const timer = setTimeout(() => { setWifiInfo(null); setCellularInfo(null); setPlugStatus(null); }, 8000);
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
    lastMessageTimestamp,
    wifiInfo,
    cellularInfo,
    autoDosingInfo,
    sensorStatus,
    plugStatus,
    rainfall,
    fwVersion,
    logLines,
    clearWifiInfo,
  };
}
