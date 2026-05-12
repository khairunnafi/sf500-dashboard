import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { sendFonnte, normalizePhone } from '../_shared/fonnte.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

// ─── Data fetchers ────────────────────────────────────────────────────────────

async function getECStats(sb: ReturnType<typeof createClient>, device: string) {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { data } = await sb
    .from('history_24h')
    .select('value')
    .eq('device', device)
    .like('sensor_id', 'ec_%')
    .gte('updated_at', cutoff)

  if (!data || data.length === 0) return null
  const values = data.map((r: any) => parseFloat(r.value)).filter((v: number) => !isNaN(v))
  if (values.length === 0) return null

  const avg = values.reduce((a: number, b: number) => a + b, 0) / values.length
  return {
    avg: avg.toFixed(2),
    max: Math.max(...values).toFixed(2),
  }
}

async function getLatestWL(sb: ReturnType<typeof createClient>, device: string): Promise<{ mm: number; pct: number | null } | null> {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  const { data } = await sb
    .from('sensor_metrics')
    .select('value, sensor_id')
    .eq('device', device)
    .like('sensor_id', 'wl_%')
    .gte('updated_at', cutoff)
    .order('updated_at', { ascending: false })
    .limit(1)

  if (!data || data.length === 0) return null
  const mm = parseFloat(data[0].value)
  if (isNaN(mm)) return null

  const { data: cfg } = await sb
    .from('sensor_config')
    .select('max_thres')
    .eq('device', device)
    .like('sensor_id', 'wl_%')
    .not('max_thres', 'is', null)
    .limit(1)

  const tankHeight = cfg?.[0]?.max_thres ?? null
  const pct = tankHeight && tankHeight > 0 ? Math.round((mm / tankHeight) * 100) : null
  return { mm, pct }
}

async function getDoseCount(sb: ReturnType<typeof createClient>, device: string) {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { count } = await sb
    .from('activity_log')
    .select('id', { count: 'exact', head: true })
    .eq('device', device)
    .eq('category', 'relay')
    .ilike('action', '%turned ON%')
    .gte('created_at', cutoff)

  return count ?? 0
}

async function getAlarmCount(sb: ReturnType<typeof createClient>, device: string) {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { count } = await sb
    .from('activity_log')
    .select('id', { count: 'exact', head: true })
    .eq('device', device)
    .eq('category', 'alarm')
    .ilike('action', 'Alarm triggered%')
    .gte('created_at', cutoff)

  return count ?? 0
}

async function getDeviceConfig(sb: ReturnType<typeof createClient>, device: string) {
  const { data } = await sb
    .from('device_management')
    .select('site_name, auto_dosing, ec_target, location')
    .eq('device', device)
    .maybeSingle()
  return data
}

// ─── Weather (Open-Meteo — same source as dashboard header) ──────────────────

function parseCity(location: string | Record<string, string> | null): string | null {
  if (!location) return null
  if (typeof location === 'object') return (location as any).city ?? null
  return location.split(',')[0].trim() || null
}

function parseCountry(location: string | Record<string, string> | null): string | null {
  if (!location) return null
  if (typeof location === 'object') return (location as any).country ?? null
  const parts = location.split(',')
  return parts.length >= 3 ? parts[2].trim() : null
}

// WMO weather code → emoji (matches WeatherAnimation.tsx codes)
function wmoEmoji(code: number): string {
  if (code === 0) return '☀️'
  if (code <= 2) return '⛅'
  if (code === 3) return '☁️'
  if (code <= 48) return '🌫'
  if (code <= 57) return '🌦'
  if (code <= 67) return '🌧'
  if (code <= 77) return '❄️'
  if (code <= 82) return '🌦'
  if (code <= 86) return '❄️'
  return '⛈'
}

