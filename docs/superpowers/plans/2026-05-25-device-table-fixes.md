# Device Table Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix three bugs in the Admin Panel device table — stale online/offline status, stale sensor IDs after edits, and duplicate sensor IDs persisting in the database.

**Architecture:** Two independent changes: (1) a SQL migration run in Supabase to enforce uniqueness on `sensor_config` and clean up the existing duplicate, (2) a one-line polling interval added to `AdminDevicePanel.tsx` so the table self-refreshes every 30 seconds. No new files, no new dependencies.

**Tech Stack:** React (useEffect, setInterval), Supabase SQL editor

---

## Background

All three issues trace back to two root causes:

| Bug | Root cause |
|-----|------------|
| Status stays "Offline" even when device is online | `load()` runs once at mount — no auto-refresh |
| Sensor shows `ec_03` after you changed it to `ec_04` | Same — stale snapshot; also no inline-edit UI so change must be delete+re-add |
| Two `wl_14` entries on `SF500-1078BC` | No `UNIQUE` constraint on `sensor_config(device, sensor_id)` |

---

## File Map

| File | Change |
|------|--------|
| `docs/migrations/device-table-fixes.sql` | **Create** — SQL migration: delete duplicate, add UNIQUE constraint |
| `src/components/admin/AdminDevicePanel.tsx` | **Modify line 92** — add `setInterval` to the existing mount `useEffect` |

---

## Risk Assessment

### Task 1 risks (SQL migration)

| # | Risk | Likelihood | Severity | Mitigation |
|---|------|-----------|---------|------------|
| R1 | Wrong duplicate row deleted | Low | Low | Both `wl_14` rows for `sf500_1078bc` have identical `device` + `sensor_id` — neither carries extra config data, so it doesn't matter which is kept. Lowest `id` wins. |
| R2 | Other undiscovered duplicates across the table | Low | Low | The `DELETE` step is written against the whole table, not just `wl_14`. It will remove all duplicates in one pass before the constraint is added. Run the verification query (Task 1, Step 3) to confirm zero remain. |
| R3 | Constraint fails because duplicates still exist | Low | Medium | If Step 2 (DELETE) partially failed, the `ALTER TABLE` will error. The steps are in one SQL block — if the DELETE doesn't run cleanly the constraint won't be applied. **Mitigation:** wrap both statements in a transaction (see note below). |
| R4 | Other code paths insert into `sensor_config` without the duplicate check | Medium | Medium | The device auto-registration flow in `DeviceRegistration.tsx` or backend Edge Functions might also insert sensor rows. After adding the constraint, any such insert with a duplicate `(device, sensor_id)` will throw a Supabase error instead of silently creating a dupe. **Action:** grep `sensor_config` across the codebase before applying the constraint (see Step 1a added below). If any insert path lacks a conflict handler, add `ON CONFLICT DO NOTHING`. |

> **Transaction wrapper** — to make the migration atomic, the SQL should be wrapped in `BEGIN; ... COMMIT;` so if the constraint fails, the DELETE is also rolled back and the table is left unchanged.

---

### Task 2 risks (polling)

| # | Risk | Likelihood | Severity | Mitigation |
|---|------|-----------|---------|------------|
| R5 | Table flashes "Loading…" every 30s | **High** | High | `load()` currently calls `setLoading(true)` which hides the entire table and shows a spinner. Running it on a timer means the admin sees the table disappear every 30 seconds. **Mitigation:** pass a `silent` flag to `load()` for background polls — skip the loading state, just update the data in place. Task 2 is updated below to include this fix. |
| R6 | Polling fires while drawer is open (mid-edit) | Low | Low | The drawer uses its own `selected` state. `load()` updates `devices` and `allUsers` but does not overwrite `selected` unless the user closes and reopens the drawer. No disruption to in-progress edits. |
| R7 | High query volume with multiple admin tabs | Low | Low | Each poll fires 3–4 Supabase queries. At 30s intervals with one admin session this is ~8 queries/min — well within Supabase free/pro limits. Would only become a concern at dozens of concurrent admin sessions. |
| R8 | Stale closure capturing old `load` reference | None | — | `load` only calls stable Supabase client methods and React state setters (which are referentially stable). No closure staleness. |

