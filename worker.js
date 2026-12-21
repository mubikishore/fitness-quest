/* Fitness Quest push worker — scheduled Web Push, no dependencies.
   Cloudflare Worker + KV (binding PUSH_KV) + Cron Trigger.
   Secrets (wrangler secret put): VAPID_PRIVATE_KEY (base64url P-256 "d"),
   SUBSCRIBE_SECRET, TEST_SECRET. Vars: VAPID_PUBLIC_KEY, VAPID_SUBJECT.
   Crypto: RFC 8291 aes128gcm payload encryption + RFC 8292 VAPID JWT,
   WebCrypto only. */

const PUSH_TITLE = '✍️ What are you doing right now?';
const PUSH_BODY = 'Log this hour in Fitness Quest — one tap.';
const ALLOWED_ORIGINS = [
  'https://mubifitness.pages.dev',
  'https://fitness-quest-62p.pages.dev',
];
const KV_KEY = 'subscriptions';
const WATER_KV_KEY = 'waterSchedule';

/* ---------- small helpers ---------- */
function b64urlToBytes(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64url(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function concatBytes() {
  let len = 0;
  for (const a of arguments) len += a.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const a of arguments) { out.set(a, off); off += a.length; }
  return out;
}
const enc = new TextEncoder();

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowed = ALLOWED_ORIGINS.includes(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': allowed ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Subscribe-Secret, X-Test-Secret',
    'Vary': 'Origin',
  };
}
function json(request, obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json' }, corsHeaders(request)),
  });
}
function secretOk(given, expected) {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/* ---------- VAPID JWT (ES256) ---------- */
async function vapidJwt(env, endpoint) {
  const pub = b64urlToBytes(env.VAPID_PUBLIC_KEY); /* 65-byte uncompressed point */
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256',
    x: bytesToB64url(pub.slice(1, 33)),
    y: bytesToB64url(pub.slice(33, 65)),
    d: env.VAPID_PRIVATE_KEY,
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = bytesToB64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = bytesToB64url(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: env.VAPID_SUBJECT || 'mailto:mubikishore.work@gmail.com',
  })));
  const unsigned = header + '.' + payload;
  /* WebCrypto ECDSA returns raw r||s, exactly what JWS ES256 wants. */
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return unsigned + '.' + bytesToB64url(sig);
}

/* ---------- RFC 8291 aes128gcm encryption ---------- */
async function hkdf(ikm, salt, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: salt, info: info }, key, length * 8);
  return new Uint8Array(bits);
}

async function encryptPayload(subscription, plaintext) {
  const uaPublic = b64urlToBytes(subscription.keys.p256dh); /* 65 bytes */
  const authSecret = b64urlToBytes(subscription.keys.auth); /* 16 bytes */
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('bad p256dh');
  if (authSecret.length < 16) throw new Error('bad auth');

  const asKeys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(
    await crypto.subtle.exportKey('raw', asKeys.publicKey)); /* 65 bytes */
  const uaKey = await crypto.subtle.importKey('raw', uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaKey }, asKeys.privateKey, 256));

  const keyInfo = concatBytes(enc.encode('WebPush: info'), new Uint8Array([0]),
    uaPublic, asPublic);
  const ikm = await hkdf(ecdhSecret, authSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt,
    concatBytes(enc.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])), 16);
  const nonce = await hkdf(ikm, salt,
    concatBytes(enc.encode('Content-Encoding: nonce'), new Uint8Array([0])), 12);

  const aesKey = await crypto.subtle.importKey('raw', cek,
    { name: 'AES-GCM' }, false, ['encrypt']);
  /* single final record: plaintext + 0x02 delimiter (RFC 8188) */
  const record = concatBytes(enc.encode(plaintext), new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, record));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  return concatBytes(salt, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

async function sendPush(env, subscription, payloadObj) {
  const body = await encryptPayload(subscription, JSON.stringify(payloadObj));
  const jwt = await vapidJwt(env, subscription.endpoint);
  return fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      'TTL': '3600',
      'Urgency': 'normal',
      'Authorization': 'vapid t=' + jwt + ', k=' + env.VAPID_PUBLIC_KEY,
    },
    body: body,
  });
}

