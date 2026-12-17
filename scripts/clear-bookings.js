'use strict';
/*
 * Удаление ВСЕХ записей (например, тестовых перед запуском), запуск на сервере:
 *   cd /var/www/black-boroda && sudo -u boroda node scripts/clear-bookings.js
 *
 * Что делает:
 *   1) показывает, сколько записей будет удалено, и просит подтвердить словом «да»;
 *   2) делает резервную копию базы (scripts/backup-db.js) — из неё всё можно вернуть;
 *   3) в одной транзакции удаляет все записи вместе с услугами, оплатами, историей статусов
 *      и очередью уведомлений; отзывы остаются (просто отвязываются от записей);
 *   4) удаляет карточки клиентов, у которых не осталось записей и отзывов;
 *   5) нумерация записей снова начинается с №1.
 * Мастера, услуги, цены, график, сотрудники и настройки не затрагиваются.
 */
const path = require('path');
const readline = require('readline');
const { spawnSync } = require('child_process');
const { Client } = require('pg');
const config = require('../src/config');

const ask = (q) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(q, (a) => { rl.close(); resolve(a.trim().toLowerCase()); });
});

(async () => {
  if (!config.ownerDb) throw new Error('в файле .env не задан DATABASE_URL_OWNER');
  const c = new Client({ connectionString: config.ownerDb, ssl: config.dbSsl ? { rejectUnauthorized: true } : undefined });
  await c.connect();
  try {
    const { rows: stat } = await c.query(`SELECT status::text AS status, count(*)::int AS n FROM bookings GROUP BY 1 ORDER BY 1`);
    const total = stat.reduce((s, r) => s + r.n, 0);
    if (!total) { console.log('Записей нет — удалять нечего.'); return; }
    const NAMES = { new: 'новые', confirmed: 'подтверждённые', completed: 'выполненные', cancelled: 'отменённые', no_show: 'неявки' };
    console.log(`\nВ базе записей: ${total}`);
    stat.forEach((r) => console.log(`  ${NAMES[r.status] || r.status}: ${r.n}`));
    const pay = (await c.query('SELECT count(*)::int AS n, coalesce(sum(amount_rub), 0)::int AS s FROM payments')).rows[0];
    if (pay.n) console.log(`  оплат: ${pay.n} на ${pay.s} ₽ (тоже будут удалены и пропадут из отчётов)`);

    const answer = await ask('\nУдалить ВСЕ записи? Напишите «да» и нажмите Enter: ');
    if (answer !== 'да' && answer !== 'yes') { console.log('Отменено, ничего не удалено.'); return; }

    console.log('\nДелаю резервную копию базы...');
    const b = spawnSync(process.execPath, [path.join(__dirname, 'backup-db.js')], { stdio: 'inherit' });
    if (b.status !== 0) throw new Error('резервная копия не создалась — удаление отменено');

    await c.query('BEGIN');
    await c.query('DELETE FROM payments');
    await c.query('UPDATE reviews SET booking_id = NULL WHERE booking_id IS NOT NULL');
    const del = await c.query('DELETE FROM bookings');   // услуги, история и уведомления удаляются каскадом
    const cl = await c.query(`DELETE FROM clients c
                               WHERE NOT EXISTS (SELECT 1 FROM bookings b WHERE b.client_id = c.id)
                                 AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.client_id = c.id)`);
    // Нумерация записей и оплат — снова с 1. Журнал статусов (booking_status_log) НЕ сбрасываем:
    // по его номерам Telegram-уведомления понимают, что уже отправлено.
    await c.query(`SELECT setval(pg_get_serial_sequence('bookings', 'id'), 1, false)`);
    await c.query(`SELECT setval(pg_get_serial_sequence('payments', 'id'), 1, false)`);
    await c.query('COMMIT');
    console.log(`\nГотово: удалено записей — ${del.rowCount}, карточек клиентов — ${cl.rowCount}.`);
    console.log('Следующая запись получит №1. Обновите админку (Ctrl+F5).');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
})().catch((e) => { console.error('Ошибка: ' + e.message); process.exit(1); });
