-- =====================================================================
-- Black Boroda. Файл 02_logic.sql: функции, триггеры, бизнес-правила
-- Коды ошибок приложения: SQLSTATE класса BB (BB001 ... BB012)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Вспомогательные функции
-- ---------------------------------------------------------------------

-- Числовая настройка из таблицы settings
CREATE OR REPLACE FUNCTION setting_int(p_key TEXT) RETURNS INTEGER
LANGUAGE sql STABLE AS $$
  SELECT value::int FROM settings WHERE key = p_key
$$;

CREATE OR REPLACE FUNCTION setting_bool(p_key TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
  SELECT value::boolean FROM settings WHERE key = p_key
$$;

-- Приведение телефона к виду +7XXXXXXXXXX: «8 (901) 205-90-30» -> «+79012059030»
CREATE OR REPLACE FUNCTION normalize_phone(p_phone TEXT) RETURNS VARCHAR(20)
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  d TEXT := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
BEGIN
  IF length(d) = 11 AND left(d, 1) IN ('7', '8') THEN
    RETURN '+7' || right(d, 10);
  ELSIF length(d) = 10 THEN
    RETURN '+7' || d;
  END IF;
  RAISE EXCEPTION 'Некорректный номер телефона: %', p_phone USING ERRCODE = 'BB010';
END $$;

-- Идентификатор сотрудника, выполняющего действие (задаётся приложением:
-- SET app.staff_user_id = '2'); NULL, если действие выполняет сайт
CREATE OR REPLACE FUNCTION current_staff_id() RETURNS INTEGER
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.staff_user_id', true), '')::int
$$;

-- Часовой пояс филиала
CREATE OR REPLACE FUNCTION branch_tz(p_branch_id SMALLINT) RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT timezone FROM branches WHERE id = p_branch_id
$$;

-- ---------------------------------------------------------------------
-- Клиенты: нормализация телефона
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_clients_normalize() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.phone := normalize_phone(NEW.phone);
  NEW.full_name := btrim(regexp_replace(NEW.full_name, '\s+', ' ', 'g'));
  RETURN NEW;
END $$;

CREATE TRIGGER clients_normalize
  BEFORE INSERT OR UPDATE OF phone, full_name ON clients
  FOR EACH ROW EXECUTE FUNCTION trg_clients_normalize();

-- ---------------------------------------------------------------------
-- Записи: проверка графика мастера
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_bookings_validate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  tz TEXT := branch_tz(NEW.branch_id);
  local_date DATE := (NEW.starts_at AT TIME ZONE tz)::date;
BEGIN
  -- Архивные записи (выполненные, отменённые) не перепроверяются
  IF NEW.status NOT IN ('new', 'confirmed') THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM masters WHERE id = NEW.master_id AND is_active) THEN
    RAISE EXCEPTION 'Мастер % не работает', NEW.master_id USING ERRCODE = 'BB002';
  END IF;

  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM clients WHERE id = NEW.client_id AND is_blocked) THEN
    RAISE EXCEPTION 'Онлайн-запись для клиента заблокирована' USING ERRCODE = 'BB011';
  END IF;

  -- Запись должна целиком укладываться в смену мастера в этом филиале
  IF NOT EXISTS (
    SELECT 1 FROM work_shifts s
     WHERE s.master_id = NEW.master_id
       AND s.branch_id = NEW.branch_id
       AND s.shift_date = local_date
       AND (s.shift_date + s.start_time) AT TIME ZONE tz <= NEW.starts_at
       AND (s.shift_date + s.end_time)   AT TIME ZONE tz >= NEW.ends_at
  ) THEN
    RAISE EXCEPTION 'Время % вне смены мастера', NEW.starts_at USING ERRCODE = 'BB001';
  END IF;

  -- и не попадать на отпуск, выходной или обучение
  IF EXISTS (
    SELECT 1 FROM time_off t
     WHERE t.master_id = NEW.master_id
       AND tstzrange(t.starts_at, t.ends_at) && tstzrange(NEW.starts_at, NEW.ends_at)
  ) THEN
    RAISE EXCEPTION 'Мастер в это время отсутствует' USING ERRCODE = 'BB003';
  END IF;

  RETURN NEW;
END $$;

CREATE TRIGGER bookings_validate
  BEFORE INSERT OR UPDATE OF starts_at, ends_at, master_id, branch_id, status ON bookings
  FOR EACH ROW EXECUTE FUNCTION trg_bookings_validate();

