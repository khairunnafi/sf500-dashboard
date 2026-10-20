import { useCallback, useEffect, useMemo, useState } from 'react';
import { getCalibrationSchedules, getDeviceWarranty, type CalibrationSchedule, type DeviceWarranty } from '@/lib/supabase';
import { daysUntil, isCalibrationOverdue, isWarrantyExpired, todayDateStr } from '@/lib/maintenance-utils';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import type { AlarmEvent } from '@/hooks/use-alarms';

export type MaintenanceAlarmId = 'calibration_overdue' | 'calibration_due' | 'warranty_expired' | 'warranty_due';

// AlarmEvent with the maintenance ids added. use-alarms itself is untouched.
export type DisplayAlarm = Omit<AlarmEvent, 'alarmId'> & {
  alarmId: AlarmEvent['alarmId'] | MaintenanceAlarmId;
  /** Due within UPCOMING_DAYS but not yet overdue: listed, never counted as active. */
  upcoming?: boolean;
};

const UPCOMING_DAYS = 7;
const POLL_MS = 5 * 60_000;

const inDays = (n: number) => (n <= 0 ? 'today' : `${n} day${n === 1 ? '' : 's'}`);

function readAcks(device: string): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.MAINTENANCE_ACK_PREFIX + device) ?? '{}'); } catch { return {}; }
}

function buildAlerts(schedules: CalibrationSchedule[], warranty: DeviceWarranty | null, acks: Record<string, string>): DisplayAlarm[] {
  const now = Date.now();
  const today = todayDateStr();
  const out: DisplayAlarm[] = [];
  const add = (eventId: string, alarmId: MaintenanceAlarmId, message: string, upcoming: boolean, daily: boolean) => {
    // Calibration acks last for the day; a warranty ack lasts until its end date changes (the id carries it).
    const acked = daily ? acks[eventId] === today : eventId in acks;
    if (upcoming && acked) return; // an acknowledged upcoming notice disappears
    out.push({
      eventId, alarmId, severity: 'warning', message, triggeredAt: now, upcoming,
      status: acked ? 'acked' : 'active', ackedAt: acked ? now : undefined,
    });
  };

  for (const s of schedules) {
    const what = s.maintenance_type === 'clean' ? 'cleaning' : 'calibration';
    const id = `maint:cal:${s.id}:${s.next_due_date}`;
    if (isCalibrationOverdue(s.next_due_date)) add(id, 'calibration_overdue', `${s.sensor_label} ${what} overdue`, false, true);
    else if (daysUntil(s.next_due_date) <= UPCOMING_DAYS) add(id, 'calibration_due', `${s.sensor_label} ${what} due (${inDays(daysUntil(s.next_due_date))})`, true, true);
  }
  if (warranty) {
    // Separate ids: acknowledging the upcoming notice must not pre-acknowledge the expiry.
    if (isWarrantyExpired(warranty.end_date)) add(`maint:warranty:${warranty.end_date}`, 'warranty_expired', 'Warranty expired', false, false);
    else if (daysUntil(warranty.end_date) <= UPCOMING_DAYS) add(`maint:warranty-soon:${warranty.end_date}`, 'warranty_due', `Warranty ends (${inDays(daysUntil(warranty.end_date))})`, true, false);
  }
  return out;
}

export function useMaintenanceAlerts(device: string | null | undefined) {
  const [data, setData] = useState<{ schedules: CalibrationSchedule[]; warranty: DeviceWarranty | null }>({ schedules: [], warranty: null });
  const [acks, setAcks] = useState<Record<string, string>>({});

  useEffect(() => {
    setData({ schedules: [], warranty: null });
    if (!device) { setAcks({}); return; }
    setAcks(readAcks(device));
    let cancelled = false;
    const load = async () => {
      const [schedules, warranty] = await Promise.all([getCalibrationSchedules(device), getDeviceWarranty(device)]);
      if (!cancelled) setData({ schedules, warranty });
    };
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [device]);

  const events = useMemo(() => buildAlerts(data.schedules, data.warranty, acks), [data, acks]);

  const ack = useCallback((eventId: string) => {
    if (!device) return;
    setAcks(prev => {
      const next = { ...prev, [eventId]: todayDateStr() };
      try { localStorage.setItem(STORAGE_KEYS.MAINTENANCE_ACK_PREFIX + device, JSON.stringify(next)); } catch { /* storage unavailable: ack lasts this session */ }
      return next;
    });
  }, [device]);

  return { events, ack };
}
