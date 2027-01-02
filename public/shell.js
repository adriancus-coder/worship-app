'use strict';

// The app menu on every signed-in page: Acasă · Evenimente · Bibliotecă · Mai mult.
// Phones (< 900px): a fixed bottom tab bar; tablets and desktops: a left rail. "Mai mult"
// opens a sheet (phones) or a panel by the rail with the pages a role may use (Media,
// Ecrane, Echipa, Setări), the language, the chord notation, the password and Deconectare.
//
//   <body data-shell="events">              the menu, with "Evenimente" as the current section
//   <body data-shell="exit">                full-screen work pages (live, follow): only "← Ieși",
//                                            back to the parent path (or data-shell-exit)
// Pages without data-shell (/screen, login, setup) get nothing.

(function () {
  const { t } = window.I18N;
  const NOTATION_KEY = 'wa_chord_notation';

  const ICONS = {
    home: 'M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
    events: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 12h3v3H8z',
    library: 'M9 18V6l11-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    media: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM10 9l5 3-5 3z',
    screens: 'M3 4h18v12H3zM8 20h8M12 16v4',
    team: 'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8',
    platform: 'M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6M9 10h.01M15 10h.01',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 15H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6V4a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    password: 'M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM8 11V7a4 4 0 0 1 8 0v4M12 15v2',
    logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    chevron: 'M9 6l6 6-6 6',
    install: 'M12 3v12M7 10l5 5 5-5M5 21h14',
    refresh: 'M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5',
    bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0',
    sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
    globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
    look: 'M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z',
    eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5M8 7h8M8 11h6',
  };

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', `shell-icon shell-icon-${name}`);
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children) if (child) node.append(child);
    return node;
  }

  const body = document.body;
  const mode = body.dataset.shell;
  if (!mode) return;

  // --- the user (role decides the entries), the language saved per user ----------------

  const mePromise = fetch('/api/auth/me', { cache: 'no-store' })
    .then((res) => {
      if (res.status === 401) {
        window.location.replace('/login');
        return new Promise(() => {});
      }
      return res.ok ? res.json() : null;
    })
    // the built-in roles the owner renamed (Echipa → Roluri): every page's labels read them
    .then((me) => { if (me && window.PAGE && window.PAGE.setRoleNames) window.PAGE.setRoleNames(me.roleNames); return me; })
    .catch(() => null);

  document.addEventListener('i18n:change', (event) => {
    fetch('/api/me/locale', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locale: event.detail.lang }),
    }).catch(() => {}); // the wa_lang cookie already holds the choice
  });

  // --- "Vezi aplicația ca": the persistent bar while an owner views the app as another role --
  // The only thing on the page that keeps working with owner rights is "Revino la proprietar".

  const VIEW_AS_ROLES = ['presenter', 'leader', 'operator', 'member'];
  function setViewAs(role) {
    return fetch('/api/me/view-as', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role }) })
      .then((res) => { if (res.ok) window.location.assign('/app'); });
  }
  const viewAsText = el('span', { class: 'view-as-text' });
  const viewAsBack = el('button', { type: 'button', class: 'view-as-back', onclick: () => { viewAsBack.disabled = true; setViewAs(null); } });
  const viewAsBar = el('div', { class: 'view-as-bar', id: 'view-as-bar', role: 'status', hidden: true }, viewAsText, viewAsBack);
  body.prepend(viewAsBar);
  function renderViewAs(me) {
    const active = Boolean(me && me.user.viewAs);
    viewAsBar.hidden = !active;
    body.classList.toggle('has-view-as', active);
    if (!active) return;
    const custom = me.user.viewAs.startsWith('custom:') && me.user.customRole;
    viewAsText.textContent = t('shell.viewAsBar', { role: custom ? custom.name : t(`roles.${me.user.viewAs}`) });
    viewAsBack.textContent = t('shell.viewAsBack');
  }
  mePromise.then((me) => renderViewAs(me));
  document.addEventListener('i18n:change', () => mePromise.then((me) => renderViewAs(me)));

  // --- Oaspete (ROLE-GUEST): one line on every page while the person has no role ----------
  // The server refuses everything a guest may not do (lib/guest.js); the pages hide those
  // controls, and this says why.
  const guestBar = el('p', { class: 'guest-bar', id: 'guest-bar', role: 'note', hidden: true });
  body.prepend(guestBar);
  function renderGuest(me) {
    const guest = Boolean(me && me.user.role === 'guest');
    guestBar.hidden = !guest;
    body.classList.toggle('is-guest', guest);
    if (guest) guestBar.textContent = `👋 ${t('team.guestNote')}`;
  }
  mePromise.then((me) => renderGuest(me));
  document.addEventListener('i18n:change', () => mePromise.then((me) => renderGuest(me)));

  // --- a demo church (DEMO-CHURCH): "Demo până la <data>" on every page -----------------
  // The date comes from the church account; after it nobody of the church signs in.
  const demoBar = el('p', { class: 'guest-bar demo-bar', id: 'demo-bar', role: 'note', hidden: true });
  body.prepend(demoBar);
  function renderDemo(me) {
    const until = me && me.admin && /^\d{4}-\d{2}-\d{2}$/.test(me.admin.demoUntil || '') ? me.admin.demoUntil : null;
    demoBar.hidden = !until;
    if (!until) return;
    const [y, m, d] = until.split('-').map(Number);
    const date = new Intl.DateTimeFormat(window.I18N.lang === 'en' ? 'en-GB' : 'ro-RO', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })
      .format(new Date(Date.UTC(y, m - 1, d)));
    demoBar.textContent = t('team.demoNote', { date });
  }
  mePromise.then((me) => renderDemo(me));
  document.addEventListener('i18n:change', () => mePromise.then((me) => renderDemo(me)));

  // --- full-screen work pages: "← Ieși" only --------------------------------------------

  if (mode === 'exit') {
    // /events/12/live -> /events/12 (keeping ?from=home, so the event page still returns home)
    const from = new URLSearchParams(window.location.search).get('from') === 'home' ? '?from=home' : '';
    const exit = el('a', { class: 'shell-exit', href: body.dataset.shellExit || `${window.location.pathname.replace(/\/[^/]+\/?$/, '') || '/app'}${from}` });
    if (window.PAGE && window.PAGE.linkBack) window.PAGE.linkBack(exit);
    const render = () => { exit.textContent = t('shell.exit'); };
    render();
    document.addEventListener('i18n:change', render);
    body.prepend(exit);
    body.classList.add('has-shell-exit');
    // The browser's push subscription belongs to whoever is signed in now: told to the server
    // once per visit (the same endpoint moves to this person), so a phone that signed in as
    // someone else earlier gets this person's notices, not theirs.
    mePromise.then((me) => {
      if (!me || !('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      try { if (window.sessionStorage.getItem('wa_push_claimed') === String(me.user.id)) return; } catch (err) { /* no storage: tell it anyway */ }
      navigator.serviceWorker.getRegistration('/').then((reg) => (reg ? reg.pushManager.getSubscription() : null)).then((sub) => {
        if (!sub) return;
        return fetch('/api/push/subscriptions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON() }) })
          .then(() => { try { window.sessionStorage.setItem('wa_push_claimed', String(me.user.id)); } catch (err) { /* fine */ } });
      }).catch(() => {});
    });
    window.SHELL = { me: mePromise, setUnread, refreshUnread };
    return;
  }

  // --- the menu ---------------------------------------------------------------------------

  body.classList.add('has-shell');
  const nav = el('nav', { class: 'app-shell', id: 'app-shell' });
  const list = el('ul', { class: 'shell-list' });
  nav.append(list);

  // Acasă · Echipa · Evenimente · Bibliotecă (· Mai mult): five items on the phone bar too.
  const sections = [
    { id: 'home', href: '/app' },
    { id: 'team', href: '/team' },
    { id: 'events', href: '/events' },
    { id: 'library', href: '/library' },
  ];
  const links = sections.map((s) => {
    const label = el('span', { class: 'shell-label' });
    const link = el('a', { class: 'shell-item', href: s.href, 'data-section': s.id }, icon(s.id), label);
    if (mode === s.id) link.setAttribute('aria-current', 'page');
    list.append(el('li', {}, link));
    return { ...s, link, label };
  });

  const moreLabel = el('span', { class: 'shell-label' });
  // The unread notifications badge (lib/notifications.js): fetched on load and when the page
  // comes back to the front; the notifications page clears it.
  const moreBadge = el('span', { class: 'shell-badge', hidden: true, 'aria-hidden': 'true' });
  // The same count on the "Notificări" row inside the panel.
  const rowBadge = el('span', { class: 'shell-row-badge', hidden: true, 'aria-hidden': 'true' });
  const moreButton = el('button', {
    type: 'button', class: 'shell-item shell-more', 'aria-expanded': 'false', 'aria-controls': 'shell-panel',
  }, icon('more'), moreLabel, moreBadge);
  let unreadCount = 0;
  function setUnread(n) {
    unreadCount = n;
    document.dispatchEvent(new CustomEvent('shell:unread', { detail: { n } })); // the bell on Acasă
    moreBadge.hidden = !n;
    moreBadge.textContent = n > 99 ? '99+' : String(n);
    rowBadge.hidden = !n;
    rowBadge.textContent = moreBadge.textContent;
    moreButton.setAttribute('aria-label', n ? `${t('shell.more')} · ${t('shell.unread', { n })}` : t('shell.more'));
  }
  function refreshUnread() {
    fetch('/api/notifications/unread', { cache: 'no-store' }).then((res) => (res.ok ? res.json() : null)).then((body) => { if (body) setUnread(body.unread); }).catch(() => {});
  }
  refreshUnread();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshUnread(); });
  if (mode === 'more') moreButton.classList.add('current');
  list.append(el('li', {}, moreButton));

  // "Mai mult": a bottom sheet on phones, a panel next to the rail from 900px, both over a
  // dimmed backdrop (role="dialog", aria-modal). Grouped: Navigare (pages the role may use),
  // Preferințe (language, chord notation), Cont (password, Deconectare).
  const backdrop = el('div', { class: 'shell-backdrop', hidden: true });
  const panel = el('div', { class: 'shell-panel', id: 'shell-panel', role: 'dialog', 'aria-modal': 'true', hidden: true });
  const handle = el('div', { class: 'shell-handle', 'aria-hidden': 'true' }, el('span'));
  const whoInitials = el('span', { class: 'person-initials shell-who-initials', 'aria-hidden': 'true' });
  const whoName = el('h2', { class: 'shell-who-name', id: 'shell-panel-title' });
  const whoRole = el('p', { class: 'shell-who-role' });
  const closeButton = el('button', { type: 'button', class: 'shell-close', text: '✕' });
  panel.setAttribute('aria-labelledby', 'shell-panel-title');

  const section = (key, ...children) => {
    const heading = el('h3', { class: 'shell-section-title', 'data-key': key });
    const box = el('section', { class: 'shell-section' }, heading, ...children);
    return box;
  };

  // A row whose choices open under it: icon, label, what is chosen now, chevron. Its choices are
  // rarely changed, so they do not fill the sheet.
  const fold = (name, iconName, label, ...children) => {
    const value = el('span', { class: 'shell-row-value' });
    const box = el('details', { class: 'shell-fold', 'data-fold': name },
      el('summary', { class: 'shell-row' }, icon(iconName), label, value, icon('chevron')),
      el('div', { class: 'shell-fold-body' }, ...children));
    return { box, value };
  };

  // A row that opens a page: icon, label, chevron.
  const pageRow = (p) => {
    const label = el('span', { class: 'shell-row-label' });
    const link = el('a', { class: 'shell-row', href: p.href, 'data-page': p.id }, icon(p.icon), label, p.badge || null, icon('chevron'));
    if (window.location.pathname === p.href) link.setAttribute('aria-current', 'page');
    const item = el('li', { hidden: true }, link);
    return { ...p, link, label, item };
  };

  const navLinks = [
    // perm: the right that shows the row (lib/roles.js); roles: the roles that see it
    { id: 'media', href: '/media', key: 'shell.media', icon: 'media', perm: 'media' },
    { id: 'screens', href: '/screens', key: 'shell.screens', icon: 'screens', perm: 'screens' },
    { id: 'guides', href: '/guides', key: 'shell.guides', icon: 'book', roles: ['owner', 'presenter', 'leader', 'operator', 'member'] }, // not a guest (lib/guest.js)
    { id: 'settings', href: '/settings', key: 'shell.settings', icon: 'settings', perm: 'screens' }, // the owner (every right) and the projector's people
    // The platform owner only (the churches on this server).
    { id: 'platform', href: '/platform', key: 'shell.platform', icon: 'platform', roles: ['owner'], platform: true },
  ].map(pageRow);
  const accountLinks = [
    { id: 'notifications', href: '/notifications', key: 'shell.notifications', icon: 'bell', badge: rowBadge, roles: ['owner', 'presenter', 'leader', 'operator', 'member', 'guest'] },
    { id: 'profile', href: '/profile', key: 'shell.profile', icon: 'team', roles: ['owner', 'presenter', 'leader', 'operator', 'member', 'guest'] },
    { id: 'password', href: '/change-password', key: 'shell.password', icon: 'password', roles: ['owner', 'presenter', 'leader', 'operator', 'member', 'guest'] },
  ].map(pageRow);
  const pageLinks = [...navLinks, ...accountLinks];

  const langLabel = el('span', { class: 'shell-setting-label', id: 'shell-lang-label' });
  const langSwitch = el('div', { class: 'lang-switch', role: 'group', 'aria-labelledby': 'shell-lang-label' },
    el('button', { type: 'button', 'data-lang': 'ro', lang: 'ro', 'aria-pressed': 'false', text: 'RO' }),
    el('button', { type: 'button', 'data-lang': 'en', lang: 'en', 'aria-pressed': 'false', text: 'EN' }));

  const notationLabel = el('span', { class: 'shell-setting-label', id: 'shell-notation-label' });
  const notationSlot = el('span', { class: 'shell-notation' });

  // Temă: Întunecat · Luminos · Automat — applied at once (public/theme.js), saved on the account.
  const themeLabel = el('span', { class: 'shell-setting-label', id: 'shell-theme-label' });
  const themeButtons = ['dark', 'light', 'auto'].map((value) => el('button', {
    type: 'button',
    'data-theme-choice': value,
    'aria-pressed': 'false',
    onclick: () => {
      if (window.THEME) window.THEME.set(value);
      renderTheme();
      fetch('/api/me/theme', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: value }),
      }).catch(() => {}); // the page already shows it; the account catches up next time
    },
  }));
  const themeSwitch = el('div', { class: 'choice-group theme-switch', role: 'group', 'aria-labelledby': 'shell-theme-label' }, ...themeButtons);
  function renderTheme() {
    const pref = window.THEME ? window.THEME.pref : 'dark';
    for (const button of themeButtons) {
      button.textContent = t(`theme.${button.dataset.themeChoice}`);
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === pref));
    }
    renderLook();
  }

  // Nuanță: Albastră · Neagră · Caldă — the shade of the colours, applied and saved like the theme.
  const paletteLabel = el('span', { class: 'shell-setting-label', id: 'shell-palette-label' });
  const paletteButtons = ['navy', 'black', 'warm'].map((value) => el('button', {
    type: 'button',
    'data-palette-choice': value,
    'aria-pressed': 'false',
    onclick: () => {
      if (window.THEME) window.THEME.setPalette(value);
      renderPalette();
      fetch('/api/me/palette', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ palette: value }),
      }).catch(() => {}); // the page already shows it; the account catches up next time
    },
  }));
  const paletteSwitch = el('div', { class: 'choice-group theme-switch', role: 'group', 'aria-labelledby': 'shell-palette-label' }, ...paletteButtons);
  function renderPalette() {
    const palette = window.THEME ? window.THEME.palette : 'navy';
    for (const button of paletteButtons) {
      button.textContent = t(`theme.palette.${button.dataset.paletteChoice}`);
      button.setAttribute('aria-pressed', String(button.dataset.paletteChoice === palette));
    }
    renderLook();
  }
  // "Aspect": the theme and the shade in one row, "Întunecat · Albastră"
  const lookLabel = el('span', { class: 'shell-row-label' });
  const look = fold('look', 'look', lookLabel,
    el('div', { class: 'shell-setting shell-setting-stack' }, themeLabel, themeSwitch),
    el('div', { class: 'shell-setting shell-setting-stack' }, paletteLabel, paletteSwitch));
  function renderLook() {
    look.value.textContent = [...themeButtons, ...paletteButtons].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent).join(' · ');
  }

  // "Vezi aplicația ca": Proprietar · Lider · Operator · Membru and the church's own roles
  // (an owner only). Choosing one reloads to Acasă as that role; the bar above the page
  // brings the owner back.
  const viewAsLabel = el('span', { class: 'shell-row-label', id: 'shell-view-as-label' });
  const viewAsButton = (value) => el('button', {
    type: 'button', 'data-view-as': value, 'aria-pressed': 'false',
    onclick: () => {
      const current = me && (me.user.viewAs || 'owner');
      if (value !== current) setViewAs(value === 'owner' ? null : value);
    },
  });
  let viewAsButtons = ['owner', ...VIEW_AS_ROLES].map(viewAsButton);
  const viewAsSwitch = el('div', { class: 'choice-group view-as-switch', role: 'group', 'aria-labelledby': 'shell-view-as-label' }, ...viewAsButtons);
  // the custom roles join the switch once /api/auth/me names them
  function viewAsCustom(roles) {
    const wanted = ['owner', ...VIEW_AS_ROLES, ...roles.map((r) => `custom:${r.id}`)];
    if (viewAsButtons.map((b) => b.dataset.viewAs).join() === wanted.join()) return;
    viewAsButtons = wanted.map(viewAsButton);
    viewAsSwitch.replaceChildren(...viewAsButtons);
  }
  const viewAs = fold('view-as', 'eye', viewAsLabel, viewAsSwitch);
  const viewAsRow = viewAs.box;
  viewAsRow.hidden = true;

  const logoutLabel = el('span', { class: 'shell-row-label' });
  const logout = el('button', {
    type: 'button',
    class: 'shell-row shell-logout',
    onclick: async () => {
      logout.disabled = true;
      let next = '/login';
      try {
        // this phone's push subscription leaves the account: a signed-out phone gets no notices
        if ('serviceWorker' in navigator && 'PushManager' in window) {
          const sub = await navigator.serviceWorker.getRegistration('/').then((reg) => (reg ? reg.pushManager.getSubscription() : null)).catch(() => null);
          if (sub) await fetch('/api/push/subscriptions', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
        }
        // signed in with the church account: the account session ends too (the answer's
        // `redirect` is the account service's sign-out, which comes back to this app)
        const res = await fetch('/api/auth/logout', { method: 'POST' });
        const body = await res.json().catch(() => ({}));
        if (typeof body.redirect === 'string' && /^https?:\/\//.test(body.redirect)) next = body.redirect;
      } finally {
        window.location.replace(next);
      }
    },
  }, icon('logout'), logoutLabel);

  // "Instalează aplicația": not in the installed app itself (public/pwa.js does the rest).
  const standalone = () => Boolean((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    || window.navigator.standalone);
  const installLabel = el('span', { class: 'shell-row-label' });
  const installRow = el('button', {
    type: 'button',
    class: 'shell-row shell-install',
    hidden: standalone(),
    onclick: () => {
      open(false);
      if (window.PWA) window.PWA.install.open();
    },
  }, icon('install'), installLabel, icon('chevron'));

  // "Ce e nou": the releases list (public/whats-new.js, loaded on the menu pages).
  const newsLabel = el('span', { class: 'shell-row-label' });
  const newsRow = el('button', {
    type: 'button',
    class: 'shell-row shell-whats-new',
    onclick: () => {
      open(false);
      if (window.WHATS_NEW) window.WHATS_NEW.open();
    },
  }, icon('sparkle'), newsLabel, icon('chevron'));

  // "Versiune 0.1.0 · 569a1ad": the build this page runs (lib/version.js); a tap checks for
  // a newer deploy and offers the reload (public/pwa.js).
  const versionText = el('span', { class: 'shell-row-label shell-version-text' });
  const versionState = el('span', { class: 'shell-version-state', role: 'status', 'aria-live': 'polite' });
  let versionCheck = null; // 'checking' | 'available' | 'current' | 'unknown' | null
  const versionRow = el('button', {
    type: 'button',
    class: 'shell-row shell-version',
    onclick: async () => {
      if (versionCheck === 'available') { if (window.PWA) window.PWA.reload(); return; }
      if (versionCheck === 'checking') return;
      versionCheck = 'checking';
      renderVersion();
      versionCheck = window.PWA ? await window.PWA.checkForUpdate() : 'unknown';
      renderVersion();
    },
  }, icon('refresh'), el('span', { class: 'shell-version-lines' }, versionText, versionState));
  function renderVersion() {
    const label = document.documentElement.dataset.version || '';
    const [version, commit] = label.split('+');
    versionText.textContent = t('shell.version', { version: version || '—', commit: commit ? ` · ${commit}` : '' });
    versionState.textContent = versionCheck ? t(`shell.version${versionCheck[0].toUpperCase()}${versionCheck.slice(1)}`) : t('shell.versionCheck');
    versionRow.classList.toggle('has-update', versionCheck === 'available');
  }

  const navSection = section('shell.sections.navigation', el('ul', { class: 'shell-rows' }, ...navLinks.map((p) => p.item)));
  panel.append(
    handle,
    el('header', { class: 'shell-panel-head' }, whoInitials, el('div', { class: 'shell-who' }, whoName, whoRole), closeButton),
    el('div', { class: 'shell-panel-body' },
      navSection,
      section('shell.sections.account', el('ul', { class: 'shell-rows' }, ...accountLinks.map((p) => p.item))),
      section('shell.sections.preferences', el('div', { class: 'shell-rows' },
        el('div', { class: 'shell-setting' }, icon('globe'), langLabel, langSwitch),
        el('div', { class: 'shell-setting' }, icon('library'), notationLabel, notationSlot),
        look.box,
        viewAsRow)),
      section('shell.sections.app', el('div', { class: 'shell-rows' }, newsRow, installRow, versionRow)),
      el('div', { class: 'shell-rows shell-rows-last' }, logout)));

  // Chord notation: the page's own switch module when it has one (song pages), else a small
  // one here that saves the same preference.
  let notationGroup = null;
  function notationSwitch() {
    if (window.NOTATION) return window.NOTATION.createSwitch();
    const group = el('span', { class: 'notation-switch', role: 'group' });
    let current = 'letters';
    try {
      current = window.localStorage.getItem(NOTATION_KEY) === 'solfege' ? 'solfege' : 'letters';
    } catch (err) {
      // no storage: letters until /api/auth/me answers
    }
    const buttons = [['letters', 'C'], ['solfege', 'Do']].map(([value, text]) => el('button', {
      type: 'button',
      class: 'secondary',
      'data-value': value,
      text,
      onclick: () => set(value, true),
    }));
    function render() {
      group.setAttribute('aria-labelledby', 'shell-notation-label');
      for (const b of buttons) {
        b.setAttribute('aria-pressed', String(b.dataset.value === current));
        b.setAttribute('aria-label', t(`notation.${b.dataset.value}`));
      }
    }
    function set(value, save) {
      current = value;
      try {
        window.localStorage.setItem(NOTATION_KEY, value);
      } catch (err) {
        // private mode: the server copy applies on the next page
      }
      render();
      if (save) {
        fetch('/api/me/chord-notation', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notation: value }),
        }).catch(() => {});
      }
    }
    group.append(...buttons);
    group.renderSwitch = render;
    group.setFromServer = (value) => set(value === 'solfege' ? 'solfege' : 'letters', false);
    render();
    return group;
  }
  notationGroup = notationSwitch();
  notationSlot.append(notationGroup);

  function render(me) {
    for (const item of links) item.label.textContent = t(`nav.${item.id}`);
    // a guest does not see the team (lib/guest.js): no Echipa on the bar
    for (const item of links) if (item.id === 'team') item.link.parentElement.hidden = Boolean(me && me.user.role === 'guest');
    nav.setAttribute('aria-label', t('nav.label'));
    moreLabel.textContent = t('shell.more');
    closeButton.setAttribute('aria-label', t('shell.close'));
    closeButton.title = t('shell.close');
    for (const heading of panel.querySelectorAll('.shell-section-title')) heading.textContent = t(heading.dataset.key);
    langLabel.textContent = t('shell.language');
    notationLabel.textContent = t('notation.label');
    lookLabel.textContent = t('shell.look');
    themeLabel.textContent = t('theme.label');
    renderTheme();
    paletteLabel.textContent = t('theme.palette.label');
    renderPalette();
    logoutLabel.textContent = t('app.logout');
    installLabel.textContent = t('pwa.install');
    newsLabel.textContent = t('whatsNew.menu');
    renderVersion();
    for (const p of pageLinks) p.label.textContent = t(p.key);
    if (notationGroup.renderSwitch) notationGroup.renderSwitch();
    viewAsLabel.textContent = t('shell.viewAs');
    if (me && me.customRoles) viewAsCustom(me.customRoles);
    for (const b of viewAsButtons) {
      const custom = b.dataset.viewAs.startsWith('custom:') ? (me.customRoles || []).find((r) => `custom:${r.id}` === b.dataset.viewAs) : null;
      b.textContent = custom ? `${custom.emoji ? `${custom.emoji} ` : ''}${custom.name}` : window.PAGE && window.PAGE.roleName ? window.PAGE.roleName(b.dataset.viewAs) : t(`team.roles.${b.dataset.viewAs}`);
    }
    if (me) {
      whoName.textContent = me.user.name;
      whoInitials.textContent = me.user.name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
      // who the account really is (also while "Vezi aplicația ca" shows another role): the
      // platform's owner, or the account's own role
      const who = me.platformAccount
        ? t('shell.platformOwnerRole', { appName: document.documentElement.dataset.appName || '' })
        : (me.user.customRole ? me.user.customRole.name : ((me.roleNames || {})[me.user.realRole || me.user.role] || {}).name || t(`roles.${me.user.realRole || me.user.role}`));
      whoRole.textContent = t('shell.roleAt', { role: who, adminName: me.admin.name });
      const perms = me.user.perms || [];
      for (const p of pageLinks) p.item.hidden = !(p.perm ? perms.includes(p.perm) : p.roles.includes(me.user.role)) || (p.platform && !me.platformOwner);
      // a real owner (also while viewing as someone else) may switch the view
      viewAsRow.hidden = me.user.realRole !== 'owner';
      const current = me.user.viewAs || 'owner';
      for (const b of viewAsButtons) {
        b.setAttribute('aria-pressed', String(b.dataset.viewAs === current));
        if (b.dataset.viewAs === current) viewAs.value.textContent = b.textContent;
      }
    } else {
      whoName.textContent = t('shell.more');
    }
    navSection.hidden = !navLinks.some((p) => !p.item.hidden);
    window.I18N.apply(panel); // the RO / EN buttons' pressed state
  }

  let me = null;
  mePromise.then((result) => {
    me = result;
    if (me && notationGroup.setFromServer) notationGroup.setFromServer(me.user.chordNotation);
    render(me);
  });
  document.addEventListener('i18n:change', () => render(me));

  // --- opening and closing ---------------------------------------------------------------

  const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ANIMATION_MS = 200;
  let isOpen = false;
  let lockedScrollY = 0;
  let hideTimer = null;

  // The page behind must not scroll (iOS Safari ignores overflow: hidden on body alone).
  function lockScroll(lock) {
    if (lock) {
      lockedScrollY = window.scrollY;
      body.style.top = `-${lockedScrollY}px`;
      body.classList.add('shell-locked');
    } else {
      body.classList.remove('shell-locked');
      body.style.top = '';
      window.scrollTo(0, lockedScrollY);
    }
  }

  function focusables() {
    return [...panel.querySelectorAll('a[href], button:not([disabled]), summary, input, select, [tabindex]:not([tabindex="-1"])')]
      .filter((node) => !node.closest('[hidden]') && (node.matches('summary') || !node.closest('details:not([open])')) && node.getClientRects().length);
  }

  function open(value) {
    if (value === isOpen) return;
    isOpen = value;
    clearTimeout(hideTimer);
    moreButton.setAttribute('aria-expanded', String(value));
    moreButton.classList.toggle('open', value);
    if (value) {
      backdrop.hidden = false;
      panel.hidden = false;
      panel.style.transform = '';
      void panel.offsetWidth; // start the slide from below
      backdrop.classList.add('visible');
      panel.classList.add('visible');
      lockScroll(true);
      closeButton.focus();
      return;
    }
    backdrop.classList.remove('visible');
    panel.classList.remove('visible');
    panel.style.transform = ''; // a dragged sheet slides on from where the finger left it
    lockScroll(false);
    const hide = () => {
      if (isOpen) return;
      backdrop.hidden = true;
      panel.hidden = true;
      panel.style.transform = '';
      for (const box of panel.querySelectorAll('details[open]')) box.open = false; // the sheet opens short again
    };
    if (reducedMotion()) hide();
    else hideTimer = setTimeout(hide, ANIMATION_MS);
    moreButton.focus();
  }

  moreButton.addEventListener('click', () => open(!isOpen));
  closeButton.addEventListener('click', () => open(false));
  backdrop.addEventListener('click', () => open(false));
  // A page link inside closes the sheet before leaving (the back button then shows the page).
  panel.addEventListener('click', (event) => {
    if (event.target.closest('a[href]')) open(false);
  });

  document.addEventListener('keydown', (event) => {
    if (!isOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      open(false);
      return;
    }
    if (event.key !== 'Tab') return;
    // Focus stays inside the sheet.
    const list = focusables();
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  });

  // Swipe down on the handle (or the header) closes the sheet on phones: past CLOSE_PX, or
  // with a quick flick however short. Let go while moving back up, it stays open.
  const CLOSE_PX = 60;
  const FLICK_PX = 10; // a press that moves less is not a flick
  const FLICK_SPEED = 0.4; // px per ms at the release
  const SPEED_MS = 100; // the speed is measured over the last moves only
  let drag = null;
  function dragStart(event) {
    if (!isOpen || event.target.closest('button')) return;
    drag = { y: event.clientY, dy: 0, id: event.pointerId, moves: [{ y: event.clientY, at: event.timeStamp }] };
    panel.classList.add('dragging');
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function dragMove(event) {
    if (!drag || event.pointerId !== drag.id) return;
    drag.dy = Math.max(0, event.clientY - drag.y);
    drag.moves = drag.moves.filter((move) => event.timeStamp - move.at <= SPEED_MS);
    drag.moves.push({ y: event.clientY, at: event.timeStamp });
    panel.style.transform = `translateY(${drag.dy}px)`;
  }
  function dragEnd(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const { dy } = drag;
    // A finger that rested before letting go has no recent moves: speed 0.
    const recent = drag.moves.filter((move) => event.timeStamp - move.at <= SPEED_MS);
    const from = recent[0];
    const to = recent[recent.length - 1];
    const speed = event.type === 'pointerup' && recent.length > 1 && to.at > from.at ? (to.y - from.y) / (to.at - from.at) : 0;
    drag = null;
    panel.classList.remove('dragging');
    if (speed > -FLICK_SPEED && (dy > CLOSE_PX || (dy > FLICK_PX && speed > FLICK_SPEED))) open(false);
    else panel.style.transform = '';
  }
  for (const zone of [handle, panel.querySelector('.shell-panel-head')]) {
    zone.addEventListener('pointerdown', dragStart);
    zone.addEventListener('pointermove', dragMove);
    zone.addEventListener('pointerup', dragEnd);
    zone.addEventListener('pointercancel', dragEnd);
  }

  render(null);
  body.prepend(nav);
  body.append(backdrop, panel);

  window.SHELL = { me: mePromise, open, setUnread, refreshUnread, unread: () => unreadCount };

  // What waits for this person's answer (invitations, positions) opens as a pop-up
  // (public/answer-popup.js); "Ce e nou" (public/whats-new.js) opens only from the menu. Never on
  // the full-screen work pages (above, they return early).
  if (window.PAGE) {
    for (const src of ['/whats-new.js', '/answer-popup.js']) document.head.append(Object.assign(document.createElement('script'), { src, defer: true }));
  }
})();
