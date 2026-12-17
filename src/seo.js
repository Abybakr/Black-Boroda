'use strict';
/*
 * Всё для поисковиков и соцсетей:
 *  - canonical, og:url, og:image и микроразметка Schema.org строятся ТОЛЬКО от SITE_ORIGIN
 *    из .env. Если он не задан (например, на своём компьютере), абсолютные адреса не выводятся
 *    совсем — так localhost и технические домены не попадут в выдачу;
 *  - robots.txt и sitemap.xml генерируются сервером;
 *  - опубликованные отзывы вставляются в HTML на сервере, чтобы их видели поисковики
 *    (JavaScript потом заменяет их на актуальный список, как и раньше).
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { site } = require('./db');

const PUBLIC = path.join(__dirname, '..', 'public');
const origin = () => config.siteOrigin;            // без завершающего «/»

// Страницы, которые попадают в sitemap и получают canonical
const INDEXABLE = {
  '/': { file: 'index.html', changefreq: 'weekly', priority: '1.0' },
  '/privacy': { file: 'privacy.html', changefreq: 'yearly', priority: '0.2' },
  '/consent': { file: 'consent.html', changefreq: 'yearly', priority: '0.2' },
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Микроразметка Schema.org (JSON-LD) ---------- */
function structuredData() {
  const o = origin();
  const abs = (p) => (o ? o + p : undefined);
  const hours = [{
    '@type': 'OpeningHoursSpecification',
    dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    opens: '10:00', closes: '22:00',
  }];
  const shop = (id, name, street) => ({
    '@type': 'BarberShop',
    '@id': o ? `${o}/#${id}` : undefined,
    name,
    url: abs('/'),
    image: abs('/img/og.jpg'),
    telephone: '+7-929-377-41-40',
    priceRange: '300–1500 ₽',
    currenciesAccepted: 'RUB',
    address: { '@type': 'PostalAddress', streetAddress: street, addressLocality: 'Барнаул', addressRegion: 'Алтайский край', addressCountry: 'RU' },
    openingHoursSpecification: hours,
    parentOrganization: o ? { '@id': `${o}/#org` } : undefined,
  });
  const graph = [
    {
      '@type': 'Organization', '@id': o ? `${o}/#org` : undefined, name: 'Black Boroda', alternateName: 'Блэк Борода',
      url: abs('/'), logo: abs('/img/favicon-512.png'), telephone: '+7-929-377-41-40',
    },
    { '@type': 'WebSite', '@id': o ? `${o}/#website` : undefined, name: 'Black Boroda', url: abs('/'), inLanguage: 'ru-RU' },
    shop('krasnoarmeyskiy', 'Black Boroda на Красноармейском', 'Красноармейский проспект, 94а'),
    shop('molodezhnaya', 'Black Boroda на Молодёжной', 'ул. Молодёжная, 28'),
  ];
  // JSON.stringify убирает поля со значением undefined; «<» экранируем, чтобы нельзя было закрыть тег script
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
}

/* ---------- Теги в <head> ---------- */
function headTags(route) {
  const o = origin();
  const tags = [];
  if (o) {
    tags.push(`<link rel="canonical" href="${esc(o + route)}">`);
    tags.push(`<meta property="og:url" content="${esc(o + route)}">`);
    tags.push(`<meta property="og:image" content="${esc(o)}/img/og.jpg">`);
    tags.push('<meta property="og:image:width" content="1200">');
    tags.push('<meta property="og:image:height" content="630">');
    tags.push('<meta property="og:image:alt" content="Black Boroda — мужская парикмахерская в Барнауле">');
    tags.push(`<meta name="twitter:image" content="${esc(o)}/img/og.jpg">`);
  }
  if (route === '/') tags.push(`<script type="application/ld+json">${structuredData()}</script>`);
  return tags.join('\n  ');
}

/* ---------- Отзывы в HTML (серверный рендеринг) ---------- */
let reviewsCache = { at: 0, html: null };

async function reviewsHtml() {
  if (reviewsCache.html !== null && Date.now() - reviewsCache.at < 60 * 1000) return reviewsCache.html;
  try {
    const [list, masters] = await Promise.all([
      site.query(`SELECT r.master_id, r.author_name AS author, r.rating, r.body AS text, r.reply_text AS reply,
                         to_char(r.created_at AT TIME ZONE '${config.tz}', 'DD.MM.YYYY') AS date
                    FROM reviews r WHERE r.status = 'published' ORDER BY r.created_at DESC LIMIT 20`),
      site.query('SELECT id, display_name AS name FROM masters'),
    ]);
    const names = new Map(masters.rows.map((m) => [m.id, m.name]));
    const html = list.rows.length
      ? list.rows.map((r) => {
        const stars = '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating);
        const reply = r.reply ? `<div class="review__reply"><b>Ответ Black Boroda</b>${esc(r.reply)}</div>` : '';
        return `<article class="review"><div class="review__head"><span class="review__author">${esc(r.author)}</span>`
          + `<span class="review__stars" aria-label="Оценка ${r.rating} из 5">${stars}</span>`
          + `<span class="review__meta">${esc(names.get(r.master_id) || '')} · ${esc(r.date)}</span></div>`
          + `<p class="review__text">${esc(r.text)}</p>${reply}</article>`;
      }).join('')
      : '<p class="reviews__empty">Отзывов пока нет. Станьте первым.</p>';
    reviewsCache = { at: Date.now(), html };
    return html;
  } catch (e) {
    console.error('Отзывы для HTML не загружены:', e.message);
    return null;   // оставим «Загружаем отзывы…», JavaScript подгрузит сам
  }
}

/* ---------- Сборка HTML-страницы ---------- */
const fileCache = new Map();
function readPage(file) {
  const full = path.join(PUBLIC, file);
  const mtime = fs.statSync(full).mtimeMs;
  const c = fileCache.get(full);
  if (c && c.mtime === mtime) return c.text;
  const text = fs.readFileSync(full, 'utf8');
  fileCache.set(full, { mtime, text });
  return text;
}

async function renderPage(route) {
  const page = INDEXABLE[route];
  if (!page) return null;
  let html = readPage(page.file).replace('<!--#seo-->', headTags(route));
  if (route === '/') {
    const reviews = await reviewsHtml();
    if (reviews !== null) {
      html = html.replace('<p class="reviews__empty">Загружаем отзывы…</p>', reviews);
    }
  }
  return html;
}

/* ---------- robots.txt и sitemap.xml ---------- */
function robotsTxt() {
  const lines = ['User-agent: *', 'Allow: /', 'Disallow: /admin', 'Disallow: /api/', ''];
  if (origin()) lines.push(`Sitemap: ${origin()}/sitemap.xml`, '');
  return lines.join('\n');
}

function sitemapXml() {
  const o = origin();
  if (!o) return null;
  const urls = Object.entries(INDEXABLE).map(([route, p]) => {
    const lastmod = new Date(fs.statSync(path.join(PUBLIC, p.file)).mtimeMs).toISOString().slice(0, 10);
    return `  <url>\n    <loc>${esc(o + route)}</loc>\n    <lastmod>${lastmod}</lastmod>\n`
      + `    <changefreq>${p.changefreq}</changefreq>\n    <priority>${p.priority}</priority>\n  </url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

module.exports = { INDEXABLE, renderPage, robotsTxt, sitemapXml };
