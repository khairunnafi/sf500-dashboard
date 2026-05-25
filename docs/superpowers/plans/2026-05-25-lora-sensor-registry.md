# LoRa-Ready Sensor Registry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `lora_nodes` table and extend `sensor_config` so devices can register wireless LoRa slave nodes, auto-discover their sensors on reboot, and display all sensors colour-coded by source in the Admin Panel.

**Architecture:** Postgres triggers on `activity_log` handle all sensor sync automatically — direct Modbus on boot clears stale IDs and upserts current ones; a new LoRa scan log line does the same for LoRa nodes. The React admin panel fetches active sensors + lora_nodes and renders grey badges for Modbus, blue badges for LoRa, with a new collapsible LoRa Nodes section in the Edit drawer.

**Tech Stack:** Supabase (PostgreSQL triggers, MCP for migrations), React 18, TypeScript, Tailwind CSS, shadcn/ui

---

## File Structure

| File | Action | Purpose |
|---|---|---|
| `docs/migrations/lora-sensor-registry.sql` | Create | Schema changes + both triggers |
| `src/components/admin/AdminDevicePanel.tsx` | Modify | Interfaces, data fetch, badge rendering, LoRa Nodes section |

---

### Task 1: Schema migration — create `lora_nodes`, extend `sensor_config`

**Files:**
- Create: `docs/migrations/lora-sensor-registry.sql`

- [ ] **Step 1: Write the migration SQL file**

Create `docs/migrations/lora-sensor-registry.sql` with this exact content:

```sql
BEGIN;

-- Create lora_nodes table
-- Must be created before sensor_config FK reference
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

-- Extend sensor_config with source tracking and active flag
ALTER TABLE sensor_config
  ADD COLUMN lora_node_id uuid REFERENCES lora_nodes(id) ON DELETE SET NULL,
  ADD COLUMN is_active    boolean NOT NULL DEFAULT true;

COMMIT;
```

- [ ] **Step 2: Apply the migration via Supabase MCP**

Use the `mcp__plugin_supabase_supabase__apply_migration` tool with:
- `name`: `lora_sensor_registry`
- `query`: the full SQL above

- [ ] **Step 3: Verify the migration**

Run this SQL via `mcp__plugin_supabase_supabase__execute_sql`:

```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name = 'sensor_config'
  AND column_name IN ('lora_node_id', 'is_active');
```

Expected: two rows — `lora_node_id` (uuid, nullable) and `is_active` (boolean, not null).

```sql
SELECT table_name FROM information_schema.tables
WHERE table_name = 'lora_nodes';
```

Expected: one row `lora_nodes`.

- [ ] **Step 4: Confirm existing sensor_config data is unaffected**

```sql
SELECT COUNT(*) FROM sensor_config WHERE is_active = true;
```

Expected: same count as `SELECT COUNT(*) FROM sensor_config` — all existing rows defaulted to `is_active = true`.

- [ ] **Step 5: Commit**

```bash
git add docs/migrations/lora-sensor-registry.sql
git commit -m "feat: add lora_nodes table and extend sensor_config with lora_node_id and is_active"
```

---

### Task 2: Postgres trigger — sync direct Modbus sensors on boot

**Files:**
- Modify: `docs/migrations/lora-sensor-registry.sql` (append trigger SQL, or apply directly)

The trigger fires after every INSERT on `activity_log`. When `action` matches `Sensor init: EC(ID=N) WL(ID=N)` (the exact string the firmware logs on boot), it deactivates stale direct-Modbus EC/WL sensors for that device and upserts the current ones.

- [ ] **Step 1: Apply the trigger via Supabase MCP**

Use `mcp__plugin_supabase_supabase__execute_sql` with:

```sql
CREATE OR REPLACE FUNCTION sync_direct_sensors()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ec_id int;
  wl_id int;
BEGIN
  -- Matches: "Sensor init: EC(ID=4) WL(ID=14)"
  IF NEW.action ~ 'Sensor init: EC\(ID=\d+\) WL\(ID=\d+\)' THEN
    ec_id := (regexp_match(NEW.action, 'EC\(ID=(\d+)\)'))[1]::int;
    wl_id := (regexp_match(NEW.action, 'WL\(ID=(\d+)\)'))[1]::int;

    -- Deactivate previous direct Modbus EC and WL sensors for this device
    UPDATE sensor_config
    SET is_active = false
    WHERE device = NEW.device
      AND lora_node_id IS NULL
      AND (sensor_id LIKE 'ec_%' OR sensor_id LIKE 'wl_%');

    -- Upsert the current sensors as active
    INSERT INTO sensor_config (device, sensor_id, is_active)
    VALUES
      (NEW.device, 'ec_' || LPAD(ec_id::text, 2, '0'), true),
      (NEW.device, 'wl_' || LPAD(wl_id::text, 2, '0'), true)
    ON CONFLICT (device, sensor_id)
    DO UPDATE SET is_active = true;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_sync_direct_sensors
AFTER INSERT ON activity_log
FOR EACH ROW EXECUTE FUNCTION sync_direct_sensors();
```

- [ ] **Step 2: Verify the trigger exists**

```sql
SELECT trigger_name, event_manipulation, event_object_table
FROM information_schema.triggers
WHERE trigger_name = 'trg_sync_direct_sensors';
```

Expected: one row.

- [ ] **Step 3: Test the trigger with a simulated boot log**

```sql
-- Setup: insert a stale ec_03 for a test device
INSERT INTO sensor_config (device, sensor_id, is_active)
VALUES ('test_trigger_device', 'ec_03', true)
ON CONFLICT (device, sensor_id) DO UPDATE SET is_active = true;

-- Simulate device reboot log (EC changed from 3 to 4)
INSERT INTO activity_log (device, category, action, source, created_at)
VALUES ('test_trigger_device', 'system', 'Sensor init: EC(ID=4) WL(ID=14)', 'device', NOW());

-- Verify: ec_03 deactivated, ec_04 and wl_14 active
SELECT sensor_id, is_active
FROM sensor_config
WHERE device = 'test_trigger_device'
ORDER BY sensor_id;
```

Expected:
| sensor_id | is_active |
|---|---|
| ec_03 | false |
| ec_04 | true |
| wl_14 | true |

- [ ] **Step 4: Clean up test data**

```sql
DELETE FROM sensor_config WHERE device = 'test_trigger_device';
DELETE FROM activity_log WHERE device = 'test_trigger_device';
```

- [ ] **Step 5: Commit**

```bash
git add docs/migrations/lora-sensor-registry.sql
git commit -m "feat: add trigger to sync direct Modbus sensors from activity_log boot events"
```

---

### Task 3: Postgres trigger — sync LoRa sensors from scan log

**Files:**
- Modify: `docs/migrations/lora-sensor-registry.sql` (append)

The trigger fires on the same `activity_log` INSERT hook. When `action` matches `LoRa scan: CH=N ADDR=N <sensor_ids...>`, it updates the node's `last_seen`, deactivates old sensors for that node, and upserts the discovered sensors.

- [ ] **Step 1: Apply the trigger via Supabase MCP**

