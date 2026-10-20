import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { BarChart3, ChevronLeft, ChevronRight } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/hooks/use-toast'
import {
  LineChart, Line, XAxis, YAxis, ResponsiveContainer,
  Tooltip as RechartsTooltip, ReferenceArea, ReferenceLine,
} from 'recharts'
import { fetchECStabilityHeatmap, fetchDosingFrequencyHeatmap, fetchWaterUsageHeatmap, fetchWaterPerCropHeatmap, getCropCount, saveCropCount, DEFAULT_CROP_COUNT, fetchDayWLDetail, fetchDayECDetail, fetchVPDHeatmap, fetchDayVPDDetail, fetchWaterTempHeatmap, fetchDayWaterTempDetail, fetchLuxHeatmap, fetchDayLuxDetail, fetchAqiHeatmap, fetchDayAqiDetail, fetchNoiseHeatmap, fetchDayNoiseDetail, getDeviceDosingTime, getEffectiveECTarget } from '@/lib/supabase'
import type { SensorPresence } from '@/lib/supabase'
import { AQI_BREAKPOINTS, aqiCategory, NOISE_LEVELS, noiseLevel } from '@/lib/aqi-noise-bands'

// "Low" noise intentionally has no fixed color in NoiseCard (renders with the
// theme's primary color there) — a heatmap cell needs a concrete color, so this
// substitutes the same green used for AQI's "Good" band.
const NOISE_LOW_COLOR = '#22c55e'
import { STORAGE_KEYS } from '@/lib/storage-keys'

// ─── Types ────────────────────────────────────────────────────────────────────

interface AnalyticsCardProps {
  deviceName:     string | null
  sensorPresence: SensorPresence | null
  ecTarget:       number
}

interface HeatmapDay {
  date:          string   // 'YYYY-MM-DD'
  // 0-100 "% of day in range" for every metric EXCEPT 'aqi'/'noise', where this
  // holds the day's raw average reading (µg/m³ / dB) instead — those two are
  // colored categorically by band (see their colorFn/tooltipFn/heroFn below),
  // not by a percentage gradient. Computed server-side in Supabase's
  // refresh_analytics_daily_stats() (live DB function, not in this repo) —
  // see docs/analytics-aqi-noise-heatmaps.md for the exact SQL.
  stability_pct: number
}

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_PANEL_W      = 260   // px — caps cell size to match original grid
const SLIDE_PX         = 44    // px gap between carousel panels (visible space between months)
const DAY_LABELS       = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const MAX_DAILY_DOSES  = 10    // doses/day → 100 % colour intensity
const PUMP_FLOW_RATE_L_PER_MIN = 0.75  // combined A+B flow rate, both fire simultaneously on relay_01
const DEFAULT_DOSING_TIME_SEC  = 60    // fallback until the device's actual dosing_time loads

// ─── Metric config ────────────────────────────────────────────────────────────

type MetricId = 'ec_stability' | 'dosing_freq' | 'vpd' | 'water_temp' | 'lux' | 'water_usage' | 'water_per_crop' | 'nutrient_usage' | 'aqi' | 'noise'

interface DrillConfig {
  fetchFn:      (device: string, date: string) => Promise<{ time: number; value: number }[]>
  unit:         string
  color:        string
  refBand?:     { min: number; max: number }
  // Overrides refBand per-day once resolved — used where the reference
  // range can change over time (EC threshold history) so a day's band
  // matches what actually scored it, not today's setting.
  fetchRefBand?: (device: string, date: string) => Promise<{ min: number; max: number } | null>
  targetLine?:  number
  // Overrides targetLine per-day once resolved, same reasoning as fetchRefBand.
  fetchTargetLine?: (device: string, date: string) => Promise<number | null>
}

interface MetricConfig {
  id:               MetricId
  label:            string
  colorFn:          (raw: number) => string
  tooltipFn:        (raw: number, label: string) => string
  heroFn:           (data: HeatmapDay[]) => { stat: string; sub: string }
  legendStops:      number[]   // raw values passed to colorFn for the legend swatches
  drillable:        boolean
  isAvailable?:     (sp: SensorPresence | null) => boolean  // undefined = always available
  buildDrillConfig?: (sp: SensorPresence, ecTarget: number) => DrillConfig | null
}

// EC Stability scores a reading as in range when it is within ±EC_BAND of the EC
// target active at that moment — the same band refresh_analytics_daily_stats()
// uses server-side, and the firmware's dosing hysteresis (dose below target − 0.10).
const EC_BAND = 0.1