-- ---------------------------------------------------------------------
-- Записи: допустимые переходы статусов
--   new -> confirmed | cancelled
--   confirmed -> completed | cancelled | no_show
--   completed, cancelled, no_show — конечные состояния
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_bookings_status_flow() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  IF NOT (
       (OLD.status = 'new'       AND NEW.status IN ('confirmed', 'cancelled'))
    OR (OLD.status = 'confirmed' AND NEW.status IN ('completed', 'cancelled', 'no_show'))
  ) THEN
    RAISE EXCEPTION 'Недопустимая смена статуса: % -> %', OLD.status, NEW.status USING ERRCODE = 'BB005';
  END IF;
  IF NEW.status = 'completed' AND NEW.starts_at > now() THEN
    RAISE EXCEPTION 'Нельзя завершить запись, которая ещё не началась' USING ERRCODE = 'BB005';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER bookings_status_flow
  BEFORE UPDATE OF status ON bookings
  FOR EACH ROW EXECUTE FUNCTION trg_bookings_status_flow();

-- Время последнего изменения
CREATE OR REPLACE FUNCTION trg_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER bookings_touch
  BEFORE UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION trg_touch_updated_at();

-- ---------------------------------------------------------------------
-- Записи: журнал статусов, уведомления, автоблокировка за неявки
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_bookings_after_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  c clients%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status = OLD.status THEN
    RETURN NULL;
  END IF;

  INSERT INTO booking_status_log (booking_id, old_status, new_status, changed_by)
  VALUES (NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status, current_staff_id());

  SELECT * INTO c FROM clients WHERE id = NEW.client_id;

  IF TG_OP = 'INSERT' AND NEW.status IN ('new', 'confirmed') THEN
    -- подтверждение записи и напоминание за сутки
    INSERT INTO notifications (booking_id, channel, kind, recipient)
    VALUES (NEW.id, 'sms', 'booking_created', c.phone);
    IF c.email IS NOT NULL THEN
      INSERT INTO notifications (booking_id, channel, kind, recipient)
      VALUES (NEW.id, 'email', 'booking_created', c.email);
    END IF;
    IF NEW.starts_at - interval '24 hours' > now() THEN
      INSERT INTO notifications (booking_id, channel, kind, recipient, send_at)
      VALUES (NEW.id, 'sms', 'reminder', c.phone, NEW.starts_at - interval '24 hours');
    END IF;

  ELSIF TG_OP = 'UPDATE' AND NEW.status = 'cancelled' THEN
    UPDATE notifications SET status = 'cancelled'
     WHERE booking_id = NEW.id AND status = 'queued' AND kind = 'reminder';
    INSERT INTO notifications (booking_id, channel, kind, recipient)
    VALUES (NEW.id, 'sms', 'booking_cancelled', c.phone);

  ELSIF TG_OP = 'UPDATE' AND NEW.status = 'completed' AND NEW.ends_at > now() - interval '1 day' THEN
    -- через 2 часа после визита просим оставить отзыв (для старых визитов не отправляем)
    INSERT INTO notifications (booking_id, channel, kind, recipient, send_at)
    VALUES (NEW.id, 'sms', 'review_request', c.phone, greatest(NEW.ends_at + interval '2 hours', now()));

  ELSIF TG_OP = 'UPDATE' AND NEW.status = 'no_show' THEN
    -- три неявки за 90 дней блокируют онлайн-запись
    IF (SELECT count(*) FROM bookings
         WHERE client_id = NEW.client_id AND status = 'no_show'
           AND starts_at > now() - interval '90 days') >= setting_int('no_show_block_limit') THEN
      UPDATE clients SET is_blocked = TRUE WHERE id = NEW.client_id;
    END IF;
  END IF;

  RETURN NULL;
END $$;

CREATE TRIGGER bookings_after_change
  AFTER INSERT OR UPDATE OF status ON bookings
  FOR EACH ROW EXECUTE FUNCTION trg_bookings_after_change();

-- ---------------------------------------------------------------------
-- Пересчёт длительности и стоимости записи по её услугам
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION booking_recalc(p_booking_id BIGINT) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
  dur   INTEGER;
  price INTEGER;
  pct   SMALLINT;
