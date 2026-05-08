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
    min: Math.min(...values).toFixed(2),
    max: Math.max(...values).toFixed(2),
  }
}

async function getLatestWL(sb: ReturnType<typeof createClient>, device: string) {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  const { data } = await sb
    .from('sensor_metrics')
    .select('value')
    .eq('device', device)
    .like('sensor_id', 'wl_%')
    .gte('created_at', cutoff)
    .order('created_at', { ascending: false })
    .limit(1)

  if (!data || data.length === 0) return null
  return parseFloat(data[0].value)
}

async function getDoseCount(sb: ReturnType<typeof createClient>, device: string) {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { count } = await sb
    .from('activity_log')
    .select('id', { count: 'exact', head: true })
    .eq('device', device)
    .eq('category', 'relay')
    .ilike('action', '%relay 1%')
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
    .select('site_name, auto_dosing, ec_target')
    .eq('device_name', device)
    .maybeSingle()
  return data
}

// ─── Message builder ──────────────────────────────────────────────────────────

function buildSummary(params: {
  device: string
  siteName: string | null
  ecStats: { avg: string; min: string; max: string } | null
  wl: number | null
  doseCount: number
  alarmCount: number
}): string {
  const { device, siteName, ecStats, wl, doseCount, alarmCount } = params
  const title = siteName ? `${siteName} (${device})` : device

  const ecLine = ecStats
    ? `_EC (24h): avg ${ecStats.avg} mS/cm_`
    : `_EC (24h): No data_`

  const wlLine = wl !== null
    ? `_Water Level: ${wl.toFixed(0)}%_`
    : `_Water Level: No data_`

  const doseLine = `_Auto-Dosing: ${doseCount > 0 ? `${doseCount} dose${doseCount > 1 ? 's' : ''} today` : 'No doses today'}_`

  const alarmLine = alarmCount > 0
    ? `_Alarms (24h): ${alarmCount} alarm${alarmCount > 1 ? 's' : ''} triggered_`
    : `_Alarms (24h): None_`

  return [
    `*SF500 Daily Report — ${title}*`,
    ecLine,
    wlLine,
    doseLine,
    alarmLine,
  ].join('\n')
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

  // Collect all devices that have wa_notify users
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

    const message = buildSummary({
      device,
      siteName: config?.site_name ?? null,
      ecStats,
      wl,
      doseCount,
      alarmCount,
    })

    const recipients = await getRecipients(sb, device)
    console.log(`Device ${device}: ${recipients.length} recipient(s)`)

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
