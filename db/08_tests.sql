-- =====================================================================
-- Black Boroda. Файл 08_tests.sql: проверка ограничений, триггеров,
-- функций и прав доступа. Выполняется в транзакции с откатом:
-- после запуска данные в БД не меняются.
--   psql -d black_boroda -f 08_tests.sql
-- =====================================================================
BEGIN;

CREATE TEMP TABLE test_results (
  no        INTEGER PRIMARY KEY,
  name      TEXT,
  expected  TEXT,
  got       TEXT,
  passed    BOOLEAN
);

-- Выполняет запрос p_sql (при необходимости от имени роли p_role) и сравнивает
-- результат с ожидаемым: 'OK' или код ошибки SQLSTATE (например, BB012)
CREATE FUNCTION pg_temp.t(p_no INTEGER, p_name TEXT, p_sql TEXT, p_expect TEXT, p_role TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  res TEXT;
  got TEXT;
BEGIN
  BEGIN
    IF p_role IS NOT NULL THEN
      EXECUTE format('SET LOCAL ROLE %I', p_role);
    END IF;
    EXECUTE p_sql INTO res;
    RESET ROLE;
    got := 'OK' || coalesce(': ' || res, '');
  EXCEPTION WHEN OTHERS THEN
    got := SQLSTATE || ': ' || SQLERRM;
  END;
  RESET ROLE;
  INSERT INTO test_results
  VALUES (p_no, p_name, p_expect, left(got, 90), got LIKE p_expect || '%');
END $$;

DO $$
DECLARE
  d_work    DATE;   -- ближайший рабочий день Усмана (не раньше послезавтра)
  d_monday  DATE;   -- понедельник: выходной Дила
  d_train   DATE;   -- день обучения Дила
  d_akbar   DATE;   -- ближайший рабочий день Акбара
  slot      TEXT;
  bid       BIGINT;
  bid2      BIGINT;
  old_bid   BIGINT;
  cid       INTEGER;
BEGIN
  SELECT min(shift_date) INTO d_work FROM work_shifts WHERE master_id = 1 AND shift_date >= CURRENT_DATE + 2;
  SELECT min(d) INTO d_monday FROM generate_series(CURRENT_DATE + 1, CURRENT_DATE + 8, interval '1 day') g(d)
   WHERE extract(isodow FROM d) = 1;
  SELECT (min(starts_at) AT TIME ZONE 'Asia/Barnaul')::date INTO d_train FROM time_off WHERE master_id = 3 AND kind = 'training';
  SELECT min(shift_date) INTO d_akbar FROM work_shifts WHERE master_id = 2 AND shift_date >= CURRENT_DATE + 2;
  SELECT slot_label INTO slot FROM get_free_slots(1, d_work, ARRAY[1, 5]) LIMIT 1;

  -- 1. Успешная запись на две услуги: длительность и цена считаются по услугам мастера
  PERFORM pg_temp.t(1, 'Запись на «Модельная стрижка + Оформление бороды»',
    format($q$SELECT create_booking('Тест Клиент', '8 (999) 123-45-67', 1, %L, %L, ARRAY[1,5], p_email => 'test@example.com')::text$q$,
           d_work, slot), 'OK');
  SELECT max(id) INTO bid FROM bookings;

  PERFORM pg_temp.t(2, 'Телефон приведён к формату +7XXXXXXXXXX',
    format('SELECT phone FROM clients c JOIN bookings b ON b.client_id = c.id WHERE b.id = %s', bid), 'OK: +79991234567');

  PERFORM pg_temp.t(3, 'Длительность записи 60 мин, цена 1100 + 800 = 1900 ₽',
    format($q$SELECT (extract(epoch FROM ends_at - starts_at) / 60)::int || ' мин, ' || total_rub || ' ₽' FROM bookings WHERE id = %s$q$, bid),
    'OK: 60 мин, 1900 ₽');

  PERFORM pg_temp.t(4, 'Созданы уведомления: SMS, e-mail и напоминание за сутки',
    format($q$SELECT string_agg(channel || '/' || kind, ', ' ORDER BY id) FROM notifications WHERE booking_id = %s$q$, bid),
    'OK: sms/booking_created, email/booking_created, sms/reminder');

  PERFORM pg_temp.t(5, 'Занятое время исчезло из свободных слотов',
    format($q$SELECT count(*)::text FROM get_free_slots(1, %L, ARRAY[1]) WHERE slot_label = %L$q$, d_work, slot), 'OK: 0');

  PERFORM pg_temp.t(6, 'Повторная запись на то же время к тому же мастеру',
    format($q$SELECT create_booking('Другой Клиент', '+79990000001', 1, %L, %L, ARRAY[1])$q$, d_work, slot), 'BB012');

  PERFORM pg_temp.t(7, 'Запись вне смены: 21:30 + 60 минут после 22:00',
    format($q$SELECT create_booking('Тест', '+79990000002', 1, %L, '21:30', ARRAY[7])$q$, d_work), 'BB001');

  PERFORM pg_temp.t(8, 'Запись в выходной день мастера (Дил, понедельник)',
    format($q$SELECT create_booking('Тест', '+79990000002', 3, %L, '12:00', ARRAY[5])$q$, d_monday), 'BB001');

  PERFORM pg_temp.t(9, 'Запись во время обучения мастера (time_off)',
    format($q$SELECT create_booking('Тест', '+79990000002', 3, %L, '10:30', ARRAY[5])$q$, d_train), 'BB003');

  PERFORM pg_temp.t(10, 'Мастер не выполняет выбранную услугу',
    format($q$SELECT create_booking('Тест', '+79990000002', 2, %L, '14:00', ARRAY[10])$q$, d_akbar), 'BB004');

  PERFORM pg_temp.t(11, 'Онлайн-запись менее чем за 60 минут',
    $q$SELECT create_booking('Тест', '+79990000002', 3, CURRENT_DATE,
                             (date_trunc('hour', now() AT TIME ZONE 'Asia/Barnaul') + interval '30 minutes')::time, ARRAY[5])$q$,
    'BB006');

  PERFORM pg_temp.t(12, 'Онлайн-запись дальше чем на 30 дней',
    $q$SELECT create_booking('Тест', '+79990000002', 1, CURRENT_DATE + 40, '12:00', ARRAY[1])$q$, 'BB006');

  PERFORM pg_temp.t(13, 'Некорректный телефон',
    format($q$SELECT create_booking('Тест', '12-34', 1, %L, '18:00', ARRAY[1])$q$, d_work), 'BB010');

  bid2 := create_booking('Промо Клиент', '+79990000003', 2, d_akbar,
                         (SELECT slot_label FROM get_free_slots(2, d_akbar, ARRAY[3]) LIMIT 1)::time,
                         ARRAY[3], p_promo => 'boroda20');     -- регистр промокода не важен
  PERFORM pg_temp.t(14, 'Промокод BORODA20 даёт скидку 20%',
    format($q$SELECT discount_rub || ' из ' || price_rub || ', к оплате ' || total_rub FROM bookings WHERE id = %s$q$, bid2),
    'OK: 140 из 700, к оплате 560');

  UPDATE promo_codes SET used_count = max_uses WHERE code = 'BORODA20';
  PERFORM pg_temp.t(15, 'Промокод с исчерпанным лимитом',
    format($q$SELECT create_booking('Промо Клиент', '+79990000003', 3, %L,
                                    (SELECT slot_label FROM get_free_slots(3, %L, ARRAY[5]) LIMIT 1)::time,
                                    ARRAY[5], p_promo => 'BORODA20')$q$, d_work, d_work), 'BB009');

  PERFORM pg_temp.t(16, 'Недопустимый переход статуса new -> completed',
    format($q$UPDATE bookings SET status = 'completed' WHERE id = %s RETURNING status::text$q$, bid), 'BB005');

  PERFORM pg_temp.t(17, 'Отмена без указания причины запрещена (CHECK)',
    format($q$UPDATE bookings SET status = 'cancelled' WHERE id = %s RETURNING status::text$q$, bid), '23514');

  PERFORM set_config('app.staff_user_id', '2', true);   -- действие выполняет администратор
  PERFORM pg_temp.t(18, 'Отмена записи функцией cancel_booking',
    format($q$SELECT cancel_booking(%s, 'Заболел')::text$q$, bid), 'OK');

  PERFORM pg_temp.t(19, 'Напоминание отменено, отправлено SMS об отмене',
    format($q$SELECT string_agg(kind || ':' || status, ', ' ORDER BY id) FROM notifications
              WHERE booking_id = %s AND channel = 'sms'$q$, bid),
    'OK: booking_created:queued, reminder:cancelled, booking_cancelled:queued');

  PERFORM pg_temp.t(20, 'Журнал статусов: кто и когда изменил',
    format($q$SELECT string_agg(coalesce(old_status::text, '—') || '->' || new_status || ' (сотрудник ' ||
                                coalesce(changed_by::text, 'сайт') || ')', ', ' ORDER BY id)
              FROM booking_status_log WHERE booking_id = %s$q$, bid),
    'OK: —->new (сотрудник сайт), new->cancelled (сотрудник 2)');

  PERFORM pg_temp.t(21, 'После отмены время снова свободно',
    format($q$SELECT count(*)::text FROM get_free_slots(1, %L, ARRAY[1]) WHERE slot_label = %L$q$, d_work, slot), 'OK: 1');

  SELECT id INTO bid2 FROM bookings WHERE status = 'confirmed' ORDER BY starts_at LIMIT 1;
  PERFORM pg_temp.t(22, 'Оплата за ещё не выполненную запись',
    format($q$INSERT INTO payments (booking_id, amount_rub, method) VALUES (%s, 500, 'card') RETURNING id::text$q$, bid2),
    'BB007');

  SELECT b.id INTO old_bid FROM bookings b
   WHERE b.status = 'completed' AND b.master_id = 1
     AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.booking_id = b.id) ORDER BY b.id LIMIT 1;
  PERFORM pg_temp.t(23, 'Переплата сверх стоимости визита',
    format($q$INSERT INTO payments (booking_id, amount_rub, method) VALUES (%s, 100000, 'cash') RETURNING id::text$q$, old_bid),
    'BB007');

  PERFORM pg_temp.t(24, 'Отзыв о визите к другому мастеру',
    format($q$SELECT submit_review(2, 'Иван', 5::smallint, 'Отлично постригли', %s)::text$q$, old_bid), 'BB008');

  PERFORM pg_temp.t(25, 'Отзыв уходит на премодерацию',
    format($q$SELECT submit_review(1, 'Иван', 5::smallint, 'Отлично постригли', %s)::text$q$, old_bid), 'OK: pending');

  PERFORM pg_temp.t(26, 'Второй отзыв о том же визите',
    format($q$SELECT submit_review(1, 'Иван', 4::smallint, 'Ещё раз спасибо', %s)::text$q$, old_bid), '23505');

  PERFORM pg_temp.t(27, 'Оценка вне диапазона 1–5',
    $q$SELECT submit_review(1, 'Иван', 6::smallint, 'Супер')::text$q$, '23514');

  -- Автоблокировка: три неявки за 90 дней
  INSERT INTO clients (full_name, phone, pd_consent_at) VALUES ('Неявка Тестовый', '+79990000099', now())
  RETURNING id INTO cid;
  FOR i IN 0..2 LOOP
    -- свободное получасовое окно у Дила в прошедший день
    SELECT create_booking('Неявка Тестовый', '+79990000099', 3, CURRENT_DATE - 1 - i * 7, t::time, ARRAY[5],
                          p_source => 'admin')
      INTO bid2
      FROM (SELECT TIME '10:00' + n * interval '15 minutes' AS t FROM generate_series(0, 46) n) AS g
     WHERE NOT EXISTS (SELECT 1 FROM bookings b
                        WHERE b.master_id = 3 AND b.status IN ('new', 'confirmed', 'completed')
                          AND tstzrange(b.starts_at, b.ends_at) &&
                              tstzrange((CURRENT_DATE - 1 - i * 7 + t) AT TIME ZONE 'Asia/Barnaul',
                                        (CURRENT_DATE - 1 - i * 7 + t + interval '30 minutes') AT TIME ZONE 'Asia/Barnaul'))
     LIMIT 1;
    UPDATE bookings SET status = 'confirmed' WHERE id = bid2;
    UPDATE bookings SET status = 'no_show'   WHERE id = bid2;
  END LOOP;
  PERFORM pg_temp.t(28, 'После трёх неявок клиент заблокирован',
    format('SELECT is_blocked::text FROM clients WHERE id = %s', cid), 'OK: true');
  PERFORM pg_temp.t(29, 'Заблокированный клиент не может записаться',
    format($q$SELECT create_booking('Неявка Тестовый', '+79990000099', 1, %L, '18:00', ARRAY[1])$q$, d_work), 'BB011');

  -- Права доступа
  PERFORM pg_temp.t(30, 'Роль сайта не читает таблицу клиентов',
    'SELECT count(*)::text FROM clients', '42501', 'bb_site');
  PERFORM pg_temp.t(31, 'Роль сайта видит прайс-лист',
    'SELECT count(*)::text FROM v_price_list', 'OK: 11', 'bb_site');
  PERFORM pg_temp.t(32, 'Роль сайта не может изменить цену услуги',
    'UPDATE services SET base_price_rub = 1 RETURNING id::text', '42501', 'bb_site');

  PERFORM pg_temp.t(33, 'Роль сайта записывает клиента через функцию create_booking',
    format($q$SELECT 'запись № ' || create_booking('Сайт Клиент', '+79990000077', 1, %L,
                     (SELECT slot_label FROM get_free_slots(1, %L, ARRAY[1]) LIMIT 1)::time, ARRAY[1])$q$, d_work, d_work),
    'OK: запись', 'bb_site');

  PERFORM set_config('app.master_id', '1', true);
  PERFORM pg_temp.t(34, 'Мастер видит только свои записи (RLS)',
    $q$SELECT string_agg(DISTINCT master_id::text, ',') FROM bookings$q$, 'OK: 1', 'bb_master');
  PERFORM pg_temp.t(35, 'Отчётная роль не видит телефоны клиентов',
    'SELECT phone FROM clients LIMIT 1', '42501', 'bb_report');
  PERFORM pg_temp.t(36, 'Журнал статусов нельзя изменить администратору',
    'DELETE FROM booking_status_log RETURNING id::text', '42501', 'bb_admin');

  PERFORM pg_temp.t(37, 'Вход сотрудника с верным паролем',
    $q$SELECT role::text FROM staff_login('admin.krasn', 'Admin#2026')$q$, 'OK: admin');
  PERFORM pg_temp.t(38, 'Вход с неверным паролем',
    $q$SELECT coalesce((SELECT role::text FROM staff_login('admin.krasn', '123456')), 'отказ')$q$, 'OK: отказ');

  -- Сайт и панель администратора (05_site.sql)
  PERFORM pg_temp.t(39, 'Повторное заполнение смен не создаёт дублей',
    $q$SELECT fill_shifts(CURRENT_DATE, CURRENT_DATE + 30)::text$q$, 'OK: 0');
  PERFORM pg_temp.t(40, 'Шаблон графика: Дил по понедельникам не работает',
    $q$SELECT count(*)::text FROM master_schedule WHERE master_id = 3 AND weekday = 1$q$, 'OK: 0');
  PERFORM pg_temp.t(41, 'Акбар по понедельникам работает на Молодёжной',
    $q$SELECT b.address FROM master_schedule s JOIN branches b ON b.id = s.branch_id
        WHERE s.master_id = 2 AND s.weekday = 1$q$, 'OK: г. Барнаул, ул. Молодёжная, 28');
  FOR i IN 1..5 LOOP
    PERFORM staff_login('admin.molod', 'неверный-пароль');
  END LOOP;
  PERFORM pg_temp.t(42, 'После 5 неудачных попыток вход блокируется даже с верным паролем',
    $q$SELECT status FROM staff_login('admin.molod', 'Admin#2026')$q$, 'OK: locked');
  PERFORM pg_temp.t(43, 'Попытки входа пишутся в журнал',
    $q$SELECT count(*)::text FROM staff_login_log WHERE login = 'admin.molod' AND NOT success$q$, 'OK: 6');
  PERFORM session_create(2, sha256('test-token'::bytea), '127.0.0.1', 'test');
  PERFORM pg_temp.t(44, 'Сессия находится по хешу токена',
    $q$SELECT login::text FROM session_check(sha256('test-token'::bytea))$q$, 'OK: admin.krasn');
  PERFORM pg_temp.t(45, 'Чужой токен не даёт доступа',
    $q$SELECT coalesce((SELECT login::text FROM session_check(sha256('other'::bytea))), 'нет')$q$, 'OK: нет');
  PERFORM pg_temp.t(46, 'Короткий пароль не принимается',
    $q$SELECT staff_change_password(2, 'Admin#2026', 'abc123', sha256('test-token'::bytea))::text$q$, 'BB014');
  PERFORM pg_temp.t(47, 'Администратор не видит хеши паролей',
    'SELECT password_hash FROM staff_users LIMIT 1', '42501', 'bb_admin');
  PERFORM pg_temp.t(48, 'Сайт не может вызвать функцию входа сотрудника',
    $q$SELECT status FROM staff_login('owner', 'x')$q$, '42501', 'bb_site');
  SELECT c.id INTO cid FROM clients c
   WHERE NOT EXISTS (SELECT 1 FROM bookings b WHERE b.client_id = c.id AND b.status IN ('new', 'confirmed'))
   ORDER BY c.id LIMIT 1;
  PERFORM pg_temp.t(49, 'Удаление данных клиента по запросу',
    format($q$SELECT anonymize_client(%s)::text$q$, cid), 'OK');
  PERFORM pg_temp.t(50, 'После удаления имя и телефон обезличены',
    format($q$SELECT full_name || ', email ' || coalesce(email::text, 'нет') FROM clients WHERE id = %s$q$, cid),
    'OK: Данные удалены, email нет');
END $$;

\pset footer off
SELECT no AS "№", name AS "Проверка", expected AS "Ожидалось", got AS "Получено",
       CASE WHEN passed THEN 'пройден' ELSE 'ОШИБКА' END AS "Итог"
  FROM test_results ORDER BY no;

SELECT count(*) FILTER (WHERE passed) || ' из ' || count(*) AS "Тестов пройдено" FROM test_results;

ROLLBACK;
