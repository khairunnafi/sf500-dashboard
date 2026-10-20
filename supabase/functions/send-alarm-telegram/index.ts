import { createClient } from 'jsr:@supabase/supabase-js@2';

const TELEGRAM_BOT_TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN')!;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ALARM_DISPATCH_SECRET = Deno.env.get('ALARM_DISPATCH_SECRET')!;

interface ActivityLogRow {
  device: string;
  category: string;
  action: string;
  detail: { alarmId?: string; sensorName?: string; dueDate?: string } | null;
}

const ALARM_LABELS: Record<string, string> = {
  device_offline: 'Device Offline',
  ec_sensor_missing: 'EC Sensor Missing',
  wl_sensor_missing: 'Water Level Sensor Missing',
  ec_low: 'EC Low',
  ec_high: 'EC High',
  wl_low: 'Water Level Low',
  wl_high: 'Water Level High',
  auto_dosing_alarm: 'Auto-Dosing Alarm',
  ec_sensor_glitching: 'EC Sensor Glitching',
  calibration_due: 'Maintenance Due',
  warranty_expiring: 'Warranty Expired',
  calibration_upcoming: 'Maintenance Due Soon',
  warranty_upcoming: 'Warranty Ending Soon',
};

// "Type" line in the Telegram template — coarser than ALARM_LABELS, groups
// the two sensor-missing alarms with their metric rather than under a
// generic "sensor" bucket, since a missing EC sensor and low EC read the
// same to the grower (check the EC probe).
const ALARM_CATEGORIES: Record<string, string> = {
  device_offline: 'Connectivity',
  ec_sensor_missing: 'EC',
  wl_sensor_missing: 'Water Level',
  ec_low: 'EC',
  ec_high: 'EC',
  wl_low: 'Water Level',
  wl_high: 'Water Level',
  auto_dosing_alarm: 'Dosing',
  ec_sensor_glitching: 'EC',
};

// Same recommended-action copy as send-alarm-email's ALARM_ACTIONS —
// duplicated rather than shared since the two functions deploy
// independently and don't share a module.
const ALARM_ACTIONS: Record<string, string> = {
  device_offline: 'Check the device\'s power and WiFi connection at the site.',
  ec_sensor_missing: 'Check the EC sensor\'s wiring and Modbus connector.',
  wl_sensor_missing: 'Check the water level sensor\'s wiring and Modbus connector.',
  ec_low: 'Check the dosing pump and nutrient stock levels.',
  ec_high: 'Check for a stuck dosing valve, or reduce the dosing concentration.',
  wl_low: 'Check the water supply and refill the tank.',
  wl_high: 'Please monitor closely.',
  auto_dosing_alarm: 'Check the dosing pump and EC probe, then re-enable auto-dosing from the dashboard.',
  ec_sensor_glitching: 'Inspect the EC probe wiring and RS485 connection for interference or a loose connector.',
  calibration_due: 'Perform the due cleaning/calibration and mark it done from the Maintenance page.',
  warranty_expiring: 'Renew or update the warranty record from the Maintenance page.',
  calibration_upcoming: 'Plan the cleaning/calibration and mark it done from the Maintenance page.',
  warranty_upcoming: 'Renew or update the warranty record from the Maintenance page.',
};

// Same icon-per-type language the dashboard's own alarm cards already use
// (use-alarms.ts buildNotificationTitle) — reused here so the Telegram
// message reads as the same alarm, not a re-skinned one.
const ALARM_ICONS: Record<string, string> = {
  device_offline: '🔌',
  ec_sensor_missing: '⚠️',
  wl_sensor_missing: '⚠️',
  ec_low: '🔻',
  ec_high: '🔺',
  wl_low: '🚨',
  wl_high: '🌊',
  auto_dosing_alarm: '🛑',
  ec_sensor_glitching: '🔧',
};

// parse_mode: 'HTML' only requires escaping these three — far less to get
// wrong than MarkdownV2, which would need every ".", "-", "(", ")" in
// site names and action copy escaped too.
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Maintenance rows use a "Maintenance due:" prefix instead of "Alarm
// triggered:" — strip the one that matches the row's actual category
// (reliable) rather than pattern-matching both against the action text.
function stripActionPrefix(action: string, isMaintenance: boolean): string {
  return isMaintenance
    ? action.replace(/^Maintenance due:\s*/, '')
    : action.replace(/^Alarm triggered:\s*/, '');
}

// DD/MM/YY, matching Malaysian date convention.
function formatDueDate(dueDate?: string): string {
  if (!dueDate) return '';
  const d = new Date(dueDate + 'T00:00:00');
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
}

