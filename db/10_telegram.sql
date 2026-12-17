-- Black Boroda: Telegram-уведомления. Скрипт можно запускать повторно.
-- Номер последнего события журнала записей, о котором уже отправлено уведомление
-- (0 — бот ещё не запускался: при первом запуске старые записи не рассылаются).
INSERT INTO settings (key, value, description) VALUES
  ('telegram_last_log_id', '0', 'Служебное: последнее событие, отправленное в Telegram')
ON CONFLICT (key) DO NOTHING;
