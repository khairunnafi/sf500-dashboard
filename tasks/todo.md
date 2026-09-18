# Maintenance due-date alerts (Phase 1) + Helpdesk alerts (Phase 2)

**Status: Phase 1 and Phase 2 both shipped 2026-09-17/18, live in Supabase,
committed to local `dev` 2026-09-18** (`80d3cec` Phase 1, `0ae1091` Phase 2 +
post-review cleanup). Not pushed — local `dev` has diverged from
`origin/dev` (10 unrelated commits, including the `plug-http-control` PR
merge, not yet reconciled) — see `handoff.md`.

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
      warranty (`warranty_expiring`). Checks `< current_date` (updated
      post-review from the initial `<=` — see "Post-code-review fixes"
      below), so a missed cron run still catches up instead of silently
      skipping the item. Clears the state row once no longer due, so the
      *next* recurrence of the same item alerts again instead of staying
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

## Phase 2 — Help & Support (`notify-case`) — shipped 2026-09-18

Scouting during Phase 1 found `notify-case` already existed and was called
for `created`/`assigned`, with `status_changed`/`message_added` coded but
unused. Turned out to be far more broken than that scouting suggested.

### Two root-caused, pre-existing bugs (not introduced this session)
- [x] **CORS**: the function had zero CORS handling. Every browser call —
      including the `created` event, going back to whenever this function
      was first written — failed at the OPTIONS preflight with a 405.
      `Helpdesk.tsx`'s `.catch(() => {})` on the invoke call swallowed this
      completely; no email had ever actually sent. Fixed: added
      `corsHeaders` + explicit `OPTIONS` handling.
- [x] **Impossible PostgREST embed**: `creator:user_profiles!cases_created_by_fkey(...)`
      tried to embed `user_profiles` via a foreign key that actually points
      to `auth.users`, not `user_profiles` — there is no direct FK between
      `cases` and `user_profiles` (they're sibling FKs to the same parent).
      This always 404'd (`PGRST200`), independent of the CORS bug. Fixed:
      two-step lookup (fetch case, then fetch both profiles by id), same
      pattern `send-alarm-telegram` already uses for
      `device_alert_subscriptions` for the identical reason.
- [x] Confirmed via `pg_net`-based direct invocation (bypassing the browser
      entirely, using the anon key as a valid JWT) before asking for another
      browser round-trip — user had asked not to "redo the same cycle with
      no output" after the CORS fix alone wasn't enough.

### Decisions made
- [x] `status_changed` wired for **resolved** and **closed** transitions
      only (not the auto `open→in_progress`, judged too low-value/noisy).
- [x] `email_alerts_enabled` gates the **staff broadcast** only, not the
      case creator's own emails about their own case — the toggle is
      UI-labeled specifically as "alerted when a device raises an alarm",
      so applying it to the creator's own transactional confirmation would
      have been an unintended side effect of an unrelated setting.
- [x] `message_added` removed entirely (dead code — no reply/message-thread
      UI exists anywhere in the app despite a `case_messages` table
      existing in the DB).
- [x] No Telegram for Help & Support — email only, by explicit choice
      (Telegram stays reserved for time-sensitive sensor/maintenance
      alerts).

### Email redesign
- [x] Replaced the plain unstyled HTML template with a branded one: logo
      (`redtone-logo.png`, already used on Login/Signup), primary green
      accent bar (`#10B981`), case meta panel, colored priority/status
      pills, real button-styled CTA, explicit `light` `color-scheme` so
      clients stop auto-inverting it to dark (the original plain HTML had
      no explicit colors and was rendering dark/illegible in Gmail).
- [x] Previewed via a claude.ai Artifact (iframed the *exact* email HTML,
      not an approximation) before touching the live function — caught
      "no all-caps titles" feedback there instead of via another real send.
- [x] Found and fixed a **separate live bug** while building this: the
      "View Case" link and logo `src` pointed at `redtoneiot.com`, which is
      stuck in the known Cloudflare redirect loop already in project memory
      as unresolved. Switched both to `iot.redtone.com` (confirmed working
      via `curl`), matching what `send-alarm-email`'s `DASHBOARD_URL`
      already uses.
- [x] Added `escapeHtml()` for case title/description before interpolating
      into the HTML email — these are end-user-submitted text and weren't
      escaped in the original template.

### A second, unrelated bug found while testing
- [x] **"Acknowledge & Close" was gated on `!isStaff`, not ownership.** A
      staff member's own case (e.g. a test case, or any case a staff member
      files themselves) could never be closed by them, since the button
      only rendered for non-staff users. Fixed: gated on
      `c.created_by === currentUserId` instead, so it's about who owns the
      case, not what role they hold. Required threading a new
      `currentUserId` prop into `CaseDetailView`.

