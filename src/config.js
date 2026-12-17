'use strict';
/* Настройки из файла .env (формат КЛЮЧ=значение) и переменных окружения. */
const fs = require('fs');
const path = require('path');

function loadEnvFile(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile(path.join(__dirname, '..', '.env'));
const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

module.exports = {
  port: num(env.PORT, 3000),
  // По умолчанию сайт доступен только с этого же компьютера/сервера (через nginx).
  // HOST=0.0.0.0 открывает порт для всей сети — на рабочем сервере так делать не нужно.
  host: env.HOST || '127.0.0.1',
  siteDb: env.DATABASE_URL_SITE,
  adminDb: env.DATABASE_URL_ADMIN,
  ownerDb: env.DATABASE_URL_OWNER,
  dbSsl: bool(env.DATABASE_SSL, false),
  secure: bool(env.COOKIE_SECURE, false),         // true, когда сайт работает по HTTPS
  trustProxy: bool(env.TRUST_PROXY, false),       // true, если перед сервером стоит nginx
  siteOrigin: (env.SITE_ORIGIN || '').replace(/\/$/, ''),
  // часовой пояс подставляется в SQL, поэтому допускаются только имена вида Asia/Barnaul
  tz: /^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/.test(env.SHOP_TZ || '') ? env.SHOP_TZ : 'Asia/Barnaul',
  operator: {
    name: env.OPERATOR_NAME || '',
    inn: env.OPERATOR_INN || '',
    ogrn: env.OPERATOR_OGRN || '',
    address: env.OPERATOR_ADDRESS || '',
    email: env.OPERATOR_EMAIL || '',
    phone: env.OPERATOR_PHONE || '+7 (929) 377-41-40',
    policyDate: env.POLICY_DATE || '',
  },
};
