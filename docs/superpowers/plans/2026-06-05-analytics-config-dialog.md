# Analytics Card Config Dialog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a settings dialog to the Analytics card that lets users toggle which metrics appear in the selector, persisted to localStorage — plus swap the header icon to `BarChart3`.

**Architecture:** Three phases — icon swap, state/storage wiring, then dialog UI. All changes are confined to `AnalyticsCard.tsx` and `storage-keys.ts`. The dialog follows the exact same pattern as `AmbientCard.tsx`: `DialogTrigger` on the header icon, `<Dialog>` wrapping the `<Card>`.

**Tech Stack:** React 18, TypeScript, shadcn/ui (Dialog, Switch, Badge), lucide-react (`BarChart3`), localStorage

---

## File Map

| File | Change |
|---|---|
| `src/lib/storage-keys.ts` | Add `ANALYTICS_VISIBLE_METRICS` key |
| `src/components/AnalyticsCard.tsx` | Icon swap, state/storage wiring, Dialog + metric cards |

---

## Phase 1 — Icon Swap

### Task 1: Replace BarChart2 with BarChart3

**Files:**
- Modify: `src/components/AnalyticsCard.tsx`

- [ ] **Step 1:** On the lucide-react import line (line 6), change `BarChart2` to `BarChart3`:
```tsx
import { BarChart3, ChevronLeft, ChevronRight } from 'lucide-react'
```

- [ ] **Step 2:** In the card header icon div, change `<BarChart2` to `<BarChart3`:
```tsx
<BarChart3 className="h-6 w-6 text-primary" />
```

- [ ] **Step 3:** Run lint to verify no errors:
```bash
cd Dashboard/sf500 && npm run lint
```
Expected: no errors or warnings about BarChart2.

- [ ] **Step 4:** Commit:
```bash
git add src/components/AnalyticsCard.tsx
git commit -m "feat(analytics): swap icon to BarChart3"
```

---

## Phase 2 — State & Storage Wiring

### Task 2: Add storage key

**Files:**
- Modify: `src/lib/storage-keys.ts`

- [ ] **Step 1:** Add `ANALYTICS_VISIBLE_METRICS` at the end of the `STORAGE_KEYS` object:
```ts
export const STORAGE_KEYS = {
  SELECTED_DEVICE_NAME: 'selectedDeviceName',
  SELECTED_DEVICE_MAC: 'selectedDeviceMAC',
  RELAY_NAMES: 'relayNames',
  ACTIVITY_LOGS: 'activityLogs',
  ACTIVITY_SHOW_CONFIGURATION: 'activityShowConfiguration',
  ACTIVITY_SHOW_RELAY: 'activityShowRelay',
  DASHBOARD_LOCATION: 'dashboard_location',
  DASHBOARD_SITE_NAME: 'dashboard_siteName',
  PWA_INSTALL_DISMISSED: 'pwa-install-dismissed',
  TIMER_STATE_PREFIX: 'timer_state_',
  MQTT_SENSOR_DATA_PREFIX: 'mqtt_sensor_data_',
  EC_CHART_RANGE: 'ec_chart_range',
  WL_CHART_RANGE: 'wl_chart_range',
  ALARM_ACK_PREFIX: 'alarm_ack_',
  ALARM_LOG_PREFIX: 'alarm_log_',
  SCHEDULE_EXEC_PREFIX: 'schedule_exec_',
  MIXING_PUMP_PREF_PREFIX: 'mixing_pump_pref_',
  ONBOARDING_SKIPPED_PREFIX: 'onboarding_skipped_',
  VERIFIED_PARAM: 'verified',
  AMBIENT_CHART_RANGE: 'ambient_chart_range',
  AMBIENT_SELECTED_METRIC: 'ambient_selected_metric',
  AMBIENT_DATA_FORMAT: 'ambient_data_format',
  ANALYTICS_VISIBLE_METRICS: 'analytics_visible_metrics',
} as const;
```

- [ ] **Step 2:** Commit:
```bash
git add src/lib/storage-keys.ts
git commit -m "feat(storage): add ANALYTICS_VISIBLE_METRICS key"
```

---

### Task 3: Wire visibleMetrics state into AnalyticsCard

