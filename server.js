'use strict';

// "Ne-am mutat" (README.md): one page for every address of the old app. Node only, and
// DATA_DIR is never touched.

const fs = require('fs');
const http = require('http');
const path = require('path');

const MOVED_TO = new URL(process.env.MOVED_TO || 'https://worship.sanctuaryvoice.com').origin;
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.js': 'application/javascript; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2' };

// The only files served, by exact path.
const files = new Map();
for (const file of ['sw.js', 'page.js', 'icons/icon-192.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png',
  'fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2', 'fonts/atkinson-hyperlegible-next-latin-ext-wght-normal.woff2']) {
  files.set(`/${file}`, { body: fs.readFileSync(path.join(PUBLIC, file)), type: TYPES[path.extname(file)] });
}

const pages = Object.fromEntries(['ro', 'en'].map((lang) => [lang, fs.readFileSync(path.join(PUBLIC, `${lang}.html`), 'utf8')
  .replaceAll('{{URL}}', MOVED_TO)
  .replaceAll('{{HOST}}', new URL(MOVED_TO).host)]));

const HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
};

// The language the person used in the app (its wa_lang cookie), else the browser's.
function langOf(req) {
  const saved = /(?:^|;\s*)wa_lang=(ro|en)\b/.exec(req.headers.cookie || '');
  if (saved) return saved[1];
  const first = /\b(ro|en)\b/i.exec(req.headers['accept-language'] || '');
  return first ? first[1].toLowerCase() : 'ro';
}

const server = http.createServer((req, res) => {
  const pathname = req.url.split('?')[0];
  const send = (status, type, body) => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  const json = (status, body) => send(status, 'application/json; charset=utf-8', JSON.stringify(body));
  req.resume();

  if (pathname === '/api/health') return json(200, { ok: true, moved: MOVED_TO, commit: process.env.RENDER_GIT_COMMIT || null });
  const file = files.get(pathname);
  if (file) return send(200, file.type, file.body);
  if (/^\/(api|socket\.io|auth)\//.test(pathname) || !['GET', 'HEAD'].includes(req.method)) {
    return json(410, { code: 'moved', error: langOf(req) === 'ro' ? `Aplicația s-a mutat la ${MOVED_TO}.` : `The app has moved to ${MOVED_TO}.` });
  }
  if (path.extname(pathname)) return send(404, 'text/plain; charset=utf-8', 'Not found');
  send(410, 'text/html; charset=utf-8', pages[langOf(req)]);
});

server.listen(PORT, () => console.log(`Ne-am mutat: port ${PORT} -> ${MOVED_TO}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { server.close(() => process.exit(0)); server.closeAllConnections(); });
