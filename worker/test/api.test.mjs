/**
 * Worker API test — D1 = real SQLite (node:sqlite), R2 = in-memory bucket.
 * Run: node worker/test/api.test.mjs
 */
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';

/* ─────────────────────────── D1 shim ─────────────────────────── */

class D1Stmt {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.params = [];
  }
  bind(...params) {
    this.params = params.map((p) => (p === undefined ? null : p));
    return this;
  }
  async first() {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.params);
    return row === undefined ? null : row;
  }
  async all() {
    const stmt = this.db.prepare(this.sql);
    return { results: stmt.all(...this.params) };
  }
  async run() {
    const stmt = this.db.prepare(this.sql);
    stmt.run(...this.params);
    return { success: true };
  }
}

class D1 {
  constructor() {
    this.db = new DatabaseSync(':memory:');
  }
  prepare(sql) {
    return new D1Stmt(this.db, sql);
  }
  async batch(stmts) {
    const out = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }
}

/* ─────────────────────────── R2 shim ─────────────────────────── */

class R2Object {
  constructor(key, buf, contentType) {
    this.key = key;
    this.buf = buf;
    this.size = buf.length;
    this.httpMetadata = { contentType };
  }
  get body() {
    return new Response(this.buf).body;
  }
}

class R2 {
  constructor() {
    this.map = new Map();
  }
  async put(key, value, opts = {}) {
    let buf;
    if (value instanceof ReadableStream) {
      buf = Buffer.from(await new Response(value).arrayBuffer());
    } else if (value instanceof ArrayBuffer) {
      buf = Buffer.from(value);
    } else if (ArrayBuffer.isView(value)) {
      buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    } else {
      buf = Buffer.from(String(value));
    }
    const obj = new R2Object(key, buf, opts.httpMetadata?.contentType || 'application/octet-stream');
    this.map.set(key, obj);
    return obj;
  }
  async get(key, opts = {}) {
    const obj = this.map.get(key) || null;
    if (!obj) return null;
    const hdrs = opts && opts.range;
    const rangeHeader = hdrs && typeof hdrs.get === 'function' ? hdrs.get('range') : null;
    if (!rangeHeader) return obj;
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!m) return obj;
    let start;
    let end;
    if (m[1] === '') {
      start = Math.max(0, obj.size - Number(m[2]));
      end = obj.size - 1;
    } else {
      start = Number(m[1]);
      end = m[2] === '' ? obj.size - 1 : Math.min(Number(m[2]), obj.size - 1);
    }
    if (start > end || start >= obj.size) return null;
    const slice = obj.buf.subarray(start, end + 1);
    return {
      size: obj.size,
      httpMetadata: obj.httpMetadata,
      range: { offset: start, length: slice.length },
      body: new Response(slice).body,
    };
  }
  async delete(key) {
    this.map.delete(key);
  }
}

/* ─────────────────────────── helpers ─────────────────────────── */

let pass = 0;
let fail = 0;