**Files:**
- Modify: `src/components/AnalyticsCard.tsx`

- [ ] **Step 1:** Add `STORAGE_KEYS` import after the existing imports:
```tsx
import { STORAGE_KEYS } from '@/lib/storage-keys'
```

- [ ] **Step 2:** Inside the `AnalyticsCard` component body, add dialog state and `visibleMetrics` state directly after the `const [selectedMetric, setSelectedMetric]` line:
```tsx
// Config dialog
const [isDialogOpen, setIsDialogOpen] = useState(false)

// Visible metrics — persisted to localStorage, defaults to all enabled
const [visibleMetrics, setVisibleMetrics] = useState<Set<MetricId>>(() => {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ANALYTICS_VISIBLE_METRICS)
    if (raw) {
      const parsed = JSON.parse(raw) as MetricId[]
      if (Array.isArray(parsed) && parsed.length > 0) return new Set(parsed)
    }
  } catch { /* ignore corrupt storage */ }
  return new Set(METRICS.map(m => m.id))
})
```

- [ ] **Step 3:** Add `toggleMetric` helper right after the state declarations:
```tsx
const toggleMetric = (id: MetricId) => {
  setVisibleMetrics(prev => {
    const next = new Set(prev)
    if (next.has(id)) {
      if (next.size === 1) return prev  // can't hide the last visible metric
      next.delete(id)
    } else {
      next.add(id)
    }
    localStorage.setItem(STORAGE_KEYS.ANALYTICS_VISIBLE_METRICS, JSON.stringify([...next]))
    return next
  })
}
```

- [ ] **Step 4:** Replace the existing `useEffect` that auto-switches metric on `sensorPresence` change (the one with `setSelectedMetric(prev => { const available = METRICS.filter...`) with this version that also respects `visibleMetrics`:
```tsx
useEffect(() => {
  setSelectedMetric(prev => {
    const available = METRICS.filter(m =>
      visibleMetrics.has(m.id) &&
      (!m.isAvailable || m.isAvailable(sensorPresence))
    )
    if (available.find(m => m.id === prev)) return prev
    return available[0]?.id ?? 'dosing_freq'
  })
}, [sensorPresence, visibleMetrics])
```

- [ ] **Step 5:** In the card body `<Select>`, update the `METRICS.filter(...)` call to also filter by `visibleMetrics`:
```tsx
{METRICS
  .filter(m => visibleMetrics.has(m.id) && (!m.isAvailable || m.isAvailable(sensorPresence)))
  .map(m => (
    <SelectItem key={m.id} value={m.id} className="text-xs">
      {m.label}
    </SelectItem>
  ))
}
```

- [ ] **Step 6:** Run lint:
```bash
cd Dashboard/sf500 && npm run lint
```
Expected: no errors.

- [ ] **Step 7:** Commit:
```bash
git add src/components/AnalyticsCard.tsx
git commit -m "feat(analytics): add visibleMetrics state with localStorage persistence"
```

---

## Phase 3 — Dialog UI

### Task 4: Add imports and METRIC_META lookup

**Files:**
- Modify: `src/components/AnalyticsCard.tsx`

- [ ] **Step 1:** Extend the shadcn/ui imports at the top of the file. Add `Dialog`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogTrigger`, `Switch`, and `Badge`:
```tsx
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
```

- [ ] **Step 2:** Add the `METRIC_META` constant in the constants section, after the `METRICS` array (before the `// ─── Helpers` block):
```tsx
// ─── Metric metadata (dialog display) ────────────────────────────────────────

const METRIC_META: Record<MetricId, { fullName: string; subtitle: string; estimation?: true }> = {
  ec_stability: {
    fullName: 'EC Stability',
    subtitle: 'Percentage of time EC stayed within your target range, calculated from live sensor readings.',
  },
  dosing_freq: {
    fullName: 'Dosing Frequency',
    subtitle: 'Number of times the auto-dosing pump was triggered per day.',
  },
  nutrient_usage: {
    fullName: 'Nutrient Usage',
    subtitle: 'Estimated nutrient solution volume dispensed, based on dose count × duration.',
    estimation: true,
  },
  water_usage: {
    fullName: 'Water Usage',
    subtitle: 'Estimated daily water consumed by your system, derived from water level sensor drops.',
    estimation: true,
  },
  water_temp: {
    fullName: 'Water Temperature',
    subtitle: 'Percentage of time water temperature stayed within the optimal 24–29°C range, read from the EC sensor module.',
  },
  vpd: {
    fullName: 'VPD (Vapour Pressure Deficit)',
    subtitle: 'Ambient balance score for plant transpiration, calculated from temp + humidity sensors. Optimal range: 0.8–1.2 kPa.',
  },
  lux: {
    fullName: 'Light Intensity',
    subtitle: 'Percentage of daytime hours with sufficient light intensity (≥5,000 lux), read from the ambient light sensor.',
  },
}
```

