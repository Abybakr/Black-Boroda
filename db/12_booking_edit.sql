-- =====================================================================
-- Black Boroda — 12. Изменение записи из админки
--
-- Можно поменять клиента (имя, телефон), мастера, дату, время, услуги и комментарий
-- у записи со статусом «Новая» или «Подтверждена». Все проверки те же, что при
-- создании: смена мастера, отпуск, пересечение с другими записями (ограничение
-- bookings_no_overlap), мастер выполняет все выбранные услуги.
--
-- Скрипт безопасен для повторного запуска: его выполняет scripts/init-db.js.
-- =====================================================================

-- Свободное время для переноса: как get_free_slots, но время самой переносимой
-- записи считается свободным (иначе её нельзя было бы оставить на месте
-- или сдвинуть на полчаса).
CREATE OR REPLACE FUNCTION get_free_slots_for_edit(p_booking_id BIGINT, p_master_id INTEGER,
                                                   p_date DATE, p_service_ids INTEGER[])
RETURNS TABLE (slot_start TIMESTAMPTZ, slot_label TEXT, branch_id SMALLINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  sh    work_shifts%ROWTYPE;
  tz    TEXT;
  dur   INTEGER;
  step  INTEGER := setting_int('step_min');
BEGIN
  SELECT * INTO sh FROM work_shifts WHERE master_id = p_master_id AND shift_date = p_date;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  tz := branch_tz(sh.branch_id);

  SELECT sum((master_service_terms(p_master_id, sid)).duration_min) INTO dur
    FROM unnest(p_service_ids) AS sid;
  IF dur IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT g, to_char(g AT TIME ZONE tz, 'HH24:MI'), sh.branch_id
    FROM generate_series((p_date + sh.start_time) AT TIME ZONE tz,
                         (p_date + sh.end_time) AT TIME ZONE tz - make_interval(mins => dur),
                         make_interval(mins => step)) AS g
   WHERE g >= now() - make_interval(mins => step)   -- текущий слот ещё можно оставить
     AND NOT EXISTS (SELECT 1 FROM bookings b
                      WHERE b.master_id = p_master_id
                        AND b.id <> p_booking_id
                        AND b.status IN ('new', 'confirmed', 'completed')
                        AND tstzrange(b.starts_at, b.ends_at) && tstzrange(g, g + make_interval(mins => dur)))
     AND NOT EXISTS (SELECT 1 FROM time_off t
                      WHERE t.master_id = p_master_id
                        AND tstzrange(t.starts_at, t.ends_at) && tstzrange(g, g + make_interval(mins => dur)))
   ORDER BY g;
END $$;

CREATE OR REPLACE FUNCTION update_booking(
  p_booking_id   BIGINT,
  p_client_name  TEXT,
  p_phone        TEXT,
  p_master_id    INTEGER,
  p_date         DATE,
  p_time         TIME,
  p_service_ids  INTEGER[],
  p_comment      TEXT
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  bk        bookings%ROWTYPE;
  sh        work_shifts%ROWTYPE;
  v_start   TIMESTAMPTZ;
  v_dur     INTEGER := 0;
  v_client  INTEGER;
  r         RECORD;
BEGIN
  SELECT * INTO bk FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Запись не найдена' USING ERRCODE = 'BB013';
  END IF;
  IF bk.status NOT IN ('new', 'confirmed') THEN
    RAISE EXCEPTION 'Изменять можно только новые и подтверждённые записи' USING ERRCODE = 'BB005';
  END IF;
  IF p_service_ids IS NULL OR cardinality(p_service_ids) = 0 THEN
    RAISE EXCEPTION 'Не выбрана ни одна услуга' USING ERRCODE = 'BB004';
  END IF;
  IF cardinality(p_service_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_service_ids) x) THEN
    RAISE EXCEPTION 'Услуга указана дважды' USING ERRCODE = 'BB004';
  END IF;

  SELECT * INTO sh FROM work_shifts WHERE master_id = p_master_id AND shift_date = p_date;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'У мастера нет смены %', p_date USING ERRCODE = 'BB001';
  END IF;
  v_start := (p_date + p_time) AT TIME ZONE branch_tz(sh.branch_id);

  FOR r IN SELECT sid, (master_service_terms(p_master_id, sid)).* FROM unnest(p_service_ids) AS sid LOOP
    IF r.duration_min IS NULL THEN
      RAISE EXCEPTION 'Мастер не выполняет услугу %', r.sid USING ERRCODE = 'BB004';
    END IF;
    v_dur := v_dur + r.duration_min;
  END LOOP;

  -- Клиент: по телефону (как при создании записи) или общая карточка «без телефона»
  IF nullif(btrim(coalesce(p_phone, '')), '') IS NULL THEN
    INSERT INTO clients (full_name, phone, pd_consent_at)
    VALUES ('Клиенты без телефона', '+70000000000', now())
    ON CONFLICT (phone) DO NOTHING;
    SELECT id INTO v_client FROM clients WHERE phone = '+70000000000';
  ELSE
    INSERT INTO clients (full_name, phone, pd_consent_at)
    VALUES (p_client_name, p_phone, now())
    ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone   -- ничего не меняем, нужен только id
    RETURNING id INTO v_client;
  END IF;

  -- Сначала время и мастер (триггер проверит смену и отпуск, ограничение — пересечения),
  -- затем состав услуг: по ним триггер пересчитает стоимость и окончание
  UPDATE bookings
     SET client_id   = v_client,
         client_name = left(btrim(p_client_name), 100),
         master_id   = p_master_id,
         branch_id   = sh.branch_id,
         starts_at   = v_start,
         ends_at     = v_start + make_interval(mins => v_dur),
         comment     = left(coalesce(p_comment, ''), 500)
   WHERE id = p_booking_id;

  DELETE FROM booking_services WHERE booking_id = p_booking_id;
  INSERT INTO booking_services (booking_id, service_id, price_rub, duration_min, position)
  SELECT p_booking_id, t.sid, (master_service_terms(p_master_id, t.sid)).price_rub,
         (master_service_terms(p_master_id, t.sid)).duration_min, t.ord
    FROM unnest(p_service_ids) WITH ORDINALITY AS t(sid, ord);
EXCEPTION
  WHEN exclusion_violation THEN
    RAISE EXCEPTION 'Это время у мастера уже занято' USING ERRCODE = 'BB012';
END $$;

REVOKE ALL ON FUNCTION update_booking(BIGINT, TEXT, TEXT, INTEGER, DATE, TIME, INTEGER[], TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION get_free_slots_for_edit(BIGINT, INTEGER, DATE, INTEGER[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION update_booking(BIGINT, TEXT, TEXT, INTEGER, DATE, TIME, INTEGER[], TEXT) TO bb_admin;
GRANT EXECUTE ON FUNCTION get_free_slots_for_edit(BIGINT, INTEGER, DATE, INTEGER[]) TO bb_admin;
