'use strict';

// The phone this is opened on gets its own steps; without JavaScript both stay visible.
const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const android = /Android/.test(navigator.userAgent);
if (ios) document.getElementById('android').hidden = true;
if (android) document.getElementById('ios').hidden = true;

// "Copiază adresa": from the installed app, to paste it into Safari / Chrome.
const copy = document.getElementById('copy');
if (navigator.clipboard) {
  copy.hidden = false;
  copy.addEventListener('click', () => navigator.clipboard.writeText(copy.dataset.url).then(() => { copy.textContent = copy.dataset.done; }).catch(() => {}));
}

// The old app's worker, if this phone still has one, learns about the new sw.js now.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((all) => all.forEach((reg) => reg.update().catch(() => {}))).catch(() => {});
}
