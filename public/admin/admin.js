/* Wallo — tableau de bord des autorités. */
(function () {
  'use strict';
  const C = window.WALLO;
  const $ = (id) => document.getElementById(id);
  const REFRESH_MS = 30000;
  const OPEN = ['nouveau', 'pris_en_charge', 'en_cours'];
  const DEFAULT_CENTER = [14.7167, -17.4677]; // Dakar — à adapter
  const sev = (id) => C.SEVERITIES.find((s) => s.id === id) || { color: '#999', short: id };
  const status = (id) => C.STATUSES.find((s) => s.id === id) || { color: '#555', label: id };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const badge = (id) => `<span class="badge" style="background:${status(id).color}">${esc(status(id).label)}</span>`;
  function ago(iso) {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    if (m < 1) return "à l'instant";
    if (m < 60) return `il y a ${m} min`;
    if (m < 1440) return `il y a ${Math.floor(m / 60)} h`;
    return new Date(iso).toLocaleDateString('fr-FR');
  }
  const fmt = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

  let me = null;
  let reports = [];
  let currentId = null;
  let map = null;
  let markers = null;
  let fitted = false;
  let knownIds = null;

  // ---------- API ----------
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'wallo', ...(opts.headers || {}) },
      credentials: 'same-origin',
    });
    if (res.status === 401 && path !== '/api/auth/login') { showLogin(); throw new Error('401'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erreur');
    return data;
  }

  // ---------- Connexion ----------
  function showLogin() {
    $('app-view').hidden = true;
    $('login-view').hidden = false;
    $('username').focus();
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('login-error').hidden = true;
    try {
      me = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: $('username').value, password: $('password').value }) });
      $('password').value = '';
      start();
    } catch (err) {
      $('login-error').textContent = err.message;
      $('login-error').hidden = false;
    }
  });

  $('logout').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    location.reload();
  });

  // ---------- Filtres ----------
  const opt = (v, l) => `<option value="${v}">${esc(l)}</option>`;
  $('f-status').innerHTML = opt('ouverts', 'Ouverts') + opt('', 'Tous les statuts') + C.STATUSES.map((s) => opt(s.id, s.label)).join('');
  $('f-severity').innerHTML = opt('', 'Toutes gravités') + C.SEVERITIES.map((s) => opt(s.id, s.label)).join('');
  $('f-type').innerHTML = opt('', 'Tous types') + C.TYPES.map((t) => opt(t.id, t.label)).join('');
  ['f-status', 'f-severity', 'f-type'].forEach((id) => $(id).addEventListener('change', load));
  let qTimer;
  $('f-q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(load, 300); });

  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    document.querySelectorAll('.tabs [data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    document.querySelector('.layout').dataset.tab = b.dataset.tab;
    if (map) setTimeout(() => map.invalidateSize(), 50);
  });

  // ---------- Chargement ----------
  async function load() {
    const p = new URLSearchParams();
    if ($('f-status').value) p.set('status', $('f-status').value);
    if ($('f-severity').value) p.set('severity', $('f-severity').value);
    if ($('f-type').value) p.set('type', $('f-type').value);
    if ($('f-q').value.trim()) p.set('q', $('f-q').value.trim());
    try {
      const [list, st] = await Promise.all([api('/api/admin/reports?' + p), api('/api/admin/stats')]);
      reports = list;
      renderStats(st);
      renderList();
      renderMap();
      $('refresh-info').textContent = 'Mis à jour ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      document.title = `${st.by_status.nouveau ? `(${st.by_status.nouveau}) ` : ''}Wallo — Centre de suivi`;
    } catch (err) {
      if (err.message !== '401') $('refresh-info').textContent = '⚠ Connexion perdue — nouvel essai dans 30 s';
    }
  }

  function renderStats(s) {
    $('stats').innerHTML = [
      ['crit', s.critical_open, 'Vies en danger (ouverts)'],
      ['', s.by_status.nouveau || 0, 'Nouveaux, à traiter'],
      ['', s.open, 'Ouverts au total'],
      ['', s.people_open, 'Personnes touchées (ouverts)'],
      ['', s.by_status.resolu || 0, 'Résolus'],
    ].map(([cls, n, l]) => `<div class="stat ${cls}"><b>${n}</b><span>${l}</span></div>`).join('');
  }

  function renderList() {
    const ids = new Set(reports.map((r) => r.id));
    const fresh = knownIds ? reports.filter((r) => !knownIds.has(r.id)).map((r) => r.id) : [];
    knownIds = new Set([...(knownIds || []), ...ids]);

    $('rows').innerHTML = reports.map((r) => {
      const s = sev(r.severity);
      const t = C.TYPES.find((x) => x.id === r.type) || { icon: '', label: r.type };
      const cls = [OPEN.includes(r.status) ? '' : 'closed', fresh.includes(r.id) ? 'fresh' : ''].join(' ');
      return `<tr data-id="${r.id}" class="${cls}">
        <td><span class="sev-dot" style="background:${s.color}"></span>${esc(s.short)}</td>
        <td>${t.icon} ${esc(t.label)}${r.people ? ` · ${r.people} pers.` : ''}${r.has_photo ? ' 📷' : ''}</td>
        <td class="loc">${esc(r.location_text || (r.lat != null ? 'Position GPS' : '—'))}<small>${esc(r.code)}${r.excerpt ? ' · ' + esc(r.excerpt) : ''}</small></td>
        <td>${badge(r.status)}</td>
        <td class="small muted" title="${esc(fmt(r.created_at))}">${ago(r.created_at)}</td>
      </tr>`;
    }).join('');
    $('empty').hidden = reports.length > 0;
  }

  $('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) openDetail(Number(tr.dataset.id));
  });

  // ---------- Carte ----------
  function renderMap() {
    if (!window.L) { $('no-gps').textContent = 'Carte indisponible.'; return; }
    if (!map) {
      map = L.map('map').setView(DEFAULT_CENTER, 11);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap',
      }).addTo(map);
      markers = L.layerGroup().addTo(map);
    }
    markers.clearLayers();
    const pts = [];
    let missing = 0;
    // Les plus graves dessinés en dernier pour rester au-dessus.
    [...reports].sort((a, b) => a.severity - b.severity).forEach((r) => {
      if (r.lat == null) { missing++; return; }
      const open = OPEN.includes(r.status);
      const m = L.circleMarker([r.lat, r.lng], {
        radius: 6 + r.severity * 3,
        color: '#fff',
        weight: 2,
        fillColor: open ? sev(r.severity).color : '#9e9e9e',
        fillOpacity: open ? 0.9 : 0.5,
      });
      m.bindTooltip(`${esc(r.code)} · ${esc(C.label(C.TYPES, r.type))}`);
      m.on('click', () => openDetail(r.id));
      m.addTo(markers);
      pts.push([r.lat, r.lng]);
    });
    if (pts.length && !fitted) { map.fitBounds(pts, { padding: [30, 30], maxZoom: 15 }); fitted = true; }
    $('no-gps').textContent = missing ? `${missing} signalement(s) sans GPS (lieu décrit en texte) — voir la liste.` : '';
  }

  // ---------- Détail ----------
  async function openDetail(id) {
    currentId = id;
    $('drawer').hidden = false;
    $('detail').innerHTML = '<p class="muted">Chargement…</p>';
    try {
      renderDetail(await api('/api/admin/reports/' + id));
    } catch (err) {
      $('detail').innerHTML = `<p class="error">${esc(err.message)}</p>`;
    }
  }

  function renderDetail(r) {
    const t = C.TYPES.find((x) => x.id === r.type) || { icon: '', label: r.type };
    const s = sev(r.severity);
    const gps = r.lat != null
      ? `<a href="https://www.google.com/maps?q=${r.lat},${r.lng}" target="_blank" rel="noopener">${r.lat}, ${r.lng}</a>${r.accuracy ? ` (± ${Math.round(r.accuracy)} m)` : ''}`
      : '—';
    $('detail').innerHTML = `
      <h2 id="d-title">${t.icon} ${esc(t.label)}</h2>
      <div>${badge(r.status)} <span class="badge" style="background:${s.color}">${esc(s.label)}</span> <span class="muted small">${esc(r.code)}</span></div>
      <dl class="kv">
        <dt>Reçu</dt><dd>${fmt(r.created_at)} (${ago(r.created_at)})</dd>
        <dt>Lieu / repère</dt><dd>${esc(r.location_text || '—')}</dd>
        <dt>GPS</dt><dd>${gps}</dd>
        <dt>Personnes</dt><dd>${r.people ?? '—'}</dd>
        <dt>Téléphone</dt><dd>${r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : '—'}</dd>
        <dt>Description</dt><dd>${esc(r.description || '—')}</dd>
      </dl>
      ${r.photo ? `<a href="/api/admin/photos/${esc(r.photo)}" target="_blank"><img class="photo" src="/api/admin/photos/${esc(r.photo)}" alt="Photo du signalement" loading="lazy"></a>` : ''}
      <h3>Changer le statut</h3>
      <div class="actions">${C.STATUSES.map((st) =>
        `<button class="btn small" data-status="${st.id}" aria-current="${st.id === r.status}">${esc(st.label)}</button>`).join('')}</div>
      <form class="note-form" id="note-form">
        <textarea id="note" rows="2" maxlength="1000" placeholder="Note (équipe envoyée, consignes, doublon de…)"></textarea>
        <label><input type="checkbox" id="note-public"> Visible par le citoyen (via son code de suivi)</label>
        <button class="btn primary" type="submit">Ajouter la note</button>
      </form>
      <h3>Historique</h3>
      <ul class="timeline">${r.events.map((e) => `<li>
        <span class="muted small">${fmt(e.created_at)} · ${esc(e.user_name || 'Citoyen')}</span><br>
        ${e.kind === 'created' ? 'Signalement reçu' : e.kind === 'status' ? `Statut → <b>${esc(status(e.status).label)}</b>` : 'Note'}
        ${e.note ? `<div>${esc(e.note)}</div>` : ''}${e.is_public ? '<span class="pub">public</span>' : ''}
      </li>`).join('')}</ul>`;
  }

  async function postEvent(body) {
    try {
      renderDetail(await api(`/api/admin/reports/${currentId}/events`, { method: 'POST', body: JSON.stringify(body) }));
      load();
    } catch (err) {
      if (err.message !== '401') alert(err.message);
    }
  }

  $('detail').addEventListener('click', (e) => {
    const b = e.target.closest('[data-status]');
    if (!b || b.getAttribute('aria-current') === 'true') return;
    const note = $('note').value.trim();
    postEvent({ status: b.dataset.status, note: note || null, is_public: $('note-public').checked });
  });
  $('detail').addEventListener('submit', (e) => {
    if (e.target.id !== 'note-form') return;
    e.preventDefault();
    const note = $('note').value.trim();
    if (note) postEvent({ note, is_public: $('note-public').checked });
  });

  function closeDrawer() { $('drawer').hidden = true; currentId = null; }
  $('drawer').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeDrawer(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('drawer').hidden) closeDrawer(); });

  // ---------- Démarrage ----------
  let timer;
  function start() {
    $('login-view').hidden = true;
    $('app-view').hidden = false;
    $('me').textContent = me.name;
    load();
    clearInterval(timer);
    timer = setInterval(load, REFRESH_MS);
  }

  api('/api/auth/me').then((u) => { me = u; start(); }).catch(() => {});
})();
