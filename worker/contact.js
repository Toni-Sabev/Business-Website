// Contact form → Telegram relay
// Deploy as its own Cloudflare Worker (e.g. "ub-contact").
// Required secrets (Worker → Settings → Variables and Secrets, type "Secret"):
//   TELEGRAM_BOT_TOKEN  — the HTTP API token from @BotFather
//   TELEGRAM_CHAT_ID    — the chat (or group) id that receives submissions

const ALLOWED_ORIGINS = [
  'https://uspeshno-budeshte.org',
  'https://www.uspeshno-budeshte.org',
  'https://toni-sabev.github.io',
];

const LIMITS = { fullname: 120, email: 160, phone: 40, message: 500 };
const ROLES = { student: 'Student', parent: 'Parent', other: 'Other' };
const METHODS = { email: 'Email', phone: 'Phone', whatsapp: 'WhatsApp' };
const GRADES = new Set(['8', '9', '10', '11', '12', 'other']);

const escapeHtml = s =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const clean = (v, max) => String(v ?? '').trim().slice(0, max);

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = ALLOWED_ORIGINS.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept',
      'Vary': 'Origin',
    };
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });

    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return json({ ok: false, error: 'method' }, 405);
    if (!allowed) return json({ ok: false, error: 'origin' }, 403);

    let form;
    try {
      form = await request.formData();
    } catch {
      return json({ ok: false, error: 'bad_request' }, 400);
    }

    // Honeypot: bots fill hidden fields. Pretend success so they don't retry.
    if (clean(form.get('hp_check'), 200)) return json({ ok: true });

    const role = clean(form.get('role'), 20);
    const fullname = clean(form.get('fullname'), LIMITS.fullname);
    const grade = clean(form.get('grade'), 20);
    const email = clean(form.get('email'), LIMITS.email);
    const phone = clean(form.get('phone'), LIMITS.phone);
    const method = clean(form.get('contact_method'), 20);
    const message = clean(form.get('message'), LIMITS.message);
    const consent = form.get('privacy_consent');

    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    if (!ROLES[role] || !fullname || !grade || !emailOk || !consent) {
      return json({ ok: false, error: 'validation' }, 400);
    }

    const lines = [
      '<b>📩 New consultation request</b>',
      '',
      `<b>Role:</b> ${ROLES[role]}`,
      `<b>Name:</b> ${escapeHtml(fullname)}`,
      `<b>Grade:</b> ${escapeHtml(GRADES.has(grade) ? grade : grade + ' (?)')}`,
      `<b>Email:</b> ${escapeHtml(email)}`,
      `<b>Phone:</b> ${phone ? escapeHtml(phone) : '—'}`,
      `<b>Preferred contact:</b> ${METHODS[method] || '—'}`,
      '',
      '<b>Message:</b>',
      message ? escapeHtml(message) : '—',
    ];

    try {
      const tg = await fetch(
        `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: env.TELEGRAM_CHAT_ID,
            text: lines.join('\n'),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          }),
        }
      );
      if (!tg.ok) {
        console.error('Telegram error', tg.status, await tg.text());
        return json({ ok: false, error: 'delivery' }, 502);
      }
    } catch (err) {
      console.error('Telegram fetch failed', err);
      return json({ ok: false, error: 'delivery' }, 502);
    }

    return json({ ok: true });
  },
};
