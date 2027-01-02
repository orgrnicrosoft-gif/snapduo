// Supabase Edge Function: notify-email
// Uses HTTPS (port 443) because Supabase Edge Functions block outbound SMTP ports (25/465/587).
// Supports either:
//   Option A (Gmail, free): Google Apps Script Web App
//     GOOGLE_SCRIPT_WEBHOOK_URL = https://script.google.com/macros/s/....../exec
//     WEBHOOK_SECRET            = (optional) matching secret in google_apps_script.js
//     NOTIFY_EMAIL_TO           = aakashwankhade87@gmail.com
//   Option B (Resend API, free tier):
//     RESEND_API_KEY            = re_...
//     RESEND_FROM               = DuoSnap <onboarding@resend.dev> (or your verified domain)
//     NOTIFY_EMAIL_TO           = aakashwankhade87@gmail.com

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const EVENT_TITLES: Record<string, string> = {
  active: '🟢 Mimi is active on DuoSnap',
  offline: '🔴 Mimi went offline on DuoSnap',
  snap_photo: '📸 Mimi sent you a Photo Snap',
  snap_video: '🎥 Mimi sent you a Video Snap',
  snap_seen: '👀 Mimi saw your Snap',
  story: '✨ Mimi posted a new Story',
  profile_pfp: '🖼️ Mimi changed her profile picture',
  profile_update: '✏️ Mimi updated her profile',
  mood: '💭 Mimi updated her mood',
  location: '📍 Mimi updated her Snap Map pin',
  password: '🔐 Mimi changed her password',
};

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';

    if (!authHeader || !supabaseUrl || !supabaseAnonKey) {
      return jsonResponse(401, { ok: false, error: 'Unauthorized' });
    }

    // Verify caller JWT via Auth REST endpoint (zero external imports)
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: authHeader,
      },
    });
    if (!userRes.ok) {
      return jsonResponse(401, { ok: false, error: 'Invalid session' });
    }
    const user = (await userRes.json()) as { email?: string };
    if ((user.email || '').toLowerCase() !== 'mimi@duosnap.local') {
      return jsonResponse(200, { ok: true, skipped: true, reason: 'not_mimi' });
    }

    const body = (await req.json().catch(() => ({}))) as { event?: string; detail?: string };
    const eventKey = String(body.event || 'activity');
    const detail = body.detail ? String(body.detail).slice(0, 300) : '';
    const subject = EVENT_TITLES[eventKey] || `🔔 DuoSnap update from Mimi (${eventKey})`;
    const timestamp = new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    const text = `${subject}${detail ? `\n\n${detail}` : ''}\n\nTime: ${timestamp} IST`;
    const notifyTo = (Deno.env.get('NOTIFY_EMAIL_TO') || 'aakashwankhade87@gmail.com').trim();

    // Option B: Resend HTTPS API (if RESEND_API_KEY is configured)
    const resendKey = (Deno.env.get('RESEND_API_KEY') || '').trim();
    if (resendKey) {
      const resendFrom = (Deno.env.get('RESEND_FROM') || 'DuoSnap <onboarding@resend.dev>').trim();
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: resendFrom,
          to: [notifyTo],
          subject,
          text,
        }),
      });
      const resendText = await resendRes.text();
      if (!resendRes.ok) {
        console.error('Resend API failed:', resendRes.status, resendText.slice(0, 300));
        return jsonResponse(502, {
          ok: false,
          provider: 'resend',
          error: `Resend error (${resendRes.status})`,
          detail: resendText.slice(0, 200),
        });
      }
      console.log(`Email sent via Resend: ${eventKey} -> ${notifyTo}`);
      return jsonResponse(200, { ok: true, provider: 'resend' });
    }

    // Option A: Google Apps Script HTTPS Webhook (port 443 -> Gmail MailApp)
    const webhookUrl = (Deno.env.get('GOOGLE_SCRIPT_WEBHOOK_URL') || '').trim();
    const webhookSecret = (Deno.env.get('WEBHOOK_SECRET') || '').trim();

    if (!webhookUrl) {
      console.error('Missing GOOGLE_SCRIPT_WEBHOOK_URL (and RESEND_API_KEY) secret');
      return jsonResponse(500, {
        ok: false,
        error: 'Set GOOGLE_SCRIPT_WEBHOOK_URL (or RESEND_API_KEY) in Supabase Edge Function Secrets. SMTP vars are ignored because Edge Functions block SMTP ports.',
      });
    }

    if (!webhookUrl.startsWith('https://script.google.com/macros/s/') || !webhookUrl.includes('/exec')) {
      console.error('Invalid GOOGLE_SCRIPT_WEBHOOK_URL format:', webhookUrl.slice(0, 80));
      return jsonResponse(500, {
        ok: false,
        error: 'GOOGLE_SCRIPT_WEBHOOK_URL must be a deployed Google Apps Script Web App URL ending in /exec',
      });
    }

    const hookRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify({
        secret: webhookSecret,
        to: notifyTo,
        subject,
        text,
      }),
    });

    const hookText = await hookRes.text();
    if (!hookRes.ok) {
      console.error('Google Script HTTP failed:', hookRes.status, hookText.slice(0, 300));
      return jsonResponse(502, {
        ok: false,
        provider: 'google_script',
        error: `Webhook HTTP error (${hookRes.status})`,
        detail: hookText.slice(0, 200),
      });
    }

    // Google Apps Script returns HTTP 200 even on errors or HTML login redirects — validate JSON body!
    let hookJson: { ok?: boolean; error?: string } | null = null;
    try {
      hookJson = JSON.parse(hookText) as { ok?: boolean; error?: string };
    } catch {
      const looksLikeLogin = hookText.toLowerCase().includes('<html') || hookText.toLowerCase().includes('sign in');
      console.error('Google Script returned non-JSON:', hookText.slice(0, 300));
      return jsonResponse(502, {
        ok: false,
        provider: 'google_script',
        error: looksLikeLogin
          ? 'Google Apps Script returned an HTML login page. Redeploy with Execute as: Me and Who has access: Anyone.'
          : 'Google Apps Script returned a non-JSON response.',
        detail: hookText.slice(0, 200),
      });
    }

    if (!hookJson?.ok) {
      console.error('Google Script reported error:', hookText.slice(0, 300));
      return jsonResponse(502, {
        ok: false,
        provider: 'google_script',
        error: hookJson?.error ? `Google Script error: ${hookJson.error}` : 'Google Script did not return { ok: true }',
      });
    }

    console.log(`Email sent via Google Apps Script: ${eventKey} -> ${notifyTo}`);
    return jsonResponse(200, { ok: true, provider: 'google_script' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('notify-email failed:', msg);
    return jsonResponse(500, { ok: false, error: msg });
  }
});
