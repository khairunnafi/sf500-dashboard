import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { logActivity } from '@/lib/supabase';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { deriveDeviceSuffix } from '@/lib/device-utils';
import type { SensorDataHistory } from './useMQTTSensorData';
import type { AppNotificationOptions } from './useNotifications';

// ─── Public types ────────────────────────────────────────────────────────────

export interface AlarmEvent {
  eventId: string;
  alarmId: AlarmId;
  sensorId?: string;
  sensorName?: string;
  severity: 'critical' | 'warning' | 'info';
  message: string;
  triggeredAt: number;
  status: 'active' | 'acked' | 'normalized';
  ackedAt?: number;
  ackedByName?: string;
  normalizedAt?: number;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const ALARM_IDS = [
  'device_offline',
  'ec_sensor_missing',
  'wl_sensor_missing',
  'ec_low',
  'ec_high',
  'wl_low',
  'wl_high',
  'auto_dosing_alarm',
] as const;

// Water level "high" has no configurable ceiling (unlike waterlevelMin) —
// max_thres on the WL sensor is already spoken for by tank height/L
// calibration, not a spare alarm threshold. Fixed at 99% of tank height
// per product decision (2026-07-27) rather than adding a new config field.
const WL_HIGH_FRACTION = 0.99;

type AlarmId = typeof ALARM_IDS[number];

// How long a condition must persist before the alarm opens (anti-flap).
// device_offline uses 12 min so only genuine outages (>15 min total with the
// 3-min UI threshold) produce a log entry — MQTT blips are silently absorbed.
const DEBOUNCE_MS: Record<AlarmId, number> = {
  device_offline:    12 * 60_000,
  ec_sensor_missing: 30_000,
  wl_sensor_missing: 30_000,
  ec_low:            30_000,
  ec_high:           30_000,
  wl_low:            30_000,
  wl_high:           30_000,
  auto_dosing_alarm: 30_000,
};

// Normalized alarms linger in the card for this long before disappearing
const NORMALIZED_LINGER_MS = 5 * 60_000;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getSeverity(id: AlarmId): 'critical' | 'warning' | 'info' {
  if (id === 'device_offline' || id === 'ec_low' || id === 'wl_low' || id === 'wl_high') return 'critical';
  return 'warning';
}

function genId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// Composite key that folds a sensor id into an AlarmId for tracking
// purposes only (debounce timers, cross-tab dedup, the live activeAlarmIds
// set). AlarmId itself stays a plain literal union — this key never leaves
// use-alarms.ts as a public type. Device-level alarms (no sensorId) use the
// bare alarmId, identical to before this change.
function trackingKey(alarmId: AlarmId, sensorId?: string): string {
  return sensorId ? `${alarmId}:${sensorId}` : alarmId;
}

function parseTrackingKey(key: string): { alarmId: AlarmId; sensorId?: string } {
  const i = key.indexOf(':');
  return i === -1
    ? { alarmId: key as AlarmId }
    : { alarmId: key.slice(0, i) as AlarmId, sensorId: key.slice(i + 1) };
}

interface LatestValues {
  ecMs: number | null;
  wl: number | null;
  ecThreshold: { min: number; max: number };
  waterlevelMin: number;
  tankHeightMm: number;
  maxCapacityLitres: number;
}

export interface WlSensorReading {
  sensorId: string;
  sensorName?: string;
  present: boolean;
  value: number | null;
  minThreshold: number;
  tankHeightMm: number;
  maxCapacityLitres: number;
}

function buildMessage(id: AlarmId, vals: LatestValues, sensorName?: string): string {
  const { ecMs, wl, ecThreshold, waterlevelMin, tankHeightMm, maxCapacityLitres } = vals;

  const toL = (mm: number) =>
    maxCapacityLitres > 0 && tankHeightMm > 0
      ? (maxCapacityLitres / tankHeightMm) * mm
      : null;
  const wlLabel = sensorName ? `Water level (${sensorName})` : 'Water level';

  switch (id) {
    case 'device_offline':
      return 'Device offline · no data received';
    case 'ec_sensor_missing':
      return 'Sensor failure: EC';
    case 'wl_sensor_missing':
      return `Sensor failure: ${sensorName ? `Water Level (${sensorName})` : 'Water Level'}`;
    case 'ec_low':
      return `EC low · ${ecMs?.toFixed(2) ?? '?'} mS/cm (min ${ecThreshold.min})`;
    case 'ec_high':
      return `EC high · ${ecMs?.toFixed(2) ?? '?'} mS/cm (max ${ecThreshold.max})`;
    case 'wl_low': {
      const currentL = wl !== null ? toL(wl) : null;
      const minL = toL(waterlevelMin);
      return currentL !== null && minL !== null
        ? `${wlLabel} low · ${currentL.toFixed(1)} L (min ${minL.toFixed(1)} L)`
        : `${wlLabel} low · ${wl ?? '?'} mmH₂O (min ${waterlevelMin})`;
    }
    case 'wl_high': {
      const maxMm = tankHeightMm * WL_HIGH_FRACTION;
      const currentL = wl !== null ? toL(wl) : null;
      const maxL = toL(maxMm);
      return currentL !== null && maxL !== null
        ? `${wlLabel} high · ${currentL.toFixed(1)} L (max ${maxL.toFixed(1)} L)`
        : `${wlLabel} high · ${wl ?? '?'} mmH₂O (max ${maxMm.toFixed(0)})`;
    }
    case 'auto_dosing_alarm':
      return 'Auto-dosing stopped · EC did not respond';
  }
}

// Purpose-built strings for the activity log — separate from the card display text.
function buildLogTriggeredMessage(id: AlarmId, vals: LatestValues, sensorName?: string): string {
  const { ecMs, wl, ecThreshold, waterlevelMin, tankHeightMm, maxCapacityLitres } = vals;
  const toL = (mm: number) =>
    maxCapacityLitres > 0 && tankHeightMm > 0
      ? (maxCapacityLitres / tankHeightMm) * mm
      : null;
  const wlLabel = sensorName ? `Water level (${sensorName})` : 'Water level';
  switch (id) {
    case 'device_offline':      return 'Alarm triggered: Device offline — no data received';
    case 'ec_sensor_missing':   return 'Alarm triggered: EC sensor missing — not responding';
    case 'wl_sensor_missing':   return `Alarm triggered: ${sensorName ? `Water Level (${sensorName})` : 'Water Level'} sensor missing — not responding`;
    case 'ec_low':              return `Alarm triggered: EC low · ${ecMs?.toFixed(2) ?? '?'} mS/cm (min ${ecThreshold.min})`;
    case 'ec_high':             return `Alarm triggered: EC high · ${ecMs?.toFixed(2) ?? '?'} mS/cm (max ${ecThreshold.max})`;
    case 'wl_low': {
      const currentL = wl !== null ? toL(wl) : null;
      const minL = toL(waterlevelMin);
      return currentL !== null && minL !== null
        ? `Alarm triggered: ${wlLabel} low · ${currentL.toFixed(1)} L (min ${minL.toFixed(1)} L)`
        : `Alarm triggered: ${wlLabel} low · ${wl ?? '?'} mmH₂O (min ${waterlevelMin})`;
    }
    case 'wl_high': {
      const maxMm = tankHeightMm * WL_HIGH_FRACTION;
      const currentL = wl !== null ? toL(wl) : null;
      const maxL = toL(maxMm);
      return currentL !== null && maxL !== null
        ? `Alarm triggered: ${wlLabel} high · ${currentL.toFixed(1)} L (max ${maxL.toFixed(1)} L)`
        : `Alarm triggered: ${wlLabel} high · ${wl ?? '?'} mmH₂O (max ${maxMm.toFixed(0)})`;
    }
    case 'auto_dosing_alarm':   return 'Alarm triggered: Auto-dosing stopped · EC did not respond';
  }
}

// Push-notification titles. Mirrors the emoji/tone of the pre-consolidation
// checkAlertsAndNotify() copy for the two types it covered (ec/wl), and adds
// the ones it never covered (device_offline, sensor missing, auto-dosing).
function buildNotificationTitle(id: AlarmId): string {
  switch (id) {
    case 'device_offline':      return '🔌 Device Offline';
    case 'ec_sensor_missing':   return '⚠️ EC Sensor Missing';
    case 'wl_sensor_missing':   return '⚠️ Water Level Sensor Missing';
    case 'ec_low':              return '🔻 EC Level LOW';
    case 'ec_high':             return '🔺 EC Level HIGH';
    case 'wl_low':              return '🚨 Water Level CRITICAL';
    case 'wl_high':             return '🌊 Water Level HIGH';
    case 'auto_dosing_alarm':   return '🛑 Auto-Dosing Stopped';
  }
}

function buildLogAckedMessage(id: AlarmId, sensorName?: string): string {
  const wlLabel = sensorName ? `Water level (${sensorName})` : 'Water level';
  switch (id) {
    case 'device_offline':      return 'Device offline alarm acknowledged';
    case 'ec_sensor_missing':   return 'EC sensor alarm acknowledged';
    case 'wl_sensor_missing':   return `${wlLabel} sensor alarm acknowledged`;
    case 'ec_low':              return 'EC low alarm acknowledged';
    case 'ec_high':             return 'EC high alarm acknowledged';
    case 'wl_low':              return `${wlLabel} alarm acknowledged`;
    case 'wl_high':             return `${wlLabel} high alarm acknowledged`;
    case 'auto_dosing_alarm':   return 'Auto-dosing alarm acknowledged';
  }
}

function buildLogNormalizedMessage(id: AlarmId, sensorName?: string): string {
  const wlLabel = sensorName ? `Water level (${sensorName})` : 'Water level';
  switch (id) {
    case 'device_offline':      return 'Alarm normalized: Device back online';
    case 'ec_sensor_missing':   return 'Alarm normalized: EC sensor back online';
    case 'wl_sensor_missing':   return `Alarm normalized: ${wlLabel} sensor back online`;
    case 'ec_low':              return 'Alarm normalized: EC low resolved';
    case 'ec_high':             return 'Alarm normalized: EC high resolved';
    case 'wl_low':              return `Alarm normalized: ${wlLabel} restored`;
    case 'wl_high':             return `Alarm normalized: ${wlLabel} high resolved`;
    case 'auto_dosing_alarm':   return 'Alarm normalized: Auto-dosing alarm cleared';
  }
}

// ─── Cross-tab deduplication ─────────────────────────────────────────────────
// Multiple browser tabs share localStorage. Before logging an alarm event,
// each tab claims the slot by writing a timestamp. If another tab claimed
// within the TTL, skip. TTL is per-alarm: device_offline uses 20 min (above
// its 12-min debounce) so the same blip cycle cannot log twice across tabs.
const ALARM_LOG_TTL_MS: Record<AlarmId, number> = {
  device_offline:    20 * 60_000,
  ec_sensor_missing: 90_000,
  wl_sensor_missing: 90_000,
  ec_low:            90_000,
  ec_high:           90_000,
  wl_low:            90_000,
  wl_high:           90_000,
  auto_dosing_alarm: 90_000,
};

// ─── Persistence ─────────────────────────────────────────────────────────────
// alarmEvents survives page reloads / re-logins so already-open alarms don't
// vanish behind a "Clear" badge and re-run their debounce from zero.

function getAlarmEventsStorageKey(deviceName: string | null): string | null {
  const suffix = deriveDeviceSuffix(deviceName);
  return suffix ? `${STORAGE_KEYS.ALARM_EVENTS_PREFIX}${suffix}` : null;
}

function loadPersistedAlarmEvents(deviceName: string | null): AlarmEvent[] {
  const key = getAlarmEventsStorageKey(deviceName);
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistAlarmEvents(deviceName: string | null, events: AlarmEvent[]): void {
  const key = getAlarmEventsStorageKey(deviceName);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(events));
  } catch {
    // localStorage unavailable — card just won't survive a refresh
  }
}