// Turns the raw logged message ("EC low · 0.02 mS/cm (min 0.5)") into the
// "Alerts:" line's plain-language summary ("EC is low, EC = 0.02 mS/cm").
// Threshold alarms (ec_low/ec_high/wl_low/wl_high) all log in the same
// "<label> · <value> <unit> (min|max <threshold>)" shape (use-alarms.ts),
// so one regex covers all four; anything else just gets its existing
// separators swapped for commas.
function buildAlertsLine(alarmId: string, action: string, isMaintenance: boolean, sensorName?: string, dueDate?: string): string {
  const messageText = stripActionPrefix(action, isMaintenance);
  const match = messageText.match(/^.+? · ([\d.]+)\s*(\S+)\s*\((min|max)\s+([\d.]+)/);

  if (match) {
    const [, value, unit, kind] = match;
    const defaultSubject = alarmId === 'wl_low' || alarmId === 'wl_high' ? 'Water level' : 'EC';
    const subject = sensorName ?? defaultSubject;
    return `${subject} is ${kind === 'min' ? 'low' : 'high'}, ${subject} = ${value} ${unit}`;
  }

  const base = messageText.replace(' · ', ', ').replace(' — ', ', ');
  return dueDate ? `${base}. Due: ${formatDueDate(dueDate)}` : base;
}

// deno-lint-ignore no-explicit-any
async function tg(method: string, body: Record<string, unknown>): Promise<any> {
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

// verify_jwt is deliberately OFF — this is called from the
// dispatch_alarm_notification Postgres trigger, not a signed-in dashboard
// user. Auth is the X-Alarm-Secret header, the same Vault-backed shared
// secret send-alarm-email already uses (see docs/server-side-alarm-detection.md).
//
// Monitoring-only channel by design: no Acknowledge button, no callback
// handling. See docs/telegram-alarms.md "Ack flow" for why that complexity
// was deliberately removed.
Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const providedSecret = req.headers.get('X-Alarm-Secret');
  if (!providedSecret || providedSecret !== ALARM_DISPATCH_SECRET) {
    return new Response('Unauthorized', { status: 401 });
  }

  try {
    const row: ActivityLogRow = await req.json();
    const { device, category: rowCategory, action, detail } = row;
    const isMaintenance = rowCategory === 'maintenance';

    // Both trigger functions (dispatch_alarm_notification,
    // dispatch_maintenance_notification) already gate on category before
    // ever calling this function, so branching on the same structured field
    // here is reliable — unlike matching the action text, which would
    // silently stop working if either trigger's action-text copy changes.
    if (!device || !action || (rowCategory !== 'alarm' && rowCategory !== 'maintenance')) {
      return new Response(JSON.stringify({ ok: true, skipped: 'not a triggered alarm' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const alarmId = detail?.alarmId ?? 'unknown';
    const alarmLabel = ALARM_LABELS[alarmId] ?? alarmId;
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

    const { data: deviceRow } = await supabase
      .from('device_management')
      .select('site_name')
      .eq('device', device)
      .maybeSingle();
    const siteLabel = deviceRow?.site_name || device;

    // Recipients = users with alerts enabled for *this* device
    // (device_alert_subscriptions — a single, channel-agnostic per-device
    // flag, not Telegram-specific; see docs/telegram-alarms.md "Alert
    // scoping"). Two-step lookup instead of a PostgREST embed since
    // device_alert_subscriptions.user_id references auth.users, not
    // user_profiles directly.
    const { data: subRows } = await supabase
      .from('device_alert_subscriptions')
      .select('user_id')
      .eq('device', device);

    const userIds = (subRows ?? []).map((r: { user_id: string }) => r.user_id);

    if (userIds.length === 0) {
      return new Response(JSON.stringify({ ok: true, skipped: 'no subscribers' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { data: recipientRows } = await supabase
      .from('user_profiles')
      .select('telegram_chat_id')
      .in('user_id', userIds)
      .not('telegram_chat_id', 'is', null);

    const chatIds = (recipientRows ?? [])
      .map((r: { telegram_chat_id: number | null }) => r.telegram_chat_id)
      .filter((v): v is number => typeof v === 'number');

    if (chatIds.length === 0) {
      return new Response(JSON.stringify({ ok: true, skipped: 'no linked subscribers' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const sensorName = detail?.sensorName;
    const dueDate = detail?.dueDate;
    const baseCategory = ALARM_CATEGORIES[alarmId] ?? alarmLabel;
    const typeLine = isMaintenance ? 'Maintenance' : (sensorName ? `${baseCategory} (${sensorName})` : baseCategory);
    const alertsLine = buildAlertsLine(alarmId, action, isMaintenance, sensorName, dueDate);
    const recommendedAction = ALARM_ACTIONS[alarmId] ?? 'Check the dashboard for details.';
    const icon = isMaintenance ? '' : (ALARM_ICONS[alarmId] ?? '🚨');
    const iconPrefix = icon ? `${icon} ` : '';
    const text = `${iconPrefix}<b>Site:</b> ${escapeHtml(siteLabel)}\n<b>Type:</b> ${escapeHtml(typeLine)}\n<b>Alerts:</b> ${escapeHtml(alertsLine)}\n<b>Action:</b> ${escapeHtml(recommendedAction)}`;

    let sent = 0;
    for (const chatId of chatIds) {
      // deno-lint-ignore no-explicit-any
      const res: any = await tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' });
      if (res.ok) {
        sent++;
      } else if (res.error_code === 403) {
        // User blocked the bot — unlink so the admin UI's linked-status badge
        // reflects reality instead of showing a stale, non-functional link.
        await supabase.from('user_profiles').update({ telegram_chat_id: null }).eq('telegram_chat_id', chatId);
      }
    }

    return new Response(JSON.stringify({ ok: true, sent }), { headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    console.error('send-alarm-telegram error:', err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