const METRICS: MetricConfig[] = [
  {
    id:    'ec_stability',
    label: 'EC Stability',
    colorFn: (raw) => {
      const l = Math.round(90 - (raw / 100) * 55)
      return `hsl(142, 60%, ${l}%)`
    },
    tooltipFn: (raw, label) => `${label}: ${raw}%`,
    heroFn: (data) => ({
      stat: String(data.filter(d => d.stability_pct >= 80).length),
      sub:  `/ ${data.length} days ≥ 80% in range`,
    }),
    legendStops: [0, 25, 50, 75, 100],
    drillable: true,
    buildDrillConfig: (sp, ecTarget) => {
      if (sp.ec.length === 0) return null
      const ecSensorIds = sp.ec.map(e => e.id)
      return {
        fetchFn:         (device, date) => fetchDayECDetail(device, date, ecSensorIds),
        unit:            'mS/cm',
        color:           'hsl(142, 60%, 40%)',
        refBand:         { min: ecTarget - EC_BAND, max: ecTarget + EC_BAND },  // fallback while resolving / no logged history
        fetchRefBand:    (device, date) => getEffectiveECTarget(device, date)
                           .then(t => t === null ? null : { min: t - EC_BAND, max: t + EC_BAND }),
        targetLine:      ecTarget,  // fallback while resolving / no logged history
        fetchTargetLine: (device, date) => getEffectiveECTarget(device, date),
      }
    },
  },
  {
    id:    'dosing_freq',
    label: 'Dosing',
    colorFn: (raw) => {
      const pct = Math.min(raw / MAX_DAILY_DOSES, 1) * 100
      const l   = Math.round(90 - (pct / 100) * 55)
      return `hsl(271, 65%, ${l}%)`
    },
    tooltipFn: (raw, label) => `${label}: ${raw} dose${raw === 1 ? '' : 's'}`,
    heroFn: (data) => {
      const total = data.reduce((s, d) => s + d.stability_pct, 0)
      return { stat: String(total), sub: 'total doses this month' }
    },
    legendStops: [0, 2, 4, 7, 10],
    drillable: false,
  },
  {
    id:    'nutrient_usage',
    label: 'Nutrient Usage',
    colorFn: (raw) => {
      // Scale 0–8 L/day to burgundy
      const pct = Math.min(raw / 8, 1) * 100
      const l   = Math.round(90 - (pct / 100) * 58)
      return `hsl(345, 65%, ${l}%)`
    },
    tooltipFn: (raw, label) => `${label}: ${raw.toFixed(1)} L`,
    heroFn: (data) => {
      const total = data.reduce((s, d) => s + d.stability_pct, 0)
      return { stat: `${total.toFixed(1)} L`, sub: 'nutrient dispensed this month' }
    },
    legendStops: [0, 2, 4, 6, 8],
    drillable: false,
  },
  {
    id:    'water_usage',
    label: 'Water Usage',
    colorFn: (raw) => {
      // Scale 0–3000 L/day to blue
      const pct = Math.min(raw / 3000, 1) * 100
      const l   = Math.round(90 - (pct / 100) * 55)
      return `hsl(210, 70%, ${l}%)`
    },
    tooltipFn: (raw, label) => `${label}: ${raw.toLocaleString()} L`,
    heroFn: (data) => {
      const total = data.reduce((s, d) => s + d.stability_pct, 0)
      return { stat: `${Math.round(total).toLocaleString()} L`, sub: 'water consumed this month' }
    },
    legendStops: [0, 750, 1500, 2250, 3000],
    drillable: true,
    isAvailable: (sp) => (sp?.wl.length ?? 0) > 0,
    buildDrillConfig: (sp) => {
      if (sp.wl.length === 0) return null
      const wlSensorId = sp.wl[0].id
      return {
        fetchFn: (device, date) => fetchDayWLDetail(device, date, wlSensorId),
        unit:    'mm',
        color:   'hsl(210, 70%, 40%)',
        // no refBand — WL level varies by tank installation
      }
    },
  },
  {
    id:    'water_per_crop',
    label: 'Water per Crop',
    colorFn: (raw) => {
      // Scale 0–1 L/crop/day to blue
      const pct = Math.min(raw / 1, 1) * 100
      const l   = Math.round(90 - (pct / 100) * 55)
      return `hsl(210, 70%, ${l}%)`
    },
    tooltipFn: (raw, label) => `${label}: ${raw.toFixed(2)} L per crop`,
    heroFn: (data) => {
      const total = data.reduce((s, d) => s + d.stability_pct, 0)
      return { stat: `${total.toFixed(2)} L`, sub: 'per crop this month' }
    },
    legendStops: [0, 0.25, 0.5, 0.75, 1],
    drillable: true,
    isAvailable: (sp) => (sp?.wl.length ?? 0) > 0,
    buildDrillConfig: (sp) => {
      if (sp.wl.length === 0) return null
      const wlSensorId = sp.wl[0].id
      return {
        fetchFn: (device, date) => fetchDayWLDetail(device, date, wlSensorId),
        unit:    'mm',
        color:   'hsl(210, 70%, 40%)',
      }
    },
  },
  {
    id:    'water_temp',
    label: 'Water Temp',
    colorFn: (raw) => {
      const l = Math.round(90 - (raw / 100) * 55)
      return `hsl(192, 70%, ${l}%)`
    },
    tooltipFn: (raw, label) => `${label}: ${raw}%`,
    heroFn: (data) => ({
      stat: String(data.filter(d => d.stability_pct >= 70).length),
      sub:  `/ ${data.length} days ≥ 70% in range`,
    }),
    legendStops: [0, 25, 50, 75, 100],
    drillable: true,
    isAvailable: (sp) => (sp?.ec.length ?? 0) > 0,
    buildDrillConfig: (sp) => {
      if (sp.ec.length === 0) return null
      const wtSensorId = `wt_${sp.ec[0].id.split('_')[1]}`
      return {
        fetchFn: (device, date) => fetchDayWaterTempDetail(device, date, wtSensorId),
        unit:    '°C',
        color:   'hsl(192, 70%, 40%)',
        refBand: { min: 24, max: 29 },
      }
    },
  },
  {
    id:    'vpd',
    label: 'VPD',
    colorFn: (raw) => {
      const l = Math.round(90 - (raw / 100) * 55)
      return `hsl(38, 92%, ${l}%)`
    },
    tooltipFn: (raw, label) => `${label}: ${raw}%`,
    heroFn: (data) => ({
      stat: String(data.filter(d => d.stability_pct >= 50).length),
      sub:  `/ ${data.length} days ≥ 50% in range`,
    }),
    legendStops: [0, 25, 50, 75, 100],
    drillable: true,
    isAvailable: (sp) => (sp?.ambient.length ?? 0) > 0,
    buildDrillConfig: (sp) => {
      if (sp.ambient.length === 0) return null
      const numPart = sp.ambient[0].id.split('_')[1]
      return {
        fetchFn: (device, date) => fetchDayVPDDetail(device, date, `at_${numPart}`, `ah_${numPart}`),
        unit:    'kPa',
        color:   'hsl(38, 92%, 35%)',
        refBand: { min: 0.4, max: 1.6 },
      }
    },
  },
  {
    id:    'lux',
    label: 'Light',
    colorFn: (raw) => {
      const l = Math.round(90 - (raw / 100) * 55)
      return `hsl(52, 90%, ${l}%)`
    },
    tooltipFn: (raw, label) => `${label}: ${raw}%`,
    heroFn: (data) => ({
      stat: String(data.filter(d => d.stability_pct >= 50).length),
      sub:  `/ ${data.length} days ≥ 50% above 5k lux`,
    }),
    legendStops: [0, 25, 50, 75, 100],
    drillable: true,
    isAvailable: (sp) => (sp?.ambient.length ?? 0) > 0,
    buildDrillConfig: (sp) => {
      if (sp.ambient.length === 0) return null
      const numPart = sp.ambient[0].id.split('_')[1]
      return {
        fetchFn: (device, date) => fetchDayLuxDetail(device, date, `al_${numPart}`),
        unit:    'lux',
        color:   'hsl(52, 90%, 35%)',
        refBand: { min: 5000, max: 70000 },
      }
    },
  },
  {
    id:    'aqi',
    label: 'Air Quality',
    // Categorical, not a gradient — colors each day by the same EPA PM2.5 band/color
    // AqiCard itself uses, not a 0-100 percentage.
    colorFn: (raw) => aqiCategory('pm25', raw).color,
    tooltipFn: (raw, label) => `${label}: ${raw} µg/m³ (${aqiCategory('pm25', raw).label})`,
    heroFn: (data) => ({
      stat: String(data.filter(d => d.stability_pct <= AQI_BREAKPOINTS.pm25[0].max).length),
      sub:  `/ ${data.length} days in Good range`,
    }),
    legendStops: [4.5, 22, 45, 90, 175, 300],   // representative points inside each band, for the legend swatches
    drillable: true,
    isAvailable: (sp) => (sp?.weather.length ?? 0) > 0,
    buildDrillConfig: (sp) => {
      if (sp.weather.length === 0) return null
      const numPart = sp.weather[0].id.split('_')[1]
      return {
        fetchFn: (device, date) => fetchDayAqiDetail(device, date, `p1_${numPart}`),
        unit:    'µg/m³',
        color:   AQI_BREAKPOINTS.pm25[0].color,
        refBand: { min: 0, max: AQI_BREAKPOINTS.pm25[0].max },
      }
    },
  },
  {
    id:    'noise',
    label: 'Noise',
    // Categorical, not a gradient — colors each day by the same WHO/NIOSH/OSHA-anchored
    // band NoiseCard itself uses, not a 0-100 percentage.
    colorFn: (raw) => noiseLevel(raw).color ?? NOISE_LOW_COLOR,
    tooltipFn: (raw, label) => `${label}: ${raw} dB (${noiseLevel(raw).label})`,
    heroFn: (data) => ({
      stat: String(data.filter(d => d.stability_pct < NOISE_LEVELS[0].max).length),
      sub:  `/ ${data.length} days in Low range`,
    }),
    legendStops: [25, 67, 87, 100],   // representative points inside each band, for the legend swatches
    drillable: true,
    isAvailable: (sp) => (sp?.weather.length ?? 0) > 0,
    buildDrillConfig: (sp) => {
      if (sp.weather.length === 0) return null
      const numPart = sp.weather[0].id.split('_')[1]
      return {
        fetchFn: (device, date) => fetchDayNoiseDetail(device, date, `no_${numPart}`),
        unit:    'dB',
        color:   NOISE_LOW_COLOR,
        refBand: { min: 0, max: NOISE_LEVELS[0].max },
      }
    },
  },
]

