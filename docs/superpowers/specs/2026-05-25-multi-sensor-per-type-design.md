# Multi-Sensor Per Type — Design Spec

**Date:** 2026-05-25
**Status:** Approved

---

## Problem

The current architecture supports only one sensor per type per device. Firmware `break`s on the first found EC, WL, or AMB ID. The admin panel and `sensor_config` accommodate multiple rows but the firmware never discovers more than one of each. Users with multi-tank setups need multiple WL sensors (one per tank) and multiple AMB sensors (one per zone) on a single device.

---

## Goals

1. Firmware scans the full ID range for WL and AMB, registering every responding sensor
2. Trigger upserts all found sensors per type, deactivating stale ones
3. Admin can label each sensor with a friendly name (e.g. "Main Tank") for readability
4. Existing single-sensor behaviour for EC, pH, rain remains unchanged

## Non-Goals

- Multi-sensor support for EC and pH (auto-dosing logic depends on a single EC) and rain (one bucket per site)
- Reading sensor *values* from more than the first found of each type — the firmware still only populates `SensorData` for one WL and one AMB. This is deferred to dashboard work, where the data flow for multi-value display will be designed together.
- LoRa node disambiguation — all AMB sensors auto-link to the first active LoRa node for the device. Distinguishing AMBs across multiple LoRa nodes needs a separate design (the transparent bridge provides no way for the firmware to know which node a sensor lives on).
- Dashboard chart redesign

---

## Schema

One column added:

```sql
ALTER TABLE sensor_config
  ADD COLUMN label text;
```

`label` is nullable. Stores admin-set friendly names like "Main Tank" or "Reservoir". The existing `(device, sensor_id)` UNIQUE constraint is unchanged — labels don't affect identity.

---

## Firmware Changes

### `config.h`

Add limits:

```c
#define MAX_WL_SENSORS  3   // matches WL_SCAN_START..END range
#define MAX_AMB_SENSORS 3   // matches AMB_SCAN_START..END range
```

### `globals.h`

Replace single-sensor state with arrays. Keep the same naming convention:

```cpp
extern uint8_t wlSensorIds[MAX_WL_SENSORS];
extern uint8_t wlSensorCount;       // 0..MAX_WL_SENSORS
extern uint8_t ambSensorIds[MAX_AMB_SENSORS];
extern uint8_t ambSensorCount;
```

Remove `wlSensorId`, `wlSensorFound`, `ambSensorId`, `ambSensorFound` — replaced by the arrays above.

Keep `ecSensorId` and `ecSensorFound` unchanged.

### `main.cpp`

Define the new globals (zero-initialised). Remove the old single-sensor globals.

### `sensors.cpp` — `initSensors()`

For WL and AMB, remove the `break` in the scan loop. Append each found ID to the array:

```cpp
wlSensorCount = 0;
for (uint8_t id = WL_SCAN_START; id <= WL_SCAN_END; id++) {
  modbus.begin(id, Serial1);
  delay(50);
  if (modbus.readHoldingRegisters(4, 1) == modbus.ku8MBSuccess) {
    uint16_t raw = modbus.getResponseBuffer(0);
    if (raw < 10000) {
      wlSensorIds[wlSensorCount++] = id;
      LOGF("Water Level: ID %d\n", id);
    }
  }
  delay(30);
}
```

Same pattern for AMB (probing register 500).

Log message gets one `WL(ID=N)` or `AMB(ID=N)` token per found sensor:

```cpp
String msg = "Sensor init: ";
if (ecSensorFound) msg += "EC(ID=" + String(ecSensorId) + ") ";
for (int i = 0; i < wlSensorCount; i++)
  msg += "WL(ID=" + String(wlSensorIds[i]) + ") ";
for (int i = 0; i < ambSensorCount; i++)
  msg += "AMB(ID=" + String(ambSensorIds[i]) + ") ";
msg.trim();
if (!ecSensorFound && wlSensorCount == 0 && ambSensorCount == 0)
  msg += "none found";
logDeviceActivity("system", msg.c_str());
```

### `sensors.cpp` — `readSensors()`

Read only the *first* WL and *first* AMB sensor into `SensorData` (preserves existing single-value MQTT contract):

