import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// ─── Config ──────────────────────────────────────────────────────────────────

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const FONNTE_TOKEN = Deno.env.get('FONNTE_TOKEN')!
// Cooldown: skip same (device, alarm_id, phone) within this window
const COOLDOWN_MS = 30 * 60 * 1000 // 30 min

// ─── Types ───────────────────────────────────────────────────────────────────

interface ActivityLogRow {
  id: number
  device: string
  category: string
  action: string
  detail: { alarmId?: string; eventId?: string } | null
  source: string
  created_at: string
  user_id?: string | null
}

interface UserRow {
  user_id: string
  name: string | null
  phone: string | null
  wa_notify: boolean
  role: 'admin' | 'user' | 'technical'
  device: string[] | null
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Returns local Malaysian number without country code (e.g. "0194711243" or "194711243").
// Fonnte prepends countryCode='60' on its side, so we must NOT include it here.
function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '')
  if (!digits) return null
  if (digits.startsWith('60') && digits.length >= 11) return digits.slice(2)  // strip 60 → local
  if (digits.startsWith('0') && digits.length >= 9) return digits              // 0194711243 as-is
  if (digits.startsWith('1') && digits.length >= 8) return `0${digits}`        // 194711243 → 0194711243
  return null
}

function getAlarmSeverity(alarmId: string): 'critical' | 'warning' {
  const critical = new Set(['device_offline', 'ec_low', 'wl_low'])
  return critical.has(alarmId) ? 'critical' : 'warning'
}

function parseAlarmRow(row: ActivityLogRow): { alarmId: string; alarmMessage: string } | null {
  const action = row.action ?? ''
  if (!/^alarm triggered:/i.test(action)) return null

  const alarmId = row.detail?.alarmId ?? action.replace(/^alarm triggered:\s*/i, '').trim()
  const alarmMessage = action.replace(/^alarm triggered:\s*/i, '').trim()

  return { alarmId, alarmMessage }
}


function getAction(alarmId: string): string {
  switch (alarmId) {
    case 'ec_low':             return 'Add fertilizer or check dosing pump'
    case 'ec_high':            return 'Dilute tank'
    case 'wl_low':             return 'Refill water tank immediately'
    case 'device_offline':     return 'Check device power and network connection'
    case 'ec_sensor_missing':  return 'Check EC sensor connection'
    case 'wl_sensor_missing':  return 'Check WL sensor connection'
    case 'auto_dosing_alarm':  return 'Reset auto-dosing from dashboard, check EC sensor'
    default:                   return 'Check dashboard for details'
  }
}

function buildMessage(params: {
  alarmId: string
  alarmMessage: string
  device: string
  siteName?: string | null
}): string {
  const { alarmId, alarmMessage, device, siteName } = params
  const title = siteName ? `${siteName} (${device})` : device

  return [
    `SF500 ALARM — ${title}`,
    `Alarm: ${alarmMessage}`,
    `Action: ${getAction(alarmId)}`,
  ].join('\n')
}

async function sendFonnte(phone: string, message: string): Promise<boolean> {
  try {
    const res = await fetch('https://api.fonnte.com/send', {
      method: 'POST',
      headers: {
        Authorization: FONNTE_TOKEN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ target: phone, message, countryCode: '60' }),
    })
    const body = await res.json()
    console.log(`Fonnte → ${phone}:`, body)
    return body.status === true
  } catch (err) {
    console.error('Fonnte send error:', err)
    return false
  }
}

// ─── Cooldown check ───────────────────────────────────────────────────────────

async function isOnCooldown(
  sb: ReturnType<typeof createClient>,
  device: string,
  alarmId: string,
  phone: string,
  eventType: 'triggered' | 'normalized',
): Promise<boolean> {
  const since = new Date(Date.now() - COOLDOWN_MS).toISOString()
  const { data } = await sb
    .from('whatsapp_notification_log')
    .select('id')
    .eq('device', device)
    .eq('alarm_id', alarmId)
    .eq('phone', phone)
    .eq('event_type', eventType)
    .gte('sent_at', since)
    .limit(1)
  return (data?.length ?? 0) > 0
}

