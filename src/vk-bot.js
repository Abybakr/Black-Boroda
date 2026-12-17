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

// Владелец, который сам тоже стрижёт: без имени мастера записи идут к нему (имя мастера, как в админке)
const OWNER_MASTER = String(process.env.VK_OWNER_MASTER || '').trim().toLowerCase().replace(/ё/g, 'е').split(/\s+/)[0] || '';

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
  'Записать клиента — имя и время:',
  '• Иван 15:30 — сегодня',
  '• Иван завтра 15:30',
  '• Иван 18.12 15:30 — на дату',
  '• Иван 15:30 борода — с услугой (без неё — основная услуга)',
  '• Иван 15:30 +79991234567 — с телефоном',
  '',
  'Посмотреть записи:',
  '• записи — на сегодня',
  '• записи завтра / записи 18.12',
  '',
  'Отменить или перенести (номер — из списка записей):',
  '• отмена 1234',
  '• отмена 1234 клиент заболел — с причиной',
  '• перенос 1234 17:00 — на другое время того же дня',
  '• перенос 1234 завтра 17:00 / перенос 1234 18.12 17:00',
  '',
  '«свободно» или «свободно завтра» — свободное время.',
].join('\n');
const HELP_OWNER = '\n\nВы владелец: «Иван 15:30» — запись к вам, «Дил Иван 15:30» — к другому мастеру, «Дил свободно» — его свободное время. «записи» показывает записи всех мастеров.';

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

const norm = (w) => w.toLowerCase().replace(/ё/g, 'е');

async function masterServices(masterId) {
  return (await admin.query(
    `SELECT s.id, s.name, coalesce(ms.price_rub, s.base_price_rub)::int AS price FROM master_services ms
       JOIN services s ON s.id = ms.service_id JOIN service_categories c ON c.id = s.category_id
      WHERE ms.master_id = $1 AND s.is_active ORDER BY c.sort_order, s.sort_order, s.id`, [masterId])).rows;
}

// Услуга по умолчанию: VK_DEFAULT_SERVICE (название, как в админке) или первая услуга мастера
const DEFAULT_SERVICE = String(process.env.VK_DEFAULT_SERVICE || '').trim().toLowerCase().replace(/ё/g, 'е');
function defaultService(services) {
  return (DEFAULT_SERVICE && services.find((s) => norm(s.name) === DEFAULT_SERVICE)) || services[0];
}

const STOP = new Set(['и', 'с', 'со', 'а', 'на', 'в', 'плюс', '+', '-', '—']);
const stemOf = (w) => norm(w).replace(/[^a-zа-я]/g, '').slice(0, 5);
const partsOf = (name) => norm(name).split(/[^a-zа-я]+/).filter(Boolean);

