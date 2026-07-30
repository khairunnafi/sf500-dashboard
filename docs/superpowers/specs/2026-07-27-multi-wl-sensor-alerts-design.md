# Multi-Water-Level-Sensor Alerts — Design Spec

**Date**: 2026-07-27
**Status**: Approved, pending implementation plan
**Repos touched**: `Dashboard/sf500` only (alarm engine + edge functions). Firmware and the live MQTT/config data path are explicitly out of scope here — see "Companion workstream" below, tracked in a separate worktree.

## Problem

A site can have more than one water-level sensor on the same device (e.g. a main reservoir and a mixing tank). Alarms for `wl_low`, `wl_high`, and `wl_sensor_missing` are currently evaluated once per **device**, not once per **sensor** — so with two WL sensors present, the system can only ever report "water level is wrong" with no way to say which tank. Email and Telegram alerts inherit the same ambiguity.

## Goal

Once a device reports readings for more than one water-level sensor, each sensor alarms independently (its own debounce, its own acknowledge, its own activity log entry), and every alert — card, email, Telegram — names which sensor triggered (its `sensor_config.sensor_name`, or a generic fallback if unnamed).

## Non-goals

- No firmware changes. The Modbus scan in `sensors.cpp` still reads only one WL sensor per boot ([sensors.cpp:60-77](../../../Microcontroller/sf500-ecm50a/src/sensors.cpp)) until the companion workstream lands.
- No MQTT payload shape change. `waterlevel` stays a single scalar for now.
- No change to `getWaterLevelConfig`/`saveTankConfig` becoming sensor-id-aware — still resolve "the first `wl_*` sensor" as they do today.
- No change to the live dashboard card/chart display beyond what already exists (per-sensor cards are already built — see Background).
- No EC multi-sensor support. This spec is water-level only; the pattern generalizes later if EC ever needs it, but nothing here builds that generalization pre-emptively.

## Background — what already exists

Verified in the codebase before designing anything, since most of the per-sensor scaffolding turned out to already be built:

- `sensor_config.sensor_name` — per-sensor custom naming, settable from the admin device panel (confirmed live).
- `buildCardInstances()` in [card-registry.ts:80](../../../Dashboard/sf500/src/lib/card-registry.ts) already loops over every registered WL sensor (`presence.wl: SensorEntry[]`) and creates one `WaterLevelCard` per sensor, each carrying its own `sensorId`/`sensorName` prop.
- `getDeviceSensorPresence()` ([supabase.ts:2757](../../../Dashboard/sf500/src/lib/supabase.ts)) parses `device_management.sensor` (the JSON the firmware writes on boot) into a `SensorPresence` object whose `wl` field is already an array, not a single value.

What's genuinely missing: the firmware only ever writes **one** WL entry into that JSON (single `wlSensorId`/`wlSensorFound`, scan loop breaks on first match), so `presence.wl` never has more than one element with the firmware as it stands today. `getWaterLevelConfig`/`saveTankConfig` also both do `sensors.find(s => s.sensor_id.startsWith('wl_'))` — first match only, not sensor-id-parameterized, so per-card config doesn't actually persist independently yet despite each card already having a working config dialog UI.

## Companion workstream (separate worktree, not built here)

Tracked separately; this spec's design assumes it will eventually deliver:

1. **Firmware** — remove the break-on-first-match in the WL scan loop; track up to 3 WL sensors (matching the existing IDs 13–15 range); write all found WL sensors into `device_management.sensor`; publish all their readings in the live MQTT payload instead of one `waterlevel` scalar.
2. **`useMQTTSensorData.ts`** — parse the new per-sensor WL payload shape into a per-sensor-id map instead of a single `waterlevel` number.
3. **`getWaterLevelConfig` / `saveTankConfig`** — gain a `sensorId` parameter, so each card's config dialog (which already has `sensorId` available as a prop) persists to its own `sensor_config` row instead of always hitting the first WL sensor.

## Data contract

This is the seam between the two workstreams. `use-alarms.ts` will consume:

```ts
interface WlSensorReading {
  sensorId: string;          // 'wl_14'
  sensorName?: string;       // 'Mixing Tank' — undefined when not named
  present: boolean;          // replaces today's sensorStatus.wl for this sensor
  value: number | null;      // mm reading — replaces today's wl
  minThreshold: number;      // replaces today's waterlevelMin
  tankHeightMm: number;
  maxCapacityLitres: number;
}
```

`useAlarms()`'s public interface changes from today's single `wl`/`sensorStatus.wl`/`waterlevelMin`/`tankHeightMm`/`maxCapacityLitres` params to one `waterLevelSensors: WlSensorReading[]` prop. EC-related params are untouched.

Whoever builds the companion workstream owns producing a real multi-element array. Until then, `Dashboard.tsx` synthesizes a one-element array from today's existing single values (see next section) — so this workstream is fully deployable on its own and the two sides integrate by swapping that shim for real data, no further alarm-engine changes needed at that point.

## This workstream's design

### `Dashboard.tsx` — compatibility shim