---

## Task 1: SQL migration — clean up duplicate + add UNIQUE constraint

**Files:**
- Create: `docs/migrations/device-table-fixes.sql`

This migration does two things in order:
1. Deletes all duplicate rows in `sensor_config`, keeping the one with the lowest `id`.
2. Adds a `UNIQUE` constraint so no future duplicate can be inserted (from the UI or directly).

- [ ] **Step 1a: Audit all code that inserts into sensor_config (addresses R4)**

Run this from the `sf500/` directory:

```bash
grep -rn "sensor_config" src/ supabase/ --include="*.ts" --include="*.tsx" --include="*.sql" | grep -i "insert\|upsert"
```

For every result found: check if it already handles conflicts. If any raw `.insert()` call lacks `.onConflict()` or `ON CONFLICT DO NOTHING`, add it before applying the constraint. If none found, proceed.

- [ ] **Step 1b: Write the migration file**

Create `docs/migrations/device-table-fixes.sql` with this exact content (transaction-wrapped per R3):

```sql
BEGIN;

-- Remove duplicate sensor rows, keeping the earliest (lowest id) per (device, sensor_id) pair
DELETE FROM sensor_config
WHERE id IN (
  SELECT id FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (PARTITION BY device, sensor_id ORDER BY id) AS rn
    FROM sensor_config
  ) ranked
  WHERE rn > 1
);

-- Prevent duplicates at the database level
-- If the DELETE above left any duplicates (shouldn't happen), this will error and the
-- whole transaction rolls back, leaving the table untouched.
ALTER TABLE sensor_config
  ADD CONSTRAINT sensor_config_device_sensor_id_unique
  UNIQUE (device, sensor_id);

COMMIT;
```

- [ ] **Step 2: Run the migration in Supabase**

1. Open Supabase dashboard → **SQL Editor**
2. Paste the contents of `device-table-fixes.sql`
3. Click **Run**
4. Confirm no errors in the output panel

- [ ] **Step 3: Verify the duplicate is gone**

In the Supabase SQL Editor, run:

```sql
SELECT device, sensor_id, COUNT(*) AS cnt
FROM sensor_config
GROUP BY device, sensor_id
HAVING COUNT(*) > 1;
```

Expected output: **0 rows** (empty result set).

- [ ] **Step 4: Verify the constraint exists**

```sql
SELECT conname, contype
FROM pg_constraint
WHERE conname = 'sensor_config_device_sensor_id_unique';
```

Expected output: one row with `contype = u`.

- [ ] **Step 5: Verify the admin panel table shows no duplicate for SF500-1078BC**

Open the Admin Panel in the browser → refresh the page → the `SF500-1078BC` row should show `ec_03 wl_13 wl_14` (three badges, no duplicate).

- [ ] **Step 6: Commit**

```bash
git add docs/migrations/device-table-fixes.sql
git commit -m "fix: remove duplicate sensor_config rows and add unique constraint"
```

---

## Task 2: Auto-refresh — add 30-second polling to AdminDevicePanel

**Files:**
- Modify: `src/components/admin/AdminDevicePanel.tsx:92`

The component already has a `load` function that fetches all data fresh from Supabase and recomputes `isOnline` against the current `Date.now()`. We just need it to run on a timer, not only at mount. One line change.

> **Why 30 seconds?** The device heartbeat updates `device_management.updated_at` every ~30s. Polling at the same cadence means the worst-case staleness is one missed heartbeat window, which is acceptable for an admin panel.

- [ ] **Step 1: Add the `silent` parameter to `load()` (fixes R5 — prevents table flash)**

Open `src/components/admin/AdminDevicePanel.tsx`.

Find the `load` function (currently starts at ~line 94):

```typescript
const load = async () => {
  setLoading(true);
  try {
```

Replace the signature and the loading state lines so background polls skip the spinner:

