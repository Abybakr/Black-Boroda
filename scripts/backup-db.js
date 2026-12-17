#!/usr/bin/env node
/*
 * Резервная копия базы Black Boroda.
 *   npm run db:backup                  — копия в папку backups/ (хранятся последние 14)
 *   BACKUP_DIR=/var/backups/boroda npm run db:backup  — в другую папку
 *
 * Нужна программа pg_dump (ставится вместе с PostgreSQL) и DATABASE_URL_OWNER в .env.
 * Восстановление:  pg_restore --clean --if-exists -d black_boroda backups/<файл>.dump
 *
 * На сервере запускается каждую ночь через cron (см. SEO-И-ЗАПУСК.md, раздел «Резервные копии»).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const config = require('../src/config');

const KEEP = Number(process.env.BACKUP_KEEP) || 14;
const dir = path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups'));

if (!config.ownerDb) {
  console.error('Не задан DATABASE_URL_OWNER в .env — не к чему подключаться.');
  process.exit(1);
}

fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const file = path.join(dir, `black_boroda_${stamp}.dump`);

// Формат custom: сжатый, восстанавливается через pg_restore. Пароль передаётся внутри адреса,
// а адрес — аргументом pg_dump, поэтому в логах и истории команд его не видно.
const child = spawn('pg_dump', ['--format=custom', '--no-owner', '--file', file, '--dbname', config.ownerDb], { stdio: ['ignore', 'inherit', 'inherit'] });

child.on('error', (e) => {
  console.error(e.code === 'ENOENT' ? 'Не найдена программа pg_dump. Установите клиент PostgreSQL или добавьте его в PATH.' : e.message);
  process.exit(1);
});

child.on('close', (code) => {
  if (code !== 0) {
    fs.rmSync(file, { force: true });
    console.error(`pg_dump завершился с ошибкой (код ${code}). Копия не создана.`);
    process.exit(code || 1);
  }
  fs.chmodSync(file, 0o600);
  // Старые копии удаляем, оставляем последние KEEP штук
  const old = fs.readdirSync(dir).filter((f) => /^black_boroda_.*\.dump$/.test(f)).sort().reverse().slice(KEEP);
  old.forEach((f) => fs.rmSync(path.join(dir, f), { force: true }));
  const kb = Math.round(fs.statSync(file).size / 1024);
  console.log(`Готово: ${file} (${kb} КБ). Удалено старых копий: ${old.length}.`);
});
