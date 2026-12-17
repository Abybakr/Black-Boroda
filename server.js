'use strict';
/*
 * Black Boroda: сервер сайта.
 * Публичные страницы и API записи — роль базы bb_site; панель администратора — bb_admin.
 * Запуск: npm start (настройки в файле .env, см. README.md).
 */
const http = require('http');
const net = require('net');
const path = require('path');
const config = require('./src/config');
const db = require('./src/db');
const { Router, HttpError, sendJson, sendBody, securityHeaders, serveStatic } = require('./src/http');
const seo = require('./src/seo');
const telegram = require('./src/telegram');
const vk = require('./src/vk');
const vkBot = require('./src/vk-bot');
const { handleError } = require('./src/errors');

const router = new Router();
require('./src/public-api').register(router);
require('./src/admin-api').register(router);

const PUBLIC = path.join(__dirname, 'public');
const PAGES = { '/': '/index.html', '/admin': '/admin.html', '/privacy': '/privacy.html', '/consent': '/consent.html' };

const CLEAN_URLS = { '/index.html': '/', '/admin.html': '/admin', '/privacy.html': '/privacy', '/consent.html': '/consent' };

const NOT_FOUND_HTML = `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Страница не найдена — Black Boroda</title><link rel="stylesheet" href="/css/site.css"></head>
<body><main class="legal"><div class="container"><h1>Страница не найдена</h1>
<p>Такой страницы нет. Возможно, ссылка устарела.</p>
<p><a href="/">На главную</a> · <a href="/#services">Услуги и цены</a> · <a href="/#booking">Записаться</a></p>
</div></main></body></html>`;

function canonicalRedirect(req, pathname, search) {
  if (!config.siteOrigin || pathname.startsWith('/api/')) return null;
  let want;
  try { want = new URL(config.siteOrigin); } catch (e) { return null; }
  const host = String(req.headers.host || '').toLowerCase();
  const proto = config.trustProxy && req.headers['x-forwarded-proto']
    ? String(req.headers['x-forwarded-proto']).split(',')[0].trim() : (config.secure ? 'https' : 'http');
  // на своём компьютере (localhost) не перенаправляем, чтобы можно было проверять сайт
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return null;
  if (host === want.host && proto === want.protocol.replace(':', '')) return null;
  return `${want.origin}${pathname}${search || ''}`;
}

