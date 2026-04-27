import { useState, useEffect, useCallback, useMemo } from 'react';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { deriveDeviceSuffix } from '@/lib/device-utils';
import type { SensorDataHistory } from './useMQTTSensorData';

export interface Alarm {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  text: string;
  acked: boolean;
  actionLabel?: string;
  onAction?: () => void;
}

const ALARM_IDS = [
  'device_offline',
  'ec_sensor_missing',
  'wl_sensor_missing',
  'ec_low',
  'ec_high',
  'wl_low',
  'auto_dosing_alarm',
] as const;

type AlarmId = typeof ALARM_IDS[number];

function ackStorageKey(deviceName: string | null, id: string): string {
  const suffix = deriveDeviceSuffix(deviceName) || 'default';
  return `${STORAGE_KEYS.ALARM_ACK_PREFIX}${suffix}_${id}`;
}

function loadAcks(deviceName: string | null): Set<string> {
  const set = new Set<string>();
  for (const id of ALARM_IDS) {
    try {
      if (localStorage.getItem(ackStorageKey(deviceName, id)) === '1') set.add(id);
    } catch {}
  }
  return set;
}

interface UseAlarmsParams {
  dataHistory: SensorDataHistory[];
  sensorStatus: { ec: boolean; wl: boolean } | null;
  autoDosingInfo: { state: string; samples: number; avg: number; doses_today: number; last_dose?: string; } | null;
  deviceStatus: 'online' | 'offline' | 'connecting';
  ecThreshold: { min: number; max: number };
  waterlevelMin: number;
  tankHeightMm: number;
  maxCapacityLitres: number;
  deviceName: string | null;
  onDoseOneMinute: () => void;
}

export function useAlarms({
  dataHistory,
  sensorStatus,
  autoDosingInfo,
  deviceStatus,
  ecThreshold,
  waterlevelMin,
  tankHeightMm,
  maxCapacityLitres,
  deviceName,
  onDoseOneMinute,
}: UseAlarmsParams) {
  const [ackedIds, setAckedIds] = useState<Set<string>>(() => loadAcks(deviceName));

  useEffect(() => {
    setAckedIds(loadAcks(deviceName));
  }, [deviceName]);

  const latest = dataHistory.length > 0 ? dataHistory[0] : null;
  const ecMs = latest ? latest.ec_val / 1000 : null;
  const wl = latest ? latest.waterlevel : null;

  // Convert mmH₂O depth to litres using tank geometry
  const toL = (mm: number): number | null => {
    if (maxCapacityLitres > 0 && tankHeightMm > 0) {
      return (maxCapacityLitres / tankHeightMm) * mm;
    }
    return null;
  };

  const activeAlarmIds = useMemo<Set<string>>(() => {
    const active = new Set<string>();
    if (deviceName && deviceStatus === 'offline') active.add('device_offline');
    if (sensorStatus !== null && !sensorStatus.ec) active.add('ec_sensor_missing');
    if (sensorStatus !== null && !sensorStatus.wl) active.add('wl_sensor_missing');
    if (ecMs !== null && sensorStatus?.ec !== false && ecMs < ecThreshold.min) active.add('ec_low');
    if (ecMs !== null && sensorStatus?.ec !== false && ecMs > ecThreshold.max) active.add('ec_high');
    if (wl !== null && sensorStatus?.wl !== false && wl < waterlevelMin) active.add('wl_low');
    if (autoDosingInfo?.state === 'alarm') active.add('auto_dosing_alarm');
    return active;
  }, [ecMs, wl, sensorStatus, autoDosingInfo, deviceStatus, deviceName, ecThreshold, waterlevelMin]);

  // Clear acks when alarm condition resolves so next trigger shows fresh
  useEffect(() => {
    setAckedIds(prev => {
      let changed = false;
      const next = new Set(prev);
      for (const id of prev) {
        if (!activeAlarmIds.has(id)) {
          next.delete(id);
          try { localStorage.removeItem(ackStorageKey(deviceName, id)); } catch {}
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeAlarmIds, deviceName]);

  const ackAlarm = useCallback((id: string) => {
    try { localStorage.setItem(ackStorageKey(deviceName, id), '1'); } catch {}
    setAckedIds(prev => new Set([...prev, id]));
  }, [deviceName]);

  const alarms = useMemo((): Alarm[] => {
    const make = (
      id: AlarmId,
      severity: Alarm['severity'],
      text: string,
      actionLabel?: string,
      onAction?: () => void,
    ): Alarm => ({ id, severity, text, acked: ackedIds.has(id), actionLabel, onAction });

    const result: Alarm[] = [];

    if (activeAlarmIds.has('device_offline')) {
      result.push(make('device_offline', 'critical', 'Device offline — no data received'));
    }
    if (activeAlarmIds.has('ec_sensor_missing')) {
      result.push(make('ec_sensor_missing', 'warning', 'Sensor failure: EC'));
    }
    if (activeAlarmIds.has('wl_sensor_missing')) {
      result.push(make('wl_sensor_missing', 'warning', 'Sensor failure: Water Level'));
    }
    if (activeAlarmIds.has('ec_low') && ecMs !== null) {
      result.push(make('ec_low', 'critical',
        `EC is low · ${ecMs.toFixed(2)} mS/cm (min ${ecThreshold.min})`,
        'Dose 1 min', onDoseOneMinute));
    }
    if (activeAlarmIds.has('ec_high') && ecMs !== null) {
      result.push(make('ec_high', 'warning',
        `EC is high · ${ecMs.toFixed(2)} mS/cm (max ${ecThreshold.max})`));
    }
    if (activeAlarmIds.has('wl_low') && wl !== null) {
      const currentL = toL(wl);
      const minL = toL(waterlevelMin);
      const text = currentL !== null && minL !== null
        ? `Water level is low · ${currentL.toFixed(1)} L (min ${minL.toFixed(1)} L)`
        : `Water level is low · ${wl} mmH₂O (min ${waterlevelMin})`;
      result.push(make('wl_low', 'critical', text));
    }
    if (activeAlarmIds.has('auto_dosing_alarm')) {
      result.push(make('auto_dosing_alarm', 'warning',
        'Auto-dosing stopped · EC did not respond'));
    }

    return result;
  }, [activeAlarmIds, ackedIds, ecMs, wl, ecThreshold, waterlevelMin, tankHeightMm, maxCapacityLitres, onDoseOneMinute]);

  return { alarms, ackAlarm };
}