```sql
CREATE OR REPLACE FUNCTION sync_lora_sensors()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ch          int;
  addr        int;
  node_id     uuid;
  sid         text;
  sensor_ids  text[];
BEGIN
  -- Matches: "LoRa scan: CH=1 ADDR=5 wl_13 amb_20"
  IF NEW.action ~ '^LoRa scan: CH=\d+ ADDR=\d+' THEN
    ch   := (regexp_match(NEW.action, 'CH=(\d+)'))[1]::int;
    addr := (regexp_match(NEW.action, 'ADDR=(\d+)'))[1]::int;

    -- Look up the registered LoRa node for this device
    SELECT id INTO node_id
    FROM lora_nodes
    WHERE device = NEW.device
      AND channel = ch
      AND address = addr
      AND is_active = true;

    -- If node not registered, do nothing
    IF node_id IS NULL THEN
      RETURN NEW;
    END IF;

    -- Update last_seen on the node
    UPDATE lora_nodes SET last_seen = NOW() WHERE id = node_id;

    -- Deactivate previous sensors on this node
    UPDATE sensor_config SET is_active = false WHERE lora_node_id = node_id;

    -- Parse sensor IDs: everything after "ADDR=N " is space-separated
    sensor_ids := regexp_split_to_array(
      trim(regexp_replace(NEW.action, '^LoRa scan: CH=\d+ ADDR=\d+\s*', '')),
      '\s+'
    );

    FOREACH sid IN ARRAY sensor_ids LOOP
      IF sid <> '' THEN
        INSERT INTO sensor_config (device, sensor_id, lora_node_id, is_active)
        VALUES (NEW.device, sid, node_id, true)
        ON CONFLICT (device, sensor_id)
        DO UPDATE SET is_active = true, lora_node_id = node_id;
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_sync_lora_sensors
AFTER INSERT ON activity_log
FOR EACH ROW EXECUTE FUNCTION sync_lora_sensors();
```

- [ ] **Step 2: Verify the trigger exists**

```sql
SELECT trigger_name FROM information_schema.triggers
WHERE trigger_name = 'trg_sync_lora_sensors';
```

Expected: one row.

- [ ] **Step 3: Test the trigger**

```sql
-- Register a LoRa node for test device
INSERT INTO lora_nodes (device, channel, address, label)
VALUES ('test_trigger_device', 1, 5, 'Tank 2 node')
RETURNING id;
-- Note the returned id as <node_uuid>

-- Simulate firmware LoRa scan log
INSERT INTO activity_log (device, category, action, source, created_at)
VALUES ('test_trigger_device', 'system', 'LoRa scan: CH=1 ADDR=5 wl_13 amb_20', 'device', NOW());

-- Verify: wl_13 and amb_20 exist for test device with lora_node_id set
SELECT sensor_id, lora_node_id, is_active
FROM sensor_config
WHERE device = 'test_trigger_device'
ORDER BY sensor_id;
```

Expected: rows for `wl_13` and `amb_20` with `lora_node_id = <node_uuid>` and `is_active = true`.

```sql
-- Also verify last_seen was updated on the node
SELECT last_seen FROM lora_nodes WHERE device = 'test_trigger_device';
```

Expected: a recent timestamp (not null).

- [ ] **Step 4: Clean up test data**

```sql
DELETE FROM sensor_config WHERE device = 'test_trigger_device';
DELETE FROM lora_nodes WHERE device = 'test_trigger_device';
DELETE FROM activity_log WHERE device = 'test_trigger_device';
```

- [ ] **Step 5: Commit**

```bash
git add docs/migrations/lora-sensor-registry.sql
git commit -m "feat: add trigger to sync LoRa node sensors from activity_log scan events"
```

---

### Task 4: Update AdminDevicePanel — interfaces and data fetching

**Files:**
- Modify: `src/components/admin/AdminDevicePanel.tsx`

- [ ] **Step 1: Update TypeScript interfaces**

Replace the existing `SensorRow` and `DeviceWithMeta` interfaces, and add `LoraNodeRow`:

```typescript
interface SensorRow {
  id: number;
  device: string;
  sensor_id: string;
  lora_node_id: string | null;  // null = direct Modbus
  is_active: boolean;
}

interface LoraNodeRow {
  id: string;
  device: string;
  channel: number;
  address: number;
  label: string | null;
  is_active: boolean;
  last_seen: string | null;
}

interface DeviceWithMeta extends DeviceRow {
  sensors: SensorRow[];
  assignedUsers: UserRow[];
  loraNodes: LoraNodeRow[];
  lastSeen: string | null;
  isOnline: boolean;
}
```

- [ ] **Step 2: Update the `load` function to return merged devices**

Change the signature and add a `return merged` so handlers can re-sync `selected` after mutations:

```typescript
const load = async (silent = false): Promise<DeviceWithMeta[]> => {
  if (!silent) setLoading(true);
  try {
    const [devRes, sensorRes, userRes, loraRes] = await Promise.all([
      supabase.from('device_management').select('id, device, mac, site_name, location, updated_at').order('device'),
      supabase
        .from('sensor_config')
        .select('id, device, sensor_id, lora_node_id, is_active')
        .eq('is_active', true)
        .order('sensor_id'),
      supabase.from('user_profiles').select('user_id, name, email, device').order('name'),
      supabase.from('lora_nodes').select('id, device, channel, address, label, is_active, last_seen').eq('is_active', true).order('channel'),
    ]);

    const devs: DeviceRow[] = devRes.data || [];
    const sensors: SensorRow[] = sensorRes.data || [];
    const users: UserRow[] = (userRes.data || []).map((u: any) => ({
      ...u,
      device: Array.isArray(u.device) ? u.device : [],
    }));
    const loraNodes: LoraNodeRow[] = loraRes.data || [];

    const lastSeenMap: Record<string, string> = {};
    const { data: rpcData, error: rpcError } = await supabase.rpc('get_device_last_seen');
    if (!rpcError && rpcData) {
      (rpcData as any[]).forEach((row) => { lastSeenMap[row.device] = row.last_seen; });
    } else {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: lsData } = await supabase
        .from('sensor_metrics')
        .select('device, updated_at')
        .gte('updated_at', since)
        .order('updated_at', { ascending: false })
        .limit(500);
      if (lsData) {
        lsData.forEach((row: { device: string; updated_at: string }) => {
          if (!lastSeenMap[row.device]) lastSeenMap[row.device] = row.updated_at;
        });
      }
    }

    const now = Date.now();
    const ONLINE_MS = 5 * 60 * 1000;

    const merged: DeviceWithMeta[] = devs.map((d) => {
      const lastSeen = lastSeenMap[d.device] || (d as any).updated_at || null;
      const isOnline = lastSeen ? now - new Date(lastSeen).getTime() < ONLINE_MS : false;
      const assignedUsers = users.filter((u) => u.device.includes(d.device));
      const devSensors = sensors.filter((s) => s.device === d.device);
      const devLoraNodes = loraNodes.filter((n) => n.device === d.device);
      return { ...d, sensors: devSensors, assignedUsers, loraNodes: devLoraNodes, lastSeen, isOnline };
    });

    setDevices(merged);
    setAllUsers(users);
    return merged;
  } catch {
    toast({ title: 'Failed to load devices', variant: 'destructive' });
    return [];
  } finally {
    if (!silent) setLoading(false);
  }
};
```

- [ ] **Step 3: Verify the app still loads**

Run `npm run dev` (or the existing dev command) and open the Admin panel. The device table should load with no console errors. Sensors column should show the same badges as before (all existing rows have `is_active = true` and `lora_node_id = null`).

- [ ] **Step 4: Commit**

```bash
git add src/components/admin/AdminDevicePanel.tsx
git commit -m "feat: update AdminDevicePanel interfaces and data fetch for lora_nodes and is_active"
```

---

### Task 5: Update sensor badge rendering — colour-code by source

**Files:**
- Modify: `src/components/admin/AdminDevicePanel.tsx`

Grey badge = direct Modbus (`lora_node_id === null`). Blue badge with ⟲ = LoRa sensor.

- [ ] **Step 1: Update the Sensors column in the device table**

Find the table cell that renders sensor badges (around the `d.sensors.map` block) and replace it:

```tsx
<TableCell>
  <div className="flex flex-wrap gap-1">
    {d.sensors.length === 0 ? (
      <span className="text-xs text-muted-foreground italic">None</span>
    ) : (
      d.sensors.map((s) =>
        s.lora_node_id ? (
          <Badge key={s.id} variant="secondary"
            className="text-xs font-mono bg-blue-50 border border-blue-200 text-blue-700">
            {s.sensor_id} ⟲
          </Badge>
        ) : (
          <Badge key={s.id} variant="secondary" className="text-xs font-mono">
            {s.sensor_id}
          </Badge>
        )
      )
    )}
  </div>
</TableCell>
```

