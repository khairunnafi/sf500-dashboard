import { createClient } from 'jsr:@supabase/supabase-js@2';

const TELEGRAM_BOT_TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN')!;
const TELEGRAM_WEBHOOK_SECRET = Deno.env.get('TELEGRAM_WEBHOOK_SECRET')!;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const TG_API = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}`;

// deno-lint-ignore no-explicit-any
async function tg(method: string, body: Record<string, unknown>): Promise<any> {
  const res = await fetch(`${TG_API}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

// This channel is monitoring-only (no Acknowledge button, no callback_query
// handling — removed by design, see docs/telegram-alarms.md "Ack flow").
// The only thing this webhook still does is the /start <token> linking flow.
// deno-lint-ignore no-explicit-any
async function handleStart(supabase: any, message: any) {
  const chatId = message.chat.id;
  const token = (message.text as string).trim().split(/\s+/)[1];

  if (!token) {
    await tg('sendMessage', {
      chat_id: chatId,
      text: 'Open the "Link Telegram" button on your SF500 dashboard profile to get a personal link.',
    });
    return;
  }

  const { data: tokenRow } = await supabase
    .from('telegram_link_tokens')
    .select('user_id, expires_at')
    .eq('token', token)
    .maybeSingle();

  if (!tokenRow || new Date(tokenRow.expires_at) < new Date()) {
    await supabase.from('telegram_link_tokens').delete().eq('token', token);
    await tg('sendMessage', {
      chat_id: chatId,
      text: 'That link has expired. Please generate a new one from your dashboard profile.',
    });
    return;
  }

  // telegram_chat_id is unique on user_profiles — if this Telegram account
  // is already linked to a different user, this update fails and we tell
  // them why instead of silently doing nothing.
  const { error } = await supabase
    .from('user_profiles')
    .update({ telegram_chat_id: chatId })
    .eq('user_id', tokenRow.user_id);

  await supabase.from('telegram_link_tokens').delete().eq('token', token);

  if (error) {
    await tg('sendMessage', {
      chat_id: chatId,
      text: 'This Telegram account is already linked to a different SF500 user. Contact an admin if this seems wrong.',
    });
    return;
  }

  await tg('sendMessage', {
    chat_id: chatId,
    text: "✅ Telegram linked! You'll get alerts here for any device you've turned on notifications for from the dashboard header's Device list.",
  });
}

// verify_jwt is deliberately OFF — Telegram's webhook calls carry no
// Supabase session. Auth is the X-Telegram-Bot-Api-Secret-Token header
// instead, checked against the secret_token passed to setWebhook.
Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const provided = req.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if (!provided || provided !== TELEGRAM_WEBHOOK_SECRET) {
    return new Response('Unauthorized', { status: 401 });
  }

  const update = await req.json();

  try {
    if (typeof update.message?.text === 'string' && update.message.text.startsWith('/start')) {
      const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
      await handleStart(supabase, update.message);
    }
  } catch (err) {
    console.error('telegram-webhook error:', err);
  }

  // Telegram only needs a prompt 200 — errors above are logged, not surfaced
  // back to Telegram (which would otherwise just retry the same update).
  return new Response('ok', { status: 200 });
});
