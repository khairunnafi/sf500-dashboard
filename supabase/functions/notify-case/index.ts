import { createClient } from 'jsr:@supabase/supabase-js@2';

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')!;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const FROM_EMAIL = 'support@redtoneiot.com';

// iot.redtone.com, not redtoneiot.com — the latter is stuck in a known
// Cloudflare redirect loop (unresolved), so a "View Case" link built from it
// would send recipients into a dead end. send-alarm-email's DASHBOARD_URL
// already uses the working domain; matching that here.
const DASHBOARD_URL = 'https://iot.redtone.com/sf500/helpdesk';
const LOGO_URL = 'https://iot.redtone.com/sf500/redtone-logo.png';

interface NotifyPayload {
  case_id: string;
  event: 'created' | 'status_changed' | 'assigned';
}

// This function is invoked from the browser (supabase.functions.invoke in
// Helpdesk.tsx), unlike send-alarm-email/send-alarm-telegram which are only
// ever called server-side from a Postgres trigger — so it needs an actual
// CORS response, including to the preflight OPTIONS request the browser
// sends before the real POST. Without this, every call fails at the
// preflight stage with 405 and supabase-js silently swallows it as a
// rejected promise (Helpdesk.tsx calls .catch(() => {})), so no email ever
// went out even though the client-side code looked correct.
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const priorityColor: Record<string, string> = {
  low: '#6b7280', medium: '#3b82f6', high: '#f59e0b', urgent: '#ef4444',
};
const statusColor: Record<string, string> = {
  open: '#3b82f6', in_progress: '#f59e0b', resolved: '#10B981', closed: '#6b7280',
};

// case title/description are end-user input (submitted via the public case
// form), so they're escaped before landing in outbound HTML email — this
// wasn't done in the original template.
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function pill(text: string, color: string): string {
  return `<span style="display:inline-block; background-color:${color}; color:#FFFFFF; font-family:Arial,Helvetica,sans-serif; font-size:11px; font-weight:700; padding:3px 10px; border-radius:100px; text-transform:capitalize;">${text}</span>`;
}

