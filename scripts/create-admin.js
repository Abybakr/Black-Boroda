'use strict';
/*
 * Создание сотрудника или сброс его пароля:
 *   npm run admin:create -- <логин> <роль> [мастер] [--temp]
 *     роль:   owner (владелец) | admin (администратор) | master (мастер)
 *     мастер: имя мастера на сайте, только для роли master (например: Дил)
 *     --temp  сгенерировать временный пароль; при первом входе его нужно будет сменить
 * Пароль вводится в консоли и не отображается. В базу записывается только его bcrypt-хеш.
 */
const crypto = require('crypto');
const readline = require('readline');
const { Client } = require('pg');
const config = require('../src/config');

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const temp = process.argv.includes('--temp');
const [login, role, masterName] = args;

function usage(msg) {
  if (msg) console.error(msg);
  console.error('Пример: npm run admin:create -- owner owner');
  console.error('        npm run admin:create -- dil master Дил --temp');
  process.exit(1);
}
if (!login || !/^[a-zA-Z0-9_.]{3,32}$/.test(login)) usage('Логин: 3–32 латинские буквы, цифры, точка или подчёркивание.');
if (!['owner', 'admin', 'master'].includes(role)) usage('Роль должна быть owner, admin или master.');
if (role === 'master' && !masterName) usage('Для роли master укажите имя мастера.');
if (!config.ownerDb) usage('В файле .env не задан DATABASE_URL_OWNER.');

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.stdoutMuted = true;
    rl._writeToOutput = (s) => { rl.output.write(rl.stdoutMuted && !s.startsWith(question) ? (s === '\r\n' || s === '\n' ? s : '') : s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

const strong = (p) => p.length >= 10 && /[A-Za-zА-Яа-яЁё]/.test(p) && /\d/.test(p);

(async () => {
  let password;
  if (temp) {
    password = crypto.randomBytes(9).toString('base64url') + '7a';
  } else {
    password = await ask('Пароль (не короче 10 символов, буквы и цифры): ');
    if (!strong(password)) usage('Пароль слишком простой.');
    const again = await ask('Повторите пароль: ');
    if (again !== password) usage('Пароли не совпадают.');
  }
  const client = new Client({ connectionString: config.ownerDb, ssl: config.dbSsl ? { rejectUnauthorized: true } : undefined });
  await client.connect();
  let masterId = null;
  if (role === 'master') {
    const m = await client.query('SELECT id FROM masters WHERE display_name = $1', [masterName]);
    if (!m.rowCount) usage(`Мастер «${masterName}» не найден.`);
    masterId = m.rows[0].id;
  }
  await client.query(
    `INSERT INTO staff_users (login, password_hash, role, master_id, display_name, must_change_password)
     VALUES ($1, crypt($2, gen_salt('bf', 10)), $3::staff_role, $4, $5, $6)
     ON CONFLICT (login) DO UPDATE
        SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role, master_id = EXCLUDED.master_id,
            display_name = coalesce(EXCLUDED.display_name, staff_users.display_name),
            must_change_password = EXCLUDED.must_change_password, failed_logins = 0, locked_until = NULL,
            password_changed_at = now(), is_active = TRUE`,
    [login, password, role, masterId, masterName || null, temp]);
  await client.query('DELETE FROM staff_sessions s USING staff_users u WHERE u.login = $1 AND s.staff_id = u.id', [login]);
  await client.end();
  console.log(`Сотрудник ${login} (${role}) сохранён.`);
  if (temp) console.log(`Временный пароль: ${password}\nПередайте его сотруднику лично; при первом входе пароль нужно сменить.`);
})().catch((e) => {
  console.error('Ошибка: ' + e.message);
  process.exit(1);
});
