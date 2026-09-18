-- Migration: maintenance-due-alerts
-- Adds a one-time push alert (Activity Log + email + Telegram) when a
-- calibration/clean schedule or a device warranty becomes due, reusing the
-- same trigger -> edge-function pipeline sensor alarms already use.
-- Already applied live via Supabase MCP on 2026-09-17, including the
-- detail->>'dueDate' field consumed by send-alarm-email/send-alarm-telegram
-- to render a "Due: DD/MM/YY" line. This file is the committed record of
-- that change, safe to re-run (guards/CREATE OR REPLACE throughout).
-- Run in Supabase dashboard -> SQL Editor -> New query, if ever needed again.
--
-- Live-tested end-to-end on test_dummy_01 (a dedicated dummy device, no
-- real subscribers) before commit: activity_log insert -> trigger ->
-- both edge functions -> real Telegram delivery confirmed. One transient
-- pg_net timeout (5s) was observed on the first call right after an edge
-- function redeploy (cold start) and succeeded on retry — not a code bug,
-- just something to know if a real alert is ever missing (pg_net does not
-- currently retry on timeout).

BEGIN;

-- 1. Widen the activity_log category CHECK constraint to allow 'maintenance'.
ALTER TABLE public.activity_log
  DROP CONSTRAINT IF EXISTS activity_log_category_check;
ALTER TABLE public.activity_log
  ADD CONSTRAINT activity_log_category_check
    CHECK (category = ANY (ARRAY['relay'::text, 'dosing'::text, 'schedule'::text, 'config'::text, 'alarm'::text, 'system'::text, 'plug'::text, 'maintenance'::text]));

-- 2. Daily scan: for every device, find calibration_schedule rows and
-- device_warranty rows that are due/expired, and log one activity_log row
-- per newly-due item. Reuses the existing generic alarm_state table
-- (device, alarm_id, status, first_seen_at, confirmed_at, last_seen_at) for
-- dedup, keyed per-sensor-per-maintenance_type (calibration) or per-device
-- (warranty) so it fires exactly once per due-occurrence — robust to a
-- missed cron run (checks "< today", not "= today"), and re-arms itself
-- once the item is no longer due (done / rescheduled / renewed), so the
-- next recurrence of the same item alerts again instead of staying
-- permanently suppressed. Strict "<" (not "<=") deliberately matches the
-- dashboard's own overdue definition (isCalibrationOverdue,
-- getOverdueMaintenanceCount in maintenance-utils.ts / supabase.ts) so the
-- push and the dashboard badge/"Overdue" label always agree on the same day.
CREATE OR REPLACE FUNCTION public.check_maintenance_due()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare
  r record;
  v_state_id bigint;
begin
  for r in
    select cs.device, cs.sensor_label, cs.maintenance_type, cs.next_due_date,
           'calibration_' || cs.sensor_id || '_' || cs.maintenance_type as state_key
      from public.calibration_schedule cs
     where cs.next_due_date < current_date
  loop
    select id into v_state_id from public.alarm_state
     where device = r.device and alarm_id = r.state_key;

    if v_state_id is null then
      insert into public.alarm_state (device, alarm_id, status, first_seen_at, confirmed_at, last_seen_at)
      values (r.device, r.state_key, 'open', now(), now(), now());

      insert into public.activity_log (device, category, action, detail, source)
      values (
        r.device, 'maintenance',
        'Maintenance due: ' || initcap(r.maintenance_type) || ' — ' || r.sensor_label,
        jsonb_build_object('alarmId', 'calibration_due', 'sensorName', r.sensor_label, 'dueDate', r.next_due_date),
        'system'
      );
    else
      update public.alarm_state set last_seen_at = now() where id = v_state_id;
    end if;
  end loop;

  delete from public.alarm_state s
   where s.alarm_id like 'calibration_%'
     and not exists (
       select 1 from public.calibration_schedule cs
        where cs.device = s.device
          and 'calibration_' || cs.sensor_id || '_' || cs.maintenance_type = s.alarm_id
          and cs.next_due_date < current_date
     );

  for r in
    select dw.device, dw.end_date
      from public.device_warranty dw
     where dw.end_date < current_date
  loop
    select id into v_state_id from public.alarm_state
     where device = r.device and alarm_id = 'warranty_expiring';

    if v_state_id is null then
      insert into public.alarm_state (device, alarm_id, status, first_seen_at, confirmed_at, last_seen_at)
      values (r.device, 'warranty_expiring', 'open', now(), now(), now());

      insert into public.activity_log (device, category, action, detail, source)
      values (r.device, 'maintenance', 'Maintenance due: Warranty expired',
              jsonb_build_object('alarmId', 'warranty_expiring', 'dueDate', r.end_date), 'system');
    else
      update public.alarm_state set last_seen_at = now() where id = v_state_id;
    end if;
  end loop;

  delete from public.alarm_state s
   where s.alarm_id = 'warranty_expiring'
     and not exists (
       select 1 from public.device_warranty dw
        where dw.device = s.device and dw.end_date < current_date
     );