async function writeLog(
  sb: ReturnType<typeof createClient>,
  device: string,
  alarmId: string,
  phone: string,
  escalation: number,
  eventType: 'triggered' | 'normalized',
  status: 'sent' | 'failed' | 'skipped',
) {
  const { error } = await sb.from('whatsapp_notification_log').insert({
    device,
    alarm_id: alarmId,
    phone,
    escalation,
    event_type: eventType,
    status,
  })
  if (error) console.error('Log write error:', error)
}

// ─── Recipient resolution ─────────────────────────────────────────────────────
// tier 1 (escalation=1): technical users on this device, critical alarms only
// tier 2 (escalation=2): admin users on this device, all severities
// tier 3 (escalation=3): ALL admins system-wide, critical alarms only

async function getRecipients(
  sb: ReturnType<typeof createClient>,
  device: string,
  severity: 'critical' | 'warning',
): Promise<Array<{ user: UserRow; escalation: number }>> {
  const { data: allUsers, error } = await sb
    .from('user_profiles')
    .select('user_id, name, phone, wa_notify, role, device')
    .eq('wa_notify', true)

  if (error || !allUsers) {
    console.error('getRecipients error:', error)
    return []
  }

  const result: Array<{ user: UserRow; escalation: number }> = []

  for (const u of allUsers as UserRow[]) {
    if (!u.phone) continue
    const onDevice = Array.isArray(u.device) && u.device.includes(device)

    // Tier 1: technical on-device, critical only
    if (u.role === 'technical' && onDevice && severity === 'critical') {
      result.push({ user: u, escalation: 1 })
    }
    // Tier 2: admin on-device, all severities
    if (u.role === 'admin' && onDevice) {
      result.push({ user: u, escalation: 2 })
    }
    // Tier 3: ALL admins, critical only (even if not on this device)
    if (u.role === 'admin' && !onDevice && severity === 'critical') {
      result.push({ user: u, escalation: 3 })
    }
  }

  return result
}

// ─── Main handler ─────────────────────────────────────────────────────────────

serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  let row: ActivityLogRow
  try {
    row = await req.json()
  } catch {
    return new Response('Bad request', { status: 400 })
  }

  console.log('Received activity_log row id:', row.id, 'action:', row.action)

  const parsed = parseAlarmRow(row)
  if (!parsed) {
    console.log('Not a triggered alarm row — ignoring')
    return new Response('ok', { status: 200 })
  }

  const { alarmId, alarmMessage } = parsed
  const severity = getAlarmSeverity(alarmId)
  const device = row.device

  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

  // Look up site name for friendlier messages
  const { data: deviceRow } = await sb
    .from('device_management')
    .select('site_name')
    .eq('device_name', device)
    .maybeSingle()
  const siteName = deviceRow?.site_name ?? null

  const recipients = await getRecipients(sb, device, severity)
  console.log(`Recipients for ${device}/${alarmId} (${severity}):`, recipients.length)

  for (const { user, escalation } of recipients) {
    const phone = normalizePhone(user.phone!)
    if (!phone) {
      console.warn(`Skipping user ${user.user_id} — unparseable phone: ${user.phone}`)
      continue
    }

    // Cooldown check
    const onCooldown = await isOnCooldown(sb, device, alarmId, phone, 'triggered')
    if (onCooldown) {
      console.log(`Cooldown active for ${phone} / ${alarmId} — skipping`)
      await writeLog(sb, device, alarmId, phone, escalation, 'triggered', 'skipped')
      continue
    }

    const message = buildMessage({
      alarmId,
      alarmMessage,
      device,
      siteName,
    })

    const ok = await sendFonnte(phone, message)
    await writeLog(sb, device, alarmId, phone, escalation, 'triggered', ok ? 'sent' : 'failed')
    console.log(`Sent to ${phone} (escalation=${escalation}, status=${ok ? 'sent' : 'failed'})`)
  }

  return new Response(JSON.stringify({ ok: true, recipients: recipients.length }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
})