### Testing
- [x] Live-fired `created`/`status_changed` end-to-end via direct `pg_net`
      calls (bypassing the browser, using the anon key) at each fix
      iteration, confirming `{"ok":true}` before asking for another real
      browser test — 4 real test cases (`CASE-2026-0002..0005`) were
      created in the live `cases` table during this process.
- [x] **All 4 test cases deleted** after confirming everything worked (no
      attachments existed to clean up separately).
- [x] Real emails went to `Ali Imran` and `Khairun Nafi` (real staff,
      `email_alerts_enabled = true`) during this testing — done with
      explicit user consent, not accidental.

## Post-code-review fixes (both phases, 2026-09-18)

One `/code-review` pass on the full combined diff (Maintenance + Helpdesk),
10 findings. Fixed: #1 (duplicate `notify-case` calls possible from
Acknowledge & Close — added an `acknowledging` guard + disabled button
state), #3 (`getOpenCaseCount` excluded `resolved`, the exact status with a
real pending action — added it), #4 (maintenance push fired a day before the
dashboard badge agreed anything was overdue — aligned `check_maintenance_due()`
to strict `<`, matching `isCalibrationOverdue`/`getOverdueMaintenanceCount`),
#5 (em dash rendered differently between email and Telegram for the same
maintenance event — aligned to match), #6 (maintenance detection redundantly
re-derived from action-text prefix matching instead of the reliable
`category` field — simplified both edge functions to gate on `category`),
#9 (`notify-case` invoke pasted at 4 call sites in `Helpdesk.tsx` — extracted
a `notifyCase()` helper), #10 (`DashboardHeader`'s case-count effect
depended on the whole `userProfile` object instead of a stable primitive,
a re-fire hazard already flagged elsewhere in this project's memory —
switched to a derived `profileLoaded` boolean).

Explicitly skipped, each re-confirmed with the user rather than assumed:
- **#2** (widen the staff case badge to include unassigned cases) — this is
  the *same* scope question already settled explicitly in an earlier
  session (badge = "mine + assigned to me", not the full team queue).
  Re-raised by code review from a different angle; re-declined, not missed.
- **#7** (merge the new `dispatch_maintenance_notification` trigger into the
  live `dispatch_alarm_notification`) — the duplication was a *deliberate*
  safety choice made earlier this session specifically to avoid touching a
  live, production-critical trigger for a DRY win. Re-confirmed, not
  reversed.
- **#8** (`stripActionPrefix`/`formatDueDate` duplicated between the two
  alarm edge functions) — matches this repo's own existing, explicitly
  commented convention for these exact two files (`ALARM_LABELS`/
  `ALARM_ACTIONS` are already duplicated the same way, on purpose,
  because the functions deploy independently).

An `/code-review ultra` pass was started afterward and stopped mid-run
(still on "Angle C") at the user's request — not resumed, no findings from
it exist.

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

### Phase 2 addendum

That pattern paid off immediately: Phase 2 turned out to be almost entirely
bug-fixing a function that had silently never worked (CORS + an impossible
PostgREST embed), not the "wire up 1-2 more calls" the Phase 1 scouting
assumed. Neither bug would have been caught without direct server-side
invocation and reading actual Postgres/edge-function logs — the client-side
`.catch(() => {})` pattern in `Helpdesk.tsx` had been silently swallowing
every failure since the function was first written, so "no error shown" was
never evidence anything worked. `mcp__supabase__query_logs` (the
`function_edge_logs`/`function_logs` sources) was the tool that actually
surfaced the root causes, not guessing from the code alone.

Also worth remembering: when a request implies real design taste ("but the
email we need to design the format"), previewing via a claude.ai Artifact
that iframes the *actual* HTML that will ship (not a mockup or
approximation) let design iteration happen without spending another real
send-and-check cycle each time — same principle as the `test_dummy_01`
pattern, applied to visual review instead of functional verification.
