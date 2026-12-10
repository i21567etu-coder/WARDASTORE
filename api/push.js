// دالة Vercel: إشعارات Web Push بدون أي مكتبات خارجية
import crypto from 'node:crypto';

const REF = 'ybjqdffuvevsazkqolvf';
const SB_URL = `https://${REF}.supabase.co`; // نفس مشروع index.html
// المفتاح بعد إزالة المسافات والأسطر وعلامات التنصيص التي تلتصق عند اللصق
const serviceKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').replace(/[\s"']/g, '');

// هل المفتاح المضاف هو المفتاح الصحيح؟
function keyProblem(key) {
  if (key.startsWith('sb_publishable_')) return 'وضعت المفتاح العام (publishable)، المطلوب المفتاح السري secret';
  if (key.startsWith('sb_secret_')) return null;
  try {
    const p = JSON.parse(Buffer.from(key.split('.')[1], 'base64url'));
    if (p.role !== 'service_role') return `وضعت مفتاح ${p.role}، المطلوب service_role`;
    if (p.ref && p.ref !== REF) return 'مفتاح service_role يخص مشروع Supabase آخر';
    return null;
  } catch (e) { return 'قيمة SUPABASE_SERVICE_ROLE_KEY ليست مفتاحاً صالحاً'; }
}

// سبب مفهوم للخطأ دون كشف أي مفتاح
function reason(e) {
  const m = String(e?.message || e);
  const table = m.match(/permission denied for (?:table|relation) (\w+)/);
  if (table) return `لا توجد صلاحية قراءة للجدول ${table[1]}: نفّذ ملف supabase_grants.sql`;
  if (/^db 401/.test(m)) return 'Supabase رفض المفتاح (401): انسخ مفتاح service_role من جديد';
  if (/PGRST205|42P01/.test(m)) return 'جدول الإشعارات غير موجود: نفّذ supabase_final.sql';
  return m.startsWith('db ') ? m.slice(0, 160) : 'خطأ في الخادم: ' + (e?.name || 'Error');
}
const b64 = b => Buffer.from(b).toString('base64url');
const un = s => Buffer.from(String(s).trim(), 'base64url');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();

// تشفير الرسالة (RFC 8291 / aes128gcm)
export function encrypt(sub, payload) {
  const ua = un(sub.p256dh), auth = un(sub.auth);
  const ecdh = crypto.createECDH('prime256v1');
  const as = ecdh.generateKeys();
  const shared = ecdh.computeSecret(ua);
  const ikm = hmac(hmac(auth, shared), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as, Buffer.from([1])]));
  const salt = crypto.randomBytes(16), prk = hmac(salt, ikm);
  const cek = hmac(prk, 'Content-Encoding: aes128gcm\0\x01').subarray(0, 16);
  const nonce = hmac(prk, 'Content-Encoding: nonce\0\x01').subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  return Buffer.concat([salt, Buffer.from([0, 0, 16, 0, as.length]), as, body]);
}

