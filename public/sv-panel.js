'use strict';

// WORSHIP-TRANSLATE-PANEL: Sanctuary Voice's live translation on the operator console, in
// the same tab. The server asks SV (through the church pairing) whether this person is an
// Owner or Operator there (routes/sv-panel.js); only then the panel shows. The panel is SV's
// own Live code in a frame: Start / Stop, the microphone (captured here, sent to the church's
// room), the languages heard, the listeners, the state and the listener QR.
//
// It must not stop by accident:
//   - the console is one page, so every view of it (Program / Adaugă, the song editor, the big
//     lyrics, the projector settings) keeps the frame, its microphone and its connection;
//   - the service runs on SV's server: a reload or a dropped connection only reconnects the
//     microphone (SV's panel does that by itself); listeners keep the translation meanwhile;
//   - leaving live here (Încheie / Retrage din live) or leaving the console (← Ieși) asks
//     "Oprești și traducerea?" first (SV_PANEL.askBeforeLeaving), and a reload asks the
//     browser's own question while it runs.
// Not paired, or SV not answering: a short note instead (and a quiet retry when SV is down).
//
//   SV_PANEL.running()                      the translation runs (as SV last said)
//   SV_PANEL.askBeforeLeaving() -> Promise<'stop' | 'keep' | 'cancel' | 'none'>
//   SV_PANEL.stop() -> Promise<boolean>
//   SV_PANEL.leaving()                      the page is about to go on purpose: no browser question

