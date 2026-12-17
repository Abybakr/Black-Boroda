-- =====================================================================
-- Black Boroda. Файл 04_roles.sql: роли и разграничение прав доступа
-- Выполняется суперпользователем после 01-03. Пароли учётных записей
-- задаются отдельно командой ALTER ROLE ... PASSWORD и в файлы не пишутся.
-- =====================================================================

-- Групповые роли (без входа)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bb_site')   THEN CREATE ROLE bb_site   NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bb_admin')  THEN CREATE ROLE bb_admin  NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bb_master') THEN CREATE ROLE bb_master NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bb_report') THEN CREATE ROLE bb_report NOLOGIN; END IF;
  -- Учётные записи для подключения приложений
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'boroda_site')  THEN CREATE ROLE boroda_site  LOGIN IN ROLE bb_site;   END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'boroda_admin') THEN CREATE ROLE boroda_admin LOGIN IN ROLE bb_admin;  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'boroda_report') THEN CREATE ROLE boroda_report LOGIN IN ROLE bb_report; END IF;
END $$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO bb_site, bb_admin, bb_master, bb_report;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

-- ---------- Сайт: только чтение каталога и вызов функций ----------
GRANT SELECT ON branches, branch_hours, positions, service_categories, services,
                master_services, gallery_works, v_price_list, v_master_cards, v_master_rating
             TO bb_site;
GRANT SELECT (id, master_id, author_name, rating, body, status, reply_text, created_at) ON reviews TO bb_site;
GRANT SELECT (id, display_name, specialty, motto, bio, photo_path, is_active) ON masters TO bb_site;
GRANT EXECUTE ON FUNCTION get_free_slots(INTEGER, DATE, INTEGER[]),
                          create_booking(TEXT, TEXT, INTEGER, DATE, TIME, INTEGER[], TEXT, TEXT, TEXT, booking_source),
                          submit_review(INTEGER, TEXT, SMALLINT, TEXT, BIGINT),
                          setting_int(TEXT), setting_bool(TEXT), master_service_terms(INTEGER, INTEGER),
                          branch_tz(SMALLINT)
             TO bb_site;

-- ---------- Администратор: работа с записями, клиентами, отзывами ----------
GRANT SELECT ON ALL TABLES IN SCHEMA public TO bb_admin;
GRANT INSERT, UPDATE ON clients, bookings, booking_services, payments, reviews,
                        work_shifts, time_off, promo_codes, gallery_works,
                        masters, master_services, services, notifications
             TO bb_admin;
GRANT DELETE ON booking_services, work_shifts, time_off, gallery_works TO bb_admin;
GRANT UPDATE (value) ON settings TO bb_admin;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO bb_admin;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO bb_admin;
-- журнал статусов нельзя менять никому, кроме владельца БД
REVOKE INSERT, UPDATE, DELETE ON booking_status_log FROM bb_admin;

-- ---------- Мастер: видит и меняет статус только своих записей ----------
GRANT SELECT ON bookings, booking_services, services, work_shifts, time_off TO bb_master;
GRANT SELECT (id, full_name, phone, notes) ON clients TO bb_master;
GRANT UPDATE (status, cancel_reason, comment) ON bookings TO bb_master;
GRANT EXECUTE ON FUNCTION current_staff_id(), branch_tz(SMALLINT), setting_int(TEXT) TO bb_master;

ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bookings_master_own ON bookings;
CREATE POLICY bookings_master_own ON bookings
  TO bb_master
  USING (master_id = nullif(current_setting('app.master_id', true), '')::int);

DROP POLICY IF EXISTS bookings_admin_all ON bookings;
CREATE POLICY bookings_admin_all ON bookings
  TO bb_admin, bb_report
  USING (TRUE) WITH CHECK (TRUE);

-- ---------- Отчёты: только представления ----------
GRANT SELECT ON v_revenue_by_master, v_service_popularity, v_master_load,
                v_unpaid_bookings, v_client_stats, v_master_rating, v_price_list
             TO bb_report;