BEGIN
  SELECT coalesce(sum(duration_min), 0), coalesce(sum(price_rub), 0)
    INTO dur, price
    FROM booking_services WHERE booking_id = p_booking_id;
  IF dur = 0 THEN
    RETURN;   -- услуги ещё добавляются или запись удаляется
  END IF;

  SELECT p.discount_percent INTO pct
    FROM bookings b JOIN promo_codes p ON p.id = b.promo_code_id
   WHERE b.id = p_booking_id;

  UPDATE bookings
     SET ends_at      = starts_at + make_interval(mins => dur),
         price_rub    = price,
         discount_rub = round(price * coalesce(pct, 0) / 100.0)::int
   WHERE id = p_booking_id;
END $$;

CREATE OR REPLACE FUNCTION trg_booking_services_recalc() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM booking_recalc(CASE WHEN TG_OP = 'DELETE' THEN OLD.booking_id ELSE NEW.booking_id END);
  RETURN NULL;
END $$;

CREATE TRIGGER booking_services_recalc
  AFTER INSERT OR UPDATE OR DELETE ON booking_services
  FOR EACH ROW EXECUTE FUNCTION trg_booking_services_recalc();

-- ---------------------------------------------------------------------
-- Оплаты: только за состоявшийся визит и не больше суммы записи
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_payments_validate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  b bookings%ROWTYPE;
  paid INTEGER;
BEGIN
  SELECT * INTO b FROM bookings WHERE id = NEW.booking_id FOR UPDATE;
  IF b.status <> 'completed' THEN
    RAISE EXCEPTION 'Оплата возможна только за выполненную запись' USING ERRCODE = 'BB007';
  END IF;
  SELECT coalesce(sum(amount_rub), 0) INTO paid
    FROM payments WHERE booking_id = NEW.booking_id AND id IS DISTINCT FROM NEW.id;
  IF paid + NEW.amount_rub > b.total_rub THEN
    RAISE EXCEPTION 'Сумма оплат (%) превышает стоимость записи (%)', paid + NEW.amount_rub, b.total_rub
      USING ERRCODE = 'BB007';
  END IF;
  NEW.staff_user_id := coalesce(NEW.staff_user_id, current_staff_id());
  RETURN NEW;
END $$;

CREATE TRIGGER payments_validate
  BEFORE INSERT OR UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION trg_payments_validate();

-- ---------------------------------------------------------------------
-- Отзывы: привязка к визиту и фиксация модерации
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_reviews_validate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  b bookings%ROWTYPE;
BEGIN
  IF NEW.booking_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.booking_id IS DISTINCT FROM OLD.booking_id) THEN
    SELECT * INTO b FROM bookings WHERE id = NEW.booking_id;
    IF b.status IS DISTINCT FROM 'completed' OR b.master_id <> NEW.master_id THEN
      RAISE EXCEPTION 'Отзыв можно оставить только о состоявшемся визите к этому мастеру' USING ERRCODE = 'BB008';
    END IF;
    NEW.client_id := b.client_id;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.moderated_at := now();
    NEW.moderated_by := coalesce(current_staff_id(), NEW.moderated_by);
  END IF;
  IF NEW.reply_text IS NOT NULL AND NEW.replied_at IS NULL THEN
    NEW.replied_at := now();
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER reviews_validate
  BEFORE INSERT OR UPDATE ON reviews
  FOR EACH ROW EXECUTE FUNCTION trg_reviews_validate();

-- ---------------------------------------------------------------------
-- Длительность и цена услуги у конкретного мастера
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION master_service_terms(p_master_id INTEGER, p_service_id INTEGER,
                                                OUT price_rub INTEGER, OUT duration_min INTEGER)
LANGUAGE sql STABLE AS $$
  SELECT coalesce(ms.price_rub, s.base_price_rub), coalesce(ms.duration_min, s.duration_min)
    FROM master_services ms
    JOIN services s ON s.id = ms.service_id
   WHERE ms.master_id = p_master_id AND ms.service_id = p_service_id AND s.is_active
$$;