```typescript
const load = async (silent = false) => {
  if (!silent) setLoading(true);
  try {
```

Also find the `finally` block of the same function:

```typescript
  } finally {
    setLoading(false);
  }
```

Replace with:

```typescript
  } finally {
    if (!silent) setLoading(false);
  }
```

- [ ] **Step 2: Update the useEffect to poll silently**

Find line 92 (the mount effect):

```typescript
useEffect(() => { load(); }, []);
```

Replace it with:

```typescript
useEffect(() => {
  load();
  const interval = setInterval(() => load(true), 30_000);
  return () => clearInterval(interval);
}, []);
```

The initial `load()` (no argument) shows the spinner as before. Background polls pass `true` — data refreshes in place, no flicker.

The `return () => clearInterval(interval)` cleanup prevents the timer from leaking if the component unmounts.

- [ ] **Step 3: Verify the app still compiles**

```bash
cd /Users/mohdsaif/Documents/REDtone/Project-SF500/Dashboard/sf500
npm run build
```

Expected: build completes with no TypeScript errors. (The change touches no types.)

- [ ] **Step 4: Manual verification — status auto-updates**

1. Open Admin Panel in browser, note the current status of any device.
2. In Supabase, manually update `device_management.updated_at` for that device to `now()`:
   ```sql
   UPDATE device_management
   SET updated_at = now()
   WHERE device = 'sf500_78407c';
   ```
3. Wait up to 30 seconds — the row's status should flip to **Online** without any page interaction.

- [ ] **Step 5: Manual verification — sensor change auto-appears**

1. In Supabase, delete the `ec_03` row for `sf500_107888` from `sensor_config` and insert `ec_04`:
   ```sql
   DELETE FROM sensor_config WHERE device = 'sf500_107888' AND sensor_id = 'ec_03';
   INSERT INTO sensor_config (device, sensor_id) VALUES ('sf500_107888', 'ec_04');
   ```
2. Wait up to 30 seconds — the sensor badge in the table should change from `ec_03` to `ec_04`.
3. Clean up: revert to `ec_03` if needed:
   ```sql
   DELETE FROM sensor_config WHERE device = 'sf500_107888' AND sensor_id = 'ec_04';
   INSERT INTO sensor_config (device, sensor_id) VALUES ('sf500_107888', 'ec_03');
   ```

- [ ] **Step 6: Commit**

```bash
git add src/components/admin/AdminDevicePanel.tsx
git commit -m "fix: poll device data every 30s so status and sensors stay fresh"
```

---

## Self-Review

**Spec coverage:**
- ✅ Bug 1 (status stale) → Task 2 polling
- ✅ Bug 2 (sensor ID stale) → Task 2 polling (change made in Supabase becomes visible within 30s)
- ✅ Bug 3 (duplicate sensors) → Task 1 migration removes existing duplicate + constraint blocks future ones

**Placeholder scan:** No TBDs or vague steps — every step has exact code or SQL.

**Type consistency:** `load(silent = false)` — the default keeps all existing call sites (`load()`, `await load()`) working without changes. Only the `setInterval` call passes `true`.

**Risk coverage:** All 8 identified risks are addressed — R4 via audit step 1a, R3 via transaction wrapper, R5 via silent flag, R6/R7/R8 accepted as low/none.

**Gap check:** The sensor edit UX gap (no inline-edit, must delete+re-add) is by design for this plan — polling covers the "I edited directly in Supabase" scenario. An in-panel edit-sensor feature is out of scope here.

---

## Known Limitations

**Drawer status is not live during a poll.** When the admin opens a device's Edit drawer, `selected` state is set to a snapshot of that device at open-time. Background polls update `devices` and `allUsers` in the main table but do not overwrite `selected`. If a device's status changes (e.g., goes from Offline → Online) while the drawer is open, the drawer header will still show the old status. The main table row behind it will update correctly. Closing and reopening the drawer picks up the latest state. This is acceptable for an admin panel at current scale — a full live-drawer would require restructuring `selected` to be a derived selector off `devices`, which is out of scope here.
