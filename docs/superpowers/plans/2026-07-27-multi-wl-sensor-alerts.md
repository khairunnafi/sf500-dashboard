# Multi-Water-Level-Sensor Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each water-level sensor on a device alarm independently (its own debounce, its own activity-log entry, its own email/Telegram dispatch) and name which sensor triggered, without touching firmware, the MQTT payload shape, or per-card config persistence (tracked separately — see spec's "Companion workstream").

**Architecture:** `use-alarms.ts` gains a new `waterLevelSensors: WlSensorReading[]` input (replacing today's single `waterlevelMin`/`tankHeightMm`/`maxCapacityLitres`) and loops over it instead of assuming one water-level reading per device. A small composite tracking-key (`"wl_low:wl_14"`) threads the sensor id through the existing debounce/dedup machinery without changing `AlarmId` into a non-literal type. `Dashboard.tsx` builds this array from today's existing single-sensor state (a one-element array) so every currently-deployed device behaves identically to today until the companion workstream supplies real multi-sensor data.

**Tech Stack:** React 18 + TypeScript (Vite), Supabase Edge Functions (Deno).

## Global Constraints

- No firmware changes, no MQTT payload shape changes, no changes to `getWaterLevelConfig`/`saveTankConfig` — all explicitly out of scope per the spec's non-goals.
- `AlarmId` (`device_offline` | `ec_sensor_missing` | `wl_sensor_missing` | `ec_low` | `ec_high` | `wl_low` | `wl_high` | `auto_dosing_alarm`) stays a fixed literal union — switch-exhaustiveness must not regress for any existing case.
- Every single-sensor device must behave byte-identically to today (message wording, debounce timing, activity log entries) until the companion workstream lands real multi-sensor data.
- This repo has no unit test runner configured (`package.json` has no `test` script, no vitest/jest dependency — confirmed 2026-07-27). Verification throughout this plan uses `npx tsc --noEmit -p tsconfig.app.json` + `npx eslint`, plus live/manual checks against the real dev server, Supabase, and deployed edge functions — the same method used for every other change in this project this session. Do not introduce a test framework as part of this plan; that would be unrelated scope creep.
- Use `npx tsc --noEmit -p tsconfig.app.json`, never bare `npx tsc --noEmit` — the root `tsconfig.json` has `"files": []` and delegates to project references, so the bare form silently checks nothing and exits 0 regardless of real errors (discovered 2026-07-27 while executing this plan).
- Baseline: `npx tsc --noEmit -p tsconfig.app.json` on a clean checkout (before this plan's changes) already reports 4 pre-existing errors, all in files this plan never touches — `AdminDevicePanel.tsx:361`, `AdminDevicePanel.tsx:537`, `MalaysiaDeviceMap.tsx:2`, `MalaysiaDeviceMap.tsx:4`. These are not regressions from this plan; every verification step below should expect exactly these 4 plus whatever this plan's own changes introduce, not zero.

---

## Phase 1 — Data contract + compatibility shim

**Scope:** Change `use-alarms.ts`'s public interface to the array-based contract and wire `Dashboard.tsx` to it via a one-element shim. No behavior change yet — the alarm engine still only reads index `[0]` internally. This isolates "does the interface refactor break anything" from Phase 2's new per-sensor logic.

### Task 1.1: Add `WlSensorReading` type and switch `UseAlarmsParams` to the array contract

**Files:**
- Modify: `Dashboard/sf500/src/hooks/use-alarms.ts:63-78` (add type, change `LatestValues` usage sites unaffected), `:255-289` (interface + destructure)

**Interfaces:**
- Produces: `export interface WlSensorReading { sensorId: string; sensorName?: string; present: boolean; value: number | null; minThreshold: number; tankHeightMm: number; maxCapacityLitres: number; }` — the seam the companion workstream will eventually populate with real data.
- Produces: `UseAlarmsParams.waterLevelSensors: WlSensorReading[]` replaces `waterlevelMin`/`tankHeightMm`/`maxCapacityLitres`.

- [ ] **Step 1: Add the `WlSensorReading` type**

Insert directly after the `LatestValues` interface (after line 78):

```ts
export interface WlSensorReading {
  sensorId: string;
  sensorName?: string;
  present: boolean;
  value: number | null;
  minThreshold: number;
  tankHeightMm: number;
  maxCapacityLitres: number;
}
```

- [ ] **Step 2: Replace the three single-value WL params in `UseAlarmsParams`**

Change (around line 255-274):

```ts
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
  waterlevelMin: number;
  tankHeightMm: number;
  maxCapacityLitres: number;
  deviceName: string | null;
  currentUserName?: string | null;
  notificationsEnabled?: boolean;
  sendNotification?: (options: AppNotificationOptions) => Promise<boolean>;
}
```

to:

```ts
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
  deviceName: string | null;
  currentUserName?: string | null;
  notificationsEnabled?: boolean;
  sendNotification?: (options: AppNotificationOptions) => Promise<boolean>;
}
```

- [ ] **Step 3: Update the destructure at `export function useAlarms(...)`**

Change (around line 276-289):

```ts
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
  currentUserName,
  notificationsEnabled,
  sendNotification,
}: UseAlarmsParams) {
```

to:

```ts
export function useAlarms({
  dataHistory,
  sensorStatus,
  autoDosingInfo,
  deviceStatus,
  ecThreshold,
  waterLevelSensors,
  deviceName,
  currentUserName,
  notificationsEnabled,
  sendNotification,
}: UseAlarmsParams) {
```

- [ ] **Step 4: Temporarily reference `waterLevelSensors[0]` in place of the old single values, to isolate this phase from Phase 2's real loop**

This is scaffolding only — Phase 2 replaces it. Find the two places that used the old params directly:

`latestValuesRef` initializer (around line 305-307):

```ts
  const latestValuesRef = useRef<LatestValues>({
    ecMs: null, wl: null, ecThreshold, waterlevelMin, tankHeightMm, maxCapacityLitres,
  });
```

becomes:

```ts
  const latestValuesRef = useRef<LatestValues>({
    ecMs: null,
    wl: null,
    ecThreshold,
    waterlevelMin: waterLevelSensors[0]?.minThreshold ?? 0,
    tankHeightMm: waterLevelSensors[0]?.tankHeightMm ?? 0,
    maxCapacityLitres: waterLevelSensors[0]?.maxCapacityLitres ?? 0,
  });
```

The `useEffect` that refreshes it (around line 319-321):

```ts
  useEffect(() => {
    latestValuesRef.current = { ecMs, wl, ecThreshold, waterlevelMin, tankHeightMm, maxCapacityLitres };
  }, [ecMs, wl, ecThreshold, waterlevelMin, tankHeightMm, maxCapacityLitres]);
```

becomes:

```ts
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
```

And the `activeAlarmIds` `useMemo` (around line 340-351) — only the dependency array and the three `waterlevelMin`/`tankHeightMm` reads change, logic unchanged:

```ts
  const activeAlarmIds = useMemo<Set<string>>(() => {
    const active = new Set<string>();
    if (deviceName && deviceStatus === 'offline') active.add('device_offline');
    if (sensorStatus !== null && !sensorStatus.ec) active.add('ec_sensor_missing');
    if (sensorStatus !== null && !sensorStatus.wl) active.add('wl_sensor_missing');
    if (ecMs !== null && sensorStatus?.ec !== false && ecMs < ecThreshold.min) active.add('ec_low');
    if (ecMs !== null && sensorStatus?.ec !== false && ecMs > ecThreshold.max) active.add('ec_high');
    const wlMin = waterLevelSensors[0]?.minThreshold ?? 0;
    const wlTankHeight = waterLevelSensors[0]?.tankHeightMm ?? 0;
    if (wl !== null && sensorStatus?.wl !== false && wl < wlMin) active.add('wl_low');
    if (wl !== null && sensorStatus?.wl !== false && wlTankHeight > 0 && wl > wlTankHeight * WL_HIGH_FRACTION) active.add('wl_high');
    if (autoDosingInfo?.state === 'alarm') active.add('auto_dosing_alarm');
    return active;
  }, [ecMs, wl, sensorStatus, autoDosingInfo, deviceStatus, deviceName, ecThreshold, waterLevelSensors]);
```

- [ ] **Step 5: Verify it type-checks**

Run: `cd Dashboard/sf500 && npx tsc --noEmit -p tsconfig.app.json`
Expected: no errors. (There will be one expected error, from `Dashboard.tsx` not yet passing `waterLevelSensors` — that's fixed in Task 1.2, don't worry about it yet if running this in isolation.)

- [ ] **Step 6: Commit**

```bash
git add src/hooks/use-alarms.ts
git commit -m "refactor(alarms): switch WL params to array-based contract (index-0 only)"
```

### Task 1.2: Wire `Dashboard.tsx`'s compatibility shim

**Files:**
- Modify: `Dashboard/sf500/src/pages/Dashboard.tsx:1` (add `useMemo` import), `:19` (import `WlSensorReading` type), `:858-871` (build shim, update call site)

**Interfaces:**
- Consumes: `WlSensorReading` from `@/hooks/use-alarms` (Task 1.1).
- Consumes existing Dashboard.tsx state: `sensorPresence: SensorPresence | null`, `dataHistory`, `sensorStatus`, `waterlevelMin`, `tankHeightMm`, `maxCapacityLitres` — all already present, none of these are being removed.

- [ ] **Step 1: Add `useMemo` to the React import**

Change line 1:

```ts
import { useState, useEffect, useCallback, useRef } from 'react';
```

to:

```ts
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
```

- [ ] **Step 2: Import the new type**

Change line 19:

```ts
import { useAlarms } from '@/hooks/use-alarms';
```

to:

```ts
import { useAlarms, type WlSensorReading } from '@/hooks/use-alarms';
```

- [ ] **Step 3: Build the shim and update the `useAlarms(...)` call**

Change (around line 858-871):

```ts
  const { alarmEvents, ackAlarm, dataReady: alarmsDataReady } = useAlarms({
    dataHistory,
    sensorStatus,
    autoDosingInfo,
    deviceStatus: deviceStatus.status,
    ecThreshold,
    waterlevelMin,
    tankHeightMm,
    maxCapacityLitres,
    deviceName: selectedDeviceName,
    currentUserName: currentProfile?.full_name ?? currentProfile?.name ?? null,
    notificationsEnabled,
    sendNotification,
  });
```

to:

```ts
  // Compatibility shim: wraps today's single water-level reading into the
  // array shape use-alarms.ts now expects. One element until the companion
  // workstream (firmware + MQTT payload + per-sensor config, tracked
  // separately) supplies real multi-sensor data — see
  // docs/superpowers/specs/2026-07-27-multi-wl-sensor-alerts-design.md.
  const waterLevelSensors = useMemo<WlSensorReading[]>(() => {
    const wlEntry = sensorPresence?.wl?.[0];
    const latestWl = dataHistory.length > 0 ? dataHistory[0].waterlevel : null;
    return [{
      sensorId: wlEntry?.id ?? 'wl',
      sensorName: wlEntry?.name || undefined,
      present: sensorStatus?.wl ?? false,
      value: latestWl,
      minThreshold: waterlevelMin,
      tankHeightMm,
      maxCapacityLitres,
    }];
  }, [sensorPresence, dataHistory, sensorStatus, waterlevelMin, tankHeightMm, maxCapacityLitres]);

  const { alarmEvents, ackAlarm, dataReady: alarmsDataReady } = useAlarms({
    dataHistory,
    sensorStatus,
    autoDosingInfo,
    deviceStatus: deviceStatus.status,
    ecThreshold,
    waterLevelSensors,
    deviceName: selectedDeviceName,
    currentUserName: currentProfile?.full_name ?? currentProfile?.name ?? null,
    notificationsEnabled,
    sendNotification,
  });
```

- [ ] **Step 4: Verify it type-checks and lints clean**

Run: `cd Dashboard/sf500 && npx tsc --noEmit -p tsconfig.app.json && npx eslint src/pages/Dashboard.tsx src/hooks/use-alarms.ts`
Expected: no errors, no warnings.

- [ ] **Step 5: Commit**

```bash
git add src/pages/Dashboard.tsx
git commit -m "feat(alarms): wire Dashboard.tsx to the WL sensor-array shim"
```

### Phase 1 — Risk Assessment

**Risk level: Low.** This is a pure interface refactor — the alarm engine still only ever looks at `waterLevelSensors[0]`, so for every device that exists today (which all have exactly one, or zero, WL sensors), the values flowing into `buildMessage`/`activeAlarmIds` are identical to before the change. The only realistic failure modes are: (a) a wiring mistake in the shim (wrong field mapped, e.g. swapping `minThreshold`/`tankHeightMm`), which `tsc` won't catch since both are `number`, or (b) `sensorPresence.wl` being empty/null on some devices, producing `sensorId: 'wl'` and `present: false` — need to confirm this doesn't spuriously trigger `wl_sensor_missing` for devices where it previously worked via `sensorStatus.wl` directly.

### Phase 1 — Verification Method

1. `npx tsc --noEmit -p tsconfig.app.json` and `npx eslint .` — must be clean.
2. Start the dev server (ask the user to open it — do not auto-start it, per this project's established convention) and select a real device with a water-level sensor. Confirm:
   - The Water Level card shows the same live reading as before this change.
   - No new console errors.
3. Regression-check against tonight's already-verified `wl_high` behavior: trigger (or wait for) a real `wl_low`/`wl_high` condition and confirm the alarm card text, debounce timing, and the resulting `activity_log` row (`action` text) are byte-identical to what was verified earlier this session — the shim must not change wording, since `sensorName` is `undefined` unless the device's WL sensor is actually named in `sensor_config`.
4. If the test device's WL sensor *is* named (e.g. "Mixing Tank" from earlier in this session) — confirm this phase does **not** yet show the name in alert text. That's expected; Phase 2 is what makes `buildMessage` actually use it. If the name already appears, something in this phase over-implemented Phase 2's work — stop and re-check Task 1.1 Step 4 didn't accidentally thread `sensorName` through.

---

## Phase 2 — Per-sensor loop, debounce/dedup keying, and sensor-aware messages

**Scope:** The actual new logic — `use-alarms.ts` evaluates every entry in `waterLevelSensors`, not just index 0, with fully independent debounce/dedup/lifecycle state per sensor, and includes the sensor's name in every message and log entry.

### Task 2.1: Composite tracking-key helpers, `AlarmEvent` gains sensor fields, `claimAlarmLog` takes a tracking key

**Files:**
- Modify: `Dashboard/sf500/src/hooks/use-alarms.ts:10-20` (`AlarmEvent`), `:240-251` (`claimAlarmLog`)

**Interfaces:**
- Produces: `trackingKey(alarmId: AlarmId, sensorId?: string): string`, `parseTrackingKey(key: string): { alarmId: AlarmId; sensorId?: string }` — used throughout Task 2.2.
- Produces: `AlarmEvent.sensorId?: string`, `AlarmEvent.sensorName?: string`.
- Produces: `claimAlarmLog(device: string, trackingKey: string, alarmId: AlarmId, event: 'triggered' | 'normalized'): boolean` (signature changed — was `(device, alarmId, event)`).

- [ ] **Step 1: Add `sensorId`/`sensorName` to `AlarmEvent`**

Change (lines 10-20):

```ts
export interface AlarmEvent {
  eventId: string;
  alarmId: AlarmId;
  severity: 'critical' | 'warning' | 'info';
  message: string;
  triggeredAt: number;
  status: 'active' | 'acked' | 'normalized';
  ackedAt?: number;
  ackedByName?: string;
  normalizedAt?: number;
}
```

to:

```ts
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
```

- [ ] **Step 2: Add the tracking-key helpers**

Insert after `genId()` (after line 69):

```ts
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
```

- [ ] **Step 3: Change `claimAlarmLog` to take the tracking key separately from the alarm type**

Change (lines 240-251):

```ts
function claimAlarmLog(device: string, alarmId: string, event: 'triggered' | 'normalized'): boolean {
  try {
    const key = `${STORAGE_KEYS.ALARM_LOG_PREFIX}${device}_${alarmId}_${event}`;
    const last = localStorage.getItem(key);
    const ttl = ALARM_LOG_TTL_MS[alarmId as AlarmId] ?? 90_000;
    if (last && Date.now() - Number(last) < ttl) return false;
    localStorage.setItem(key, String(Date.now()));
    return true;
  } catch {
    return true; // if localStorage is unavailable, allow the log
  }
}
```

to:

```ts
function claimAlarmLog(device: string, key: string, alarmId: AlarmId, event: 'triggered' | 'normalized'): boolean {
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
```

(Note: the `key` param is the tracking key, e.g. `wl_low:wl_14` or plain `ec_low` — `_key_` in the storage key stays a single path segment either way, since `:` doesn't collide with the `_` separator already used elsewhere in that key.)

- [ ] **Step 4: Verify it type-checks (expect call-site errors — fixed in Task 2.2)**

Run: `cd Dashboard/sf500 && npx tsc --noEmit -p tsconfig.app.json`
Expected: errors at every existing `claimAlarmLog(...)` call site (wrong arg count) — that's expected, Task 2.2 fixes them. Confirm there are no *other*, unrelated errors.

- [ ] **Step 5: Commit**

```bash
git add src/hooks/use-alarms.ts
git commit -m "refactor(alarms): add tracking-key helpers, sensor fields on AlarmEvent"
```

### Task 2.2: Sensor-aware `activeAlarmIds`, debounce/lifecycle effect, and message builders

**Files:**
- Modify: `Dashboard/sf500/src/hooks/use-alarms.ts:80-191` (message builders), `:293-321` (refs), `:340-460` (activeAlarmIds + lifecycle effect), `:485-510` (`ackAlarm`)

**Interfaces:**
- Consumes: `trackingKey`/`parseTrackingKey`/`WlSensorReading` from Task 2.1/1.1.
- Produces: `buildMessage(id: AlarmId, vals: LatestValues, sensorName?: string): string`, `buildLogTriggeredMessage(id: AlarmId, vals: LatestValues, sensorName?: string): string`, `buildLogAckedMessage(id: AlarmId, sensorName?: string): string`, `buildLogNormalizedMessage(id: AlarmId, sensorName?: string): string` — all four gain an optional trailing `sensorName` param.

- [ ] **Step 1: Add `sensorName` to the four message builders**

Change `buildMessage` (lines 80-117):

```ts
function buildMessage(id: AlarmId, vals: LatestValues): string {
  const { ecMs, wl, ecThreshold, waterlevelMin, tankHeightMm, maxCapacityLitres } = vals;

  const toL = (mm: number) =>
    maxCapacityLitres > 0 && tankHeightMm > 0
      ? (maxCapacityLitres / tankHeightMm) * mm
      : null;

  switch (id) {
    case 'device_offline':
      return 'Device offline — no data received';
    case 'ec_sensor_missing':
      return 'Sensor failure: EC';
    case 'wl_sensor_missing':
      return 'Sensor failure: Water Level';
    case 'ec_low':
      return `EC low · ${ecMs?.toFixed(2) ?? '?'} mS/cm (min ${ecThreshold.min})`;
    case 'ec_high':
      return `EC high · ${ecMs?.toFixed(2) ?? '?'} mS/cm (max ${ecThreshold.max})`;
    case 'wl_low': {
      const currentL = wl !== null ? toL(wl) : null;
      const minL = toL(waterlevelMin);
      return currentL !== null && minL !== null
        ? `Water level low · ${currentL.toFixed(1)} L (min ${minL.toFixed(1)} L)`
        : `Water level low · ${wl ?? '?'} mmH₂O (min ${waterlevelMin})`;
    }
    case 'wl_high': {
      const maxMm = tankHeightMm * WL_HIGH_FRACTION;
      const currentL = wl !== null ? toL(wl) : null;
      const maxL = toL(maxMm);
      return currentL !== null && maxL !== null
        ? `Water level high · ${currentL.toFixed(1)} L (max ${maxL.toFixed(1)} L)`
        : `Water level high · ${wl ?? '?'} mmH₂O (max ${maxMm.toFixed(0)})`;
    }
    case 'auto_dosing_alarm':
      return 'Auto-dosing stopped · EC did not respond';
  }
}
```

to:

```ts
function buildMessage(id: AlarmId, vals: LatestValues, sensorName?: string): string {
  const { ecMs, wl, ecThreshold, waterlevelMin, tankHeightMm, maxCapacityLitres } = vals;

  const toL = (mm: number) =>
    maxCapacityLitres > 0 && tankHeightMm > 0
      ? (maxCapacityLitres / tankHeightMm) * mm
      : null;
  const wlLabel = sensorName ? `Water level (${sensorName})` : 'Water level';

  switch (id) {
    case 'device_offline':
      return 'Device offline — no data received';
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
```

Change `buildLogTriggeredMessage` (lines 120-149):

```ts
function buildLogTriggeredMessage(id: AlarmId, vals: LatestValues): string {
  const { ecMs, wl, ecThreshold, waterlevelMin, tankHeightMm, maxCapacityLitres } = vals;
  const toL = (mm: number) =>
    maxCapacityLitres > 0 && tankHeightMm > 0
      ? (maxCapacityLitres / tankHeightMm) * mm
      : null;
  switch (id) {
    case 'device_offline':      return 'Alarm triggered: Device offline — no data received';
    case 'ec_sensor_missing':   return 'Alarm triggered: EC sensor missing — not responding';
    case 'wl_sensor_missing':   return 'Alarm triggered: Water level sensor missing — not responding';
    case 'ec_low':              return `Alarm triggered: EC low · ${ecMs?.toFixed(2) ?? '?'} mS/cm (min ${ecThreshold.min})`;
    case 'ec_high':             return `Alarm triggered: EC high · ${ecMs?.toFixed(2) ?? '?'} mS/cm (max ${ecThreshold.max})`;
    case 'wl_low': {
      const currentL = wl !== null ? toL(wl) : null;
      const minL = toL(waterlevelMin);
      return currentL !== null && minL !== null
        ? `Alarm triggered: Water level low · ${currentL.toFixed(1)} L (min ${minL.toFixed(1)} L)`
        : `Alarm triggered: Water level low · ${wl ?? '?'} mmH₂O (min ${waterlevelMin})`;
    }
    case 'wl_high': {
      const maxMm = tankHeightMm * WL_HIGH_FRACTION;
      const currentL = wl !== null ? toL(wl) : null;
      const maxL = toL(maxMm);
      return currentL !== null && maxL !== null
        ? `Alarm triggered: Water level high · ${currentL.toFixed(1)} L (max ${maxL.toFixed(1)} L)`
        : `Alarm triggered: Water level high · ${wl ?? '?'} mmH₂O (max ${maxMm.toFixed(0)})`;
    }
    case 'auto_dosing_alarm':   return 'Alarm triggered: Auto-dosing stopped · EC did not respond';
  }
}
```

to:

```ts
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
```

Change `buildLogAckedMessage` (lines 167-178):

```ts
function buildLogAckedMessage(id: AlarmId): string {
  switch (id) {
    case 'device_offline':      return 'Device offline alarm acknowledged';
    case 'ec_sensor_missing':   return 'EC sensor alarm acknowledged';
    case 'wl_sensor_missing':   return 'Water level sensor alarm acknowledged';
    case 'ec_low':              return 'EC low alarm acknowledged';
    case 'ec_high':             return 'EC high alarm acknowledged';
    case 'wl_low':              return 'Water level alarm acknowledged';
    case 'wl_high':             return 'Water level high alarm acknowledged';
    case 'auto_dosing_alarm':   return 'Auto-dosing alarm acknowledged';
  }
}
```

to:

```ts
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
```

Change `buildLogNormalizedMessage` (lines 180-191):

```ts
function buildLogNormalizedMessage(id: AlarmId): string {
  switch (id) {
    case 'device_offline':      return 'Alarm normalized: Device back online';
    case 'ec_sensor_missing':   return 'Alarm normalized: EC sensor back online';
    case 'wl_sensor_missing':   return 'Alarm normalized: Water level sensor back online';
    case 'ec_low':              return 'Alarm normalized: EC low resolved';
    case 'ec_high':             return 'Alarm normalized: EC high resolved';
    case 'wl_low':              return 'Alarm normalized: Water level restored';
    case 'wl_high':             return 'Alarm normalized: Water level high resolved';
    case 'auto_dosing_alarm':   return 'Alarm normalized: Auto-dosing alarm cleared';
  }
}
```

to:

```ts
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
```

`buildNotificationTitle` (lines 154-165) is **not** changed — the push-notification body already carries the sensor name via `buildMessage`; the title stays generic ("🌊 Water Level HIGH") for all sensors, keeping this change's surface area smaller.

- [ ] **Step 2: Add the per-sensor lookup ref alongside the existing `latestValuesRef`**

Change (around line 293, inside the hook body, right after `pendingTimersRef`):

```ts
  // Refs that let timer callbacks read the latest values without stale closures
  const pendingTimersRef = useRef<Map<AlarmId, ReturnType<typeof setTimeout>>>(new Map());
```

to:

```ts
  // Refs that let timer callbacks read the latest values without stale closures.
  // Keyed by tracking key (e.g. "wl_low:wl_14"), not bare AlarmId, so two WL
  // sensors alarming at once get fully independent debounce timers.
  const pendingTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // Per-sensor WL readings, refreshed whenever waterLevelSensors changes —
  // looked up by sensorId when a debounce timer fires, since the timer's
  // closure would otherwise see stale data from when it was scheduled.
  const waterLevelSensorsRef = useRef<Map<string, WlSensorReading>>(new Map());
```

- [ ] **Step 3: Populate `waterLevelSensorsRef`**

Insert immediately after the existing `latestValuesRef`-refreshing `useEffect` (after line 321 in the pre-Phase-1 file — by this point in Phase 2, right after the block Task 1.1 Step 4 modified):

```ts
  useEffect(() => {
    waterLevelSensorsRef.current = new Map(waterLevelSensors.map(s => [s.sensorId, s]));
  }, [waterLevelSensors]);
```

- [ ] **Step 4: Rewrite `activeAlarmIds` to loop over every WL sensor**

Change (the version left by Task 1.1 Step 4):

```ts
  const activeAlarmIds = useMemo<Set<string>>(() => {
    const active = new Set<string>();
    if (deviceName && deviceStatus === 'offline') active.add('device_offline');
    if (sensorStatus !== null && !sensorStatus.ec) active.add('ec_sensor_missing');
    if (sensorStatus !== null && !sensorStatus.wl) active.add('wl_sensor_missing');
    if (ecMs !== null && sensorStatus?.ec !== false && ecMs < ecThreshold.min) active.add('ec_low');
    if (ecMs !== null && sensorStatus?.ec !== false && ecMs > ecThreshold.max) active.add('ec_high');
    const wlMin = waterLevelSensors[0]?.minThreshold ?? 0;
    const wlTankHeight = waterLevelSensors[0]?.tankHeightMm ?? 0;
    if (wl !== null && sensorStatus?.wl !== false && wl < wlMin) active.add('wl_low');
    if (wl !== null && sensorStatus?.wl !== false && wlTankHeight > 0 && wl > wlTankHeight * WL_HIGH_FRACTION) active.add('wl_high');
    if (autoDosingInfo?.state === 'alarm') active.add('auto_dosing_alarm');
    return active;
  }, [ecMs, wl, sensorStatus, autoDosingInfo, deviceStatus, deviceName, ecThreshold, waterLevelSensors]);
```

to:

```ts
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
```

Note `wl` (the raw `dataHistory[0].waterlevel` value) is no longer read here directly — each `WlSensorReading.value` supersedes it. `wl` is still computed at line 317 and still used by `latestValuesRef`/`buildMessage`'s EC-irrelevant-but-still-present WL fields — leave that computation in place, only `activeAlarmIds` stops reading it.

- [ ] **Step 5: Rewrite the debounce/lifecycle effect to key everything by tracking key and inject per-sensor data**

Change the entire effect (lines 361-460 in the pre-Phase-2 file):

```ts
  useEffect(() => {
    const prev = prevActiveRef.current;
    const curr = activeAlarmIds;

    for (const id of curr) {
      if (!prev.has(id) && !pendingTimersRef.current.has(id as AlarmId)) {
        const alarmId = id as AlarmId;
        const capturedDevice = deviceName;

        const timer = setTimeout(() => {
          pendingTimersRef.current.delete(alarmId);
          if (deviceNameRef.current !== capturedDevice) return;

          const message = buildMessage(alarmId, latestValuesRef.current);
          const newEvent: AlarmEvent = {
            eventId: genId(),
            alarmId,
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

          if (capturedDevice && claimAlarmLog(capturedDevice, alarmId, 'triggered')) {
            logActivity({
              device: capturedDevice,
              category: 'alarm',
              action: buildLogTriggeredMessage(alarmId, latestValuesRef.current),
              detail: { alarmId, eventId: newEvent.eventId },
              source: 'system',
            });
          }

          const { notificationsEnabled: notifyEnabled, sendNotification: notify } = notifyRef.current;
          if (notifyEnabled && notify) {
            notify({
              title: buildNotificationTitle(alarmId),
              body: message,
              tag: alarmId,
              requireInteraction: getSeverity(alarmId) === 'critical',
              data: { alarmId, status: 'active' },
            });
          }
        }, DEBOUNCE_MS[alarmId]);

        pendingTimersRef.current.set(alarmId, timer);
      }
    }

    if (dataReady) {
      for (const id of prev) {
        if (!curr.has(id)) {
          const alarmId = id as AlarmId;
          const pending = pendingTimersRef.current.get(alarmId);

          if (pending !== undefined) {
            clearTimeout(pending);
            pendingTimersRef.current.delete(alarmId);
          } else {
            const capturedDevice = deviceName;
            const normalizedAt = Date.now();

            setAlarmEvents(prevEvents => {
              const next = prevEvents.map(evt => {
                if (evt.alarmId === alarmId && (evt.status === 'active' || evt.status === 'acked')) {
                  if (capturedDevice && claimAlarmLog(capturedDevice, alarmId, 'normalized')) {
                    logActivity({
                      device: capturedDevice,
                      category: 'alarm',
                      action: buildLogNormalizedMessage(alarmId),
                      detail: { alarmId },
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
      }
      prevActiveRef.current = new Set(curr);
    } else {
      prevActiveRef.current = new Set([...prev, ...curr]);
    }
  }, [activeAlarmIds, deviceName, dataReady]);
```

to:

```ts
  useEffect(() => {
    const prev = prevActiveRef.current;
    const curr = activeAlarmIds;

    for (const key of curr) {
      if (!prev.has(key) && !pendingTimersRef.current.has(key)) {
        const { alarmId, sensorId } = parseTrackingKey(key);
        const capturedDevice = deviceName;

        const timer = setTimeout(() => {
          pendingTimersRef.current.delete(key);
          if (deviceNameRef.current !== capturedDevice) return;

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

    if (dataReady) {
      for (const key of prev) {
        if (!curr.has(key)) {
          const { alarmId, sensorId } = parseTrackingKey(key);
          const pending = pendingTimersRef.current.get(key);

          if (pending !== undefined) {
            clearTimeout(pending);
            pendingTimersRef.current.delete(key);
          } else {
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
      }
      prevActiveRef.current = new Set(curr);
    } else {
      prevActiveRef.current = new Set([...prev, ...curr]);
    }
  }, [activeAlarmIds, deviceName, dataReady]);
```

Note `evt.alarmId === alarmId && evt.sensorId === sensorId` — for device-level alarms both sides are `undefined`, so the comparison still matches correctly (`undefined === undefined` is `true`); no special-casing needed.

- [ ] **Step 6: Thread `sensorName` through `ackAlarm`**

Change (lines 485-510):

```ts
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
                action: buildLogAckedMessage(evt.alarmId as AlarmId),
                detail: { alarmId: evt.alarmId, ackedBy: ackedByName },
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
```

to:

```ts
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
```

- [ ] **Step 7: Verify it type-checks and lints clean**

Run: `cd Dashboard/sf500 && npx tsc --noEmit -p tsconfig.app.json && npx eslint src/hooks/use-alarms.ts`
Expected: no errors, no warnings.

- [ ] **Step 8: Commit**

```bash
git add src/hooks/use-alarms.ts
git commit -m "feat(alarms): evaluate wl_low/wl_high/wl_sensor_missing per sensor"
```

### Phase 2 — Risk Assessment

**Risk level: Medium.** This is the core new logic, and the specific failure mode to watch for is exactly the class of bug this session already hit once tonight: independent-alarm identity done wrong causes either duplicate dispatches (two sensors sharing one debounce/dedup key) or suppressed alarms (one sensor's state clobbering another's). The tracking-key approach (`trackingKey`/`parseTrackingKey`) is designed specifically to avoid this — every place that keys off "which alarm is this" now uses the composite key, not the bare `AlarmId` — but it's worth extra scrutiny in review since a missed spot (e.g. forgetting `evt.sensorId === sensorId` in the resolved-branch match) would silently misattribute one sensor's normalize to the wrong `AlarmEvent`.

Secondary risk: `latestValuesRef`'s WL-shaped fields (`wl`/`waterlevelMin`/`tankHeightMm`/`maxCapacityLitres`) are now vestigial defaults, only meaningful for EC alarms which never read them — if a future edit to `buildMessage` accidentally reads `vals.wl` from an EC case, it'd silently get stale/wrong data instead of a compile error, since the field still exists on the type. Not a risk *today* (no EC case reads those fields), but worth a comment — already included in Task 2.2 Step 2.

### Phase 2 — Verification Method

1. `npx tsc --noEmit -p tsconfig.app.json` and `npx eslint .` — must be clean.
2. **Single-sensor regression** (must pass before multi-sensor testing): with the Phase 1 shim still producing a one-element array, confirm behavior is unchanged from the Phase 1 verification baseline — same debounce timing, same activity log wording (still no sensor name shown, since the shim's `sensorName` is only set when the device's one WL sensor is actually named).
3. **Named single sensor**: if the test device's WL sensor has a name configured (e.g. "Mixing Tank" from earlier this session), confirm alert text now includes it: `"Water level (Mixing Tank) low · ..."` in the alarm card and in the `activity_log.action` text, and `detail` on that row now includes `sensorId`/`sensorName`. Query directly:
   ```sql
   select action, detail from activity_log where category = 'alarm' order by created_at desc limit 5;
   ```
4. **Synthetic multi-sensor test** (no real 2-WL-sensor hardware exists yet): temporarily edit the Phase 1 shim in `Dashboard.tsx` to return two fabricated entries instead of one, e.g.:
   ```ts
   return [
     { sensorId: 'wl_13', sensorName: 'Main Tank', present: true, value: 5, minThreshold: 20, tankHeightMm, maxCapacityLitres },
     { sensorId: 'wl_14', sensorName: 'Mixing Tank', present: true, value: latestWl, minThreshold: waterlevelMin, tankHeightMm, maxCapacityLitres },
   ];
   ```
   (First entry hardcoded low to force `wl_low`; second uses real live data.) Reload the dev server, confirm:
   - Two independent `wl_low`-family alarm cards appear (or one, if the real sensor isn't currently low) — critically, confirm the fabricated "Main Tank" alarm's debounce timer and the real "Mixing Tank" one **do not interfere with each other** (e.g. acknowledging one doesn't ack the other; letting one debounce-fire doesn't cancel the other's timer).
   - Two independent `activity_log` rows appear, each with the correct distinct `sensorId`/`sensorName` in `detail`.
   - Revert the temporary two-element hack before committing anything from this step — it must not ship.
5. Full manual walkthrough: trigger, debounce-wait, observe card + log entry, acknowledge, confirm `ackedBy` log entry includes sensor name, let condition clear, confirm normalize log entry includes sensor name.

---

## Phase 3 — Edge functions include the sensor name

**Scope:** `send-alarm-email` and `send-alarm-telegram` read `detail.sensorName` (now populated by Phase 2 for WL alarms) and substitute it into the alert text. Same pattern as every edge-function change made earlier this session — isolated, independently curl-testable, zero risk to non-WL alarm types.

### Task 3.1: `send-alarm-email` reads `detail.sensorName`

**Files:**
- Modify: `Dashboard/sf500/supabase/functions/send-alarm-email/index.ts:10-15` (interface), `:111` (destructure + use)

**Interfaces:**
- Consumes: `detail.sensorName?: string` (new optional field on the `activity_log.detail` jsonb, populated by Phase 2).

- [ ] **Step 1: Add `sensorName` to the row interface**

Change (lines 10-15):

```ts
interface ActivityLogRow {
  device: string;
  category: string;
  action: string;
  detail: { alarmId?: string } | null;
}
```

to:

```ts
interface ActivityLogRow {
  device: string;
  category: string;
  action: string;
  detail: { alarmId?: string; sensorName?: string } | null;
}
```

- [ ] **Step 2: Use it in the subject/alarm line**

Change (around line 111):

```ts
    const alarmId = detail?.alarmId ?? 'unknown';
```

to:

```ts
    const alarmId = detail?.alarmId ?? 'unknown';
    const sensorName = detail?.sensorName;
```

Then change the label construction (around line 122):

```ts
    const siteLabel = deviceRow?.site_name || device;
    const alarmLabel = ALARM_LABELS[alarmId] ?? alarmId;
```

to:

```ts
    const siteLabel = deviceRow?.site_name || device;
    const baseAlarmLabel = ALARM_LABELS[alarmId] ?? alarmId;
    const alarmLabel = sensorName ? `${baseAlarmLabel} (${sensorName})` : baseAlarmLabel;
```

`alarmLabel` already flows into both `subject` (line 168: `` `${siteLabel} - ${alarmLabel}` ``) and `buildAlarmLine(alarmId, action)`'s `label` lookup — no further changes needed; `buildAlarmLine` itself stays untouched since it does its own `ALARM_LABELS[alarmId] ?? alarmId` lookup separately for the body line. To keep body and subject consistent, also update `buildAlarmLine`'s call site to pass the sensor-aware label instead of re-deriving it:

Change (around line 169):

```ts
    const alarmLine = buildAlarmLine(alarmId, action);
```

to:

```ts
    const alarmLine = buildAlarmLine(alarmId, action).replace(baseAlarmLabel, alarmLabel);
```

(`buildAlarmLine` internally builds its string starting with `Alarm: ${label} at ...` using its own `ALARM_LABELS` lookup — the `.replace()` swaps that base label for the sensor-qualified one without needing to change `buildAlarmLine`'s own signature, keeping this a smaller, more contained diff. This only matches when `baseAlarmLabel` appears verbatim at the start of the returned string, which it always does per `buildAlarmLine`'s implementation.)

- [ ] **Step 3: Deploy and live-test with `sensorName` present**

Get the current `ALARM_DISPATCH_SECRET` (same one used throughout this session):

```bash
curl -s -X POST \
  "https://qkqeysggrqhxizkdmbhx.supabase.co/functions/v1/send-alarm-email" \
  -H "Content-Type: application/json" \
  -H "X-Alarm-Secret: <secret>" \
  -d '{"device":"sf500_1078bc","category":"alarm","action":"Alarm triggered: Water level low · 5.0 L (min 20.0 L)","detail":{"alarmId":"wl_low","sensorName":"Mixing Tank"}}'
```

Expected: `{"ok":true,"recipients":1}` (or `"skipped":"no recipients"` if the test device's subscriptions changed since this session — either way, no error). Confirm the received email subject reads `"Saido Farm 2 - Water Level Low (Mixing Tank)"` and the body line includes `"(Mixing Tank)"`.

- [ ] **Step 4: Live-test without `sensorName` (regression check)**

```bash
curl -s -X POST \
  "https://qkqeysggrqhxizkdmbhx.supabase.co/functions/v1/send-alarm-email" \
  -H "Content-Type: application/json" \
  -H "X-Alarm-Secret: <secret>" \
  -d '{"device":"sf500_1078bc","category":"alarm","action":"Alarm triggered: EC low · 0.02 mS/cm (min 0.5)","detail":{"alarmId":"ec_low"}}'
```

Expected: identical output to every other `ec_low` test run earlier this session — no `(...)` suffix anywhere, confirming the no-`sensorName` path is unchanged.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/send-alarm-email/index.ts
git commit -m "feat(alerts): include sensor name in email subject/body when present"
```

### Task 3.2: `send-alarm-telegram` reads `detail.sensorName`

**Files:**
- Modify: `Dashboard/sf500/supabase/functions/send-alarm-telegram/index.ts:8-12` (interface), `:130-131` (destructure), `buildAlertsLine` call site

**Interfaces:**
- Consumes: `detail.sensorName?: string`, same as Task 3.1.

- [ ] **Step 1: Add `sensorName` to the row interface**

Change (lines 8-12):

```ts
interface ActivityLogRow {
  device: string;
  action: string;
  detail: { alarmId?: string } | null;
}
```

to:

```ts
interface ActivityLogRow {
  device: string;
  action: string;
  detail: { alarmId?: string; sensorName?: string } | null;
}
```

- [ ] **Step 2: Thread it into `buildAlertsLine`**

`buildAlertsLine(alarmId, action)` currently derives its own `subject` word (`'Water level'` or `'EC'`) purely from `alarmId`. Give it an explicit override so a named sensor's actual name is used instead of the generic word:

Change (current signature and body):

```ts
function buildAlertsLine(alarmId: string, action: string): string {
  const messageText = action.replace(/^Alarm triggered:\s*/, '');
  const match = messageText.match(/^.+? · ([\d.]+)\s*(\S+)\s*\((min|max)\s+([\d.]+)/);

  if (match) {
    const [, value, unit, kind] = match;
    const subject = alarmId === 'wl_low' || alarmId === 'wl_high' ? 'Water level' : 'EC';
    return `${subject} is ${kind === 'min' ? 'low' : 'high'}, ${subject} = ${value} ${unit}`;
  }

  return messageText.replace(' · ', ', ').replace(' — ', ', ');
}
```

to:

```ts
function buildAlertsLine(alarmId: string, action: string, sensorName?: string): string {
  const messageText = action.replace(/^Alarm triggered:\s*/, '');
  const match = messageText.match(/^.+? · ([\d.]+)\s*(\S+)\s*\((min|max)\s+([\d.]+)/);

  if (match) {
    const [, value, unit, kind] = match;
    const defaultSubject = alarmId === 'wl_low' || alarmId === 'wl_high' ? 'Water level' : 'EC';
    const subject = sensorName ?? defaultSubject;
    return `${subject} is ${kind === 'min' ? 'low' : 'high'}, ${subject} = ${value} ${unit}`;
  }

  return messageText.replace(' · ', ', ').replace(' — ', ', ');
}
```

- [ ] **Step 3: Pass `sensorName` at the call site**

Change (around line 176-177):

```ts
    const category = ALARM_CATEGORIES[alarmId] ?? alarmLabel;
    const alertsLine = buildAlertsLine(alarmId, action);
```

to:

```ts
    const sensorName = detail?.sensorName;
    const category = ALARM_CATEGORIES[alarmId] ?? alarmLabel;
    const alertsLine = buildAlertsLine(alarmId, action, sensorName);
```

(`detail` is already destructured from `row` earlier in the handler — no new destructure needed, just a new local reading `detail?.sensorName`.)

- [ ] **Step 4: Deploy and live-test with `sensorName` present**

```bash
curl -s -X POST \
  "https://qkqeysggrqhxizkdmbhx.supabase.co/functions/v1/send-alarm-telegram" \
  -H "Content-Type: application/json" \
  -H "X-Alarm-Secret: <secret>" \
  -d '{"device":"sf500_1078bc","category":"alarm","action":"Alarm triggered: Water level low · 5.0 L (min 20.0 L)","detail":{"alarmId":"wl_low","sensorName":"Mixing Tank"}}'
```

Expected: `{"ok":true,"sent":1}` (or a `skipped` reason, not an error). Confirm the received Telegram message's `Alerts:` line reads `"Mixing Tank is low, Mixing Tank = 5.0 L"`.

- [ ] **Step 5: Live-test without `sensorName` (regression check)**

```bash
curl -s -X POST \
  "https://qkqeysggrqhxizkdmbhx.supabase.co/functions/v1/send-alarm-telegram" \
  -H "Content-Type: application/json" \
  -H "X-Alarm-Secret: <secret>" \
  -d '{"device":"sf500_1078bc","category":"alarm","action":"Alarm triggered: Water level high · 1836.0 L (max 1782.0 L)","detail":{"alarmId":"wl_high"}}'
```

Expected: `Alerts:` line reads `"Water level is high, Water level = 1836.0 L"` — identical to the `wl_high` test run earlier this session, confirming no regression.

- [ ] **Step 6: Commit**

```bash
git add supabase/functions/send-alarm-telegram/index.ts
git commit -m "feat(alerts): include sensor name in Telegram Alerts line when present"
```

### Phase 3 — Risk Assessment

**Risk level: Low.** Same shape as every edge-function change made earlier this session (adding `wl_high`, shortening the action text) — small, additive, isolated to two files with no shared state between them, and every non-WL alarm path (the vast majority of traffic) is completely unaffected since `sensorName` is only ever populated on WL alarm rows.

### Phase 3 — Verification Method

Direct curl calls against the deployed functions, exactly as used throughout this session — with `sensorName` present (confirms the new behavior) and without it (confirms zero regression for every other alarm type). No DB writes needed for this phase's verification; both functions can be exercised in isolation via `X-Alarm-Secret` + a synthetic JSON body, same as Phase 3's steps above.

---

## Overall rollout note

Phases 1–3 can be deployed independently and in order — each phase's verification must pass before starting the next, since Phase 2 depends on Phase 1's interface existing, and Phase 3's `sensorName` field is only ever populated once Phase 2 is live. Once the companion workstream (firmware + MQTT payload + per-sensor config, tracked in its own worktree) lands, the only change needed on this side is swapping `Dashboard.tsx`'s one-element shim (Task 1.2) for real multi-sensor data — `use-alarms.ts` and both edge functions need no further changes.