end;
$function$;

-- 3. Dispatch trigger — deliberately a NEW function/trigger, not an edit to
-- the existing dispatch_alarm_notification() used by live sensor alarms, so
-- this ships with zero risk to that path. Posts to the same two edge
-- functions (send-alarm-email, send-alarm-telegram), which branch on
-- action prefix ("Maintenance due:" vs "Alarm triggered:") to pick copy.
CREATE OR REPLACE FUNCTION public.dispatch_maintenance_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare
  v_secret text;
begin
  if new.category = 'maintenance' and new.action ilike 'Maintenance due:%' then
    select decrypted_secret into v_secret
      from vault.decrypted_secrets
     where name = 'alarm_dispatch_secret';

    if v_secret is not null then
      perform net.http_post(
        url     := 'https://qkqeysggrqhxizkdmbhx.supabase.co/functions/v1/send-alarm-email',
        headers := jsonb_build_object('Content-Type', 'application/json', 'X-Alarm-Secret', v_secret),
        body    := to_jsonb(new)
      );
      perform net.http_post(
        url     := 'https://qkqeysggrqhxizkdmbhx.supabase.co/functions/v1/send-alarm-telegram',
        headers := jsonb_build_object('Content-Type', 'application/json', 'X-Alarm-Secret', v_secret),
        body    := to_jsonb(new)
      );
    end if;
  end if;
  return new;
end;
$function$;

DROP TRIGGER IF EXISTS trg_dispatch_maintenance_notification ON public.activity_log;
CREATE TRIGGER trg_dispatch_maintenance_notification
AFTER INSERT ON public.activity_log
FOR EACH ROW
EXECUTE FUNCTION public.dispatch_maintenance_notification();

-- 4. Daily cron, 0200 UTC = 1000 MYT (matches the other daily housekeeping
-- jobs' UTC scheduling; chosen specifically outside the UTC 16:00-23:59
-- window where the UTC calendar date lags the MYT one, so current_date
-- inside check_maintenance_due() always matches the correct MYT day).
select cron.schedule(
  'check-maintenance-due',
  '0 2 * * *',
  $$select public.check_maintenance_due()$$
);

COMMIT;

-- One-time backfill note (2026-09-17): at the time this shipped, 4
-- calibration items were already overdue (sf500_78407c x2, sf500_107888,
-- sf500_1078bc). Those were seeded directly into alarm_state as 'open' so
-- the first cron run didn't blast a months-old backlog:
--
-- insert into public.alarm_state (device, alarm_id, status, first_seen_at, confirmed_at, last_seen_at)
-- select cs.device, 'calibration_' || cs.sensor_id || '_' || cs.maintenance_type, 'open', now(), now(), now()
-- from public.calibration_schedule cs
-- where cs.next_due_date < current_date
-- on conflict (device, alarm_id) do nothing;
--
-- Not idempotent to include in BEGIN/COMMIT above (it's a one-time seed,
-- not schema) — kept here as a record only, do not re-run without checking
-- alarm_state first.

-- Verify:
-- select jobname, schedule, active from cron.job where jobname = 'check-maintenance-due';
-- select device, alarm_id, status from public.alarm_state where alarm_id like 'calibration_%' or alarm_id = 'warranty_expiring';
-- select check_maintenance_due(); -- should be a no-op if nothing newly due
