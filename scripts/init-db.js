'use strict';
/*
 * Создание базы данных сайта: npm run db:init
 *   --demo  дополнительно загрузить тестовые данные (вымышленные клиенты и записи,
 *           демонстрационные учётные записи сотрудников) — только для проверки!
 * Подключается учётной записью владельца БД (DATABASE_URL_OWNER в .env),
 * выполняет скрипты из папки db и задаёт пароли ролям сайта из DATABASE_URL_SITE и DATABASE_URL_ADMIN.
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const config = require('../src/config');

const demo = process.argv.includes('--demo');
const FILES = ['01_schema.sql', '02_logic.sql', '03_views.sql', '04_roles.sql', '05_site.sql', '06_seed.sql'];
if (demo) FILES.push('07_demo.sql');

function need(name, value) {
  if (!value) {
    console.error(`В файле .env не задан ${name}. Скопируйте .env.example в .env и заполните его.`);
    process.exit(1);
  }
}

const ssl = config.dbSsl ? { rejectUnauthorized: true } : undefined;

async function connectOrCreate(url) {
  const client = new Client({ connectionString: url, ssl });
  try {
    await client.connect();
    return client;
  } catch (e) {
    if (e.code !== '3D000') throw e;               // 3D000: базы ещё нет — создадим
    const u = new URL(url);
    const dbName = decodeURIComponent(u.pathname.slice(1));
    u.pathname = '/postgres';
    const admin = new Client({ connectionString: u.toString(), ssl });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
    await admin.end();
    console.log(`Создана база данных ${dbName}`);
    const c2 = new Client({ connectionString: url, ssl });
    await c2.connect();
    return c2;
  }
}

function rolePassword(url) {
  if (!url) return null;
  const u = new URL(url);
  return { user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) };
}

(async () => {
  need('DATABASE_URL_OWNER', config.ownerDb);
  need('DATABASE_URL_SITE', config.siteDb);
  need('DATABASE_URL_ADMIN', config.adminDb);
  const client = await connectOrCreate(config.ownerDb);
  await client.query("SET client_min_messages = warning");
  await client.query(`SET timezone = '${config.tz}'`);

  const exists = await client.query("SELECT to_regclass('public.bookings') IS NOT NULL AS e");
  if (exists.rows[0].e) {
    console.log('Таблицы уже созданы, скрипты повторно не выполняются (обновляются только пароли ролей).');
  } else {
    for (const f of FILES) {
      const sql = fs.readFileSync(path.join(__dirname, '..', 'db', f), 'utf8');
      await client.query(sql);
      console.log(`Выполнен db/${f}`);
    }
  }
  // Исправления безопасности применяются всегда: скрипт безопасен для повторного запуска
  await client.query(fs.readFileSync(path.join(__dirname, '..', 'db', '09_security.sql'), 'utf8'));
  console.log('Выполнен db/09_security.sql');
  await client.query(fs.readFileSync(path.join(__dirname, '..', 'db', '10_telegram.sql'), 'utf8'));
  console.log('Выполнен db/10_telegram.sql');
  await client.query(fs.readFileSync(path.join(__dirname, '..', 'db', '11_booking_client_name.sql'), 'utf8'));
  console.log('Выполнен db/11_booking_client_name.sql');
  await client.query(fs.readFileSync(path.join(__dirname, '..', 'db', '12_booking_edit.sql'), 'utf8'));
  console.log('Выполнен db/12_booking_edit.sql');
  await client.query(fs.readFileSync(path.join(__dirname, '..', 'db', '13_online_booking.sql'), 'utf8'));
  console.log('Выполнен db/13_online_booking.sql');
  await client.query(fs.readFileSync(path.join(__dirname, '..', 'db', '14_admin_booking.sql'), 'utf8'));
  console.log('Выполнен db/14_admin_booking.sql');

  // Пароли ролей приложения берутся из адресов подключения в .env
  for (const [url, expected] of [[config.siteDb, 'boroda_site'], [config.adminDb, 'boroda_admin']]) {
    const r = rolePassword(url);
    if (r.user !== expected) {
      console.error(`В адресе ${expected === 'boroda_site' ? 'DATABASE_URL_SITE' : 'DATABASE_URL_ADMIN'} пользователь должен быть ${expected}.`);
      process.exit(1);
    }
    if (!r.password || r.password.length < 12) {
      console.error(`Задайте для ${expected} пароль не короче 12 символов в файле .env.`);
      process.exit(1);
    }
    await client.query(`ALTER ROLE ${expected} WITH LOGIN PASSWORD '${r.password.replace(/'/g, "''")}'`);
  }
  console.log('Пароли ролей boroda_site и boroda_admin установлены.');
  await client.end();
  console.log(demo
    ? 'Готово. Загружены ТЕСТОВЫЕ данные: на рабочем сайте используйте npm run db:init без --demo.'
    : 'Готово. Создайте учётную запись владельца: npm run admin:create -- owner owner');
})().catch((e) => {
  console.error('Ошибка настройки базы данных: ' + e.message);
  process.exit(1);
});