function renderCaseEmail(opts: {
  eyebrow: string;
  caseNumber: string;
  title: string;
  priority: string;
  status: string;
  description?: string;
}): string {
  const { eyebrow, caseNumber, title, priority, status, description } = opts;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${eyebrow}</title>
</head>
<body style="margin:0; padding:0; background-color:#FAFAFA;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#FAFAFA; padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px; width:100%; background-color:#FFFFFF; border-radius:12px; overflow:hidden; border:1px solid #E5E5E5;">
          <tr>
            <td style="background-color:#10B981; height:4px; line-height:4px; font-size:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:28px 32px 20px 32px;">
              <img src="${LOGO_URL}" alt="REDtone" width="110" style="display:block; border:0;">
            </td>
          </tr>
          <tr>
            <td style="padding:0 32px;">
              <p style="margin:0 0 4px 0; font-family:Arial,Helvetica,sans-serif; font-size:13px; font-weight:700; color:#10B981;">${eyebrow}</p>
              <h1 style="margin:0 0 20px 0; font-family:Arial,Helvetica,sans-serif; font-size:22px; font-weight:700; color:#212224; line-height:1.3;">${title}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:0 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#FAFAFA; border-radius:8px; border:1px solid #EEEEEE;">
                <tr>
                  <td style="padding:16px 20px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="padding:4px 0; font-family:Arial,Helvetica,sans-serif; font-size:13px; color:#767676; width:90px;">Case</td>
                        <td style="padding:4px 0; font-family:'Courier New',monospace; font-size:13px; color:#212224;">${caseNumber}</td>
                      </tr>
                      <tr>
                        <td style="padding:4px 0; font-family:Arial,Helvetica,sans-serif; font-size:13px; color:#767676;">Priority</td>
                        <td style="padding:4px 0;">${pill(priority, priorityColor[priority] ?? '#6b7280')}</td>
                      </tr>
                      <tr>
                        <td style="padding:4px 0; font-family:Arial,Helvetica,sans-serif; font-size:13px; color:#767676;">Status</td>
                        <td style="padding:4px 0;">${pill(status.replace('_', ' '), statusColor[status] ?? '#6b7280')}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>${description ? `
          <tr>
            <td style="padding:20px 32px 0 32px;">
              <p style="margin:0 0 6px 0; font-family:Arial,Helvetica,sans-serif; font-size:12px; font-weight:700; color:#767676;">Description</p>
              <p style="margin:0; font-family:Arial,Helvetica,sans-serif; font-size:14px; line-height:1.6; color:#3A3A3A;">${description}</p>
            </td>
          </tr>` : ''}
          <tr>
            <td style="padding:28px 32px 8px 32px;">
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="background-color:#10B981; border-radius:8px;">
                    <a href="${DASHBOARD_URL}" style="display:inline-block; padding:11px 24px; font-family:Arial,Helvetica,sans-serif; font-size:14px; font-weight:700; color:#FFFFFF; text-decoration:none;">View Case</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 28px 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #EEEEEE;">
                <tr>
                  <td style="padding-top:20px; font-family:Arial,Helvetica,sans-serif; font-size:12px; color:#9A9A9A; line-height:1.6;">
                    This is an automated message from REDtone IoT Support.<br>
                    Questions? Reply to this email or contact support@redtoneiot.com.
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function sendEmail(to: string[], subject: string, html: string) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: `REDtone IoT Support <${FROM_EMAIL}>`, to, subject, html }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Resend error: ${err}`);
  }
  return res.json();
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  }

  try {
    const payload: NotifyPayload = await req.json();
    const { case_id, event } = payload;

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

    const { data: caseRow, error: caseErr } = await supabase
      .from('cases')
      .select('*')
      .eq('id', case_id)
      .single();

    if (caseErr || !caseRow) {
      console.error('notify-case: case lookup failed', { case_id, caseErr });
      return new Response(JSON.stringify({ error: 'Case not found', detail: caseErr?.message }), { status: 404, headers: corsHeaders });
    }

    // cases.created_by/assigned_to and user_profiles.user_id are sibling FKs
    // that both point to auth.users — there's no direct FK between cases and
    // user_profiles, so PostgREST can't auto-embed it (this is the same
    // reason send-alarm-telegram does a two-step lookup for
    // device_alert_subscriptions instead of an embed). Fetch both profiles
    // in one query instead.
    const profileIds = [caseRow.created_by, caseRow.assigned_to].filter(Boolean);
    const { data: profileRows } = await supabase
      .from('user_profiles')
      .select('user_id, name, email, email_alerts_enabled')
      .in('user_id', profileIds);

    const profileById = new Map((profileRows ?? []).map((p) => [p.user_id, p]));
    const creator = profileById.get(caseRow.created_by);
    const assignee = caseRow.assigned_to ? profileById.get(caseRow.assigned_to) : undefined;

    // Staff broadcast (created/status_changed) respects email_alerts_enabled —
    // same spirit as sensor alarms: being alerted about something that isn't
    // your own case. The case creator's own emails about their own case are
    // NOT gated by this flag (see toUser below) since that's confirming their
    // own action, not an alert they can opt out of.
    const { data: staffRows } = await supabase
      .from('user_profiles')
      .select('email')
      .in('role', ['admin', 'technical'])
      .eq('email_alerts_enabled', true);

    const staffEmails = (staffRows ?? []).map((r: { email: string }) => r.email).filter(Boolean);
    const creatorEmail = creator?.email;

    const title = escapeHtml(caseRow.title);
    let subject = '';
    let html = '';
    let toUser: string[] = [];
    let toStaff: string[] = [];

    if (event === 'created') {
      subject = `[${caseRow.case_number}] New support case: ${caseRow.title}`;
      html = renderCaseEmail({
        eyebrow: 'New Support Case',
        caseNumber: caseRow.case_number,
        title,
        priority: caseRow.priority,
        status: caseRow.status,
        description: escapeHtml(caseRow.description),
      });
      toUser = creatorEmail ? [creatorEmail] : [];
      toStaff = staffEmails;
    } else if (event === 'status_changed') {
      subject = `[${caseRow.case_number}] Status updated: ${caseRow.status.replace('_', ' ')}`;
      html = renderCaseEmail({
        eyebrow: 'Case Status Updated',
        caseNumber: caseRow.case_number,
        title,
        priority: caseRow.priority,
        status: caseRow.status,
      });
      toUser = creatorEmail ? [creatorEmail] : [];
      toStaff = staffEmails;
    } else if (event === 'assigned') {
      subject = `[${caseRow.case_number}] Case assigned to you`;
      html = renderCaseEmail({
        eyebrow: 'Case Assigned',
        caseNumber: caseRow.case_number,
        title,
        priority: caseRow.priority,
        status: caseRow.status,
      });
      toUser = (assignee?.email && assignee?.email_alerts_enabled) ? [assignee.email] : [];
      toStaff = [];
    }

    const sends: Promise<unknown>[] = [];
    if (toUser.length > 0) sends.push(sendEmail(toUser, subject, html));
    if (toStaff.length > 0) sends.push(sendEmail(toStaff, `[Staff] ${subject}`, html));
    await Promise.all(sends);

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('notify-case error:', err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