(function () {
  const box = document.getElementById('sv-panel');
  if (!box) return;
  const { t } = window.I18N;
  const STORE_KEY = 'wa_sv_panel';
  const RETRY_MS = 30 * 1000;

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children) if (child) node.append(child);
    return node;
  }

  let svOrigin = null;
  let frame = null;
  let state = { running: false, reconnecting: false };
  let leavingOnPurpose = false;
  let retryTimer = null;
  let seq = 0;
  const pending = new Map(); // stop requests waiting for the panel's answer

  // --- the frame, or the note ------------------------------------------------------------------

  const title = el('span', { class: 'sv-panel-title' });
  const status = el('span', { class: 'sv-panel-state' });
  const summary = el('summary', { class: 'sv-panel-row' }, title, status);
  const body = el('div', { class: 'sv-panel-body' });
  box.append(summary, body);
  try { box.open = localStorage.getItem(STORE_KEY) !== 'closed'; } catch (err) { box.open = true; }
  box.addEventListener('toggle', () => {
    try { localStorage.setItem(STORE_KEY, box.open ? 'open' : 'closed'); } catch (err) { /* this page only */ }
  });

  function renderSummary() {
    title.textContent = t('svPanel.label');
    status.textContent = frame === null ? '' : state.reconnecting ? t('svPanel.stateReconnecting') : state.running ? t('svPanel.stateRunning') : t('svPanel.stateStopped');
    status.className = `sv-panel-state${state.running ? (state.reconnecting ? ' is-problem' : ' is-on') : ''}`;
  }

  function note(key, withRetry) {
    frame = null;
    svOrigin = null;
    state = { running: false, reconnecting: false };
    body.replaceChildren(el('p', { class: 'hint sv-panel-note', role: 'status', text: t(key) }));
    if (withRetry) {
      const button = el('button', { type: 'button', class: 'secondary', 'data-icon': 'refresh', text: t('svPanel.retry') });
      button.addEventListener('click', load);
      body.append(button);
    }
    box.hidden = false;
    box.classList.add('is-note');
    renderSummary();
  }

  function show(answer) {
    box.classList.remove('is-note');
    svOrigin = answer.svOrigin;
    frame = el('iframe', {
      class: 'sv-panel-frame',
      src: answer.url,
      title: t('svPanel.label'),
      // The microphone is captured inside the panel; the screen stays awake while it runs.
      allow: 'microphone; screen-wake-lock; clipboard-write',
    });
    body.replaceChildren(frame);
    box.hidden = false;
    renderSummary();
  }

  function load() {
    clearTimeout(retryTimer);
    const lang = window.I18N.lang === 'en' ? 'en' : 'ro';
    const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    fetch(`/api/sv-panel?lang=${lang}&theme=${theme}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { state: 'hidden' }))
      .then((answer) => {
        if (answer.state === 'ready') show(answer);
        else if (answer.state === 'not_paired') note('svPanel.notPaired', false);
        else if (answer.state === 'unreachable') {
          note('svPanel.unreachable', true);
          retryTimer = setTimeout(load, RETRY_MS);
        } else {
          box.hidden = true; // SV said no: nothing at all
        }
      })
      .catch(() => {
        note('svPanel.unreachable', true);
        retryTimer = setTimeout(load, RETRY_MS);
      });
  }

  // --- what the panel says ----------------------------------------------------------------------

  window.addEventListener('message', (event) => {
    if (frame === null || event.origin !== svOrigin || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (!data || data.source !== 'sv-panel') return;
    if (data.type === 'state') {
      state = { running: data.running === true, reconnecting: data.reconnecting === true };
      if (Number.isFinite(data.height) && data.height > 0) frame.style.height = `${Math.min(Math.ceil(data.height), 2000)}px`;
      renderSummary();
      document.dispatchEvent(new CustomEvent('sv-panel:state', { detail: { ...state } }));
    } else if (data.type === 'stopped') {
      const done = pending.get(data.id);
      if (done) { pending.delete(data.id); done(data.ok === true); }
    } else if (data.type === 'closed') {
      note('svPanel.closed', false);
    }
  });

  function stop() {
    if (frame === null || !state.running) return Promise.resolve(true);
    const id = `stop-${++seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { pending.delete(id); resolve(false); }, 10 * 1000);
      pending.set(id, (ok) => { clearTimeout(timer); resolve(ok); });
      frame.contentWindow.postMessage({ source: 'worship', type: 'stop', id }, svOrigin);
    });
  }

  // The stop did not go through: said in the panel's place, the person stays here.
  function failed() {
    const line = el('p', { class: 'message sv-panel-error', role: 'alert', text: t('svPanel.stopFailed') });
    body.prepend(line);
    box.open = true;
    setTimeout(() => line.remove(), 15 * 1000);
  }

  // --- "Oprești și traducerea?" -----------------------------------------------------------------

  const ask = el('dialog', { id: 'sv-stop-dialog', 'aria-labelledby': 'sv-stop-heading' });
  const form = el('form', { method: 'dialog' });
  const heading = el('h2', { id: 'sv-stop-heading' });
  const text = el('p');
  const yes = el('button', { type: 'submit', class: 'danger', value: 'stop' });
  const no = el('button', { type: 'submit', class: 'secondary', value: 'keep' });
  form.append(heading, text, el('div', { class: 'form-actions' }, yes, no));
  ask.append(form);
  document.body.append(ask);
  function renderDialog() {
    heading.textContent = t('svPanel.stopAsk');
    text.textContent = t('svPanel.stopText');
    yes.textContent = t('svPanel.stopYes');
    no.textContent = t('svPanel.stopNo');
  }

  // Before leaving live: nothing to ask when the translation is not running here.
  function askBeforeLeaving() {
    if (frame === null || !state.running) return Promise.resolve('none');
    ask.returnValue = '';
    ask.showModal();
    return new Promise((resolve) => {
      ask.addEventListener('close', () => {
        const choice = ask.returnValue === 'stop' || ask.returnValue === 'keep' ? ask.returnValue : 'cancel';
        if (choice !== 'stop') return resolve(choice);
        stop().then((ok) => {
          if (!ok) failed();
          resolve(ok ? 'stop' : 'cancel');
        });
      }, { once: true });
    });
  }

  // A reload or a closed tab while it runs: the browser's own question (the panel does not ask it).
  window.addEventListener('beforeunload', (event) => {
    if (leavingOnPurpose || frame === null || !state.running) return;
    event.preventDefault();
    event.returnValue = true;
  });

  // "← Ieși" leaves the console: the same question first. Captured before the link's own
  // handler (page.js linkBack); after the answer the link is followed as usual.
  let passExit = false;
  document.addEventListener('click', (event) => {
    const link = event.target.closest && event.target.closest('a.shell-exit');
    if (!link || passExit || frame === null || !state.running || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    askBeforeLeaving().then((choice) => {
      if (choice === 'cancel') return;
      leavingOnPurpose = true;
      passExit = true;
      link.click();
    });
  }, true);

  function render() { renderSummary(); renderDialog(); }
  render();
  document.addEventListener('i18n:change', render);
  box.hidden = true;
  load();

  window.SV_PANEL = {
    running: () => frame !== null && state.running,
    askBeforeLeaving,
    stop,
    leaving: () => { leavingOnPurpose = true; },
  };
})();
