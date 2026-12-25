import { q } from './db.js';

export type NotifyChannel = 'sms' | 'whatsapp' | 'push' | 'email';

export type NotifyMeta = {
  templateId?: string;
  templateName?: string;
  variables?: Record<string, string>;
  data?: Record<string, any>;
};

export type DispatchResult = {
  status: 'logged' | 'sent' | 'failed';
  provider: string | null;
  providerMsgId?: string | null;
  error?: string | null;
};

type FetchLike = typeof fetch;
let fetchImpl: FetchLike = globalThis.fetch.bind(globalThis);

export function setMessagingFetchForTest(fn: FetchLike | null) {
  fetchImpl = fn ?? globalThis.fetch.bind(globalThis);
}

function normIndianE164(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return digits;
}

async function sendMsg91Sms(to: string, body: string, meta?: NotifyMeta): Promise<DispatchResult> {
  const authKey = (process.env.MSG91_AUTH_KEY || '').trim();
  if (!authKey) return { status: 'logged', provider: null };

  const mobile = normIndianE164(to);
  if (!mobile) return { status: 'failed', provider: 'msg91', error: 'Missing recipient phone number' };

  const flowId = meta?.templateId || (process.env.MSG91_FLOW_ID || '').trim();
  if (!flowId) return { status: 'failed', provider: 'msg91', error: 'Missing MSG91_FLOW_ID / templateId' };

  const recipient: Record<string, string> = {
    mobiles: mobile,
    message: body,
    ...(meta?.variables || {}),
  };

  const res = await fetchImpl('https://control.msg91.com/api/v5/flow/', {
    method: 'POST',
    headers: {
      authkey: authKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      template_id: flowId,
      sender: (process.env.MSG91_SENDER_ID || 'DRSOLR').trim(),
      short_url: '0',
      recipients: [recipient],
    }),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok || data?.type === 'error') {
    return { status: 'failed', provider: 'msg91', error: data?.message || `MSG91 HTTP ${res.status}` };
  }
  return { status: 'sent', provider: 'msg91', providerMsgId: data?.request_id || data?.message || null };
}

