-- =====================================================================
-- Black Boroda. Файл 03_views.sql: представления для сайта и отчётов
-- =====================================================================

-- Прайс-лист сайта: категория, услуга, базовая цена и диапазон цен у мастеров
CREATE OR REPLACE VIEW v_price_list AS
SELECT c.name                        AS category,
       s.id                          AS service_id,
       s.name                        AS service,
       s.duration_min,
       s.base_price_rub,
       coalesce(min(coalesce(ms.price_rub, s.base_price_rub)), s.base_price_rub) AS min_price_rub,
       coalesce(max(coalesce(ms.price_rub, s.base_price_rub)), s.base_price_rub) AS max_price_rub,
       count(ms.master_id)           AS masters_count
  FROM services s
  JOIN service_categories c ON c.id = s.category_id
  LEFT JOIN (master_services ms JOIN masters m ON m.id = ms.master_id AND m.is_active)
         ON ms.service_id = s.id
 WHERE s.is_active
 GROUP BY c.name, c.sort_order, s.id
 ORDER BY c.sort_order, s.sort_order, s.id;

-- Рейтинг мастеров по опубликованным отзывам
CREATE OR REPLACE VIEW v_master_rating AS
SELECT m.id AS master_id,
       m.display_name,
       count(r.id)                  AS reviews_count,
       round(avg(r.rating), 1)      AS avg_rating
  FROM masters m
  LEFT JOIN reviews r ON r.master_id = m.id AND r.status = 'published'
 WHERE m.is_active
 GROUP BY m.id;

-- Карточки мастеров для сайта
CREATE OR REPLACE VIEW v_master_cards AS
SELECT m.id, m.display_name, p.name AS position, m.specialty, m.motto, m.bio, m.photo_path,
       b.address AS main_branch,
       r.reviews_count, r.avg_rating,
       (SELECT count(*) FROM master_services ms WHERE ms.master_id = m.id) AS services_count
  FROM masters m
  JOIN positions p ON p.id = m.position_id
  JOIN branches  b ON b.id = m.branch_id
  JOIN v_master_rating r ON r.master_id = m.id
 WHERE m.is_active
 ORDER BY m.id;

-- Ближайшие записи для администратора (местное время филиала)
CREATE OR REPLACE VIEW v_upcoming_bookings AS
SELECT bk.id,
       br.address                                                  AS branch,
       to_char(bk.starts_at AT TIME ZONE br.timezone, 'DD.MM.YYYY') AS date,
       to_char(bk.starts_at AT TIME ZONE br.timezone, 'HH24:MI')    AS start_time,
       to_char(bk.ends_at   AT TIME ZONE br.timezone, 'HH24:MI')    AS end_time,
       m.display_name                                              AS master,
       (SELECT string_agg(s.name, ' + ' ORDER BY bs.position)
          FROM booking_services bs JOIN services s ON s.id = bs.service_id
         WHERE bs.booking_id = bk.id)                              AS services,
       c.full_name AS client, c.phone,
       bk.total_rub, bk.status, bk.source, bk.comment
  FROM bookings bk
  JOIN branches br ON br.id = bk.branch_id
  JOIN masters  m  ON m.id = bk.master_id
  JOIN clients  c  ON c.id = bk.client_id
 WHERE bk.status IN ('new', 'confirmed') AND bk.ends_at >= now()
 ORDER BY bk.starts_at;

-- Выручка по мастерам и месяцам
CREATE OR REPLACE VIEW v_revenue_by_master AS
SELECT to_char(date_trunc('month', p.paid_at AT TIME ZONE br.timezone), 'YYYY-MM') AS month,
       m.display_name AS master,
       count(DISTINCT b.id) AS visits,
       sum(p.amount_rub)    AS revenue_rub,
       round(sum(p.amount_rub)::numeric / count(DISTINCT b.id)) AS avg_check_rub
  FROM payments p
  JOIN bookings b  ON b.id = p.booking_id
  JOIN masters  m  ON m.id = b.master_id
  JOIN branches br ON br.id = b.branch_id
 GROUP BY 1, m.display_name
 ORDER BY 1 DESC, revenue_rub DESC;

-- Популярность услуг за последние 90 дней
CREATE OR REPLACE VIEW v_service_popularity AS
SELECT s.name AS service,
       count(bs.booking_id) AS times_ordered,
       coalesce(sum(bs.price_rub), 0) AS revenue_rub
  FROM services s
  LEFT JOIN (booking_services bs
             JOIN bookings b ON b.id = bs.booking_id
                            AND b.status = 'completed'
                            AND b.starts_at > now() - interval '90 days')
         ON bs.service_id = s.id
 GROUP BY s.id
 ORDER BY times_ordered DESC, s.name;

-- Загрузка мастеров: доля занятого времени смены, %
CREATE OR REPLACE VIEW v_master_load AS
SELECT ws.shift_date,
       m.display_name AS master,
       br.address     AS branch,
       extract(epoch FROM ws.end_time - ws.start_time)::int / 60 AS shift_min,
       coalesce(sum(extract(epoch FROM bk.ends_at - bk.starts_at)::int / 60), 0) AS booked_min,
       round(100.0 * coalesce(sum(extract(epoch FROM bk.ends_at - bk.starts_at)), 0)
             / extract(epoch FROM ws.end_time - ws.start_time), 1) AS load_percent
  FROM work_shifts ws
  JOIN masters  m  ON m.id = ws.master_id
  JOIN branches br ON br.id = ws.branch_id
  LEFT JOIN bookings bk ON bk.master_id = ws.master_id
                       AND bk.status IN ('new', 'confirmed', 'completed')
                       AND (bk.starts_at AT TIME ZONE br.timezone)::date = ws.shift_date
 GROUP BY ws.id, m.display_name, br.address
 ORDER BY ws.shift_date, m.display_name;

-- Выполненные, но не оплаченные полностью визиты
CREATE OR REPLACE VIEW v_unpaid_bookings AS
SELECT b.id, m.display_name AS master, c.full_name AS client, c.phone,
       b.starts_at, b.total_rub,
       coalesce(sum(p.amount_rub), 0)               AS paid_rub,
       b.total_rub - coalesce(sum(p.amount_rub), 0) AS debt_rub
  FROM bookings b
  JOIN masters m ON m.id = b.master_id
  JOIN clients c ON c.id = b.client_id
  LEFT JOIN payments p ON p.booking_id = b.id
 WHERE b.status = 'completed'
 GROUP BY b.id, m.display_name, c.full_name, c.phone
HAVING b.total_rub > coalesce(sum(p.amount_rub), 0);

-- Постоянные клиенты: число визитов, сумма, последний визит
CREATE OR REPLACE VIEW v_client_stats AS
SELECT c.id, c.full_name, c.phone,
       count(b.id) FILTER (WHERE b.status = 'completed') AS visits,
       count(b.id) FILTER (WHERE b.status = 'no_show')   AS no_shows,
       coalesce(sum(b.total_rub) FILTER (WHERE b.status = 'completed'), 0) AS spent_rub,
       max(b.starts_at) FILTER (WHERE b.status = 'completed') AS last_visit,
       c.is_blocked
  FROM clients c
  LEFT JOIN bookings b ON b.client_id = c.id
 GROUP BY c.id
 ORDER BY spent_rub DESC;
