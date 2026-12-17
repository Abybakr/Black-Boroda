'use strict';
/* Публичный API сайта. Работает через пул site (роль bb_site). */
const { site } = require('./db');
const { HttpError, sendJson, readJson, rateLimiter } = require('./http');
const v = require('./validate');
const config = require('./config');

const limitRead = rateLimiter('read', 60 * 1000, 240);
const limitBooking = rateLimiter('booking', 15 * 60 * 1000, 5);
const limitBookingDay = rateLimiter('booking-day', 24 * 3600 * 1000, 20);
const limitReview = rateLimiter('review', 60 * 60 * 1000, 5);

const TODAY = `(now() AT TIME ZONE '${config.tz}')::date`;

// Кэш данных главной страницы на минуту: они меняются редко
let siteCache = { at: 0, data: null };

async function loadSite() {
  if (siteCache.data && Date.now() - siteCache.at < 60 * 1000) return siteCache.data;
  const [branches, hours, masters, schedule, services, masterServices, settings, gallery] = await Promise.all([
    site.query('SELECT id, name, address, phone, map_url FROM branches WHERE is_active ORDER BY id'),
    site.query(`SELECT branch_id, weekday, to_char(open_time, 'HH24:MI') AS open, to_char(close_time, 'HH24:MI') AS close
                  FROM branch_hours ORDER BY branch_id, weekday`),
    site.query(`SELECT id, display_name AS name, position, specialty, motto, bio, photo_path AS photo, main_branch,
                       reviews_count::int AS reviews, avg_rating::float8 AS rating
                  FROM v_master_cards ORDER BY id`),
    site.query(`SELECT s.master_id, s.weekday, s.branch_id, b.address, to_char(s.start_time, 'HH24:MI') AS start,
                       to_char(s.end_time, 'HH24:MI') AS "end"
                  FROM master_schedule s JOIN branches b ON b.id = s.branch_id ORDER BY s.master_id, s.weekday`),
    site.query(`SELECT category, service_id AS id, service AS name, duration_min AS duration, base_price_rub AS price,
                       min_price_rub::int AS min_price, max_price_rub::int AS max_price
                  FROM v_price_list`),
    site.query(`SELECT ms.master_id, ms.service_id, coalesce(ms.price_rub, s.base_price_rub) AS price,
                       coalesce(ms.duration_min, s.duration_min)::int AS duration
                  FROM master_services ms JOIN services s ON s.id = ms.service_id
                 WHERE s.is_active ORDER BY ms.master_id, s.sort_order, s.id`),
    site.query(`SELECT setting_int('step_min') AS step, setting_int('lead_min') AS lead,
                       setting_int('days_ahead') AS days_ahead, to_char(${TODAY}, 'YYYY-MM-DD') AS today,
                       coalesce(setting_bool('online_booking'), true) AS online_booking`),
    site.query('SELECT master_id, image_path AS src, caption FROM gallery_works WHERE is_published ORDER BY id'),
  ]);
  const data = {
    branches: branches.rows.map((b) => ({ ...b, hours: hours.rows.filter((h) => h.branch_id === b.id) })),
    masters: masters.rows.map((m) => ({
      ...m,
      schedule: schedule.rows.filter((s) => s.master_id === m.id),
      services: masterServices.rows.filter((s) => s.master_id === m.id)
        .map((s) => ({ id: s.service_id, price: s.price, duration: s.duration })),
    })),
    services: services.rows,
    rules: settings.rows[0],
    gallery: gallery.rows,
    operator: {
      name: config.operator.name, inn: config.operator.inn, ogrn: config.operator.ogrn,
      address: config.operator.address, phone: config.operator.phone, email: config.operator.email,
    },
  };
  siteCache = { at: Date.now(), data };
  return data;
}

// Онлайн-запись можно выключить настройкой online_booking (db/13_online_booking.sql).
// Тогда сервер отклоняет запросы свободного времени и записи с сайта, даже если форму вызвать вручную.
async function assertOnlineBooking() {
  const { rows } = await site.query("SELECT coalesce(setting_bool('online_booking'), true) AS on");
  if (!rows[0].on) throw new HttpError(403, 'booking_off');
}

