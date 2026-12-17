/* Black Boroda: новый дизайн главной (по образцу каталога 805).
 * Данные приходят с сервера (/api/site, /api/days, /api/slots, /api/reviews, /api/bookings).
 * Тексты посетителей вставляются только через textContent.
 * Стили только из файла (CSP): здесь меняются лишь классы и свойства через element.style. */
(function () {
  'use strict';

  /* ---------- Утилиты ---------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const add = (parent, ...kids) => { kids.forEach((k) => { if (k) parent.appendChild(typeof k === 'string' ? document.createTextNode(k) : k); }); return parent; };
  const btn = (cls, text, onClick, label) => {
    const b = el('button', cls, text); b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    if (onClick) b.addEventListener('click', onClick);
    return b;
  };
  const SVGNS = 'http://www.w3.org/2000/svg';
  function ico(d, cls, extra) {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', `ic${cls ? ` ${cls}` : ''}`);
    String(d).split('|').forEach((part) => {
      if (part.startsWith('c:')) {
        const [cx, cy, r] = part.slice(2).split(',');
        const c = document.createElementNS(SVGNS, 'circle'); c.setAttribute('cx', cx); c.setAttribute('cy', cy); c.setAttribute('r', r); s.appendChild(c);
      } else {
        const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', part); s.appendChild(p);
      }
    });
    if (extra) extra(s);
    return s;
  }
  const I = {
    pin: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z|c:12,9.5,2.5',
    back: 'M15 5l-7 7 7 7',
    next: 'M9 5l7 7-7 7',
    chev: 'M9 6l6 6-6 6',
    down: 'M6 9l6 6 6-6',
    arrowL: 'M19 12H5M11 6l-6 6 6 6',
    x: 'M6 6l12 12M18 6L6 18',
    share: 'c:18,5,2.5|c:6,12,2.5|c:18,19,2.5|M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
    phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z',
    clock: 'c:12,12,9|M12 7v5l3 2',
    tag: 'M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z|c:7.5,7.5,1.3',
    tg: 'M21 3L3 10.5l7 2.5 2.5 7L21 3zM10 13l5-5',
    wa: 'M3 21l1.6-4.7A8.5 8.5 0 1 1 8 19.6z|M9 9.5c.3 1.8 2.6 4.3 4.6 4.8l1.4-1.3 2 1',
    web: 'c:12,12,9|M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z',
    ext: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
    doc: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z|M14 3v5h5M9 13h6M9 17h6',
    check: 'M5 12l5 5 9-10',
    cam: 'M4 8h3l1.5-2h7L17 8h3v11H4z|c:12,13,3.5',
    sunrise: 'M12 3v5M8.5 6.5L12 3l3.5 3.5M4 18h16M6.3 14.3l-1.4-1.4M17.7 14.3l1.4-1.4M7 18a5 5 0 0 1 10 0M2 21h20',
    sun: 'c:12,12,4|M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
    sunset: 'M12 8v-5M8.5 4.5L12 8l3.5-3.5M4 18h16M6.3 14.3l-1.4-1.4M17.7 14.3l1.4-1.4M7 18a5 5 0 0 1 10 0M2 21h20',
    cal: 'M4 6h16v15H4zM4 10h16M8 3v4M16 3v4M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01',
    dots: '',
  };
  function dotsIco() {
    return ico('', '', (s) => {
      s.setAttribute('fill', 'currentColor'); s.setAttribute('stroke', 'none');
      [5, 12, 19].forEach((x) => { const c = document.createElementNS(SVGNS, 'circle'); c.setAttribute('cx', x); c.setAttribute('cy', 12); c.setAttribute('r', 1.8); s.appendChild(c); });
    });
  }
  function starIco() {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', 'M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z'); p.setAttribute('fill', '#ff9500');
    s.appendChild(p);
    return s;
  }
  function wordmark(size) {
    const w = el('span', `wm wm--${size}`); w.setAttribute('aria-label', 'Black Boroda');
    const r = el('span', 'wm__r');
    const img = el('img'); img.src = '/img/bb/razor.png'; img.alt = '';
    add(r, 'BL', img, 'CK');
    add(w, r, el('span', null, 'BORODA'));
    return w;
  }
  function logoSq(size) { const s = el('span', 'lsq'); s.appendChild(wordmark(size)); return s; }

  const rub = (n) => `${Number(n).toLocaleString('ru-RU')} ₽`;
  /* ---------- Языки ---------- */
  const DICT = window.BB_I18N || { ru: {} };
  const DATA = window.BB_I18N_DATA || {};
  const LANGS = ['ru', 'en', 'tg', 'uz'];
  let LANG = 'ru';
  try { const sv = localStorage.getItem('bb-lang'); if (LANGS.includes(sv)) LANG = sv; } catch (e) { /* хранилище недоступно */ }
  const L = () => DICT[LANG] || DICT.ru;
  const t = (k, ...a) => {
    let v = L()[k];
    if (v == null) v = DICT.ru[k];
    if (v == null) return k;
    return String(v).replace(/\{(\d)\}/g, (_, i) => (a[i] != null ? a[i] : ''));
  };
  const plural = (n, f) => { const a = Math.abs(n) % 100, b = a % 10; if (a > 10 && a < 20) return f[2]; if (b > 1 && b < 5) return f[1]; return b === 1 ? f[0] : f[2]; };
  const pl = (n, k) => { const f = (L().pl || {})[k] || DICT.ru.pl[k]; if (f.length === 1) return f[0]; if (f.length === 2) return n === 1 ? f[0] : f[1]; return plural(n, f); };
  const LAT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  const latin = (v) => String(v).replace(/[а-яё]/gi, (ch) => { const lo = ch.toLowerCase(); const r = LAT[lo] != null ? LAT[lo] : ch; return ch === lo ? r : r.charAt(0).toUpperCase() + r.slice(1); });
  const trData = (kind, v) => { if (LANG === 'ru' || v == null) return v; const e = (DATA[kind] || {})[String(v).trim()]; return e && e[LANG] ? e[LANG] : v; };
  const trName = (v) => (LANG === 'en' || LANG === 'uz' ? latin(v) : v);
  const fmtDur = (m) => (m < 60 ? t('min', m) : `${t('hour', Math.floor(m / 60))}${m % 60 ? ` ${t('min', m % 60)}` : ''}`);
  const fmtDurShort = (m) => (m < 60 ? t('minS', m) : `${t('hourS', Math.floor(m / 60))}${m % 60 ? ` ${t('minS', m % 60)}` : ''}`);
  const WD = () => L().wd;
  const WD_CAP = () => L().wdCap;
  const WD_FULL = () => L().wdFull;
  const MON = () => L().mon;
  const PHONE = '+7 (929) 377-41-40';
  const PHONE_RAW = '+79293774140';
  const telOf = (p) => `tel:${String(p).replace(/[^\d+]/g, '')}`;
  const fullAddr = (a) => trData('addr', String(a || '').replace(/^г\. Барнаул,\s*/, ''));
  const pad2 = (n) => String(n).padStart(2, '0');
  const localYmd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const dateOf = (s) => new Date(`${s}T12:00:00Z`);
  const wdOf = (s) => { const g = dateOf(s).getUTCDay(); return g === 0 ? 7 : g; };
  const addDays = (s, n) => { const d = dateOf(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
  const fromMin = (m) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;

  async function api(path, opts) {
    let res;
    try {
      res = await fetch(path, Object.assign({ headers: { Accept: 'application/json' }, credentials: 'same-origin' }, opts));
    } catch (e) {
      throw new Error(t('noNet', PHONE));
    }
    let json = null;
    try { json = await res.json(); } catch (e) { /* пустой ответ */ }
    if (!res.ok || !json || !json.ok) {
      const err = new Error((json && json.message) || t('reqFail', PHONE));
      err.code = json && json.error;
      err.status = res.status;
      throw err;
    }
    return json;
  }
  const postJson = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });

  /* ---------- Данные ---------- */
  let D = null;
  let REV = { reviews: [] };
  const svcById = new Map();
  const masterById = new Map();
  const branchById = new Map();

  const today = () => (D && D.rules && D.rules.today) || localYmd(new Date());
  const online = () => !!(D && D.rules && D.rules.online_booking);
  const mastersAt = (branchId) => D.masters.filter((m) => (m.schedule || []).some((s) => s.branch_id === branchId) || m.main_branch === branchId);
  const masterBranches = (m) => Array.from(new Set((m.schedule || []).map((s) => s.branch_id).concat(m.main_branch ? [m.main_branch] : [])));
  const keyOf = (b) => (/Красноарм/i.test(b.address) ? 'k' : (/Молод/i.test(b.address) ? 'm' : ''));
  const GALLERY = {
    k: [{ src: '/img/bb/krasnoarm-1.jpg', cls: 'p8' }, { src: '/img/bb/krasnoarm-2.jpg' }, { src: '/img/bb/krasnoarm-3.jpg', cls: 'p90' }],
    m: [{ src: '/img/bb/molodezh-1.jpg' }],
  };
  const galOf = (b) => GALLERY[keyOf(b)] || [{ src: '/img/bb/hero.jpg' }];
  const PINS = { k: [68.94, 48.89], m: [70.34, 45.28] };
  const MASTER_IMG = { усман: 'usman', акбар: 'akbar', дил: 'dil' };
  const masterPhoto = (m) => { const k = MASTER_IMG[String(m._name || m.name).trim().toLowerCase()]; return m.photo || (k ? `/img/bb/masters/${k}.jpg` : null); };
  const roleOf = (m) => m.position || t('barber');
  const roundRating = (avg) => Math.max(1, Math.min(5, Math.round(avg)));
  function ratingOf(masters) {
    let cnt = 0, sum = 0;
    masters.forEach((m) => { cnt += m.reviews || 0; sum += (m.rating || 0) * (m.reviews || 0); });
    return cnt ? { count: cnt, avg: sum / cnt } : null;
  }
  const fmtAvg = (a) => (Math.round(a * 10) / 10).toLocaleString('ru-RU');

  const SVC_IMG = {
    модельнаястрижка: 'model', детскаястрижка: 'kids', стрижкамашинкой: 'machine', окантовкастрижки: 'edge', окантовка: 'edge',
    оформлениебороды: 'beard', оформлениебородыопаснойбритвой: 'razor', стрижкаборода: 'combo', бритьеголовы: 'head',
    укладка: 'style', восковаядепиляция: 'wax', чернаямаска: 'mask',
  };
  const svcImg = (name) => {
    const k = String(name).toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]/g, '');
    return SVC_IMG[k] ? `/img/bb/services/${SVC_IMG[k]}.jpg` : null;
  };
  const svcPrice = (s) => (s.min_price != null && s.max_price != null && s.min_price !== s.max_price ? t('from', rub(s.min_price)) : rub(s.price));
  const svcFrom = (s) => t('from', rub(s.min_price != null ? s.min_price : s.price));

  function img(src, cls, letter) {
    if (!src) return el('span', `ph0${cls ? ` ${cls}` : ''}`, letter || '');
    const i = el('img', cls);
    i.src = src; i.alt = ''; i.loading = 'lazy'; i.decoding = 'async';
    i.addEventListener('error', () => { i.replaceWith(el('span', `ph0${cls ? ` ${cls}` : ''}`, letter || '')); });
    return i;
  }

  function hoursToday(b) {
    const h = (b.hours || []).find((x) => x.weekday === wdOf(today()));
    return h ? `${h.open}–${h.close}` : null;
  }
  function openNow(b) {
    const h = (b.hours || []).find((x) => x.weekday === wdOf(today()));
    if (!h) return false;
    const n = new Date(), m = n.getHours() * 60 + n.getMinutes();
    return m >= toMin(h.open) && m < toMin(h.close);
  }

  /* ---------- Ближайшее время ---------- */
  const nearCache = new Map();
  function nearestFor(master, serviceIds, branchId) {
    const key = `${master.id}:${serviceIds.join(',')}:${branchId || ''}`;
    if (nearCache.has(key)) return nearCache.get(key);
    const p = (async () => {
      try {
        const { days } = await api(`/api/days?master=${master.id}`);
        const list = days.filter((d) => !branchId || d.branch_id === branchId).slice(0, 6);
        for (const d of list) {
          const { slots } = await api(`/api/slots?master=${master.id}&date=${d.date}&services=${serviceIds.join(',')}`);
          if (slots.length) return { date: d.date, time: slots[0], branch: d.branch_id };
        }
      } catch (e) { /* нет данных */ }
      return null;
    })();
    nearCache.set(key, p);
    return p;
  }
  function dayLabel(s, withWd) {
    const td = today();
    if (s === td) return t('today');
    if (s === addDays(td, 1)) return t('tomorrow');
    const d = dateOf(s);
    const base = L().dayFmt.replace('{0}', d.getUTCDate()).replace('{1}', MON()[d.getUTCMonth()]);
    return withWd ? `${WD_CAP()[wdOf(s)]}, ${base}` : base;
  }
  const shortestService = (m) => { let best = null; (m.services || []).forEach((s) => { if (!best || s.duration < best.duration) best = s; }); return best ? best.id : null; };
  function fillNearest(node, m, branchId, sids) {
    if (!online()) { node.textContent = ''; return; }
    const ids = sids || [shortestService(m)].filter(Boolean);
    if (!ids.length) { node.textContent = ''; return; }
    node.textContent = t('searching');
    nearestFor(m, ids, branchId).then((n) => { node.textContent = n ? t('nearest', `${dayLabel(n.date)}, ${n.time}`) : t('noFree'); });
  }

  /* ---------- Навигация ---------- */
  const VIEWS = ['home', 'addr', 'page', 'masters', 'works', 'reviews', 'map'];
  let view = 'home';
  let pageId = null;
  function route() {
    const h = (location.hash || '').replace('#', '');
    const m = /^addr-(\d+)$/.exec(h);
    if (m && D && branchById.has(Number(m[1]))) { show('page', Number(m[1])); return; }
    show(['home', 'addr', 'masters', 'works', 'reviews', 'map'].includes(h) ? h : 'home');
  }
  function go(name, id) {
    const hash = name === 'page' ? `#addr-${id}` : (name === 'home' ? '#home' : `#${name}`);
    if (location.hash === hash) { route(); return; }
    location.hash = hash;
  }
  function show(name, id) {
    const prev = view;
    view = name; pageId = name === 'page' ? id : null;
    const tab = name === 'page' ? 'addr' : name;
    $$('.tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
    $('#v-home').hidden = name !== 'home';
    $('#v-addr').hidden = name !== 'addr';
    $('#v-page').hidden = name !== 'page';
    $('#v-masters').hidden = name !== 'masters';
    $('#v-works').hidden = name !== 'works';
    $('#v-reviews').hidden = name !== 'reviews';
    $('#v-map').hidden = name !== 'map';
    document.body.classList.toggle('is-page', name === 'page');
    if (!D) return;
    if (name === 'page') renderPage(id);
    if (name === 'map') initMap();
    if (name === 'reviews') layoutCarousel();
    if (prev !== name || name === 'page') window.scrollTo({ top: 0 });
  }

  /* ---------- Карточки ---------- */
  function rateNode(b) {
    const r = ratingOf(mastersAt(b.id));
    const s = el('span', 'rate');
    if (!r) return s;
    add(s, starIco(), el('b', null, String(roundRating(r.avg))), el('span', 'muted', `(${r.count})`));
    return s;
  }
  function addrCard(b, home) {
    const card = el('article', `ac${home ? ' ac--home' : ''}`);
    const g = galOf(b)[0];
    const ph = btn('ac__ph', null, () => go('page', b.id), t('openAt', `Black Boroda, ${fullAddr(b.address)}`));
    const pi = img(g.src, g.cls === 'p8' ? 'top8' : '');
    ph.appendChild(pi);
    if (home) { const h = hoursToday(b); if (h) ph.appendChild(el('span', 'ac__badge', h)); }
    const body = el('div', 'ac__b');
    const r = el('div', 'ac__r');
    const info = el('div', 'ac__i');
    const tb = btn('ac__t', 'Black Boroda', () => go('page', b.id));
    const a = el('span', 'ac__a'); add(a, ico(I.pin), fullAddr(b.address));
    add(info, tb, a);
    add(r, logoSq(home ? 12 : 15), info);
    const f = el('div', 'ac__f');
    add(f, rateNode(b), btn(`gbtn${home ? '' : ' gbtn--40'}`, t('book'), () => openBooking({ branch: b.id })));
    add(body, r, f);
    add(card, ph, body);
    return card;
  }
  function masterCard(m, branchId) {
    const c = el('article', 'mc');
    const ph = img(masterPhoto(m), 'mc__ph', (m.name || '?').slice(0, 1));
    if (ph.tagName === 'IMG') ph.alt = m.name;
    c.appendChild(ph);
    c.appendChild(el('div', 'mc__n', m.name));
    c.appendChild(el('div', 'mc__r', roleOf(m)));
    const s = el('div', 'mc__s');
    if (m.reviews) add(s, el('i', null, '★'), ` ${roundRating(m.rating)}`);
    c.appendChild(s);
    const x = el('div', 'mc__x');
    c.appendChild(x);
    fillNearest(x, m, branchId);
    c.appendChild(btn('gbtn mc__b', t('book'), () => openBooking({ master: m.id, branch: branchId || null })));
    return c;
  }

  /* ---------- Главная, адреса, мастера ---------- */
  function renderHome() {
    const g = $('#home-svc'); g.replaceChildren();
    D.services.forEach((s) => {
      const tl = btn('tile', null, () => openSvc(s.id, null));
      tl.appendChild(img(s._img, null));
      const tt = el('span', 'tile__t'); add(tt, el('b', null, s.name), el('span', null, svcPrice(s)));
      tl.appendChild(tt);
      g.appendChild(tl);
    });
    $('#svc-n').textContent = String(D.services.length);
    const a = $('#home-addr'); a.replaceChildren(...D.branches.map((b) => addrCard(b, true)));
    $('#addr-n').textContent = String(D.branches.length);
    const l = $('#addr-list'); l.replaceChildren(...D.branches.map((b) => addrCard(b, false)));
    $('#addr-n2').textContent = String(D.branches.length);
    const hm = $('#home-mst'); hm.replaceChildren(...D.masters.map((m) => masterCard(m, null)));
    $('#mst-n').textContent = String(D.masters.length);
  }
  let mastersDone = false;
  function renderMasters() {
    if (mastersDone) return; mastersDone = true;
    $('#mst-list').replaceChildren(...D.masters.map((m) => masterCard(m, null)));
    $('#mst-n2').textContent = String(D.masters.length);
  }

  /* ---------- Страница адреса ---------- */
  let gi = 0;
  let svcAll = false;
  function renderPage(id) {
    const b = branchById.get(id);
    const box = $('#v-page');
    box.replaceChildren();
    gi = 0; svcAll = false;
    const masters = mastersAt(id);
    const back = btn('ap__back', null, () => go('addr')); add(back, ico(I.arrowL), t('allAddr'));
    const ap = el('div', 'ap');
    const main = el('div', 'ap__m');
    // галерея
    const gal = el('div', 'gal');
    const photos = galOf(b);
    const track = el('div', 'gal__t');
    photos.forEach((p) => { const i = img(p.src, p.cls || ''); track.appendChild(i); });
    gal.appendChild(track);
    gal.appendChild(el('span', 'gal__sh bb-narrow'));
    const ob = btn('ov-b bb-narrow', null, () => go('addr'), t('allAddr')); ob.appendChild(ico(I.back));
    gal.appendChild(ob);
    const or = el('div', 'ov-r bb-narrow');
    const pill = el('div', 'ov-p');
    const sh = btn('', null, () => share(b), t('share')); sh.appendChild(ico(I.share));
    const mo = btn('', null, null, t('more')); mo.appendChild(dotsIco()); mo.setAttribute('aria-expanded', 'false');
    add(pill, sh, mo);
    const menu = el('div', 'more'); menu.setAttribute('role', 'menu'); menu.hidden = true;
    const mi1 = btn('', null, () => { menu.hidden = true; copyLink(b); }); mi1.setAttribute('role', 'menuitem'); add(mi1, ico(I.link), t('copyLink'));
    const mi2 = btn('', null, () => { menu.hidden = true; share(b); }); mi2.setAttribute('role', 'menuitem'); add(mi2, ico(I.share), t('share'));
    add(menu, mi1, mi2);
    mo.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; mo.setAttribute('aria-expanded', String(!menu.hidden)); });
    add(or, pill, menu);
    gal.appendChild(or);
    if (photos.length > 1) {
      const setG = (n) => {
        gi = (n + photos.length) % photos.length;
        track.style.transform = `translateX(${-100 * gi}%)`;
        $$('.gal__dots button', gal).forEach((d, k) => d.setAttribute('aria-current', String(k === gi)));
      };
      const l = btn('gal__nb gal__nb--l', null, () => setG(gi - 1), t('prevPhoto')); l.appendChild(ico(I.back));
      const r = btn('gal__nb gal__nb--r', null, () => setG(gi + 1), t('nextPhoto')); r.appendChild(ico(I.next));
      const dots = el('div', 'gal__dots');
      photos.forEach((p, k) => { const d = btn('', null, () => setG(k), t('photoN', k + 1)); d.setAttribute('aria-current', String(k === 0)); dots.appendChild(d); });
      add(gal, l, r, dots);
      let sx = null;
      gal.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
      gal.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 40) setG(gi + (dx < 0 ? 1 : -1)); sx = null; });
    }
    main.appendChild(gal);
    // шапка адреса
    const ai = el('div', 'ai');
    const r1 = el('div', 'ai__r');
    const bts = el('div', 'ai__btns');
    const s2 = btn('cb', null, () => share(b), t('share')); s2.appendChild(ico(I.share));
    const phone = PHONE; // номер, на котором WhatsApp и Telegram
    const call = el('a', 'cb'); call.href = telOf(phone); call.setAttribute('aria-label', t('call')); call.appendChild(ico(I.phone));
    add(bts, s2, call, btn('fbtn ai__bk', t('book'), () => openBooking({ branch: id })));
    add(r1, logoSq(16), bts);
    ai.appendChild(r1);
    ai.appendChild(el('h2', 'ai__n', 'Black Boroda'));
    const aa = el('div', 'ai__a');
    const mp = btn('ai__map', t('onMap'), () => goMap(b)); mp.appendChild(ico(I.next));
    add(aa, el('span', null, fullAddr(b.address)), mp);
    ai.appendChild(aa);
    const rt = ratingOf(masters);
    if (rt) { const rr = el('div', 'ai__rt'); add(rr, el('i', null, '★'), ` ${roundRating(rt.avg)} `, el('span', 'muted', `(${rt.count})`)); ai.appendChild(rr); }
    main.appendChild(ai);
    // часы
    const hrs = el('div', 'hrs');
    const hb = btn('hrs__b'); hb.setAttribute('aria-expanded', 'false');
    const ht = el('span', 'hrs__t');
    const h = hoursToday(b);
    const on = openNow(b);
    add(ht, el('span', null, h ? t('openToday', h) : t('closedToday')), el('span', on ? 'on' : 'off', on ? t('openNow') : t('closedNow')));
    add(hb, ico(I.clock), ht, ico(I.down, 'hrs__ch'));
    const wk = el('div', 'hrs__w'); wk.hidden = true;
    const tw = wdOf(today());
    for (let d = 1; d <= 7; d += 1) {
      const x = (b.hours || []).find((q) => q.weekday === d);
      const row = el('div', d === tw ? 'is-today' : null);
      add(row, el('span', null, WD_FULL()[d]), el('span', null, x ? `${x.open}–${x.close}` : t('dayOff')));
      wk.appendChild(row);
    }
    hb.addEventListener('click', () => { wk.hidden = !wk.hidden; hb.setAttribute('aria-expanded', String(!wk.hidden)); });
    add(hrs, hb, wk);
    main.appendChild(hrs);
    // мастера
    const mh = el('h3', 'h3', `${t('tabMasters')} `);
    mh.appendChild(el('small', null, String(masters.length)));
    main.appendChild(mh);
    const mr = el('div', 'mrow');
    masters.forEach((m) => mr.appendChild(masterCard(m, id)));
    main.appendChild(mr);
    // услуги
    const sh3 = el('h3', 'h3 h3--svc', `${t('services')} `);
    sh3.appendChild(el('small', null, String(D.services.length)));
    main.appendChild(sh3);
    const sbox = el('div');
    main.appendChild(sbox);
    const groups = [];
    D.services.forEach((s) => { const c = s.category || t('services'); let g = groups.find((x) => x.name === c); if (!g) { g = { name: c, items: [] }; groups.push(g); } g.items.push(s); });
    const more = btn('lnk lnk--18', t('showAll'), () => { svcAll = true; drawSvc(); });
    const drawSvc = () => {
      sbox.replaceChildren();
      (svcAll ? groups : groups.slice(0, 1)).forEach((g) => {
        sbox.appendChild(el('div', 'sg', g.name));
        const list = el('div', 'sl');
        g.items.forEach((s) => {
          const row = btn('', null, () => openSvc(s.id, id));
          const tx = el('span', 'sl__t');
          const sub = el('span', 'sl__s', svcFrom(s)); sub.appendChild(el('span', null, fmtDur(s.duration)));
          add(tx, el('span', 'sl__n', s.name), sub);
          add(row, img(s._img, null, s.name.slice(0, 1)), tx, ico(I.chev));
          list.appendChild(row);
        });
        sbox.appendChild(list);
      });
      more.hidden = svcAll || groups.length < 2;
    };
    drawSvc();
    main.appendChild(more);
    // контакты
    main.appendChild(el('h3', 'h3', t('contacts')));
    const ct = el('div', 'ct');
    const crow = (href, icoD, icoCls, label, value, ext) => {
      const a = el('a'); a.href = href;
      if (ext) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      const i = el('span', `ct__i ${icoCls}`); i.appendChild(ico(icoD));
      const tx = el('span', 'ct__t'); add(tx, el('small', null, label), el('span', null, value));
      add(a, i, tx, ext ? ico(I.ext, 'ext') : null);
      return a;
    };
    add(ct,
      crow(telOf(phone), I.phone, 'ct__i--ph', t('phone'), phone, false),
      crow('https://t.me/+79293774140', I.tg, 'ct__i--tg', 'Telegram', t('writeTg'), true),
      crow('https://wa.me/79293774140', I.wa, 'ct__i--wa', 'WhatsApp', t('writeWa'), true),
      crow('https://www.instagram.com/blackboroda_barnaul', I.cam, 'ct__i--ig', 'Instagram', '@blackboroda_barnaul', true),
      crow('https://blackboroda.ru', I.web, 'ct__i--web', t('site'), 'blackboroda.ru', true));
    main.appendChild(ct);
    const all = btn('ap__l', t('allAddrBB'), () => go('addr')); all.appendChild(ico(I.chev));
    main.appendChild(all);
    const doc = el('a', 'ap__l ap__l--doc'); doc.href = '/privacy'; add(doc, ico(I.doc), t('terms'));
    main.appendChild(doc);
    // боковая карточка (широкий экран)
    const side = el('aside', 'side');
    side.appendChild(el('div', 'side__n', 'Black Boroda'));
    if (rt) side.appendChild(el('div', null, `★ ${roundRating(rt.avg)} · ${rt.count} ${pl(rt.count, 'ratings')}`));
    side.appendChild(el('div', 'ok', h ? t('openToday', h) : t('closedToday')));
    const near = el('div', 'ok');
    side.appendChild(near);
    if (online() && masters.length) {
      near.textContent = t('searchingFree');
      Promise.all(masters.map((m) => { const sid = shortestService(m); return sid ? nearestFor(m, [sid], id) : null; })).then((list) => {
        const best = list.filter(Boolean).sort((x, y) => (x.date + x.time < y.date + y.time ? -1 : 1))[0];
        near.textContent = best ? t('nearestFree', `${dayLabel(best.date)}, ${best.time}`) : '';
      });
    }
    side.appendChild(btn('fbtn side__bk', t('book'), () => openBooking({ branch: id })));
    const sc = el('a', 'side__call'); sc.href = telOf(phone); add(sc, ico(I.phone), t('call'));
    side.appendChild(sc);
    const sa = el('div', 'side__a');
    const sm = btn('', t('onMap'), () => goMap(b)); sm.appendChild(ico(I.chev));
    add(sa, el('span', null, fullAddr(b.address)), sm);
    side.appendChild(sa);
    add(ap, main, side);
    add(box, back, ap);
    $('#stick-b').onclick = () => openBooking({ branch: id });
  }
  document.addEventListener('click', (e) => { $$('.more').forEach((m) => { if (!m.hidden && !m.parentNode.contains(e.target)) m.hidden = true; }); });

  const linkOf = (b) => `${location.origin}${location.pathname}#addr-${b.id}`;
  let toastT = null;
  function toast(t) {
    let n = $('#toast');
    if (!n) { n = el('div', 'toast'); n.id = 'toast'; n.setAttribute('role', 'status'); document.body.appendChild(n); }
    n.textContent = t; n.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { n.hidden = true; }, 2600);
  }
  function copyLink(b) {
    const url = linkOf(b);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(() => toast(t('copied')), () => toast(t('linkIs', url)));
        return;
      }
    } catch (e) { /* нет доступа */ }
    toast(t('linkIs', url));
  }
  function share(b) {
    const data = { title: `Black Boroda — ${fullAddr(b.address)}`, text: t('shareText'), url: linkOf(b) };
    try {
      if (navigator.share) { navigator.share(data).catch((e) => { if (!e || e.name !== 'AbortError') copyLink(b); }); return; }
    } catch (e) { /* нет доступа */ }
    copyLink(b);
  }

  /* ---------- Работы ---------- */
  const EXTRA_WORKS = Array.from({ length: 19 }, (_, i) => `/img/bb/works/w${pad2(i + 1)}.jpg`);
  const worksAll = () => (D.gallery || [])
    .map((g) => ({ src: g.src, caption: [g.caption, (masterById.get(g.master_id) || {}).name].filter(Boolean).join(' · ') }))
    .concat(EXTRA_WORKS.map((src) => ({ src, caption: '' })));
  function renderWorks() {
    const list = worksAll();
    const g = $('#works'); g.replaceChildren();
    list.forEach((w, i) => {
      const b = btn('', null, () => openLb(list, i), t('openPhoto', i + 1));
      const im = img(w.src, null); im.alt = w.caption || t('workN', i + 1);
      b.appendChild(im);
      g.appendChild(b);
    });
  }
  let lb = null;
  function openLb(list, i) {
    if (!lb) {
      lb = el('div', 'lb'); lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', t('viewPhoto')); lb.hidden = true;
      lb.img = el('img'); lb.cnt = el('span', 'lb__c');
      const x = btn('lb__b lb__x', null, () => closeLb(), t('close')); x.appendChild(ico(I.x));
      const p = btn('lb__b lb__p', null, () => step(-1), t('prevPhoto')); p.appendChild(ico(I.back));
      const n = btn('lb__b lb__n', null, () => step(1), t('nextPhoto')); n.appendChild(ico(I.next));
      add(lb, lb.img, x, p, n, lb.cnt);
      lb.addEventListener('click', (e) => { if (e.target === lb) closeLb(); });
      document.body.appendChild(lb);
      document.addEventListener('keydown', (e) => {
        if (lb.hidden) return;
        if (e.key === 'Escape') closeLb(); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
      });
    }
    const step = (d) => { lb.i = (lb.i + d + lb.list.length) % lb.list.length; draw(); };
    const draw = () => { const w = lb.list[lb.i]; lb.img.src = w.src; lb.img.alt = w.caption || t('workN', lb.i + 1); lb.cnt.textContent = `${lb.i + 1} / ${lb.list.length}`; };
    lb.step = step;
    lb.list = list; lb.i = i; draw();
    lb.hidden = false; document.body.classList.add('is-lock');
  }
  function closeLb() { lb.hidden = true; if (!$$('.ovl').some((o) => !o.hidden)) document.body.classList.remove('is-lock'); }

  /* ---------- Отзывы ---------- */
  let rvPage = 0;
  function starsTxt(n, cls) {
    const s = el('span', cls);
    add(s, el('b', null, '★'.repeat(n)), el('i', null, '★'.repeat(5 - n)));
    s.setAttribute('aria-label', t('rateNof5', n));
    return s;
  }
  function renderReviews() {
    const list = REV.reviews || [];
    const box = $('#rv-box'); box.replaceChildren();
    const sum = el('div', 'rvs');
    const r = el('div', 'rvs__r');
    const l = el('div', 'rvs__l');
    const avg = list.length ? list.reduce((a, x) => a + Number(x.rating || 0), 0) / list.length : 0;
    const big = el('div', 'rvs__big', list.length ? fmtAvg(avg) : '–'); big.appendChild(el('span', null, '/5'));
    add(l, big, el('div', 'rvs__c', `${list.length} ${pl(list.length, 'reviews')}`));
    const bars = el('div', 'rvs__bars');
    for (let n = 5; n >= 1; n -= 1) {
      const k = list.filter((x) => Number(x.rating) === n).length;
      const row = el('div');
      const bar = el('span', 'bar2'); const fill = el('i'); fill.style.width = `${list.length ? Math.round((k / list.length) * 100) : 0}%`; bar.appendChild(fill);
      add(row, starsTxt(n, 'st'), bar);
      bars.appendChild(row);
    }
    add(r, l, bars);
    add(sum, r, el('div', 'rvs__n', t('ratingNote')));
    box.appendChild(sum);
    if (!list.length) { box.appendChild(el('p', 'note', t('noReviews'))); return; }
    const car = el('div', 'car');
    const v = el('div', 'car__v');
    const tr = el('div', 'car__t'); tr.id = 'car-t';
    list.forEach((x) => {
      const c = el('article', 'rc');
      const hd = el('div', 'rc__h');
      const who = el('div'); add(who, el('div', 'rc__n', x.author), el('div', 'rc__d', x.date));
      add(hd, who, starsTxt(Number(x.rating) || 0, 'rc__st'));
      c.appendChild(hd);
      const m = masterById.get(x.master_id);
      if (m) c.appendChild(el('div', 'rc__m', m.name));
      c.appendChild(el('p', 'rc__x', x.text));
      if (x.reply) c.appendChild(el('div', 'rc__re', t('reply', x.reply)));
      tr.appendChild(c);
    });
    v.appendChild(tr);
    const p = btn('car__nb car__nb--l', null, () => { rvPage -= 1; layoutCarousel(); }, t('prevReviews')); p.id = 'car-p'; p.appendChild(ico(I.back));
    const n = btn('car__nb car__nb--r', null, () => { rvPage += 1; layoutCarousel(); }, t('nextReviews')); n.id = 'car-n'; n.appendChild(ico(I.next));
    add(car, v, p, n);
    box.appendChild(car);
    let sx = null;
    v.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
    v.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 40) { rvPage += dx < 0 ? 1 : -1; layoutCarousel(); } sx = null; });
    layoutCarousel();
  }
  function layoutCarousel() {
    const tr = $('#car-t'); if (!tr) return;
    const per = window.innerWidth < 720 ? 1 : 2;
    const max = Math.max(0, Math.ceil(tr.children.length / per) - 1);
    rvPage = Math.max(0, Math.min(rvPage, max));
    tr.style.transform = `translateX(calc(${-rvPage} * (100% + 16px)))`;
    $('#car-p').disabled = rvPage <= 0;
    $('#car-n').disabled = rvPage >= max;
  }
  window.addEventListener('resize', layoutCarousel);
  async function loadReviews() {
    try { REV = await api('/api/reviews?limit=50'); } catch (e) { REV = { reviews: [] }; }
    renderReviews();
  }

  /* ---------- Карта ---------- */
  const MAPZ = [1, 1.5, 2.5, 4, 10, 14, 20, 28];
  const MAPD = { l: 0.64399, t: 0.41844, r: 0.64399 + 0.10478, b: 0.41844 + 0.10477 };
  const M = { z: 14, fx: 0.6964, fy: 0.4708, ready: false, drag: null };
  function mapClamp(z, fx, fy) {
    mapFit();
    const c = $('#mapc'), f = $('#mapi');
    const rx = f.offsetWidth ? c.clientWidth / f.offsetWidth : 1, ry = f.offsetHeight ? c.clientHeight / f.offsetHeight : 1;
    const hx = Math.min(0.5, rx / (2 * z)), hy = Math.min(0.5, ry / (2 * z));
    const b = z > 4 ? MAPD : { l: 0, t: 0, r: 1, b: 1 };
    const cl = (lo, hi, hh, v) => (hi - lo <= 2 * hh ? (lo + hi) / 2 : Math.max(lo + hh, Math.min(hi - hh, v)));
    return [cl(b.l, b.r, hx, fx), cl(b.t, b.b, hy, fy)];
  }
  // Картинка карты всегда сохраняет свои пропорции и закрывает всё окно карты, какого бы размера оно ни было
  function mapFit() {
    const c = $('#mapc'), f = $('#mapi');
    const cw = c.clientWidth, ch = c.clientHeight, A = 1534 / 1300;
    if (!cw || !ch) return;
    let fw = cw, fh = cw / A;
    if (fh < ch) { fh = ch; fw = ch * A; }
    f.style.width = `${fw}px`; f.style.height = `${fh}px`;
    f.style.left = `${(cw - fw) / 2}px`; f.style.top = `${(ch - fh) / 2}px`;
  }
  function mapDraw() {
    mapFit();
    const w = $('#mapw');
    w.style.width = `${M.z * 100}%`; w.style.height = `${M.z * 100}%`;
    w.style.transform = `translate(${-M.fx * 100}%, ${-M.fy * 100}%)`;
    $('#mapc').classList.toggle('is-z', M.z > 1);
    $('#map-in').disabled = M.z >= MAPZ[MAPZ.length - 1];
    $('#map-out').disabled = M.z <= MAPZ[0];
  }
  function mapZoom(z) { M.z = z; [M.fx, M.fy] = mapClamp(z, M.fx, M.fy); mapDraw(); }
  function initMap() {
    if (M.ready) { mapDraw(); return; }
    M.ready = true;
    const keys = renderPins();
    if (keys.length && !M.preset) { M.fx = keys.reduce((a, p) => a + p[0], 0) / keys.length / 100; M.fy = keys.reduce((a, p) => a + p[1], 0) / keys.length / 100; }
    $('#map-in').addEventListener('click', () => mapZoom(MAPZ.find((v) => v > M.z) || MAPZ[MAPZ.length - 1]));
    $('#map-out').addEventListener('click', () => mapZoom(MAPZ.slice().reverse().find((v) => v < M.z) || MAPZ[0]));
    const c = $('#mapc');
    c.addEventListener('pointerdown', (e) => {
      if (M.z <= 1 || e.target.closest('button')) return;
      const f = $('#mapi');
      M.drag = { x: e.clientX, y: e.clientY, fx: M.fx, fy: M.fy, w: f.offsetWidth, h: f.offsetHeight };
      try { c.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      c.classList.add('is-drag');
    });
    c.addEventListener('pointermove', (e) => {
      const d = M.drag; if (!d) return;
      [M.fx, M.fy] = mapClamp(M.z, d.fx - (e.clientX - d.x) / (d.w * M.z), d.fy - (e.clientY - d.y) / (d.h * M.z));
      mapDraw();
    });
    const up = () => { if (M.drag) { M.drag = null; c.classList.remove('is-drag'); } };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    window.addEventListener('resize', () => { if (view === 'map') { [M.fx, M.fy] = mapClamp(M.z, M.fx, M.fy); mapDraw(); } });
    requestAnimationFrame(() => { mapFit(); mapZoom(M.z); });
  }
  function renderPins() {
    const pins = $('#pins'); pins.replaceChildren();
    const keys = [];
    D.branches.forEach((b) => {
      const p = PINS[keyOf(b)]; if (!p) return;
      keys.push(p);
      const pin = btn('pin', null, () => go('page', b.id), `Black Boroda, ${fullAddr(b.address)}`);
      pin.style.left = `${p[0]}%`; pin.style.top = `${p[1]}%`;
      const c = el('span', 'pin__c'); c.appendChild(wordmark(7));
      add(pin, c, el('span', 'pin__t'));
      pins.appendChild(pin);
    });
    $('#map-chip').textContent = `${D.branches.length} ${pl(D.branches.length, 'addresses')}`;
    return keys;
  }
  function goMap(b) {
    const p = PINS[keyOf(b)];
    if (p) { M.preset = true; M.fx = p[0] / 100; M.fy = p[1] / 100; if (M.ready) mapZoom(14); else M.z = 14; }
    go('map');
  }

  /* ---------- Поиск ---------- */
  function initSearch() {
    const q = $('#q'), res = $('#qres'), x = $('#q-x');
    const norm = (t) => String(t).toLowerCase().replace(/ё/g, 'е');
    const close = () => { res.hidden = true; res.replaceChildren(); };
    function run() {
      x.hidden = !q.value;
      const words = norm(q.value).split(/\s+/).filter(Boolean);
      if (!words.length || !D) { close(); return; }
      const hit = (t) => words.every((w) => norm(t).includes(w));
      const groups = [];
      const sv = D.services.filter((s) => hit(`${s.name} ${s._name} ${s.category || ''} ${s._cat || ''}`)).map((s) => ({ t: s.name, s: `${svcFrom(s)} · ${fmtDur(s.duration)}`, img: s._img, go: () => openSvc(s.id, null) }));
      const ms = D.masters.filter((m) => hit(`${m.name} ${m._name} ${m.position || ''} ${m._pos || ''} ${m.specialty || ''} барбер мастер barber usta усто sartarosh сартарош`)).map((m) => ({ t: m.name, s: roleOf(m), img: masterPhoto(m), round: true, go: () => openBooking({ master: m.id }) }));
      const ad = D.branches.filter((b) => hit(`${b.address} ${fullAddr(b.address)} адрес филиал address location manzil суроға`)).map((b) => ({ t: fullAddr(b.address), s: `Black Boroda${hoursToday(b) ? ` · ${hoursToday(b)}` : ''}`, img: galOf(b)[0].src, go: () => go('page', b.id) }));
      if (sv.length) groups.push([t('services'), sv]);
      if (ms.length) groups.push([t('tabMasters'), ms]);
      if (ad.length) groups.push([t('tabAddr'), ad]);
      res.replaceChildren();
      if (!groups.length) res.appendChild(el('div', 'qres__e', t('notFound', q.value.trim())));
      groups.forEach(([name, items]) => {
        res.appendChild(el('div', 'qres__g', name));
        items.forEach((it) => {
          const b = btn('', null, () => { close(); q.value = ''; x.hidden = true; it.go(); });
          b.setAttribute('role', 'option');
          const pic = img(it.img, it.round ? 'is-round' : '', it.t.slice(0, 1));
          const tx = el('span', 'qres__t'); add(tx, el('b', null, it.t), el('span', 's', it.s));
          add(b, pic, tx, ico(I.chev));
          res.appendChild(b);
        });
      });
      res.hidden = false;
    }
    q.addEventListener('input', run);
    q.addEventListener('focus', run);
    q.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    x.addEventListener('click', () => { q.value = ''; x.hidden = true; close(); q.focus(); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.srch')) close(); });
  }

  /* ---------- Тема и язык ---------- */
  function initChrome() {
    applyStatic();
    $$('#lang-m [data-lang]').forEach((b) => b.addEventListener('click', () => { setLang(b.dataset.lang); $('#lang-m').hidden = true; $('#lang-b').setAttribute('aria-expanded', 'false'); }));
    $('#theme').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('bb-theme', next); } catch (e) { /* ignore */ }
      const m = document.querySelector('meta[name="theme-color"]');
      if (m) m.setAttribute('content', next === 'light' ? '#f4f1ea' : '#060606');
    });
    const lb2 = $('#lang-b'), lm = $('#lang-m');
    lb2.addEventListener('click', (e) => { e.stopPropagation(); lm.hidden = !lm.hidden; lb2.setAttribute('aria-expanded', String(!lm.hidden)); });
    document.addEventListener('click', (e) => { if (!lm.hidden && !$('#lang').contains(e.target)) { lm.hidden = true; lb2.setAttribute('aria-expanded', 'false'); } });
    $$('.tab').forEach((t) => t.addEventListener('click', () => go(t.dataset.tab)));
    $$('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
    $('#stick-b').addEventListener('click', () => { if (!$('#stick-b').onclick) openBooking({}); });
    window.addEventListener('hashchange', route);
  }

  /* ---------- Окна ---------- */
  let lastFocus = null;
  function makeOv(dlgCls, label, onBackdrop) {
    const ov = el('div', 'ovl'); ov.hidden = true;
    const dlg = el('div', `dlg${dlgCls ? ` ${dlgCls}` : ''}`);
    dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-label', label);
    ov.appendChild(dlg);
    $('#overlays').appendChild(ov);
    ov.addEventListener('click', (e) => { if (e.target === ov && onBackdrop) onBackdrop(); });
    ov.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeOv(ov); return; }
      if (e.key !== 'Tab') return;
      const f = $$('button:not([disabled]), input:not([disabled]):not(.hp), select, textarea, a[href]', dlg).filter((n) => n.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    return { ov, dlg };
  }
  function openOv(ov) {
    lastFocus = document.activeElement;
    ov.hidden = false; ov.scrollTop = 0;
    document.body.classList.add('is-lock');
    const f0 = $('button, input, select, textarea', ov);
    if (f0) setTimeout(() => f0.focus({ preventScroll: true }), 30);
  }
  function closeOv(ov) {
    ov.hidden = true;
    if (!$$('.ovl').some((o) => !o.hidden) && (!lb || lb.hidden)) document.body.classList.remove('is-lock');
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  /* окно услуги */
  let si = null;
  function openSvc(svcId, branchId) {
    const s = svcById.get(svcId); if (!s) return;
    const bId = branchId || (D.branches[0] && D.branches[0].id);
    if (!si) si = makeOv('dlg--600', t('service'), () => closeOv(si.ov));
    si.dlg.setAttribute('aria-label', s.name);
    si.dlg.replaceChildren();
    const pic = img(s._img, 'si__img');
    const x = btn('x si__x', null, () => closeOv(si.ov), t('close')); x.appendChild(ico(I.x));
    const b = el('div', 'si__b');
    b.appendChild(el('h3', 'si__n', s.name));
    if (s.category) b.appendChild(el('div', 'si__c', s.category));
    const p = el('div', 'si__p'); const tm = el('span'); add(tm, ico(I.clock), fmtDur(s.duration));
    add(p, el('b', null, svcFrom(s)), tm);
    b.appendChild(p);
    const who = (branchId ? mastersAt(branchId) : D.masters).filter((m) => (m.services || []).some((x2) => x2.id === svcId));
    if (who.length) {
      b.appendChild(el('h4', 'si__h', t('whoDoes')));
      const list = el('div', 'si__ms');
      who.forEach((m) => {
        const ms = (m.services || []).find((x2) => x2.id === svcId);
        const row = el('div', 'si__m');
        const tx = el('div', 'si__mt');
        const mx = el('div', 'si__mx');
        const nr = el('span', 'ok');
        add(mx, el('b', null, rub(ms.price)), el('span', 'muted', fmtDur(ms.duration || s.duration)), nr);
        fillNearest(nr, m, branchId || null, [svcId]);
        add(tx, el('div', 'si__mn', m.name), el('div', 'si__mr', roleOf(m)), mx);
        add(row, img(masterPhoto(m), null, m.name.slice(0, 1)), tx, btn('gbtn gbtn--40', t('book'), () => { closeOv(si.ov); openBooking({ branch: branchId || null, master: m.id, services: [svcId] }); }));
        list.appendChild(row);
      });
      b.appendChild(list);
    }
    b.appendChild(btn('fbtn si__bk', t('bookSvc'), () => { closeOv(si.ov); openBooking({ branch: branchId || null, services: [svcId] }); }));
    add(si.dlg, pic, x, b);
    if (!bId) return;
    openOv(si.ov);
  }

  /* окно «связаться» (онлайн-запись выключена) */
  let cn = null;
  function openContact() {
    if (!cn) {
      cn = makeOv('dlg--480', t('book'), () => closeOv(cn.ov));
      const h = el('div', 'rv__h'); const x = btn('x', null, () => closeOv(cn.ov), t('close')); x.appendChild(ico(I.x));
      add(h, el('b', null, t('book')), x);
      const body = el('div', 'cn');
      body.appendChild(el('p', 'note', t('contactIntro')));
      const mk = (href, icoD, icoCls, title, sub, ext) => {
        const a = el('a'); a.href = href;
        if (ext) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
        const i = el('span', `ct__i ${icoCls}`); i.appendChild(ico(icoD));
        const tx = el('span'); add(tx, el('b', null, title), el('small', null, sub));
        add(a, i, tx);
        return a;
      };
      add(body, mk(`tel:${PHONE_RAW}`, I.phone, 'ct__i--ph', t('call'), PHONE, false), mk('https://wa.me/79293774140', I.wa, 'ct__i--wa', 'WhatsApp', t('writeWa'), true), mk('https://t.me/+79293774140', I.tg, 'ct__i--tg', 'Telegram', t('writeTg'), true));
      add(cn.dlg, h, body);
    }
    openOv(cn.ov);
  }

  /* окно «Оставить отзыв» */
  let rv = null;
  function openReview() {
    if (!rv) rv = makeOv('dlg--480', t('leaveReview'), () => closeOv(rv.ov));
    const R = { rating: 0, master: null };
    rv.dlg.replaceChildren();
    rv.dlg.setAttribute('aria-label', t('leaveReview'));
    const h = el('div', 'rv__h'); const x = btn('x', null, () => closeOv(rv.ov), t('close')); x.appendChild(ico(I.x));
    add(h, el('b', null, t('leaveReview')), x);
    const body = el('div', 'rv__b');
    const f1 = el('div', 'rv__f', t('rating'));
    const st = el('div', 'stars'); st.setAttribute('role', 'radiogroup'); st.setAttribute('aria-label', t('rating'));
    const stars = [1, 2, 3, 4, 5].map((n) => { const b = btn('', '★', () => { R.rating = n; stars.forEach((s, k) => { s.classList.toggle('on', k < n); s.setAttribute('aria-checked', String(k === n - 1)); }); }, t('nOf5', n)); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false'); return b; });
    add(st, ...stars); f1.appendChild(st);
    const f2 = el('div', 'rv__f', t('master'));
    const chips = el('div', 'chips');
    const cl = D.masters.map((m) => { const b = btn('', m.name, () => { R.master = m.id; cl.forEach((c) => c.setAttribute('aria-pressed', String(c === b))); }); b.setAttribute('aria-pressed', 'false'); return b; });
    add(chips, ...cl); f2.appendChild(chips);
    const f3 = el('label', 'rv__f', t('name')); const name = el('input', 'rv__in'); name.type = 'text'; name.maxLength = 60; name.autocomplete = 'given-name'; name.placeholder = t('yourNamePh'); f3.appendChild(name);
    const f4 = el('label', 'rv__f', t('review')); const text = el('textarea', 'rv__ta'); text.rows = 4; text.maxLength = 1000; text.placeholder = t('reviewPh'); f4.appendChild(text);
    const hp = el('input', 'hp'); hp.type = 'text'; hp.name = 'website'; hp.tabIndex = -1; hp.autocomplete = 'off'; hp.setAttribute('aria-hidden', 'true');
    const msg = el('p', 'err'); msg.setAttribute('role', 'status'); msg.hidden = true;
    const send = btn('fbtn rv__send', t('send'));
    const cons = el('p', 'cons'); const pa = el('a', null, t('revConsLink')); pa.href = '/privacy'; pa.target = '_blank'; pa.rel = 'noopener';
    add(cons, t('revConsA'), pa, t('revConsB'));
    add(body, f1, f2, f3, f4, hp, msg, send, cons, el('span', 'note', t('afterCheck')));
    add(rv.dlg, h, body);
    const err = (t) => { msg.textContent = t; msg.hidden = false; };
    send.addEventListener('click', async () => {
      if (!R.rating) return err(t('errRate'));
      if (!R.master) return err(t('errMaster'));
      if (name.value.trim().length < 2) return err(t('errName'));
      if (text.value.trim().length < 5) return err(t('errText'));
      send.disabled = true; msg.hidden = true;
      try {
        await postJson('/api/reviews', { master_id: R.master, name: name.value.trim(), rating: R.rating, text: text.value.trim(), consent: true, website: hp.value });
        body.replaceChildren();
        const d = el('div', 'rv__done');
        const i = el('span', 'done__i'); i.appendChild(ico(I.check));
        add(d, i, el('h3', null, t('thanks')), el('span', 'muted', t('willAppear')), btn('fbtn', t('done'), () => closeOv(rv.ov)));
        body.appendChild(d);
      } catch (e) { send.disabled = false; err(e.message); }
    });
    openOv(rv.ov);
  }

  /* ---------- Онлайн-запись ---------- */
  let bk = null;
  let B = null;
  const TITLES = () => ({ addr: t('stepAddr'), svc: t('services'), mas: t('master'), time: t('chooseTime'), conf: t('stepConf'), done: t('done') });
  const eligible = () => mastersAt(B.branch).filter((m) => B.services.every((id) => (m.services || []).some((s) => s.id === id)));
  const priceFor = (m) => B.services.reduce((a, id) => { const s = (m.services || []).find((x) => x.id === id); return a + (s ? Number(s.price) : 0); }, 0);
  const durFor = (m) => B.services.reduce((a, id) => { const s = (m.services || []).find((x) => x.id === id); const g = svcById.get(id); return a + Number(s && s.duration ? s.duration : (g ? g.duration : 0)); }, 0);
  const minTotal = () => B.services.reduce((a, id) => { const s = svcById.get(id); return a + (s ? Number(s.min_price != null ? s.min_price : s.price) : 0); }, 0);
  const curMaster = () => (B.master === 'any' ? masterById.get(B.resolved) : masterById.get(B.master));

  function initBooking() {
    bk = makeOv('dlg--bk', t('bookOnline'), null);
    bk.head = el('div', 'bk__h');
    const cap = el('div', 'cap');
    const cx = btn('', null, () => closeOv(bk.ov), t('close')); cx.appendChild(ico(I.x));
    bk.sep = el('span');
    bk.back = btn('', null, () => back(), t('back')); bk.back.appendChild(ico(I.back));
    add(cap, cx, bk.sep, bk.back);
    bk.title = el('b', 'bk__t');
    bk.next = btn('fbtn bk__n', t('next'), () => next());
    add(bk.head, cap, bk.title, bk.next);
    bk.body = el('div', 'bk__b');
    bk.foot = el('div', 'bk__f');
    add(bk.dlg, bk.head, bk.body, bk.foot);
  }
  function openBooking(pre) {
    if (!D) return;
    if (!online()) { openContact(); return; }
    pre = pre || {};
    B = { step: '', branch: pre.branch || null, services: (pre.services || []).slice(), master: pre.master || null, date: null, time: null, resolved: null, name: B ? B.name : '', cc: B ? B.cc : '+7', phone: B ? B.phone : '', comment: '', err: false, days: {}, slots: {}, done: null };
    if (B.master && !B.branch) { const bs = masterBranches(masterById.get(B.master)); if (bs.length === 1) B.branch = bs[0]; }
    if (!B.branch && D.branches.length === 1) B.branch = D.branches[0].id;
    B.step = !B.branch ? 'addr' : (!B.services.length ? 'svc' : (!B.master ? 'mas' : 'time'));
    render();
    openOv(bk.ov);
  }
  function setStep(s) { B.step = s; render(); }
  function back() { const p = { svc: 'addr', mas: 'svc', time: 'mas', conf: 'time' }[B.step]; if (p) setStep(p); }
  function can() {
    return { addr: !!B.branch, svc: B.services.length > 0, mas: !!B.master, time: !!B.time, conf: true, done: true }[B.step];
  }
  function next() {
    if (!can()) return;
    if (B.step === 'addr') setStep(B.services.length ? (B.master ? 'time' : 'mas') : 'svc');
    else if (B.step === 'svc') { dropIneligible(); setStep(B.master ? 'time' : 'mas'); }
    else if (B.step === 'mas') setStep('time');
    else if (B.step === 'time') setStep('conf');
  }
  function dropIneligible() {
    if (B.master && B.master !== 'any' && !eligible().some((m) => m.id === B.master)) B.master = null;
    B.date = null; B.time = null; B.resolved = null;
  }
  function render() {
    bk.title.textContent = TITLES()[B.step];
    const fit = B.step === 'time' || B.step === 'done';
    bk.dlg.classList.toggle('is-fit', fit); bk.ov.classList.toggle('is-fit', fit);
    const showBack = !['addr', 'done'].includes(B.step);
    bk.back.hidden = !showBack; bk.sep.hidden = !showBack;
    bk.next.hidden = !['addr', 'svc', 'mas', 'time'].includes(B.step);
    bk.next.disabled = !can();
    bk.body.replaceChildren(); bk.body.scrollTop = 0;
    ({ addr: stAddr, svc: stSvc, mas: stMas, time: stTime, conf: stConf, done: stDone })[B.step]();
  }
  function foot(info, right, button) {
    bk.foot.replaceChildren();
    bk.foot.hidden = !info && !button;
    if (info) { const r = el('div', 'bk__i'); add(r, el('span', null, info), el('b', null, right || '')); bk.foot.appendChild(r); }
    if (button) bk.foot.appendChild(button);
  }
  const refresh = () => { bk.next.disabled = !can(); };

  function stAddr() {
    D.branches.forEach((b) => {
      const o = btn('op op--a', null, () => {
        B.branch = b.id;
        if (B.master && B.master !== 'any' && !masterBranches(masterById.get(B.master)).includes(b.id)) B.master = null;
        B.time = null;
        setStep(B.services.length ? (B.master ? 'time' : 'mas') : 'svc');
      });
      o.setAttribute('aria-pressed', String(B.branch === b.id));
      const tx = el('span', 'op__t');
      const h = hoursToday(b);
      add(tx, el('b', null, fullAddr(b.address)), el('span', null, `${h || t('closedToday')} · ${mastersAt(b.id).map((m) => m.name).join(', ')}`));
      add(o, img(galOf(b)[0].src, null), tx);
      bk.body.appendChild(o);
    });
    foot(null);
  }
  function stSvc() {
    const upd = () => { foot(t('selected', B.services.length), B.services.length ? t('from', rub(minTotal())) : ''); refresh(); };
    let cat = null;
    D.services.forEach((x) => {
      if ((x.category || '') !== cat) { cat = x.category || ''; if (cat) bk.body.appendChild(el('div', 'gh', cat)); }
      const on = () => B.services.includes(x.id);
      const o = btn('op op--s', null, () => {
        const i = B.services.indexOf(x.id);
        if (i >= 0) B.services.splice(i, 1); else if (B.services.length < 6) B.services.push(x.id);
        B.time = null;
        o.setAttribute('aria-checked', String(on()));
        upd();
      });
      o.setAttribute('role', 'checkbox'); o.setAttribute('aria-checked', String(on()));
      const tx = el('span', 'op__t'); add(tx, el('b', null, x.name), el('span', null, fmtDur(x.duration)));
      const c = el('span', 'chk'); c.appendChild(ico(I.check));
      add(o, img(x._img, null, x.name.slice(0, 1)), tx, el('b', 'op__p', svcPrice(x)), c);
      bk.body.appendChild(o);
    });
    upd();
  }
  function stMas() {
    const list = eligible();
    foot(null);
    if (!list.length) {
      bk.body.appendChild(el('p', 'bk__msg', t('noMaster')));
      return;
    }
    const pick = (id) => { B.master = id; B.date = null; B.time = null; B.resolved = null; setStep('time'); };
    if (list.length > 1) {
      const o = btn('op op--m', null, () => pick('any'));
      o.setAttribute('aria-pressed', String(B.master === 'any'));
      const tx = el('span', 'op__t'); add(tx, el('b', null, t('anyMaster')), el('span', null, t('anyNote')));
      const sq = logoSq(12); sq.classList.add('ph0');
      add(o, sq, tx, el('span', 'op__p', t('from', rub(Math.min(...list.map(priceFor))))));
      bk.body.appendChild(o);
    }
    list.forEach((m) => {
      const o = btn('op op--m', null, () => pick(m.id));
      o.setAttribute('aria-pressed', String(B.master === m.id));
      const tx = el('span', 'op__t'); add(tx, el('b', null, m.name), el('span', null, `${roleOf(m)}${m.reviews ? ` · ★ ${roundRating(m.rating)}` : ''} · ${fmtDurShort(durFor(m))}`));
      const p = el('span', 'op__p', rub(priceFor(m))); const nr = el('small'); p.appendChild(nr);
      add(o, img(masterPhoto(m), null, m.name.slice(0, 1)), tx, p);
      bk.body.appendChild(o);
      const step = B.step;
      nearestFor(m, B.services, B.branch).then((n) => { if (B && B.step === step) nr.textContent = n ? `${dayLabel(n.date)} ${n.time}` : ''; });
    });
  }
  async function daysOf(m) {
    if (!B.days[m.id]) B.days[m.id] = api(`/api/days?master=${m.id}`).then((r) => r.days);
    return B.days[m.id];
  }
  async function slotsOf(m, date) {
    const key = `${m.id}:${date}`;
    if (!B.slots[key]) {
      B.slots[key] = api(`/api/slots?master=${m.id}&date=${date}&services=${B.services.join(',')}`)
        .then((r) => (r.branch_id && r.branch_id !== B.branch ? [] : r.slots)).catch(() => []);
    }
    return B.slots[key];
  }
  const mastersForTime = () => (B.master === 'any' ? eligible() : [masterById.get(B.master)].filter(Boolean));
  const whenText = () => (B.date ? `${dayLabel(B.date, true)}${B.time ? `, ${B.time}` : ''}` : '');
  const PARTS = [['morning', 0, 720], ['day', 720, 1080], ['evening', 1080, 1440]];
  const partOf = (tm) => { const m = toMin(tm); return PARTS.findIndex((p) => m >= p[1] && m < p[2]); };
  async function stTime() {
    const step = B.step;
    if (!B.filt) B.filt = { parts: [], we: false };
    const loading = el('p', 'bk__msg', t('loadingFree'));
    bk.body.appendChild(loading);
    foot(null);
    let dates;
    try {
      const ms = mastersForTime();
      const all = await Promise.all(ms.map(async (m) => (await daysOf(m)).filter((d) => d.branch_id === B.branch).map((d) => d.date)));
      dates = Array.from(new Set([].concat(...all))).sort().slice(0, 21);
    } catch (e) {
      if (B.step !== step) return;
      loading.textContent = e.message; return;
    }
    if (B.step !== step) return;
    bk.body.replaceChildren();
    if (!dates.length) { bk.body.appendChild(el('p', 'bk__msg', t('noDates'))); return; }
    const slotMap = {};
    const loadDay = async (d) => {
      if (!slotMap[d]) {
        slotMap[d] = Promise.all(mastersForTime().map(async (m) => [m, await slotsOf(m, d)])).then((res) => {
          const map = new Map();
          res.forEach(([m, sl]) => sl.forEach((x) => { if (!map.has(x)) map.set(x, m.id); }));
          return map;
        });
      }
      return slotMap[d];
    };
    // фильтры
    const chips = el('div', 'tf noscroll');
    const chip = (label, icoD, on, click) => { const c = btn('tf__c', null, click); c.setAttribute('aria-pressed', String(on)); add(c, ico(icoD), label); return c; };
    const drawChips = () => {
      chips.replaceChildren(
        ...PARTS.map((p, k) => chip(t(p[0]), [I.sunrise, I.sun, I.sunset][k], B.filt.parts.includes(k), () => {
          const i = B.filt.parts.indexOf(k); if (i >= 0) B.filt.parts.splice(i, 1); else B.filt.parts.push(k);
          drawChips(); drawSlots();
        })),
        chip(t('weekends'), I.cal, B.filt.we, () => { B.filt.we = !B.filt.we; drawChips(); drawDays(); if (B.filt.we && B.date && wdOf(B.date) < 6) { const d = dates.find((x) => wdOf(x) >= 6); if (d) chooseDay(d); } }));
    };
    // карточка записи
    const card = el('div', 'tc');
    const head = el('div', 'tc__h', t('bookingN', 1));
    const when = el('div', 'tc__w');
    const wi = el('span', 'tc__i'); wi.appendChild(ico(I.clock));
    const wt = el('div');
    const wTitle = el('div', 'tc__t');
    const m0 = B.master === 'any' ? null : masterById.get(B.master);
    const wSub = el('div', 'tc__s', t('masterIs', m0 ? m0.name : t('anyLower')));
    add(wt, wTitle, wSub);
    add(when, wi, wt);
    const svLine = el('div', 'tc__sv', `${B.services.map((id) => svcById.get(id).name).join(', ')} · ${fmtDurShort(m0 ? durFor(m0) : B.services.reduce((a2, id) => a2 + Number(svcById.get(id).duration || 0), 0))} · ${m0 ? rub(priceFor(m0)) : t('from', rub(minTotal()))}`);
    const row = el('div', 'tc__d');
    const calBtn = btn('tc__cal', null, null, t('date')); calBtn.appendChild(ico(I.cal));
    const calIn = el('input', 'tc__ci'); calIn.type = 'date'; calIn.min = dates[0]; calIn.max = dates[dates.length - 1]; calIn.tabIndex = -1; calIn.setAttribute('aria-hidden', 'true');
    calBtn.addEventListener('click', () => { try { if (calIn.showPicker) calIn.showPicker(); else calIn.click(); } catch (e) { calIn.click(); } });
    calIn.addEventListener('change', () => { const d = dates.find((x) => x >= calIn.value); if (d) chooseDay(d); });
    const strip = el('div', 'tds noscroll'); strip.setAttribute('role', 'group'); strip.setAttribute('aria-label', t('date'));
    add(row, calBtn, calIn, strip);
    const hint = el('p', 'bk__msg'); hint.hidden = true;
    const grid = el('div', 'tg');
    add(card, head, when, svLine, row, hint, grid);
    add(bk.body, chips, card);
    const drawWhen = () => {
      const m = B.time ? masterById.get(B.resolved) || m0 : m0;
      if (B.time) {
        const d = dateOf(B.date);
        wTitle.textContent = `${WD_CAP()[wdOf(B.date)]}, ${L().dayFmt.replace('{0}', d.getUTCDate()).replace('{1}', MON()[d.getUTCMonth()])}, ${B.time}–${fromMin(toMin(B.time) + (m ? durFor(m) : 30))}`;
        wTitle.classList.remove('is-no');
        wSub.textContent = t('masterIs', m ? m.name : t('anyLower'));
      } else { wTitle.textContent = t('timeNotChosen'); wTitle.classList.add('is-no'); }
      refresh();
    };
    const dots = {};
    const drawDays = () => {
      strip.replaceChildren();
      dates.filter((d) => !B.filt.we || wdOf(d) >= 6).forEach((d) => {
        const b = btn('td', null, () => chooseDay(d)); b.setAttribute('aria-pressed', String(B.date === d));
        const dt = dateOf(d);
        const top = el('span', 'td__t'); add(top, el('b', null, String(dt.getUTCDate())), el('small', null, WD_CAP()[wdOf(d)]));
        const dd = el('span', 'td__d'); dots[d] = dd;
        [0, 1, 2].forEach(() => dd.appendChild(el('i')));
        add(b, top, el('span', 'td__m', `${MON()[dt.getUTCMonth()]}.`), dd);
        strip.appendChild(b);
        loadDay(d).then((map) => { const has = [0, 1, 2].map((k) => Array.from(map.keys()).some((x) => partOf(x) === k)); Array.from(dd.children).forEach((i, k) => i.classList.toggle('on', has[k])); });
      });
    };
    const drawSlots = async () => {
      const d = B.date;
      grid.replaceChildren(); hint.hidden = false; hint.textContent = t('loading');
      const map = await loadDay(d);
      if (B.step !== step || B.date !== d) return;
      const times = Array.from(map.keys()).sort();
      const shown = times.filter((x) => !B.filt.parts.length || B.filt.parts.includes(partOf(x)));
      hint.hidden = !!shown.length; hint.textContent = t('noSlotsDay');
      PARTS.forEach((p, k) => {
        const list = shown.filter((x) => partOf(x) === k);
        if (!list.length) return;
        const g = el('div', 'tg__r');
        const lab = el('span', 'tg__l', t(p[0]));
        const cells = el('div', 'tg__c');
        list.forEach((x) => {
          const b = btn('ts', x, () => {
            B.time = x; B.resolved = map.get(x);
            $$('.ts', grid).forEach((y) => y.setAttribute('aria-pressed', String(y === b)));
            drawWhen();
          });
          b.setAttribute('aria-pressed', String(B.time === x));
          cells.appendChild(b);
        });
        add(g, lab, cells);
        grid.appendChild(g);
      });
    };
    const chooseDay = async (d) => {
      B.date = d; B.time = null; B.resolved = null;
      drawDays(); drawWhen();
      const on = $('.td[aria-pressed=true]', strip); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      await drawSlots();
    };
    drawChips();
    let first = B.date && dates.includes(B.date) ? B.date : null;
    const keepTime = B.time;
    if (!first) {
      for (const d of dates.slice(0, 7)) {
        const map = await loadDay(d);
        if (B.step !== step) return;
        if (map.size) { first = d; break; }
      }
    }
    await chooseDay(first || dates[0]);
    if (keepTime && B.date === first) { const b2 = $$('.ts', grid).find((y) => y.textContent === keepTime); if (b2) b2.click(); }
  }
  function fmtRu(v) {
    let d = String(v).replace(/\D/g, '');
    if (d.length === 11 && (d.startsWith('7') || d.startsWith('8'))) d = d.slice(1);
    d = d.slice(0, 10);
    let out = '';
    if (d.length) out += d.slice(0, 3);
    if (d.length > 3) out += ` ${d.slice(3, 6)}`;
    if (d.length > 6) out += ` ${d.slice(6, 8)}`;
    if (d.length > 8) out += ` ${d.slice(8, 10)}`;
    return out;
  }
  function stConf() {
    const m = curMaster();
    const b = branchById.get(B.branch);
    const dur = durFor(m);
    // мастер
    const c1 = el('div', 'cf cf--m');
    const t1 = el('div'); add(t1, el('div', 'cf__mn', m.name), el('div', 'cf__ma', `Black Boroda, ${fullAddr(b.address)}`));
    add(c1, img(masterPhoto(m), null, m.name.slice(0, 1)), t1);
    // когда и услуги
    const c2 = el('div', 'cf cf--w');
    const wh = el('div', 'cf__wh');
    const st = toMin(B.time);
    add(wh, el('b', null, `${dayLabel(B.date, true)}, ${B.time}–${fromMin(st + dur)}`), el('span', null, fmtDur(dur)));
    const tl = el('div', 'cf__tl');
    B.services.forEach((id) => {
      const s = (m.services || []).find((x) => x.id === id); const g = svcById.get(id);
      const row = el('div', 'tl');
      const l = el('div', 'tl__l'); add(l, el('i'), el('em'));
      const bd = el('div', 'tl__b');
      const x = el('div', 'tl__x');
      const p = el('span'); add(p, ico(I.tag), rub(s ? s.price : g.price));
      const d = el('span'); add(d, ico(I.clock), fmtDurShort(s && s.duration ? s.duration : g.duration));
      add(x, p, d);
      add(bd, el('div', 'tl__n', g.name), x);
      add(row, l, bd);
      tl.appendChild(row);
    });
    const end = el('div', 'tl__end'); const tot = el('span', 'tl__tot'); add(tot, ico(I.tag), rub(priceFor(m)));
    add(end, el('i'), tot);
    tl.appendChild(end);
    const cm = el('div', 'cf__cm'); const com = el('textarea'); com.rows = 1; com.maxLength = 500; com.placeholder = t('comment'); com.setAttribute('aria-label', t('commentLabel')); com.value = B.comment;
    com.addEventListener('input', () => { B.comment = com.value; });
    cm.appendChild(com);
    add(c2, wh, tl, cm);
    // данные
    const c3 = el('div', 'cf cf--d');
    c3.appendChild(el('b', null, t('yourData')));
    const fn = el('label', 'fl', t('name')); const name = el('input', 'in'); name.type = 'text'; name.maxLength = 60; name.autocomplete = 'given-name'; name.placeholder = t('howAddress'); name.value = B.name; fn.appendChild(name);
    const fp = el('div', 'fl'); const plb = el('span', null, t('phone')); plb.id = 'bk-tel-l';
    const row = el('div', 'ph');
    const cc = el('select', 'in'); cc.setAttribute('aria-label', t('countryCode'));
    ['+7', '+992', '+998'].forEach((v) => cc.appendChild(new Option(v, v, false, v === B.cc)));
    const ph = el('input', 'in'); ph.type = 'tel'; ph.inputMode = 'tel'; ph.autocomplete = 'tel-national'; ph.setAttribute('aria-labelledby', 'bk-tel-l'); ph.value = B.phone;
    const setPh = () => { ph.placeholder = cc.value === '+7' ? '900 000 00 00' : '00 000 0000'; };
    setPh();
    cc.addEventListener('change', () => { B.cc = cc.value; setPh(); });
    ph.addEventListener('input', () => { if (cc.value === '+7') ph.value = fmtRu(ph.value); B.phone = ph.value; });
    name.addEventListener('input', () => { B.name = name.value; });
    add(row, cc, ph); add(fp, plb, row);
    const cons = el('p', 'cons');
    const a1 = el('a', null, t('termsLink')); a1.href = '/consent'; a1.target = '_blank'; a1.rel = 'noopener';
    const a2 = el('a', null, t('privacyLink')); a2.href = '/privacy'; a2.target = '_blank'; a2.rel = 'noopener';
    add(cons, t('consA'), a1, t('consAnd'), a2, t('consB'));
    add(c3, fn, fp, cons);
    const hp = el('input', 'hp'); hp.type = 'text'; hp.name = 'website'; hp.tabIndex = -1; hp.autocomplete = 'off'; hp.setAttribute('aria-hidden', 'true');
    const msg = el('p', 'err'); msg.setAttribute('role', 'status'); msg.hidden = true;
    add(bk.body, c1, c2, c3, hp, msg);
    const go2 = btn('fbtn bk__fb', t('book'), async () => {
      B.name = name.value.trim(); B.cc = cc.value;
      const digits = ph.value.replace(/\D/g, '');
      const okName = B.name.length > 1, okPhone = digits.length >= (B.cc === '+7' ? 10 : 9);
      name.classList.toggle('is-err', !okName); ph.classList.toggle('is-err', !okPhone);
      if (!okName || !okPhone) { msg.textContent = t('errNamePhone'); msg.hidden = false; return; }
      const phone = B.cc === '+7'
        ? `+7 (${digits.slice(-10, -7)}) ${digits.slice(-7, -4)}-${digits.slice(-4, -2)}-${digits.slice(-2)}`
        : `${B.cc} ${digits}`;
      go2.disabled = true; msg.hidden = false; msg.className = 'okm'; msg.textContent = t('booking');
      try {
        const r = await postJson('/api/bookings', { name: B.name, phone, master_id: m.id, date: B.date, time: B.time, service_ids: B.services, comment: B.comment.trim(), consent: true, website: hp.value });
        B.done = r.booking || {}; nearCache.clear();
        setStep('done');
      } catch (e) {
        go2.disabled = false; msg.className = 'err'; msg.textContent = e.message;
        if (e.code === 'slot_taken' || e.code === 'booking_rules') { B.slots = {}; B.time = null; setTimeout(() => setStep('time'), 1400); }
      }
    });
    foot(null, null, go2);
  }
  function stDone() {
    const r = B.done || {};
    const m = curMaster();
    const w = el('div', 'done');
    const i = el('span', 'done__i'); i.appendChild(ico(I.check));
    const time = r.start ? `${String(r.start).slice(0, 5)}${r.end ? `–${String(r.end).slice(0, 5)}` : ''}` : B.time;
    const svcs = B.services.map((id) => svcById.get(id).name).join(', ');
    add(w, i, el('h3', null, t('booked')), el('span', 'muted', `Black Boroda, ${fullAddr(branchById.get(B.branch).address)}`),
      el('b', null, `${dayLabel(B.date, true)}, ${time} · ${m ? m.name : (r.master || '')}`),
      el('span', null, `${svcs}${r.total != null ? ` · ${rub(r.total)}` : ''}`),
      el('span', 'note', t('ifPlans', PHONE)));
    bk.body.appendChild(w);
    foot(null, null, btn('fbtn bk__fb', t('done'), () => closeOv(bk.ov)));
  }

  /* ---------- Переключение языка ---------- */
  function localizeData() {
    D.services.forEach((s) => {
      if (s._name == null) { s._name = s.name; s._cat = s.category; s._img = svcImg(s.name); }
      s.name = trData('svc', s._name);
      s.category = s._cat ? trData('cat', s._cat) : s._cat;
    });
    D.masters.forEach((m) => {
      if (m._name == null) { m._name = m.name; m._pos = m.position; }
      m.name = trName(m._name);
      m.position = m._pos ? trData('role', m._pos) : m._pos;
    });
  }
  function applyStatic() {
    const d = L();
    document.documentElement.setAttribute('lang', d.html || 'ru');
    $$('[data-i18n]').forEach((n) => { n.textContent = t(n.dataset.i18n); });
    $$('[data-i18n-ph]').forEach((n) => { n.setAttribute('placeholder', t(n.dataset.i18nPh)); });
    $$('[data-i18n-al]').forEach((n) => { n.setAttribute('aria-label', t(n.dataset.i18nAl)); });
    $$('[data-i18n-alt]').forEach((n) => { n.setAttribute('alt', t(n.dataset.i18nAlt)); });
    const h1 = $('#h1');
    if (h1 && d.h1) {
      h1.replaceChildren();
      d.h1.forEach(([txt, dim], k) => { if (k) h1.appendChild(document.createTextNode(' ')); h1.appendChild(dim ? el('span', 'dim', txt) : document.createTextNode(txt)); });
    }
    $('#lang-code').textContent = d.code || LANG.toUpperCase();
    $$('#lang-m [data-lang]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.lang === LANG)));
  }
  function setLang(code) {
    if (!LANGS.includes(code)) return;
    LANG = code;
    try { localStorage.setItem('bb-lang', code); } catch (e) { /* ignore */ }
    applyStatic();
    if (!D) return;
    localizeData();
    $$('.ovl').forEach((o) => { o.hidden = true; });
    document.body.classList.remove('is-lock');
    if (bk) { bk.ov.remove(); initBooking(); }
    if (cn) { cn.ov.remove(); cn = null; }
    if (si) { si.ov.remove(); si = null; }
    if (rv) { rv.ov.remove(); rv = null; }
    if (lb) { lb.remove(); lb = null; }
    nearCache.clear();
    renderHome();
    mastersDone = false; renderMasters();
    renderWorks();
    renderReviews();
    if (M.ready) renderPins();
    if (view === 'page' && pageId != null) renderPage(pageId);
  }

  /* ---------- Реквизиты ---------- */
  function renderLegal(op) {
    const box = $('#foot-legal');
    if (!op) return;
    const parts = [op.name, op.inn ? `ИНН ${op.inn}` : '', op.ogrn ? `ОГРНИП ${op.ogrn}` : '', op.address].filter(Boolean);
    if (!parts.length) return;
    box.replaceChildren(...parts.map((p) => el('span', null, p)));
    box.hidden = false;
  }

  /* ---------- Запуск ---------- */
  async function boot() {
    initChrome();
    try {
      D = await api('/api/site');
    } catch (e) {
      $('#home-svc').replaceChildren(el('p', 'note', e.message));
      return;
    }
    localizeData();
    D.services.forEach((s) => svcById.set(s.id, s));
    D.masters.forEach((m) => masterById.set(m.id, m));
    D.branches.forEach((b) => branchById.set(b.id, b));
    renderHome();
    renderMasters();
    renderWorks();
    renderLegal(D.operator);
    initSearch();
    initBooking();
    $('#rv-open').addEventListener('click', openReview);
    $('#stick-b').onclick = null;
    route();
    loadReviews();
  }
  boot();
}());
