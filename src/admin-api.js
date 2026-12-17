'use strict';
/*
 * API панели администратора (/api/admin/...).
 * Вход: логин и пароль проверяет функция staff_login в базе (bcrypt, блокировка после
 * 5 неудачных попыток). Сессия: случайный токен в cookie HttpOnly + SameSite=Strict,
 * в базе хранится только его SHA-256. Изменяющие запросы принимаются только с того же
 * сайта (проверка Origin и обязательный заголовок X-Requested-With).
 */
const crypto = require('crypto');
const { admin, asStaff } = require('./db');
const { HttpError, sendJson, readJson, parseCookies, cookieHeader, rateLimiter, sha256 } = require('./http');
const v = require('./validate');
const config = require('./config');
const publicApi = require('./public-api');

const COOKIE = config.secure ? '__Host-bb_sid' : 'bb_sid';
const TZ = config.tz;
const limitLogin = rateLimiter('login', 15 * 60 * 1000, 10);
const limitAdmin = rateLimiter('admin', 60 * 1000, 300);

/* Неудачные входы для пары «логин + IP»: после 5 ошибок за 15 минут этот IP не может входить
 * под этим логином. Остальные (в том числе сам владелец с другого адреса) входят как обычно. */
const FAIL_WINDOW = 15 * 60 * 1000;
const FAIL_LIMIT = 5;
const loginFails = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of loginFails) if (v.reset < now) loginFails.delete(k);
}, FAIL_WINDOW).unref();
const failKey = (login, ip) => `${String(login).toLowerCase()}|${ip}`;
function checkLoginFails(login, ip) {
  const f = loginFails.get(failKey(login, ip));
  if (f && f.reset > Date.now() && f.count >= FAIL_LIMIT) {
    const e = new HttpError(429, 'rate_limited');
    e.retryAfter = Math.ceil((f.reset - Date.now()) / 1000);
    throw e;
  }
}
function noteLoginFail(login, ip) {
  const k = failKey(login, ip);
  const now = Date.now();
  let f = loginFails.get(k);
  if (!f || f.reset < now) { f = { count: 0, reset: now + FAIL_WINDOW }; loginFails.set(k, f); }
  f.count += 1;
}

const ROLES = { all: ['owner', 'admin', 'master'], staff: ['owner', 'admin'], owner: ['owner'] };

/* ---------- Проверки запроса ---------- */
function expectedOrigin(req) {
  if (config.siteOrigin) return config.siteOrigin;
  const proto = config.trustProxy && req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0]
    : (config.secure ? 'https' : 'http');
  return `${proto}://${req.headers.host}`;
}

function checkSameSite(req) {
  if (req.method === 'GET') return;
  if (req.headers['x-requested-with'] !== 'fetch') throw new HttpError(403, 'bad_origin');
  const origin = req.headers.origin;
  if (origin && origin !== expectedOrigin(req)) throw new HttpError(403, 'bad_origin');
}

async function currentStaff(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token || token.length > 100) return null;
  const { rows } = await admin.query('SELECT * FROM session_check($1)', [sha256(token)]);
  if (!rows.length) return null;
  return { ...rows[0], tokenHash: sha256(token) };
}

// Обёртка маршрута: проверка сессии, роли и того, что пароль уже сменён
function guard(roles, handler, { allowMustChange = false } = {}) {
  return async (req, res) => {
    limitAdmin(req);
    checkSameSite(req);
    const staff = await currentStaff(req);
    if (!staff) throw new HttpError(401, 'unauthorized');
    if (staff.must_change && !allowMustChange) throw new HttpError(403, 'must_change');
    if (!roles.includes(staff.role)) throw new HttpError(403, 'forbidden');
    req.staff = staff;
    return handler(req, res, staff);
  };
}

const optInt = (val, field) => (val === null || val === undefined || val === '' ? null : v.int(val, field));
const db = (staff, fn) => asStaff(staff, fn);
// Мастер может сам записывать клиентов, но только к себе. Функции записи (create_booking, get_free_slots)
// роли bb_master в базе не выданы, поэтому такие запросы выполняются с правами администратора,
// а мастер подставляется сервером из сессии: выбрать в запросе другого мастера нельзя.
// Кто создал запись, по-прежнему видно в журнале: app.staff_user_id остаётся id этого мастера.
// Разрешены ли новые записи в админке; если настройки ещё нет — разрешены
const adminBookingAllowed = (staff) => asStaff({ ...staff, role: 'admin' }, async (c) => (await c.query(
  "SELECT coalesce((SELECT value::boolean FROM settings WHERE key = 'admin_booking'), true) AS on")).rows[0].on);
const withOfficeRights = (staff) => (staff.role === 'master' ? { ...staff, role: 'admin' } : staff);
function ownMaster(staff, requested) {
  if (staff.role !== 'master') return v.int(requested, 'master');
  if (!staff.master_id) throw new HttpError(403, 'forbidden');
  return staff.master_id;
}

