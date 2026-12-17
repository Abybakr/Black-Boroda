'use strict';
/*
 * Запись клиентов через сообщения сообществу ВКонтакте.
 *
 * Мастер пишет сообществу, например:
 *     Иван 15:30
 *     Иван завтра 15:30
 *     Иван 18.12 15:30 борода
 *     Иван 15:30 +7 999 123-45-67
 * и запись появляется на сайте и в админке (к этому мастеру, статус «подтверждена»).
 *
 * Кто может записывать: только люди из VK_MASTER_PEERS (каждый — к себе) и VK_OWNER_PEERS
 * (владелец/админ — указывает мастера первым словом: «Дил Иван 15:30»). Остальным бот не отвечает.
 *
 * Разбор сообщения: время — ЧЧ:ММ; дата — «сегодня», «завтра», «послезавтра» или ДД.ММ (без даты — сегодня);
 * телефон — 10–11 цифр (необязательно); слова ПОСЛЕ времени — услуги (без них — основная услуга мастера);
 * остальные слова до времени — имя клиента.
 *
 * Сообщения получаем через Bots Long Poll API: серверу не нужен внешний адрес, работает из РФ без посредников.
 */
const config = require('./config');
const { admin, asStaff } = require('./db');
const { DB_CODES, HTTP_MESSAGES } = require('./errors');

const API = 'https://api.vk.com/method';
const V = '5.199';
const TOKEN = process.env.VK_GROUP_TOKEN || '';
const TZ = config.tz;

const ownerPeers = new Set(String(process.env.VK_OWNER_PEERS || '').split(',').map((s) => s.trim()).filter(Boolean));
const loginByPeer = new Map();
for (const pair of String(process.env.VK_MASTER_PEERS || '').split(',')) {
  const [login, peer] = pair.split(':').map((s) => (s || '').trim());
  if (login && peer) loginByPeer.set(peer, login.toLowerCase());
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, params) {
  const body = new URLSearchParams({ ...params, access_token: TOKEN, v: V });
  const r = await fetch(`${API}/${method}`, { method: 'POST', body, signal: AbortSignal.timeout(15000) });
  const data = await r.json();
  if (data.error) {
    const err = new Error(`${data.error.error_msg} (код ${data.error.error_code})`);
    err.code = data.error.error_code;
    throw err;
  }
  return data.response;
}

const reply = (peer, text) => call('messages.send', {
  peer_id: peer, message: text, random_id: String(Math.floor(Math.random() * 2e9)), dont_parse_links: 1,
}).catch((e) => console.error('VK-бот: не удалось ответить: ' + e.message));

const HELP = [
  'Чтобы записать клиента, напишите имя и время:',
  '• Иван 15:30 — сегодня',
  '• Иван завтра 15:30',
  '• Иван 18.12 15:30 — на дату',
  '• Иван 15:30 борода — с услугой (без неё — основная услуга)',
  '• Иван 15:30 +79991234567 — с телефоном',
  '',
  '«свободно» или «свободно завтра» — свободное время.',
].join('\n');
const HELP_OWNER = '\n\nВы записываете от имени владельца — первым словом укажите мастера: «Дил Иван 15:30».';

/* ---------- Разбор сообщения ---------- */

const pad = (n) => String(n).padStart(2, '0');

async function todayStr() {
  const r = await admin.query(`SELECT to_char((now() AT TIME ZONE '${TZ}')::date, 'YYYY-MM-DD') AS d`);
  return r.rows[0].d;
}

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Возвращает { date, time, phone, words, serviceWords } или { error }
function parse(text, today) {
  let s = ' ' + String(text || '').replace(/\s+/g, ' ').trim() + ' ';
  let phone = null;
  s = s.replace(/(\+?\d[\d\s()-]{8,}\d)/, (m) => {
    const digits = m.replace(/\D/g, '');
    if (digits.length === 10 || (digits.length === 11 && /^[78]/.test(digits))) { phone = m.trim(); return ' '; }
    return m;
  });

  const tm = s.match(/(?:^|\s)(?:в\s)?([01]?\d|2[0-3])[:]([0-5]\d)(?=\s)/i);
  if (!tm) return { error: 'Не нашёл время. Напишите его через двоеточие, например 15:30.' };
  const time = `${pad(tm[1])}:${tm[2]}`;
  const before = s.slice(0, tm.index);
  const after = s.slice(tm.index + tm[0].length);

  let date = today;
  let rest = (before + ' | ' + after);
  const rel = { 'сегодня': 0, 'завтра': 1, 'послезавтра': 2 };
  rest = rest.replace(/(^|\s)(сегодня|завтра|послезавтра)(?=\s|$)/i, (m, sp, w) => { date = addDays(today, rel[w.toLowerCase()]); return sp; });
  let badDate = false;
  rest = rest.replace(/(^|\s)(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?=\s|$)/, (m, sp, d, mo, y) => {
    let year = y ? Number(y.length === 2 ? '20' + y : y) : Number(today.slice(0, 4));
    let iso = `${year}-${pad(mo)}-${pad(d)}`;
    if (!y && iso < today) iso = `${year + 1}-${pad(mo)}-${pad(d)}`;
    const check = new Date(iso + 'T00:00:00Z');
    if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== iso) badDate = true;
    date = iso;
    return sp;
  });
  if (badDate) return { error: 'Не понял дату. Напишите её так: 18.12' };

  const [b, a] = rest.split('|');
  const clean = (x) => x.replace(/[,;]/g, ' ').replace(/(^|\s)в(?=\s|$)/gi, ' ').split(' ').map((w) => w.trim()).filter(Boolean);
  return { date, time, phone, words: clean(b), serviceWords: clean(a) };
}