Wrap the existing single `wl`/`sensorStatus.wl`/`waterlevelMin`/`tankHeightMm`/`maxCapacityLitres` values into a one-element `WlSensorReading[]`, using `sensorPresence.wl[0]` (already fetched via the existing `getDeviceSensorPresence()` call in `Dashboard.tsx`) for `sensorId`/`sensorName` — no new fetch needed. Every existing single-sensor device behaves identically to today — same debounce, same message wording (generic "Water level low", no name shown, since `sensorName` stays `undefined` for the shim's one element unless a name is actually configured).

### `use-alarms.ts` — alarm engine

- `activeAlarmIds` computation loops over `waterLevelSensors`, running the existing wl_low/wl_high/wl_sensor_missing threshold checks once per entry instead of once per device.
- `AlarmEvent` gains optional `sensorId`/`sensorName` fields.
- Debounce timers (`pendingTimersRef`) and the cross-tab `claimAlarmLog` localStorage key both fold the sensor id in: `${device}_wl_low_${sensorId}` instead of `${device}_wl_low`. Two sensors alarming at once must not share debounce/dedup state or one would suppress the other.
- `buildMessage` / `buildLogTriggeredMessage` / `buildNotificationTitle` / `buildLogAckedMessage` / `buildLogNormalizedMessage` — the three WL cases in each take an optional sensor name and insert it: `"Water level low (Mixing Tank) · 12.3 L (min 20.0 L)"`, falling back to today's exact wording when the name is absent.
- `logActivity()` calls for WL alarm events add `sensorId`/`sensorName` into the existing `detail` object, alongside `alarmId`/`eventId`/(`ackedBy`).
- `AlarmId` stays a fixed literal union — `wl_low`/`wl_high`/`wl_sensor_missing` are not composite strings. The sensor dimension lives in the data structures around them (the per-sensor loop, the debounce/dedup key, `AlarmEvent.sensorId`), not in the type itself. Device-level alarms (`device_offline`, `ec_low`, `ec_high`, `auto_dosing_alarm`) are completely untouched by this change.

### Database

No migration needed. `activity_log.detail` is already `jsonb` — it simply gains two more optional keys (`sensorId`, `sensorName`) on WL alarm rows. `dispatch_alarm_notification` needs no change; it already forwards the entire row via `to_jsonb(new)`.

### Edge functions (`send-alarm-email`, `send-alarm-telegram`)

Both already read `detail.alarmId`; they gain a read of `detail.sensorName` (optional). When present, it's used in place of the generic "Water level" wording:

- Telegram `Alerts:` line: `"Mixing Tank is low, Mixing Tank = 12.3 L"` instead of `"Water level is low, Water level = 12.3 L"`.
- Email: the `alarmLine`/subject can similarly substitute the sensor name for the generic label.

When `sensorName` is absent (any non-WL alarm, or a WL alarm from the compatibility shim), output is byte-for-byte identical to what's live today — no regression for any existing device.

## Data flow diagram (textual)

```
Dashboard.tsx
  (today: single wl/sensorStatus.wl/waterlevelMin/tankHeightMm/maxCapacityLitres)
        |
        v
  compatibility shim --> WlSensorReading[] (1 element today, N once companion workstream lands)
        |
        v
useAlarms({ waterLevelSensors, ...unchanged EC/device-level params })
        |
        v
  loop over waterLevelSensors -> per-sensor wl_low/wl_high/wl_sensor_missing check
        |
        v
  per-sensor debounce (keyed by device+alarmId+sensorId)
        |
        v
  logActivity({ ..., detail: { alarmId, eventId, sensorId, sensorName } })
        |
        v
  dispatch_alarm_notification trigger (unchanged, forwards whole row)
        |
        v
  send-alarm-email / send-alarm-telegram
        |
        v
  detail.sensorName present? --> named in alert text : generic wording (today's behavior)
```

## Error handling / edge cases

| Scenario | Behavior |
|---|---|
| Sensor has no custom name | Falls back to generic "Water level" wording everywhere — identical to current single-sensor behavior |
| Two sensors alarm simultaneously | Independent debounce/dedup keys (sensor id folded in) — both log and dispatch independently, neither suppresses the other |
| One sensor's alarm normalizes while the other is still active | Independent `AlarmEvent` per sensor — normalizing one doesn't touch the other's state |
| Companion workstream not yet landed | Compatibility shim keeps every device on exactly today's single-sensor behavior — this workstream is safe to ship alone |
| Companion workstream lands later | Dashboard.tsx swaps the shim for real per-sensor data; no further changes needed in `use-alarms.ts` or the edge functions |

## Testing / verification plan

- `tsc --noEmit` and `eslint` on `use-alarms.ts` and `Dashboard.tsx` after the interface change.
- Regression: with the compatibility shim in place, confirm existing single-sensor alarm behavior (debounce timing, message wording, activity log entries, email/Telegram dispatch) is unchanged from tonight's verified state.
- Since no device with 2 real WL sensors exists yet, multi-sensor behavior is verified synthetically: construct a temporary 2-element `waterLevelSensors` array (e.g. via a local test harness or by hand-editing the shim briefly) to confirm independent debounce/dedup and correctly-named alert output for both sensors, then revert. Full hardware-backed verification happens once the companion workstream lands.
