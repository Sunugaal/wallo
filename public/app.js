/* Wallo — application citoyenne. Sans framework : léger sur 2G/3G et téléphones d'entrée de gamme. */
(function () {
  'use strict';
  const C = window.WALLO;
  const $ = (id) => document.getElementById(id);
  const OUTBOX = 'wallo.outbox'; // signalements en attente d'envoi
  const MINE = 'wallo.mine';     // codes des signalements envoyés depuis ce téléphone

  const state = { type: null, severity: null, gps: null, photo: null };

  // ---------- Stockage local (tolérant aux erreurs : navigation privée, quota plein) ----------
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } },
    set(k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
    },
  };

  const uuid = () =>
    (crypto.randomUUID && crypto.randomUUID()) ||
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (iso) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  // ---------- Rendu initial ----------
  $('sos-links').innerHTML = C.EMERGENCY_NUMBERS.map((n) => `<a href="tel:${esc(n.number)}">${esc(n.label)} ${esc(n.number)}</a>`).join('');

  $('types').innerHTML = C.TYPES.map((t) =>
    `<button type="button" class="tile" data-type="${t.id}" aria-pressed="false"><span class="ic" aria-hidden="true">${t.icon}</span>${esc(t.label)}</button>`).join('');
  $('types').addEventListener('click', (e) => {
    const b = e.target.closest('[data-type]');
    if (!b) return;
    state.type = b.dataset.type;
    $('types').querySelectorAll('[data-type]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    // Personnes bloquées / évacuation : on pré-sélectionne « Vie en danger ».
    if (!state.severity && (state.type === 'personne_bloquee' || state.type === 'evacuation')) selectSeverity(3);
  });

  $('severities').innerHTML = C.SEVERITIES.map((s) =>
    `<button type="button" data-sev="${s.id}" aria-pressed="false" style="border-left-color:${s.color}">${esc(s.label)}</button>`).join('');
  function selectSeverity(id) {
    state.severity = id;
    $('severities').querySelectorAll('[data-sev]').forEach((x) => {
      const on = Number(x.dataset.sev) === id;
      x.setAttribute('aria-pressed', String(on));
      x.style.background = on ? x.style.borderLeftColor : '';
    });
  }
  $('severities').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sev]');
    if (b) selectSeverity(Number(b.dataset.sev));
  });

  // ---------- Géolocalisation ----------
  $('gps-btn').addEventListener('click', () => {
    const st = $('gps-status');
    if (!navigator.geolocation) { st.textContent = 'GPS indisponible : décrivez le lieu ci-dessous.'; return; }
    st.className = 'hint';
    st.textContent = 'Recherche de votre position… (cela peut prendre 30 s)';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.gps = { lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6), accuracy: Math.round(pos.coords.accuracy) };
        st.className = 'hint ok';
        st.textContent = `✔ Position enregistrée (précision ± ${state.gps.accuracy} m)`;
      },
      () => {
        st.textContent = 'Position introuvable. Activez la localisation ou décrivez le lieu ci-dessous.';
      },
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 120000 }
    );
  });

  // ---------- Photo : redimensionnée et compressée sur le téléphone (~100 Ko au lieu de 3-5 Mo) ----------
  $('photo').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      state.photo = await compressImage(file, 1024, 0.6);
      $('photo-preview').hidden = false;
      $('photo-preview').innerHTML = `<img src="${state.photo}" alt="Aperçu"><button type="button" id="photo-del">Retirer</button>`;
      $('photo-del').onclick = () => { state.photo = null; $('photo').value = ''; $('photo-preview').hidden = true; };
    } catch {
      showError('Impossible de lire cette photo.');
    }
  });

  function compressImage(file, maxSide, quality) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  // ---------- Soumission : on enregistre d'abord localement, puis on envoie ----------
  function showError(msg) {
    $('form-error').textContent = msg;
    $('form-error').hidden = !msg;
    if (msg) $('form-error').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  $('report-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const locationText = $('location_text').value.trim();
    if (!state.type) return showError('Choisissez ce qui se passe (étape 1).');
    if (!state.severity) return showError('Choisissez la gravité (étape 2).');
    if (!state.gps && !locationText) return showError('Indiquez votre position ou un lieu / repère (étape 3).');

    const report = {
      client_id: uuid(),
      type: state.type,
      severity: state.severity,
      people: $('people').value,
      description: $('description').value.trim(),
      location_text: locationText,
      phone: $('phone').value.trim(),
      ...(state.gps || {}),
      photo: state.photo,
      queued_at: new Date().toISOString(),
    };

    const outbox = store.get(OUTBOX);
    outbox.push(report);
    if (!store.set(OUTBOX, outbox)) {
      // Quota plein : on retente sans la photo plutôt que de perdre le signalement.
      report.photo = null;
      store.set(OUTBOX, outbox);
    }

    $('submit-btn').disabled = true;
    $('submit-btn').textContent = 'Envoi…';
    const result = await sendOne(report);
    $('submit-btn').disabled = false;
    $('submit-btn').textContent = 'Envoyer le signalement';
    renderNet();
    renderMine();

    if (result.error) return showError(result.error);
    showDone(result.code);
    resetForm();
  });

  /** Envoie un signalement de la file. Retourne {code}, {queued} ou {error}. */
  async function sendOne(report) {
    if (!navigator.onLine) return { queued: true };
    try {
      const { queued_at, ...body } = report;
      const res = await fetch('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        removeFromOutbox(report.client_id);
        const mine = store.get(MINE).filter((m) => m.code !== data.code);
        mine.unshift({ code: data.code, type: report.type, at: report.queued_at });
        store.set(MINE, mine.slice(0, 20));
        renderMine();
        return { code: data.code };
      }
      if (res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408) {
        // Erreur définitive (données refusées) : on retire de la file pour ne pas bloquer.
        removeFromOutbox(report.client_id);
        return { error: data.error || 'Signalement refusé.' };
      }
      return { queued: true };
    } catch {
      return { queued: true }; // réseau coupé : on réessaiera
    }
  }

  function removeFromOutbox(clientId) {
    store.set(OUTBOX, store.get(OUTBOX).filter((r) => r.client_id !== clientId));
  }

  let syncing = false;
  async function syncOutbox() {
    if (syncing || !navigator.onLine) return;
    syncing = true;
    for (const r of store.get(OUTBOX)) await sendOne(r);
    syncing = false;
    renderNet();
    renderMine();
  }

  function showDone(code) {
    $('view-form').hidden = true;
    $('view-done').hidden = false;
    if (code) {
      $('done-title').textContent = 'Signalement envoyé';
      $('done-text').textContent = 'Les autorités ont reçu votre signalement.';
      $('done-code').textContent = code;
    } else {
      $('done-title').textContent = 'Signalement enregistré';
      $('done-text').textContent = "Pas de connexion pour l'instant. Il sera envoyé automatiquement dès que le réseau revient — gardez l'application ouverte si possible. En cas de danger immédiat, appelez le 18.";
      $('done-code').textContent = '—';
    }
    window.scrollTo(0, 0);
  }

  function resetForm() {
    $('report-form').reset();
    state.type = state.severity = state.gps = state.photo = null;
    document.querySelectorAll('[aria-pressed]').forEach((b) => { b.setAttribute('aria-pressed', 'false'); b.style.background = ''; });
    $('gps-status').textContent = '';
    $('photo-preview').hidden = true;
  }

  $('new-btn').addEventListener('click', () => {
    $('view-done').hidden = true;
    $('view-form').hidden = false;
    window.scrollTo(0, 0);
  });

  // ---------- Suivi ----------
  function statusBadge(id) {
    const s = C.STATUSES.find((x) => x.id === id) || { label: id, color: '#555' };
    return `<span class="badge" style="background:${s.color}">${esc(s.label)}</span>`;
  }

  async function track(code) {
    const out = $('track-result');
    out.innerHTML = '<p class="hint">Chargement…</p>';
    try {
      const res = await fetch('/api/reports/track/' + encodeURIComponent(code.trim().toUpperCase()));
      const d = await res.json();
      if (!res.ok) { out.innerHTML = `<p class="error">${esc(d.error || 'Introuvable')}</p>`; return; }
      out.innerHTML = `<div class="track-card"><strong>${esc(d.code)}</strong> · ${esc(C.label(C.TYPES, d.type))}<br>${statusBadge(d.status)}
        <ol>${d.timeline.map((e) => `<li>${fmt(e.created_at)} — ${e.status ? esc(C.label(C.STATUSES, e.status)) : ''}${e.note ? ' : ' + esc(e.note) : ''}</li>`).join('')}</ol></div>`;
    } catch {
      out.innerHTML = '<p class="error">Pas de connexion. Réessayez plus tard.</p>';
    }
  }

  $('track-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if ($('track-code').value.trim()) track($('track-code').value);
  });

  function renderMine() {
    const pending = store.get(OUTBOX).map((r) =>
      `<li><span>${esc(C.label(C.TYPES, r.type))} · ${fmt(r.queued_at)}</span><span class="badge pending">En attente de réseau</span></li>`);
    const sent = store.get(MINE).map((m) =>
      `<li><span><button type="button" data-code="${esc(m.code)}">${esc(m.code)}</button> ${esc(C.label(C.TYPES, m.type))}</span><span class="hint">${fmt(m.at)}</span></li>`);
    $('mine').innerHTML = pending.concat(sent).join('') || '<li class="hint">Aucun signalement depuis ce téléphone.</li>';
  }
  $('mine').addEventListener('click', (e) => {
    const b = e.target.closest('[data-code]');
    if (b) { $('track-code').value = b.dataset.code; track(b.dataset.code); }
  });

  // ---------- Réseau ----------
  function renderNet() {
    const n = store.get(OUTBOX).length;
    const el = $('net');
    el.className = 'net' + (navigator.onLine ? '' : ' off');
    el.textContent = navigator.onLine ? (n ? `${n} en attente…` : 'En ligne') : `Hors ligne${n ? ` · ${n} en attente` : ''}`;
  }
  window.addEventListener('online', syncOutbox);
  window.addEventListener('offline', renderNet);
  setInterval(syncOutbox, 30000);

  renderNet();
  renderMine();
  syncOutbox();

  const params = new URLSearchParams(location.search);
  if (params.get('code')) { $('track-code').value = params.get('code'); track(params.get('code')); }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
