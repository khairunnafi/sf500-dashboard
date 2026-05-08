-- Migration: whatsapp-summary-reports
-- Adds daily summary pg_cron job.
-- Run in Supabase dashboard → SQL Editor → New query.
-- Safe to run multiple times (uses unschedule before schedule).

-- ─── 1. Enable pg_cron extension ─────────────────────────────────────────────
create extension if not exists pg_cron;

-- ─── 2. Remove existing job if re-running ────────────────────────────────────
select cron.unschedule('sf500-daily-whatsapp-summary')
where exists (
  select 1 from cron.job where jobname = 'sf500-daily-whatsapp-summary'
);

-- ─── 3. Schedule daily summary at 00:00 UTC = 08:00 MYT ─────────────────────
select cron.schedule(
  'sf500-daily-whatsapp-summary',
  '0 0 * * *',
  $$
  select net.http_post(
    url     := 'https://qkqeysggrqhxizkdmbhx.supabase.co/functions/v1/send-daily-summary',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFrcWV5c2dncnFoeGl6a2RtYmh4Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc2MzY5MjUyOCwiZXhwIjoyMDc5MjY4NTI4fQ.ipM7nhhnfjWvckg6IEvGZZYqjPsPLmx5CAtU0ZPB_QE'
    ),
    body    := '{}'::jsonb
  );
  $$
);

-- ─── Verify ───────────────────────────────────────────────────────────────────
-- select jobname, schedule, active from cron.job where jobname = 'sf500-daily-whatsapp-summary';