/* ---------- Данные из базы ---------- */

async function staffFor(peer) {
  const login = loginByPeer.get(peer);
  if (login) {
    const r = await admin.query(
      `SELECT su.id AS staff_id, su.master_id, m.display_name FROM staff_users su JOIN masters m ON m.id = su.master_id
        WHERE lower(su.login::text) = $1 AND su.role = 'master' AND su.is_active`, [login]);
    if (r.rows.length) return { kind: 'master', ...r.rows[0] };
    return null;
  }
  if (ownerPeers.has(peer)) {
    const r = await admin.query("SELECT id AS staff_id FROM staff_users WHERE role = 'owner' AND is_active ORDER BY id LIMIT 1");
    if (r.rows.length) return { kind: 'owner', staff_id: r.rows[0].staff_id };
  }
  return null;
}

async function mastersList() {
  return (await admin.query('SELECT id, display_name FROM masters WHERE is_active ORDER BY id')).rows;
}

async function masterServices(masterId) {
  return (await admin.query(
    `SELECT s.id, s.name FROM master_services ms
       JOIN services s ON s.id = ms.service_id JOIN service_categories c ON c.id = s.category_id
      WHERE ms.master_id = $1 AND s.is_active ORDER BY c.sort_order, s.sort_order, s.id`, [masterId])).rows;
}

const norm = (w) => w.toLowerCase().replace(/ё/g, 'е');

function pickServices(words, services) {
  if (!words.length) return { ids: services.length ? [services[0].id] : [], names: services.length ? [services[0].name] : [] };
  const picked = [];
  const unknown = [];
  for (const w of words) {
    const stem = norm(w).slice(0, Math.max(3, Math.min(5, w.length)));
    if (stem.length < 3 || ['и', 'с', 'со', '+'].includes(norm(w))) continue;
    const found = services.find((s) => norm(s.name).split(/[^a-zа-я]+/).some((part) => part.startsWith(stem)));
    if (found) { if (!picked.includes(found)) picked.push(found); } else unknown.push(w);
  }
  if (!picked.length) return { error: `Не нашёл услугу «${unknown.join(' ')}». Ваши услуги:\n` + services.map((s) => '• ' + s.name).join('\n') };
  return { ids: picked.map((s) => s.id), names: picked.map((s) => s.name) };
}

async function freeSlots(staffId, masterId, date, serviceIds) {
  try {
    const r = await asStaff({ staff_id: staffId, role: 'admin' }, (c) =>
      c.query('SELECT slot_label AS time FROM get_free_slots($1, $2::date, $3::int[])', [masterId, date, serviceIds]));
    return r.rows.map((x) => x.time);
  } catch (e) {
    return null;
  }
}

const ruDate = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const errText = (e) => (DB_CODES[e.code] ? DB_CODES[e.code][2] : HTTP_MESSAGES[e.code] || null);

/* ---------- Обработка сообщения ---------- */