```cpp
if (wlSensorCount > 0) {
  modbus.begin(wlSensorIds[0], Serial1);
  // ... existing single-WL read logic, but using wlSensorIds[0]
}

if (ambSensorCount > 0) {
  modbus.begin(ambSensorIds[0], Serial1);
  // ... existing AMB read logic
}
```

All references to `wlSensorFound` / `ambSensorFound` in `sensors.cpp` and elsewhere become `wlSensorCount > 0` / `ambSensorCount > 0`. References to `wlSensorId` become `wlSensorIds[0]`. The auto-dosing WL minimum check (which uses `sensors.wl`) is unchanged — it operates on the first WL.

---

## Trigger Changes (`sync_direct_sensors`)

Rewrite WL and AMB blocks to handle multiple matches in one log line.

### WL block

```sql
IF NEW.action ~ 'WL\(ID=\d+\)' THEN
  -- Deactivate all existing direct WL sensors for this device
  UPDATE sensor_config
  SET is_active = false
  WHERE device = NEW.device
    AND lora_node_id IS NULL
    AND sensor_id LIKE 'wl_%';

  -- Upsert each found WL sensor as active
  FOR wl_id IN
    SELECT (m[1])::int FROM regexp_matches(NEW.action, 'WL\(ID=(\d+)\)', 'g') AS m
  LOOP
    INSERT INTO sensor_config (device, sensor_id, is_active)
    VALUES (NEW.device, 'wl_' || LPAD(wl_id::text, 2, '0'), true)
    ON CONFLICT (device, sensor_id)
    DO UPDATE SET is_active = true, lora_node_id = NULL;
  END LOOP;
END IF;
```

### AMB block

Same pattern, but:
1. Deactivate all existing AMB rows for the device (regardless of `lora_node_id`)
2. Look up the first active LoRa node once
3. Upsert each found AMB with `lora_node_id = <that node>`

If no LoRa node is registered, `lora_node_id` is NULL and the sensor still gets upserted (so the user sees it and can register a node).

### EC block

Unchanged — single sensor.

---

## Admin Panel UI

### Sensor row in the drawer

Current row layout:
```
[ec_04]  EC                         ×
```

New layout with inline label:
```
[ec_04]  EC  [_____ Add label …____]  ×
```

The label input:
- Renders the current label as its value (or empty with placeholder "Add label…")
- Commits on `onBlur` and on `Enter` keypress
- Updates `sensor_config.label` via `supabase.from('sensor_config').update({ label }).eq('id', sensor.id)`
- Optimistic UI: local state updates immediately, errors revert and toast

Applies to all sensors (EC, WL, AMB, etc.) since `label` is a general column.

### LoRa Nodes section

Sensor badges under each node card change from:
```
[amb_20 ⟲]
```
to:
```
[amb_20 ⟲ · Tank 2]   ← if labelled
[amb_21 ⟲]            ← if no label
```

### Device table (Sensors column)

Badges keep their compact form (`wl_13`). Label shown as `title` attribute on hover — full info available without bloating the table.

---

## Data Flow

After firmware reboot with two WL sensors (IDs 13, 14):

1. Firmware scans, finds both, logs `Sensor init: EC(ID=4) WL(ID=13) WL(ID=14)`
2. Trigger fires: deactivates all existing direct WL for the device, upserts `wl_13` and `wl_14` as active
3. Admin panel polls every 30s, fetches `sensor_config` filtered to `is_active = true`
4. Drawer shows both sensors with their labels (if any)
5. Admin sets labels: "Reservoir" for wl_13, "Tank 2" for wl_14
6. Labels persist in `sensor_config.label`
7. Table sensor column shows `wl_13` and `wl_14` as grey badges, with hover tooltips showing the labels

---

## What This Does NOT Change

- Single-value MQTT publish: `doc["wl"] = sensors.wl` continues to send the first WL's reading. The dashboard isn't broken.
- EC, pH, rain stay single-sensor
- Auto-dosing logic — uses `sensors.ec` and `sensors.wl` (both still single values)
- `lora_nodes` table — no change
- LoRa node auto-link behaviour — all AMBs link to first active node