/* ---------- subscription storage ---------- */
async function loadSubs(env) {
  const raw = await env.PUSH_KV.get(KV_KEY);
  if (!raw) return [];
  try { const arr = JSON.parse(raw); return Array.isArray(arr) ? arr : []; }
  catch (e) { return []; }
}
async function saveSubs(env, subs) {
  await env.PUSH_KV.put(KV_KEY, JSON.stringify(subs));
}
function validSubscription(sub) {
  if (!sub || typeof sub.endpoint !== 'string') return false;
  let url;
  try { url = new URL(sub.endpoint); } catch (e) { return false; }
  if (url.protocol !== 'https:') return false;
  if (!sub.keys || typeof sub.keys.p256dh !== 'string' ||
      typeof sub.keys.auth !== 'string') return false;
  try {
    return b64urlToBytes(sub.keys.p256dh).length === 65 &&
           b64urlToBytes(sub.keys.auth).length >= 16;
  } catch (e) { return false; }
}

async function broadcast(env, payloadObj) {
  const subs = await loadSubs(env);
  const results = [];
  const keep = [];
  for (const sub of subs) {
    try {
      const res = await sendPush(env, sub, payloadObj);
      results.push(res.status);
      /* 404/410 = subscription gone for good; prune it. */
      if (res.status !== 404 && res.status !== 410) keep.push(sub);
    } catch (e) {
      results.push('error: ' + ((e && e.message) || e));
      keep.push(sub); /* transient failure: keep */
    }
  }
  if (keep.length !== subs.length) await saveSubs(env, keep);
  return { sent: subs.length, statuses: results, remaining: keep.length };
}

function istParts(date) {
  /* Asia/Kolkata is UTC+5:30 year-round, no DST. */
  const ist = new Date(date.getTime() + (5 * 60 + 30) * 60000);
  const pad = function (n) { return ('0' + n).slice(-2); };
  return {
    hour: ist.getUTCHours(),
    minute: ist.getUTCMinutes(),
    date: ist.getUTCFullYear() + '-' + pad(ist.getUTCMonth() + 1) + '-' +
          pad(ist.getUTCDate()),
  };
}
function istHour(date) { return istParts(date).hour; }

/* ---------- water schedule ---------- */
function validWaterSchedule(body) {
  if (!body || typeof body.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) return false;
  if (!Array.isArray(body.times) || body.times.length !== 8) return false;
  for (const t of body.times) {
    if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) return false;
  }
  return Number.isInteger(body.done) && body.done >= 0 && body.done <= 8;
}
async function loadWaterSchedule(env) {
  const raw = await env.PUSH_KV.get(WATER_KV_KEY);
  if (!raw) return null;
  try {
    const sched = JSON.parse(raw);
    if (!validWaterSchedule(sched)) return null;
    sched.notified = Array.isArray(sched.notified)
      ? sched.notified.filter(function (i) {
          return Number.isInteger(i) && i >= 0 && i < 8;
        })
      : [];
    return sched;
  } catch (e) { return null; }
}
async function saveWaterSchedule(env, sched) {
  await env.PUSH_KV.put(WATER_KV_KEY, JSON.stringify(sched));
}
async function storeWaterSchedule(env, body) {
  const prev = await loadWaterSchedule(env);
  /* Notified indexes survive schedule updates within the same date
     (done-count / wake-time edits must not re-ping a segment); a new
     date starts fresh. */
  const notified = (prev && prev.date === body.date) ? prev.notified : [];
  const sched = {
    date: body.date,
    times: body.times.slice(),
    done: body.done,
    notified: notified,
  };
  await saveWaterSchedule(env, sched);
  return sched;
}
function dueWaterIndexes(sched, nowMs) {
  if (!sched) return [];
  const notified = sched.notified || [];
  const due = [];
  for (let i = 0; i < sched.times.length; i++) {
    const age = nowMs - sched.times[i];
    if (i >= sched.done && age >= 0 && age <= 15 * 60000 &&
        notified.indexOf(i) < 0) due.push(i);
  }
  return due;
}
function pushSucceeded(result) {
  return !!(result && result.sent > 0 && Array.isArray(result.statuses) &&
    result.statuses.some(function (st) {
      return typeof st === 'number' && st >= 200 && st < 300;
    }));
}
/* Cron fires every 15 min (see wrangler.toml). Activity push only on
   the IST hour 08:00-22:00; water push at the first cron tick within
   15 min after a scheduled segment time. Quiet 23:00-08:00 IST. */