async function sendWhatsApp(to: string, title: string, body: string, meta?: NotifyMeta): Promise<DispatchResult> {
  const provider = (process.env.WHATSAPP_PROVIDER || '').trim().toLowerCase();
  const metaToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const metaPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const interaktKey = (process.env.INTERAKT_API_KEY || '').trim();

  const resolved = provider || (metaToken && metaPhoneId ? 'meta' : interaktKey ? 'interakt' : '');
  if (!resolved) return { status: 'logged', provider: null };

  const mobile = normIndianE164(to);
  if (!mobile) return { status: 'failed', provider: resolved, error: 'Missing recipient phone number' };

  if (resolved === 'meta') {
    if (!metaToken || !metaPhoneId) return { status: 'failed', provider: 'meta', error: 'Missing WhatsApp Meta credentials' };
    const payload = meta?.templateName
      ? {
          messaging_product: 'whatsapp',
          to: mobile,
          type: 'template',
          template: {
            name: meta.templateName,
            language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' },
            components: meta.variables
              ? [{ type: 'body', parameters: Object.values(meta.variables).map((text) => ({ type: 'text', text })) }]
              : undefined,
          },
        }
      : {
          messaging_product: 'whatsapp',
          to: mobile,
          type: 'text',
          text: { body: `${title}\n${body}` },
        };

    const res = await fetchImpl(`https://graph.facebook.com/v21.0/${encodeURIComponent(metaPhoneId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${metaToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      return { status: 'failed', provider: 'meta', error: data?.error?.message || `Meta WA HTTP ${res.status}` };
    }
    return { status: 'sent', provider: 'meta', providerMsgId: data?.messages?.[0]?.id || null };
  }

  if (resolved === 'interakt') {
    if (!interaktKey) return { status: 'failed', provider: 'interakt', error: 'Missing INTERAKT_API_KEY' };
    const tenDigit = mobile.slice(-10);
    const bodyValues = meta?.variables ? Object.values(meta.variables) : [title, body];
    const res = await fetchImpl('https://api.interakt.ai/v1/public/message/', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${interaktKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        countryCode: '+91',
        phoneNumber: tenDigit,
        type: 'Template',
        template: {
          name: meta?.templateName || process.env.INTERAKT_DEFAULT_TEMPLATE || 'dr_solar_update',
          languageCode: 'en',
          bodyValues,
        },
      }),
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok || data?.result === false) {
      return { status: 'failed', provider: 'interakt', error: data?.message || `Interakt HTTP ${res.status}` };
    }
    return { status: 'sent', provider: 'interakt', providerMsgId: data?.id || null };
  }

  return { status: 'logged', provider: null };
}

async function sendResendEmail(to: string, title: string, body: string): Promise<DispatchResult> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) return { status: 'logged', provider: null };
  if (!to || !/^\S+@\S+\.\S+$/.test(to)) {
    return { status: 'failed', provider: 'resend', error: 'Recipient has no valid email address' };
  }
  const from = (process.env.EMAIL_FROM || 'Dr Solar <noreply@drsolar.in>').trim();
  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: title,
      text: body,
    }),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    return { status: 'failed', provider: 'resend', error: data?.message || `Resend HTTP ${res.status}` };
  }
  return { status: 'sent', provider: 'resend', providerMsgId: data?.id || null };
}

async function sendExpoPush(userId: number | null, title: string, body: string, meta?: NotifyMeta): Promise<DispatchResult> {
  if (!userId) return { status: 'logged', provider: null };
  const rows = await q<{ token: string }>(
    `SELECT token FROM device_tokens WHERE user_id=$1 AND active AND (token LIKE 'ExponentPushToken[%' OR token LIKE 'ExpoPushToken[%')`,
    [userId],
  );
  if (!rows.length) return { status: 'logged', provider: null };

  const accessToken = (process.env.EXPO_ACCESS_TOKEN || '').trim();
  const messages = rows.map((r) => ({
    to: r.token,
    sound: 'default',
    priority: 'high', // wakes a sleeping phone
    channelId: 'default',
    title,
    body,
    data: meta?.data || {},
  }));

  const res = await fetchImpl('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(messages),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    return { status: 'failed', provider: 'expo', error: data?.errors?.[0]?.message || `Expo Push HTTP ${res.status}` };
  }

  const tickets: any[] = Array.isArray(data?.data) ? data.data : [];
  let sentCount = 0;
  let firstTicketId: string | null = null;
  let lastError: string | null = null;

  for (let i = 0; i < tickets.length; i++) {
    const t = tickets[i];
    if (t?.status === 'ok') {
      sentCount++;
      if (!firstTicketId && t.id) firstTicketId = String(t.id);
    } else if (t?.status === 'error') {
      lastError = t.message || t.details?.error || 'Push delivery failed';
      if (t.details?.error === 'DeviceNotRegistered' && rows[i]?.token) {
        await q(`UPDATE device_tokens SET active=false, updated_at=now() WHERE token=$1`, [rows[i].token]);
      }
    }
  }

  if (sentCount > 0) return { status: 'sent', provider: 'expo', providerMsgId: firstTicketId };
  return { status: 'failed', provider: 'expo', error: lastError || 'No push tickets accepted' };
}

/** Dispatches a single notification channel to its configured live provider without ever throwing. */
export async function dispatchChannel(
  channel: NotifyChannel,
  opts: { userId: number | null; recipient: string; title: string; body: string; meta?: NotifyMeta },
): Promise<DispatchResult> {
  try {
    if (channel === 'sms') return await sendMsg91Sms(opts.recipient, opts.body, opts.meta);
    if (channel === 'whatsapp') return await sendWhatsApp(opts.recipient, opts.title, opts.body, opts.meta);
    if (channel === 'email') return await sendResendEmail(opts.recipient, opts.title, opts.body);
    if (channel === 'push') return await sendExpoPush(opts.userId, opts.title, opts.body, opts.meta);
    return { status: 'logged', provider: null };
  } catch (err: any) {
    return { status: 'failed', provider: channel, error: err?.message || 'Dispatch error' };
  }
}