// ─── Metric metadata (dialog display) ────────────────────────────────────────

const METRIC_META: Record<MetricId, { fullName: string; subtitle: string; estimation?: true }> = {
  ec_stability: {
    fullName: 'EC Stability',
    subtitle: 'Percentage of time EC stayed within ±0.1 of your EC target, calculated from live sensor readings.',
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
  water_per_crop: {
    fullName: 'Water per Crop',
    subtitle: 'Water usage per crop.',
    estimation: true,
  },
  water_temp: {
    fullName: 'Water Temperature',
    subtitle: 'Percentage of time water temperature stayed within the optimal 24–29°C range, read from the EC sensor module.',
  },
  vpd: {
    fullName: 'VPD (Vapour Pressure Deficit)',
    subtitle: 'Ambient balance score for plant transpiration, calculated from temp + humidity sensors. Optimal range: 0.4–1.6 kPa.',
  },
  lux: {
    fullName: 'Light Intensity',
    subtitle: 'Percentage of daytime hours with sufficient light intensity (≥5,000 lux), read from the ambient light sensor.',
  },
  aqi: {
    fullName: 'Air Quality (PM2.5)',
    subtitle: 'Percentage of time PM2.5 stayed in the "Good" range (<9.0 µg/m³), read from the weather sensor.',
  },
  noise: {
    fullName: 'Noise Level',
    subtitle: 'Percentage of time ambient noise stayed in the "Low" range (<50 dB), read from the weather sensor.',
  },
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatMonthLabel(year: number, month: number): string {
  const d = new Date(year, month - 1, 1)
  const mmm = d.toLocaleString('default', { month: 'short' })
  const yy  = String(year).slice(-2)
  return `${mmm} '${yy}`
}

function offsetMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const d = new Date(year, month - 1 + delta, 1)
  return { year: d.getFullYear(), month: d.getMonth() + 1 }
}

// Raw sensor_metrics retention is 30 days (see the analytics-daily-rollup
// migration) — a day older than that has a correct heatmap percentage
// (from the rollup) but no raw readings left to draw a detail chart from.
const RAW_RETENTION_DAYS = 30

function isOlderThanRawRetention(dateStr: string): boolean {
  const [yr, mo, da] = dateStr.split('-').map(Number)
  const cellDate = new Date(yr, mo - 1, da)
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - RAW_RETENTION_DAYS)
  cutoff.setHours(0, 0, 0, 0)
  return cellDate < cutoff
}

function buildCalendarGrid(year: number, month: number): (number | null)[] {
  const firstDay    = new Date(year, month - 1, 1).getDay()
  const daysInMonth = new Date(year, month, 0).getDate()
  const startOffset = (firstDay + 6) % 7
  const grid: (number | null)[] = []
  for (let i = 0; i < startOffset; i++) grid.push(null)
  for (let d = 1; d <= daysInMonth; d++) grid.push(d)
  while (grid.length % 7 !== 0) grid.push(null)
  return grid
}

// ─── HeatmapGrid ─────────────────────────────────────────────────────────────

interface HeatmapGridProps {
  year:         number
  month:        number
  data:         HeatmapDay[]
  loading:      boolean
  selectedDate: string | null
  onSelectDate: (date: string | null) => void
  colorFn:      (raw: number) => string
  tooltipFn:    (raw: number, label: string) => string
  drillable:    boolean
}