- [ ] **Step 2: Update the sensor badge in the Edit drawer Sensors section**

Find the `Badge` inside the `selected.sensors.map` loop in the drawer and replace it:

```tsx
<Badge
  variant="secondary"
  className={`font-mono text-xs${s.lora_node_id ? ' bg-blue-50 border border-blue-200 text-blue-700' : ''}`}
>
  {s.sensor_id}{s.lora_node_id ? ' ⟲' : ''}
</Badge>
```

- [ ] **Step 3: Verify visually**

Open a device that has sensors. Table badges should all be grey (no LoRa nodes exist yet). Open the Edit drawer — sensor badges should match. No console errors.

- [ ] **Step 4: Commit**

```bash
git add src/components/admin/AdminDevicePanel.tsx
git commit -m "feat: colour-code sensor badges by source — grey for Modbus, blue for LoRa"
```

---

### Task 6: Add LoRa Nodes section to Edit drawer

**Files:**
- Modify: `src/components/admin/AdminDevicePanel.tsx`

- [ ] **Step 1: Add new state variables**

Add these after the existing drawer state variables (near `deletingDevice`):

```typescript
const [loraNodesOpen, setLoraNodesOpen] = useState(false);
const [loraChannel, setLoraChannel] = useState('');
const [loraAddress, setLoraAddress] = useState('');
const [loraLabel, setLoraLabel] = useState('');
const [addingLoraNode, setAddingLoraNode] = useState(false);
```

- [ ] **Step 2: Reset LoRa state when opening drawer**

In the `openDrawer` function, add the resets after the existing ones:

```typescript
const openDrawer = (device: DeviceWithMeta) => {
  setSelected(device);
  setUserSearch('');
  setSensorType('wl');
  setSensorNum('');
  setUserAccessOpen(false);
  setSensorsOpen(true);
  setLoraNodesOpen(false);
  setLoraChannel('');
  setLoraAddress('');
  setLoraLabel('');
  setDrawerOpen(true);
};
```

- [ ] **Step 3: Add the `handleAddLoraNode` handler**

Add this after `handleDeleteSensor`:

```typescript
const handleAddLoraNode = async () => {
  if (!selected) return;
  const ch = parseInt(loraChannel, 10);
  const addr = parseInt(loraAddress, 10);
  if (isNaN(ch) || ch < 0 || isNaN(addr) || addr < 0) {
    toast({ title: 'Invalid channel or address', variant: 'destructive' });
    return;
  }
  setAddingLoraNode(true);
  const sel = selected;
  try {
    const { error } = await supabase.from('lora_nodes').insert({
      device: sel.device,
      channel: ch,
      address: addr,
      label: loraLabel.trim() || null,
    });
    if (error) throw error;
    toast({ title: 'LoRa node added', description: `CH${ch} ADDR${addr}` });
    setLoraChannel('');
    setLoraAddress('');
    setLoraLabel('');
    const updated = await load();
    setSelected(updated.find((d) => d.device === sel.device) ?? null);
  } catch (err: any) {
    toast({ title: 'Failed to add LoRa node', description: err.message, variant: 'destructive' });
  } finally {
    setAddingLoraNode(false);
  }
};
```

- [ ] **Step 4: Add the `handleRemoveLoraNode` handler**

Add this after `handleAddLoraNode`:

```typescript
const handleRemoveLoraNode = async (node: LoraNodeRow) => {
  if (!selected) return;
  if (!window.confirm(`Remove LoRa node CH${node.channel} ADDR${node.address}?`)) return;
  const sel = selected;
  try {
    await supabase.from('sensor_config').update({ is_active: false }).eq('lora_node_id', node.id);
    const { error } = await supabase.from('lora_nodes').update({ is_active: false }).eq('id', node.id);
    if (error) throw error;
    toast({ title: 'LoRa node removed' });
    const updated = await load();
    setSelected(updated.find((d) => d.device === sel.device) ?? null);
  } catch (err: any) {
    toast({ title: 'Failed to remove LoRa node', description: err.message, variant: 'destructive' });
  }
};
```