-- ---------------------------------------------------------------------
-- Свободное время мастера на дату для набора услуг
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION get_free_slots(p_master_id INTEGER, p_date DATE, p_service_ids INTEGER[])
RETURNS TABLE (slot_start TIMESTAMPTZ, slot_label TEXT, branch_id SMALLINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  sh    work_shifts%ROWTYPE;
  tz    TEXT;
  dur   INTEGER;
  step  INTEGER := setting_int('step_min');
  lead  INTEGER := setting_int('lead_min');
BEGIN
  SELECT * INTO sh FROM work_shifts WHERE master_id = p_master_id AND shift_date = p_date;
  IF NOT FOUND THEN
    RETURN;                                   -- у мастера выходной
  END IF;
  tz := branch_tz(sh.branch_id);

  SELECT sum((master_service_terms(p_master_id, sid)).duration_min) INTO dur
    FROM unnest(p_service_ids) AS sid;
  IF dur IS NULL THEN
    RETURN;                                   -- мастер не выполняет какую-то из услуг
  END IF;

  RETURN QUERY
  SELECT g, to_char(g AT TIME ZONE tz, 'HH24:MI'), sh.branch_id
    FROM generate_series((p_date + sh.start_time) AT TIME ZONE tz,
                         (p_date + sh.end_time) AT TIME ZONE tz - make_interval(mins => dur),
                         make_interval(mins => step)) AS g
   WHERE g >= now() + make_interval(mins => lead)
     AND NOT EXISTS (SELECT 1 FROM bookings b
                      WHERE b.master_id = p_master_id
                        AND b.status IN ('new', 'confirmed', 'completed')
                        AND tstzrange(b.starts_at, b.ends_at) && tstzrange(g, g + make_interval(mins => dur)))
     AND NOT EXISTS (SELECT 1 FROM time_off t
                      WHERE t.master_id = p_master_id
                        AND tstzrange(t.starts_at, t.ends_at) && tstzrange(g, g + make_interval(mins => dur)))
   ORDER BY g;
END $$;

-- ---------------------------------------------------------------------
-- Создание записи (основная функция для сайта и администратора)
-- ---------------------------------------------------------------------
-- Актуальная версия этой функции — в 11_booking_client_name.sql (там же хранится имя клиента в записи).
CREATE OR REPLACE FUNCTION create_booking(
  p_client_name  TEXT,
  p_phone        TEXT,
  p_master_id    INTEGER,
  p_date         DATE,
  p_time         TIME,
  p_service_ids  INTEGER[],
  p_comment      TEXT    DEFAULT '',
  p_email        TEXT    DEFAULT NULL,
  p_promo        TEXT    DEFAULT NULL,
  p_source       booking_source DEFAULT 'site'
) RETURNS BIGINT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  sh         work_shifts%ROWTYPE;
  tz         TEXT;
  v_start    TIMESTAMPTZ;
  v_dur      INTEGER := 0;
  v_client   INTEGER;
  v_promo    promo_codes%ROWTYPE;
  v_booking  BIGINT;
  v_local_today DATE;
  r          RECORD;
BEGIN
  IF p_service_ids IS NULL OR cardinality(p_service_ids) = 0 THEN
    RAISE EXCEPTION 'Не выбрана ни одна услуга' USING ERRCODE = 'BB004';
  END IF;
  IF cardinality(p_service_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_service_ids) x) THEN
    RAISE EXCEPTION 'Услуга указана дважды' USING ERRCODE = 'BB004';
  END IF;

  -- Ограничение по дате для сайта проверяем до поиска смены
  IF p_source = 'site' THEN
    SELECT (now() AT TIME ZONE b.timezone)::date INTO v_local_today
      FROM masters m JOIN branches b ON b.id = m.branch_id WHERE m.id = p_master_id;
    IF p_date > v_local_today + setting_int('days_ahead') THEN
      RAISE EXCEPTION 'Запись доступна не более чем на % дней вперёд', setting_int('days_ahead') USING ERRCODE = 'BB006';
    END IF;
  END IF;

  -- Филиал определяется сменой мастера в этот день
  SELECT * INTO sh FROM work_shifts WHERE master_id = p_master_id AND shift_date = p_date;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'У мастера нет смены %', p_date USING ERRCODE = 'BB001';
  END IF;
  tz := branch_tz(sh.branch_id);
  v_start := (p_date + p_time) AT TIME ZONE tz;

  -- Остальные ограничения онлайн-записи (действуют только для сайта)
  IF p_source = 'site' THEN
    IF v_start < now() + make_interval(mins => setting_int('lead_min')) THEN
      RAISE EXCEPTION 'Слишком позднее время для онлайн-записи' USING ERRCODE = 'BB006';
    END IF;
    IF (extract(hour FROM p_time) * 60 + extract(minute FROM p_time))::int % setting_int('step_min') <> 0 THEN
      RAISE EXCEPTION 'Время должно быть кратно % минутам', setting_int('step_min') USING ERRCODE = 'BB006';
    END IF;
  END IF;

  -- Все услуги должен выполнять выбранный мастер
  FOR r IN SELECT sid, (master_service_terms(p_master_id, sid)).* FROM unnest(p_service_ids) AS sid LOOP
    IF r.duration_min IS NULL THEN
      RAISE EXCEPTION 'Мастер не выполняет услугу %', r.sid USING ERRCODE = 'BB004';
    END IF;
    v_dur := v_dur + r.duration_min;
  END LOOP;

  -- Клиент: ищем по телефону, иначе создаём
  INSERT INTO clients (full_name, phone, email, pd_consent_at)
  VALUES (p_client_name, p_phone, nullif(btrim(p_email), ''), now())
  ON CONFLICT (phone) DO UPDATE
     SET email = coalesce(clients.email, EXCLUDED.email)
  RETURNING id INTO v_client;

  -- Промокод: проверяем срок и лимит, сразу резервируем использование
  IF nullif(btrim(p_promo), '') IS NOT NULL THEN
    UPDATE promo_codes
       SET used_count = used_count + 1
     WHERE code = btrim(p_promo)::citext AND is_active
       AND p_date BETWEEN valid_from AND valid_to
       AND (max_uses IS NULL OR used_count < max_uses)
    RETURNING * INTO v_promo;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Промокод недействителен' USING ERRCODE = 'BB009';
    END IF;
  END IF;

  INSERT INTO bookings (client_id, master_id, branch_id, starts_at, ends_at, source, promo_code_id, comment)
  VALUES (v_client, p_master_id, sh.branch_id, v_start, v_start + make_interval(mins => v_dur),
          p_source, v_promo.id, left(coalesce(p_comment, ''), 500))
  RETURNING id INTO v_booking;

  INSERT INTO booking_services (booking_id, service_id, price_rub, duration_min, position)
  SELECT v_booking, t.sid, (master_service_terms(p_master_id, t.sid)).price_rub,
         (master_service_terms(p_master_id, t.sid)).duration_min, t.ord
    FROM unnest(p_service_ids) WITH ORDINALITY AS t(sid, ord);

  RETURN v_booking;
