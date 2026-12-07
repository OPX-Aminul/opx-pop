/* GhorCam admin panel — talk to the Cloudflare Worker API */
(() => {
  'use strict';

  const LS = { server: 'gc_server', token: 'gc_token' };
  const $ = (id) => document.getElementById(id);

  const state = {
    server: '',
    token: '',
    setup: false,
    kind: 'all',
    items: [],
    nextBefore: null,
    lbItem: null,
    timer: null,
    watching: null,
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
    const sameDay = d.toDateString() === now.toDateString();
    const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    if (sameDay) return time;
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
    const s = Number(sec) || 0;
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const r = s % 60;
    return r ? `${m}m ${r}s` : `${m}m`;
  }

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ─────────────────────────────── api ─────────────────────────────── */

  async function api(path, opts = {}) {
    if (!state.server) throw new Error('সার্ভার URL দিন');
    const headers = Object.assign({}, opts.headers || {});
    if (state.token) headers.authorization = `Bearer ${state.token}`;
    let body = opts.body;
    if (opts.json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.json);
    }
    const res = await fetch(state.server + path, { method: opts.method || 'GET', headers, body });
    if (res.status === 401) {
      state.token = '';
      localStorage.removeItem(LS.token);
      showAuth(false);
      throw new Error('লগইন দরকার');
    }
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

  const mediaUrl = (item) => `${state.server}/api/media/${item.id}?t=${encodeURIComponent(state.token)}`;

  /* ─────────────────────────────── views ───────────────────────────── */

  function showAuth(isSetup) {
    state.setup = !!isSetup;
    $('view-auth').classList.remove('hidden');
    $('view-main').classList.add('hidden');
    $('pw2-wrap').classList.toggle('hidden', !isSetup);
    $('pw-label').textContent = isSetup ? 'নতুন পাসওয়ার্ড' : 'পাসওয়ার্ড';
    $('btn-auth').textContent = isSetup ? 'পাসওয়ার্ড সেট করুন' : 'লগইন';
    $('auth-hint').textContent = isSetup
      ? 'প্রথমবার: একটা অ্যাডমিন পাসওয়ার্ড ঠিক করুন (কমপক্ষে ৬ অক্ষর)।'
      : 'অ্যাডমিন পাসওয়ার্ড দিয়ে লগইন করুন।';
    $('in-server').value = state.server;
    $('auth-error').classList.add('hidden');
  }

  function showMain() {
    $('view-auth').classList.add('hidden');
    $('view-main').classList.remove('hidden');
    $('set-server').textContent = state.server;
    $('set-server-input').value = state.server;
    $('in-server2').value = state.server;
    startPolling();
  }

  /* ──────────────────────────────── auth ──────────────────────────────── */

  async function doAuth() {
    const errEl = $('auth-error');
    errEl.classList.add('hidden');
    const server = $('in-server').value.trim().replace(/\/+$/, '');
    const pw = $('in-password').value;
    if (!server) return fail('সার্ভার URL দিন');
    if (!pw) return fail('পাসওয়ার্ড দিন');
    if (state.setup && pw !== $('in-password2').value) return fail('দুইবার একই পাসওয়ার্ড দিন');
    state.server = server;
    localStorage.setItem(LS.server, server);

    const btn = $('btn-auth');
    btn.disabled = true;
    try {
      const data = await api(state.setup ? '/api/setup' : '/api/login', {
        method: 'POST',
        json: { password: pw },
      });
      state.token = data.token;
      localStorage.setItem(LS.token, data.token);
      $('in-password').value = '';
      $('in-password2').value = '';
      showMain();
      await refreshOverview();
      await refreshGallery(true);
      loadNotifications().catch(() => {});
      toast(state.setup ? 'পাসওয়ার্ড সেট হয়েছে' : 'লগইন হয়েছে');
      state.setup = false;
    } catch (e) {
      fail(e.message);
    } finally {
      btn.disabled = false;
    }

    function fail(msg) {
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    }
  }

  function logout() {
    localStorage.removeItem(LS.token);
    state.token = '';
    stopPolling();
    showAuth(false);
  }

  /* ─────────────────────────────── polling ─────────────────────────────── */

  function startPolling() {
    stopPolling();
    state.timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        await refreshOverview();
        await pollGallery();
        await loadNotifications(true);
      } catch {
        /* offline — ignore */
      }
    }, 8000);
  }

  function stopPolling() {
    clearInterval(state.timer);
    state.timer = null;
    clearInterval(state.watching);
    state.watching = null;
  }

  /* ─────────────────────────────── overview ─────────────────────────────── */

  async function refreshOverview() {
    const data = await api('/api/admin/overview');
    const chip = $('dev-chip');
    if (data.device && data.device.online) {
      chip.textContent = `ফোন: অনলাইন · ${fmtAgo(data.device.lastSeen)}`;
      chip.classList.add('on');
    } else if (data.device) {
      chip.textContent = `ফোন: অফলাইন · ${fmtAgo(data.device.lastSeen)}`;
      chip.classList.remove('on');
    } else {
      chip.textContent = 'ফোন: এখনো সংযুক্ত হয়নি';
      chip.classList.remove('on');
    }

    $('set-server').textContent = state.server;
    $('set-bytes').textContent = `${fmtBytes(data.bytes)} · ${data.counts.photo} ছবি, ${data.counts.video} ভিডিও, ${data.counts.audio} অডিও`;
    $('set-token-input').value = data.deviceToken || '';
    $('gal-count').textContent = `${data.counts.photo + data.counts.video + data.counts.audio} আইটেম`;
    return data;
  }

  /* ─────────────────────────────── gallery ─────────────────────────────── */

  async function refreshGallery(reset, silent) {
    const qs = new URLSearchParams({ limit: '30' });
    if (state.kind !== 'all') qs.set('kind', state.kind);
    if (!reset && state.nextBefore) qs.set('before', String(state.nextBefore));
    const data = await api('/api/media?' + qs.toString());
    const items = data.items || [];
    if (reset) {
      state.items = items;
      state.nextBefore = data.nextBefore;
      state.newestTs = items.length ? items[0].created_at : 0;
    } else {
      state.items = state.items.concat(items);
      state.nextBefore = data.nextBefore;
    }
    renderGallery();
    if (!silent && !reset) toast('আরও লোড হয়েছে');
  }

  /**
   * লাইভ পোলিং: শুধু নতুন ফাইলগুলো চায় (after=...), তাই D1-এ প্রতি বার
   * ৩০টা সারি পড়ার বদলে সাধারণত ০ বা ১টা সারি পড়া হয়।
   */
  async function pollGallery() {
    if (!state.newestTs) {
      await refreshGallery(true, true);
      return;
    }
    const qs = new URLSearchParams({ after: String(state.newestTs), limit: '50' });
    if (state.kind !== 'all') qs.set('kind', state.kind);
    const data = await api('/api/media?' + qs.toString());
    const items = data.items || [];
    if (!items.length) return;

    state.items = items.concat(state.items);
    state.newestTs = items[0].created_at;
    state.freshIds = new Set(items.map((i) => i.id));
    renderGallery();
    toast(`${items.length} টি নতুন ফাইল এসেছে`);
  }

  /** থাম্বনেইলের URL — গ্যালারির গ্রিডে শুধু এটাই লোড হয় (কয়েক KB)। */
  const thumbUrl = (item) =>
    `${state.server}/api/media/${item.id}/thumb?t=${encodeURIComponent(state.token)}`;

  function renderGallery() {
    const grid = $('gal-grid');
    $('gal-empty').classList.toggle('hidden', state.items.length > 0);
    $('btn-more').classList.toggle('hidden', !state.nextBefore);

    grid.innerHTML = state.items
      .map((it) => {
        const label = it.kind === 'photo' ? 'ছবি' : it.kind === 'video' ? 'ভিডিও' : 'অডিও';
        const tag =
          it.source === 'motion' ? 'মোশন' : it.source === 'phone_gallery' ? 'ফোন গ্যালারি' : '';
        const fresh = state.freshIds && state.freshIds.has(it.id) ? ' fresh' : '';
        const dlBtn = `<a class="tile-dl" href="#" data-dl="${esc(it.id)}" title="ডাউনলোড">⬇</a>`;

        let tile;
        if (it.kind === 'video' && !it.thumb_key) {
          // থাম্বনেইল না থাকলে পুরো ভিডিও লোড না করে প্লেসহোল্ডার দেখাই
          tile = `<div class="tile audio-tile${fresh}">
            <span class="big">▶</span>
            <span class="dur">${esc(fmtTime(it.created_at))}</span>
            <span class="badge">ভিডিও</span>
            ${dlBtn}
          </div>`;
        } else if (it.kind === 'audio') {
          tile = `<div class="tile audio-tile${fresh}">
            <span class="big">🎙️</span>
            <span class="dur">${esc(fmtDur(it.duration))} · ${esc(fmtTime(it.created_at))}</span>
            <span class="badge">অডিও</span>
            ${dlBtn}
          </div>`;
        } else {
          const thumb = it.thumb_key || it.source === 'phone_gallery'
            ? thumbUrl(it)
            : mediaUrl(it);
          const badge = it.kind === 'video' ? `▶ ${label}` : label;
          tile = `<div class="tile${fresh}">
            <img loading="lazy" src="${esc(thumb)}" alt="${esc(label)}" onerror="this.style.opacity=0.2">
            <span class="badge">${badge}${tag ? ' · ' + tag : ''}</span>
            <span class="time">${esc(fmtTime(it.created_at))}</span>
            ${dlBtn}
          </div>`;
        }

        const name = it.name || (it.kind === 'photo' ? 'ছবি' : it.kind === 'video' ? 'ভিডিও' : 'অডিও');
        return `<div class="cell" data-id="${esc(it.id)}">
          ${tile}
          <div class="cell-name" title="${esc(name)}">${esc(name)}</div>
        </div>`;
      })
      .join('');
  }

  /** গ্যালারির আসল ফাইল দরকার হলে ফোনকে বলে আনি, তারপর অপেক্ষা করি। */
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

  /** প্রিভিউ/ডাউনলোড শেষ — সার্ভার থেকে আসল ফাইলটা মুছে ফেলি। */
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
      a.href = mediaUrl(item) + '&dl=1';
      a.download = item.name || `${item.kind}-${item.id}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('ডাউনলোড শুরু হয়েছে');
      if (item.source === 'phone_gallery') {
        setTimeout(() => releaseIfGallery(item), 20000);
      }
    } catch (e) {
      toast(e.message);
    }
  }

  /* ─────────────────────────────── lightbox ─────────────────────────────── */

  function paintMedia(item) {
    const box = $('lb-media');
    const src = mediaUrl(item) + '&v=' + Date.now();
    if (item.kind === 'photo') {
      box.innerHTML = `<img src="${esc(src)}" alt="ছবি">`;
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
    $('lb-download').href = mediaUrl(item) + '&dl=1';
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
        if (state.lbItem !== item) return; // এর মধ্যে বন্ধ করে দেওয়া হয়েছে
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
    // প্রিভিউ বন্ধ → সার্ভার/R2 থেকে আসল ফাইলটা মুছে ফেলা হয়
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
      await refreshGallery(true, true);
      await refreshOverview();
    } catch (e) {
      toast('ডিলিট হয়নি: ' + e.message);
    }
  }

  /* ─────────────────────────────── commands ─────────────────────────────── */

  async function sendCommand(type, camera, duration) {
    try {
      const cmd = await api('/api/commands', { method: 'POST', json: { type, camera, duration } });
      $('cmd-status').textContent = 'কমান্ড পাঠানো হয়েছে — ফোনের সাড়ার অপেক্ষা…';
      toast('কমান্ড পাঠানো হয়েছে');
      watchCommand(cmd.id);
    } catch (e) {
      toast('পাঠানো যায়নি: ' + e.message);
    }
  }

  function watchCommand(id) {
    clearInterval(state.watching);
    const started = Date.now();
    state.watching = setInterval(async () => {
      if (Date.now() - started > 4 * 60 * 1000) {
        clearInterval(state.watching);
        $('cmd-status').textContent = 'সাড়া পাওয়া যায়নি — ফোন অনলাইন কিনা দেখুন';
        return;
      }
      try {
        const data = await api('/api/commands?limit=1');
        const cmd = data.items && data.items[0];
        if (!cmd || cmd.id !== id) return;
        if (cmd.status === 'done') {
          clearInterval(state.watching);
          $('cmd-status').textContent = 'সম্পন্ন ✅';
          toast('ফাইল চলে এসেছে');
          await refreshGallery(true, true);
          await refreshOverview();
        } else if (cmd.status === 'failed' || cmd.status === 'cancelled') {
          clearInterval(state.watching);
          $('cmd-status').textContent = 'ব্যর্থ: ' + (cmd.error || cmd.status);
          toast('কমান্ড ব্যর্থ: ' + (cmd.error || cmd.status));
        } else if (cmd.status === 'running') {
          $('cmd-status').textContent = 'ফোন কাজ করছে…';
        }
      } catch {
        /* ignore */
      }
    }, 2500);
  }

  /* ──────────────────────────── notifications ──────────────────────────── */

  async function loadNotifications(silent) {
    const q = ($('notif-q').value || '').trim();
    const qs = new URLSearchParams({ limit: '100' });
    if (q) qs.set('q', q);
    const data = await api('/api/notifications?' + qs.toString());
    const items = data.items || [];

    if (state.notifBaseline === undefined) state.notifBaseline = Date.now();
    const fresh = items.filter((i) => i.posted_at >= state.notifBaseline).length;

    $('notif-count').textContent = fresh ? `${items.length} টি · ${fresh} নতুন` : `${items.length} টি`;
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

  let notifSearchTimer = null;

  /* ─────────────────────────────── boot ─────────────────────────────── */

  function guessServer() {
    const saved = (localStorage.getItem(LS.server) || '').trim().replace(/\/+$/, '');
    if (saved) return saved;
    if (location.protocol.startsWith('http') && !/^(localhost|127\.|0\.0\.0\.0)/.test(location.hostname)) {
      return location.origin;
    }
    return '';
  }

  async function boot() {
    state.server = guessServer();
    state.token = localStorage.getItem(LS.token) || '';

    if (state.token && state.server) {
      try {
        await api('/api/admin/overview');
        showMain();
        await refreshOverview();
        await refreshGallery(true);
        return;
      } catch {
        /* fall through to auth */
      }
    }

    showAuth(false);
    if (state.server) {
      try {
        const h = await fetch(state.server + '/api/health').then((r) => r.json());
        if (h && h.setup === false) showAuth(true);
      } catch {
        /* server not reachable — leave login form */
      }
    }
  }

  /* ─────────────────────────────── wiring ─────────────────────────────── */

  function wire() {
    $('btn-auth').addEventListener('click', doAuth);
    $('in-password').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doAuth();
    });
    $('in-password2').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doAuth();
    });
    $('btn-logout').addEventListener('click', logout);

    document.querySelectorAll('[data-act="photo"]').forEach((b) =>
      b.addEventListener('click', () => sendCommand('photo', b.dataset.cam, 0)),
    );
    $('btn-video').addEventListener('click', () =>
      sendCommand('video', 'back', Number($('in-video-dur').value)),
    );
    $('btn-audio').addEventListener('click', () =>
      sendCommand('audio', 'back', Number($('in-audio-dur').value)),
    );

    $('gal-tabs').addEventListener('click', (e) => {
      const t = e.target.closest('.tab');
      if (!t) return;
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      state.kind = t.dataset.kind;
      state.nextBefore = null;
      state.newestTs = 0;
      state.freshIds = null;
      refreshGallery(true, true).catch((err) => toast(err.message));
    });

    $('gal-grid').addEventListener('click', (e) => {
      const dl = e.target.closest('.tile-dl');
      const cell = e.target.closest('.cell');
      if (!cell) return;
      const item = state.items.find((i) => i.id === cell.dataset.id);
      if (!item) return;
      if (dl) {
        e.preventDefault();
        downloadItem(item);
        return;
      }
      openLightbox(item);
    });

    $('btn-more').addEventListener('click', () =>
      refreshGallery(false).catch((err) => toast(err.message)),
    );

    $('notif-q').addEventListener('input', () => {
      clearTimeout(notifSearchTimer);
      notifSearchTimer = setTimeout(() => loadNotifications().catch(() => {}), 400);
    });

    $('btn-notif-clear').addEventListener('click', async () => {
      if (!confirm('সব নোটিফিকেশন মুছে ফেলবেন?')) return;
      try {
        await api('/api/notifications', { method: 'DELETE' });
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

    document.querySelectorAll('[data-copy]').forEach((b) =>
      b.addEventListener('click', async () => {
        const input = $(b.dataset.copy);
        try {
          await navigator.clipboard.writeText(input.value);
          toast('কপি হয়েছে');
        } catch {
          input.select();
          document.execCommand('copy');
          toast('কপি হয়েছে');
        }
      }),
    );

    $('btn-rotate').addEventListener('click', async () => {
      if (!confirm('নতুন টোকেন বানালে পুরোনো টোকেন আর কাজ করবে না, অ্যাপে আবার বসাতে হবে। চালিয়ে যাবেন?')) return;
      try {
        const data = await api('/api/admin/device-token/rotate', { method: 'POST' });
        $('set-token-input').value = data.deviceToken;
        toast('নতুন টোকেন তৈরি হয়েছে — অ্যাপে বসান');
      } catch (e) {
        toast(e.message);
      }
    });

    $('btn-pw').addEventListener('click', async () => {
      const cur = $('pw-old').value;
      const next = $('pw-new').value;
      if (!cur || next.length < 6) return toast('কমপক্ষে ৬ অক্ষরের নতুন পাসওয়ার্ড দিন');
      try {
        const data = await api('/api/admin/password', {
          method: 'POST',
          json: { currentPassword: cur, newPassword: next },
        });
        state.token = data.token;
        localStorage.setItem(LS.token, data.token);
        $('pw-old').value = '';
        $('pw-new').value = '';
        toast('পাসওয়ার্ড বদলানো হয়েছে');
      } catch (e) {
        toast(e.message);
      }
    });

    $('btn-server-save').addEventListener('click', () => {
      const v = $('in-server2').value.trim().replace(/\/+$/, '');
      if (!v.startsWith('http')) return toast('সঠিক URL দিন');
      state.server = v;
      localStorage.setItem(LS.server, v);
      $('set-server').textContent = v;
      $('set-server-input').value = v;
      toast('সার্ভার URL সেভ হয়েছে');
      refreshOverview().catch(() => {});
      refreshGallery(true, true).catch(() => {});
    });
  }

  wire();
  boot().catch((e) => {
    console.error(e);
    showAuth(false);
  });
})();
