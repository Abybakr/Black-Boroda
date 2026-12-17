-- =====================================================================
-- Black Boroda. Файл 05_site.sql: объекты для работы сайта и панели
-- администратора — недельный график мастеров, сессии сотрудников,
-- защита входа от подбора пароля, удаление данных клиента по запросу.
-- Выполняется суперпользователем после 01–04.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Недельный шаблон графика: по нему автоматически создаются смены
-- ---------------------------------------------------------------------
CREATE TABLE master_schedule (
  master_id   INTEGER  NOT NULL REFERENCES masters(id) ON DELETE CASCADE,
  weekday     SMALLINT NOT NULL CHECK (weekday BETWEEN 1 AND 7),   -- 1 = понедельник
  branch_id   SMALLINT NOT NULL REFERENCES branches(id),
  start_time  TIME     NOT NULL,
  end_time    TIME     NOT NULL,
  PRIMARY KEY (master_id, weekday),
  CHECK (end_time > start_time)
);

-- Создаёт смены по шаблону на период. Уже существующие смены (в том числе
-- изменённые администратором вручную) не перезаписываются.
CREATE OR REPLACE FUNCTION fill_shifts(p_from DATE, p_to DATE) RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  n INTEGER;
BEGIN
  INSERT INTO work_shifts (master_id, branch_id, shift_date, start_time, end_time)
  SELECT s.master_id, s.branch_id, d::date, s.start_time, s.end_time
    FROM generate_series(p_from, p_to, interval '1 day') AS d
    JOIN master_schedule s ON s.weekday = extract(isodow FROM d)
    JOIN masters m ON m.id = s.master_id AND m.is_active
  ON CONFLICT (master_id, shift_date) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ---------------------------------------------------------------------
-- Учётные записи сотрудников: защита от подбора пароля
-- ---------------------------------------------------------------------
ALTER TABLE staff_users
  ADD COLUMN failed_logins        SMALLINT    NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  ADD COLUMN locked_until         TIMESTAMPTZ,
  ADD COLUMN password_changed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN must_change_password BOOLEAN     NOT NULL DEFAULT FALSE,
  ADD COLUMN display_name         VARCHAR(60);

INSERT INTO settings (key, value, description) VALUES
  ('login_max_failures', '5',   'Неудачных попыток входа до временной блокировки'),
  ('login_lock_min',     '15',  'На сколько минут блокируется вход'),
  ('session_idle_min',   '30',  'Сессия сотрудника закрывается после N минут бездействия'),
  ('session_max_hours',  '12',  'Максимальная длительность сессии, часов'),
  ('password_min_len',   '10',  'Минимальная длина пароля сотрудника')
ON CONFLICT (key) DO NOTHING;