/* ---------- Маршруты ---------- */
function register(router) {
  /* ----- Вход и выход ----- */
  router.post('/api/admin/login', async (req, res) => {
    limitLogin(req);
    checkSameSite(req);
    const b = await readJson(req, 4 * 1024);
    const login = v.line(b.login, 32);
    const password = String(b.password || '').slice(0, 200);
    if (!login || !password) throw new HttpError(400, 'bad_login');
    checkLoginFails(login, req.ip);
    const { rows } = await admin.query('SELECT * FROM staff_login($1, $2, $3::inet)', [login, password, req.ip || null]);
    const r = rows[0];
    if (r.status === 'locked') throw new HttpError(423, 'locked');
    if (r.status !== 'ok') { noteLoginFail(login, req.ip); throw new HttpError(401, 'bad_login'); }
    loginFails.delete(failKey(login, req.ip));

    const token = crypto.randomBytes(32).toString('base64url');
    await admin.query('SELECT session_create($1, $2, $3::inet, $4)',
      [r.staff_id, sha256(token), req.ip || null, String(req.headers['user-agent'] || '')]);
    const maxAge = 12 * 3600;
    sendJson(res, 200, { ok: true, role: r.role, must_change: r.must_change },
      { 'Set-Cookie': cookieHeader(COOKIE, token, { secure: config.secure, maxAge }) });
  });

  router.post('/api/admin/logout', async (req, res) => {
    checkSameSite(req);
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) await admin.query('SELECT session_delete($1)', [sha256(token)]);
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(COOKIE, '', { secure: config.secure, maxAge: 0 }) });
  });

  // Кто вошёл: для невошедшего пользователя — me: null (без ошибки, чтобы не засорять консоль)
  router.get('/api/admin/me', async (req, res) => {
    limitAdmin(req);
    const s = await currentStaff(req);
    sendJson(res, 200, { ok: true, me: s ? { login: s.login, name: s.display_name, role: s.role, master_id: s.master_id,
      branch_id: s.branch_id, must_change: s.must_change } : null });
  });

  router.post('/api/admin/password', guard(ROLES.all, async (req, res, s) => {
    const b = await readJson(req, 4 * 1024);
    const { rows } = await admin.query('SELECT staff_change_password($1, $2, $3, $4) AS ok',
      [s.staff_id, String(b.old || ''), String(b.new || ''), s.tokenHash]);
    if (!rows[0].ok) throw new HttpError(400, 'bad_password');
    sendJson(res, 200, { ok: true });
  }, { allowMustChange: true }));

  /* ----- Справочники для фильтров и форм ----- */
  router.get('/api/admin/meta', guard(ROLES.all, async (req, res, s) => {
    const data = await db(s, async (c) => {
      const [branches, masters, services, ms] = await Promise.all([
        c.query('SELECT id, name, address FROM branches ORDER BY id'),
        c.query('SELECT id, display_name AS name, branch_id, is_active FROM masters ORDER BY id'),
        c.query(`SELECT s.id, s.name, s.base_price_rub AS price, s.duration_min AS duration, s.is_active, c.name AS category
                   FROM services s JOIN service_categories c ON c.id = s.category_id ORDER BY c.sort_order, s.sort_order, s.id`),
        c.query(`SELECT ms.master_id, ms.service_id, coalesce(ms.price_rub, s.base_price_rub) AS price,
                        coalesce(ms.duration_min, s.duration_min)::int AS duration, ms.price_rub AS own_price,
                        ms.duration_min AS own_duration
                   FROM master_services ms JOIN services s ON s.id = ms.service_id`),
      ]);
      const today = await c.query(`SELECT to_char((now() AT TIME ZONE '${TZ}')::date, 'YYYY-MM-DD') AS d`);
      return { branches: branches.rows, masters: masters.rows, services: services.rows, master_services: ms.rows,
        today: today.rows[0].d };
    });
    // таблица settings мастеру напрямую не видна — читаем с правами администратора
    data.admin_booking = await adminBookingAllowed(s);
    sendJson(res, 200, { ok: true, ...data });
  }));

  /* ----- Записи ----- */
  router.get('/api/admin/bookings', guard(ROLES.all, async (req, res, s) => {
    const q = req.query;
    const from = v.date(q.get('from'), 'range');
    const to = v.date(q.get('to') || from, 'range');
    if (to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 92) throw new HttpError(400, 'bad_range');
    const branch = optInt(q.get('branch'), 'id');
    const master = optInt(q.get('master'), 'id');
    const statusParam = q.get('status') || null;
    const status = statusParam ? v.oneOf(statusParam, ['new', 'confirmed', 'completed', 'cancelled', 'no_show', 'active'], 'status') : null;
    const search = v.line(q.get('q'), 60) || null;
    const digits = search ? search.replace(/\D/g, '') : '';
    const paid = s.role === 'master' ? 'NULL::int' : 'coalesce((SELECT sum(p.amount_rub) FROM payments p WHERE p.booking_id = b.id), 0)::int';
    const rows = await db(s, async (c) => (await c.query(
      `SELECT b.id::int AS id,
              to_char(b.starts_at AT TIME ZONE br.timezone, 'YYYY-MM-DD') AS date,
              to_char(b.starts_at AT TIME ZONE br.timezone, 'HH24:MI') AS start,
              to_char(b.ends_at   AT TIME ZONE br.timezone, 'HH24:MI') AS "end",
              b.status::text AS status, b.source::text AS source, b.price_rub, b.discount_rub, b.total_rub,
              b.comment, b.cancel_reason, b.master_id, m.display_name AS master, b.branch_id, br.address AS branch,
              b.client_id, coalesce(b.client_name, c.full_name) AS client, nullif(c.phone, '+70000000000') AS phone,
              (SELECT string_agg(sv.name, ' + ' ORDER BY bs.position) FROM booking_services bs
                 JOIN services sv ON sv.id = bs.service_id WHERE bs.booking_id = b.id) AS services,
              (SELECT array_agg(bs.service_id ORDER BY bs.position) FROM booking_services bs WHERE bs.booking_id = b.id) AS service_ids,
              ${paid} AS paid
         FROM bookings b
         JOIN masters  m  ON m.id = b.master_id
         JOIN branches br ON br.id = b.branch_id
         JOIN clients  c  ON c.id = b.client_id
        WHERE (b.starts_at AT TIME ZONE br.timezone)::date BETWEEN $1::date AND $2::date
          AND ($3::int IS NULL OR b.branch_id = $3::int)
          AND ($4::int IS NULL OR b.master_id = $4::int)
          AND ($5::text IS NULL OR b.status::text = $5::text
               OR ($5::text = 'active' AND b.status IN ('new', 'confirmed')))
          AND ($6::text IS NULL OR c.full_name ILIKE '%' || $6::text || '%' OR b.client_name ILIKE '%' || $6::text || '%'
               OR ($7::text <> '' AND c.phone LIKE '%' || $7::text || '%'))
        ORDER BY b.starts_at
        LIMIT 1000`, [from, to, branch, master, status, search, digits])).rows);
    sendJson(res, 200, { ok: true, bookings: rows });
  }));

  router.get('/api/admin/bookings/:id/log', guard(ROLES.staff, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    const rows = await db(s, async (c) => (await c.query(
      `SELECT l.old_status::text AS old, l.new_status::text AS new,
              to_char(l.changed_at AT TIME ZONE '${TZ}', 'DD.MM.YYYY HH24:MI') AS at,
              coalesce(u.display_name, u.login::varchar, 'сайт') AS who
         FROM booking_status_log l LEFT JOIN staff_users u ON u.id = l.changed_by
        WHERE l.booking_id = $1 ORDER BY l.id`, [id])).rows);
    sendJson(res, 200, { ok: true, log: rows });
  }));

  router.post('/api/admin/bookings', guard(ROLES.all, async (req, res, s) => {
    // Новые записи можно временно заблокировать настройкой admin_booking (db/14_admin_booking.sql)
    if (!(await adminBookingAllowed(s))) throw new HttpError(403, 'admin_booking_off');
    const b = await readJson(req, 10 * 1024);
    const source = v.oneOf(b.source || 'phone', ['phone', 'walk_in', 'admin'], 'source');
    // Телефон в админке необязателен: без него запись попадёт в общую карточку «Клиенты без телефона»
    const phone = String(b.phone || '').trim() ? v.phone(b.phone) : null;
    const args = [v.name(b.name), phone, ownMaster(s, b.master_id), v.date(b.date), v.time(b.time),
      v.intList(b.service_ids, 'services'), v.text(b.comment, 500), v.email(b.email), v.line(b.promo, 20) || null, source];
    const id = await db(withOfficeRights(s), async (c) => {
      const r = await c.query('SELECT create_booking($1, $2, $3, $4::date, $5::time, $6::int[], $7, $8, $9, $10::booking_source)::bigint AS id', args);
      // запись, оформленную администратором по телефону, сразу считаем подтверждённой
      await c.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1 AND status = 'new'", [r.rows[0].id]);
      return Number(r.rows[0].id);
    });
    sendJson(res, 201, { ok: true, id });
  }));

  router.post('/api/admin/bookings/:id/status', guard(ROLES.all, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    const b = await readJson(req, 4 * 1024);
    const status = v.oneOf(b.status, ['confirmed', 'completed', 'cancelled', 'no_show'], 'status');
    const reason = v.line(b.reason, 200);
    if (status === 'cancelled' && !reason) throw new HttpError(400, 'bad_reason');
    const n = await db(s, async (c) => {
      if (status === 'cancelled' && s.role !== 'master') {
        const found = await c.query('SELECT 1 FROM bookings WHERE id = $1', [id]);
        if (!found.rowCount) return 0;
        await c.query('SELECT cancel_booking($1, $2)', [id, reason]);
        return 1;
      }
      const r = await c.query(
        `UPDATE bookings SET status = $2::booking_status,
                cancel_reason = CASE WHEN $2::text = 'cancelled' THEN $3 ELSE cancel_reason END
          WHERE id = $1`, [id, status, reason || null]);
      return r.rowCount;
    });
    if (!n) throw new HttpError(404, 'not_found');
    sendJson(res, 200, { ok: true });
  }));

  router.post('/api/admin/bookings/:id/payment', guard(ROLES.staff, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    const b = await readJson(req, 4 * 1024);
    const amount = v.int(b.amount, 'amount', 1, 1000000);
    const method = v.oneOf(b.method, ['cash', 'card', 'sbp'], 'method');
    await db(s, (c) => c.query('INSERT INTO payments (booking_id, amount_rub, method) VALUES ($1, $2, $3::payment_method)',
      [id, amount, method]));
    sendJson(res, 201, { ok: true });
  }));

  router.get('/api/admin/slots', guard(ROLES.all, async (req, res, s) => {
    const master = ownMaster(s, req.query.get('master'));
    const date = v.date(req.query.get('date'));
    const services = v.intList(req.query.get('services'), 'services');
    // exclude=<номер записи> — подбор времени при переносе: время самой записи считается свободным
    const exclude = req.query.get('exclude') ? v.int(req.query.get('exclude'), 'id') : null;
    if (exclude) await assertCanEdit(s, exclude);
    const rows = await db(withOfficeRights(s), async (c) => (await c.query(exclude
      ? 'SELECT slot_label AS time FROM get_free_slots_for_edit($4, $1, $2::date, $3::int[])'
      : 'SELECT slot_label AS time FROM get_free_slots($1, $2::date, $3::int[])',
    exclude ? [master, date, services, exclude] : [master, date, services])).rows);
    sendJson(res, 200, { ok: true, slots: rows.map((r) => r.time) });
  }));

  /* ----- Изменение записи: клиент, мастер, дата, время, услуги, комментарий ----- */
  // Мастер может менять только свои записи: проверяем под его ролью (RLS покажет только его записи)
  async function assertCanEdit(s, id) {
    const found = await db(s, async (c) => (await c.query('SELECT master_id FROM bookings WHERE id = $1', [id])).rows[0]);
    if (!found) throw new HttpError(404, 'not_found');
  }
  router.put('/api/admin/bookings/:id', guard(ROLES.all, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    const b = await readJson(req, 10 * 1024);
    await assertCanEdit(s, id);
    const phone = String(b.phone || '').trim() ? v.phone(b.phone) : null;
    const args = [id, v.name(b.name), phone, ownMaster(s, b.master_id), v.date(b.date), v.time(b.time),
      v.intList(b.service_ids, 'services'), v.text(b.comment, 500)];
    await db(withOfficeRights(s), (c) => c.query(
      'SELECT update_booking($1, $2, $3, $4, $5::date, $6::time, $7::int[], $8)', args));
    sendJson(res, 200, { ok: true });
  }));

  /* ----- Отзывы ----- */
  router.get('/api/admin/reviews', guard(ROLES.staff, async (req, res, s) => {
    const st = req.query.get('status') || null;
    if (st) v.oneOf(st, ['pending', 'published', 'rejected'], 'status');
    const rows = await db(s, async (c) => (await c.query(
      `SELECT r.id::int AS id, r.master_id, m.display_name AS master, r.author_name AS author, r.rating, r.body AS text,
              r.status::text AS status, r.reply_text AS reply, r.booking_id::int AS booking_id,
              to_char(r.created_at AT TIME ZONE '${TZ}', 'DD.MM.YYYY HH24:MI') AS created
         FROM reviews r JOIN masters m ON m.id = r.master_id
        WHERE ($1::text IS NULL OR r.status::text = $1::text)
        ORDER BY r.created_at DESC LIMIT 300`, [st])).rows);
    sendJson(res, 200, { ok: true, reviews: rows });
  }));

  router.post('/api/admin/reviews/:id', guard(ROLES.staff, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    const b = await readJson(req, 8 * 1024);
    const status = b.status ? v.oneOf(b.status, ['pending', 'published', 'rejected'], 'status') : null;
    const hasReply = Object.prototype.hasOwnProperty.call(b, 'reply');
    const reply = hasReply ? (v.text(b.reply, 1000) || null) : null;
    const n = await db(s, async (c) => (await c.query(
      `UPDATE reviews
          SET status = coalesce($2::review_status, status),
              reply_text = CASE WHEN $3::boolean THEN $4::text ELSE reply_text END,
              replied_at = CASE WHEN NOT $3::boolean THEN replied_at
                                WHEN $4::text IS NULL THEN NULL
                                WHEN reply_text IS DISTINCT FROM $4::text THEN now()
                                ELSE replied_at END
        WHERE id = $1`, [id, status, hasReply, reply])).rowCount);
    if (!n) throw new HttpError(404, 'not_found');
    publicApi.resetCache();
    sendJson(res, 200, { ok: true });
  }));

  /* ----- График ----- */
  router.get('/api/admin/schedule', guard(ROLES.staff, async (req, res, s) => {
    const from = v.date(req.query.get('from'), 'range');
    const to = v.date(req.query.get('to') || from, 'range');
    if (to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 62) throw new HttpError(400, 'bad_range');
    const data = await db(s, async (c) => {
      const [shifts, off, tpl] = await Promise.all([
        c.query(
          `SELECT ws.id, to_char(ws.shift_date, 'YYYY-MM-DD') AS date, ws.master_id, m.display_name AS master,
                  ws.branch_id, b.address AS branch, to_char(ws.start_time, 'HH24:MI') AS start,
                  to_char(ws.end_time, 'HH24:MI') AS "end",
                  (SELECT count(*)::int FROM bookings bk
                    WHERE bk.master_id = ws.master_id AND bk.status IN ('new', 'confirmed', 'completed')
                      AND (bk.starts_at AT TIME ZONE b.timezone)::date = ws.shift_date) AS bookings
             FROM work_shifts ws JOIN masters m ON m.id = ws.master_id JOIN branches b ON b.id = ws.branch_id
            WHERE ws.shift_date BETWEEN $1::date AND $2::date ORDER BY ws.shift_date, ws.master_id`, [from, to]),
        c.query(
          `SELECT t.id, t.master_id, m.display_name AS master, t.kind::text AS kind, t.comment,
                  to_char(t.starts_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS starts,
                  to_char(t.ends_at   AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS ends
             FROM time_off t JOIN masters m ON m.id = t.master_id
            WHERE tstzrange(t.starts_at, t.ends_at) && tstzrange(($1::date)::timestamp AT TIME ZONE '${TZ}',
                                                                ($2::date + 1)::timestamp AT TIME ZONE '${TZ}')
            ORDER BY t.starts_at`, [from, to]),
        c.query(`SELECT s.master_id, s.weekday, s.branch_id, to_char(s.start_time, 'HH24:MI') AS start,
                        to_char(s.end_time, 'HH24:MI') AS "end" FROM master_schedule s ORDER BY s.master_id, s.weekday`),
      ]);
      return { shifts: shifts.rows, time_off: off.rows, template: tpl.rows };
    });
    sendJson(res, 200, { ok: true, ...data });
  }));

  router.post('/api/admin/shifts/:id', guard(ROLES.staff, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    const b = await readJson(req, 4 * 1024);
    const start = v.time(b.start, 'time');
    const end = v.time(b.end, 'time');
    const branch = v.int(b.branch_id, 'id');
    if (end <= start) throw new HttpError(400, 'bad_range');
    await db(s, async (c) => {
      const conflict = await c.query(
        `SELECT count(*)::int AS n
           FROM work_shifts ws JOIN branches br ON br.id = ws.branch_id
           JOIN bookings bk ON bk.master_id = ws.master_id AND bk.status IN ('new', 'confirmed')
                           AND (bk.starts_at AT TIME ZONE br.timezone)::date = ws.shift_date
          WHERE ws.id = $1
            AND (bk.branch_id <> $4 OR (bk.starts_at AT TIME ZONE br.timezone)::time < $2::time
                 OR (bk.ends_at AT TIME ZONE br.timezone)::time > $3::time)`, [id, start, end, branch]);
      if (conflict.rows[0].n > 0) throw new HttpError(409, 'shift_has_bookings');
      const r = await c.query('UPDATE work_shifts SET start_time = $2::time, end_time = $3::time, branch_id = $4 WHERE id = $1',
        [id, start, end, branch]);
      if (!r.rowCount) throw new HttpError(404, 'not_found');
    });
    sendJson(res, 200, { ok: true });
  }));

  router.post('/api/admin/time-off', guard(ROLES.staff, async (req, res, s) => {
    const b = await readJson(req, 4 * 1024);
    const master = v.int(b.master_id, 'master');
    const kind = v.oneOf(b.kind, ['vacation', 'day_off', 'sick_leave', 'training'], 'kind');
    const fromDate = v.date(b.from_date, 'range');
    const toDate = v.date(b.to_date || b.from_date, 'range');
    const fromTime = b.from_time ? v.time(b.from_time) : '00:00';
    const toTime = b.to_time ? v.time(b.to_time) : null;
    const comment = v.line(b.comment, 200);
    await db(s, async (c) => {
      const range = await c.query(
        `SELECT ($1::date + $2::time) AT TIME ZONE '${TZ}' AS a,
                CASE WHEN $4::time IS NULL THEN ($3::date + 1)::timestamp AT TIME ZONE '${TZ}'
                     ELSE ($3::date + $4::time) AT TIME ZONE '${TZ}' END AS b`, [fromDate, fromTime, toDate, toTime]);
      const { a, b: z } = range.rows[0];
      if (!(z > a)) throw new HttpError(400, 'bad_range');
      const busy = await c.query(
        `SELECT count(*)::int AS n FROM bookings
          WHERE master_id = $1 AND status IN ('new', 'confirmed') AND tstzrange(starts_at, ends_at) && tstzrange($2, $3)`,
        [master, a, z]);
      if (busy.rows[0].n > 0) {
        const e = new HttpError(409, 'absence_has_bookings', `На этот период у мастера ${busy.rows[0].n} записей. Сначала перенесите или отмените их.`);
        throw e;
      }
      await c.query('INSERT INTO time_off (master_id, kind, starts_at, ends_at, comment) VALUES ($1, $2::time_off_kind, $3, $4, $5)',
        [master, kind, a, z, comment]);
    });
    sendJson(res, 201, { ok: true });
  }));

  router.delete('/api/admin/time-off/:id', guard(ROLES.staff, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    const n = await db(s, async (c) => (await c.query('DELETE FROM time_off WHERE id = $1', [id])).rowCount);
    if (!n) throw new HttpError(404, 'not_found');
    sendJson(res, 200, { ok: true });
  }));

  // Недельный шаблон графика мастера; будущие смены без записей перестраиваются по нему
  router.put('/api/admin/template/:master', guard(ROLES.staff, async (req, res, s) => {
    const master = v.int(req.params.master, 'master');
    const b = await readJson(req, 8 * 1024);
    if (!Array.isArray(b.days) || b.days.length > 7) throw new HttpError(400, 'bad_range');
    const days = b.days.map((d) => {
      const day = { weekday: v.int(d.weekday, 'range', 1, 7), branch_id: v.int(d.branch_id, 'id'), start: v.time(d.start), end: v.time(d.end) };
      if (day.end <= day.start) throw new HttpError(400, 'bad_range');
      return day;
    });
    if (new Set(days.map((d) => d.weekday)).size !== days.length) throw new HttpError(400, 'bad_range');
    const kept = await db(s, async (c) => {
      await c.query('DELETE FROM master_schedule WHERE master_id = $1', [master]);
      for (const d of days) {
        await c.query('INSERT INTO master_schedule (master_id, weekday, branch_id, start_time, end_time) VALUES ($1, $2, $3, $4::time, $5::time)',
          [master, d.weekday, d.branch_id, d.start, d.end]);
      }
      const del = await c.query(
        `DELETE FROM work_shifts ws
          WHERE ws.master_id = $1 AND ws.shift_date > (now() AT TIME ZONE '${TZ}')::date
            AND NOT EXISTS (SELECT 1 FROM bookings bk JOIN branches br ON br.id = bk.branch_id
                             WHERE bk.master_id = ws.master_id AND bk.status IN ('new', 'confirmed')
                               AND (bk.starts_at AT TIME ZONE br.timezone)::date = ws.shift_date)`, [master]);
      await c.query(`SELECT fill_shifts((now() AT TIME ZONE '${TZ}')::date + 1, (now() AT TIME ZONE '${TZ}')::date + setting_int('days_ahead'))`);
      const left = await c.query(
        `SELECT count(*)::int AS n FROM work_shifts WHERE master_id = $1 AND shift_date > (now() AT TIME ZONE '${TZ}')::date`, [master]);
      return { removed: del.rowCount, future: left.rows[0].n };
    });
    publicApi.resetCache();
    sendJson(res, 200, { ok: true, ...kept });
  }));

  /* ----- Услуги и цены ----- */
  router.post('/api/admin/services/:id', guard(ROLES.staff, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    const b = await readJson(req, 4 * 1024);
    const price = v.int(b.price, 'amount', 0, 100000);
    const duration = v.int(b.duration, 'amount', 15, 240);
    const active = b.active === true;
    const n = await db(s, async (c) => (await c.query(
      'UPDATE services SET base_price_rub = $2, duration_min = $3, is_active = $4 WHERE id = $1', [id, price, duration, active])).rowCount);
    if (!n) throw new HttpError(404, 'not_found');
    publicApi.resetCache();
    sendJson(res, 200, { ok: true });
  }));

  router.post('/api/admin/master-services', guard(ROLES.staff, async (req, res, s) => {
    const b = await readJson(req, 4 * 1024);
    const master = v.int(b.master_id, 'master');
    const service = v.int(b.service_id, 'id');
    const price = b.price === null || b.price === '' || b.price === undefined ? null : v.int(b.price, 'amount', 0, 100000);
    const duration = b.duration === null || b.duration === '' || b.duration === undefined ? null : v.int(b.duration, 'amount', 15, 240);
    await db(s, async (c) => {
      if (b.enabled === false) {
        await c.query('DELETE FROM master_services WHERE master_id = $1 AND service_id = $2', [master, service]);
      } else {
        await c.query(
          `INSERT INTO master_services (master_id, service_id, price_rub, duration_min) VALUES ($1, $2, $3, $4)
           ON CONFLICT (master_id, service_id) DO UPDATE SET price_rub = EXCLUDED.price_rub, duration_min = EXCLUDED.duration_min`,
          [master, service, price, duration]);
      }
    });
    publicApi.resetCache();
    sendJson(res, 200, { ok: true });
  }));

  /* ----- Клиенты ----- */
  router.get('/api/admin/clients', guard(ROLES.staff, async (req, res, s) => {
    const search = v.line(req.query.get('q'), 60);
    const digits = search.replace(/\D/g, '');
    const rows = await db(s, async (c) => (await c.query(
      `SELECT cs.id, cs.full_name AS name, cs.phone, c.email, cs.visits::int AS visits, cs.no_shows::int AS no_shows,
              cs.spent_rub::int AS spent, to_char(cs.last_visit AT TIME ZONE '${TZ}', 'DD.MM.YYYY') AS last_visit,
              cs.is_blocked AS blocked
         FROM v_client_stats cs JOIN clients c ON c.id = cs.id
        WHERE $1::text = '' OR cs.full_name ILIKE '%' || $1::text || '%' OR ($2::text <> '' AND cs.phone LIKE '%' || $2::text || '%')
        ORDER BY cs.last_visit DESC NULLS LAST LIMIT 100`, [search, digits])).rows);
    sendJson(res, 200, { ok: true, clients: rows });
  }));

  router.get('/api/admin/clients/:id', guard(ROLES.staff, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    const data = await db(s, async (c) => {
      const cl = await c.query(
        `SELECT id, full_name AS name, phone, email, notes, is_blocked AS blocked, marketing_opt_in AS marketing,
                to_char(pd_consent_at AT TIME ZONE '${TZ}', 'DD.MM.YYYY HH24:MI') AS consent_at,
                to_char(created_at AT TIME ZONE '${TZ}', 'DD.MM.YYYY') AS created
           FROM clients WHERE id = $1`, [id]);
      if (!cl.rowCount) throw new HttpError(404, 'not_found');
      const visits = await c.query(
        `SELECT b.id::int AS id, to_char(b.starts_at AT TIME ZONE br.timezone, 'DD.MM.YYYY HH24:MI') AS at,
                m.display_name AS master, b.status::text AS status, b.total_rub,
                (SELECT string_agg(sv.name, ' + ' ORDER BY bs.position) FROM booking_services bs
                   JOIN services sv ON sv.id = bs.service_id WHERE bs.booking_id = b.id) AS services
           FROM bookings b JOIN masters m ON m.id = b.master_id JOIN branches br ON br.id = b.branch_id
          WHERE b.client_id = $1 ORDER BY b.starts_at DESC LIMIT 50`, [id]);
      return { client: cl.rows[0], visits: visits.rows };
    });
    sendJson(res, 200, { ok: true, ...data });
  }));

  router.post('/api/admin/clients/:id', guard(ROLES.staff, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    const b = await readJson(req, 4 * 1024);
    const n = await db(s, async (c) => (await c.query(
      'UPDATE clients SET notes = $2, is_blocked = $3 WHERE id = $1', [id, v.text(b.notes, 500), b.blocked === true])).rowCount);
    if (!n) throw new HttpError(404, 'not_found');
    sendJson(res, 200, { ok: true });
  }));

  router.post('/api/admin/clients/:id/anonymize', guard(ROLES.staff, async (req, res, s) => {
    const id = v.int(req.params.id, 'id');
    await db(s, (c) => c.query('SELECT anonymize_client($1)', [id]));
    sendJson(res, 200, { ok: true });
  }));

  /* ----- Отчёты ----- */
  router.get('/api/admin/reports', guard(ROLES.staff, async (req, res, s) => {
    const month = String(req.query.get('month') || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'bad_range');
    const data = await db(s, async (c) => {
      const [revenue, popular, load, counts, unpaid, pending] = await Promise.all([
        c.query(`SELECT master, visits::int AS visits, revenue_rub::int AS revenue, avg_check_rub::int AS avg_check
                   FROM v_revenue_by_master WHERE month = $1`, [month]),
        c.query('SELECT service, times_ordered::int AS count, revenue_rub::int AS revenue FROM v_service_popularity'),
        c.query(`SELECT master, round(avg(load_percent), 1)::float8 AS load, count(*)::int AS shifts
                   FROM v_master_load
                  WHERE to_char(shift_date, 'YYYY-MM') = $1 AND shift_date <= (now() AT TIME ZONE '${TZ}')::date
                  GROUP BY master ORDER BY master`, [month]),
        c.query(`SELECT b.status::text AS status, count(*)::int AS n FROM bookings b JOIN branches br ON br.id = b.branch_id
                  WHERE to_char(b.starts_at AT TIME ZONE br.timezone, 'YYYY-MM') = $1 GROUP BY b.status`, [month]),
        c.query(`SELECT id::int AS id, master, client, phone, to_char(starts_at AT TIME ZONE '${TZ}', 'DD.MM.YYYY HH24:MI') AS at,
                        total_rub::int AS total, paid_rub::int AS paid, debt_rub::int AS debt
                   FROM v_unpaid_bookings ORDER BY starts_at DESC LIMIT 50`),
        c.query("SELECT count(*)::int AS n FROM reviews WHERE status = 'pending'"),
      ]);
      return { revenue: revenue.rows, popular: popular.rows, load: load.rows, counts: counts.rows, unpaid: unpaid.rows,
        pending_reviews: pending.rows[0].n };
    });
    sendJson(res, 200, { ok: true, ...data });
  }));

  /* ----- Выручка за день (по умолчанию — сегодня по времени барбершопа) ----- */
  router.get('/api/admin/reports/day', guard(ROLES.staff, async (req, res, s) => {
    const dateParam = req.query.get('date');
    const data = await db(s, async (c) => {
      const day = dateParam ? v.date(dateParam)
        : (await c.query(`SELECT to_char((now() AT TIME ZONE '${TZ}')::date, 'YYYY-MM-DD') AS d`)).rows[0].d;
      const [paid, masters, counts] = await Promise.all([
        // Деньги, полученные в этот день (наличные, карта, СБП) — как и в месячном отчёте, выручка = оплаты
        c.query(`SELECT p.method::text AS method, count(*)::int AS n, sum(p.amount_rub)::int AS sum
                   FROM payments p
                   JOIN bookings b  ON b.id = p.booking_id
                   JOIN branches br ON br.id = b.branch_id
                  WHERE (p.paid_at AT TIME ZONE br.timezone)::date = $1::date
                  GROUP BY p.method ORDER BY p.method`, [day]),
        // По мастерам: визиты этого дня и оплаты, принятые в этот день
        c.query(`SELECT m.display_name AS master,
                        count(b.id) FILTER (WHERE b.status = 'completed')::int AS done,
                        count(b.id) FILTER (WHERE b.status IN ('new', 'confirmed'))::int AS planned,
                        coalesce(sum(b.total_rub) FILTER (WHERE b.status IN ('new', 'confirmed', 'completed')), 0)::int AS expected,
                        coalesce((SELECT sum(p.amount_rub)
                                    FROM payments p
                                    JOIN bookings pb  ON pb.id = p.booking_id
                                    JOIN branches pbr ON pbr.id = pb.branch_id
                                   WHERE pb.master_id = m.id
                                     AND (p.paid_at AT TIME ZONE pbr.timezone)::date = $1::date), 0)::int AS paid
                   FROM masters m
                   LEFT JOIN (bookings b JOIN branches br ON br.id = b.branch_id)
                          ON b.master_id = m.id AND (b.starts_at AT TIME ZONE br.timezone)::date = $1::date
                  GROUP BY m.id
                  ORDER BY m.id`, [day]),
        c.query(`SELECT b.status::text AS status, count(*)::int AS n
                   FROM bookings b JOIN branches br ON br.id = b.branch_id
                  WHERE (b.starts_at AT TIME ZONE br.timezone)::date = $1::date
                  GROUP BY b.status`, [day]),
      ]);
      return { date: day, paid: paid.rows, masters: masters.rows, counts: counts.rows };
    });
    sendJson(res, 200, { ok: true, ...data });
  }));

  /* ----- Сотрудники и журнал входов (только владелец) ----- */
  router.get('/api/admin/staff', guard(ROLES.owner, async (req, res, s) => {
    const data = await db(s, async (c) => {
      const [staff, log] = await Promise.all([
        c.query(`SELECT id, login, display_name AS name, role::text AS role, master, branch, is_active AS active,
                        to_char(last_login_at AT TIME ZONE '${TZ}', 'DD.MM.YYYY HH24:MI') AS last_login,
                        to_char(locked_until AT TIME ZONE '${TZ}', 'DD.MM.YYYY HH24:MI') AS locked_until
                   FROM v_staff_list`),
        c.query(`SELECT login, success, reason, host(ip) AS ip,
                        to_char(created_at AT TIME ZONE '${TZ}', 'DD.MM.YYYY HH24:MI:SS') AS at
                   FROM staff_login_log ORDER BY id DESC LIMIT 100`),
      ]);
      return { staff: staff.rows, log: log.rows };
    });
    sendJson(res, 200, { ok: true, ...data });
  }));
}

module.exports = { register };
