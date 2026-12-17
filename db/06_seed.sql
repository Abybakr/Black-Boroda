-- =====================================================================
-- Black Boroda. Файл 06_seed.sql: справочники и график работы мастеров
-- Реальные данные барбершопа: филиалы, мастера, услуги, недельный график.
-- Тестовые клиенты и записи — в отдельном файле 07_demo.sql.
-- =====================================================================

-- ---------- Настройки онлайн-записи ----------
INSERT INTO settings (key, value, description) VALUES
  ('step_min',              '30',   'Шаг сетки записи, минут'),
  ('lead_min',              '60',   'Запись не раньше чем через N минут'),
  ('days_ahead',            '30',   'На сколько дней вперёд открыта запись'),
  ('reviews_premoderation', 'true', 'Отзывы публикуются после проверки'),
  ('no_show_block_limit',   '3',    'Неявок за 90 дней до блокировки онлайн-записи');

-- ---------- Филиалы ----------
INSERT INTO branches (name, address, phone, opened_on) VALUES
  ('Black Boroda на Красноармейском', 'г. Барнаул, Красноармейский проспект, 94а', '+79012059030', DATE '2021-09-01'),
  ('Black Boroda на Молодёжной',      'г. Барнаул, ул. Молодёжная, 28',             '+79012059030', NULL);

INSERT INTO branch_hours (branch_id, weekday, open_time, close_time)
SELECT b.id, d, TIME '10:00', TIME '22:00'
  FROM branches b CROSS JOIN generate_series(1, 7) AS d;

-- ---------- Должности и мастера ----------
INSERT INTO positions (name, description) VALUES
  ('Барбер',         'Выполняет стрижки и оформление бороды'),
  ('Старший барбер', 'Сложные стрижки, фейд, обучение младших мастеров');

INSERT INTO masters (branch_id, position_id, display_name, full_name, specialty, motto, photo_path, hired_on) VALUES
  (1, 2, 'Усман', 'Усман', 'Старший барбер, стрижки и фейд', 'Чёткий фейд — моя подпись', 'img/masters/usman.jpg', DATE '2021-09-01'),
  (1, 1, 'Акбар', 'Акбар', 'Барбер, классические стрижки',  'Классика не выходит из моды', 'img/masters/akbar.jpg', DATE '2022-03-15'),
  (2, 1, 'Дил',   'Дил',   'Барбер, борода и бритьё',        'Борода — это характер',       'img/masters/dil.jpg',   DATE '2023-02-01');

-- ---------- Услуги ----------
INSERT INTO service_categories (name, sort_order) VALUES
  ('Стрижки', 1), ('Борода и бритьё', 2), ('Уход и укладка', 3);

INSERT INTO services (category_id, name, base_price_rub, duration_min, sort_order) VALUES
  (1, 'Модельная стрижка',                  950, 30, 1),
  (1, 'Детская стрижка',                    900, 30, 2),
  (1, 'Стрижка машинкой',                   700, 30, 3),
  (1, 'Окантовка стрижки',                  300, 30, 4),
  (2, 'Оформление бороды',                  800, 30, 1),
  (2, 'Оформление бороды опасной бритвой',  800, 30, 2),
  (2, 'Стрижка + борода',                  1500, 60, 3),
  (2, 'Бритьё головы',                      950, 30, 4),
  (3, 'Укладка',                            300, 30, 1),
  (3, 'Восковая депиляция',                 300, 30, 2),
  (3, 'Чёрная маска',                       700, 30, 3);

-- Усман выполняет всё, у старшего барбера часть услуг дороже
INSERT INTO master_services (master_id, service_id, price_rub)
SELECT 1, s.id, CASE s.name WHEN 'Модельная стрижка' THEN 1100 WHEN 'Стрижка + борода' THEN 1700 END
  FROM services s;

INSERT INTO master_services (master_id, service_id)
SELECT 2, s.id FROM services s
 WHERE s.name IN ('Модельная стрижка', 'Детская стрижка', 'Стрижка машинкой', 'Окантовка стрижки',
                  'Стрижка + борода', 'Бритьё головы', 'Укладка');

INSERT INTO master_services (master_id, service_id, duration_min)
SELECT 3, s.id, CASE s.name WHEN 'Оформление бороды опасной бритвой' THEN 45 END
  FROM services s
 WHERE s.name IN ('Стрижка машинкой', 'Окантовка стрижки', 'Оформление бороды',
                  'Оформление бороды опасной бритвой', 'Стрижка + борода', 'Бритьё головы',
                  'Восковая депиляция', 'Чёрная маска');

-- ---------- Недельный график мастеров ----------
-- Усман: каждый день 10:00–22:00, Красноармейский пр., 94а
-- Акбар: каждый день 10:00–22:00; вторник–воскресенье — Красноармейский пр., 94а,
--        понедельник — ул. Молодёжная, 28
-- Дил:   вторник–воскресенье 10:00–22:00, ул. Молодёжная, 28; понедельник — выходной
INSERT INTO master_schedule (master_id, weekday, branch_id, start_time, end_time)
SELECT 1, d, 1, TIME '10:00', TIME '22:00' FROM generate_series(1, 7) AS d
UNION ALL
SELECT 2, d, CASE WHEN d = 1 THEN 2 ELSE 1 END, TIME '10:00', TIME '22:00' FROM generate_series(1, 7) AS d
UNION ALL
SELECT 3, d, 2, TIME '10:00', TIME '22:00' FROM generate_series(2, 7) AS d;

-- Смены на период онлайн-записи; дальше сервер сайта продлевает их каждый день
SELECT fill_shifts(CURRENT_DATE, CURRENT_DATE + setting_int('days_ahead'));

-- ---------- Галерея ----------
INSERT INTO gallery_works (master_id, service_id, image_path, caption) VALUES
  (3, 7, 'img/work-beard.jpg', 'Стрижка и оформление бороды'),
  (1, 2, 'img/work-kids.jpg',  'Детская стрижка с фейдом');
