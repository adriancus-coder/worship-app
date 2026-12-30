'use strict';

// Admin settings (/settings, owner only): the default chord notation, the default colour
// theme, the default projector backgrounds with each background's readability, and the
// church logo shown by the projector.

(function () {
  const { api, el, setTitle } = window.PAGE;
  const { t } = window.I18N;
  const $ = (id) => document.getElementById(id);
  const MAX_BYTES = 2 * 1024 * 1024;
  const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

  function message(text, kind) {
    $('logo-message').className = `message${kind ? ` ${kind}` : ''}`;
    $('logo-message').textContent = text || '';
  }

  function renderLogo(logo) {
    $('logo-image').hidden = !logo;
    $('logo-empty').hidden = Boolean(logo);
    $('logo-remove').hidden = !logo;
    if (logo) $('logo-image').src = logo.url;
    else $('logo-image').removeAttribute('src');
  }

  function renderNotation(notation) {
    for (const button of document.querySelectorAll('[data-notation]')) {
      button.setAttribute('aria-pressed', String(button.dataset.notation === notation));
    }
  }

  // The 'screens' right (not the owner) gets the projector's defaults only: the Proiector
  // group alone, no tab bar.
  let projectorOnly = false;
  function limitToProjector() {
    projectorOnly = true;
    $('settings-tabs').hidden = true;
    for (const name of ['general', 'advanced']) $(`settings-${name}`).hidden = true;
    $('settings-projector').hidden = false;
  }

  async function load() {
    const res = await api('/api/settings');
    if (!res.ok) return message(res.body.error || t('common.networkError'), 'error');
    if (res.body.scope === 'projector') limitToProjector();
    renderLogo(res.body.logo);
    renderClock(res.body.clock);
    renderMargin(res.body.safeMargin);
    renderTimeFormat(res.body.timeFormat);
    renderSongKey(res.body.songKey);
    renderChordsShow(res.body.chordsShow);
    await renderBackgrounds(res.body.backgroundDefaults || {});
    if (projectorOnly) return;
    renderNotation(res.body.chordNotationDefault);
    renderThemeDefault(res.body.themeDefault);
    renderPaletteDefault(res.body.paletteDefault);
    renderService(res.body.service);
    renderEmail(res.body.email);
    renderPexels(res.body.pexels);
    renderBridgeAuto(res.body.bridgeAuto);
    renderBridgePrograms(res.body.bridgePrograms);
    renderAi(res.body.ai);
    loadPairing();
    renderBackup(res.body.backup);
    renderStorage(res.body.storage);
  }

  // --- storage: the app's data out of the whole disk; the reserved free share shaded ---

  let storageInfo = null;
  const mbText = (bytes) => `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;

  function renderStorage(info) {
    storageInfo = info || storageInfo;
    if (!storageInfo) return;
    const { dataBytes, diskBytes, freeBytes, minFreePct } = storageInfo;
    const used = t('settings.storageUsed', { used: mbText(dataBytes), total: mbText(diskBytes) });
    $('storage-used').textContent = used;
    $('storage-bar').setAttribute('aria-label', used);
    const pct = diskBytes ? Math.min(100, (dataBytes / diskBytes) * 100) : 0;
    $('storage-fill').style.width = `${pct.toFixed(2)}%`;
    $('storage-bar').classList.toggle('high', pct > 70);
    $('storage-reserve').style.width = `${minFreePct}%`;
    $('storage-hint').textContent = t('settings.storageHint', { pct: minFreePct, free: mbText(freeBytes) });
  }

  // --- backup: the last download and the button (GET /api/backup streams the .zip) ---

  let backupInfo = null;
  const sizeText = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

  function renderBackup(info) {
    backupInfo = info || backupInfo;
    const last = backupInfo && backupInfo.lastAt;
    $('backup-last').textContent = last
      ? t('settings.backupLast', {
        date: new Date(last).toLocaleString(window.I18N.lang === 'ro' ? 'ro-RO' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
        size: sizeText(backupInfo.lastBytes || 0),
      })
      : t('settings.backupNever');
  }

  // The browser downloads it; the date and size shown here follow once the server has it.
  $('backup-download').addEventListener('click', () => {
    $('backup-message').className = 'message';
    $('backup-message').textContent = t('settings.backupStarted');
    const refresh = async () => {
      const res = await api('/api/settings').catch(() => null);
      if (res && res.ok) renderBackup(res.body.backup);
    };
    setTimeout(refresh, 4000);
    setTimeout(refresh, 15000);
  });

  // --- backgrounds: the church defaults and each background's readability ---

  const BG = window.BG_PICKER;
  const DEFAULT_TYPES = { song: 'defaultSong', verse: 'defaultVerse', announcement: 'defaultAnnouncement' };
  const bg = { defaults: {}, items: [], selected: null, timer: null, view: null };

  function bgMessage(id, text, kind) {
    $(id).className = `message${kind ? ` ${kind}` : ''}`;
    $(id).textContent = text || '';
  }

  async function renderBackgrounds(defaults) {
    bg.defaults = defaults;
    bg.items = await BG.list(true);
    $('bg-defaults').replaceChildren(...Object.entries(DEFAULT_TYPES).map(([type, key]) => BG.field({
      id: `bg-default-${type}`, label: t(`background.${key}`), value: defaults[type] || null, noneValue: null,
      onChange: async (choice) => {
        const res = await api('/api/settings/backgrounds', { method: 'PUT', body: { [type]: choice } });
        if (res.ok) bg.defaults = res.body.backgroundDefaults;
        bgMessage('bg-defaults-message', res.ok ? t('background.defaultsSaved') : res.body.error || t('common.networkError'), res.ok ? 'success' : 'error');
      },
    }).node));
    const empty = bg.items.length === 0;
    $('bg-read-empty').hidden = !empty;
    document.querySelector('.bg-read-controls').hidden = empty;
    $('bg-read-preview').hidden = empty;
    if (empty) return;
    if (!bg.items.some((m) => m.id === bg.selected)) bg.selected = bg.items[0].id;
    $('bg-read-select').replaceChildren(...bg.items.map((m) => el('option', {
      value: String(m.id), text: m.kind === 'loop' ? `${m.title} · ${t('background.loop')}` : m.title,
    })));
    $('bg-read-select').value = String(bg.selected);
    renderReadability();
  }

  const selectedItem = () => bg.items.find((m) => m.id === bg.selected);

  // The controls and the 16:9 preview (the projector's own renderer) for the selected one.
  function renderReadability() {
    const item = selectedItem();
    if (!item) return;
    $('bg-dim').value = String(item.dim);
    $('bg-blur').value = String(item.blur);
    $('bg-dim-value').textContent = `${item.dim}%`;
    $('bg-blur-value').textContent = `${item.blur} px`;
    $('bg-shadow').setAttribute('aria-pressed', String(item.shadow));
    if (!bg.view) bg.view = window.PROJECTOR_RENDER.create($('bg-read-preview'));
    bg.view.show({
      kind: 'lyrics', lines: t('background.sample').split('\n'), version: 0, eventId: null,
      background: {
        id: item.id, kind: item.kind, dim: item.dim, blur: item.blur, shadow: item.shadow,
        url: `/api/media/${item.id}/file${item.kind === 'image' ? '?v=display' : ''}`,
      },
    });
  }

  // Applied to the preview at once, saved shortly after the last change.
  function changeReadability(values) {
    const item = selectedItem();
    if (!item) return;
    Object.assign(item, values);
    renderReadability();
    clearTimeout(bg.timer);
    bg.timer = setTimeout(async () => {
      const res = await api(`/api/media/${item.id}`, { method: 'PUT', body: { dim: item.dim, blur: item.blur, shadow: item.shadow } });
      bgMessage('bg-read-message', res.ok ? t('background.readSaved') : res.body.error || t('common.networkError'), res.ok ? 'success' : 'error');
    }, 400);
  }

  $('bg-read-select').addEventListener('change', () => {
    bg.selected = Number($('bg-read-select').value);
    bgMessage('bg-read-message', '');
    renderReadability();
  });
  $('bg-dim').addEventListener('input', () => changeReadability({ dim: Number($('bg-dim').value) }));
  $('bg-blur').addEventListener('input', () => changeReadability({ blur: Number($('bg-blur').value) }));
  $('bg-shadow').addEventListener('click', () => changeReadability({ shadow: !selectedItem().shadow }));

  // "Ziua și ora obișnuită a slujbei" (the defaults of "+ Eveniment nou"), saved on change.
  let service = null;
  function renderService(value) {
    if (value) service = value;
    if (!service) return;
    const names = new Intl.DateTimeFormat(window.I18N.lang, { weekday: 'long', timeZone: 'UTC' });
    const order = [1, 2, 3, 4, 5, 6, 0]; // Monday first
    $('service-day').replaceChildren(...order.map((day) => el('option', { value: String(day), text: names.format(new Date(Date.UTC(2023, 0, 1 + day))) })));
    $('service-day').value = String(service.weekday);
    if (document.activeElement !== $('service-time')) $('service-time').value = service.time;
  }

  async function saveService() {
    const out = $('service-message');
    const body = { weekday: Number($('service-day').value), time: $('service-time').value };
    const res = await api('/api/settings/service', { method: 'PUT', body });
    out.className = `message ${res.ok ? 'success' : 'error'}`;
    out.textContent = res.ok ? t('settings.serviceSaved') : res.body.error || t('common.networkError');
    if (res.ok) renderService(res.body.service);
  }
  $('service-day').addEventListener('change', saveService);
  $('service-time').addEventListener('change', saveService);
  document.addEventListener('i18n:change', () => renderService());


  // "Margine de siguranță proiector" (0-12 %): saved on change, every screen follows at once.
  function renderMargin(value) {
    if (Number.isInteger(value)) $('safe-margin').value = String(value);
    $('safe-margin-value').textContent = `${$('safe-margin').value} %`;
  }
  $('safe-margin').addEventListener('input', () => renderMargin());
  $('safe-margin').addEventListener('change', async () => {
    const res = await api('/api/settings/safe-margin', { method: 'PUT', body: { percent: Number($('safe-margin').value) } });
    const out = $('margin-message');
    out.className = `message ${res.ok ? 'success' : 'error'}`;
    out.textContent = res.ok ? t('settings.safeMarginSaved', { n: res.body.safeMargin }) : res.body.error || t('common.networkError');
    if (res.ok) renderMargin(res.body.safeMargin);
  });

  // The corner clock a new event starts with (public/clock-panel.js, the live pages' controls).
  let clock = null;
  const clockPanel = window.CLOCK_PANEL.create($('clock-panel'), {
    t, el, prefix: 'clock-default',
    onChange: async (patch) => {
      const res = await api('/api/settings/clock', { method: 'PUT', body: patch });
      const out = $('clock-message');
      out.className = `message ${res.ok ? 'success' : 'error'}`;
      out.textContent = res.ok ? t('settings.clockSaved') : res.body.error || t('common.networkError');
      if (res.ok) renderClock(res.body.clock);
    },
  });
  function renderClock(value) {
    if (value) clock = value;
    if (clock) clockPanel.update({ clock, enabled: true });
  }

  // Sanctuary Voice: the church pairing (docs/BRIDGE.md "Church pairing"): pair once with a
  // code from SV's admin; "Desparte" forgets it. GET/POST /api/bridge/pairing|pair|unpair.
  let pairing = null;
  async function loadPairing() {
    const res = await api('/api/bridge/pairing');
    if (res.ok) renderPairing(res.body.pairing);
  }
  function renderPairing(info) {
    pairing = info || null;
    const paired = Boolean(pairing && pairing.paired);
    const lost = Boolean(pairing && !pairing.paired);
    $('sv-status').textContent = paired || lost
      ? `${t('settings.svPaired', { org: pairing.svOrgName || pairing.svOrgId })} · ${t('settings.svPairedSince', { date: new Date(pairing.pairedAt).toLocaleDateString(window.I18N.lang === 'ro' ? 'ro-RO' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) })}`
      : t('settings.svNotPaired');
    $('sv-lost').hidden = !lost;
    $('sv-form').hidden = paired;
    $('sv-paired-actions').hidden = !(paired || lost);
    // the address the church is paired with (a test address can differ from the public one)
    $('sv-address').hidden = !(paired || lost);
    $('sv-address').textContent = paired || lost ? t('settings.svAddress', { url: pairing.svBaseUrl || '' }) : '';
    // "Trimite automat cântările la traducere": only with a pairing (lib/bridge autoConnect)
    $('sv-auto-row').hidden = !paired;
    $('sv-programs-row').hidden = !paired;
  }
  // The switch's state (GET /api/settings bridgeAuto); the row shows only when paired.
  function renderBridgeAuto(on) {
    $('sv-auto').setAttribute('aria-pressed', String(Boolean(on)));
  }
  $('sv-auto').addEventListener('click', async () => {
    const on = $('sv-auto').getAttribute('aria-pressed') !== 'true';
    const res = await api('/api/settings/bridge-auto', { method: 'PUT', body: { on } });
    const msg = $('sv-message');
    msg.className = `message ${res.ok ? 'success' : 'error'}`;
    msg.textContent = res.ok ? t(res.body.bridgeAuto ? 'settings.svAutoSavedOn' : 'settings.svAutoSavedOff') : (res.body.error || t('common.networkError'));
    if (res.ok) renderBridgeAuto(res.body.bridgeAuto);
  });
  // "Arată participanților următorul program" (lib/bridge/programs.js)
  function renderBridgePrograms(on) {
    $('sv-programs').setAttribute('aria-pressed', String(Boolean(on)));
  }
  $('sv-programs').addEventListener('click', async () => {
    const on = $('sv-programs').getAttribute('aria-pressed') !== 'true';
    const res = await api('/api/settings/bridge-programs', { method: 'PUT', body: { on } });
    const msg = $('sv-message');
    msg.className = `message ${res.ok ? 'success' : 'error'}`;
    msg.textContent = res.ok ? t(!res.body.sent ? 'settings.svProgramsLater' : on ? 'settings.svProgramsSavedOn' : 'settings.svProgramsSavedOff') : (res.body.error || t('common.networkError'));
    if (res.ok) renderBridgePrograms(res.body.bridgePrograms);
  });
  $('sv-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const msg = $('sv-message');
    msg.className = 'message';
    msg.textContent = '';
    $('sv-pair').disabled = true;
    $('sv-pair').textContent = t('settings.svPairing');
    try {
      const res = await api('/api/bridge/pair', { method: 'POST', body: { code: $('sv-code').value, svBaseUrl: $('sv-url').value.trim() || undefined } });
      if (res.ok) {
        renderPairing(res.body.pairing);
        $('sv-code').value = '';
        msg.className = 'message success';
        msg.textContent = t('settings.svPaired_done', { org: res.body.pairing.svOrgName || res.body.pairing.svOrgId });
      } else {
        msg.className = 'message error';
        msg.textContent = res.body.error || t('common.networkError');
      }
    } finally {
      $('sv-pair').disabled = false;
      $('sv-pair').textContent = t('settings.svPair');
    }
  });
  $('sv-unpair').addEventListener('click', async () => {
    if (!window.confirm(t('settings.svUnpairConfirm'))) return;
    const res = await api('/api/bridge/unpair', { method: 'POST' });
    const msg = $('sv-message');
    msg.className = `message ${res.ok ? 'success' : 'error'}`;
    msg.textContent = res.ok ? t('settings.svUnpaired') : (res.body.error || t('common.networkError'));
    if (res.ok) renderPairing(null);
  });

  // Pexels: "activ" / "dezactivat" (lib/pexels.js, docs/BACKGROUNDS.md), like the email card.
  let pexelsInfo = null;
  function renderPexels(info) {
    pexelsInfo = info || pexelsInfo;
    if (!pexelsInfo) return;
    $('pexels-status').textContent = t(pexelsInfo.enabled ? 'settings.pexelsOn' : 'settings.pexelsOff');
    $('pexels-hint').textContent = t(pexelsInfo.enabled ? 'settings.pexelsHintOn' : 'settings.pexelsHintOff');
  }

  // AI for the Ghiduri (lib/ai.js): on / off, this month's calls against the cap.
  let aiInfo = null;
  function renderAi(info) {
    aiInfo = info || aiInfo;
    if (!aiInfo) return;
    $('ai-status').textContent = aiInfo.enabled ? t('settings.aiOn', { model: aiInfo.model, used: aiInfo.used, limit: aiInfo.limit }) : t('settings.aiOff');
    $('ai-hint').textContent = t(aiInfo.enabled ? 'settings.aiHintOn' : 'settings.aiHintOff');
  }

  // Email: "activ (from)" / "dezactivat" with the test button (lib/email.js).
  let emailInfo = null;
  function renderEmail(info) {
    emailInfo = info || emailInfo;
    if (!emailInfo) return;
    // Disabled: one line only (the platform administrator sets email up on the server).
    $('email-status').textContent = emailInfo.enabled ? t('settings.emailOn', { from: emailInfo.from }) : t('settings.emailOff');
    $('email-hint').textContent = emailInfo.enabled ? t('settings.emailHintOn') : '';
    $('email-hint').hidden = !emailInfo.enabled;
    $('email-test').hidden = !emailInfo.enabled;
  }
  $('email-test').addEventListener('click', async () => {
    $('email-test').disabled = true;
    const out = $('email-message');
    try {
      const res = await api('/api/settings/email/test', { method: 'POST' });
      out.className = `message ${res.ok ? 'success' : 'error'}`;
      out.textContent = res.ok ? t('settings.emailTestSent', { to: res.body.to }) : res.body.error || t('common.networkError');
    } finally {
      $('email-test').disabled = false;
    }
  });

  // 24 h / 12 h, for every clock (the projector's and the live pages').
  function renderTimeFormat(format) {
    for (const button of document.querySelectorAll('[data-time-format]')) {
      button.setAttribute('aria-pressed', String(button.dataset.timeFormat === format));
    }
  }
  for (const button of document.querySelectorAll('[data-time-format]')) {
    button.addEventListener('click', async () => {
      const res = await api('/api/settings/time-format', { method: 'PUT', body: { format: button.dataset.timeFormat } });
      const out = $('time-format-message');
      out.className = `message ${res.ok ? 'success' : 'error'}`;
      out.textContent = res.ok ? t('settings.timeFormatSaved') : res.body.error || t('common.networkError');
      if (res.ok) renderTimeFormat(res.body.timeFormat);
    });
  }

  // "Gama pe proiector" a new event starts with (the same controls as the clock's).
  let songKey = null;
  const keyPanel = window.CLOCK_PANEL.create($('key-panel'), {
    t, el, kind: 'key', prefix: 'key-default',
    onChange: async (patch) => {
      const res = await api('/api/settings/song-key', { method: 'PUT', body: patch });
      const out = $('key-message');
      out.className = `message ${res.ok ? 'success' : 'error'}`;
      out.textContent = res.ok ? t('settings.keySaved') : res.body.error || t('common.networkError');
      if (res.ok) renderSongKey(res.body.songKey);
    },
  });
  function renderSongKey(value) {
    if (value) songKey = value;
    if (songKey) keyPanel.update({ clock: songKey, enabled: true });
  }

  // "Acorduri pe proiector": what a new event starts with.
  function renderChordsShow(show) {
    for (const button of document.querySelectorAll('[data-chords-show]')) {
      button.setAttribute('aria-pressed', String((button.dataset.chordsShow === '1') === Boolean(show)));
    }
  }
  for (const button of document.querySelectorAll('[data-chords-show]')) {
    button.addEventListener('click', async () => {
      const res = await api('/api/settings/chords', { method: 'PUT', body: { show: button.dataset.chordsShow === '1' } });
      const out = $('chords-message');
      out.className = `message ${res.ok ? 'success' : 'error'}`;
      out.textContent = res.ok ? t(res.body.chordsShow ? 'settings.chordsSavedOn' : 'settings.chordsSavedOff') : res.body.error || t('common.networkError');
      if (res.ok) renderChordsShow(res.body.chordsShow);
    });
  }

  function renderThemeDefault(theme) {
    for (const button of document.querySelectorAll('[data-theme-default]')) {
      button.setAttribute('aria-pressed', String(button.dataset.themeDefault === theme));
    }
  }

  for (const button of document.querySelectorAll('[data-theme-default]')) {
    button.addEventListener('click', async () => {
      const res = await api('/api/settings/theme-default', { method: 'PUT', body: { theme: button.dataset.themeDefault } });
      const out = $('theme-message');
      out.className = `message ${res.ok ? 'success' : 'error'}`;
      out.textContent = res.ok ? t('settings.themeSaved') : res.body.error || t('common.networkError');
      if (res.ok) renderThemeDefault(res.body.themeDefault);
    });
  }

  function renderPaletteDefault(palette) {
    for (const button of document.querySelectorAll('[data-palette-default]')) {
      button.setAttribute('aria-pressed', String(button.dataset.paletteDefault === palette));
    }
  }

  for (const button of document.querySelectorAll('[data-palette-default]')) {
    button.addEventListener('click', async () => {
      const res = await api('/api/settings/palette-default', { method: 'PUT', body: { palette: button.dataset.paletteDefault } });
      const out = $('theme-message');
      out.className = `message ${res.ok ? 'success' : 'error'}`;
      out.textContent = res.ok ? t('settings.themeSaved') : res.body.error || t('common.networkError');
      if (res.ok) renderPaletteDefault(res.body.paletteDefault);
    });
  }

  for (const button of document.querySelectorAll('[data-notation]')) {
    button.addEventListener('click', async () => {
      const res = await api('/api/settings/chord-notation', { method: 'PUT', body: { notation: button.dataset.notation } });
      const out = $('notation-message');
      if (!res.ok) {
        out.className = 'message error';
        out.textContent = res.body.error || t('common.networkError');
        return;
      }
      renderNotation(res.body.chordNotationDefault);
      out.className = 'message success';
      out.textContent = t('settings.notationSaved');
    });
  }

  $('logo-file').addEventListener('change', async () => {
    const file = $('logo-file').files[0];
    $('logo-file').value = '';
    if (!file) return;
    // Quick checks here; the server checks the real content (magic bytes).
    if (!TYPES.includes(file.type)) return message(t('errors.logoInvalid'), 'error');
    if (file.size > MAX_BYTES) return message(t('errors.logoTooLarge', { max: '2 MB' }), 'error');
    message(t('settings.logoUploading'));
    try {
      const res = await fetch('/api/settings/logo', { method: 'PUT', body: file, headers: { 'Content-Type': file.type }, cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return message(body.error || t('common.networkError'), 'error');
      renderLogo(body.logo);
      message(t('settings.logoSaved'), 'success');
    } catch (err) {
      message(t('common.networkError'), 'error');
    }
  });

  $('logo-remove').addEventListener('click', async () => {
    const res = await api('/api/settings/logo', { method: 'DELETE' });
    if (!res.ok) return message(res.body.error || t('common.networkError'), 'error');
    renderLogo(null);
    message(t('settings.logoRemoved'), 'success');
  });

  document.addEventListener('i18n:change', () => {
    setTitle('settings.pageTitle');
    message('');
    $('notation-message').textContent = '';
    bgMessage('bg-defaults-message', '');
    $('backup-message').textContent = '';
    $('clock-message').textContent = '';
    $('time-format-message').textContent = '';
    $('email-message').textContent = '';
    renderEmail(null);
    renderPexels(null);
    renderAi(null);
    clockPanel.render();
    keyPanel.render();
    renderBackup(null);
    renderStorage(null);
    renderBackgrounds(bg.defaults).catch(() => {});
  });

  // The three groups: Biserica · Proiector · Avansat. The open one is in the URL (?tab=…, the
  // first one without); a link to a heading inside a group (/settings#backup-heading) opens that
  // group and scrolls there.
  const TABS = ['general', 'projector', 'advanced'];
  const tabButtons = [...document.querySelectorAll('#settings-tabs [role="tab"]')];
  function showTab(name) {
    if (projectorOnly) return; // one group only: nothing to switch
    for (const tab of TABS) $(`settings-${tab}`).hidden = tab !== name;
    const url = new URL(window.location.href);
    if (name === 'general') url.searchParams.delete('tab'); else url.searchParams.set('tab', name);
    window.history.replaceState(null, '', url);
  }
  const tabs = window.PAGE.setupTabs(tabButtons, (index) => showTab(tabButtons[index].dataset.tab));
  const asked = window.location.hash ? document.getElementById(window.location.hash.slice(1)) : null;
  const scrollToAsked = () => { if (asked) asked.scrollIntoView({ block: 'start' }); };
  (function openAsked() {
    const panel = asked && asked.closest('.settings-panel');
    const name = panel ? panel.id.replace('settings-', '') : new URLSearchParams(window.location.search).get('tab');
    const index = TABS.indexOf(name);
    if (index > 0) tabs.select(index, false);
    requestAnimationFrame(scrollToAsked);
  })();

  setTitle('settings.pageTitle');
  // the sections above the asked heading fill in as the settings load: scroll again after
  load().then(scrollToAsked).catch(() => message(t('common.networkError'), 'error'));
})();
