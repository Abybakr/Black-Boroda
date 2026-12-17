'use strict';
/*
 * Уведомления во ВКонтакте (сообщения от имени сообщества) о новых и отменённых записях.
 * Работает так же, как src/telegram.js:
 *   - раз в 15 секунд берёт новые события из журнала booking_status_log;
 *   - VK_OWNER_PEERS  — получают ВСЕ записи (владелец, администратор);
 *   - VK_MASTER_PEERS — мастер получает только СВОИ записи (формат login:id).
 * Номер последнего отправленного события хранится в settings.vk_last_log_id,
 * поэтому после перезапуска ничего не теряется и не дублируется.
 *
 * Получатель должен один раз написать сообществу — иначе ВКонтакте не даст ему отправить сообщение.
 * Персональные данные клиентов в сообщения не попадают — кто клиент, сотрудник смотрит в админке.
 */
const config = require('./config');
const { admin } = require('./db');

const API = 'https://api.vk.com/method';
const V = '5.199';
const TOKEN = process.env.VK_GROUP_TOKEN || '';
const INTERVAL_MS = 15 * 1000;
const BATCH = 30;
const KEY = 'vk_last_log_id';

const ownerPeers = String(process.env.VK_OWNER_PEERS || '').split(',').map((s) => s.trim()).filter(Boolean);
const masterPeers = {};
for (const pair of String(process.env.VK_MASTER_PEERS || '').split(',')) {
  const [login, peer] = pair.split(':').map((s) => (s || '').trim());
  if (login && peer) (masterPeers[login.toLowerCase()] ||= []).push(peer);
}

const SOURCE = { site: 'с сайта', phone: 'по телефону', walk_in: 'без записи', admin: 'администратор' };
// ошибки, при которых повторять бессмысленно: человек не писал сообществу, запретил сообщения, неверный id
const SKIP = new Set([7, 100, 900, 901, 902, 917, 936, 945]);

async function call(method, params) {
  const body = new URLSearchParams({ ...params, access_token: TOKEN, v: V });
  const r = await fetch(`${API}/${method}`, { method: 'POST', body, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`ВКонтакте ответил ${r.status}`);
  const data = await r.json();
  if (data.error) {
    const err = new Error(`ВКонтакте: ${data.error.error_msg} (код ${data.error.error_code})`);
    err.code = data.error.error_code;
    throw err;
  }
  return data.response;
}

async function send(peer, text, eventId) {
  try {
    // random_id защищает от дублей, если запрос повторится после обрыва связи
    await call('messages.send', { peer_id: peer, message: text, random_id: String(eventId % 2000000000), dont_parse_links: 1 });
    return 'ok';
  } catch (e) {
    if (SKIP.has(e.code)) {
      console.error(`VK: получатель ${peer} не принимает сообщения (${e.message}). Он должен написать сообществу; проверьте .env.`);
      return 'skip';
    }
    throw e;
  }
}

function format(e) {
  const created = e.old_status === null;
  const lines = [
    created ? '🟢 Новая запись' : '🔴 Запись отменена',
    `📅 ${e.date}, ${e.start}–${e.end}`,
    `✂️ ${e.master} · ${e.services || ''}`,
    `📍 ${e.branch}`,
  ];
  if (e.total_rub !== null && e.total_rub !== undefined) lines.push(`💰 ${e.total_rub} ₽`);
  if (created) lines.push(`Источник: ${SOURCE[e.source] || e.source}`);
  if (!created) lines.push(`Отменил(а): ${e.by_staff ? 'сотрудник' : 'клиент'}`);
  lines.push(config.siteOrigin ? `Подробности — в админке: ${config.siteOrigin}/admin` : 'Подробности — в админке');
  return lines.join('\n');
}

let running = false;

async function tick() {
  if (running) return;
  running = true;
  try {
    const st = await admin.query('SELECT value FROM settings WHERE key = $1', [KEY]);
    if (!st.rows.length) return;
    let last = Number(st.rows[0].value) || 0;
    if (last === 0) {
      // первый запуск: старые события не рассылаем, начинаем с текущего момента
      const m = await admin.query('SELECT coalesce(max(id), 0)::bigint AS id FROM booking_status_log');
      await saveLast(Number(m.rows[0].id) || -1);
      return;
    }
    if (last < 0) last = 0;
    const { rows } = await admin.query(
      `SELECT l.id::bigint AS id, l.old_status::text AS old_status, l.new_status::text AS new_status, b.source::text AS source,
              to_char(b.starts_at AT TIME ZONE br.timezone, 'DD.MM.YYYY') AS date,
              to_char(b.starts_at AT TIME ZONE br.timezone, 'HH24:MI') AS start,
              to_char(b.ends_at AT TIME ZONE br.timezone, 'HH24:MI') AS "end",
              m.display_name AS master, br.address AS branch, b.total_rub,
              (SELECT string_agg(sv.name, ' + ' ORDER BY bs.position) FROM booking_services bs
                 JOIN services sv ON sv.id = bs.service_id WHERE bs.booking_id = b.id) AS services,
              (l.changed_by IS NOT NULL) AS by_staff,
              (SELECT lower(su.login::text) FROM staff_users su WHERE su.id = l.changed_by) AS by_login,
              (SELECT array_agg(lower(su.login::text)) FROM staff_users su
                WHERE su.role = 'master' AND su.master_id = b.master_id AND su.is_active) AS master_logins
         FROM booking_status_log l
         JOIN bookings b  ON b.id = l.booking_id
         JOIN masters  m  ON m.id = b.master_id
         JOIN branches br ON br.id = b.branch_id
        WHERE l.id > $1
        ORDER BY l.id LIMIT $2`, [last, BATCH]);

    for (const e of rows) {
      const id = Number(e.id);
      if (e.old_status !== null && e.new_status !== 'cancelled') { await saveLast(id); continue; }
      const text = format(e);
      const peers = new Set(ownerPeers);
      for (const login of e.master_logins || []) {
        if (login === e.by_login) continue;   // мастер сам записал (через бота или админку) — не дублируем ему
        (masterPeers[login] || []).forEach((p) => peers.add(p));
      }
      for (const peer of peers) await send(peer, text, id);   // сбой сети — исключение, повторим этот же номер позже
      await saveLast(id);
    }
  } catch (e) {
    console.error('VK-уведомления: ' + e.message + ' (повторю через 15 секунд)');
  } finally {
    running = false;
  }
}

function saveLast(id) {
  return admin.query('UPDATE settings SET value = $1 WHERE key = $2', [String(id), KEY]);
}

async function start() {
  if (!TOKEN) {
    console.log('VK-уведомления выключены: VK_GROUP_TOKEN не задан в .env.');
    return;
  }
  if (!ownerPeers.length && !Object.keys(masterPeers).length) {
    console.log('VK-уведомления: не указаны получатели (VK_OWNER_PEERS / VK_MASTER_PEERS). Запустите npm run vk:chats.');
    return;
  }
  const st = await admin.query('SELECT 1 FROM settings WHERE key = $1', [KEY]).catch(() => ({ rows: [] }));
  if (!st.rows.length) {
    console.log('VK-уведомления: выполните один раз  npm run vk:chats  — он подготовит базу.');
    return;
  }
  console.log(`VK-уведомления включены: владельцу/админу — ${ownerPeers.length} получатель(ей), мастерам — ${Object.keys(masterPeers).join(', ') || 'нет'}.`);
  tick();
  setInterval(tick, INTERVAL_MS).unref();
}

module.exports = { start, tick, format };