async function runScheduled(event, env, broadcastFn) {
  const send = broadcastFn || broadcast;
  const nowMs = (event && event.scheduledTime) || Date.now();
  const ist = istParts(new Date(nowMs));
  if (ist.hour >= 23 || ist.hour < 8) return { activity: false, water: [] };
  let activity = false;
  if (ist.minute === 0 && ist.hour >= 8 && ist.hour <= 22) {
    await send(env, {
      title: PUSH_TITLE, body: PUSH_BODY,
      tag: 'fitness-quest-activity', data: { kind: 'activity' },
    });
    activity = true;
  }
  const water = [];
  const sched = await loadWaterSchedule(env);
  if (sched && sched.date === ist.date) {
    for (const i of dueWaterIndexes(sched, nowMs)) {
      const result = await send(env, {
        title: '💧 Drink water',
        body: 'Segment ' + (i + 1) + ' of 8 — 250ml, then tap Done in Fitness Quest.',
        tag: 'fitness-quest-water-' + sched.date + '-' + i,
        data: { kind: 'water', segment: i },
      });
      /* Only mark notified once a push actually landed, so a tick
         with no subscriptions / a transient failure can retry on
         the next tick still inside the 15-min window. */
      if (pushSucceeded(result)) {
        sched.notified.push(i);
        water.push(i);
      }
    }
    if (water.length) await saveWaterSchedule(env, sched);
  }
  return { activity: activity, water: water };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduled(event, env));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (request.method === 'GET' && url.pathname === '/health') {
      const subs = await loadSubs(env);
      const water = await loadWaterSchedule(env);
      return json(request, { ok: true, subscriptions: subs.length,
        istHour: istHour(new Date()),
        waterSchedule: water
          ? { date: water.date, done: water.done, notified: water.notified }
          : null });
    }
    if (request.method === 'POST' && url.pathname === '/subscribe') {
      if (!secretOk(request.headers.get('X-Subscribe-Secret'), env.SUBSCRIBE_SECRET)) {
        return json(request, { ok: false, error: 'bad secret' }, 401);
      }
      let sub;
      try { sub = await request.json(); } catch (e) {
        return json(request, { ok: false, error: 'bad json' }, 400);
      }
      if (!validSubscription(sub)) {
        return json(request, { ok: false, error: 'bad subscription' }, 400);
      }
      const subs = await loadSubs(env);
      const clean = { endpoint: sub.endpoint,
        keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
      const idx = subs.findIndex(function (s) { return s.endpoint === clean.endpoint; });
      if (idx >= 0) subs[idx] = clean; else subs.push(clean);
      await saveSubs(env, subs);
      return json(request, { ok: true, subscriptions: subs.length });
    }
    if (request.method === 'POST' && url.pathname === '/unsubscribe') {
      if (!secretOk(request.headers.get('X-Subscribe-Secret'), env.SUBSCRIBE_SECRET)) {
        return json(request, { ok: false, error: 'bad secret' }, 401);
      }
      let body;
      try { body = await request.json(); } catch (e) { body = {}; }
      const subs = (await loadSubs(env)).filter(function (s) {
        return s.endpoint !== (body && body.endpoint);
      });
      await saveSubs(env, subs);
      return json(request, { ok: true, subscriptions: subs.length });
    }
    if (request.method === 'POST' && url.pathname === '/water-schedule') {
      if (!secretOk(request.headers.get('X-Subscribe-Secret'), env.SUBSCRIBE_SECRET)) {
        return json(request, { ok: false, error: 'bad secret' }, 401);
      }
      let body;
      try { body = await request.json(); } catch (e) {
        return json(request, { ok: false, error: 'bad json' }, 400);
      }
      if (!validWaterSchedule(body)) {
        return json(request, { ok: false, error: 'bad water schedule' }, 400);
      }
      const sched = await storeWaterSchedule(env, body);
      return json(request, { ok: true, date: sched.date, done: sched.done,
        notified: sched.notified });
    }
    if (request.method === 'POST' && url.pathname === '/test') {
      const expected = env.TEST_SECRET || env.SUBSCRIBE_SECRET;
      const given = request.headers.get('X-Test-Secret') ||
                    request.headers.get('X-Subscribe-Secret');
      if (!secretOk(given, expected)) {
        return json(request, { ok: false, error: 'bad secret' }, 401);
      }
      const out = await broadcast(env, {
        title: '🔔 Test notification',
        body: 'Fitness Quest push works — even with the app closed.',
        tag: 'fitness-quest-test', data: { kind: 'test' },
      });
      return json(request, Object.assign({ ok: true }, out));
    }
    return json(request, { ok: false, error: 'not found' }, 404);
  },
};

/* Exported for the node harness (push-test.mjs); unused in production. */
export const __test = {
  istParts, validWaterSchedule, storeWaterSchedule, loadWaterSchedule,
  dueWaterIndexes, runScheduled, WATER_KV_KEY,
};