function register(router) {
  router.get('/api/site', async (req, res) => {
    limitRead(req);
    const data = await loadSite();
    // «сегодня» не кэшируем: после полуночи оно меняется
    const t = await site.query(`SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS today`);
    sendJson(res, 200, { ok: true, ...data, rules: { ...data.rules, today: t.rows[0].today } });
  });

  // Рабочие дни мастера на период онлайн-записи (с филиалом: Акбар по понедельникам на Молодёжной)
  router.get('/api/days', async (req, res) => {
    limitRead(req);
    await assertOnlineBooking();
    const master = v.int(req.query.get('master'), 'master');
    const { rows } = await site.query(
      `SELECT to_char(ws.shift_date, 'YYYY-MM-DD') AS date, ws.branch_id, b.address,
              to_char(ws.start_time, 'HH24:MI') AS start, to_char(ws.end_time, 'HH24:MI') AS "end"
         FROM work_shifts ws JOIN branches b ON b.id = ws.branch_id
        WHERE ws.master_id = $1 AND ws.shift_date BETWEEN ${TODAY} AND ${TODAY} + setting_int('days_ahead')
        ORDER BY ws.shift_date`, [master]);
    sendJson(res, 200, { ok: true, days: rows });
  });

  router.get('/api/slots', async (req, res) => {
    limitRead(req);
    await assertOnlineBooking();
    const master = v.int(req.query.get('master'), 'master');
    const date = v.date(req.query.get('date'));
    const services = v.intList(req.query.get('services'), 'services');
    const { rows } = await site.query(
      'SELECT slot_label AS time, branch_id FROM get_free_slots($1, $2::date, $3::int[])', [master, date, services]);
    sendJson(res, 200, { ok: true, slots: rows.map((r) => r.time), branch_id: rows.length ? rows[0].branch_id : null });
  });

  router.post('/api/bookings', async (req, res) => {
    limitBooking(req);
    limitBookingDay(req);
    await assertOnlineBooking();
    const b = await readJson(req, 10 * 1024);
    if (b.website) return sendJson(res, 200, { ok: true, booking: null });   // поле-ловушка для ботов
    if (b.consent !== true) throw new HttpError(400, 'consent_required');
    const name = v.name(b.name);
    const phone = v.phone(b.phone);
    const email = v.email(b.email);
    const master = v.int(b.master_id, 'master');
    const date = v.date(b.date);
    const time = v.time(b.time);
    const services = v.intList(b.service_ids, 'services');
    const comment = v.text(b.comment, 500);
    const promo = v.line(b.promo, 20) || null;

    // Не больше site_max_active_per_phone будущих записей на один номер
    const active = await site.query(
      "SELECT site_active_bookings($1) AS n, setting_int('site_max_active_per_phone') AS max", [phone]);
    if (active.rows[0].n >= active.rows[0].max) throw new HttpError(429, 'too_many_bookings');

    const created = await site.query(
      `SELECT create_booking($1, $2, $3, $4::date, $5::time, $6::int[], $7, $8, $9, 'site')::text AS id`,
      [name, phone, master, date, time, services, comment, email, promo]);
    const id = created.rows[0].id;
    const summary = await site.query('SELECT * FROM site_booking_summary($1::bigint, $2)', [id, phone]);
    const s = summary.rows[0] || {};
    sendJson(res, 201, {
      ok: true,
      booking: {
        id: Number(id), date: s.visit_date, start: s.start_time, end: s.end_time, master: s.master,
        branch: s.branch, services: s.services, price: s.price_rub, discount: s.discount_rub, total: s.total_rub,
      },
    });
  });

  router.get('/api/reviews', async (req, res) => {
    limitRead(req);
    const masterParam = req.query.get('master');
    const master = masterParam ? v.int(masterParam, 'master') : null;
    const limit = Math.min(Math.max(parseInt(req.query.get('limit'), 10) || 20, 1), 50);
    const [list, summary] = await Promise.all([
      site.query(
        `SELECT r.id::int AS id, r.master_id, r.author_name AS author, r.rating, r.body AS text, r.reply_text AS reply,
                to_char(r.created_at AT TIME ZONE '${config.tz}', 'DD.MM.YYYY') AS date
           FROM reviews r
          WHERE r.status = 'published' AND ($1::int IS NULL OR r.master_id = $1::int)
          ORDER BY r.created_at DESC LIMIT $2::int`, [master, limit]),
      site.query('SELECT master_id, reviews_count::int AS count, avg_rating::float8 AS avg FROM v_master_rating'),
    ]);
    sendJson(res, 200, { ok: true, reviews: list.rows, summary: summary.rows });
  });

  router.post('/api/reviews', async (req, res) => {
    limitReview(req);
    const b = await readJson(req, 10 * 1024);
    if (b.website) return sendJson(res, 200, { ok: true, status: 'pending' });
    if (b.consent !== true) throw new HttpError(400, 'publish_consent_required');
    const master = v.int(b.master_id, 'master');
    const author = v.name(b.name);
    const rating = v.int(b.rating, 'rating', 1, 5);
    const body = v.text(b.text, 1000);
    if (body.length < 5) throw new HttpError(400, 'bad_text');
    const { rows } = await site.query('SELECT submit_review($1::int, $2, $3::smallint, $4)::text AS status',
      [master, author, rating, body]);
    sendJson(res, 201, { ok: true, status: rows[0].status });
  });

  // Реквизиты оператора персональных данных для политики и согласия
  router.get('/api/legal', async (req, res) => {
    limitRead(req);
    sendJson(res, 200, { ok: true, operator: config.operator });
  });
}

module.exports = { register, resetCache: () => { siteCache = { at: 0, data: null }; } };
