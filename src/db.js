'use strict';
/*
 * Два пула соединений с разными правами:
 *  - site:  роль bb_site — только каталог и функции записи; таблицы клиентов ей недоступны;
 *  - admin: роль bb_admin — для панели администратора. Для мастера сервер внутри
 *           транзакции переключается на роль bb_master, и база сама показывает
 *           только его записи (Row Level Security).
 */
const { Pool } = require('pg');
const config = require('./config');

function makePool(url, name) {
  if (!url) {
    console.error(`Не задан ${name} в файле .env (см. README.md, раздел «Запуск»).`);
    process.exit(1);
  }
  const pool = new Pool({
    connectionString: url,
    max: 10,
    ssl: config.dbSsl ? { rejectUnauthorized: true } : undefined,
  });
  pool.on('error', (e) => console.error(`Ошибка соединения (${name}):`, e.message));
  return pool;
}

const site = makePool(config.siteDb, 'DATABASE_URL_SITE');
const admin = makePool(config.adminDb, 'DATABASE_URL_ADMIN');

/*
 * Выполняет fn(client) в транзакции от имени сотрудника.
 * app.staff_user_id попадает в журнал статусов записей (кто изменил).
 */
async function asStaff(staff, fn) {
  const client = await admin.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.staff_user_id', $1, true)", [String(staff.staff_id)]);
    if (staff.role === 'master') {
      await client.query("SELECT set_config('app.master_id', $1, true)", [String(staff.master_id)]);
      await client.query('SET LOCAL ROLE bb_master');
    }
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (ignore) { /* соединение уже закрыто */ }
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { site, admin, asStaff };