// Alarms the database already detects and logs (check_sensor_alarm: ec_low, ec_high,
// wl_high; the device-offline and sensor-missing crons; handle_auto_dosing_alarm). The DB is their single writer:
// every "Alarm triggered" row dispatches email + Telegram, and a dashboard row
// for the same event (from each open browser) double-sent it. The card, acks and
// browser notifications still work for these here — only the log row is skipped.
// wl_low stays client-logged: the DB keys it per device, not per tank.
const DB_LOGGED_ALARMS: ReadonlySet<AlarmId> = new Set<AlarmId>(['ec_low', 'ec_high', 'device_offline', 'auto_dosing_alarm', 'wl_high', 'ec_sensor_missing', 'wl_sensor_missing']);

function claimAlarmLog(device: string, key: string, alarmId: AlarmId, event: 'triggered' | 'normalized'): boolean {
  if (DB_LOGGED_ALARMS.has(alarmId)) return false;
  try {
    const storageKey = `${STORAGE_KEYS.ALARM_LOG_PREFIX}${device}_${key}_${event}`;
    const last = localStorage.getItem(storageKey);
    const ttl = ALARM_LOG_TTL_MS[alarmId] ?? 90_000;
    if (last && Date.now() - Number(last) < ttl) return false;
    localStorage.setItem(storageKey, String(Date.now()));
    return true;
  } catch {
    return true; // if localStorage is unavailable, allow the log
  }
}

