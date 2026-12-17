'use strict';
/*
 * Подготовка VK-уведомлений.
 * 1) Каждый получатель пишет сообществу любое сообщение (например «привет»).
 * 2) Запустите: npm run vk:chats
 *    Скрипт подготовит базу и покажет id людей, которые писали сообществу.
 * 3) Впишите показанные номера в .env (VK_OWNER_PEERS и VK_MASTER_PEERS) и перезапустите сайт.
 */
const { Client } = require('pg');
const config = require('../src/config');

const token = process.env.VK_GROUP_TOKEN;
if (!token) {
  console.error('Сначала впишите VK_GROUP_TOKEN в файл .env (ключ доступа сообщества).');
  process.exit(1);
}

async function vk(method, params = {}) {
  const body = new URLSearchParams({ ...params, access_token: token, v: '5.199' });
  const data = await (await fetch(`https://api.vk.com/method/${method}`, { method: 'POST', body, signal: AbortSignal.timeout(15000) })).json();
  if (data.error) throw new Error(`${data.error.error_msg} (код ${data.error.error_code})`);
  return data.response;
}

async function prepareDb() {
  const url = config.ownerDb || config.adminDb;
  const c = new Client({ connectionString: url, ssl: config.dbSsl ? { rejectUnauthorized: true } : undefined });
  await c.connect();
  try {
    await c.query(`INSERT INTO settings (key, value) VALUES ('vk_last_log_id', '0') ON CONFLICT (key) DO NOTHING`);
    console.log('База готова.\n');
  } finally {
    await c.end();
  }
}

(async () => {
  await prepareDb().catch((e) => { console.error('Не удалось подготовить базу: ' + e.message); process.exit(1); });

  let group;
  try {
    const g = await vk('groups.getById');
    group = (g.groups || g)[0];
  } catch (e) {
    console.error('Ключ не подходит: ' + e.message + '\nСкопируйте ключ доступа сообщества заново (с правом «Сообщения сообщества»).');
    process.exit(1);
  }
  console.log(`Сообщество: ${group.name} — https://vk.com/club${group.id}\n`);

  const r = await vk('messages.getConversations', { count: 100, extended: 1, filter: 'all' });
  const names = new Map((r.profiles || []).map((p) => [p.id, `${p.first_name} ${p.last_name}`]));
  const peers = (r.items || []).map((i) => i.conversation.peer).filter((p) => p.type === 'user');
  if (!peers.length) {
    console.log(`Пока никто не писал сообществу. Откройте https://vk.com/im?sel=-${group.id}, напишите «привет» и запустите команду ещё раз.`);
    return;
  }
  console.log('id             Имя');
  for (const p of peers) console.log(`${String(p.id).padEnd(14)} ${names.get(p.id) || ''}`);
  console.log('\nПример для .env:\nVK_OWNER_PEERS=<id Усмана>\nVK_MASTER_PEERS=dil:<id Дила>,akbar:<id Акбара>');
})().catch((e) => { console.error('Не удалось связаться с ВКонтакте: ' + e.message); process.exit(1); });
