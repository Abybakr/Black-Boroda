'use strict';
/*
 * Готовит карту «Как нас найти» для сайта: один раз скачивает фрагменты карты
 * OpenStreetMap вокруг каждого адреса и кладёт их на НАШ сервер (public/img/map/).
 * После этого посетители видят карту без обращения к Яндексу или другим сервисам —
 * никаких сторонних cookie и согласий не нужно.
 *
 * Запуск на сервере:
 *   cd /var/www/black-boroda && sudo -u boroda node scripts/make-map.js
 *
 * Если метка встала не туда, координаты можно задать вручную
 * (их видно в Яндекс.Картах: правая кнопка мыши по месту → «Что здесь?»):
 *   sudo -u boroda node scripts/make-map.js krasnoarm 53.34812 83.77105
 *   sudo -u boroda node scripts/make-map.js molodezh 53.35123 83.75432
 *
 * Данные карты © участники OpenStreetMap (лицензия ODbL), подпись выводится на сайте.
 */
const fs = require('fs');
const path = require('path');

const BRANCHES = {
  krasnoarm: { query: 'Барнаул, Красноармейский проспект, 94а', fallback: 'Барнаул, Красноармейский проспект, 94' },
  molodezh: { query: 'Барнаул, улица Молодёжная, 28', fallback: 'Барнаул, Молодёжная улица, 28' },
};
const ZOOM = 17;
const COLS = 7;   // 7×4 фрагмента по 256 px = 1792×1024 — хватает на широкий экран
const ROWS = 4;
const UA = 'BlackBoroda-site/1.0 (+https://blackboroda.ru)';
const OUT = path.join(__dirname, '..', 'public', 'img', 'map');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function geocode(q) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=ru&q=${encodeURIComponent(q)}`;
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`поиск адреса: ответ ${r.status}`);
  const list = await r.json();
  return list[0] ? { lat: Number(list[0].lat), lon: Number(list[0].lon), name: list[0].display_name } : null;
}

// Координаты → номер фрагмента карты (дробный) по формулам OpenStreetMap
function toTile(lat, lon, z) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const rad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  return { x, y };
}

async function download(url, file) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`ответ ${r.status}`);
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      return;
    } catch (e) {
      if (attempt === 3) throw new Error(`${url}: ${e.message}`);
      await sleep(1500);
    }
  }
}

async function build(key, coords) {
  const b = BRANCHES[key];
  let point = coords;
  if (!point) {
    point = await geocode(b.query);
    await sleep(1100);                       // правила Nominatim: не чаще раза в секунду
    if (!point) { point = await geocode(b.fallback); await sleep(1100); }
    if (!point) throw new Error(`не нашёл адрес «${b.query}». Задайте координаты вручную (см. начало файла).`);
    console.log(`${key}: найдено «${point.name}»`);
  }
  const t = toTile(point.lat, point.lon, ZOOM);
  const x0 = Math.floor(t.x) - Math.floor(COLS / 2);
  const y0 = Math.floor(t.y) - Math.floor(ROWS / 2);
  const dir = path.join(OUT, key);
  fs.mkdirSync(dir, { recursive: true });
  for (let j = 0; j < ROWS; j += 1) {
    for (let i = 0; i < COLS; i += 1) {
      await download(`https://tile.openstreetmap.org/${ZOOM}/${x0 + i}/${y0 + j}.png`, path.join(dir, `${i}-${j}.png`));
      await sleep(250);
    }
  }
  const meta = {
    cols: COLS, rows: ROWS, size: 256, zoom: ZOOM,
    pinX: Math.round((t.x - x0) * 256), pinY: Math.round((t.y - y0) * 256),
    lat: point.lat, lon: point.lon, updated: new Date().toISOString().slice(0, 10),
  };
  fs.writeFileSync(path.join(OUT, `${key}.json`), JSON.stringify(meta));
  console.log(`${key}: готово (${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}) → public/img/map/${key}/`);
}

(async () => {
  const [key, lat, lon] = process.argv.slice(2);
  if (key) {
    if (!BRANCHES[key]) throw new Error(`нет адреса «${key}». Варианты: ${Object.keys(BRANCHES).join(', ')}`);
    const coords = lat && lon ? { lat: Number(lat), lon: Number(lon) } : null;
    if (coords && (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lon))) throw new Error('координаты должны быть числами, например 53.34812 83.77105');
    await build(key, coords);
  } else {
    for (const k of Object.keys(BRANCHES)) await build(k, null);
  }
  console.log('Обновите сайт в браузере (Ctrl+F5) и проверьте, что метка стоит на нужном доме.');
})().catch((e) => { console.error('Ошибка: ' + e.message); process.exit(1); });
