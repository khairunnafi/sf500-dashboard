import { createClient } from 'jsr:@supabase/supabase-js@2';

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')!;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ALARM_DISPATCH_SECRET = Deno.env.get('ALARM_DISPATCH_SECRET')!;
const FROM_EMAIL = 'support@redtoneiot.com';

interface ActivityLogRow {
  device: string;
  category: string;
  action: string;
  detail: { alarmId?: string } | null;
  created_at: string;
}

async function sendEmail(to: string[], subject: string, html: string) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: `REDtone IoT Alarms <${FROM_EMAIL}>`, to, subject, html }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Resend error: ${err}`);
  }
  return res.json();
}

// verify_jwt is deliberately OFF for this function — it's called from a
// Postgres trigger (dispatch_alarm_notification), not a signed-in dashboard
// user, so there's no Supabase session to verify. Auth is instead the
// X-Alarm-Secret header below, checked against a Vault-stored shared secret
// (never the service_role key — see docs/server-side-alarm-detection.md).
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
    const { device, action, detail, created_at } = row;

    if (!device || !action) {
      return new Response(JSON.stringify({ error: 'Missing device or action' }), { status: 400 });
    }

    const isTriggered = action.startsWith('Alarm triggered:');
    const alarmId = detail?.alarmId ?? 'unknown';

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

    const { data: deviceRow } = await supabase
      .from('device_management')
      .select('site_name')
      .eq('device', device)
      .maybeSingle();

    const title = deviceRow?.site_name ? `${deviceRow.site_name} (${device})` : device;

    const { data: staffRows } = await supabase
      .from('user_profiles')
      .select('email')
      .in('role', ['admin', 'technical']);

    const recipients = (staffRows ?? [])
      .map((r: { email: string | null }) => r.email)
      .filter((e): e is string => Boolean(e));

    if (recipients.length === 0) {
      return new Response(JSON.stringify({ ok: true, skipped: 'no recipients' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const statusLabel = isTriggered ? '🚨 Alarm' : '✅ Resolved';
    const subject = `SF500 ${statusLabel} — ${title}`;
    const messageText = action.replace(/^Alarm (triggered|normalized):\s*/, '');
    const timeStr = new Date(created_at).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur' });

    const html = `
      <div style="font-family: Arial, sans-serif; color: #333; line-height: 1.6;">
        <h2>${statusLabel} — ${title}</h2>
        <p><strong>${isTriggered ? 'Alarm' : 'Resolved'}:</strong> ${messageText}</p>
        <p><strong>Alarm type:</strong> ${alarmId}</p>
        <p><strong>Time:</strong> ${timeStr} (MYT)</p>
      </div>
    `;

    await sendEmail(recipients, subject, html);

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
