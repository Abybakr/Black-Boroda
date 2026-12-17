-- =====================================================================
-- Black Boroda: исправления безопасности (ноябрь 2026).
-- Скрипт можно запускать повторно: он ничего не ломает и не удаляет.
-- Выполняется автоматически командой npm run db:init.
-- =====================================================================

-- 1. Не больше N будущих записей на один номер телефона с сайта
INSERT INTO settings (key, value, description) VALUES
  ('site_max_active_per_phone', '3', 'Сколько будущих записей можно сделать с сайта на один номер')
ON CONFLICT (key) DO NOTHING;

-- Сайту (роль bb_site) нельзя читать таблицы клиентов и записей, поэтому
-- число записей на номер он узнаёт через эту функцию: она возвращает только число.
CREATE OR REPLACE FUNCTION site_active_bookings(p_phone TEXT) RETURNS INTEGER
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int
    FROM bookings b JOIN clients c ON c.id = b.client_id
   WHERE c.phone = normalize_phone(p_phone)
     AND b.status IN ('new', 'confirmed')
     AND b.ends_at > now();
$$;
REVOKE ALL ON FUNCTION site_active_bookings(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_active_bookings(TEXT) TO bb_site;

-- 2. Блокировка учётной записи — только при массовом переборе (20 ошибок).
--    Обычную защиту даёт сервер: 5 ошибок для пары «логин + IP» за 15 минут.
--    Так посторонний не сможет запереть владельцу вход пятью неверными паролями.
UPDATE settings SET value = '20' WHERE key = 'login_max_failures' AND value::int < 20;