// ─── Hook ────────────────────────────────────────────────────────────────────

interface UseAlarmsParams {
  dataHistory: SensorDataHistory[];
  sensorStatus: { ec: boolean; wl: boolean } | null;
  autoDosingInfo: {
    state: string;
    samples: number;
    avg: number;
    doses_today: number;
    last_dose?: string;
  } | null;
  deviceStatus: 'online' | 'offline' | 'connecting';
  ecThreshold: { min: number; max: number };
  waterLevelSensors: WlSensorReading[];
  // True once the async sensor-presence fetch (Dashboard.tsx's `sensorPresence`)
  // has resolved at least once. waterLevelSensors is [] (not "one missing
  // sensor") until then, which is a different signal than "not ready" for
  // dataReady below to notice on its own — see the dataReady comment.
  waterLevelSensorsReady: boolean;
  deviceName: string | null;
  currentUserName?: string | null;
  notificationsEnabled?: boolean;
  sendNotification?: (options: AppNotificationOptions) => Promise<boolean>;
}

export function useAlarms({
  dataHistory,
  sensorStatus,
  autoDosingInfo,
  deviceStatus,
  ecThreshold,
  waterLevelSensors,
  waterLevelSensorsReady,
  deviceName,
  currentUserName,
  notificationsEnabled,
  sendNotification,
}: UseAlarmsParams) {
  const [alarmEvents, setAlarmEvents] = useState<AlarmEvent[]>(() => loadPersistedAlarmEvents(deviceName));

  // Refs that let timer callbacks read the latest values without stale closures.
  // Keyed by tracking key (e.g. "wl_low:wl_14"), not bare AlarmId, so two WL
  // sensors alarming at once get fully independent debounce timers.
  const pendingTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // Mirrors activeAlarmIds so a debounce timer can re-check, at fire time,
  // whether its condition is still true — without this, a condition that
  // resolves during the debounce window (e.g. EC dips low then recovers
  // within 30s) still logs a stale "triggered" event using the recovered value.
  const activeAlarmIdsRef = useRef<Set<string>>(new Set());
  // Per-sensor WL readings, refreshed whenever waterLevelSensors changes —
  // looked up by sensorId when a debounce timer fires, since the timer's
  // closure would otherwise see stale data from when it was scheduled.
  const waterLevelSensorsRef = useRef<Map<string, WlSensorReading>>(new Map());
  const prevActiveRef = useRef<Set<string>>(
    new Set(
      loadPersistedAlarmEvents(deviceName)
        .filter(e => e.status === 'active' || e.status === 'acked')
        .map(e => trackingKey(e.alarmId, e.sensorId)),
    ),
  );
  // Tracks which device the current state was hydrated for, so the
  // device-switch effect below doesn't also fire (and wipe state) on mount.
  const loadedDeviceRef = useRef(deviceName);
  const deviceNameRef = useRef(deviceName);
  const latestValuesRef = useRef<LatestValues>({
    ecMs: null,
    wl: null,
    ecThreshold,
    waterlevelMin: waterLevelSensors[0]?.minThreshold ?? 0,
    tankHeightMm: waterLevelSensors[0]?.tankHeightMm ?? 0,
    maxCapacityLitres: waterLevelSensors[0]?.maxCapacityLitres ?? 0,
  });
  const notifyRef = useRef({ notificationsEnabled, sendNotification });

  useEffect(() => { deviceNameRef.current = deviceName; }, [deviceName]);
  useEffect(() => {
    notifyRef.current = { notificationsEnabled, sendNotification };
  }, [notificationsEnabled, sendNotification]);

  const latest = dataHistory.length > 0 ? dataHistory[0] : null;
  const ecMs = latest ? latest.ec_val / 1000 : null;
  const wl = latest ? latest.waterlevel : null;

  useEffect(() => {
    latestValuesRef.current = {
      ecMs,
      wl,
      ecThreshold,
      waterlevelMin: waterLevelSensors[0]?.minThreshold ?? 0,
      tankHeightMm: waterLevelSensors[0]?.tankHeightMm ?? 0,
      maxCapacityLitres: waterLevelSensors[0]?.maxCapacityLitres ?? 0,
    };
  }, [ecMs, wl, ecThreshold, waterLevelSensors]);

  useEffect(() => {
    waterLevelSensorsRef.current = new Map(waterLevelSensors.map(s => [s.sensorId, s]));
  }, [waterLevelSensors]);

  // Reset + rehydrate when the device actually changes (not on initial mount —
  // state above was already hydrated for the initial deviceName).
  useEffect(() => {
    if (deviceName === loadedDeviceRef.current) return;
    loadedDeviceRef.current = deviceName;

    pendingTimersRef.current.forEach(t => clearTimeout(t));
    pendingTimersRef.current.clear();

    const persisted = loadPersistedAlarmEvents(deviceName);
    prevActiveRef.current = new Set(
      persisted
        .filter(e => e.status === 'active' || e.status === 'acked')
        .map(e => trackingKey(e.alarmId, e.sensorId)),
    );
    setAlarmEvents(persisted);
  }, [deviceName]);

  // Compute which alarm conditions are currently satisfied
  const activeAlarmIds = useMemo<Set<string>>(() => {
    const active = new Set<string>();
    if (deviceName && deviceStatus === 'offline') active.add('device_offline');
    if (sensorStatus !== null && !sensorStatus.ec) active.add('ec_sensor_missing');
    if (ecMs !== null && sensorStatus?.ec !== false && ecMs < ecThreshold.min) active.add('ec_low');
    if (ecMs !== null && sensorStatus?.ec !== false && ecMs > ecThreshold.max) active.add('ec_high');

    for (const sensor of waterLevelSensors) {
      if (!sensor.present) {
        active.add(trackingKey('wl_sensor_missing', sensor.sensorId));
        continue;
      }
      if (sensor.value !== null && sensor.value < sensor.minThreshold) {
        active.add(trackingKey('wl_low', sensor.sensorId));
      }
      if (sensor.value !== null && sensor.tankHeightMm > 0 && sensor.value > sensor.tankHeightMm * WL_HIGH_FRACTION) {
        active.add(trackingKey('wl_high', sensor.sensorId));
      }
    }

    if (autoDosingInfo?.state === 'alarm') active.add('auto_dosing_alarm');
    return active;
  }, [ecMs, sensorStatus, autoDosingInfo, deviceStatus, deviceName, ecThreshold, waterLevelSensors]);

  // Live signals load in stages after mount/device-switch (deviceStatus starts
  // 'connecting', sensorStatus starts null, waterLevelSensors is [] until the
  // separate async sensorPresence fetch resolves). Until all three have
  // reported real data at least once, activeAlarmIds is a conservative
  // undercount — treat any hydrated-but-not-yet-reconfirmed alarm as "still
  // open" rather than resolving it on incomplete information. Without
  // waterLevelSensorsReady here, MQTT (sensorStatus/deviceStatus) arriving
  // before the Supabase sensor-presence fetch resolves — common, since it's
  // usually the faster of the two — would flip dataReady true while
  // waterLevelSensors was still [], falsely "resolving" any already-open
  // wl_sensor_missing alarm and then re-triggering it moments later as a
  // brand-new event (wiping any prior ack) once presence data arrived.
  const dataReady = deviceStatus !== 'connecting' && sensorStatus !== null && waterLevelSensorsReady;

  // Handle alarm lifecycle transitions
  useEffect(() => {
    const prev = prevActiveRef.current;
    const curr = activeAlarmIds;
    activeAlarmIdsRef.current = curr;

    // Newly appeared: start debounce timer (per-alarm duration)
    for (const key of curr) {
      if (!prev.has(key) && !pendingTimersRef.current.has(key)) {
        const { alarmId, sensorId } = parseTrackingKey(key);
        const capturedDevice = deviceName;

        const timer = setTimeout(() => {
          pendingTimersRef.current.delete(key);
          if (deviceNameRef.current !== capturedDevice) return;
          // Condition must still hold when the debounce elapses — it may have
          // resolved (e.g. a brief EC dip that recovered) during the wait.
          if (!activeAlarmIdsRef.current.has(key)) return;

          const sensorReading = sensorId ? waterLevelSensorsRef.current.get(sensorId) : undefined;
          const sensorName = sensorReading?.sensorName;
          const vals: LatestValues = sensorReading
            ? {
                ...latestValuesRef.current,
                wl: sensorReading.value,
                waterlevelMin: sensorReading.minThreshold,
                tankHeightMm: sensorReading.tankHeightMm,
                maxCapacityLitres: sensorReading.maxCapacityLitres,
              }
            : latestValuesRef.current;

          const message = buildMessage(alarmId, vals, sensorName);
          const newEvent: AlarmEvent = {
            eventId: genId(),
            alarmId,
            sensorId,
            sensorName,
            severity: getSeverity(alarmId),
            message,
            triggeredAt: Date.now(),
            status: 'active',
          };

          setAlarmEvents(e => {
            const next = [...e, newEvent];
            persistAlarmEvents(capturedDevice, next);
            return next;
          });

          if (capturedDevice && claimAlarmLog(capturedDevice, key, alarmId, 'triggered')) {
            logActivity({
              device: capturedDevice,
              category: 'alarm',
              action: buildLogTriggeredMessage(alarmId, vals, sensorName),
              detail: sensorId
                ? { alarmId, eventId: newEvent.eventId, sensorId, sensorName }
                : { alarmId, eventId: newEvent.eventId },
              source: 'system',
            });
          }

          const { notificationsEnabled: notifyEnabled, sendNotification: notify } = notifyRef.current;
          if (notifyEnabled && notify) {
            notify({
              title: buildNotificationTitle(alarmId),
              body: message,
              tag: key,
              requireInteraction: getSeverity(alarmId) === 'critical',
              data: { alarmId, sensorId, status: 'active' },
            });
          }
        }, DEBOUNCE_MS[alarmId]);

        pendingTimersRef.current.set(key, timer);
      }
    }

    // Cancel any pending timer whose key already left curr. This relies only
    // on that alarm's own live data (e.g. ecMs vs threshold), not on
    // dataReady, so it runs unconditionally — no reason to let a stale timer
    // keep ticking until it fires and no-ops via activeAlarmIdsRef above.
    for (const key of prev) {
      if (!curr.has(key)) {
        const pending = pendingTimersRef.current.get(key);
        if (pending !== undefined) {
          clearTimeout(pending);
          pendingTimersRef.current.delete(key);
        }
      }
    }

    // Resolved: normalize any already-open/acked event.
    // Skipped until dataReady — otherwise a hydrated alarm whose live signal
    // just hasn't arrived yet (e.g. device_offline while deviceStatus is
    // still 'connecting') would look "resolved" on the very first tick.
    if (dataReady) {
      for (const key of prev) {
        if (!curr.has(key) && !pendingTimersRef.current.has(key)) {
          const { alarmId, sensorId } = parseTrackingKey(key);
          const capturedDevice = deviceName;
          const normalizedAt = Date.now();

          setAlarmEvents(prevEvents => {
            const next = prevEvents.map(evt => {
              if (evt.alarmId === alarmId && evt.sensorId === sensorId && (evt.status === 'active' || evt.status === 'acked')) {
                if (capturedDevice && claimAlarmLog(capturedDevice, key, alarmId, 'normalized')) {
                  logActivity({
                    device: capturedDevice,
                    category: 'alarm',
                    action: buildLogNormalizedMessage(alarmId, evt.sensorName),
                    detail: sensorId ? { alarmId, sensorId, sensorName: evt.sensorName } : { alarmId },
                    source: 'system',
                  });
                }
                return { ...evt, status: 'normalized' as const, normalizedAt };
              }
              return evt;
            });
            persistAlarmEvents(capturedDevice, next);
            return next;
          });
        }
      }
      prevActiveRef.current = new Set(curr);
    } else {
      prevActiveRef.current = new Set([...prev, ...curr]);
    }
  }, [activeAlarmIds, deviceName, dataReady]);

  // Auto-remove normalized events after NORMALIZED_LINGER_MS.
  // Uses a string key so the effect only re-runs when the set of normalized IDs changes.
  const normalizedKey = alarmEvents
    .filter(e => e.status === 'normalized' && e.normalizedAt)
    .map(e => e.eventId)
    .join(',');

  useEffect(() => {
    if (!normalizedKey) return;
    const t = setTimeout(() => {
      const cutoff = Date.now() - NORMALIZED_LINGER_MS;
      setAlarmEvents(prev => {
        const next = prev.filter(
          e => e.status !== 'normalized' || !e.normalizedAt || e.normalizedAt > cutoff,
        );
        if (next.length === prev.length) return prev;
        persistAlarmEvents(deviceName, next);
        return next;
      });
    }, NORMALIZED_LINGER_MS);
    return () => clearTimeout(t);
  }, [normalizedKey, deviceName]);

  const ackAlarm = useCallback(
    (eventId: string) => {
      setAlarmEvents(prev => {
        const next = prev.map(evt => {
          if (evt.eventId === eventId && evt.status === 'active') {
            const ackedAt = Date.now();
            const ackedByName = currentUserName ?? 'Unknown';
            if (deviceName) {
              logActivity({
                device: deviceName,
                category: 'alarm',
                action: buildLogAckedMessage(evt.alarmId as AlarmId, evt.sensorName),
                detail: evt.sensorId
                  ? { alarmId: evt.alarmId, ackedBy: ackedByName, sensorId: evt.sensorId, sensorName: evt.sensorName }
                  : { alarmId: evt.alarmId, ackedBy: ackedByName },
                source: 'user',
              });
            }
            return { ...evt, status: 'acked' as const, ackedAt, ackedByName };
          }
          return evt;
        });
        persistAlarmEvents(deviceName, next);
        return next;
      });
    },
    [deviceName, currentUserName],
  );

  return { alarmEvents, ackAlarm, dataReady };
}