// Слова после времени → услуги. Сначала берём услугу, которая покрывает больше всего слов:
// «стрижка борода» → «Стрижка + борода», «борода опасной» → «Оформление бороды опасной бритвой».
function pickServices(words, services) {
  if (!words.length) {
    const d = defaultService(services);
    return d ? { ids: [d.id], names: [d.name], total: d.price } : { ids: [], names: [], total: 0 };
  }
  let left = words.map((w, i) => ({ w, i, stem: stemOf(w) })).filter((x) => x.stem.length >= 3 && !STOP.has(norm(x.w)));
  const picked = [];
  for (;;) {
    let best = null;
    for (const sv of services) {
      if (picked.includes(sv)) continue;
      const parts = partsOf(sv.name);
      const hits = left.filter((x) => parts.some((part) => part.startsWith(x.stem)));
      if (!hits.length) continue;
      const extra = parts.length - hits.length;          // меньше лишних слов в названии — точнее
      if (!best || hits.length > best.hits.length || (hits.length === best.hits.length && extra < best.extra)) best = { sv, hits, extra };
    }
    if (!best) break;
    picked.push(best.sv);
    best.sv._at = Math.min(...best.hits.map((x) => x.i));
    left = left.filter((x) => !best.hits.includes(x));
  }
  if (left.length || !picked.length) {
    const unknown = left.map((x) => x.w).join(' ') || words.join(' ');
    return { error: `Не нашёл услугу «${unknown}». Услуги мастера:\n` + services.map((x) => `• ${x.name} — ${x.price} ₽`).join('\n') };
  }
  picked.sort((a, b) => a._at - b._at);   // в том порядке, как написал мастер
  return { ids: picked.map((x) => x.id), names: picked.map((x) => x.name), total: picked.reduce((n, x) => n + (Number(x.price) || 0), 0) };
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

/* ---------- Список, отмена, перенос ---------- */

const STATUS = { new: '🆕 не подтверждена', confirmed: '', completed: '✔️ выполнена', no_show: '⚠️ не пришёл' };
const DATE_WORD = /(^|\s)(сегодня|завтра|послезавтра|\d{1,2}\.\d{1,2}(\.\d{2,4})?)(?=\s|$)/i;

async function getBooking(id) {
  const r = await admin.query(
    `SELECT b.id::int AS id, b.master_id, m.display_name AS master, b.status::text AS status, b.comment,
            to_char(b.starts_at AT TIME ZONE br.timezone, 'YYYY-MM-DD') AS date,
            to_char(b.starts_at AT TIME ZONE br.timezone, 'HH24:MI') AS start,
            coalesce(b.client_name, c.full_name) AS client, nullif(c.phone, '+70000000000') AS phone,
            (SELECT array_agg(bs.service_id ORDER BY bs.position) FROM booking_services bs WHERE bs.booking_id = b.id) AS service_ids,
            (SELECT string_agg(sv.name, ' + ' ORDER BY bs.position) FROM booking_services bs
               JOIN services sv ON sv.id = bs.service_id WHERE bs.booking_id = b.id) AS services
       FROM bookings b JOIN masters m ON m.id = b.master_id
       JOIN branches br ON br.id = b.branch_id JOIN clients c ON c.id = b.client_id
      WHERE b.id = $1`, [id]);
  return r.rows[0] || null;
}

// Находит запись по номеру и проверяет, что этот сотрудник может её менять
async function bookingFor(who, idText) {
  const id = Number(idText);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return { error: 'Напишите номер записи цифрами, например: отмена 1234. Номера — в списке «записи».' };
  const b = await getBooking(id);
  if (!b || (who.kind === 'master' && b.master_id !== who.master_id)) return { error: `Запись №${id} не найдена среди ваших записей.` };
  if (b.status === 'cancelled') return { error: `Запись №${id} уже отменена.` };
  if (b.status === 'completed' || b.status === 'no_show') return { error: `Запись №${id} уже закрыта (${STATUS[b.status].slice(3)}) — её нельзя изменить.` };
  return { b };
}

const bookingLine = (b) => `№${b.id} · ${ruDate(b.date)} ${b.start} · ${b.client} · ${b.master} · ${b.services}`;

// Сообщает об изменении владельцу и мастеру записи — всем, кроме того, кто сам её изменил
async function notifyOthers(actorPeer, masterId, text) {
  const peers = new Set(ownerPeers);
  const r = await admin.query("SELECT lower(login::text) AS login FROM staff_users WHERE role = 'master' AND master_id = $1 AND is_active", [masterId]);
  const logins = new Set(r.rows.map((x) => x.login));
  for (const [peer, login] of loginByPeer) if (logins.has(login)) peers.add(peer);
  peers.delete(actorPeer);
  for (const p of peers) await reply(p, text);
}

async function listBookings(peer, who, rest, today) {
  const p = parse(rest + ' 00:00', today);
  if (p.error) return reply(peer, p.error);
  const masterId = who.kind === 'master' ? who.master_id : null;
  const { rows } = await admin.query(
    `SELECT b.id::int AS id, b.status::text AS status, m.display_name AS master,
            to_char(b.starts_at AT TIME ZONE br.timezone, 'HH24:MI') AS start,
            to_char(b.ends_at AT TIME ZONE br.timezone, 'HH24:MI') AS "end",
            coalesce(b.client_name, c.full_name) AS client, nullif(c.phone, '+70000000000') AS phone,
            (SELECT string_agg(sv.name, ' + ' ORDER BY bs.position) FROM booking_services bs
               JOIN services sv ON sv.id = bs.service_id WHERE bs.booking_id = b.id) AS services
       FROM bookings b JOIN masters m ON m.id = b.master_id
       JOIN branches br ON br.id = b.branch_id JOIN clients c ON c.id = b.client_id
      WHERE (b.starts_at AT TIME ZONE br.timezone)::date = $1::date
        AND b.status <> 'cancelled' AND ($2::int IS NULL OR b.master_id = $2::int)
      ORDER BY m.display_name, b.starts_at`, [p.date, masterId]);
  if (!rows.length) return reply(peer, `На ${ruDate(p.date)} записей нет.`);
  const out = [`📋 Записи на ${ruDate(p.date)} — ${rows.length}:`];
  let last = null;
  for (const b of rows) {
    if (who.kind === 'owner' && b.master !== last) { out.push('', `✂️ ${b.master}`); last = b.master; }
    out.push(`№${b.id} · ${b.start}–${b.end} · ${b.client}${b.phone ? ' · ' + b.phone : ''}`);
    out.push(`    ${b.services}${STATUS[b.status] ? ' · ' + STATUS[b.status] : ''}`);
  }
  out.push('', 'Отменить: отмена №  ·  перенести: перенос № 17:00');
  let text = out.join('\n');
  if (text.length > 3900) text = text.slice(0, 3900) + '\n… список не поместился — остальное в админке.';
  return reply(peer, text);
}

async function cancelBooking(peer, who, rest) {
  const m = rest.match(/^№?\s*(\d+)\s*(.*)$/);
  if (!m) return reply(peer, 'Напишите номер записи, например: отмена 1234');
  const f = await bookingFor(who, m[1]);
  if (f.error) return reply(peer, f.error);
  const b = f.b;
  const reason = (m[2].trim() || (who.kind === 'master' ? 'Отменено мастером через VK' : 'Отменено через VK')).slice(0, 200);
  try {
    await asStaff({ staff_id: who.staff_id, role: 'admin' }, (c) => c.query('SELECT cancel_booking($1, $2)', [b.id, reason]));
  } catch (e) {
    const msg = errText(e);
    if (!msg) console.error('VK-бот: ошибка отмены:', e.message);
    return reply(peer, `❌ ${msg || 'Не получилось отменить из-за ошибки на сервере. Отмените через админку.'}`);
  }
  // уведомление об отмене владельцу и мастеру пришлёт src/vk.js — так же, как при отмене в админке
  return reply(peer, `🗑 Отменил запись\n${bookingLine(b)}\nПричина: ${reason}`);
}

async function moveBooking(peer, who, rest, today) {
  const m = rest.match(/^№?\s*(\d+)\s*(.*)$/);
  if (!m) return reply(peer, 'Напишите номер записи и новое время, например: перенос 1234 17:00');
  const f = await bookingFor(who, m[1]);
  if (f.error) return reply(peer, f.error);
  const b = f.b;
  const p = parse(m[2], DATE_WORD.test(' ' + m[2] + ' ') ? today : b.date);
  if (p.error) return reply(peer, p.error + '\nНапример: перенос 1234 17:00 или перенос 1234 завтра 17:00');
  if (p.date < today) return reply(peer, 'Эта дата уже прошла.');
  if (p.date === b.date && p.time === b.start) return reply(peer, `Запись №${b.id} и так стоит на ${ruDate(b.date)} ${b.start}.`);
  try {
    await asStaff({ staff_id: who.staff_id, role: 'admin' }, (c) => c.query(
      'SELECT update_booking($1, $2, $3, $4, $5::date, $6::time, $7::int[], $8)',
      [b.id, b.client, b.phone, b.master_id, p.date, p.time, b.service_ids, b.comment]));
  } catch (e) {
    const msg = errText(e);
    if (!msg) {
      console.error('VK-бот: ошибка переноса:', e.message);
      return reply(peer, 'Не получилось перенести из-за ошибки на сервере. Перенесите через админку.');
    }
    let slots = null;
    try {
      const r = await asStaff({ staff_id: who.staff_id, role: 'admin' }, (c) => c.query(
        'SELECT slot_label AS time FROM get_free_slots_for_edit($1, $2, $3::date, $4::int[])', [b.id, b.master_id, p.date, b.service_ids]));
      slots = r.rows.map((x) => x.time);
    } catch (ignore) { /* без подсказки */ }
    const tail = slots && slots.length ? `\nСвободно ${ruDate(p.date)}: ${slots.join(', ')}` : (slots ? `\nНа ${ruDate(p.date)} свободного времени нет.` : '');
    return reply(peer, `❌ ${msg}${tail}`);
  }
  const text = `🔁 Запись №${b.id} перенесена\nБыло: ${ruDate(b.date)} ${b.start}\nСтало: ${ruDate(p.date)} ${p.time}\n✂️ ${b.master} · ${b.services}`;
  await reply(peer, `${text}\n👤 ${b.client}`);
  // переносы не попадают в журнал статусов, поэтому сообщаем владельцу и мастеру сами (без данных клиента)
  return notifyOthers(peer, b.master_id, text);
}

/* ---------- Обработка сообщения ---------- */

async function handle(peer, text) {
  const who = await staffFor(peer);
  if (!who) return;                       // посторонним не отвечаем
  const t = String(text || '').trim();
  if (!t || /^(начать|привет|помощь|help|start|\?)$/i.test(t)) return reply(peer, HELP + (who.kind === 'owner' ? HELP_OWNER : ''));

  const today = await todayStr();
  // «записи [дата]», «отмена №», «перенос № [дата] время» — для мастера только свои записи, для владельца все
  let cmd = t.match(/^(записи|запись на|отмена|отменить|отмени|перенос|перенести|перенеси)(?:\s+|$)(.*)$/i);
  if (cmd) {
    const word = cmd[1].toLowerCase();
    const rest = cmd[2].trim();
    if (word === 'записи' || word === 'запись на') return listBookings(peer, who, rest, today);
    if (word.startsWith('отмен')) return cancelBooking(peer, who, rest);
    return moveBooking(peer, who, rest, today);
  }
  let master = who.kind === 'master' ? { id: who.master_id, display_name: who.display_name } : null;
  let body = t;
  if (!master) {
    // Владелец: «Дил Иван 15:30» — к Дилу; «Иван 15:30» — к себе (VK_OWNER_MASTER), если он тоже мастер
    const list = await mastersList();
    const own = OWNER_MASTER ? list.find((m) => norm(m.display_name).split(/\s+/)[0] === OWNER_MASTER) : null;
    const first = norm(t.split(/\s+/)[0]);
    const named = list.find((m) => norm(m.display_name).split(/\s+/)[0] === first);
    const rest = t.split(/\s+/).slice(1).join(' ');
    // «Усман 15:30» — это клиент по имени Усман, а не мастер: после имени мастера должно идти имя клиента
    const restHasClient = /^свободн/i.test(rest) || !parse(rest, today).error && parse(rest, today).words.length > 0;
    if (named && (restHasClient || !own)) { master = named; body = rest; }
    else if (own) master = own;
    else return reply(peer, 'Первым словом укажите мастера: ' + list.map((m) => m.display_name).join(', ') + '.\nНапример: Дил Иван 15:30');
  }
  const services = await masterServices(master.id);
  if (!services.length) return reply(peer, `У мастера ${master.display_name} нет активных услуг — добавьте их в админке.`);

  // «свободно», «свободно завтра», «свободно 18.12»
  if (/^свободн/i.test(body)) {
    const p = parse(body.replace(/^свободн\S*/i, '') + ' 00:00', today);
    if (p.error) return reply(peer, p.error);
    const slots = await freeSlots(who.staff_id, master.id, p.date, [defaultService(services).id]);
    if (slots === null) return reply(peer, 'Не удалось получить свободное время. Попробуйте позже.');
    return reply(peer, slots.length ? `Свободно ${ruDate(p.date)} (${defaultService(services).name}):\n${slots.join(', ')}` : `На ${ruDate(p.date)} свободного времени нет.`);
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
      sv.total ? `💰 ${sv.total} ₽` : null,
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
