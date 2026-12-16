'use strict';

// Echipa (/team): the owner's accounts (Persoane), positions (Poziții) and everyone's
// unavailability (Indisponibilități, read-only + own ranges); every other role gets a
// read-only directory (name, role, positions, own unavailability; no emails / phones).
// The owner's part: the admin's accounts. Adding a person creates the account
// with a temporary password that is shown once, in a card with "Copiază" and a welcome
// message ready to send; the person picks their own password at the first login.
// Per person: rename / change role, reset the password (a new card), deactivate / reactivate.
// The owner's row has no actions.

(function () {
  const { api, el, setTitle, formatDate } = window.PAGE;
  const { t } = window.I18N;
  // "Indisponibil: <dates> · <reason>" (the reason when the person wrote one).
  const yearNow = () => String(new Date().getFullYear());
  const rangeText = (r) => (r.dateFrom === r.dateTo ? formatDate(r.dateFrom, yearNow()) : t('unavail.range', { from: formatDate(r.dateFrom, yearNow()), to: formatDate(r.dateTo, yearNow()) }));
  const unavailText = (r) => (r.note ? t('team.unavailableWhy', { when: rangeText(r), note: r.note }) : t('team.unavailable', { when: rangeText(r) }));
  const $ = (id) => document.getElementById(id);
  const state = { users: [], positions: [], roles: [], baseUrl: null, emailEnabled: false, meId: null, editing: null, confirm: null, result: null };
  const positionName = (id) => { const p = state.positions.find((x) => x.id === id); return p ? window.PAGE.positionLabel(p) : null; };

  const baseUrl = () => state.baseUrl || window.location.origin;

  function say(id, text, kind) {
    $(id).className = `message${kind ? ` ${kind}` : ''}`;
    $(id).textContent = text || '';
  }

  // "Azi, 18:40" / a date for the last login.
  function lastLogin(ms) {
    if (!ms) return t('team.neverLoggedIn');
    const d = new Date(ms);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return t('team.lastLogin', { when: `${formatDate(day, String(new Date().getFullYear()))}, ${time}` });
  }

  function statusOf(user) {
    if (!user.active) return 'inactive';
    return user.mustChangePassword ? 'mustChange' : 'active';
  }

  // --- list -------------------------------------------------------------------------

  // --- one person's card (everyone): tap the name -----------------------------------------
  function personButton(user) {
    return el('button', { type: 'button', class: 'person-open', 'data-person': String(user.id), 'aria-label': t('team.person.open', { name: user.name }), onclick: () => openPerson(user.id) },
      el('span', { text: user.name }), el('span', { class: 'person-chevron', 'aria-hidden': 'true', text: '›' }));
  }

  async function openPerson(id) {
    const res = await api(`/api/team/directory/${id}`);
    if (!res.ok) return;
    const d = res.body;
    const u = d.user;
    const roleOf = (x) => { const c = x.customRoleId ? (d.roles || []).find((r) => r.id === x.customRoleId) : null; return c ? (c.emoji ? `${c.emoji} ${c.name}` : c.name) : window.PAGE.roleLabel(x.role); };
    const posLabel = (pid) => { const p = d.positions.find((x) => x.id === pid); return p ? window.PAGE.positionLabel(p) : null; };
    const section = (heading, ...children) => el('section', { class: 'person-section' }, el('h3', { text: heading }), ...children);
    const when = (a) => `${formatDate(a.eventDate, d.today.slice(0, 4))}${a.startTime ? ` · ${a.startTime}` : ''}`;
    const status = 'mustChangePassword' in u ? statusOf(u) : null; // the owner: activ / trebuie să-și schimbe parola / dezactivat
    $('person-body').replaceChildren(
      el('p', { class: 'team-meta' }, el('span', { class: `pill role-pill role-${u.role}`, text: roleOf(u) }),
        status ? el('span', { class: `pill status-pill status-${status}`, text: t(`team.status.${status}`) })
          : (u.active ? null : el('span', { class: 'pill status-pill status-inactive', text: t('team.person.inactive') }))),
      'lastLoginAt' in u ? el('p', { class: 'muted person-last-login', text: lastLogin(u.lastLoginAt) }) : null,
      'email' in u ? section(t('team.person.contactHeading'),
        el('p', { class: 'person-line' }, el('a', { href: `mailto:${u.email}`, text: u.email })),
        el('p', { class: 'person-line' }, u.phone ? el('a', { href: `tel:${u.phone.replace(/\s+/g, '')}`, text: u.phone }) : el('span', { class: 'muted', text: t('team.person.noPhone') }))) : null,
      section(t('team.person.positionsHeading'), u.positionIds.length
        ? el('p', { class: 'team-positions' }, ...u.positionIds.map(posLabel).filter(Boolean).map((name) => el('span', { class: 'pill position-pill', text: name })))
        : el('p', { class: 'muted', text: t('team.noPositions') })),
      section(t('team.person.unavailHeading'), u.unavailability.length
        ? el('ul', { class: 'person-list' }, ...u.unavailability.map((r) => el('li', { class: 'person-unavail' },
          el('span', { class: 'person-when', text: rangeText(r) }), r.note ? el('span', { class: 'person-note', text: r.note }) : null)))
        : el('p', { class: 'muted', text: t('team.person.noUnavail') })),
      section(t('team.person.upcomingHeading'), d.upcoming.length
        ? el('ul', { class: 'person-list' }, ...d.upcoming.map((a) => el('li', { class: 'person-event' },
          el('a', { class: 'person-event-name', href: `/events/${a.eventId}`, text: a.eventName }),
          el('span', { class: 'muted', text: `${when(a)} · ${window.PAGE.positionLabel({ name: a.positionName, emoji: a.positionEmoji })}` }),
          el('span', { class: `pill assign-pill assign-${window.PAGE.assignStatus(a)}`, text: t(`assign.status.${window.PAGE.assignStatus(a)}`) }),
          a.note ? el('span', { class: 'person-note', text: a.note }) : null)))
        : el('p', { class: 'muted', text: t('team.person.noUpcoming') })));
    $('person-heading').textContent = u.name;
    $('person-close').textContent = t('team.person.close');
    $('person-dialog').showModal();
  }
  $('person-close').addEventListener('click', () => $('person-dialog').close());

  // Oaspeți (ROLE-GUEST) at the top: an active guest has no role yet; one click gives the
  // Member role, "Alt rol" opens the person's edit dialog.
  const isWaitingGuest = (user) => user.role === 'guest' && user.active;
  function renderGuests() {
    const guests = state.users.filter(isWaitingGuest);
    $('guests').hidden = !guests.length;
    $('guests-count').textContent = guests.length ? `(${guests.length})` : '';
    // the list renders again (a reload): the focused "Dă rolul Membru" keeps the focus
    const active = document.activeElement;
    const focused = active && active.classList.contains('guest-give') ? active.closest('[data-guest]').dataset.guest : null;
    $('guest-list').replaceChildren(...guests.map((user) => el('li', { class: `team-row guest-row${user.id === state.highlightGuest ? ' highlight' : ''}`, 'data-guest': String(user.id) },
      el('div', { class: 'team-main' },
        el('p', { class: 'team-name' }, personButton(user)),
        el('p', { class: 'hint guest-email', text: user.email })),
      el('div', { class: 'guest-actions' },
        el('button', { type: 'button', class: 'secondary guest-give', 'data-icon': 'check', 'aria-label': t('team.guests.giveFor', { name: user.name }), text: t('team.guests.give'), onclick: (event) => giveMember(user, event.currentTarget) }),
        el('button', { type: 'button', class: 'secondary', 'data-icon': 'edit', 'aria-label': t('team.guests.otherFor', { name: user.name }), text: t('team.guests.other'), onclick: () => openEdit(user) })))));
    const again = focused && document.querySelector(`#guest-list [data-guest="${focused}"] .guest-give`);
    if (again) again.focus();
  }

  async function giveMember(user, button) {
    button.disabled = true;
    try {
      const res = await api(`/api/team/${user.id}`, { method: 'PATCH', body: { role: 'member' } });
      if (!res.ok) return say('page-message', res.body.error || t('common.networkError'), 'error');
      replaceUser({ ...user, ...res.body.user });
      if (rolesEditor) rolesEditor.reload();
      say('page-message', t('team.guests.done', { name: res.body.user.name, role: window.PAGE.roleName('member') }), 'success');
    } catch (err) {
      say('page-message', t('common.networkError'), 'error');
    } finally {
      button.disabled = false;
    }
  }

  function render() {
    setTitle('team.pageTitle');
    renderGuests();
    $('team').replaceChildren(...state.users.filter((user) => !isWaitingGuest(user)).map((user) => {
      const owner = user.role === 'owner';
      const status = statusOf(user);
      // The row is the name: the email, role, status, last sign-in, positions and unavailability
      // are on the person's sheet (the › next to the name); the actions in the "⋯" menu.
      return el('li', { class: `team-row${user.active ? '' : ' inactive'}`, 'data-status': status },
        el('div', { class: 'team-main' },
          el('p', { class: 'team-name' }, personButton(user),
            user.id === state.meId ? el('span', { class: 'muted', text: ` · ${t('team.you')}` }) : null)),
        // The person's actions sit in a "⋯" menu (the row stays compact): Editează, the email
        // links (only while the server can send: the invitation again while the person has never
        // signed in, a reset link any time; the temporary-password card stays), Resetează
        // parola, Dezactivează / Reactivează and, for a deactivated account, Șterge definitiv.
        owner ? null : actionsMenu(user, [
          { icon: 'edit', text: t('team.edit'), label: t('team.editFor', { name: user.name }), run: () => openEdit(user) },
          state.emailEnabled && user.active && !user.lastLoginAt
            ? { icon: 'mail', text: t('team.resendInvite'), label: t('team.resendInviteFor', { name: user.name }), run: () => sendLink('invite', user) } : null,
          state.emailEnabled && user.active
            ? { icon: 'mail', text: t('team.sendReset'), label: t('team.sendResetFor', { name: user.name }), run: () => sendLink('reset-link', user) } : null,
          { icon: 'key', text: t('team.reset'), label: t('team.resetFor', { name: user.name }), run: () => openConfirm('reset', user) },
          user.active
            ? { icon: 'close', text: t('team.deactivate'), label: t('team.deactivateFor', { name: user.name }), danger: true, run: () => openConfirm('deactivate', user) }
            : { icon: 'restart', text: t('team.reactivate'), label: t('team.reactivateFor', { name: user.name }), run: () => openConfirm('reactivate', user) },
          user.active ? null
            : { icon: 'close', text: t('team.remove'), label: t('team.removeFor', { name: user.name }), danger: true, action: 'remove', run: () => openConfirm('remove', user) },
        ]));
    }));
  }

  // The "⋯" menu of a row: opens under the button (above it when the pane ends there), closes
  // on a choice, Escape or a tap elsewhere; one open at a time.
  let openMenu = null;
  function closeMenu() {
    if (!openMenu) return;
    openMenu.list.hidden = true;
    openMenu.list.classList.remove('opens-up');
    openMenu.button.setAttribute('aria-expanded', 'false');
    openMenu = null;
  }
  function actionsMenu(user, items) {
    const list = el('div', { class: 'menu-list team-menu-list', role: 'group', 'aria-label': t('team.actionsFor', { name: user.name }), hidden: true },
      ...items.filter(Boolean).map((item) => el('button', {
        type: 'button', class: `menu-item${item.danger ? ' danger-text' : ''}`, 'data-icon': item.icon, 'data-action': item.action || null, 'aria-label': item.label,
        onclick: () => { closeMenu(); item.run(); },
      }, item.text)));
    const button = el('button', { type: 'button', class: 'secondary menu-button team-menu-button', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-label': t('team.actionsFor', { name: user.name }) }, el('span', { 'aria-hidden': 'true', text: '⋯' }));
    button.addEventListener('click', () => {
      const wasOpen = openMenu && openMenu.list === list;
      closeMenu();
      if (wasOpen) return;
      list.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      openMenu = { list, button };
      // no room under the button (the pane or the window ends): the list opens upwards
      const pane = button.closest('[data-list-pane], .list-pane') || document.documentElement;
      const limit = Math.min(pane.getBoundingClientRect().bottom, window.innerHeight);
      if (list.getBoundingClientRect().bottom > limit - 8 && button.getBoundingClientRect().top > list.offsetHeight + 8) list.classList.add('opens-up');
      list.querySelector('button').focus();
    });
    return el('div', { class: 'menu team-menu' }, button, list);
  }
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && openMenu) { const b = openMenu.button; closeMenu(); b.focus(); } });
  document.addEventListener('pointerdown', (event) => { if (openMenu && !openMenu.list.parentElement.contains(event.target)) closeMenu(); });

  async function load() {
    const res = await api('/api/team');
    if (!res.ok) {
      $('status').removeAttribute('data-i18n');
      $('status').textContent = res.body.error || t('common.networkError');
      return;
    }
    state.users = res.body.users;
    state.positions = res.body.positions || [];
    state.roles = res.body.roles || [];
    state.builtins = res.body.builtins || [];
    renderRoleOptions();
    state.baseUrl = res.body.baseUrl;
    state.emailEnabled = Boolean(res.body.emailEnabled);
    $('status').hidden = true;
    render();
  }

  // POST /api/team/:id/invite | reset-link -> a page message with the address.
  async function sendLink(path, user, messageId = 'page-message') {
    say(messageId, '', 'success');
    try {
      const res = await api(`/api/team/${user.id}/${path}`, { method: 'POST' });
      if (!res.ok) return say(messageId, res.body.error || t('common.networkError'), 'error');
      replaceUser(res.body.user);
      say(messageId, t(path === 'invite' ? 'team.invited' : 'team.resetLinkSent', { email: res.body.sentTo }), 'success');
      return true;
    } catch (err) {
      say(messageId, t('common.networkError'), 'error');
    }
    return false;
  }

  function replaceUser(user) {
    state.users = state.users.map((u) => (u.id === user.id ? user : u));
    render();
  }

  // --- dialogs ----------------------------------------------------------------------

  for (const button of document.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => button.closest('dialog').close());
  }

  // With email: "Trimite invitația pe email" is the primary action and the temporary-password
  // card the secondary one; without: the card alone.
  $('add-person').addEventListener('click', () => {
    $('add-form').reset();
    say('add-message', '', 'error');
    $('add-submit-email').hidden = !state.emailEnabled;
    $('add-email-hint').hidden = !state.emailEnabled;
    $('add-submit').className = state.emailEnabled ? 'secondary' : '';
    const active = state.positions.filter((p) => p.active);
    $('add-positions').replaceChildren(...active.map((p) => el('label', { class: 'checkbox' },
      el('input', { type: 'checkbox', name: 'add-position', value: String(p.id) }),
      el('span', { text: window.PAGE.positionLabel(p) }))));
    $('add-positions-choice').hidden = !active.length;
    $('add-dialog').showModal();
    $('add-name').focus();
  });

  $('add-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const byEmail = state.emailEnabled && event.submitter && event.submitter.id === 'add-submit-email';
    const role = new FormData($('add-form')).get('add-role');
    const positionIds = [...document.querySelectorAll('#add-positions input:checked')].map((box) => Number(box.value));
    $('add-submit').disabled = true;
    $('add-submit-email').disabled = true;
    try {
      const res = await api('/api/team', { method: 'POST', body: { name: $('add-name').value, email: $('add-email').value, role, positionIds } });
      if (!res.ok) return say('add-message', res.body.error || t('common.networkError'), 'error');
      await load();
      if (rolesEditor) rolesEditor.reload();
      $('add-dialog').close();
      if (byEmail && await sendLink('invite', res.body.user)) return;
      // No email (or it failed: the page message says so): the card with the temporary password.
      showResult('created', res.body.user, res.body.temporaryPassword);
    } catch (err) {
      say('add-message', t('common.networkError'), 'error');
    } finally {
      $('add-submit').disabled = false;
      $('add-submit-email').disabled = false;
    }
  });

  function renderRoleHelp() {
    $('edit-role-help').textContent = roleHelpOf($('edit-role').value);
  }
  $('edit-role').addEventListener('change', renderRoleHelp);

  function openEdit(user) {
    state.editing = user;
    $('edit-name').value = user.name;
    $('edit-email').value = user.email;
    $('edit-role').value = roleValue(user);
    renderRoleHelp();
    $('edit-positions').replaceChildren(...state.positions.filter((p) => p.active || (user.positionIds || []).includes(p.id)).map((p) => el('label', { class: 'checkbox' },
      el('input', { type: 'checkbox', name: 'edit-position', value: String(p.id), checked: (user.positionIds || []).includes(p.id) ? 'checked' : null }),
      el('span', { text: window.PAGE.positionLabel(p) }))));
    say('edit-message', '', 'error');
    $('edit-dialog').showModal();
    $('edit-name').focus();
  }

  $('edit-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const user = state.editing;
    const res = await api(`/api/team/${user.id}`, { method: 'PATCH', body: { name: $('edit-name').value, email: $('edit-email').value, role: $('edit-role').value } });
    if (!res.ok) return say('edit-message', res.body.error || t('common.networkError'), 'error');
    const positionIds = [...document.querySelectorAll('#edit-positions input:checked')].map((box) => Number(box.value));
    const pos = await api(`/api/team/${user.id}/positions`, { method: 'PUT', body: { positionIds } });
    if (!pos.ok) return say('edit-message', pos.body.error || t('common.networkError'), 'error');
    replaceUser(pos.body.user);
    if (rolesEditor) rolesEditor.reload();
    $('edit-dialog').close();
    say('page-message', t('team.saved', { name: res.body.user.name }), 'success');
  });

  function openConfirm(action, user) {
    state.confirm = { action, user };
    $('confirm-heading').textContent = t(`team.confirm.${action}Heading`, { name: user.name });
    $('confirm-text').textContent = t(`team.confirm.${action}Text`, { name: user.name });
    $('confirm-yes').textContent = t(`team.confirm.${action}Yes`);
    $('confirm-yes').className = action === 'deactivate' || action === 'remove' ? 'danger' : '';
    say('confirm-message', '', 'error');
    $('confirm-dialog').showModal();
  }

  $('confirm-yes').addEventListener('click', async () => {
    const { action, user } = state.confirm;
    const path = action === 'reset' ? 'reset-password' : action;
    $('confirm-yes').disabled = true;
    try {
      if (action === 'remove') {
        const res = await api(`/api/team/${user.id}`, { method: 'DELETE' });
        if (!res.ok) return say('confirm-message', res.body.error || t('common.networkError'), 'error');
        state.users = state.users.filter((u) => u.id !== user.id);
        render();
        $('confirm-dialog').close();
        say('page-message', t('team.removed', { name: user.name }), 'success');
        if (rolesEditor) rolesEditor.reload(); // a role's people count
        return;
      }
      const res = await api(`/api/team/${user.id}/${path}`, { method: 'POST' });
      if (!res.ok) return say('confirm-message', res.body.error || t('common.networkError'), 'error');
      replaceUser(res.body.user);
      $('confirm-dialog').close();
      if (action === 'reset') showResult('reset', res.body.user, res.body.temporaryPassword);
      else say('page-message', t(`team.${action}d`, { name: user.name }), 'success');
    } finally {
      $('confirm-yes').disabled = false;
    }
  });

  // --- the result card (shown once) -------------------------------------------------

  function welcomeMessage() {
    const { user, password } = state.result;
    return t('team.welcome', { appName: document.documentElement.dataset.appName || '', url: baseUrl(), email: user.email, password });
  }

  function renderResult() {
    const { kind, user, password } = state.result;
    $('result-heading').textContent = t(kind === 'created' ? 'team.createdHeading' : 'team.resetHeading', { name: user.name });
    $('result-email').textContent = user.email;
    $('result-password').textContent = password;
    $('result-message').value = welcomeMessage();
  }

  function showResult(kind, user, password) {
    state.result = { kind, user, password };
    renderResult();
    say('copy-status', '', 'success');
    $('share-message').hidden = typeof navigator.share !== 'function';
    $('result-dialog').showModal();
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      // No clipboard API (http, older browsers): select and copy.
      const area = $('result-message');
      const before = area.value;
      area.value = text;
      area.select();
      const ok = document.execCommand && document.execCommand('copy');
      area.value = before;
      return Boolean(ok);
    }
  }

  $('copy-password').addEventListener('click', async () => {
    say('copy-status', (await copy(state.result.password)) ? t('team.copiedPassword') : t('team.copyFailed'), 'success');
  });
  $('copy-message').addEventListener('click', async () => {
    say('copy-status', (await copy(welcomeMessage())) ? t('team.copiedMessage') : t('team.copyFailed'), 'success');
  });
  $('share-message').addEventListener('click', () => {
    navigator.share({ text: welcomeMessage() }).catch(() => {});
  });
  // The password is gone once the card closes.
  $('result-dialog').addEventListener('close', () => {
    state.result = null;
    $('result-password').textContent = '';
    $('result-message').value = '';
  });

  // A person's role as shown: a role the owner created (its emoji and name) or a built-in one.
  const customOf = (user) => (user.customRoleId ? state.roles.find((r) => r.id === user.customRoleId) : null);
  const personRole = (user) => { const c = customOf(user); return c ? (c.emoji ? `${c.emoji} ${c.name}` : c.name) : window.PAGE.roleLabel(user.role); };
  const roleValue = (user) => (user.customRoleId ? `custom:${user.customRoleId}` : user.role);

  // The role choices: the built-in ones (the emoji before each name, PAGE.roleLabel) and the
  // roles the owner created (Echipa → Roluri) after them.
  const BUILT_IN = ['presenter', 'leader', 'operator', 'member', 'guest'];
  let rolesEditor = null; // Echipa → Roluri (the owner): its counts follow the people's roles
  function renderRoleOptions() {
    const select = $('edit-role');
    const current = select.value;
    select.replaceChildren(...BUILT_IN.map((role) => el('option', { value: role, text: window.PAGE.roleLabel(role) })),
      ...state.roles.map((r) => el('option', { value: `custom:${r.id}`, text: r.emoji ? `${r.emoji} ${r.name}` : r.name })));
    if (current) select.value = current;
    // the built-in radios of "Persoană nouă": the names / emoji the owner chose, the rights they have
    for (const role of BUILT_IN) {
      const option = document.querySelector(`#add-form input[name="add-role"][value="${role}"]`);
      const box = option && option.parentElement.querySelector('span');
      if (!box) continue;
      box.replaceChildren(el('strong', null, el('span', { class: 'role-emoji', 'aria-hidden': 'true', text: window.PAGE.roleEmoji(role) }), ' ', el('span', { text: window.PAGE.roleName(role) })),
        el('span', { class: 'hint', text: roleHelpOf(role) }));
    }
    const checked = new FormData($('add-form')).get('add-role');
    $('add-custom-roles').replaceChildren(...state.roles.map((r) => el('label', { class: 'role-option' },
      el('input', { type: 'radio', name: 'add-role', value: `custom:${r.id}`, checked: checked === `custom:${r.id}` ? 'checked' : null }),
      el('span', null,
        el('strong', null, el('span', { class: 'role-emoji', 'aria-hidden': 'true', text: r.emoji || '' }), r.emoji ? ' ' : '', el('span', { text: r.name })),
        el('span', { class: 'hint', text: roleHelpOf(`custom:${r.id}`) })))));
  }
  function roleHelpOf(value) {
    const match = /^custom:(\d+)$/.exec(value);
    const builtin = (state.builtins || []).find((b) => b.role === value);
    // a built-in role whose rights the owner changed: say what it can do now
    if (!match && builtin && builtin.customized) return t('customRoles.help', { perms: builtin.perms.length ? builtin.perms.map((p) => t(`customRoles.permsShort.${p}`)).join(', ') : t('customRoles.noRights') });
    if (!match) return t(`team.roleHelp.${value}`);
    const r = state.roles.find((x) => x.id === Number(match[1]));
    if (!r) return '';
    const perms = r.perms.length ? r.perms.map((p) => t(`customRoles.permsShort.${p}`)).join(', ') : t('customRoles.noRights');
    return `${t(`customRoles.bases.${r.base}`)}. ${t('customRoles.help', { perms })}`;
  }
  renderRoleOptions();

  document.addEventListener('i18n:change', () => {
    render();
    renderRoleOptions();
    renderRoleHelp();
    if (state.result) renderResult();
  });

  // --- the owner's tabs: Persoane · Poziții · Indisponibilități ------------------------------

  const TABS = ['people', 'positions', 'roles', 'unavail'];
  const tabButtons = [...document.querySelectorAll('#team-tabs [role="tab"]')];
  const INFO_KEYS = { people: 'team.intro', positions: 'positions.intro', roles: 'customRoles.intro', unavail: 'team.unavailIntro' };
  const currentTab = () => (tabButtons.find((b) => b.getAttribute('aria-selected') === 'true') || {}).dataset?.tab || 'people';
  // the "i" next to the title: the explanation of the open tab (the directory for the others)
  let ownerPage = false;
  $('team-title').append(window.INFO_TIP.button({
    id: 'team-info',
    label: () => t('info.about', { what: ownerPage ? tabButtons.find((b) => b.dataset.tab === currentTab()).textContent : t('team.heading') }),
    text: () => t(ownerPage ? INFO_KEYS[currentTab()] : 'team.directoryIntro'),
  }));
  function showTab(name) {
    for (const tab of TABS) $(`${tab}-panel`).hidden = tab !== name;
    say('page-message', '', ''); // a message of the tab left behind ("Modificările … au fost salvate") goes
    const url = new URL(window.location.href);
    if (name === 'people') url.searchParams.delete('tab'); else url.searchParams.set('tab', name);
    window.history.replaceState(null, '', url);
    if (name === 'unavail') renderUnavailAll();
  }
  window.PAGE.setupTabs(tabButtons, (index) => showTab(tabButtons[index].dataset.tab));

  // Everyone's upcoming ranges (the owner's Indisponibilități tab), read-only.
  function renderUnavailAll() {
    const year = String(new Date().getFullYear());
    const rows = state.users.filter((u) => (u.unavailability || []).length);
    $('unavail-all-empty').hidden = rows.length > 0;
    $('unavail-all').replaceChildren(...rows.map((u) => el('li', { class: 'unavail-all-row' },
      el('span', { class: 'unavail-all-name', text: u.name }),
      ...u.unavailability.map((r) => el('span', { class: 'pill unavail-pill', text: `${r.dateFrom === r.dateTo ? formatDate(r.dateFrom, year) : t('unavail.range', { from: formatDate(r.dateFrom, year), to: formatDate(r.dateTo, year) })}${r.note ? ` · ${r.note}` : ''}` })))));
  }

  // --- every other role: the read-only directory ------------------------------------------

  async function loadDirectory() {
    const res = await api('/api/team/directory');
    if (!res.ok) {
      $('status').removeAttribute('data-i18n');
      $('status').textContent = res.body.error || t('common.networkError');
      return;
    }
    state.users = res.body.users;
    state.positions = res.body.positions || [];
    state.roles = res.body.roles || [];
    $('status').hidden = true;
    renderDirectory();
  }

  function renderDirectory() {
    $('directory').replaceChildren(...state.users.map((user) => el('li', { class: 'team-row directory-row' },
      // the name only: role, positions and unavailability are on the person's sheet (the ›)
      el('div', { class: 'team-main' },
        el('p', { class: 'team-name' }, personButton(user), user.me ? el('span', { class: 'muted', text: ` · ${t('team.you')}` }) : null)))));
  }

  (async () => {
    const me = await window.SHELL.me;
    state.meId = me && me.user.id;
    const owner = Boolean(me && me.user.role === 'owner');
    $('add-person').hidden = !owner;
    $('my-profile').hidden = owner;
    $('team-tabs').hidden = !owner;
    $('directory').hidden = owner;
    $('team').hidden = !owner;
    ownerPage = owner;
    if (!owner) {
      document.addEventListener('i18n:change', renderDirectory);
      await loadDirectory();
      return;
    }
    window.POSITIONS_EDITOR.mount($('positions-editor'));
    document.addEventListener('positions:people', () => load()); // the people's chips follow
    // a role changed or deleted: the people's roles may have changed too (reload the list)
    rolesEditor = window.ROLES_EDITOR.mount($('roles-editor'), { intro: false, onChange: (roles) => { state.roles = roles; renderRoleOptions(); load(); } });
    await load();
    // ?guest=<id> (the "joined with the church account" notice): their row among the Oaspeți,
    // with "Dă rolul Membru" ready; a person who has a role by now: their edit dialog.
    // ?person=<id>: straight to the person's edit dialog.
    const query = new URLSearchParams(window.location.search);
    const wanted = state.users.find((u) => u.id === Number(query.get('guest') || query.get('person')));
    const row = wanted && query.get('guest') && isWaitingGuest(wanted) ? document.querySelector(`#guest-list [data-guest="${wanted.id}"]`) : null;
    if (row) {
      state.highlightGuest = wanted.id; // kept when the list renders again
      row.classList.add('highlight');
      row.scrollIntoView({ block: 'center' });
      row.querySelector('.guest-give').focus();
    } else if (wanted) openEdit(wanted);
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (TABS.includes(asked) && asked !== 'people') {
      const index = tabButtons.findIndex((b) => b.dataset.tab === asked);
      tabButtons.forEach((b, i) => { b.setAttribute('aria-selected', String(i === index)); b.tabIndex = i === index ? 0 : -1; });
      showTab(asked);
    }
    document.addEventListener('i18n:change', () => { if (!$('unavail-panel').hidden) renderUnavailAll(); });
  })().catch(() => {
    $('status').textContent = t('common.networkError');
  });
})();
