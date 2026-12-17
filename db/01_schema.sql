-- =====================================================================
-- Black Boroda: база данных web-сайта мужской парикмахерской
-- Файл 01_schema.sql: типы, таблицы, ограничения целостности, индексы
-- СУБД: PostgreSQL 16
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;   -- запрет пересечения интервалов времени
CREATE EXTENSION IF NOT EXISTS pgcrypto;     -- хеширование паролей сотрудников
CREATE EXTENSION IF NOT EXISTS citext;       -- e-mail и логины без учёта регистра

-- ---------------------------------------------------------------------
-- Перечислимые типы
-- ---------------------------------------------------------------------
CREATE TYPE booking_status AS ENUM ('new', 'confirmed', 'completed', 'cancelled', 'no_show');
CREATE TYPE booking_source AS ENUM ('site', 'phone', 'walk_in', 'admin');
CREATE TYPE review_status  AS ENUM ('pending', 'published', 'rejected');
CREATE TYPE payment_method AS ENUM ('cash', 'card', 'sbp');
CREATE TYPE staff_role     AS ENUM ('owner', 'admin', 'master');
CREATE TYPE notify_channel AS ENUM ('email', 'sms', 'telegram');
CREATE TYPE notify_kind    AS ENUM ('booking_created', 'reminder', 'booking_cancelled', 'review_request');
CREATE TYPE notify_status  AS ENUM ('queued', 'sent', 'failed', 'cancelled');
CREATE TYPE time_off_kind  AS ENUM ('vacation', 'day_off', 'sick_leave', 'training');

-- ---------------------------------------------------------------------
-- 1. Настройки системы (правила онлайн-записи)
-- ---------------------------------------------------------------------
CREATE TABLE settings (
  key          VARCHAR(40)  PRIMARY KEY,
  value        VARCHAR(200) NOT NULL,
  description  VARCHAR(300) NOT NULL DEFAULT ''
);

-- ---------------------------------------------------------------------
-- 2. Филиалы и часы их работы
-- ---------------------------------------------------------------------
CREATE TABLE branches (
  id         SMALLSERIAL  PRIMARY KEY,
  name       VARCHAR(80)  NOT NULL UNIQUE,
  address    VARCHAR(200) NOT NULL UNIQUE,
  phone      VARCHAR(20)  NOT NULL,
  timezone   VARCHAR(40)  NOT NULL DEFAULT 'Asia/Barnaul',
  map_url    VARCHAR(500),
  opened_on  DATE,
  is_active  BOOLEAN      NOT NULL DEFAULT TRUE
);

CREATE TABLE branch_hours (
  branch_id   SMALLINT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  weekday     SMALLINT NOT NULL CHECK (weekday BETWEEN 1 AND 7),   -- 1 = понедельник
  open_time   TIME     NOT NULL,
  close_time  TIME     NOT NULL,
  PRIMARY KEY (branch_id, weekday),
  CHECK (close_time > open_time)
);

-- ---------------------------------------------------------------------
-- 3. Должности и мастера
-- ---------------------------------------------------------------------
CREATE TABLE positions (
  id          SMALLSERIAL PRIMARY KEY,
  name        VARCHAR(60)  NOT NULL UNIQUE,
  description VARCHAR(300) NOT NULL DEFAULT ''
);

CREATE TABLE masters (
  id            SERIAL       PRIMARY KEY,
  branch_id     SMALLINT     NOT NULL REFERENCES branches(id),   -- основной филиал
  position_id   SMALLINT     NOT NULL REFERENCES positions(id),
  display_name  VARCHAR(40)  NOT NULL UNIQUE,                    -- имя на сайте
  full_name     VARCHAR(120) NOT NULL,
  phone         VARCHAR(20),
  specialty     VARCHAR(120) NOT NULL DEFAULT '',
  motto         VARCHAR(200) NOT NULL DEFAULT '',
  bio           TEXT         NOT NULL DEFAULT '',
  photo_path    VARCHAR(200),
  hired_on      DATE         NOT NULL DEFAULT CURRENT_DATE,
  fired_on      DATE,
  is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
  CHECK (fired_on IS NULL OR fired_on >= hired_on)
);

