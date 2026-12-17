'use strict';
/*
 * Показывает chat_id людей, которые написали боту.
 * 1) Каждый получатель открывает бота в Telegram и нажимает «Начать» (или пишет любое сообщение).
 * 2) Запустите: npm run telegram:chats
 * 3) Впишите показанные номера в .env (TELEGRAM_OWNER_CHATS и TELEGRAM_MASTER_CHATS).
 */
require('../src/config');
const token = process.env.TELEGRAM_BOT_TOKEN;
const API = (process.env.TELEGRAM_API_URL || 'https://api.telegram.org').replace(/\/$/, '');
if (!token) {
  console.error('Сначала впишите TELEGRAM_BOT_TOKEN в файл .env (его выдаёт @BotFather).');
  process.exit(1);
}
(async () => {
  const me = await (await fetch(`${API}/bot${token}/getMe`)).json();
  if (!me.ok) { console.error('Токен не подходит: ' + (me.description || 'ошибка')); process.exit(1); }
  console.log(`Бот: @${me.result.username}\n`);
  const r = await (await fetch(`${API}/bot${token}/getUpdates`)).json();
  const chats = new Map();
  for (const u of r.result || []) {
    const m = u.message || u.edited_message;
    if (m && m.chat) chats.set(m.chat.id, m.chat);
  }
  if (!chats.size) {
    console.log(`Пока никто не писал боту. Откройте https://t.me/${me.result.username}, нажмите «Начать» и запустите команду ещё раз.`);
    return;
  }
  console.log('chat_id        Имя');
  for (const [id, c] of chats) {
    console.log(`${String(id).padEnd(14)} ${[c.first_name, c.last_name].filter(Boolean).join(' ')}${c.username ? ' (@' + c.username + ')' : ''}`);
  }
  console.log('\nПример для .env:\nTELEGRAM_OWNER_CHATS=<chat_id Усмана>\nTELEGRAM_MASTER_CHATS=dil:<chat_id Дила>,akbar:<chat_id Акбара>');
})().catch((e) => { console.error('Не удалось связаться с Telegram: ' + e.message); process.exit(1); });
