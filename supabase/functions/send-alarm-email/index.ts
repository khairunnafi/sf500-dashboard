import { createClient } from 'jsr:@supabase/supabase-js@2';

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')!;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ALARM_DISPATCH_SECRET = Deno.env.get('ALARM_DISPATCH_SECRET')!;
const FROM_EMAIL = 'support@redtoneiot.com';
const DASHBOARD_URL = 'https://iot.redtone.com/sf500/';

interface ActivityLogRow {
  device: string;
  category: string;
  action: string;
  detail: { alarmId?: string; sensorName?: string } | null;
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
};

const ALARM_ACTIONS: Record<string, string> = {
  device_offline: 'Check the device\'s power and WiFi connection at the site.',
  ec_sensor_missing: 'Check the EC sensor\'s wiring and Modbus connector.',
  wl_sensor_missing: 'Check the water level sensor\'s wiring and Modbus connector.',
  ec_low: 'Check the dosing pump and nutrient stock levels.',
  ec_high: 'Check for a stuck dosing valve, or reduce the dosing concentration.',
  wl_low: 'Check the water supply and refill the tank.',
  wl_high: 'Please monitor closely.',
  auto_dosing_alarm: 'Check the dosing pump and EC probe, then re-enable auto-dosing from the dashboard.',
  ec_sensor_glitching: 'Frequent bad EC reads detected — inspect the probe wiring and RS485 connection for interference or a loose connector.',
};

const ALARM_TYPES: Record<string, string> = {
  device_offline: 'Device',
  ec_sensor_missing: 'EC',
  wl_sensor_missing: 'Water Level',
  ec_low: 'EC',
  ec_high: 'EC',
  wl_low: 'Water Level',
  wl_high: 'Water Level',
  auto_dosing_alarm: 'Auto-Dosing',
  ec_sensor_glitching: 'EC',
};

function buildAlertDetail(alarmId: string, action: string, label: string): string {
  const messageText = action.replace(/^Alarm triggered:\s*/, '');
  const match = messageText.match(/^.+? · ([\d.]+)\s*(\S+)\s*\((min|max)\s+([\d.]+)/);

  if (match) {
    const [, value, unit, kind, threshold] = match;
    const kindLabel = kind === 'min' ? 'Min' : 'Max';
    return `${label} ${value} ${unit} (${kindLabel}: ${threshold} ${unit})`;
  }

  return messageText.replace(' · ', ': ') || label;
}

async function sendEmail(bcc: string[], subject: string, text: string) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: `SF-500 Alerts <${FROM_EMAIL}>`, to: [FROM_EMAIL], bcc, subject, text }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Resend error: ${err}`);
  }
  return res.json();
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  const providedSecret = req.headers.get('X-Alarm-Secret');
  if (!providedSecret || providedSecret !== ALARM_DISPATCH_SECRET) {
    return new Response('Unauthorized', { status: 401 });
  }

  try {
    const row: ActivityLogRow = await req.json();
    const { device, action, detail } = row;

    if (!device || !action) {
      return new Response(JSON.stringify({ error: 'Missing device or action' }), { status: 400 });
    }

    if (!action.startsWith('Alarm triggered:')) {
      return new Response(JSON.stringify({ ok: true, skipped: 'not a triggered alarm' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const alarmId = detail?.alarmId ?? 'unknown';
    const sensorName = detail?.sensorName;

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

    const { data: deviceRow } = await supabase
      .from('device_management')
      .select('site_name')
      .eq('device', device)
      .maybeSingle();

    const siteLabel = deviceRow?.site_name || device;
    const baseAlarmLabel = ALARM_LABELS[alarmId] ?? alarmId;
    const alarmLabel = sensorName ? `${baseAlarmLabel} (${sensorName})` : baseAlarmLabel;

    const { data: subRows } = await supabase
      .from('device_alert_subscriptions')
      .select('user_id')
      .eq('device', device);

    const subscribedUserIds = new Set((subRows ?? []).map((r: { user_id: string }) => r.user_id));

    if (subscribedUserIds.size === 0) {
      return new Response(JSON.stringify({ ok: true, skipped: 'no devices subscribed' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { data: staffRows } = await supabase
      .from('user_profiles')
      .select('user_id, email')
      .in('role', ['admin', 'technical'])
      .eq('email_alerts_enabled', true)
      .contains('device', JSON.stringify([device]));

    const recipients = (staffRows ?? [])
      .filter((r: { user_id: string; email: string | null }) => subscribedUserIds.has(r.user_id))
      .map((r: { email: string | null }) => r.email)
      .filter((e): e is string => Boolean(e));

    if (recipients.length === 0) {
      return new Response(JSON.stringify({ ok: true, skipped: 'no recipients' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const subject = `${siteLabel} - ${alarmLabel}`;
    const baseTypeLabel = ALARM_TYPES[alarmId] ?? baseAlarmLabel;
    const typeLabel = sensorName ? `${baseTypeLabel} (${sensorName})` : baseTypeLabel;
    const alertDetail = buildAlertDetail(alarmId, action, alarmLabel);
    const recommendedAction = ALARM_ACTIONS[alarmId] ?? '';

    const text = [
      'This is an automated notification.',
      '',
      `Site: ${siteLabel}`,
      `Type: ${typeLabel}`,
      `Alerts: ${alertDetail}`,
      `Action: ${recommendedAction}`,
      '',
      `Please visit the dashboard for more details: ${DASHBOARD_URL}`,
      '',
      'Thank you.',
    ].join('\n');

    await sendEmail(recipients, subject, text);

    return new Response(JSON.stringify({ ok: true, recipients: recipients.length }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('send-alarm-email error:', err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