-- ---------------------------------------------------------------------
-- 4. Каталог услуг
-- ---------------------------------------------------------------------
CREATE TABLE service_categories (
  id          SMALLSERIAL PRIMARY KEY,
  name        VARCHAR(60) NOT NULL UNIQUE,
  sort_order  SMALLINT    NOT NULL DEFAULT 0
);

CREATE TABLE services (
  id              SERIAL       PRIMARY KEY,
  category_id     SMALLINT     NOT NULL REFERENCES service_categories(id),
  name            VARCHAR(120) NOT NULL UNIQUE,
  description     VARCHAR(500) NOT NULL DEFAULT '',
  base_price_rub  INTEGER      NOT NULL CHECK (base_price_rub >= 0),
  duration_min    SMALLINT     NOT NULL CHECK (duration_min BETWEEN 15 AND 240 AND duration_min % 15 = 0),
  sort_order      SMALLINT     NOT NULL DEFAULT 0,
  is_active       BOOLEAN      NOT NULL DEFAULT TRUE
);

-- Какие услуги выполняет мастер; цена и длительность могут отличаться от базовых
CREATE TABLE master_services (
  master_id     INTEGER  NOT NULL REFERENCES masters(id) ON DELETE CASCADE,
  service_id    INTEGER  NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  price_rub     INTEGER  CHECK (price_rub >= 0),                  -- NULL = базовая цена
  duration_min  SMALLINT CHECK (duration_min BETWEEN 15 AND 240), -- NULL = базовая длительность
  PRIMARY KEY (master_id, service_id)
);

-- ---------------------------------------------------------------------
-- 5. График работы мастеров
-- ---------------------------------------------------------------------
CREATE TABLE work_shifts (
  id          SERIAL   PRIMARY KEY,
  master_id   INTEGER  NOT NULL REFERENCES masters(id) ON DELETE CASCADE,
  branch_id   SMALLINT NOT NULL REFERENCES branches(id),
  shift_date  DATE     NOT NULL,
  start_time  TIME     NOT NULL,
  end_time    TIME     NOT NULL,
  CHECK (end_time > start_time),
  UNIQUE (master_id, shift_date)          -- одна смена мастера в день
);