- [ ] **Step 5: Add the LoRa Nodes section to the drawer JSX**

Insert this section between the closing `</section>` of Sensors and the Danger Zone `<section>`:

```tsx
{/* ── LoRa Nodes ── */}
<section className="space-y-3">
  <button
    type="button"
    onClick={() => setLoraNodesOpen((o) => !o)}
    className="flex items-center justify-between w-full text-left group"
  >
    <h3 className="text-sm font-semibold text-foreground uppercase tracking-wide">
      LoRa Nodes
      {selected.loraNodes.length > 0 && (
        <span className="ml-2 text-xs font-normal text-muted-foreground normal-case">
          ({selected.loraNodes.length})
        </span>
      )}
    </h3>
    <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${loraNodesOpen ? 'rotate-180' : ''}`} />
  </button>

  {loraNodesOpen && (
    <>
      {selected.loraNodes.length === 0 ? (
        <p className="text-sm text-muted-foreground italic">No LoRa nodes registered</p>
      ) : (
        <div className="space-y-2">
          {selected.loraNodes.map((node) => {
            const nodeSensors = selected.sensors.filter((s) => s.lora_node_id === node.id);
            return (
              <div key={node.id} className="p-3 bg-muted rounded-xl border border-border space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-medium text-sm">
                      {node.label || `Node CH${node.channel} ADDR${node.address}`}
                    </div>
                    <div className="text-xs text-muted-foreground">CH {node.channel} · ADDR {node.address}</div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-400 hover:text-red-600 hover:bg-red-50"
                    onClick={() => handleRemoveLoraNode(node)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                {nodeSensors.length === 0 ? (
                  <p className="text-xs text-muted-foreground italic">No sensors detected yet — reboot device</p>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    {nodeSensors.map((s) => (
                      <Badge key={s.id} variant="secondary"
                        className="font-mono text-xs bg-blue-50 border border-blue-200 text-blue-700">
                        {s.sensor_id} ⟲
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="pt-2 space-y-2">
        <Label className="text-xs text-muted-foreground">Add LoRa Node</Label>
        <div className="flex gap-2">
          <Input
            placeholder="Label (optional)"
            value={loraLabel}
            onChange={(e) => setLoraLabel(e.target.value)}
            className="flex-1 h-9 text-sm"
          />
          <Input
            type="number"
            placeholder="CH"
            value={loraChannel}
            onChange={(e) => setLoraChannel(e.target.value)}
            className="w-16 h-9 text-sm"
          />
          <Input
            type="number"
            placeholder="ADDR"
            value={loraAddress}
            onChange={(e) => setLoraAddress(e.target.value)}
            className="w-20 h-9 text-sm"
          />
          <Button
            size="sm"
            onClick={handleAddLoraNode}
            disabled={addingLoraNode || !loraChannel || !loraAddress}
            className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            {addingLoraNode ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Sensors appear automatically after device reboot</p>
      </div>
    </>
  )}
</section>
```

- [ ] **Step 6: Verify end-to-end**

1. Open the admin panel. All devices load normally, sensors show grey badges.
2. Open the Edit drawer for any device. "LoRa Nodes" section appears, collapsed.
3. Expand LoRa Nodes — shows "No LoRa nodes registered".
4. Add a test LoRa node (e.g. CH=1, ADDR=5, Label="Tank 2"). It appears immediately in the list with "No sensors detected yet".
5. Remove the test node — it disappears from the list.
6. Close and reopen the drawer — LoRa Nodes section starts collapsed again.

- [ ] **Step 7: Commit**

```bash
git add src/components/admin/AdminDevicePanel.tsx
git commit -m "feat: add LoRa Nodes section to Edit drawer with add/remove node support"
```