EXCEPTION
  WHEN exclusion_violation THEN
    RAISE EXCEPTION 'Это время у мастера уже занято' USING ERRCODE = 'BB012';
END $$;

-- ---------------------------------------------------------------------
-- Отмена записи клиентом или администратором
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cancel_booking(p_booking_id BIGINT, p_reason TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE bookings
     SET status = 'cancelled', cancel_reason = coalesce(nullif(btrim(p_reason), ''), 'не указана')
   WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Запись % не найдена', p_booking_id USING ERRCODE = 'BB005';
  END IF;
  -- промокод возвращается в оборот
  UPDATE promo_codes p SET used_count = used_count - 1
    FROM bookings b
   WHERE b.id = p_booking_id AND p.id = b.promo_code_id AND p.used_count > 0;
END $$;

-- ---------------------------------------------------------------------
-- Отзыв с сайта: статус зависит от настройки премодерации
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION submit_review(p_master_id INTEGER, p_author TEXT, p_rating SMALLINT,
                                         p_body TEXT, p_booking_id BIGINT DEFAULT NULL)
RETURNS review_status
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  st review_status := CASE WHEN setting_bool('reviews_premoderation') THEN 'pending' ELSE 'published' END;
BEGIN
  INSERT INTO reviews (master_id, booking_id, author_name, rating, body, status)
  VALUES (p_master_id, p_booking_id, btrim(p_author), p_rating, btrim(p_body), st);
  RETURN st;
END $$;

-- ---------------------------------------------------------------------
-- Проверка пароля сотрудника
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION staff_login(p_login TEXT, p_password TEXT)
RETURNS TABLE (staff_id INTEGER, role staff_role, master_id INTEGER, branch_id SMALLINT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN QUERY
  UPDATE staff_users u SET last_login_at = now()
   WHERE u.login = p_login AND u.is_active AND u.password_hash = crypt(p_password, u.password_hash)
  RETURNING u.id, u.role, u.master_id, u.branch_id;
END $$;