-- Журнал входов в панель администратора
CREATE TABLE staff_login_log (
  id         BIGSERIAL   PRIMARY KEY,
  login      CITEXT      NOT NULL,
  staff_id   INTEGER     REFERENCES staff_users(id) ON DELETE SET NULL,
  success    BOOLEAN     NOT NULL,
  reason     VARCHAR(20) NOT NULL,          -- ok, bad_password, unknown, locked, inactive
  ip         INET,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX staff_login_log_idx ON staff_login_log (created_at DESC);

-- Сессии: в базе хранится только SHA-256 от токена, сам токен живёт в cookie
CREATE TABLE staff_sessions (
  id           BIGSERIAL    PRIMARY KEY,
  token_hash   BYTEA        NOT NULL UNIQUE,
  staff_id     INTEGER      NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ  NOT NULL,
  ip           INET,
  user_agent   VARCHAR(300) NOT NULL DEFAULT ''
);
CREATE INDEX staff_sessions_staff_idx ON staff_sessions (staff_id);

-- Вход: возвращает статус ok / bad / locked и данные сотрудника.
-- Ошибка не выбрасывается, чтобы счётчик неудачных попыток сохранился.
DROP FUNCTION IF EXISTS staff_login(TEXT, TEXT);
CREATE OR REPLACE FUNCTION staff_login(p_login TEXT, p_password TEXT, p_ip INET DEFAULT NULL)
RETURNS TABLE (status TEXT, staff_id INTEGER, role staff_role, master_id INTEGER, branch_id SMALLINT,
               must_change BOOLEAN, locked_until TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  u staff_users%ROWTYPE;
BEGIN
  SELECT * INTO u FROM staff_users s WHERE s.login = p_login::citext;

  IF NOT FOUND THEN
    PERFORM crypt(coalesce(p_password, ''), gen_salt('bf'));   -- одинаковое время ответа
    INSERT INTO staff_login_log (login, success, reason, ip) VALUES (left(coalesce(p_login, ''), 64), FALSE, 'unknown', p_ip);
    RETURN QUERY SELECT 'bad'::text, NULL::int, NULL::staff_role, NULL::int, NULL::smallint, FALSE, NULL::timestamptz;
    RETURN;
  END IF;

  IF NOT u.is_active THEN
    INSERT INTO staff_login_log (login, staff_id, success, reason, ip) VALUES (u.login, u.id, FALSE, 'inactive', p_ip);
    RETURN QUERY SELECT 'bad'::text, NULL::int, NULL::staff_role, NULL::int, NULL::smallint, FALSE, NULL::timestamptz;
    RETURN;
  END IF;

  IF u.locked_until IS NOT NULL AND u.locked_until > now() THEN
    INSERT INTO staff_login_log (login, staff_id, success, reason, ip) VALUES (u.login, u.id, FALSE, 'locked', p_ip);
    RETURN QUERY SELECT 'locked'::text, NULL::int, NULL::staff_role, NULL::int, NULL::smallint, FALSE, u.locked_until;
    RETURN;
  END IF;

  IF u.password_hash = crypt(coalesce(p_password, ''), u.password_hash) THEN
    UPDATE staff_users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = u.id;
    INSERT INTO staff_login_log (login, staff_id, success, reason, ip) VALUES (u.login, u.id, TRUE, 'ok', p_ip);
    RETURN QUERY SELECT 'ok'::text, u.id, u.role, u.master_id, u.branch_id, u.must_change_password, NULL::timestamptz;
    RETURN;
  END IF;

  IF u.failed_logins + 1 >= setting_int('login_max_failures') THEN
    UPDATE staff_users
       SET failed_logins = 0, locked_until = now() + make_interval(mins => setting_int('login_lock_min'))
     WHERE id = u.id;
  ELSE
    UPDATE staff_users SET failed_logins = failed_logins + 1 WHERE id = u.id;
  END IF;
  INSERT INTO staff_login_log (login, staff_id, success, reason, ip) VALUES (u.login, u.id, FALSE, 'bad_password', p_ip);
  RETURN QUERY SELECT 'bad'::text, NULL::int, NULL::staff_role, NULL::int, NULL::smallint, FALSE, NULL::timestamptz;
END $$;

-- Создание сессии после успешного входа
CREATE OR REPLACE FUNCTION session_create(p_staff_id INTEGER, p_token_hash BYTEA, p_ip INET, p_user_agent TEXT)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM staff_sessions WHERE expires_at < now() OR last_seen_at < now() - make_interval(mins => setting_int('session_idle_min'));
  INSERT INTO staff_sessions (token_hash, staff_id, expires_at, ip, user_agent)
  VALUES (p_token_hash, p_staff_id, now() + make_interval(hours => setting_int('session_max_hours')), p_ip,
          left(coalesce(p_user_agent, ''), 300));
$$;

-- Проверка сессии: продлевает её и возвращает сотрудника; пусто, если сессия истекла
CREATE OR REPLACE FUNCTION session_check(p_token_hash BYTEA)
RETURNS TABLE (staff_id INTEGER, login CITEXT, display_name VARCHAR, role staff_role, master_id INTEGER,
               branch_id SMALLINT, must_change BOOLEAN)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH s AS (
    UPDATE staff_sessions ss SET last_seen_at = now()
     WHERE ss.token_hash = p_token_hash
       AND ss.expires_at > now()
       AND ss.last_seen_at > now() - make_interval(mins => setting_int('session_idle_min'))
    RETURNING ss.staff_id
  )
  SELECT u.id, u.login, coalesce(u.display_name, u.login::varchar), u.role, u.master_id, u.branch_id, u.must_change_password
    FROM s JOIN staff_users u ON u.id = s.staff_id
   WHERE u.is_active;
$$;

CREATE OR REPLACE FUNCTION session_delete(p_token_hash BYTEA) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM staff_sessions WHERE token_hash = p_token_hash;
$$;

-- Смена пароля самим сотрудником: нужен текущий пароль; все прочие сессии закрываются
CREATE OR REPLACE FUNCTION staff_change_password(p_staff_id INTEGER, p_old TEXT, p_new TEXT, p_keep_session BYTEA)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF length(coalesce(p_new, '')) < setting_int('password_min_len')
     OR p_new !~ '[A-Za-zА-Яа-яЁё]' OR p_new !~ '[0-9]' THEN
    RAISE EXCEPTION 'Пароль должен быть не короче % символов и содержать буквы и цифры', setting_int('password_min_len')
      USING ERRCODE = 'BB014';
  END IF;
  UPDATE staff_users
     SET password_hash = crypt(p_new, gen_salt('bf', 10)), password_changed_at = now(), must_change_password = FALSE
   WHERE id = p_staff_id AND password_hash = crypt(coalesce(p_old, ''), password_hash);
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  DELETE FROM staff_sessions WHERE staff_id = p_staff_id AND token_hash <> p_keep_session;
  RETURN TRUE;
END $$;

-- Установка пароля владельцем БД (используется скриптом создания администратора)
CREATE OR REPLACE FUNCTION staff_set_password(p_login TEXT, p_new TEXT, p_must_change BOOLEAN DEFAULT FALSE)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF length(coalesce(p_new, '')) < setting_int('password_min_len') THEN
    RAISE EXCEPTION 'Пароль должен быть не короче % символов', setting_int('password_min_len') USING ERRCODE = 'BB014';
  END IF;
  UPDATE staff_users
     SET password_hash = crypt(p_new, gen_salt('bf', 10)), password_changed_at = now(),
         must_change_password = p_must_change, failed_logins = 0, locked_until = NULL
   WHERE login = p_login::citext;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Сотрудник % не найден', p_login USING ERRCODE = 'BB005';
  END IF;
  DELETE FROM staff_sessions s USING staff_users u WHERE u.login = p_login::citext AND s.staff_id = u.id;
END $$;

-- ---------------------------------------------------------------------
-- Удаление персональных данных клиента по его запросу (ст. 21 152-ФЗ).
-- История визитов и оплат сохраняется для учёта, но без привязки к человеку.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION anonymize_client(p_client_id INTEGER) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM bookings WHERE client_id = p_client_id AND status IN ('new', 'confirmed') AND ends_at > now()) THEN
    RAISE EXCEPTION 'У клиента есть предстоящие записи: сначала отмените их' USING ERRCODE = 'BB015';
  END IF;
  UPDATE clients
     SET full_name = 'Данные удалены', phone = '+7' || lpad(id::text, 10, '0'), email = NULL, birth_date = NULL,
         notes = '', marketing_opt_in = FALSE
   WHERE id = p_client_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Клиент % не найден', p_client_id USING ERRCODE = 'BB005';
  END IF;
  UPDATE reviews SET client_id = NULL WHERE client_id = p_client_id;
  UPDATE notifications SET recipient = '—', status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END
   WHERE booking_id IN (SELECT id FROM bookings WHERE client_id = p_client_id);
  UPDATE bookings SET comment = '' WHERE client_id = p_client_id;
END $$;

-- ---------------------------------------------------------------------
-- Сроки хранения из Политики обработки персональных данных:
--  * клиенты без визитов более 3 лет обезличиваются;
--  * журнал входов сотрудников хранится 1 год, истёкшие сессии удаляются.
-- Сервер вызывает функцию при запуске и каждые 6 часов.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION purge_old_data() RETURNS TABLE (clients_anonymized INTEGER, log_rows_deleted INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c INTEGER := 0;
  l INTEGER;
  r RECORD;
BEGIN
  FOR r IN
    SELECT cl.id FROM clients cl
     WHERE cl.full_name <> 'Данные удалены'
       AND cl.created_at < now() - interval '3 years'
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.client_id = cl.id AND b.ends_at > now() - interval '3 years')
  LOOP
    PERFORM anonymize_client(r.id);
    c := c + 1;
  END LOOP;
  DELETE FROM staff_login_log WHERE created_at < now() - interval '1 year';
  GET DIAGNOSTICS l = ROW_COUNT;
  DELETE FROM staff_sessions WHERE expires_at < now();
  RETURN QUERY SELECT c, l;
END $$;

-- Время по Барнаулу для подписи «последний вход» и т. п.
CREATE OR REPLACE VIEW v_staff_list AS
SELECT u.id, u.login, coalesce(u.display_name, u.login::varchar) AS display_name, u.role, m.display_name AS master,
       b.address AS branch, u.is_active, u.last_login_at, u.locked_until, u.must_change_password
  FROM staff_users u
  LEFT JOIN masters  m ON m.id = u.master_id
  LEFT JOIN branches b ON b.id = u.branch_id
 ORDER BY u.id;

-- ---------------------------------------------------------------------
-- Сводка по записи для страницы «Запись принята». Отвечает, только если
-- телефон совпадает с телефоном клиента, чтобы по номеру записи нельзя было
-- узнать чужие данные.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION site_booking_summary(p_booking_id BIGINT, p_phone TEXT)
RETURNS TABLE (id BIGINT, visit_date TEXT, start_time TEXT, end_time TEXT, master TEXT, branch TEXT,
               services TEXT, price_rub INTEGER, discount_rub INTEGER, total_rub INTEGER)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b.id,
         to_char(b.starts_at AT TIME ZONE br.timezone, 'DD.MM.YYYY'),
         to_char(b.starts_at AT TIME ZONE br.timezone, 'HH24:MI'),
         to_char(b.ends_at   AT TIME ZONE br.timezone, 'HH24:MI'),
         m.display_name::text, br.address::text,
         (SELECT string_agg(s.name, ' + ' ORDER BY bs.position) FROM booking_services bs
            JOIN services s ON s.id = bs.service_id WHERE bs.booking_id = b.id),
         b.price_rub, b.discount_rub, b.total_rub
    FROM bookings b
    JOIN clients  c  ON c.id = b.client_id
    JOIN masters  m  ON m.id = b.master_id
    JOIN branches br ON br.id = b.branch_id
   WHERE b.id = p_booking_id AND c.phone = normalize_phone(p_phone);
$$;

-- ---------------------------------------------------------------------
-- Права
-- ---------------------------------------------------------------------
-- Настройки записи читаются через функции, прямой доступ к таблице settings не нужен
ALTER FUNCTION setting_int(TEXT) SECURITY DEFINER SET search_path = public;
ALTER FUNCTION setting_bool(TEXT) SECURITY DEFINER SET search_path = public;
-- Журнал статусов и уведомления пишет только триггер: у сотрудников прямого права на это нет
ALTER FUNCTION trg_bookings_after_change() SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION fill_shifts(DATE, DATE), staff_login(TEXT, TEXT, INET),
       session_create(INTEGER, BYTEA, INET, TEXT), session_check(BYTEA), session_delete(BYTEA),
       staff_change_password(INTEGER, TEXT, TEXT, BYTEA), staff_set_password(TEXT, TEXT, BOOLEAN),
       anonymize_client(INTEGER), purge_old_data() FROM PUBLIC;

GRANT SELECT ON master_schedule TO bb_site, bb_admin, bb_master;
-- сайту видны смены (дата, филиал, часы), но не причины отсутствия мастеров
GRANT SELECT ON work_shifts TO bb_site;
REVOKE EXECUTE ON FUNCTION site_booking_summary(BIGINT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_booking_summary(BIGINT, TEXT), normalize_phone(TEXT) TO bb_site;
GRANT INSERT, UPDATE, DELETE ON master_schedule TO bb_admin;
GRANT DELETE ON master_services TO bb_admin;
GRANT SELECT ON staff_login_log, v_staff_list TO bb_admin;
GRANT EXECUTE ON FUNCTION fill_shifts(DATE, DATE), staff_login(TEXT, TEXT, INET),
      session_create(INTEGER, BYTEA, INET, TEXT), session_check(BYTEA), session_delete(BYTEA),
      staff_change_password(INTEGER, TEXT, TEXT, BYTEA), anonymize_client(INTEGER), purge_old_data()
      TO bb_admin;
-- хеши паролей не нужны никому, кроме функций входа
REVOKE SELECT ON staff_users FROM bb_admin;
GRANT SELECT (id, login, display_name, role, master_id, branch_id, is_active, last_login_at, created_at,
              locked_until, must_change_password) ON staff_users TO bb_admin;
REVOKE SELECT ON staff_sessions FROM bb_admin;

-- Мастеру в панели нужны его карточка, филиалы и шаблон графика
GRANT SELECT ON masters, branches, positions, master_services, service_categories TO bb_master;

-- Сервер подключается учётной записью boroda_admin и для входа мастера
-- переключается на роль bb_master (SET LOCAL ROLE), чтобы сработала RLS
GRANT bb_master TO boroda_admin;