- [ ] **Step 3:** Run lint:
```bash
cd Dashboard/sf500 && npm run lint
```
Expected: no errors.

- [ ] **Step 4:** Commit:
```bash
git add src/components/AnalyticsCard.tsx
git commit -m "feat(analytics): add METRIC_META lookup for dialog descriptions"
```

---

### Task 5: Wrap card in Dialog and add DialogTrigger to icon

**Files:**
- Modify: `src/components/AnalyticsCard.tsx`

- [ ] **Step 1:** In the component's `return`, wrap the outer `<Card>` with `<Dialog>` and append `<DialogContent>` after it. The return should look like:
```tsx
return (
  <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
    <Card className="shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm rounded-2xl overflow-hidden h-full flex flex-col">
      {/* ... all existing card content unchanged ... */}
    </Card>

    <DialogContent className="sm:max-w-sm shadow-2xl border-border bg-card rounded-2xl">
      <DialogHeader className="pb-2">
        <DialogTitle className="text-lg font-semibold text-foreground">
          Analytics Settings
        </DialogTitle>
        <p className="text-xs text-muted-foreground">Configure visible metrics</p>
      </DialogHeader>

      <div className="flex flex-col gap-3">
        {METRICS
          .filter(m => !m.isAvailable || m.isAvailable(sensorPresence))
          .map(m => {
            const meta    = METRIC_META[m.id]
            const enabled = visibleMetrics.has(m.id)
            const isLast  = visibleMetrics.size === 1 && enabled

            return (
              <div
                key={m.id}
                className="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-3"
              >
                <Switch
                  checked={enabled}
                  disabled={isLast}
                  onCheckedChange={() => toggleMetric(m.id)}
                  className="mt-0.5 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-foreground">
                      {meta.fullName}
                    </span>
                    {meta.estimation && (
                      <Badge
                        variant="outline"
                        className="text-[10px] px-1.5 py-0 border-amber-400 text-amber-600 bg-amber-50"
                      >
                        Estimation
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    {meta.subtitle}
                  </p>
                </div>
              </div>
            )
          })
        }
      </div>
    </DialogContent>
  </Dialog>
)
```

- [ ] **Step 2:** Inside the card header, make the icon div a `DialogTrigger`. Find the icon div:
```tsx
<div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
  <BarChart3 className="h-6 w-6 text-primary" />
</div>
```
Replace with:
```tsx
<DialogTrigger asChild>
  <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg cursor-pointer hover:bg-primary/20 transition-colors">
    <BarChart3 className="h-6 w-6 text-primary" />
  </div>
</DialogTrigger>
```

- [ ] **Step 3:** Run lint:
```bash
cd Dashboard/sf500 && npm run lint
```
Expected: no errors.

- [ ] **Step 4:** Manual verification checklist:
  - Open `http://localhost:5173` and navigate to the dashboard
  - Click the Analytics card icon → dialog opens with 7 metric cards (or fewer, depending on connected sensors)
  - `water_usage` and `nutrient_usage` cards show an amber **Estimation** badge
  - Toggle a metric off → switch turns grey → close dialog → that metric is gone from the inline `Select` dropdown
  - If the active metric is the one hidden, the card auto-switches to the next available metric
  - Disable all but one → that last switch is greyed out and unclickable
  - Refresh the page → hidden metric is still hidden (localStorage persisted)

- [ ] **Step 5:** Commit:
```bash
git add src/components/AnalyticsCard.tsx
git commit -m "feat(analytics): add config dialog with visible-metrics toggle cards"
```