CREATE TABLE time_off (
  id         SERIAL        PRIMARY KEY,
  master_id  INTEGER       NOT NULL REFERENCES masters(id) ON DELETE CASCADE,
  kind       time_off_kind NOT NULL,
  starts_at  TIMESTAMPTZ   NOT NULL,
  ends_at    TIMESTAMPTZ   NOT NULL,
  comment    VARCHAR(200)  NOT NULL DEFAULT '',
  CHECK (ends_at > starts_at),
  CONSTRAINT time_off_no_overlap
    EXCLUDE USING gist (master_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
);

-- ---------------------------------------------------------------------
-- 6. Клиенты (персональные данные, 152-ФЗ)
-- ---------------------------------------------------------------------
CREATE TABLE clients (
  id                SERIAL       PRIMARY KEY,
  full_name         VARCHAR(60)  NOT NULL CHECK (char_length(full_name) >= 2),
  phone             VARCHAR(20)  NOT NULL UNIQUE CHECK (phone ~ '^\+7\d{10}$'),  -- приводится триггером
  email             CITEXT       UNIQUE CHECK (email IS NULL OR email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  birth_date        DATE         CHECK (birth_date IS NULL OR birth_date > DATE '1900-01-01'),
  notes             VARCHAR(500) NOT NULL DEFAULT '',
  pd_consent_at     TIMESTAMPTZ  NOT NULL,                  -- согласие на обработку ПДн
  marketing_opt_in  BOOLEAN      NOT NULL DEFAULT FALSE,
  is_blocked        BOOLEAN      NOT NULL DEFAULT FALSE,     -- например, после многократных неявок
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 7. Сотрудники с доступом к панели администратора
-- ---------------------------------------------------------------------
CREATE TABLE staff_users (
  id             SERIAL      PRIMARY KEY,
  login          CITEXT      NOT NULL UNIQUE CHECK (login ~ '^[a-zA-Z0-9_.]{3,32}$'),
  password_hash  TEXT        NOT NULL,                      -- bcrypt через crypt()
  role           staff_role  NOT NULL,
  master_id      INTEGER     UNIQUE REFERENCES masters(id),
  branch_id      SMALLINT    REFERENCES branches(id),       -- NULL = все филиалы
  is_active      BOOLEAN     NOT NULL DEFAULT TRUE,
  last_login_at  TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((role = 'master') = (master_id IS NOT NULL))       -- учётка мастера привязана к мастеру
);

-- ---------------------------------------------------------------------
-- 8. Промокоды
-- ---------------------------------------------------------------------
CREATE TABLE promo_codes (
  id                SERIAL      PRIMARY KEY,
  code              CITEXT      NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9]{3,20}$'),
  discount_percent  SMALLINT    NOT NULL CHECK (discount_percent BETWEEN 1 AND 50),
  valid_from        DATE        NOT NULL,
  valid_to          DATE        NOT NULL,
  max_uses          INTEGER     CHECK (max_uses > 0),       -- NULL = без ограничения
  used_count        INTEGER     NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  is_active         BOOLEAN     NOT NULL DEFAULT TRUE,
  CHECK (valid_to >= valid_from),
  CHECK (max_uses IS NULL OR used_count <= max_uses)
);

-- ---------------------------------------------------------------------
-- 9. Записи клиентов и услуги в записи
-- ---------------------------------------------------------------------
CREATE TABLE bookings (
  id                BIGSERIAL      PRIMARY KEY,
  client_id         INTEGER        NOT NULL REFERENCES clients(id),
  master_id         INTEGER        NOT NULL REFERENCES masters(id),
  branch_id         SMALLINT       NOT NULL REFERENCES branches(id),
  starts_at         TIMESTAMPTZ    NOT NULL,
  ends_at           TIMESTAMPTZ    NOT NULL,
  status            booking_status NOT NULL DEFAULT 'new',
  source            booking_source NOT NULL DEFAULT 'site',
  promo_code_id     INTEGER        REFERENCES promo_codes(id),
  price_rub         INTEGER        NOT NULL DEFAULT 0 CHECK (price_rub >= 0),  -- сумма до скидки
  discount_rub      INTEGER        NOT NULL DEFAULT 0 CHECK (discount_rub >= 0),
  total_rub         INTEGER        GENERATED ALWAYS AS (price_rub - discount_rub) STORED,
  comment           VARCHAR(500)   NOT NULL DEFAULT '',
  cancel_reason     VARCHAR(200),
  created_at        TIMESTAMPTZ    NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ    NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (discount_rub <= price_rub),
  CHECK (status <> 'cancelled' OR cancel_reason IS NOT NULL),
  -- один мастер не может обслуживать двух клиентов одновременно
  CONSTRAINT bookings_no_overlap
    EXCLUDE USING gist (master_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
    WHERE (status IN ('new', 'confirmed', 'completed'))
);

CREATE TABLE booking_services (
  booking_id    BIGINT   NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  service_id    INTEGER  NOT NULL REFERENCES services(id),
  price_rub     INTEGER  NOT NULL CHECK (price_rub >= 0),          -- цена на момент записи
  duration_min  SMALLINT NOT NULL CHECK (duration_min > 0),
  position      SMALLINT NOT NULL DEFAULT 1 CHECK (position > 0),  -- порядок выполнения
  PRIMARY KEY (booking_id, service_id)
);

-- Журнал изменения статусов (заполняется триггером)
CREATE TABLE booking_status_log (
  id          BIGSERIAL      PRIMARY KEY,
  booking_id  BIGINT         NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  old_status  booking_status,
  new_status  booking_status NOT NULL,
  changed_by  INTEGER        REFERENCES staff_users(id),
  changed_at  TIMESTAMPTZ    NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 10. Оплаты
-- ---------------------------------------------------------------------
CREATE TABLE payments (
  id             BIGSERIAL      PRIMARY KEY,
  booking_id     BIGINT         NOT NULL REFERENCES bookings(id),
  amount_rub     INTEGER        NOT NULL CHECK (amount_rub > 0),
  method         payment_method NOT NULL,
  paid_at        TIMESTAMPTZ    NOT NULL DEFAULT now(),
  staff_user_id  INTEGER        REFERENCES staff_users(id)
);

-- ---------------------------------------------------------------------
-- 11. Отзывы с модерацией и ответом барбершопа
-- ---------------------------------------------------------------------
CREATE TABLE reviews (
  id            BIGSERIAL     PRIMARY KEY,
  master_id     INTEGER       NOT NULL REFERENCES masters(id),
  booking_id    BIGINT        UNIQUE REFERENCES bookings(id),   -- один отзыв на визит
  client_id     INTEGER       REFERENCES clients(id),
  author_name   VARCHAR(60)   NOT NULL CHECK (char_length(author_name) >= 2),
  rating        SMALLINT      NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body          VARCHAR(1000) NOT NULL CHECK (char_length(body) >= 5),
  status        review_status NOT NULL DEFAULT 'pending',
  moderated_by  INTEGER       REFERENCES staff_users(id),
  moderated_at  TIMESTAMPTZ,
  reply_text    VARCHAR(1000),
  replied_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CHECK ((reply_text IS NULL) = (replied_at IS NULL))
);

-- ---------------------------------------------------------------------
-- 12. Очередь уведомлений (письма, SMS, Telegram)
-- ---------------------------------------------------------------------
CREATE TABLE notifications (
  id          BIGSERIAL      PRIMARY KEY,
  booking_id  BIGINT         REFERENCES bookings(id) ON DELETE CASCADE,
  channel     notify_channel NOT NULL,
  kind        notify_kind    NOT NULL,
  recipient   VARCHAR(120)   NOT NULL,
  send_at     TIMESTAMPTZ    NOT NULL DEFAULT now(),
  status      notify_status  NOT NULL DEFAULT 'queued',
  attempts    SMALLINT       NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  sent_at     TIMESTAMPTZ,
  last_error  VARCHAR(500)
);

-- ---------------------------------------------------------------------
-- 13. Галерея работ
-- ---------------------------------------------------------------------
CREATE TABLE gallery_works (
  id            SERIAL       PRIMARY KEY,
  master_id     INTEGER      NOT NULL REFERENCES masters(id) ON DELETE CASCADE,
  service_id    INTEGER      REFERENCES services(id),
  image_path    VARCHAR(200) NOT NULL UNIQUE,
  caption       VARCHAR(200) NOT NULL DEFAULT '',
  is_published  BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Индексы для частых запросов
-- ---------------------------------------------------------------------
CREATE INDEX masters_branch_idx        ON masters (branch_id) WHERE is_active;
CREATE INDEX services_category_idx     ON services (category_id);
CREATE INDEX work_shifts_date_idx      ON work_shifts (shift_date, branch_id);
CREATE INDEX bookings_client_idx       ON bookings (client_id, starts_at DESC);
CREATE INDEX bookings_branch_start_idx ON bookings (branch_id, starts_at);
CREATE INDEX booking_status_log_idx    ON booking_status_log (booking_id, changed_at);
CREATE INDEX payments_booking_idx      ON payments (booking_id);
CREATE INDEX payments_paid_at_idx      ON payments (paid_at);
CREATE INDEX reviews_master_pub_idx    ON reviews (master_id, created_at DESC) WHERE status = 'published';
CREATE INDEX reviews_pending_idx       ON reviews (created_at) WHERE status = 'pending';
CREATE INDEX notifications_queue_idx   ON notifications (send_at) WHERE status = 'queued';
CREATE INDEX gallery_master_idx        ON gallery_works (master_id) WHERE is_published;

COMMENT ON TABLE bookings IS 'Записи клиентов; пересечение по времени у мастера запрещено ограничением bookings_no_overlap';
COMMENT ON COLUMN bookings.total_rub IS 'Вычисляемая сумма к оплате: price_rub - discount_rub';
COMMENT ON TABLE clients IS 'Клиенты; хранятся только с согласием на обработку персональных данных (152-ФЗ)';
