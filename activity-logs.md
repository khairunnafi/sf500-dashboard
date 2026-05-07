# Activity Logs

Documents how the `activity_log` Supabase table is written to, what each entry means, and how alarm entries work.

---

## Table Schema

Defined in `src/lib/supabase.ts` (`ActivityLogEntry` interface) and `docs/migrations/activity_log.sql`.

| Column | Type | Description |
|---|---|---|
| `id` | bigint | Auto-increment primary key |
| `device` | text | Device name, e.g. `sf500_f0701c` |
| `category` | text | One of: `relay`, `dosing`, `schedule`, `config`, `alarm`, `system` |
| `action` | text | Human-readable description of the event |
| `detail` | jsonb | Optional metadata (thresholds, relay IDs, etc.) |
| `owner_id` | uuid | Auth user ID — null for device/system events |
| `owner_name` | text | Display name — null for device/system events |
| `source` | text | `user`, `device`, or `system` |
| `created_at` | timestamptz | UTC timestamp of the event |

---

## Writers

### Dashboard — user actions (`source: 'user'`)

Written via `logActivity()` in `src/lib/supabase.ts`. Called from:

| Component / File | Category | Examples |
|---|---|---|
| `RelayControlCard.tsx` | `relay` | Relay turned ON/OFF, paused, resumed |
| `RelayControlCard.tsx` | `dosing` | Auto-dosing enabled/disabled |
| `RelayControlCard.tsx` | `config` | Dosing time changed, mixing pump toggled |
| `ECMonitorCard.tsx` | `config` | EC range updated, EC target updated |
| `WaterLevelCard.tsx` | `config` | Tank height/capacity updated |
| `Schedule.tsx` | `schedule` | Schedule created, updated, executed |
| `SchedulePage.tsx` | `schedule` | Schedule activated, deactivated, deleted |
| `use-alarms.ts` | `alarm` | Alarm acknowledged (by named user) |

### Dashboard — system events (`source: 'system'`)

Written by `use-alarms.ts` automatically when alarm conditions change. No user interaction required.

| Event | Action logged |
|---|---|
| Alarm condition persists for 30 s | `Alarm triggered: <message>` |
| Alarm condition clears | `Alarm normalized: <message>` |

### Firmware (`source: 'device'`)

Written via `logDeviceActivity()` in `cloud.cpp`. Sends only `device`, `category`, `action`, and `source` — no `detail` or owner fields.

| Trigger | Category | Example action |
|---|---|---|
| Boot / registration | `system` | Device boot/registration messages |
| Auto-dosing state changes | `dosing` | Dose cycle start, calibration events |
| Alarm state entered | `alarm` | Auto-dosing alarm triggered |

---

## Alarm Entries

Alarm logging is handled entirely by `src/hooks/use-alarms.ts`.

### Lifecycle

1. **Condition detected** — a debounce timer starts (30 s). If the condition clears before 30 s, no entry is written (prevents flapping).
2. **Alarm triggered** — after 30 s, an entry is written: `Alarm triggered: <trigger message>`
3. **Condition clears** — an entry is written immediately: `Alarm normalized: <normalized message>`
4. **User acknowledges** — an entry is written: `Alarm acknowledged: <trigger message>` (source: `user`)

### Message formats

| Alarm | Triggered message | Normalized message |
|---|---|---|
| Device offline | `Device offline — no data received` | `Device back online` |
| EC sensor missing | `Sensor failure: EC` | `EC sensor restored` |
| Water level sensor missing | `Sensor failure: Water Level` | `Water level sensor restored` |
| EC low | `EC low · 1.20 mS/cm (min 1.5)` | `EC low · 1.55 mS/cm (min 1.5)` ← current EC at clear time |
| EC high | `EC high · 2.11 mS/cm (max 2)` | `EC high · 1.97 mS/cm (max 2)` ← current EC at clear time |
| Water level low | `Water level low · 12.3 L (min 20 L)` | `Water level low · 22.1 L (min 20 L)` ← current level at clear time |
| Auto-dosing alarm | `Auto-dosing stopped · EC did not respond` | `Auto-dosing alarm cleared` |

> **Note:** For EC and water level alarms, the triggered message shows the value when the alarm opened; the normalized message shows the actual live value at the moment the condition cleared. For status-type alarms (offline, sensor missing, auto-dosing), normalized messages use a fixed descriptive string.

---

## Fetching Logs

`fetchActivityLog()` in `src/lib/supabase.ts` supports:

- Filter by `category`
- Filter by `owner_name` (or `__device__` for device/system entries)
- Full-text search on `action`
- Date range (`from` / `to`)
- Pagination (`page` + `pageSize`, default 20 per page)

Results are ordered by `created_at` descending (newest first).
