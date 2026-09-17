# Maintenance due-date alerts (Phase 1) + Helpdesk alerts (Phase 2, later)

**Status: Phase 1 shipped 2026-09-17.**

## Context

The header badge (shipped earlier) is a passive "glance" signal — it only
shows while something is overdue/open, and only to whoever happens to open
the dashboard. This phase adds an active, one-time push: an Activity Log
entry + email + Telegram message the moment a calibration/clean item or
warranty becomes due, using infrastructure that already existed for sensor
alarms.

Phase 2 (Help & Support notifications) is explicitly deferred — see
"Phase 2 scouting" below for what was discovered while planning this, which
changes what Phase 2 actually needs to be.

## Decision made

**Category strategy: option 2, new `category='maintenance'`.** Confirmed by
user. Implemented as a brand-new trigger/function pair
(`dispatch_maintenance_notification`), not an edit to the existing
`dispatch_alarm_notification` used by live sensor alarms — zero risk to
that path.

## What shipped

### 1. Migration (live via Supabase MCP + committed to `docs/migrations/maintenance-due-alerts.sql`)
- [x] Widened `activity_log_category_check` to allow `'maintenance'`.
- [x] `check_maintenance_due()` — daily scan function. **Differs from the
      original plan**: instead of a `detail->>due_date` dedup, it reuses the
      existing generic `alarm_state` table (already used by
      `check_device_offline_alarms()` etc.), keyed per-sensor-per-type for
      calibration (`calibration_<sensor_id>_<type>`) or per-device for
      warranty (`warranty_expiring`). Checks `<= current_date` (not `=`), so
      a missed cron run still catches up instead of silently skipping the
      item. Clears the state row once no longer due, so the *next*
      recurrence of the same item alerts again instead of staying
      permanently suppressed.
- [x] `dispatch_maintenance_notification()` + `trg_dispatch_maintenance_notification`
      trigger (AFTER INSERT ON activity_log, gated on
      `category='maintenance' AND action ILIKE 'Maintenance due:%'`),
      POSTing to the same two edge function URLs as the sensor-alarm
      trigger.
- [x] Daily cron `check-maintenance-due` at `0 2 * * *` UTC (10am MYT).
- [x] **Backlog handled**: 4 already-overdue calibration items (found during
      planning — `sf500_78407c` x2, `sf500_107888`, `sf500_1078bc`) were
      seeded into `alarm_state` as already-open *before* the trigger was
      created, per your call to not blast a months-old backlog on day one.
      Verified via dry run (`select check_maintenance_due()`) before *and*
      after the trigger went live — zero new `activity_log` rows either
      time, confirming no unintended email/Telegram fired during setup.

### 2. Edge functions (`send-alarm-email` v21, `send-alarm-telegram` v14 — both deployed, `verify_jwt: false` preserved)
- [x] Added `calibration_due` / `warranty_expiring` to `ALARM_LABELS` and
      `ALARM_ACTIONS` in both functions.
- [x] Gate relaxed to accept `action.startsWith('Maintenance due:')`
      alongside the existing `'Alarm triggered:'` check.
- [x] Added a shared `stripActionPrefix()` helper (strips either prefix) so
      maintenance body text doesn't double up the prefix.
- [x] Recipients: unchanged, reused `device_alert_subscriptions`-based logic
      in both functions as planned — no new audience logic.
- [x] **Post-live-test refinements** (your feedback after seeing the first
      real Telegram message): dropped the leading emoji for maintenance rows
      only (sensor alarms keep theirs); "Type" line is now a flat
      "Maintenance" for both calibration_due and warranty_expiring, instead
      of varying by alarmId/sensor name; added `detail.dueDate` (wired from
      `check_maintenance_due()`) and render it as a separate "Due: DD/MM/YY"
      part of the Alerts line — date format confirmed with you (DD/MM/YY,
      not the initially-guessed "Mon D, YYYY"). Removed the now-dead
      `calibration_due`/`warranty_expiring` entries from `ALARM_TYPES` /
      `ALARM_CATEGORIES` / `ALARM_ICONS` since the flat "Maintenance" type
      and no-icon rule bypass them entirely.