function HeatmapGrid({ year, month, data, loading, selectedDate, onSelectDate, colorFn, tooltipFn, drillable }: HeatmapGridProps) {
  const grid    = buildCalendarGrid(year, month)
  const dataMap = new Map(data.map(d => [d.date, d.stability_pct]))

  const today    = new Date()
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

  // Radix tooltips never open on touch. On a touch/pen tap, the first tap "peeks"
  // the day's tooltip and a second tap on the same day opens its drill-down.
  // Only the peeked day's tooltip is controlled (forced open); every other one stays
  // uncontrolled, so mouse hover/click behave exactly as before.
  const [peek, setPeek] = useState<string | null>(null)
  // Set by a cell's onPointerDown, consumed by its onClick. A click with no
  // pointerdown before it (null) takes the mouse path.
  const pointerRef = useRef<{ type: string; wasPeeked: boolean } | null>(null)

  // Any pointerdown closes the peek: another day, outside the grid, or the start of
  // a month swipe. Bubble phase on document runs after React's handlers, so the
  // cell's onPointerDown has already recorded whether it was the peeked day.
  useEffect(() => {
    if (!peek) return
    const close = () => setPeek(null)
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [peek])

  if (loading) {
    return (
      <div className="grid grid-cols-7 gap-1.5">
        {DAY_LABELS.map((l, i) => (
          <div key={i} className="text-center text-xs text-muted-foreground font-medium py-1">{l}</div>
        ))}
        {Array.from({ length: 35 }).map((_, i) => (
          <div key={i} className="aspect-square rounded-sm bg-muted animate-pulse" />
        ))}
      </div>
    )
  }

  return (
    <TooltipProvider delayDuration={100}>
      <div className="space-y-3">
        <div className="grid grid-cols-7 gap-1.5">
          {DAY_LABELS.map((l, i) => (
            <div key={i} className="text-center text-xs text-muted-foreground font-medium py-1">{l}</div>
          ))}
          {grid.map((day, i) => {
            if (day === null) return <div key={`empty-${i}`} />

            const dateStr  = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
            const pct      = dataMap.get(dateStr)
            const isFuture = dateStr > todayStr
            const isToday  = dateStr === todayStr

            const cellDate    = new Date(year, month - 1, day)
            const mmm         = cellDate.toLocaleString('default', { month: 'short' })
            const dd          = String(day).padStart(2, '0')
            const cellLabel   = `${mmm} ${dd}`
            const isSelected  = dateStr === selectedDate
            const isClickable = !isFuture && drillable
            const isPeeked    = dateStr === peek

            const handleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
              const p = pointerRef.current
              pointerRef.current = null
              // detail 0 = a synthetic click with no real press (e.g. assistive tech):
              // never treat it as a tap, even if a swallowed swipe left p behind.
              if (p && p.type !== 'mouse' && e.detail !== 0) {
                // Opt out of Radix's trigger onClick close (Radix skips its handler on
                // defaultPrevented), so a hovering pen's tap doesn't un-peek itself.
                e.preventDefault()
                if (!p.wasPeeked) setPeek(dateStr)
                else if (isClickable) onSelectDate(dateStr)
                return
              }
              if (isClickable) onSelectDate(isSelected ? null : dateStr)
            }

            return (
              <Tooltip
                key={dateStr}
                open={isPeeked ? true : undefined}
                // Radix's own closes (Escape, page scroll, outside press) end the peek.
                // Functional update: a stale close from the previous day must not
                // clear a peek that has just moved to another day.
                onOpenChange={o => { if (!o) setPeek(cur => (cur === dateStr ? null : cur)) }}
              >
                <TooltipTrigger asChild>
                  <div
                    className={`aspect-square rounded-sm select-none transition-opacity ${
                      isClickable ? 'cursor-pointer' : 'cursor-default'
                    } ${isFuture ? 'opacity-25' : ''} ${
                      isSelected || isPeeked
                        ? 'ring-2 ring-slate-600 ring-offset-1'
                        : isToday
                          ? 'ring-2 ring-primary ring-offset-1'
                          : ''
                    }`}
                    style={{
                      backgroundColor: isFuture || pct === undefined
                        ? 'hsl(0,0%,88%)'
                        : colorFn(pct),
                    }}
                    onPointerDown={e => { pointerRef.current = { type: e.pointerType, wasPeeked: isPeeked } }}
                    onClick={handleClick}
                  />
                </TooltipTrigger>
                <TooltipContent side="top" className="text-xs">
                  {pct !== undefined && !isFuture
                    ? tooltipFn(pct, cellLabel)
                    : cellLabel}
                  {isPeeked && isClickable && (
                    <div className="text-muted-foreground">Tap again to open</div>
                  )}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>

      </div>
    </TooltipProvider>
  )
}

// ─── DayDrillDown ────────────────────────────────────────────────────────────

interface DayDrillDownProps {
  device: string
  date:   string   // 'YYYY-MM-DD' KL local
  config: DrillConfig
}

function DayDrillDown({ device, date, config }: DayDrillDownProps) {
  const [rows,    setRows]    = useState<{ time: number; value: number }[]>([])
  const [loading, setLoading] = useState(true)
  // Starts at config.refBand/targetLine (today's setting) and is overridden
  // once fetchRefBand/fetchTargetLine resolves what was actually active
  // on this day.
  const [refBand,    setRefBand]    = useState(config.refBand)
  const [targetLine, setTargetLine] = useState(config.targetLine)

  useEffect(() => {
    setLoading(true)
    setRows([])
    setRefBand(config.refBand)
    setTargetLine(config.targetLine)
    config.fetchFn(device, date)
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false))
    if (config.fetchRefBand) {
      config.fetchRefBand(device, date)
        .then(rb => { if (rb) setRefBand(rb) })
        .catch(() => {})
    }
    if (config.fetchTargetLine) {
      config.fetchTargetLine(device, date)
        .then(t => { if (t !== null) setTargetLine(t) })
        .catch(() => {})
    }
  // config is recreated each render; config.unit is a stable primitive that changes with metric
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device, date, config.unit])

  // Date label: "Jun 04"
  const [yr, mo, da] = date.split('-').map(Number)
  const mmm       = new Date(yr, mo - 1, da).toLocaleString('default', { month: 'short' })
  const dateLabel = `${mmm} ${String(da).padStart(2, '0')}`

  // KL hour h on `date` as UTC ms
  const klHourMs = (h: number) => Date.UTC(yr, mo - 1, da, h, 0, 0) - 8 * 3600 * 1000
  const ticks4h  = [0, 4, 8, 12, 16, 20].map(klHourMs)

  // Summary stats
  const vals    = rows.map(r => r.value)
  const inRange = refBand
    ? rows.filter(r => r.value >= refBand!.min && r.value <= refBand!.max).length
    : 0
  const pct     = vals.length > 0 && refBand ? Math.round((inRange / vals.length) * 100) : 0
  const isLux = config.unit === 'lux'
  const fmtStat = (n: number) => isLux
    ? n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(Math.round(n))
    : String(Math.round(n))
  const avg     = vals.length > 0 ? fmtStat(vals.reduce((a, b) => a + b, 0) / vals.length) : '—'
  const minVal  = vals.length > 0 ? fmtStat(Math.min(...vals)) : '—'
  const maxVal  = vals.length > 0 ? fmtStat(Math.max(...vals)) : '—'
  const statsText = vals.length > 0
    ? refBand
      ? `In range: ${pct}% · Avg: ${avg} · Min: ${minVal} · Max: ${maxVal} ${config.unit}`
      : `Avg: ${avg} · Min: ${minVal} · Max: ${maxVal} ${config.unit}`
    : ''

  // Y-axis domain: include reference band + target line + data
  const yDomain: [number, number] = (() => {
    const refVals = refBand ? [refBand.min, refBand.max] : []
    const targetVals = targetLine !== undefined ? [targetLine] : []
    const all = [...vals, ...refVals, ...targetVals]
    if (all.length === 0) return [0, 1]
    const lo  = Math.min(...all)
    const hi  = Math.max(...all)
    const pad = Math.max(0.05, (hi - lo) * 0.15)
    return [Math.max(0, lo - pad), hi + pad]
  })()

  return (
    <div className="border border-border rounded-xl p-3 bg-muted/30 space-y-2">
      {/* Header */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-foreground">{dateLabel}</span>
        {!loading && statsText && (
          <span className="text-xs text-muted-foreground">{statsText}</span>
        )}
      </div>

      {/* Chart */}
      {loading ? (
        <div className="h-36 rounded-lg bg-muted animate-pulse" />
      ) : vals.length === 0 ? (
        <div className="h-36 flex items-center justify-center text-xs text-muted-foreground text-center px-4">
          {isOlderThanRawRetention(date)
            ? `Detailed view only available for the last ${RAW_RETENTION_DAYS} days`
            : 'No readings for this day'}
        </div>
      ) : (
        <div className="h-36">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
              {refBand && (
                <ReferenceArea
                  y1={refBand.min} y2={refBand.max}
                  fill={config.color} fillOpacity={0.15}
                />
              )}
              {targetLine !== undefined && (
                <ReferenceLine
                  y={targetLine}
                  stroke="hsl(0, 65%, 55%)" strokeWidth={1} strokeOpacity={0.55}
                  label={{
                    value: `Target ${targetLine.toFixed(1)}`,
                    position: 'insideBottomRight',
                    fill: 'hsl(0, 65%, 45%)',
                    fontSize: 9,
                  }}
                />
              )}
              <XAxis
                dataKey="time"
                type="number"
                domain={['dataMin', 'dataMax']}
                ticks={ticks4h}
                axisLine={{ stroke: 'hsl(var(--border))' }}
                tickLine={false}
                tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                tickFormatter={(ts: number) => {
                  const klMs = ts + 8 * 3600 * 1000
                  const d = new Date(klMs)
                  return `${String(d.getUTCHours()).padStart(2, '0')}:00`
                }}
              />
              <YAxis
                domain={yDomain}
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                tickFormatter={(v: number) => isLux
                  ? v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(Math.round(v))
                  : v.toFixed(1)}
                width={34}
              />
              <RechartsTooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null
                  const { time, value } = payload[0].payload as { time: number; value: number }
                  const klMs = time + 8 * 3600 * 1000
                  const d    = new Date(klMs)
                  const hhmm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
                  return (
                    <div style={{ backgroundColor: 'white', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '4px 10px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
                      <div style={{ color: config.color, fontWeight: 600, fontSize: '11px' }}>
                        {(value as number).toFixed(2)} {config.unit}
                      </div>
                      <div style={{ color: '#6b7280', fontSize: '11px' }}>{hhmm}</div>
                    </div>
                  )
                }}
              />
              <Line
                type="monotone"
                dataKey="value"
                stroke={config.color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, fill: config.color, strokeWidth: 0 }}
                connectNulls
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

// ─── AnalyticsCard ────────────────────────────────────────────────────────────

const AnalyticsCard = ({ deviceName, sensorPresence, ecTarget }: AnalyticsCardProps) => {
  const now = new Date()
  const [navYear,  setNavYear]  = useState(now.getFullYear())
  const [navMonth, setNavMonth] = useState(now.getMonth() + 1)

  // 3-month data — rotated on navigation, never triggers a loading skeleton
  const [prevData, setPrevData] = useState<HeatmapDay[]>([])
  const [currData, setCurrData] = useState<HeatmapDay[]>([])
  const [nextData, setNextData] = useState<HeatmapDay[]>([])
  const [loading,  setLoading]  = useState(false)

  // Device's actual dosing_time (seconds) — drives the nutrient-usage volume-per-dose calc
  const [dosingTimeSec, setDosingTimeSec] = useState(DEFAULT_DOSING_TIME_SEC)
  useEffect(() => {
    if (!deviceName) return
    let cancelled = false
    getDeviceDosingTime(deviceName).then(res => {
      if (!cancelled && res.success && res.dosing_time) setDosingTimeSec(res.dosing_time)
    })
    return () => { cancelled = true }
  }, [deviceName])

  // Carousel geometry
  const containerRef = useRef<HTMLDivElement>(null)
  const [containerW, setContainerW] = useState(0)

  // Drill-down
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [isExiting,    setIsExiting]    = useState(false)
  const drillDownRef  = useRef<HTMLDivElement>(null)
  const exitTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Trigger exit animation then unmount after it completes
  const dismissDrillDown = () => {
    if (isExiting) return
    setIsExiting(true)
    exitTimerRef.current = setTimeout(() => {
      setSelectedDate(null)
      setIsExiting(false)
    }, 220)  // 20 ms buffer over the 200 ms animation
  }

  // Immediate dismiss (month nav / device change) — cancel any pending exit timer
  const hardDismiss = () => {
    if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
    setSelectedDate(null)
    setIsExiting(false)
  }

  // Click-outside: any mousedown outside the drill-down panel dismisses it
  useEffect(() => {
    if (!selectedDate || isExiting) return
    const onMouseDown = (e: MouseEvent) => {
      if (drillDownRef.current && !drillDownRef.current.contains(e.target as Node)) {
        setIsExiting(true)
        exitTimerRef.current = setTimeout(() => {
          setSelectedDate(null)
          setIsExiting(false)
        }, 220)
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [selectedDate, isExiting])

  const [selectedMetric, setSelectedMetric] = useState<MetricId>('ec_stability')

  // Config dialog
  const [isDialogOpen, setIsDialogOpen] = useState(false)

  // Crop count (Water per Crop). Edited for the current month onward; bumping cropVersion refetches the heatmap.
  const { toast } = useToast()
  const [cropVersion, setCropVersion] = useState(0)
  const [cropDialogOpen, setCropDialogOpen] = useState(false)
  const [cropSaved, setCropSaved] = useState(DEFAULT_CROP_COUNT)
  const [cropText, setCropText] = useState('')
  const [cropSaving, setCropSaving] = useState(false)
  const cropNum = Number(cropText)
  const cropValid = Number.isInteger(cropNum) && cropNum >= 1 && cropNum <= 100000 && cropNum !== cropSaved

  const openCropDialog = async () => {
    if (!deviceName) return
    const d = new Date()
    const current = await getCropCount(deviceName, d.getFullYear(), d.getMonth() + 1)
    setCropSaved(current)
    setCropText(String(current))
    setCropDialogOpen(true)
  }

  const handleSaveCrop = async () => {
    if (!deviceName || !cropValid) return
    const d = new Date()
    setCropSaving(true)
    const res = await saveCropCount(deviceName, d.getFullYear(), d.getMonth() + 1, cropNum)
    setCropSaving(false)
    if (!res.success) {
      toast({ variant: 'destructive', title: 'Could not save crop count', description: res.error })
      return
    }
    setCropDialogOpen(false)
    setCropVersion(v => v + 1)
  }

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

  // Auto-switch away from an unavailable or hidden metric when sensor presence / visibility changes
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

  // Animation state
  const [slideX,    setSlideX]    = useState<number | null>(null)
  const [animating, setAnimating] = useState(false)
  const pendingDirRef = useRef<'prev' | 'next' | null>(null)

  // Always-current nav values accessible inside effects without stale closures
  const navRef = useRef({ year: navYear, month: navMonth })
  navRef.current = { year: navYear, month: navMonth }

  const metric = METRICS.find(m => m.id === selectedMetric)!

  const drillConfig: DrillConfig | null = (metric.drillable && metric.buildDrillConfig && sensorPresence)
    ? metric.buildDrillConfig(sensorPresence, ecTarget)
    : null

  const isCurrentMonth = navYear === now.getFullYear() && navMonth === now.getMonth() + 1

  // Heatmap data is only retained ~90 days — cap backward navigation at 2 months
  // before the current one (3 visible months total, roughly matching retention).
  const earliestNav = offsetMonth(now.getFullYear(), now.getMonth() + 1, -2)
  const isEarliestMonth = navYear === earliestNav.year && navMonth === earliestNav.month

  // Measure carousel container (responsive)
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(entries => setContainerW(entries[0].contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Carousel geometry — cap panel width so cells stay the original size
  const panelW = Math.min(Math.max(containerW - 0, 0), MAX_PANEL_W)
  const peekW  = containerW > 0 ? (containerW - panelW) / 2 : 0
  const normalX = peekW - panelW - SLIDE_PX
  const step    = panelW + SLIDE_PX   // px distance between adjacent panel positions

  // ── Per-metric fetch helper ───────────────────────────────────────────────
  const fetchMonth = (y: number, m: number, metricId: MetricId): Promise<HeatmapDay[]> => {
    if (!deviceName) return Promise.resolve([])
    if (metricId === 'dosing_freq') return fetchDosingFrequencyHeatmap(deviceName, y, m)
    if (metricId === 'vpd') {
      if (!sensorPresence || sensorPresence.ambient.length === 0) return Promise.resolve([])
      const numPart = sensorPresence.ambient[0].id.split('_')[1]
      return fetchVPDHeatmap(deviceName, y, m, `at_${numPart}`, `ah_${numPart}`)
    }
    if (metricId === 'water_temp') {
      if (!sensorPresence || sensorPresence.ec.length === 0) return Promise.resolve([])
      const wtSensorId = `wt_${sensorPresence.ec[0].id.split('_')[1]}`
      return fetchWaterTempHeatmap(deviceName, y, m, wtSensorId)
    }
    if (metricId === 'lux') {
      if (!sensorPresence || sensorPresence.ambient.length === 0) return Promise.resolve([])
      const numPart = sensorPresence.ambient[0].id.split('_')[1]
      return fetchLuxHeatmap(deviceName, y, m, `al_${numPart}`)
    }
    if (metricId === 'aqi') {
      if (!sensorPresence || sensorPresence.weather.length === 0) return Promise.resolve([])
      const numPart = sensorPresence.weather[0].id.split('_')[1]
      return fetchAqiHeatmap(deviceName, y, m, `p1_${numPart}`)
    }
    if (metricId === 'noise') {
      if (!sensorPresence || sensorPresence.weather.length === 0) return Promise.resolve([])
      const numPart = sensorPresence.weather[0].id.split('_')[1]
      return fetchNoiseHeatmap(deviceName, y, m, `no_${numPart}`)
    }
    if (metricId === 'water_usage') {
      if (!sensorPresence || sensorPresence.wl.length === 0) return Promise.resolve([])
      return fetchWaterUsageHeatmap(deviceName, y, m)
    }
    if (metricId === 'water_per_crop') {
      if (!sensorPresence || sensorPresence.wl.length === 0) return Promise.resolve([])
      return fetchWaterPerCropHeatmap(deviceName, y, m)
    }
    if (metricId === 'nutrient_usage') {
      const litresPerDose = PUMP_FLOW_RATE_L_PER_MIN * (dosingTimeSec / 60)
      return fetchDosingFrequencyHeatmap(deviceName, y, m).then(rows =>
        rows.map(d => ({ ...d, stability_pct: Math.round(d.stability_pct * litresPerDose * 10) / 10 }))
      )
    }
    // ec_stability (default)
    if (!sensorPresence || sensorPresence.ec.length === 0) return Promise.resolve([])
    const ecIds = sensorPresence.ec.map(e => e.id)
    return fetchECStabilityHeatmap(deviceName, y, m, ecIds, ecTarget - EC_BAND, ecTarget + EC_BAND)
  }

  // ── Full 3-month fetch (device / sensor / threshold / metric change, NOT nav) ──
  useEffect(() => {
    const { year, month } = navRef.current
    hardDismiss()
    if (!deviceName) {
      setPrevData([]); setCurrData([]); setNextData([])
      return
    }
    if ((selectedMetric === 'ec_stability' || selectedMetric === 'water_temp') &&
        (!sensorPresence || sensorPresence.ec.length === 0)) {
      setPrevData([]); setCurrData([]); setNextData([])
      return
    }
    if ((selectedMetric === 'vpd' || selectedMetric === 'lux') &&
        (!sensorPresence || sensorPresence.ambient.length === 0)) {
      setPrevData([]); setCurrData([]); setNextData([])
      return
    }
    if ((selectedMetric === 'aqi' || selectedMetric === 'noise') &&
        (!sensorPresence || sensorPresence.weather.length === 0)) {
      setPrevData([]); setCurrData([]); setNextData([])
      return
    }
    if ((selectedMetric === 'water_usage' || selectedMetric === 'water_per_crop') &&
        (!sensorPresence || sensorPresence.wl.length === 0)) {
      setPrevData([]); setCurrData([]); setNextData([])
      return
    }
    const prev = offsetMonth(year, month, -1)
    const next = offsetMonth(year, month, +1)
    setLoading(true)
    Promise.all([
      fetchMonth(prev.year, prev.month, selectedMetric),
      fetchMonth(year,      month,      selectedMetric),
      fetchMonth(next.year, next.month, selectedMetric),
    ])
      .then(([p, c, n]) => { setPrevData(p); setCurrData(c); setNextData(n) })
      .catch(() => { setPrevData([]); setCurrData([]); setNextData([]) })
      .finally(() => setLoading(false))
  // navYear / navMonth intentionally omitted — navigation handled by handleTransitionEnd
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceName, sensorPresence, ecTarget, selectedMetric, dosingTimeSec, cropVersion])

  // ── Background fetch of ONE adjacent month after navigation ──
  const fetchAdjacent = (year: number, month: number, setFn: (d: HeatmapDay[]) => void) => {
    fetchMonth(year, month, selectedMetric)
      .then(data => setFn(data))
      .catch(() => setFn([]))
  }

  // ── Navigation ────────────────────────────────────────────────────────────

  const handlePrevClick = () => {
    if (animating || containerW === 0 || isEarliestMonth) return
    pendingDirRef.current = 'prev'
    setAnimating(true)
    setSlideX(normalX + step)   // slide right → prev month enters from left
  }

  const handleNextClick = () => {
    if (animating || isCurrentMonth || containerW === 0) return
    pendingDirRef.current = 'next'
    setAnimating(true)
    setSlideX(normalX - step)   // slide left → next month enters from right
  }

  // Rotates the 3-month buffer and updates navYear/navMonth — shared by the
  // click handlers (via handleTransitionEnd) and the drag handler's
  // no-visual-movement fast path (see handlePointerUp).
  const finishNav = (dir: 'prev' | 'next') => {
    if (dir === 'prev') {
      const newMonth = offsetMonth(navYear, navMonth, -1)
      const newPrev  = offsetMonth(navYear, navMonth, -2)
      // Rotate: old prev → curr, old curr → next; fetch new prev silently
      setCurrData(prevData)
      setNextData(currData)
      setNavYear(newMonth.year)
      setNavMonth(newMonth.month)
      fetchAdjacent(newPrev.year, newPrev.month, setPrevData)
    } else {
      const newMonth = offsetMonth(navYear, navMonth, +1)
      const newNext  = offsetMonth(navYear, navMonth, +2)
      // Rotate: old next → curr, old curr → prev; fetch new next silently
      setCurrData(nextData)
      setPrevData(currData)
      setNavYear(newMonth.year)
      setNavMonth(newMonth.month)
      fetchAdjacent(newNext.year, newNext.month, setNextData)
    }
  }

  const handleTransitionEnd = () => {
    const dir = pendingDirRef.current
    pendingDirRef.current = null
    if (dir) finishNav(dir)
    setAnimating(false)
    setSlideX(null)
    hardDismiss()
  }

  // ── Drag / swipe navigation ──────────────────────────────────────────────
  // Native Pointer Events cover touch (thumb swipe) and mouse (click-drag)
  // identically, so no gesture library is needed. Dragging anywhere on the
  // carousel tracks the pointer 1:1; only 3 months are buffered, so movement
  // is clamped to one `step` past center in either direction and further
  // clamped at the current/earliest-month boundary.
  const dragRef = useRef<{ startX: number; startSlide: number; dragging: boolean } | null>(null)
  const suppressClickRef = useRef(false)

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // A touch drag fires no click, so a flag armed by the last drag would swallow
    // this press's tap. A mouse drag's click always lands before the next press.
    suppressClickRef.current = false
    if (animating) return
    dragRef.current = { startX: e.clientX, startSlide: slideX ?? normalX, dragging: false }
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const ds = dragRef.current
    if (!ds) return
    const delta = e.clientX - ds.startX
    if (!ds.dragging) {
      if (Math.abs(delta) < 6) return   // small-movement threshold distinguishes drag from tap
      ds.dragging = true
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    const maxX = isEarliestMonth ? normalX : normalX + step   // right limit (toward prev month)
    const minX = isCurrentMonth  ? normalX : normalX - step   // left limit (toward next month)
    setSlideX(Math.min(maxX, Math.max(minX, ds.startSlide + delta)))
  }

  const handlePointerUp = () => {
    const ds = dragRef.current
    dragRef.current = null
    if (!ds || !ds.dragging) return

    suppressClickRef.current = true   // swallow the click a real drag would otherwise fire on a day cell

    const current   = slideX ?? normalX
    const committed = current - normalX
    const threshold = step * 0.3

    let dir: 'prev' | 'next' | null = null
    if (committed <= -threshold && !isCurrentMonth)  dir = 'next'
    if (committed >=  threshold && !isEarliestMonth) dir = 'prev'

    const target = dir === 'next' ? normalX - step : dir === 'prev' ? normalX + step : normalX

    if (Math.abs(target - current) < 0.5) {
      // Already at the target position (e.g. released at a clamped boundary) —
      // no transform will change, so onTransitionEnd would never fire. Resolve now.
      if (dir) finishNav(dir)
      setSlideX(null)
      hardDismiss()
      return
    }
    pendingDirRef.current = dir
    setAnimating(true)
    setSlideX(target)
  }

  const handlePointerCancel = () => {
    // Gesture aborted (e.g. the browser took it over for native scroll) — snap back
    // without arming suppressClickRef, since no click will follow this to clear it.
    const ds = dragRef.current
    dragRef.current = null
    if (!ds || !ds.dragging) return
    setSlideX(null)
  }

  const handleContainerClickCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const hero   = metric.heroFn(loading ? [] : currData)
  const noData =
    ((selectedMetric === 'ec_stability' || selectedMetric === 'water_temp') &&
      (!sensorPresence || sensorPresence.ec.length === 0)) ||
    ((selectedMetric === 'vpd' || selectedMetric === 'lux') &&
      (!sensorPresence || sensorPresence.ambient.length === 0)) ||
    ((selectedMetric === 'aqi' || selectedMetric === 'noise') &&
      (!sensorPresence || sensorPresence.weather.length === 0)) ||
    ((selectedMetric === 'water_usage' || selectedMetric === 'water_per_crop') &&
      (!sensorPresence || sensorPresence.wl.length === 0))

  const panels = [
    { ym: offsetMonth(navYear, navMonth, -1), data: prevData },
    { ym: { year: navYear, month: navMonth }, data: currData },
    { ym: offsetMonth(navYear, navMonth, +1), data: nextData },
  ]

  return (
    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
    <Card className="shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm rounded-2xl overflow-hidden h-full flex flex-col">
      <CardHeader className="pb-6 bg-muted/50">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <DialogTrigger asChild>
              <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg cursor-pointer hover:bg-primary/20 transition-colors">
                <BarChart3 className="h-6 w-6 text-primary" />
              </div>
            </DialogTrigger>
            <div>
              <span className="text-xl font-bold text-foreground tracking-tight">Analytics</span>
              <p className="text-xs text-muted-foreground mt-0.5">{metric.label}</p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <Button
              variant="ghost" size="icon" className="h-8 w-8"
              onClick={handlePrevClick}
              disabled={animating || isEarliestMonth}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-sm font-medium text-muted-foreground whitespace-nowrap select-none">
              {formatMonthLabel(navYear, navMonth)}
            </span>
            <Button
              variant="ghost" size="icon" className="h-8 w-8"
              onClick={handleNextClick}
              disabled={isCurrentMonth || animating}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="px-6 py-5 flex-1 flex flex-col gap-4">
        {/* Summary stat + metric dropdown — same row */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className="text-2xl font-bold text-foreground shrink-0">
              {loading ? '—' : hero.stat}
            </span>
            <span className="text-sm text-muted-foreground truncate">
              {loading ? '—' : hero.sub}
            </span>
          </div>
          <Select
            value={selectedMetric}
            onValueChange={(next) => {
              if (next !== selectedMetric) { hardDismiss(); setSelectedMetric(next as MetricId) }
            }}
          >
            <SelectTrigger className="h-8 w-[130px] text-xs bg-white border-slate-300 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {METRICS
                .filter(m => visibleMetrics.has(m.id) && (!m.isAvailable || m.isAvailable(sensorPresence)))
                .map(m => (
                  <SelectItem key={m.id} value={m.id} className="text-xs">
                    {m.label}
                  </SelectItem>
                ))
              }
            </SelectContent>
          </Select>
        </div>

        {/* Swap area — heatmap stays in flow to hold card height; drill-down overlays absolutely */}
        <div className="relative">
          {/* Heatmap layer — fades out but stays in DOM */}
          <div
            style={{
              opacity:       selectedDate ? 0 : 1,
              transition:    'opacity 0.2s ease',
              pointerEvents: selectedDate ? 'none' : 'auto',
            }}
          >
            <div ref={containerRef} className="overflow-hidden">
              {!deviceName ? (
                <p className="text-sm text-muted-foreground text-center py-8">No device selected.</p>
              ) : noData ? (
                <p className="text-sm text-muted-foreground text-center py-8">
                  {selectedMetric === 'vpd' || selectedMetric === 'lux'
                    ? 'No ambient sensor detected.'
                    : selectedMetric === 'aqi' || selectedMetric === 'noise'
                      ? 'No weather sensor detected.'
                      : selectedMetric === 'water_usage' || selectedMetric === 'water_per_crop'
                        ? 'No water level sensor detected.'
                        : 'No EC sensor detected.'}
                </p>
              ) : containerW > 0 ? (
                <div
                  className="flex cursor-grab active:cursor-grabbing touch-pan-y"
                  style={{
                    gap:        `${SLIDE_PX}px`,
                    transform:  `translateX(${slideX ?? normalX}px)`,
                    transition: animating ? 'transform 0.35s ease' : 'none',
                  }}
                  onTransitionEnd={handleTransitionEnd}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerCancel}
                  onClickCapture={handleContainerClickCapture}
                >
                  {panels.map(({ ym, data }, panelIdx) => {
                    const isCurrPanel = panelIdx === 1
                    return (
                      <div key={`${ym.year}-${ym.month}`} style={{ width: panelW, flexShrink: 0 }}>
                        <HeatmapGrid
                          year={ym.year} month={ym.month} data={data} loading={loading}
                          selectedDate={isCurrPanel ? selectedDate : null}
                          onSelectDate={isCurrPanel ? setSelectedDate : () => {}}
                          colorFn={metric.colorFn}
                          tooltipFn={metric.tooltipFn}
                          drillable={isCurrPanel && metric.drillable}
                        />
                      </div>
                    )
                  })}
                </div>
              ) : null}
            </div>
          </div>

          {/* Drill-down overlay — document mousedown outside dismisses */}
          {selectedDate && drillConfig && deviceName && (
            <div
              ref={drillDownRef}
              className={`absolute inset-0 ${
                isExiting
                  ? 'animate-out zoom-out-90 fade-out duration-200'
                  : 'animate-in zoom-in-90 fade-in duration-200'
              }`}
            >
              <DayDrillDown
                device={deviceName}
                date={selectedDate}
                config={drillConfig}
              />
            </div>
          )}
        </div>

        {/* Legend — single instance, bottom-right */}
        <div className="flex items-center gap-2 justify-end mt-auto">
          <span className="text-xs text-muted-foreground">Less</span>
          <div className="flex gap-1">
            {metric.legendStops.map(v => (
              <div key={v} className="w-3 h-3 rounded" style={{ backgroundColor: metric.colorFn(v) }} />
            ))}
          </div>
          <span className="text-xs text-muted-foreground">More</span>
        </div>
      </CardContent>
    </Card>

    <DialogContent className="sm:max-w-sm shadow-2xl border-border bg-card rounded-2xl">
      <DialogHeader className="pb-2">
        <DialogTitle className="text-lg font-semibold text-foreground">
          Analytics Settings
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">Configure visible metrics</DialogDescription>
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
                className="rounded-xl border border-border bg-muted/30 p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {m.id === 'water_per_crop' ? (
                        <button
                          type="button"
                          onClick={openCropDialog}
                          title="Set crop count"
                          className="text-sm font-semibold text-foreground underline decoration-dotted decoration-muted-foreground underline-offset-4 hover:decoration-foreground"
                        >
                          {meta.fullName}
                        </button>
                      ) : (
                        <span className="text-sm font-semibold text-foreground">
                          {meta.fullName}
                        </span>
                      )}
                      {meta.estimation && (
                        <Badge
                          variant="outline"
                          className="text-[10px] px-1.5 py-0 border-amber-400 text-amber-600 bg-amber-50"
                        >
                          Estimation
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
                      {meta.subtitle}
                    </p>
                  </div>
                  <Switch
                    checked={enabled}
                    disabled={isLast}
                    onCheckedChange={() => toggleMetric(m.id)}
                    className="shrink-0 data-[state=unchecked]:bg-slate-300"
                  />
                </div>
              </div>
            )
          })
        }
      </div>

      <Dialog open={cropDialogOpen} onOpenChange={setCropDialogOpen}>
        <DialogContent className="sm:max-w-xs shadow-2xl border-border bg-card rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold text-foreground">Crop count</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="crop-count">Number of crops</Label>
            <Input
              id="crop-count"
              type="number"
              inputMode="numeric"
              min={1}
              max={100000}
              step={1}
              value={cropText}
              onChange={e => setCropText(e.target.value)}
              autoFocus
            />
            <p className="text-xs text-muted-foreground">Whole number, 1 to 100000.</p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="border-slate-300" onClick={() => setCropDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSaveCrop} disabled={!cropValid || cropSaving}>{cropSaving ? 'Saving…' : 'Save'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </DialogContent>
    </Dialog>
  )
}

export default AnalyticsCard