export function vapid(endpoint) {
  const pub = un(process.env.VAPID_PUBLIC_KEY);
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256',
    x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33, 65)), d: b64(un(process.env.VAPID_PRIVATE_KEY)) } });
  let subject = String(process.env.VAPID_SUBJECT).trim();
  if (!/^(mailto:|https:)/.test(subject)) subject = 'mailto:' + subject;
  const data = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) + '.' +
    b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${data}.${b64(sig)}, k=${b64(pub)}`;
}

async function db(path, options = {}) {
  const key = serviceKey();
  const headers = { apikey: key, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
  const r = await fetch(SB_URL + '/rest/v1/' + path, { ...options, headers });
  if (!r.ok) throw new Error('db ' + r.status + ' ' + await r.text());
  return r.status === 204 ? [] : r.json();
}

async function send(sub, message) {
  const r = await fetch(sub.endpoint, { method: 'POST', body: encrypt(sub, JSON.stringify(message)), headers: {
    Authorization: vapid(sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
    TTL: '86400', Urgency: 'high' } });
  if (r.status === 404 || r.status === 410) await db('wd_push_subs?id=eq.' + sub.id, { method: 'DELETE' });
  else if (!r.ok) console.error('push', r.status, await r.text());
  if (!r.ok) throw new Error('push ' + r.status);
}

const last8 = v => String(v || '').replace(/\D/g, '').slice(-8);

// فحص الإعداد: /api/push?check=1 (يعرض نعم/لا فقط، دون أي قيمة سرية)
async function check() {
  const names = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'SUPABASE_SERVICE_ROLE_KEY'];
  const out = Object.fromEntries(names.map(n => [n, !!process.env[n]]));
  const problem = serviceKey() ? keyProblem(serviceKey()) : 'SUPABASE_SERVICE_ROLE_KEY غير موجود';
  if (problem) out.problem = problem;
  try { const [s] = await db('store_settings?id=eq.1&select=push_enabled'); out.push_enabled = !!s?.push_enabled;
    out.devices = (await db('wd_push_subs?select=id')).length;
    for (const t of ['profiles', 'user_permissions', 'orders', 'products']) await db(t + '?select=*&limit=1');
    out.database = true; } catch (e) { console.error(e); out.database = false; out.problem ||= reason(e); }
  try { vapid('https://example.com'); out.vapid_keys_valid = true; } catch (e) { out.vapid_keys_valid = false; }
  return out;
}

// من يستقبل إشعار الطلب الجديد: المشرف الرئيسي، ومن مُنح الصلاحية
async function staffSubs(order) {
  const [subs, profiles, perms] = await Promise.all([
    db('wd_push_subs?user_id=not.is.null&select=*'),
    db('profiles?active=eq.true&select=id,role'),
    db('user_permissions?granted=eq.true&perm_key=in.(receive_notifications,view_orders)&select=user_id,perm_key'),
  ]);
  const ids = (order.items || []).map(i => i.id || i.product_id).filter(x => /^[\w-]+$/.test(String(x)));
  const owners = ids.length ? (await db(`products?id=in.(${ids.join(',')})&select=owner_id`)).map(p => p.owner_id) : [];
  const has = (u, k) => perms.some(p => p.user_id === u && p.perm_key === k);
  const allowed = new Set(profiles.filter(p => p.role === 'super_admin' ||
    (has(p.id, 'receive_notifications') && has(p.id, 'view_orders') && (p.role === 'store_admin' || owners.includes(p.id))))
    .map(p => p.id));
  return subs.filter(s => allowed.has(s.user_id));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const ready = process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT;
  if (req.method === 'GET' && String(req.url).includes('check=1')) return res.status(200).json(await check());
  if (req.method === 'GET') return res.status(200).json({ key: ready ? process.env.VAPID_PUBLIC_KEY.trim() : null });
  if (req.method !== 'POST') return res.status(405).end();
  if (!ready || !process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(500).json({ error: 'متغيرات البيئة ناقصة' });
  const problem = keyProblem(serviceKey());
  if (problem) return res.status(500).json({ error: problem });
  try {
    const d = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const [settings] = await db('store_settings?id=eq.1&select=push_enabled,store_name');
    if (!settings?.push_enabled) return res.status(200).json({ sent: 0 });
    // كل إشعار يُرسل مرة واحدة فقط، وحسب حالة الطلب الفعلية في قاعدة البيانات
    const stamp = { method: 'PATCH' };
    let subs = [], message;
    if (d.event === 'test' && String(d.endpoint).startsWith('https://')) {
      // إشعار تجريبي لنفس الجهاز المسجَّل فقط
      subs = (await db('wd_push_subs?endpoint=eq.' + encodeURIComponent(d.endpoint) + '&select=*')).slice(0, 1);
      message = { title: settings.store_name || 'Warda Store', body: 'الإشعارات تعمل على هذا الجهاز ✅', tag: 'test' };
    } else if (d.event === 'new_order' && Number.isInteger(+d.order_no) && d.phone) {
      const [found] = await db(`orders?order_no=eq.${+d.order_no}&push_new_at=is.null&select=order_no,customer_phone`);
      const [o] = found && last8(found.customer_phone) === last8(d.phone)
        ? await db(`orders?order_no=eq.${+d.order_no}&push_new_at=is.null`, { ...stamp, body: JSON.stringify({ push_new_at: new Date().toISOString() }) })
        : [];
      if (o) {
        subs = await staffSubs(o);
        message = { title: `طلب دفع مباشر جديد ${o.inv_no || '#' + o.order_no}`, body: `${o.customer_name} — ${o.total_amount} MRU`, tag: 'new-' + o.order_no };
      }
    } else if (d.event === 'approved' && /^[\w-]+$/.test(String(d.order_id))) {
      const [o] = await db(`orders?id=eq.${d.order_id}&status=eq.${encodeURIComponent('تم التحقق')}&push_ok_at=is.null`,
        { ...stamp, body: JSON.stringify({ push_ok_at: new Date().toISOString() }) });
      if (o) {
        subs = await db('wd_push_subs?order_no=eq.' + o.order_no + '&select=*');
        message = { title: `تم قبول طلبك ${o.inv_no || '#' + o.order_no} ✅`, body: `${settings.store_name}: تم التحقق من الدفع.`, tag: 'ok-' + o.order_no };
      }
    }
    const done = await Promise.allSettled(subs.map(s => send(s, message)));
    const failed = done.filter(x => x.status === 'rejected');
    failed.forEach(x => console.error(x.reason));
    return res.status(200).json({ sent: done.length - failed.length, ...(failed.length ? { error: failed[0].reason.message } : {}) });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: reason(e) });
  }
}