### 3. Frontend
- [x] `ActivityPage.tsx`: added `'maintenance'` to `CATEGORIES` and
      `CATEGORY_STYLE` (orange pill).
- [x] `supabase.ts`: added `'maintenance'` to `logActivity()`'s category
      union type.
- [x] `tsc --noEmit` and `npm run lint` clean after all frontend changes.

### 4. Testing
- [x] Confirmed `check_maintenance_due()` is idempotent (0 new rows on
      repeat runs, both before and after the trigger existed).
- [x] Confirmed cron job registered and active (`select * from cron.job
      where jobname = 'check-maintenance-due'`).
- [x] **Live-fired end-to-end on `test_dummy_01`** (a dedicated dummy
      device with no real subscribers): subscribed the test account,
      inserted a throwaway `calibration_schedule` row due today, ran
      `check_maintenance_due()` manually (not waiting for the 2am cron),
      confirmed the `activity_log` insert, confirmed the trigger fired via
      `net._http_response` (email correctly `skipped: no recipients` since
      the test account's `email_alerts_enabled` is off; Telegram
      `{"ok":true,"sent":1}`), and got real-device confirmation the message
      arrived and read correctly after 3 iterations (icon/type/due-date
      fixes above). One transient `pg_net` 5s timeout was observed right
      after a redeploy (cold start) — retried clean, not a code issue, but
      worth knowing `pg_net` doesn't auto-retry on timeout.
- [x] **All test artifacts cleaned up**: deleted the throwaway
      `calibration_schedule` row, its `alarm_state` entry, the `maintenance`
      category `activity_log` rows it produced, and the `test_dummy_01`
      subscription. Verified 0 remaining rows in all four tables after
      cleanup. The real 4-item backlog seed (`sf500_78407c` x2,
      `sf500_107888`, `sf500_1078bc`) was double-checked untouched
      throughout — scoped every cleanup query to `device = 'test_dummy_01'`.

## Phase 2 scouting (Help & Support) — found while planning, not yet built

An edge function `notify-case` **already exists and is live** (deployed,
`verify_jwt: true`), invoked client-side from `Helpdesk.tsx` for two events
today: `created` (case submitted) and `assigned` (staff assignment). It also
already has code paths for `status_changed` and `message_added` that are
**written but never invoked** anywhere in the codebase.

This means Phase 2 is likely much smaller than originally scoped — probably
just wiring 1-2 more `supabase.functions.invoke('notify-case', ...)` calls
in `Helpdesk.tsx` (e.g. on status change, on new message), not new
infrastructure. It's a separate, older pipeline from the
alarm/maintenance one (client-invoked per-event vs. DB-trigger +
cron-scan), so it doesn't reuse `dispatch_alarm_notification` /
`dispatch_maintenance_notification` at all — worth deciding, when we get to
it, whether to leave it as its own thing or fold it into the same
trigger-based pattern.

## Review

Went cleanly overall. Two real judgment calls beyond the category-strategy
decision: the backlog-seeding question (4 already-overdue items — worth
stopping for, since it directly determined whether real people got a real
email on day one for months-old items), and the message-copy iteration
(icon/type/due-date), which needed a live round-trip against a real
Telegram message rather than guessing at acceptable formatting up front —
good call to test before committing, since the first version (emoji,
sensor-name-suffixed Type, no due date) wasn't what was wanted, and that
only became obvious once actually seen on a phone.

Deliberate deviation from the original plan text: used the existing
`alarm_state` table for dedup instead of a bespoke `detail->>due_date`
comparison. It's the same mechanism already proven by every other
`check_*_alarms()` cron function in this project, so it was less new
surface area than the originally-sketched approach, and it comes with
built-in self-clearing (recurring due dates re-alert automatically).

Using `test_dummy_01` as a live-fire target (rather than only checking
`net._http_response` status codes) was the right level of rigor for
something that emails/messages real people — worth remembering as the
default test pattern for the Phase 2 Helpdesk work later, if that ends up
using this same trigger-based approach.
