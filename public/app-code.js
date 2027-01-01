'use strict';

// The code page (routes/account.js, LOGIN-FIRST-TRY): shows the one-time code from the
// address, in two groups of three, easier to remember on the way to the app.
(function () {
  const code = /^#(\d{3})(\d{3})$/.exec(window.location.hash);
  document.getElementById('with-code').hidden = !code;
  document.getElementById('no-code').hidden = Boolean(code);
  if (code) document.getElementById('code').textContent = `${code[1]} ${code[2]}`;
})();