function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${extra ? ' — ' + JSON.stringify(extra) : ''}`);
  }
}

const env = { DB: new D1(), FILES: new R2(), ADMIN_ORIGINS: '*' };
const BASE = 'https://gharcam.test';

async function call(path, { method = 'GET', token, device, body, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (device) h['x-device-token'] = device;
  const res = await worker.fetch(new Request(BASE + path, { method, headers: h, body }), env);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

/* ─────────────────────────── tests ─────────────────────────── */

console.log('\n1. setup & auth');
let r = await call('/api/health');
check('health ok, setup=false', r.status === 200 && r.json.ok === true && r.json.setup === false, r.json);

// এই টেস্টটা একেবারে ফাঁকা ডাটাবেসে শুরু হয় — প্রথম /api রিকোয়েস্টেই
// Worker নিজে সব টেবিল, কলাম আর ইনডেক্স বানিয়ে নিয়েছে কি না সেটা দেখা হচ্ছে।
const tableColumns = (t) => env.DB.db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
const expectedSchema = {
  media: [
    'id', 'kind', 'mime', 'size', 'duration', 'camera', 'source', 'name', 'thumb_key',
    'device_media_id', 'file_status', 'full_at', 'r2_key', 'device_id', 'created_at',
  ],
  commands: [
    'id', 'type', 'camera', 'duration', 'payload', 'device_id', 'status', 'error',
    'created_at', 'updated_at',
  ],
  devices: ['id', 'label', 'info', 'last_seen'],
  notifications: ['id', 'package', 'app_label', 'title', 'body', 'posted_at', 'device_id', 'created_at'],
  settings: ['key', 'value'],
};
const missingSchema = [];
for (const [table, cols] of Object.entries(expectedSchema)) {
  const have = tableColumns(table);
  if (!have.length) {
    missingSchema.push(table + ' (টেবিল নেই)');
    continue;
  }
  for (const c of cols) if (!have.includes(c)) missingSchema.push(`${table}.${c}`);
}
check('ফাঁকা D1-এ সব টেবিল ও কলাম নিজে থেকেই তৈরি', missingSchema.length === 0, missingSchema);

const indexNames = env.DB.db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
  .all()
  .map((r) => r.name);
check(
  'মাল্টি-ডিভাইসের ইনডেক্সগুলোও তৈরি',
  ['media_device', 'commands_device', 'notifications_device'].every((i) => indexNames.includes(i)),
  indexNames,
);

r = await call('/api/setup', { method: 'POST', body: JSON.stringify({ password: '123' }) });
check('short password rejected', r.status === 400, r.json);

r = await call('/api/setup', { method: 'POST', body: JSON.stringify({ password: 'test1234' }) });
check('setup returns admin token + device token', r.status === 200 && !!r.json.token && !!r.json.deviceToken, r.json);
const adminToken = r.json.token;
const deviceToken = r.json.deviceToken;

r = await call('/api/setup', { method: 'POST', body: JSON.stringify({ password: 'test1234' }) });
check('second setup rejected', r.status === 409, r.json);

r = await call('/api/login', { method: 'POST', body: JSON.stringify({ password: 'wrong' }) });
check('wrong password rejected', r.status === 401, r.json);

r = await call('/api/login', { method: 'POST', body: JSON.stringify({ password: 'test1234' }) });
check('login works', r.status === 200 && !!r.json.token, r.json);

r = await call('/api/admin/overview');
check('overview without token = 401', r.status === 401, r.status);

r = await call('/api/admin/overview', { token: adminToken });
check('overview with token = 200', r.status === 200 && r.json.counts.photo === 0, r.json);

r = await call('/api/admin/overview', { token: adminToken + 'x' });
check('tampered token = 401', r.status === 401, r.status);

console.log('\n2. device command flow');
r = await call('/api/device/command', { device: 'nope' });
check('bad device token = 401', r.status === 401, r.status);

r = await call('/api/device/heartbeat', {
  method: 'POST',
  device: deviceToken,
  body: JSON.stringify({ label: 'ঘরের ফোন', battery: 88, network: 'wifi', app: '1.0' }),
});
check('heartbeat ok', r.status === 200, r.json);

r = await call('/api/device/command', { device: deviceToken });
check('no command yet = 204', r.status === 204, r.status);

r = await call('/api/commands', { method: 'POST', token: adminToken, body: JSON.stringify({ type: 'photo', camera: 'front' }) });
check('admin queues photo command', r.status === 200 && r.json.status === 'pending', r.json);
const photoCmd = r.json;

r = await call('/api/device/command', { device: deviceToken });
check('device claims photo command', r.status === 200 && r.json.type === 'photo' && r.json.camera === 'front', r.json);

r = await call('/api/device/command', { device: deviceToken });
check('command is not handed out twice', r.status === 204, r.status);

console.log('\n3. uploads');
const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 0xff, 0xd9]);
r = await call('/api/device/media?kind=photo&camera=front&commandId=' + photoCmd.id, {
  method: 'POST',
  device: deviceToken,
  body: fakeJpeg,
  headers: { 'content-type': 'image/jpeg' },
});
check('photo upload stored', r.status === 200 && r.json.size === fakeJpeg.length, r.json);
const photoId = r.json.id;

r = await call('/api/commands?limit=1', { token: adminToken });
check('command marked done by upload', r.status === 200 && r.json.items[0].status === 'done', r.json.items);

r = await call('/api/device/media?kind=photo', {
  method: 'POST',
  device: deviceToken,
  body: fakeJpeg,
  headers: { 'content-type': 'video/mp4' },
});
check('wrong mime for kind rejected', r.status === 400, r.json);

r = await call('/api/device/media?kind=audio&duration=30', {
  method: 'POST',
  device: deviceToken,
  body: new TextEncoder().encode('audio-bytes'),
  headers: { 'content-type': 'audio/mp4' },
});
check('audio upload stored', r.status === 200, r.json);
const audioId = r.json.id;

console.log('\n4. gallery / media serving');
r = await call('/api/media', { token: adminToken });
check('gallery lists 2 items', r.status === 200 && r.json.items.length === 2, r.json.items && r.json.items.length);

r = await call('/api/media?kind=photo', { token: adminToken });
check('filter by kind works', r.json.items.length === 1 && r.json.items[0].kind === 'photo', r.json.items.length);

r = await call('/api/media/' + photoId + '?t=' + encodeURIComponent(adminToken));
check('media via ?t= token = 200', r.status === 200, r.status);

// direct binary check (bypass helper that reads text)
const binRes = await worker.fetch(
  new Request(BASE + '/api/media/' + photoId, { headers: { authorization: 'Bearer ' + adminToken } }),
  env,
);
const binBuf = new Uint8Array(await binRes.arrayBuffer());
check('served bytes match upload', binBuf.length === fakeJpeg.length && binBuf[0] === 0xff && binBuf[binBuf.length - 1] === 0xd9, { len: binBuf.length, headers: [...binRes.headers] });
check('content-type header is image/jpeg', binRes.headers.get('content-type') === 'image/jpeg', binRes.headers.get('content-type'));

const rangeRes = await worker.fetch(
  new Request(BASE + '/api/media/' + photoId, {
    headers: { authorization: 'Bearer ' + adminToken, range: 'bytes=0-3' },
  }),
  env,
);
const rangeBuf = new Uint8Array(await rangeRes.arrayBuffer());
check('range request returns 206 with 4 bytes', rangeRes.status === 206 && rangeBuf.length === 4, { status: rangeRes.status, len: rangeBuf.length, cr: rangeRes.headers.get('content-range') });

console.log('\n5. delete & admin actions');
r = await call('/api/media/' + photoId, { method: 'DELETE', token: adminToken });
check('delete media ok', r.status === 200, r.json);
r = await call('/api/media', { token: adminToken });
check('deleted item gone, 1 left', r.json.items.length === 1, r.json.items.length);
r = await call('/api/media/' + photoId, { token: adminToken });
check('deleted file = 404', r.status === 404, r.status);

r = await call('/api/admin/password', { method: 'POST', token: adminToken, body: JSON.stringify({ currentPassword: 'test1234', newPassword: 'newpass99' }) });
check('password change returns fresh token', r.status === 200 && !!r.json.token, r.json);
const newToken = r.json.token;
r = await call('/api/admin/overview', { token: newToken });
check('new token works', r.status === 200, r.status);
r = await call('/api/admin/overview', { token: adminToken });
check('old token invalid after password change', r.status === 401, r.status);
r = await call('/api/login', { method: 'POST', body: JSON.stringify({ password: 'newpass99' }) });
check('login with new password', r.status === 200, r.status);

r = await call('/api/admin/device-token/rotate', { method: 'POST', token: newToken });
check('device token rotation', r.status === 200 && r.json.deviceToken !== deviceToken, r.json);
const freshDevice = r.json.deviceToken;
r = await call('/api/device/command', { device: deviceToken });
check('old device token invalid', r.status === 401, r.status);
r = await call('/api/device/command', { device: freshDevice });
check('new device token works', r.status === 204, r.status);

r = await call('/api/commands', { method: 'POST', token: newToken, body: JSON.stringify({ type: 'hack' }) });
check('unknown command type rejected', r.status === 400, r.json);

r = await call('/api/commands', { method: 'POST', token: newToken, body: JSON.stringify({ type: 'video', duration: 99999 }) });
check('duration clamped to 600', r.status === 200 && r.json.duration === 600, r.json);

console.log('\n6. cors & misc');
r = await call('/api/health', { method: 'OPTIONS' });
check('preflight = 204 with allow-origin', r.status === 204 && r.headers.get('access-control-allow-origin') === '*', r.status);
r = await call('/api/nope');
check('unknown api path (admin gate) = 401', r.status === 401, r.status);
r = await call('/api/nope', { token: newToken });
check('unknown admin path = 404', r.status === 404, r.status);
r = await call('/');
check('non-api path serves landing page', r.status === 200 && r.text.includes('GhorCam API'), r.status);

console.log('\n7. notifications (door sensor)');
const nowTs = Date.now();
const notifItems = [
  { id: 'n1', package: 'com.sensor.door', app: 'Door Sensor', title: 'Motion detected', body: 'দরজায় নড়াচড়া', postedAt: nowTs - 1000 },
  { id: 'n2', package: 'com.sensor.door', app: 'Door Sensor', title: 'Motion detected', body: 'দরজায় নড়াচড়া', postedAt: nowTs - 5000 },
];
r = await call('/api/device/notifications', { method: 'POST', device: freshDevice, body: JSON.stringify({ items: notifItems }) });
check('device stores notifications', r.status === 200 && r.json.stored === 2, r.json);

r = await call('/api/device/notifications', { method: 'POST', device: freshDevice, body: JSON.stringify({ items: notifItems }) });
check('duplicate push accepted', r.status === 200, r.json);

r = await call('/api/notifications', { token: newToken });
check('admin lists 2 notifications (deduped)', r.status === 200 && r.json.items.length === 2, r.json.items && r.json.items.length);
check('newest notification first', r.json.items[0].id === 'n1', r.json.items && r.json.items[0].id);

r = await call('/api/notifications?q=' + encodeURIComponent('নড়াচড়া'), { token: newToken });
check('search by text works', r.json.items.length === 2, r.json.items.length);
r = await call('/api/notifications?q=zzzznomatch', { token: newToken });
check('search with no match = 0', r.json.items.length === 0, r.json.items.length);

r = await call('/api/notifications');
check('notifications need admin token', r.status === 401, r.status);
r = await call('/api/device/notifications', { method: 'POST', body: JSON.stringify({ items: notifItems }) });
check('notification push needs device token', r.status === 401, r.status);

// ৬ দিন আগের পুরোনো নোটিফিকেশন সেভ করার পর ক্লিনআপে মুছে যাওয়া উচিত
await env.DB.prepare(
  'INSERT INTO notifications (id, package, app_label, title, body, posted_at, device_id, created_at) VALUES (?,?,?,?,?,?,?,?)',
).bind('stale', 'com.old', 'Old', 'old', 'old', nowTs - 6 * 86400000, 'primary', nowTs).run();
await call('/api/device/notifications', {
  method: 'POST',
  device: freshDevice,
  body: JSON.stringify({ items: [{ id: 'n3', package: 'com.sensor.door', app: 'Door Sensor', title: 'Door opened', body: 'কেউ ঢুকেছে', postedAt: nowTs }] }),
});
const staleRow = await env.DB.prepare('SELECT id FROM notifications WHERE id = ?1').bind('stale').first();
check('notifications older than 5 days are purged', staleRow === null, staleRow);

r = await call('/api/admin/overview', { token: newToken });
check('overview reports notification count', r.json.notifications === 3, r.json.notifications);

r = await call('/api/notifications?limit=2', { token: newToken });
check('limit + nextBefore cursor', r.json.items.length === 2 && r.json.nextBefore !== null, { n: r.json.items.length, next: r.json.nextBefore });

r = await call('/api/notifications', { method: 'DELETE', token: newToken });
check('clear all notifications', r.status === 200, r.json);
r = await call('/api/notifications', { token: newToken });
check('notifications empty after clear', r.json.items.length === 0, r.json.items.length);

console.log('\n8. gallery live polling + download');
const pollBase = Date.now();
r = await call('/api/device/media?kind=photo&camera=back&source=motion', {
  method: 'POST',
  device: freshDevice,
  body: fakeJpeg,
  headers: { 'content-type': 'image/jpeg' },
});
check('motion photo stored', r.status === 200, r.json);
const motionId = r.json.id;

r = await call('/api/media?after=' + (pollBase - 1), { token: newToken });
check('incremental after= returns the new photo', r.json.items.some((i) => i.id === motionId), r.json.items.length);
r = await call('/api/media?after=' + Date.now(), { token: newToken });
check('after= with current time returns nothing', r.json.items.length === 0, r.json.items.length);

r = await call('/api/media', { token: newToken });
const motionItem = r.json.items.find((i) => i.id === motionId);
check('source=motion saved in D1', motionItem && motionItem.source === 'motion', motionItem);

const dlRes = await worker.fetch(
  new Request(BASE + '/api/media/' + motionId + '?t=' + encodeURIComponent(newToken) + '&dl=1'),
  env,
);
const cd = dlRes.headers.get('content-disposition') || '';
check('dl=1 makes it an attachment with filename', cd.startsWith('attachment') && cd.includes('.jpg'), cd);

r = await call('/api/device/media?kind=photo&source=phone_gallery', {
  method: 'POST',
  device: freshDevice,
  body: fakeJpeg,
  headers: { 'content-type': 'image/jpeg' },
});
check('phone gallery photo stored', r.status === 200, r.json);
const galleryPhotoId = r.json.id;
r = await call('/api/media', { token: newToken });
const galleryItem = r.json.items.find((i) => i.id === galleryPhotoId);
check('source=phone_gallery round-trips', galleryItem && galleryItem.source === 'phone_gallery', galleryItem && galleryItem.source);

const inlineRes = await worker.fetch(
  new Request(BASE + '/api/media/' + motionId + '?t=' + encodeURIComponent(newToken)),
  env,
);
check('normal request stays inline', (inlineRes.headers.get('content-disposition') || '').startsWith('inline'), inlineRes.headers.get('content-disposition'));

console.log('\n9. thumb-first gallery (full file on demand)');
const deviceMediaId = 'ms-777';
r = await call(
  '/api/device/media/thumb?kind=photo&deviceMediaId=' + deviceMediaId +
    '&name=IMG_0777.jpg&mime=image/jpeg&postedAt=' + Date.now() + '&duration=0',
  { method: 'POST', device: freshDevice, body: fakeJpeg, headers: { 'content-type': 'image/jpeg' } },
);
check('thumbnail upload creates a media row', r.status === 200 && !!r.json.id, r.json);
const thumbMediaId = r.json.id;

const thumbRes = await worker.fetch(
  new Request(BASE + '/api/media/' + thumbMediaId + '/thumb?t=' + encodeURIComponent(newToken)),
  env,
);
check('thumbnail is served as jpeg', thumbRes.status === 200 && thumbRes.headers.get('content-type') === 'image/jpeg', thumbRes.status);

r = await call('/api/media/' + thumbMediaId, { token: newToken });
check('full file missing before fetch = 409 pending', r.status === 409 && r.json.status === 'pending', r.json);

// আগের টেস্টগুলো থেকে পড়ে থাকা কমান্ডগুলো খালি করে নিই
for (let i = 0; i < 10; i++) {
  const drained = await call('/api/device/command', { device: freshDevice });
  if (drained.status !== 200) break;
  await call('/api/device/command/' + drained.json.id + '/complete', {
    method: 'POST',
    device: freshDevice,
    body: JSON.stringify({ ok: false, error: 'drained' }),
  });
}

r = await call('/api/media/' + thumbMediaId + '/fetch', { method: 'POST', token: newToken });
check('fetch request queues a device command', r.status === 200 && r.json.status === 'requested', r.json);

r = await call('/api/device/command', { device: freshDevice });
check('device gets send_media with payload', r.status === 200 && r.json.type === 'send_media' && r.json.payload.deviceMediaId === deviceMediaId, r.json);
const sendCmd = r.json;

r = await call('/api/device/media/' + thumbMediaId + '/full?commandId=' + sendCmd.id, {
  method: 'POST',
  device: freshDevice,
  body: fakeJpeg,
  headers: { 'content-type': 'image/jpeg' },
});
check('full upload marks media as full', r.status === 200 && r.json.status === 'full', r.json);

r = await call('/api/media/' + thumbMediaId, { token: newToken });
check('full file served after upload', r.status === 200, r.status);

r = await call('/api/media/' + thumbMediaId + '/release', { method: 'POST', token: newToken });
check('release deletes the full file', r.status === 200, r.json);

r = await call('/api/media/' + thumbMediaId, { token: newToken });
check('after release it is thumb-only again', r.status === 409, r.status);

r = await call('/api/media', { token: newToken });
const kept = r.json.items.find((i) => i.id === thumbMediaId);
check('gallery row + thumbnail kept after release', !!kept && kept.file_status === 'thumb' && !!kept.name, kept);

console.log('\n9. open mode (প্যানেলে পাসওয়ার্ড নেই)');
env.OPEN_ACCESS = '1';

r = await call('/api/admin/overview');
check('open mode: overview without token = 200', r.status === 200 && !!r.json.deviceToken, r.status);

r = await call('/api/open/device-token', { method: 'POST' });
check('open mode: device token endpoint works', r.status === 200 && !!r.json.deviceToken, r.json);

r = await call('/api/media', {});
check('open mode: media list without token = 200', r.status === 200, r.status);

delete env.OPEN_ACCESS;

r = await call('/api/admin/overview');
check('open mode off: admin gate back to 401', r.status === 401, r.status);

r = await call('/api/open/device-token', { method: 'POST' });
check('open mode off: token endpoint hidden', r.status === 404, r.status);

console.log('\n10. একাধিক ফোন (দরজা + জানালা)');
const doorHdr = { 'x-device-id': 'doorphone01' };
const winHdr = { 'x-device-id': 'windowphone2' };

r = await call('/api/device/heartbeat', {
  method: 'POST',
  device: freshDevice,
  headers: doorHdr,
  body: JSON.stringify({ label: 'দরজার ফোন', model: 'Redmi Note 10' }),
});
check('door phone heartbeat keeps its own id', r.status === 200 && r.json.deviceId === 'doorphone01', r.json);

r = await call('/api/device/heartbeat', {
  method: 'POST',
  device: freshDevice,
  headers: winHdr,
  body: JSON.stringify({ label: 'জানালার ফোন', model: 'Samsung A14', android: '13', rooted: false }),
});
check('window phone heartbeat', r.status === 200 && r.json.deviceId === 'windowphone2', r.json);

r = await call('/api/admin/devices', { token: newToken });
const devList = r.json.devices || [];
check(
  'phone list has both phones with model names',
  r.status === 200 &&
    devList.some((d) => d.id === 'doorphone01' && d.model === 'Redmi Note 10') &&
    devList.some((d) => d.id === 'windowphone2' && d.model === 'Samsung A14'),
  devList.map((d) => [d.id, d.model]),
);
check('both phones show online', devList.filter((d) => d.online).length >= 2, devList.map((d) => d.online));
check(
  'phone card gets android version + rooted',
  devList.some((d) => d.id === 'windowphone2' && d.android === '13' && d.rooted === false),
  devList.map((d) => [d.id, d.android, d.rooted]),
);

r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({ type: 'photo', camera: 'front', deviceId: 'windowphone2' }),
});
check('command queued for window phone', r.status === 200, r.json);

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone does not get the window command', r.status === 204, r.status);

r = await call('/api/device/command', { device: freshDevice, headers: winHdr });
check('window phone gets its own command', r.status === 200 && r.json.camera === 'front', r.json);

r = await call('/api/device/media?kind=photo&camera=back', {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'image/jpeg' },
  body: fakeJpeg,
});
check('door phone uploads a photo', r.status === 200, r.json);
const doorPhoto = r.json.id;

r = await call('/api/media?device=doorphone01', { token: newToken });
check('door gallery shows only its own photo', r.json.items.length === 1 && r.json.items[0].id === doorPhoto, r.json.items.length);

r = await call('/api/media?device=windowphone2', { token: newToken });
check('window gallery is empty', r.json.items.length === 0, r.json.items.length);

r = await call('/api/device/notifications', {
  method: 'POST',
  device: freshDevice,
  headers: winHdr,
  body: JSON.stringify({
    items: [{ id: 'w1', package: 'com.sensor.window', app: 'Window Sensor', title: 'Motion', postedAt: Date.now() }],
  }),
});
check('window phone sends a notification', r.status === 200, r.json);

r = await call('/api/notifications?device=windowphone2', { token: newToken });
check('window notifications listed separately', r.json.items.length === 1 && r.json.items[0].package === 'com.sensor.window', r.json.items);

r = await call('/api/notifications?device=doorphone01', { token: newToken });
check('door phone has no window notification', !r.json.items.some((i) => i.package === 'com.sensor.window'), r.json.items.length);

r = await call('/api/admin/devices', { token: newToken });
const doorDev = r.json.devices.find((d) => d.id === 'doorphone01');
check('door phone counts its own photo', doorDev && doorDev.counts.photo >= 1, doorDev);

console.log('\n11. ওয়ালপেপার বদল');
r = await call('/api/wallpaper?device=doorphone01', {
  method: 'POST',
  token: newToken,
  headers: { 'content-type': 'image/jpeg' },
  body: fakeJpeg,
});
check('wallpaper uploaded and queued as a command', r.status === 200 && !!r.json.id, r.json);
const wallpaperCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets the wallpaper command', r.status === 200 && r.json.type === 'wallpaper', r.json);

r = await call('/api/device/wallpaper/' + wallpaperCmd, { device: freshDevice, headers: doorHdr });
check(
  'door phone downloads its wallpaper image',
  r.status === 200 && (r.headers.get('content-type') || '').startsWith('image/'),
  r.status,
);

r = await call('/api/device/wallpaper/' + wallpaperCmd, { device: freshDevice, headers: winHdr });
check('window phone cannot download door wallpaper', r.status === 403, r.status);

r = await call('/api/device/command/' + wallpaperCmd + '/complete', {
  method: 'POST',
  device: freshDevice,
  headers: doorHdr,
  body: JSON.stringify({ ok: true }),
});
check('wallpaper command marked done', r.status === 200, r.json);

r = await call('/api/wallpaper', {
  method: 'POST',
  token: newToken,
  headers: { 'content-type': 'image/jpeg' },
  body: fakeJpeg,
});
check('wallpaper without a device is rejected', r.status === 400, r.status);

r = await call('/api/wallpaper?device=doorphone01', {
  method: 'POST',
  token: newToken,
  headers: { 'content-type': 'text/plain' },
  body: 'not an image',
});
check('wallpaper must be an image', r.status === 400, r.status);

console.log('\n12. স্ক্রিনশট');
r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({ type: 'screenshot', deviceId: 'doorphone01' }),
});
check('screenshot command queued', r.status === 200 && r.json.type === 'screenshot', r.json);
const shotCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets the screenshot command', r.status === 200 && r.json.type === 'screenshot', r.json);

r = await call('/api/device/media?kind=photo&source=screenshot&commandId=' + shotCmd, {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'image/jpeg' },
  body: fakeJpeg,
});
check('phone uploads a screenshot', r.status === 200 && !!r.json.id, r.json);

r = await call('/api/media?device=doorphone01&source=screenshot', { token: newToken });
check(
  'screenshot list shows only screenshots',
  r.status === 200 && r.json.items.length === 1 && r.json.items[0].source === 'screenshot',
  r.json.items && r.json.items.map((i) => i.source),
);

r = await call('/api/media?device=doorphone01&kind=photo', { token: newToken });
check('camera photos unaffected by the source filter', r.json.items.length >= 1, r.json.items.length);

r = await call('/api/commands?device=doorphone01', { token: newToken });
const shotRow = (r.json.items || []).find((c) => c.id === shotCmd);
check('screenshot command completed by the upload', !!shotRow && shotRow.status === 'done', shotRow);

console.log('\n13. ভাইব্রেট, কন্টাক্ট, কল লগ');

r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({ type: 'vibrate', deviceId: 'doorphone01' }),
});
check('vibrate command queued', r.status === 200 && r.json.type === 'vibrate', r.json);
const vibrateCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets vibrate command', r.status === 200 && r.json.type === 'vibrate', r.json);

r = await call('/api/device/command/' + vibrateCmd + '/complete', {
  method: 'POST',
  device: freshDevice,
  headers: doorHdr,
  body: JSON.stringify({ ok: true }),
});
check('vibrate command completed', r.status === 200, r.json);

r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({ type: 'contacts', deviceId: 'doorphone01' }),
});
check('contacts command queued', r.status === 200 && r.json.type === 'contacts', r.json);
const contactsCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets contacts command', r.status === 200 && r.json.type === 'contacts', r.json);

r = await call('/api/device/directory?commandId=' + contactsCmd, {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/json' },
  body: JSON.stringify({
    contacts: [
      { name: 'মা', phone: '01700000000' },
      { name: 'Rahim', phone: '01800000000' },
    ],
  }),
});
check('phone uploads contacts', r.status === 200 && r.json.contacts === 2, r.json);

r = await call('/api/directory?device=doorphone01', { token: newToken });
check(
  'panel reads contacts',
  r.status === 200 && r.json.contacts.length === 2 && r.json.calls.length === 0,
  r.json,
);

r = await call('/api/device/directory', {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/json' },
  body: JSON.stringify({
    calls: [{ name: 'মা', number: '01700000000', type: 'missed', at: Date.now(), duration: 0 }],
  }),
});
check('phone uploads call log', r.status === 200 && r.json.calls === 1, r.json);

r = await call('/api/directory?device=doorphone01', { token: newToken });
check('contacts kept when call log arrives', r.json.contacts.length === 2 && r.json.calls.length === 1, r.json);

r = await call('/api/directory?device=doorphone01');
check('directory needs the admin token', r.status === 401, r.status);

console.log('\n14. কথা বলা ও ভলিউম');

r = await call('/api/speak?device=doorphone01', {
  method: 'POST',
  token: newToken,
  headers: { 'content-type': 'audio/mpeg' },
  body: fakeJpeg,
});
check('speech uploaded and queued', r.status === 200 && !!r.json.id, r.json);
const speakCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets the speak command', r.status === 200 && r.json.type === 'speak', r.json);

r = await call('/api/device/speak/' + speakCmd, { device: freshDevice, headers: doorHdr });
check(
  'door phone downloads the speech audio',
  r.status === 200 && (r.headers.get('content-type') || '').startsWith('audio/'),
  r.status,
);

r = await call('/api/device/speak/' + speakCmd, { device: freshDevice, headers: winHdr });
check('window phone cannot play door speech', r.status === 403, r.status);

r = await call('/api/device/command/' + speakCmd + '/complete', {
  method: 'POST',
  device: freshDevice,
  headers: doorHdr,
  body: JSON.stringify({ ok: true }),
});
check('speak command completed', r.status === 200, r.json);

r = await call('/api/speak?device=doorphone01', {
  method: 'POST',
  token: newToken,
  headers: { 'content-type': 'image/jpeg' },
  body: fakeJpeg,
});
check('speech must be an audio file', r.status === 400, r.status);

r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({ type: 'volume', deviceId: 'doorphone01', payload: { level: 80 } }),
});
check('volume command queued', r.status === 200 && r.json.type === 'volume', r.json);
const volumeCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets the volume level', r.status === 200 && r.json.payload && r.json.payload.level === 80, r.json);

r = await call('/api/device/command/' + volumeCmd + '/complete', {
  method: 'POST',
  device: freshDevice,
  headers: doorHdr,
  body: JSON.stringify({ ok: true }),
});
check('volume command completed', r.status === 200, r.json);

console.log('\n15. এসএমএস ও লোকেশন');

r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({ type: 'sms', deviceId: 'doorphone01' }),
});
check('sms command queued', r.status === 200 && r.json.type === 'sms', r.json);
const smsCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets sms command', r.status === 200 && r.json.type === 'sms', r.json);

r = await call('/api/device/directory?commandId=' + smsCmd, {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/json' },
  body: JSON.stringify({
    sms: [{ from: '01700000000', body: 'অফার: ৫০% ছাড়', at: Date.now(), read: false }],
  }),
});
check('phone uploads sms', r.status === 200 && r.json.sms === 1, r.json);

r = await call('/api/directory?device=doorphone01', { token: newToken });
check(
  'panel reads sms and keeps contacts',
  r.json.sms.length === 1 && r.json.sms[0].body.includes('অফার') && r.json.contacts.length === 2,
  r.json.sms,
);

r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({ type: 'location', deviceId: 'doorphone01' }),
});
check('location command queued', r.status === 200 && r.json.type === 'location', r.json);
const locCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets location command', r.status === 200 && r.json.type === 'location', r.json);

r = await call('/api/device/directory?commandId=' + locCmd, {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/json' },
  body: JSON.stringify({ location: { lat: 23.8103, lng: 90.4125, accuracy: 35, at: Date.now() } }),
});
check('phone uploads location', r.status === 200, r.json);

r = await call('/api/directory?device=doorphone01', { token: newToken });
check(
  'panel reads location',
  r.json.location && Math.abs(r.json.location.lat - 23.8103) < 0.001,
  r.json.location,
);

r = await call('/api/directory?device=windowphone2', { token: newToken });
check('other phone has no location yet', !r.json.location, r.json.location);

console.log('\n16. অ্যাপ লিস্ট ও ক্লিপবোর্ড');

r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({ type: 'apps', deviceId: 'doorphone01' }),
});
check('apps command queued', r.status === 200 && r.json.type === 'apps', r.json);
const appsCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets apps command', r.status === 200 && r.json.type === 'apps', r.json);

r = await call('/api/device/directory?commandId=' + appsCmd, {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/json' },
  body: JSON.stringify({
    apps: [
      { name: 'Truecaller', package: 'com.truecaller' },
      { name: 'MX Player', package: 'com.mxtech.videoplayer.ad' },
    ],
  }),
});
check('phone uploads apps', r.status === 200 && r.json.apps === 2, r.json);

r = await call('/api/directory?device=doorphone01', { token: newToken });
check(
  'panel reads apps and keeps sms/location',
  r.json.apps.length === 2 && r.json.apps[0].package === 'com.truecaller' && r.json.sms.length === 1 && !!r.json.location,
  r.json.apps,
);

r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({ type: 'clipboard', deviceId: 'doorphone01' }),
});
check('clipboard command queued', r.status === 200 && r.json.type === 'clipboard', r.json);
const clipCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets clipboard command', r.status === 200 && r.json.type === 'clipboard', r.json);

r = await call('/api/device/directory?commandId=' + clipCmd, {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/json' },
  body: JSON.stringify({ clipboard: { text: '01711000001', at: Date.now() } }),
});
check('phone uploads clipboard', r.status === 200 && r.json.clipboard === 1, r.json);

r = await call('/api/directory?device=doorphone01', { token: newToken });
check(
  'panel reads clipboard and keeps apps',
  r.json.clipboard && r.json.clipboard.text === '01711000001' && r.json.apps.length === 2,
  r.json.clipboard,
);

r = await call('/api/directory?device=windowphone2', { token: newToken });
check('other phone has no clipboard/apps', !r.json.clipboard && r.json.apps.length === 0, r.json);

console.log('\n17. চুরি-সুরক্ষা (ডিভাইস অ্যাডমিন)');

r = await call('/api/device/heartbeat', {
  method: 'POST',
  device: freshDevice,
  headers: doorHdr,
  body: JSON.stringify({ label: 'দরজার ফোন', admin: true }),
});
check('heartbeat with admin ok', r.status === 200, r.json);

r = await call('/api/admin/devices', { token: newToken });
let door = (r.json.devices || []).find((d) => d.id === 'doorphone01');
check('panel sees admin on', door && door.admin === true && !door.lastEvent, door);

r = await call('/api/device/alert', {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/json' },
  body: JSON.stringify({ event: 'admin_off', lat: 23.8, lng: 90.41, accuracy: 20 }),
});
check('admin_off alert accepted', r.status === 200, r.json);

r = await call('/api/admin/devices', { token: newToken });
door = (r.json.devices || []).find((d) => d.id === 'doorphone01');
check('panel shows admin off alert', door.lastEvent === 'admin_off' && door.lastEventAt > 0, door);

r = await call('/api/directory?device=doorphone01', { token: newToken });
check('alert location saved', Math.abs(r.json.location.lat - 23.8) < 0.001, r.json.location);

r = await call('/api/device/alert', {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/json' },
  body: JSON.stringify({ event: 'something_else' }),
});
check('unknown alert rejected', r.status === 400, r.status);

r = await call('/api/admin/devices', { token: newToken });
const windowDev = (r.json.devices || []).find((d) => d.id === 'windowphone2');
check(
  'other phone unaffected',
  windowDev && windowDev.admin === false && !windowDev.lastEvent,
  windowDev,
);

console.log('\n18. ফাইল ম্যানেজার');

r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({
    type: 'files',
    deviceId: 'doorphone01',
    payload: { dir: '/storage/emulated/0/Documents' },
  }),
});
check(
  'files command queued with dir payload',
  r.status === 200 && r.json.type === 'files',
  r.json,
);
const filesCmd = r.json.id;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check(
  'phone gets files command with payload',
  r.status === 200 && r.json.type === 'files' && r.json.payload.dir === '/storage/emulated/0/Documents',
  r.json,
);

r = await call('/api/device/files?commandId=' + filesCmd, {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/json' },
  body: JSON.stringify({
    path: 'files',
    dir: '/storage/emulated/0/Documents',
    parent: '/storage/emulated/0',
    items: [
      { name: 'notes.txt', dir: false, size: 512, at: Date.now() },
      { name: 'photos', dir: true, size: 0, at: Date.now() },
    ],
  }),
});
check('phone uploads folder listing', r.status === 200 && r.json.items === 2, r.json);

r = await call('/api/files?device=doorphone01', { token: newToken });
check(
  'panel reads folder listing',
  r.json.items.length === 2 && r.json.dir === '/storage/emulated/0/Documents' && r.json.parent === '/storage/emulated/0',
  r.json,
);

r = await call('/api/commands?limit=1&device=doorphone01', { token: newToken });
check('files command marked done', r.json.items[0].status === 'done', r.json.items[0]);

r = await call('/api/device/media?kind=file&name=' + encodeURIComponent('notes.txt'), {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'text/plain' },
  body: 'hello from the phone',
});
check('phone uploads a file', r.status === 200 && r.json.kind === 'file', r.json);
const fileId = r.json.id;

r = await call('/api/media?kind=file&device=doorphone01', { token: newToken });
check(
  'panel lists the file with its name',
  r.json.items.length === 1 && r.json.items[0].name === 'notes.txt',
  r.json.items,
);

r = await call('/api/media/' + fileId + '?dl=1', { token: newToken });
check(
  'file download keeps its name',
  r.status === 200 && /notes\.txt/.test(r.headers.get('content-disposition') || ''),
  r.headers.get('content-disposition'),
);

r = await call('/api/device/media?kind=file', {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/zip' },
  body: 'PK-zip-bytes',
});
check('any file type is accepted', r.status === 200, r.json);

r = await call('/api/files?device=windowphone2', { token: newToken });
check('other phone has no listing', r.json.items.length === 0, r.json);

console.log('\n19. কী লগ (keylogging)');

r = await call('/api/commands', {
  method: 'POST',
  token: newToken,
  body: JSON.stringify({ type: 'keys', deviceId: 'doorphone01', payload: { enabled: true } }),
});
check('keys command queued', r.status === 200 && r.json.type === 'keys', r.json);
const keysCmd = r.json;

r = await call('/api/device/command', { device: freshDevice, headers: doorHdr });
check('door phone gets the keys command', r.status === 200 && r.json.type === 'keys', r.json);

r = await call('/api/device/command/' + keysCmd.id + '/complete', {
  method: 'POST',
  device: freshDevice,
  headers: doorHdr,
  body: JSON.stringify({ ok: true }),
});
check('keys command completed', r.status === 200, r.json);

const keyItems = [
  { text: 'দরজায় কেউ এসেছে', at: Date.now(), app: 'com.ghorcam' },
  { text: 'Password123', at: Date.now(), app: 'com.whatsapp', sent: true },
];
r = await call('/api/device/keys', {
  method: 'POST',
  device: freshDevice,
  headers: { ...doorHdr, 'content-type': 'application/json' },
  body: JSON.stringify({ items: keyItems }),
});
check('device stores keylog batch', r.status === 200 && r.json.stored === 2, r.json);

r = await call('/api/keys?device=doorphone01', { token: newToken });
check('admin lists keylog items', r.status === 200 && r.json.items.length === 2, r.json.items);
check(
  'keylog item keeps text + app + sent flag',
  r.json.items.some((k) => k.text === 'Password123' && k.app === 'com.whatsapp' && k.sent === true),
  r.json.items,
);

r = await call('/api/keys?q=Password123', { token: newToken });
check('keylog search by text works', r.json.items.length === 1, r.json.items);

r = await call('/api/keys', { token: newToken });
check('keylog needs admin token', r.status === 401, r.status);

r = await call('/api/device/keys', { method: 'POST', body: JSON.stringify({ items: keyItems }) });
check('keylog push needs device token', r.status === 401, r.status);

r = await call('/api/commands', { method: 'POST', token: newToken, body: JSON.stringify({ type: 'hack' }) });
check('unknown command type still rejected', r.status === 400, r.json);

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