function clientIp(req) {
  // Настоящий IP дописывает в КОНЕЦ заголовка сам nginx (proxy_add_x_forwarded_for).
  // Первые значения может подставить кто угодно, поэтому берём последнее.
  if (config.trustProxy && req.headers['x-forwarded-for']) {
    const list = String(req.headers['x-forwarded-for']).split(',').map((s) => s.trim()).filter(Boolean);
    const last = list.length ? list[list.length - 1] : '';
    if (net.isIP(last)) return last;           // не IP-адрес — не доверяем, берём адрес соединения
  }
  return (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (e) {
    res.writeHead(400); res.end(); return;
  }
  req.ip = clientIp(req);
  req.query = url.searchParams;
  const pathname = url.pathname;
  try { decodeURIComponent(pathname); } catch (e) {   // битые %-коды в адресе → 400, а не 500
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Некорректный адрес'); return;
  }
  securityHeaders(res, { secure: config.secure });
  res.on('finish', () => {
    if (pathname.startsWith('/api/')) {
      console.log(`${new Date().toISOString()} ${req.method} ${pathname} ${res.statusCode} ${Date.now() - started}ms`);
    }
  });

  try {
    if (pathname.startsWith('/api/')) {
      const m = router.match(req.method, pathname);
      if (m === 'method') throw new HttpError(405, 'method');
      if (!m) throw new HttpError(404, 'not_found');
      req.params = m.params;
      for (const h of m.route.handlers) await h(req, res);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method');

    // Один адрес сайта: http → https и любой другой домен (www, технический домен хостинга) → SITE_ORIGIN.
    // Поисковики видят одну копию сайта, а не несколько дублей.
    const canonical = canonicalRedirect(req, pathname, url.search);
    if (canonical) { res.writeHead(301, { Location: canonical }); res.end(); return; }

    if (pathname === '/admin' || pathname === '/admin.html') {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('Cache-Control', 'no-store');
    }
    // Короткие адреса без .html и без «/» в конце: /privacy.html и /privacy/ → /privacy
    const clean = CLEAN_URLS[pathname] || (pathname.length > 1 && pathname.endsWith('/') && PAGES[pathname.slice(0, -1)] ? pathname.slice(0, -1) : null);
    if (clean) { res.writeHead(301, { Location: clean + url.search }); res.end(); return; }

    if (pathname === '/robots.txt') {
      sendBody(req, res, 200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }, seo.robotsTxt());
      return;
    }
    if (pathname === '/sitemap.xml') {
      const xml = seo.sitemapXml();
      if (xml) {
        sendBody(req, res, 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }, xml);
        return;
      }
    }
    if (seo.INDEXABLE[pathname]) {
      const html = await seo.renderPage(pathname);
      sendBody(req, res, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, html);
      return;
    }
    if (serveStatic(PUBLIC, req, res, pathname, PAGES)) return;
    // Настоящая ошибка 404 (не «мягкая»): статус 404 и запрет индексации
    sendBody(req, res, 404, { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' }, NOT_FOUND_HTML);
  } catch (err) {
    if (res.headersSent) { res.end(); return; }
    if (!pathname.startsWith('/api/') && err instanceof HttpError) {
      res.writeHead(err.status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.status === 405 ? 'Метод не поддерживается' : 'Ошибка');
      return;
    }
    handleError(res, err);
  }
});

server.headersTimeout = 15000;
server.requestTimeout = 20000;

/* Раз в 6 часов: смены продлеваются по недельному графику, старые данные удаляются по срокам хранения */
async function extendShifts() {
  try {
    const { rows } = await db.admin.query(
      `SELECT fill_shifts((now() AT TIME ZONE $1)::date, (now() AT TIME ZONE $1)::date + setting_int('days_ahead')) AS n`, [config.tz]);
    if (rows[0].n) console.log(`Добавлено смен по графику: ${rows[0].n}`);
    // сроки хранения персональных данных из Политики
    const purge = await db.admin.query('SELECT * FROM purge_old_data()');
    const p = purge.rows[0];
    if (p.clients_anonymized || p.log_rows_deleted) {
      console.log(`Очистка по срокам хранения: обезличено клиентов ${p.clients_anonymized}, удалено строк журнала ${p.log_rows_deleted}`);
    }
  } catch (e) {
    console.error('Плановое обслуживание не выполнено:', e.message);
  }
}

(async () => {
  try {
    await Promise.all([db.site.query('SELECT 1'), db.admin.query('SELECT 1')]);
  } catch (e) {
    console.error('Не удалось подключиться к PostgreSQL: ' + e.message);
    console.error('Проверьте, что база создана командой npm run db:init и адреса в файле .env верны.');
    process.exit(1);
  }
  await extendShifts();
  setInterval(extendShifts, 6 * 3600 * 1000).unref();
  server.listen(config.port, config.host, () => {
    console.log(`Сайт запущен: http://localhost:${config.port}`);
    console.log(`Панель администратора: http://localhost:${config.port}/admin`);
    if (!config.secure) console.log('Внимание: COOKIE_SECURE=false — на рабочем сайте включите HTTPS и COOKIE_SECURE=true.');
    if (!config.siteOrigin) console.log('SITE_ORIGIN не задан: canonical, превью для соцсетей и sitemap.xml выключены. На рабочем сайте укажите SITE_ORIGIN=https://ваш-домен.');
    else if (/localhost|127\.0\.0\.1/.test(config.siteOrigin) && config.secure) console.log('Внимание: в SITE_ORIGIN указан localhost — поисковики получат неверные адреса.');
    telegram.start();
    vk.start().catch((e) => console.error('VK-уведомления: ' + e.message));
    vkBot.start();
  });
})();

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => Promise.all([db.site.end(), db.admin.end()]).finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
