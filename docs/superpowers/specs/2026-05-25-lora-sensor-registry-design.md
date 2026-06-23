# LoRa-Ready Sensor Registry — Design Spec

**Date:** 2026-05-25
**Status:** Approved

---

## Problem

The current `sensor_config` table accumulates stale sensor IDs across device reboots (e.g. `ec_03` persists after the device switches to `ec_04`). There is also no foundation for registering wireless LoRa sensors, which are needed for multi-tank setups (extra WL sensors, ambient, rain).

---

## Goals

1. Auto-correct direct Modbus sensor IDs whenever a device reboots (fixes the stale badge bug)
2. Allow admin to register LoRa slave nodes per device (channel + address)
3. Auto-discover LoRa sensors on reboot — same pattern as direct Modbus
4. Display all sensors in the device table with source colour-coding (grey = Modbus, blue = LoRa)
5. Manage LoRa nodes from the existing Edit drawer — no new pages

## Non-Goals

- Threshold alerts for ambient and rain sensors (deferred — only EC and WL have thresholds)
- Automatic LoRa node discovery (admin always registers the node's channel + address first)
- Dashboard chart changes (separate effort)

---

## Schema

### New table: `lora_nodes`

```sql
CREATE TABLE lora_nodes (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  device     text        NOT NULL,
  channel    int         NOT NULL,
  address    int         NOT NULL,
  label      text,
  is_active  boolean     NOT NULL DEFAULT true,
  last_seen  timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (device, channel, address)
);
```

### Changes to `sensor_config`

| Column | Type | Default | Purpose |
|---|---|---|---|
| `lora_node_id` | `uuid` FK → `lora_nodes.id` ON DELETE SET NULL | `null` | null = direct Modbus; set = LoRa sensor |
| `is_active` | `boolean` | `true` | false = replaced/stale, hidden from UI but kept for history |

`min_thres` and `max_thres` remain as-is. The UI renders threshold inputs only for sensor IDs starting with `ec_` or `wl_`.

### Source distinction

- `lora_node_id IS NULL` → direct Modbus sensor (grey badge in UI)
- `lora_node_id IS NOT NULL` → LoRa sensor (blue badge with ⟲ in UI)

---

## Sync Mechanism

### Direct Modbus — Postgres trigger on `activity_log`

Fires on every INSERT into `activity_log`. When `message` matches the pattern `Sensor init: EC(ID=N) WL(ID=N)`:

1. Parse EC ID and WL ID from the message using regex
2. Set `is_active = false` on all existing `ec_*` and `wl_*` rows for that device where `lora_node_id IS NULL`
3. Upsert `ec_{N}` and `wl_{N}` into `sensor_config` with `is_active = true`, `lora_node_id = null`

This makes every device reboot auto-correct the sensor display. No manual DB edits required.

### LoRa sensors — Postgres trigger on `activity_log`

Firmware logs a scan result line per LoRa node after reboot:
```
LoRa scan: CH=1 ADDR=5 wl_13 amb_20
```

Trigger fires on INSERT when `message` matches `LoRa scan: CH=N ADDR=N <sensor_ids...>`:

1. Look up the `lora_nodes` row for `(device, channel, address)`
2. Update `last_seen` on that `lora_nodes` row
3. Set `is_active = false` on existing sensor_config rows for that `lora_node_id`
4. Upsert each sensor ID into `sensor_config` with `lora_node_id` set, `is_active = true`

If no matching `lora_nodes` row exists (node not yet registered), the trigger does nothing — sensors only appear after admin registers the node.

### Firmware changes required

- On boot, after direct Modbus scan, log existing `Sensor init: EC(ID=N) WL(ID=N)` (already emitted — no change needed)
- On boot, fetch registered LoRa nodes for this device from config, scan each one, log `LoRa scan: CH=N ADDR=N <sensor_id> ...` per node (new log line — firmware update required)

---

## Admin Panel UI

### Device table — Sensors column

All active sensors shown as badges, colour-coded by source:

- Grey badge (`bg-slate-100`, `border-slate-200`) — direct Modbus sensor
- Blue badge (`bg-blue-50`, `border-blue-200`, `text-blue-700`) with ⟲ symbol — LoRa sensor

Only `sensor_config` rows where `is_active = true` are fetched and displayed.

### Edit drawer — new LoRa Nodes section

Added as a collapsible section between Sensors and Delete Device. Collapsed by default (most devices won't have LoRa nodes initially).

**Content:**

- List of registered LoRa nodes for the device
  - Each node card shows: label (or "Node CH{N} ADDR{N}" fallback), channel, address, discovered sensor badges
  - Remove button — sets `lora_nodes.is_active = false` and `sensor_config.is_active = false` for all its sensors
- Add LoRa Node form: label (optional), channel (number), address (number), submit button
- Help text below form: "Sensors appear automatically after the device reboots"

**States:**

- Empty state: "No LoRa nodes registered"
- Node with no sensors yet: shows node card with "No sensors detected yet — reboot device"
- Node with sensors: shows blue sensor badges

---

## Display & Query Changes

### `AdminDevicePanel.tsx` — data fetching

- Add `lora_node_id, is_active` to the `sensor_config` select query
- Filter to `is_active = true` only
- Fetch `lora_nodes` for each device (or join in a single query)
- Pass `lora_node_id` through to badge rendering logic

### Badge rendering

```tsx
// Direct Modbus
<Badge className="bg-slate-100 border-slate-200 text-slate-700 font-mono text-xs">
  {sensor_id}
</Badge>

// LoRa
<Badge className="bg-blue-50 border-blue-200 text-blue-700 font-mono text-xs">
  {sensor_id} ⟲
</Badge>
```

---

## What This Does NOT Change

- `sensor_metrics` table — readings continue to be stored by `sensor_id` string, no change
- Threshold alarm logic — unchanged, still keyed on sensor_id
- Existing sensor_config rows — migration adds columns with safe defaults (`lora_node_id = null`, `is_active = true`), so all existing data continues to work
