-- =====================================================================
-- Black Boroda — 11. Имя клиента в каждой записи
--
-- Клиент определяется по номеру телефона. Раньше имя показывалось из карточки
-- клиента, поэтому если по одному номеру записывали разных людей (папа записывает
-- сына, администратор вводит один и тот же номер), все записи показывались под
-- первым именем. Теперь имя, введённое при записи, хранится в самой записи.
--
-- Телефон при записи через админку необязателен: такие записи привязываются к общей
-- карточке «Клиенты без телефона» (служебный номер +70000000000), а имя хранится в записи.
--
-- Скрипт безопасен для повторного запуска: его выполняет scripts/init-db.js
-- (и на новой, и на уже работающей базе). Функция create_booking ниже —
-- актуальная версия, она заменяет одноимённую из 02_logic.sql.
-- =====================================================================

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS client_name TEXT;

-- Для старых записей берём имя из карточки клиента
UPDATE bookings b SET client_name = c.full_name
  FROM clients c
 WHERE c.id = b.client_id AND b.client_name IS NULL;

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

  -- Клиент: ищем по телефону, иначе создаём. Имя в карточке клиента не перезаписывается
  -- (иначе любой, кто знает чужой телефон, мог бы переименовать клиента), а имя из этой
  -- записи сохраняется в самой записи — bookings.client_name.
  IF nullif(btrim(coalesce(p_phone, '')), '') IS NULL THEN
    -- Без телефона можно записать только через админку (с сайта телефон обязателен)
    IF p_source = 'site' THEN
      RAISE EXCEPTION 'Не указан номер телефона' USING ERRCODE = 'BB010';
    END IF;
    INSERT INTO clients (full_name, phone, pd_consent_at)
    VALUES ('Клиенты без телефона', '+70000000000', now())
    ON CONFLICT (phone) DO NOTHING;
    SELECT id INTO v_client FROM clients WHERE phone = '+70000000000';
  ELSE
    INSERT INTO clients (full_name, phone, email, pd_consent_at)
    VALUES (p_client_name, p_phone, nullif(btrim(p_email), ''), now())
    ON CONFLICT (phone) DO UPDATE
       SET email = coalesce(clients.email, EXCLUDED.email)
    RETURNING id INTO v_client;
  END IF;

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

  INSERT INTO bookings (client_id, client_name, master_id, branch_id, starts_at, ends_at, source, promo_code_id, comment)
  VALUES (v_client, left(btrim(p_client_name), 100), p_master_id, sh.branch_id, v_start, v_start + make_interval(mins => v_dur),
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
