'use strict';
/*
 * Включить или выключить запись клиентов (без правки базы вручную):
 *   sudo -u boroda node scripts/booking-switch.js admin on     — запись в админке открыта
 *   sudo -u boroda node scripts/booking-switch.js admin off    — «Новая запись временно заблокирована»
 *   sudo -u boroda node scripts/booking-switch.js online on    — онлайн-запись на сайте открыта
 *   sudo -u boroda node scripts/booking-switch.js online off   — онлайн-запись на сайте выключена
 *   sudo -u boroda node scripts/booking-switch.js              — показать, что сейчас включено
 */
const { Client } = require('pg');
const config = require('../src/config');

const KEYS = { admin: 'admin_booking', online: 'online_booking' };
const NAMES = { admin_booking: 'Запись в админке', online_booking: 'Онлайн-запись на сайте' };
const [what, state] = process.argv.slice(2);

function usage(msg) {
  if (msg) console.error('Ошибка: ' + msg);
  console.error('Пример: sudo -u boroda node scripts/booking-switch.js admin on');
  process.exit(1);
}
if (what && !KEYS[what]) usage('первое слово — admin или online');
if (what && !['on', 'off'].includes(state)) usage('второе слово — on (включить) или off (выключить)');
if (!config.ownerDb) usage('в файле .env не задан DATABASE_URL_OWNER');

(async () => {
  const c = new Client({ connectionString: config.ownerDb, ssl: config.dbSsl ? { rejectUnauthorized: true } : undefined });
  await c.connect();
  try {
    if (what) {
      await c.query(
        `INSERT INTO settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [KEYS[what], state === 'on' ? 'true' : 'false']);
    }
    const { rows } = await c.query(`SELECT key, value FROM settings WHERE key IN ('admin_booking', 'online_booking') ORDER BY key`);
    rows.forEach((r) => console.log(`${NAMES[r.key]}: ${r.value === 'true' ? 'ВКЛЮЧЕНА' : 'выключена'}`));
    if (what) console.log('Готово. Обновите админку или сайт (на телефоне — закройте и откройте приложение).');
  } finally {
    await c.end();
  }
})().catch((e) => { console.error('Ошибка: ' + e.message); process.exit(1); });