async function geocode(city: string, country: string | null): Promise<{ latitude: number; longitude: number } | null> {
  try {
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=5&language=en&format=json`
    )
    const data = await res.json()
    const results: any[] = data.results ?? []
    if (!results.length) return null
    const match = country
      ? (results.find(r => r.country === country) ?? results[0])
      : results[0]
    return { latitude: match.latitude, longitude: match.longitude }
  } catch {
    return null
  }
}

function weatherSummary(code: number, rainChance: number): string {
  if (code >= 95) return `⛈ Thunderstorm likely`
  if (code >= 80) return rainChance >= 50 ? `🌧 Rainy` : `🌦 Showers possible`
  if (code >= 61) return rainChance >= 50 ? `🌧 Rainy` : `🌦 Rain possible (${rainChance}%)`
  if (code >= 51) return `🌦 Light drizzle possible`
  if (code >= 45) return `🌫 Foggy`
  if (code === 3)  return `☁️ Overcast`
  if (code === 2)  return `⛅ Partly cloudy`
  if (code === 1)  return rainChance >= 30 ? `⛅ Mostly clear, chance of rain` : `🌤 Mostly clear`
  return `☀️ Sunny all day`
}

async function getWeatherForecast(city: string, country: string | null): Promise<string | null> {
  try {
    const coords = await geocode(city, country)
    if (!coords) return null

    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${coords.latitude}&longitude=${coords.longitude}` +
      `&daily=weathercode,precipitation_probability_max` +
      `&timezone=Asia%2FKuala_Lumpur&forecast_days=1`
    )
    if (!res.ok) return null

    const data = await res.json()
    const daily = data.daily
    if (!daily) return null

    const code: number = daily.weathercode?.[0] ?? 0
    const rainChance: number = daily.precipitation_probability_max?.[0] ?? 0

    return weatherSummary(code, rainChance)
  } catch {
    return null
  }
}

// ─── Message builder ──────────────────────────────────────────────────────────

function buildSummary(params: {
  device: string
  siteName: string | null
  ecStats: { avg: string; max: string } | null
  wl: { mm: number; pct: number | null } | null
  doseCount: number
  alarmCount: number
  weather: string | null
}): string {
  const { device, siteName, ecStats, wl, doseCount, alarmCount, weather } = params
  const title = siteName ? `${siteName} (${device})` : device

  const lines: string[] = [`*Daily Report — ${title}*`]

  if (weather) {
    lines.push(`_Weather: ${weather}_`)
  }

  lines.push(ecStats
    ? `_EC (24h): avg ${ecStats.avg} · max ${ecStats.max}_`
    : `_EC (24h): No data_`
  )

  lines.push(wl !== null
    ? `_Water Level: ${wl.pct !== null ? `${wl.pct}%` : `${wl.mm} mm`}_`
    : `_Water Level: No data_`
  )

  lines.push(`_Dosing: ${doseCount > 0 ? `${doseCount} time${doseCount > 1 ? 's' : ''} today` : 'No doses today'}_`)

  lines.push(alarmCount > 0
    ? `_Alarms (24h): ⚠️ ${alarmCount} alarm${alarmCount > 1 ? 's' : ''}_`
    : `_Alarms (24h): ✅ None_`
  )

  return lines.join('\n')
}

// ─── Recipients ───────────────────────────────────────────────────────────────

async function getRecipients(sb: ReturnType<typeof createClient>, device: string) {
  const { data } = await sb
    .from('user_profiles')
    .select('phone, wa_notify, role, device')
    .eq('wa_notify', true)

  if (!data) return []
  return (data as any[]).filter(u =>
    u.phone &&
    Array.isArray(u.device) &&
    u.device.includes(device) &&
    (u.role === 'admin' || u.role === 'technical')
  )
}

// ─── Main ─────────────────────────────────────────────────────────────────────

serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

  const { data: allUsers } = await sb
    .from('user_profiles')
    .select('device')
    .eq('wa_notify', true)

  const deviceSet = new Set<string>()
  for (const u of (allUsers ?? []) as any[]) {
    if (Array.isArray(u.device)) u.device.forEach((d: string) => deviceSet.add(d))
  }

  console.log(`Daily summary: ${deviceSet.size} device(s)`)

  for (const device of deviceSet) {
    const [ecStats, wl, doseCount, alarmCount, config] = await Promise.all([
      getECStats(sb, device),
      getLatestWL(sb, device),
      getDoseCount(sb, device),
      getAlarmCount(sb, device),
      getDeviceConfig(sb, device),
    ])

    const city = parseCity(config?.location ?? null)
    const country = parseCountry(config?.location ?? null)
    const weather = city ? await getWeatherForecast(city, country) : null

    const message = buildSummary({
      device,
      siteName: config?.site_name ?? null,
      ecStats,
      wl,
      doseCount,
      alarmCount,
      weather,
    })

    const recipients = await getRecipients(sb, device)
    console.log(`Device ${device}: ${recipients.length} recipient(s), city: ${city ?? 'unknown'}`)

    for (const user of recipients) {
      const phone = normalizePhone(user.phone)
      if (!phone) continue
      await sendFonnte(phone, message)
    }
  }

  return new Response(JSON.stringify({ ok: true, devices: deviceSet.size }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
})
