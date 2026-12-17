'use strict';
/*
 * Уведомления в Telegram о новых и отменённых записях.
 *
 * Как работает: база сама ведёт журнал booking_status_log (каждая новая запись и смена статуса).
 * Раз в 15 секунд сервер берёт из журнала новые события и рассылает их:
 *   - TELEGRAM_OWNER_CHATS  — обо ВСЕХ записях (владелец, администратор);
 *   - TELEGRAM_MASTER_CHATS — мастеру только о ЕГО записях.
 * Номер последнего отправленного события хранится в settings.telegram_last_log_id,
 * поэтому после перезапуска сервера ничего не теряется и не дублируется.
 *
 * Защита от петель и лишних запросов: один проход за раз, не больше 30 событий за проход,
 * пауза между проходами; бот только отправляет сообщения и ничего не пишет в записи.
 *
 * Персональные данные клиентов (имя, телефон, комментарий) в сообщения не попадают — см. format().
 */
const config = require('./config');
const { admin } = require('./db');

const API = (process.env.TELEGRAM_API_URL || 'https://api.telegram.org').replace(/\/$/, '');
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const INTERVAL_MS = 15 * 1000;
const BATCH = 30;

// «123, 456» → ['123', '456'];  «dil:111, akbar:222» → { dil: ['111'], akbar: ['222'] }
const ownerChats = String(process.env.TELEGRAM_OWNER_CHATS || '').split(',').map((s) => s.trim()).filter(Boolean);
const masterChats = {};
for (const pair of String(process.env.TELEGRAM_MASTER_CHATS || '').split(',')) {
  const [login, chat] = pair.split(':').map((s) => (s || '').trim());
  if (login && chat) (masterChats[login.toLowerCase()] ||= []).push(chat);
}

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const SOURCE = { site: 'с сайта', phone: 'по телефону', walk_in: 'без записи', admin: 'администратор' };

async function send(chatId, text) {
  const r = await fetch(`${API}/bot${TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10000),
  });
  if (r.ok) return 'ok';
  const body = await r.json().catch(() => ({}));
  // 400/403: неверный chat_id или человек заблокировал бота — повторять бессмысленно
  if (r.status === 400 || r.status === 403) {
    console.error(`Telegram: чат ${chatId} не принимает сообщения (${body.description || r.status}). Проверьте .env.`);
    return 'skip';
  }
  throw new Error(`Telegram ответил ${r.status}: ${body.description || ''}`);
}

function format(e) {
  // В Telegram не отправляются персональные данные клиентов: ни имя, ни телефон, ни комментарий,
  // ни причина отмены (там может быть свободный текст). Серверы Telegram находятся за рубежом,
  // а передача таких данных туда — трансграничная передача (ст. 12 152-ФЗ).
  // Кто клиент, сотрудник смотрит в админке.
  const created = e.old_status === null;
  const head = created ? '🟢 <b>Новая запись</b>' : '🔴 <b>Запись отменена</b>';
  const lines = [
    head,
    `📅 ${esc(e.date)}, ${esc(e.start)}–${esc(e.end)}`,
    `✂️ ${esc(e.master)} · ${esc(e.services || '')}`,
    `📍 ${esc(e.branch)}`,
  ];
  if (e.total_rub !== null && e.total_rub !== undefined) lines.push(`💰 ${e.total_rub} ₽`);
  if (created) lines.push(`Источник: ${SOURCE[e.source] || esc(e.source)}`);
  if (!created) lines.push(`Отменил(а): ${e.by_staff ? 'сотрудник' : 'клиент'}`);
  lines.push(config.siteOrigin ? `Подробности — в админке: ${config.siteOrigin}/admin` : 'Подробности — в админке');
  return lines.join('\n');
}

let running = false;

async function tick() {
  if (running) return;          // предыдущий проход ещё не закончился — не запускаем второй
  running = true;
  try {
    const st = await admin.query("SELECT value FROM settings WHERE key = 'telegram_last_log_id'");
    if (!st.rows.length) return;
    let last = Number(st.rows[0].value) || 0;
    if (last === 0) {
      // первый запуск: старые события не рассылаем, начинаем с текущего момента
      const m = await admin.query('SELECT coalesce(max(id), 0)::bigint AS id FROM booking_status_log');
      await saveLast(m.rows[0].id);
      return;
    }
    const { rows } = await admin.query(
      `SELECT l.id::bigint AS id, l.old_status::text AS old_status, l.new_status::text AS new_status, b.source::text AS source,
              to_char(b.starts_at AT TIME ZONE br.timezone, 'DD.MM.YYYY') AS date,
              to_char(b.starts_at AT TIME ZONE br.timezone, 'HH24:MI') AS start,
              to_char(b.ends_at AT TIME ZONE br.timezone, 'HH24:MI') AS "end",
              m.display_name AS master, br.address AS branch, b.total_rub,
              (SELECT string_agg(sv.name, ' + ' ORDER BY bs.position) FROM booking_services bs
                 JOIN services sv ON sv.id = bs.service_id WHERE bs.booking_id = b.id) AS services,
              (l.changed_by IS NOT NULL) AS by_staff,
              (SELECT array_agg(lower(su.login::text)) FROM staff_users su
                WHERE su.role = 'master' AND su.master_id = b.master_id AND su.is_active) AS master_logins
         FROM booking_status_log l
         JOIN bookings b  ON b.id = l.booking_id
         JOIN masters  m  ON m.id = b.master_id
         JOIN branches br ON br.id = b.branch_id
        WHERE l.id > $1
        ORDER BY l.id LIMIT $2`, [last, BATCH]);

    for (const e of rows) {
      // уведомляем только о новых и отменённых записях; подтверждения и «пришёл» пропускаем
      if (e.old_status !== null && e.new_status !== 'cancelled') { last = e.id; await saveLast(last); continue; }
      const text = format(e);
      const chats = new Set(ownerChats);
      for (const login of e.master_logins || []) (masterChats[login] || []).forEach((c) => chats.add(c));
      for (const chat of chats) await send(chat, text);   // при сбое сети — исключение, повторим этот же номер позже
      last = e.id;
      await saveLast(last);
    }
  } catch (e) {
    console.error('Telegram-уведомления: ' + e.message + ' (повторю через 15 секунд)');
  } finally {
    running = false;
  }
}

function saveLast(id) {
  return admin.query("UPDATE settings SET value = $1 WHERE key = 'telegram_last_log_id'", [String(id)]);
}

function start() {
  if (!TOKEN) {
    console.log('Telegram-уведомления выключены: TELEGRAM_BOT_TOKEN не задан в .env.');
    return;
  }
  if (!ownerChats.length && !Object.keys(masterChats).length) {
    console.log('Telegram-уведомления: не указаны получатели (TELEGRAM_OWNER_CHATS / TELEGRAM_MASTER_CHATS).');
    return;
  }
  console.log(`Telegram-уведомления включены: владельцу/админу — ${ownerChats.length} чат(ов), мастерам — ${Object.keys(masterChats).join(', ') || 'нет'}.`);
  tick();
  setInterval(tick, INTERVAL_MS).unref();
}

module.exports = { start, tick, format };
