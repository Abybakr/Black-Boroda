'use strict';
/*
 * Исправить имя клиента в конкретной записи (карточку клиента не меняет):
 *   sudo -u boroda node scripts/set-booking-name.js НОМЕР_ЗАПИСИ Имя
 * Пример:
 *   sudo -u boroda node scripts/set-booking-name.js 13 Али
 * Имя из нескольких слов можно писать через пробел без кавычек:
 *   sudo -u boroda node scripts/set-booking-name.js 14 Иван Петров
 */
const { Client } = require('pg');
const config = require('../src/config');

function usage(msg) {
  if (msg) console.error('Ошибка: ' + msg);
  console.error('Использование: node scripts/set-booking-name.js НОМЕР_ЗАПИСИ Имя');
  process.exit(1);
}

const id = Number(process.argv[2]);
const name = process.argv.slice(3).join(' ').replace(/\s+/g, ' ').trim();
if (!Number.isInteger(id) || id <= 0) usage('номер записи должен быть числом, например 13');
if (name.length < 2 || name.length > 100) usage('имя должно быть от 2 до 100 символов');
if (!config.ownerDb) usage('в файле .env не задан DATABASE_URL_OWNER');

(async () => {
  const client = new Client({ connectionString: config.ownerDb, ssl: config.dbSsl ? { rejectUnauthorized: true } : undefined });
  await client.connect();
  try {
    const r = await client.query('UPDATE bookings SET client_name = $2 WHERE id = $1 RETURNING id', [id, name]);
    if (!r.rowCount) usage(`запись №${id} не найдена`);
    console.log(`Запись №${id}: имя клиента — «${name}».`);
  } finally {
    await client.end();
  }
})().catch((e) => { console.error('Ошибка: ' + e.message); process.exit(1); });
