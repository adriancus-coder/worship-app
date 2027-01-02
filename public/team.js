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
  const state = { users: [], positions: [], accountUrl: null, baseUrl: null, emailEnabled: false, meId: null, editing: null, confirm: null, result: null };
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

  // --- a person's row (everyone): the whole row opens the card ---------------------------
  const initials = (name) => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || '?';
  function personRow(user) {
    return el('button', { type: 'button', class: 'group-row person-open', 'data-person': String(user.id), onclick: () => openPerson(user.id) },
      el('span', { class: 'person-initials', 'aria-hidden': 'true', text: initials(user.name) }),
      el('span', { class: 'team-main' },
        el('span', { class: 'team-name' }, el('span', { text: user.name }), user.id === state.meId || user.me ? el('span', { class: 'muted', text: ` · ${t('team.you')}` }) : null),
        user.active === false ? el('span', { class: 'person-state', text: t('team.status.inactive') }) : null),
      el('span', { class: 'person-role', text: window.PAGE.roleLabel(user.role) }),
      el('span', { class: 'group-go', 'aria-hidden': 'true' }));
  }

  async function openPerson(id) {
    const res = await api(`/api/team/directory/${id}`);
    if (!res.ok) return;
    const d = res.body;
    const u = d.user;
    const posLabel = (pid) => { const p = d.positions.find((x) => x.id === pid); return p ? window.PAGE.positionLabel(p) : null; };
    const section = (heading, ...children) => el('section', { class: 'person-section' }, el('h3', { text: heading }), ...children);
    const when = (a) => `${formatDate(a.eventDate, d.today.slice(0, 4))}${a.startTime ? ` · ${a.startTime}` : ''}`;
    const status = 'mustChangePassword' in u ? statusOf(u) : null; // the owner: activ / trebuie să-și schimbe parola / dezactivat
    $('person-body').replaceChildren(...[
      el('p', { class: 'team-meta' }, el('span', { class: `pill role-pill role-${u.role}`, text: window.PAGE.roleLabel(u.role) }),
        status ? el('span', { class: `pill status-pill status-${status}`, text: t(`team.status.${status}`) })
          : (u.active ? null : el('span', { class: 'pill status-pill status-inactive', text: t('team.person.inactive') }))),
      (u.duties || []).length ? el('p', { class: 'muted person-duties', text: u.duties.map((d) => t(`team.duty.${d}`)).join(' · ') }) : null,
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
        : el('p', { class: 'muted', text: t('team.person.noUpcoming') })),
    ].filter(Boolean));
    renderActions(state.users.find((x) => x.id === id));
    $('person-heading').textContent = u.name;
    $('person-close').textContent = t('team.person.close');
    $('person-dialog').showModal();
  }
  $('person-close').addEventListener('click', () => $('person-dialog').close());

  function render() {
    setTitle('team.pageTitle');
    renderMembers($('team'), state.users,
      (user) => el('li', { class: `team-row${user.active ? '' : ' inactive'}`, 'data-status': statusOf(user) }, personRow(user)));
  }

  // The people: a long team starts with the first ones and a search by name.
  const MEMBERS_SHOWN = 10;
  const plain = (text) => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
  function renderMembers(list, users, rowOf) {
    const long = users.length > MEMBERS_SHOWN;
    const query = long ? plain($('member-search').value.trim()) : '';
    const found = query ? users.filter((user) => plain(user.name).includes(query)) : users;
    const short = long && !query && !state.allMembers;
    $('members').hidden = false;
    $('members-count').textContent = String(users.filter((user) => user.active !== false).length);
    $('member-search').hidden = !long;
    $('member-search').placeholder = t('team.search');
    $('search-none').hidden = found.length > 0;
    list.hidden = !found.length;
    list.replaceChildren(...(short ? found.slice(0, MEMBERS_SHOWN) : found).map(rowOf));
    $('members-more').hidden = !short;
    $('members-more').textContent = t('events.showAll', { n: users.length });
  }
  const renderPeople = () => (ownerPage ? render() : renderDirectory());
  $('member-search').addEventListener('input', renderPeople);
  $('members-more').addEventListener('click', () => {
    state.allMembers = true;
    renderPeople();
    const next = document.querySelectorAll('#members .person-open')[MEMBERS_SHOWN];
    if (next) next.focus();
  });

  // The owner's actions, at the end of the person's card: Editează, the email links (only while
  // the server can send: the invitation again while the person has never signed in, a reset link
  // any time; the temporary-password card stays), Resetează parola, Dezactivează / Reactivează
  // and, for a deactivated account, Șterge definitiv. The owner's own card has none.
  function renderActions(user) {
    const box = $('person-actions');
    const shown = ownerPage && user && user.role !== 'owner';
    box.hidden = !shown;
    if (!shown) return box.replaceChildren();
    box.setAttribute('aria-label', t('team.actionsFor', { name: user.name }));
    const items = [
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
    ];
    box.replaceChildren(...items.filter(Boolean).map((item) => el('button', {
      type: 'button', class: `group-row${item.danger ? ' danger-text' : ''}`, 'data-icon': item.icon, 'data-action': item.action || null, 'aria-label': item.label,
      onclick: () => { $('person-dialog').close(); item.run(); },
    }, el('span', { text: item.text }))));
  }

  async function load() {
    const res = await api('/api/team');
    if (!res.ok) {
      $('status').removeAttribute('data-i18n');
      $('status').textContent = res.body.error || t('common.networkError');
      return;
    }
    state.users = res.body.users;
    state.positions = res.body.positions || [];
    state.accountUrl = res.body.accountUrl;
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
    addRole.set(null);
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
    const positionIds = [...document.querySelectorAll('#add-positions input:checked')].map((box) => Number(box.value));
    $('add-submit').disabled = true;
    $('add-submit-email').disabled = true;
    try {
      const res = await api('/api/team', { method: 'POST', body: { name: $('add-name').value, email: $('add-email').value, ...addRole.value(), positionIds } });
      if (!res.ok) return say('add-message', res.body.error || t('common.networkError'), 'error');
      await load();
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

  function openEdit(user) {
    state.editing = user;
    $('edit-name').value = user.name;
    $('edit-email').value = user.email;
    editRole.set(user);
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
    const res = await api(`/api/team/${user.id}`, { method: 'PATCH', body: { name: $('edit-name').value, email: $('edit-email').value, ...(user.roleFromAccount ? {} : editRole.value()) } });
    if (!res.ok) return say('edit-message', res.body.error || t('common.networkError'), 'error');
    const positionIds = [...document.querySelectorAll('#edit-positions input:checked')].map((box) => Number(box.value));
    const pos = await api(`/api/team/${user.id}/positions`, { method: 'PUT', body: { positionIds } });
    if (!pos.ok) return say('edit-message', pos.body.error || t('common.networkError'), 'error');
    replaceUser(pos.body.user);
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

  // --- the role and its ticks (TEAM-ROLES, lib/roles.js) -----------------------------------
  // One role (Lider, Operator, Membru) and what the person may do. Set at the church account:
  // shown here, changed there. Owner is given only at the account.
  const ROLES = ['leader', 'operator', 'member'];
  const DUTIES = ['songs', 'live', 'projector', 'team', 'school'];
  const STARTING = { leader: ['songs', 'live', 'team'], operator: ['songs', 'live', 'projector'], member: [] };
  function roleBox(container, prefix) {
    let role = 'member';
    let duties = [];
    let locked = false;
    const tidy = (list) => DUTIES.filter((d) => list.includes(d) && !(d === 'school' && list.includes('songs')));
    function toggle(duty, on) {
      duties = on ? [...duties, duty] : duties.filter((d) => d !== duty);
      if (on && duty === 'projector' && !duties.includes('live')) duties.push('live');
      if (!on && duty === 'live') duties = duties.filter((d) => d !== 'projector');
      duties = tidy(duties);
      render();
      const box = container.querySelector(`[data-duty="${duty}"]`);
      if (box) box.focus();
    }
    function render() {
      const select = el('select', { id: `${prefix}-role`, disabled: locked ? 'disabled' : null, onchange: () => {
        role = select.value;
        duties = [...STARTING[role]];
        render();
        $(`${prefix}-role`).focus();
      } }, ...ROLES.map((r) => el('option', { value: r, text: window.PAGE.roleLabel(r) })));
      select.value = role;
      container.replaceChildren(
        el('label', null, el('span', { text: t('team.roleLabel') }), select),
        locked ? el('p', { class: 'hint role-locked' }, el('span', { text: `${t('team.rolesFromAccount')} ` }), state.accountUrl ? el('a', { href: state.accountUrl, text: t('team.openAccount') }) : null)
          : el('p', { class: 'hint', id: `${prefix}-role-help`, text: t(`team.roleHelp.${role}`) }),
        ...(role === 'member' ? [] : [el('fieldset', { class: 'role-choice duty-choice', id: `${prefix}-duties`, disabled: locked ? 'disabled' : null },
          el('legend', { text: t('team.dutiesLabel') }),
          ...DUTIES.filter((d) => d !== 'school' || !duties.includes('songs')).map((d) => el('label', { class: 'role-option' },
            el('input', { type: 'checkbox', 'data-duty': d, checked: duties.includes(d) ? 'checked' : null, onchange: (event) => toggle(d, event.target.checked) }),
            el('span', null, el('strong', { text: t(`team.duty.${d}`) }), el('span', { class: 'hint', text: t(`team.dutyHelp.${d}`) })))))]));
    }
    return {
      render,
      value: () => ({ role, duties }),
      set(user) {
        role = user ? user.role : 'member';
        duties = user ? [...user.duties] : [];
        locked = Boolean(user && user.roleFromAccount);
        render();
      },
    };
  }
  const addRole = roleBox($('add-role-box'), 'add');
  const editRole = roleBox($('edit-role-box'), 'edit');

  document.addEventListener('i18n:change', () => {
    if (ownerPage) render();
    addRole.render();
    editRole.render();
    if (state.result) renderResult();
  });

  // --- the owner's parts: the people, then Poziții · Absențe from "Administrează" ----

  const TABS = ['people', 'positions', 'unavail'];
  const TITLES = { people: 'team.heading', positions: 'team.tabs.positions', unavail: 'team.tabs.unavailability' };
  const INFO_KEYS = { people: 'team.intro', positions: 'positions.intro', unavail: 'team.unavailIntro' };
  let openTab = 'people';
  // the "i" next to the title: the explanation of the open part (the directory for the others)
  let ownerPage = false;
  $('team-title').append(window.INFO_TIP.button({
    id: 'team-info',
    label: () => t('info.about', { what: t(TITLES[openTab]) }),
    text: () => t(ownerPage ? INFO_KEYS[openTab] : 'team.directoryIntro'),
  }));
  function showTab(name, { focus = true } = {}) {
    const from = openTab;
    openTab = name;
    for (const tab of TABS) $(`${tab}-panel`).hidden = tab !== name;
    $('tab-people').hidden = name === 'people';
    $('add-person').hidden = name !== 'people';
    $('team-heading').dataset.i18n = TITLES[name];
    $('team-heading').textContent = t(TITLES[name]);
    say('page-message', '', ''); // a message of the part left behind ("Modificările … au fost salvate") goes
    const url = new URL(window.location.href);
    if (name === 'people') url.searchParams.delete('tab'); else url.searchParams.set('tab', name);
    window.history.replaceState(null, '', url);
    if (name === 'unavail') renderUnavailAll();
    if (focus) $(name === 'people' ? `tab-${from}` : 'tab-people').focus();
  }
  for (const tab of TABS) $(`tab-${tab}`).addEventListener('click', () => showTab(tab));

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
    $('status').hidden = true;
    renderDirectory();
  }

  function renderDirectory() {
    // the name and the role; positions and unavailability are on the person's card
    renderMembers($('directory'), state.users, (user) => el('li', { class: 'team-row directory-row' }, personRow(user)));
  }

  (async () => {
    const me = await window.SHELL.me;
    state.meId = me && me.user.id;
    const owner = Boolean(me && me.user.role === 'owner');
    $('add-person').hidden = !owner;
    $('my-profile').hidden = owner;
    $('team-tabs').hidden = !owner;
    (owner ? $('directory') : $('team')).remove();
    ownerPage = owner;
    if (!owner) {
      document.addEventListener('i18n:change', renderDirectory);
      await loadDirectory();
      return;
    }
    window.POSITIONS_EDITOR.mount($('positions-editor'));
    document.addEventListener('positions:people', () => load()); // the people's chips follow
    await load();
    // ?person=<id> (the "joined with the church account" notice): the person's edit dialog
    const wanted = state.users.find((u) => u.id === Number(new URLSearchParams(window.location.search).get('person')));
    if (wanted && wanted.role !== 'owner') openEdit(wanted);
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (TABS.includes(asked) && asked !== 'people') {
      showTab(asked, { focus: false });
    }
    document.addEventListener('i18n:change', () => { if (!$('unavail-panel').hidden) renderUnavailAll(); });
  })().catch(() => {
    $('status').textContent = t('common.networkError');
  });
})();