async function handle(peer, text) {
  const who = await staffFor(peer);
  if (!who) return;                       // посторонним не отвечаем
  const t = String(text || '').trim();
  if (!t || /^(начать|привет|помощь|help|start|\?)$/i.test(t)) return reply(peer, HELP + (who.kind === 'owner' ? HELP_OWNER : ''));

  const today = await todayStr();
  let master = who.kind === 'master' ? { id: who.master_id, display_name: who.display_name } : null;
  let body = t;
  if (!master) {
    const first = norm(t.split(/\s+/)[0]);
    master = (await mastersList()).find((m) => norm(m.display_name).split(/\s+/)[0] === first);
    if (!master) return reply(peer, 'Первым словом укажите мастера: ' + (await mastersList()).map((m) => m.display_name).join(', ') + '.\nНапример: Дил Иван 15:30');
    body = t.split(/\s+/).slice(1).join(' ');
  }
  const services = await masterServices(master.id);
  if (!services.length) return reply(peer, `У мастера ${master.display_name} нет активных услуг — добавьте их в админке.`);

  // «свободно», «свободно завтра», «свободно 18.12»
  if (/^свободн/i.test(body)) {
    const p = parse(body.replace(/^свободн\S*/i, '') + ' 00:00', today);
    if (p.error) return reply(peer, p.error);
    const slots = await freeSlots(who.staff_id, master.id, p.date, [services[0].id]);
    if (slots === null) return reply(peer, 'Не удалось получить свободное время. Попробуйте позже.');
    return reply(peer, slots.length ? `Свободно ${ruDate(p.date)} (${services[0].name}):\n${slots.join(', ')}` : `На ${ruDate(p.date)} свободного времени нет.`);
  }

  const p = parse(body, today);
  if (p.error) return reply(peer, p.error + '\n\n' + HELP);
  const name = p.words.join(' ').trim();
  if (name.length < 2 || !/[A-Za-zА-Яа-яЁё]/.test(name)) return reply(peer, 'Напишите имя клиента, например: Иван 15:30');
  if (name.length > 60) return reply(peer, 'Слишком длинное имя.');
  if (p.date < today) return reply(peer, 'Эта дата уже прошла.');
  const sv = pickServices(p.serviceWords, services);
  if (sv.error) return reply(peer, sv.error);

  const allowed = (await admin.query("SELECT coalesce((SELECT value::boolean FROM settings WHERE key = 'admin_booking'), true) AS on")).rows[0].on;
  if (!allowed) return reply(peer, 'Новая запись в админке сейчас заблокирована.');

  try {
    const id = await asStaff({ staff_id: who.staff_id, role: 'admin' }, async (c) => {
      const r = await c.query(
        'SELECT create_booking($1, $2, $3, $4::date, $5::time, $6::int[], $7, $8, $9, $10::booking_source)::bigint AS id',
        [name, p.phone, master.id, p.date, p.time, sv.ids, null, null, null, 'admin']);
      await c.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1 AND status = 'new'", [r.rows[0].id]);
      return Number(r.rows[0].id);
    });
    return reply(peer, [
      `✅ Записал: ${name}`,
      `📅 ${ruDate(p.date)}, ${p.time}`,
      `✂️ ${master.display_name} · ${sv.names.join(' + ')}`,
      p.phone ? `📞 ${p.phone}` : null,
      `Номер записи: ${id}`,
    ].filter(Boolean).join('\n'));
  } catch (e) {
    const msg = errText(e);
    if (!msg) {
      console.error('VK-бот: ошибка записи:', e.message);
      return reply(peer, 'Не получилось записать из-за ошибки на сервере. Запишите через админку.');
    }
    const slots = await freeSlots(who.staff_id, master.id, p.date, sv.ids);
    const tail = slots && slots.length ? `\nСвободно ${ruDate(p.date)}: ${slots.join(', ')}` : (slots ? `\nНа ${ruDate(p.date)} свободного времени нет.` : '');
    return reply(peer, `❌ ${msg}${tail}`);
  }
}

/* ---------- Long Poll ---------- */

async function loop() {
  let group;
  for (;;) {
    try {
      const g = await call('groups.getById', {});
      group = (g.groups || g)[0];
      break;
    } catch (e) {
      console.error('VK-бот: ' + e.message + ' (повторю через минуту)');
      await sleep(60000);
    }
  }
  let lp = null;
  for (;;) {
    try {
      if (!lp) lp = await call('groups.getLongPollServer', { group_id: group.id });
      const url = `${lp.server}?act=a_check&key=${encodeURIComponent(lp.key)}&ts=${encodeURIComponent(lp.ts)}&wait=25`;
      const data = await (await fetch(url, { signal: AbortSignal.timeout(40000) })).json();
      if (data.failed) {
        if (data.failed === 1) lp.ts = data.ts; else lp = null;
        continue;
      }
      lp.ts = data.ts;
      for (const u of data.updates || []) {
        if (u.type !== 'message_new') continue;
        const m = (u.object && (u.object.message || u.object)) || {};
        if (!m.from_id || m.peer_id !== m.from_id || m.from_id < 0) continue;   // только личные сообщения людей
        await handle(String(m.from_id), m.text).catch((e) => console.error('VK-бот: ' + e.message));
      }
    } catch (e) {
      if (e.code === 100 || e.code === 15 || e.code === 27) {
        console.error('VK-бот: ' + e.message + '. Включите Long Poll API в настройках сообщества и дайте ключу право «Управление сообществом».');
        await sleep(5 * 60000);
      } else {
        console.error('VK-бот: ' + e.message + ' (повторю через 15 секунд)');
        await sleep(15000);
      }
      lp = null;
    }
  }
}

function start() {
  if (!TOKEN || (!ownerPeers.size && !loginByPeer.size)) return;   // причину уже пишет src/vk.js
  console.log('VK-бот записи включён: мастера могут записывать клиентов сообщением «Имя ЧЧ:ММ».');
  loop();
}

module.exports = { start, parse, pickServices, handle };
