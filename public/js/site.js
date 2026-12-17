/* Black Boroda: скрипт главной страницы.
 * Данные (мастера, услуги, график, отзывы) приходят с сервера. Тексты, введённые
 * посетителями, вставляются только через textContent — чужой HTML на страницу не попадёт. */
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
  const rub = (n) => `${Number(n).toLocaleString('ru-RU')} ₽`;
  const plural = (n, f) => {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return f[2];
    if (b > 1 && b < 5) return f[1];
    return b === 1 ? f[0] : f[2];
  };
  const fmtDuration = (m) => (m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ''}`);
  const WD = ['', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  const shortAddr = (a) => String(a || '').replace('г. Барнаул, ', '').replace('Красноармейский проспект', 'Красноармейский пр.');

  async function api(path, opts) {
    let res;
    try {
      res = await fetch(path, Object.assign({ headers: { Accept: 'application/json' }, credentials: 'same-origin' }, opts));
    } catch (e) {
      throw new Error('Нет связи с сервером. Проверьте интернет или позвоните нам: +7 (929) 377-41-40.');
    }
    let json = null;
    try { json = await res.json(); } catch (e) { /* пустой ответ */ }
    if (!res.ok || !json || !json.ok) {
      const err = new Error((json && json.message) || 'Не удалось выполнить запрос. Позвоните нам: +7 (929) 377-41-40.');
      err.code = json && json.error;
      throw err;
    }
    return json;
  }
  const postJson = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });

  function showMsg(node, type, text) {
    node.textContent = text || '';
    node.className = 'form__msg' + (type ? ' is-' + type : '');
  }

  /* ---------- Мобильное меню ---------- */
  const menu = $('#menu');
  if (menu) {
    $$('.nav a, .header .btn').forEach((a) => a.addEventListener('click', () => { menu.checked = false; }));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') menu.checked = false; });
  }

  /* ---------- Фото мастера не загрузилось — остаётся заглушка с буквой ---------- */
  $$('.mcard__photo img, .logo__a').forEach((img) => {
    const fail = () => { if (img.classList.contains('logo__a')) img.replaceWith('A'); else img.remove(); };
    img.addEventListener('error', fail);
    if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) fail();
  });

  /* ---------- Карусели: «Работы» (всегда) и «Мастера» (на узком экране) ----------
   * Листаются пальцем, стрелками и точками. Если всё помещается без прокрутки
   * (мастера на широком экране), точки прячутся. */
  function initCarousel(track, btns, dotsBox) {
    if (!track) return;
    const slides = [...track.children];
    if (!slides.length) return;
    const smooth = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
    const step = () => {
      const a = slides[0].getBoundingClientRect();
      const b = slides[1] ? slides[1].getBoundingClientRect() : a;
      return (b.left - a.left) || a.width || 1;
    };
    const dots = slides.map((_, i) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.className = 'carousel__dot';
      d.tabIndex = -1;
      d.addEventListener('click', () => track.scrollTo({ left: i * step(), behavior: smooth() }));
      return d;
    });
    if (dotsBox) dotsBox.replaceChildren(...dots);
    const update = () => {
      const max = track.scrollWidth - track.clientWidth;
      const x = track.scrollLeft;
      if (dotsBox) dotsBox.hidden = max <= 2;
      btns.forEach((b) => { b.disabled = Number(b.dataset.dir) < 0 ? x <= 2 : x >= max - 2; });
      const i = Math.min(slides.length - 1, Math.round(x / step()));
      const active = max > 2 && x >= max - 2 ? slides.length - 1 : i;   // у правого края — последняя точка
      dots.forEach((d, k) => d.classList.toggle('is-active', k === active));
    };
    btns.forEach((b) => b.addEventListener('click', () => {
      track.scrollBy({ left: Number(b.dataset.dir) * step(), behavior: smooth() });
    }));
    track.addEventListener('keydown', (e) => {
      if (e.target !== track || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      track.scrollBy({ left: (e.key === 'ArrowRight' ? 1 : -1) * step(), behavior: smooth() });
    });
    let raf = 0;
    const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(update); };
    track.addEventListener('scroll', later, { passive: true });
    window.addEventListener('resize', later);
    // карточки мастеров меняют высоту, когда раскрываются отзывы, — пересчитать
    track.addEventListener('toggle', later, true);
    update();
  }
  initCarousel($('#works-track'), $$('.carousel__btn'), $('#works-dots'));
  initCarousel($('.team'), [], $('#team-dots'));

  /* ---------- Карта «Как нас найти» ---------- */
  // Фрагменты карты лежат на нашем сервере (public/img/map/, их готовит scripts/make-map.js),
  // поэтому сторонние сервисы и cookie не задействованы и согласие не требуется.
  // Фрагменты раскладываются сеткой так, чтобы метка адреса оказалась в центре рамки.
  const mapBox = $('#map-static');
  const mapTiles = $('#map-tiles');
  const mapEmpty = $('#map-empty');
  const mapLink = $('#map-link');
  const mapCache = {};
  let mapReq = 0;

  async function showMap(key, address) {
    const q = encodeURIComponent(address);
    const yandex = `https://yandex.ru/maps/?text=${q}`;
    if (mapLink) mapLink.href = yandex;
    // Маршрут «Пешком / Транспорт / На машине» к выбранному филиалу: сначала по адресу,
    // а когда карта загрузится — точно к метке по координатам
    const setRoute = (to) => $$('#map-route .route__btn').forEach((a) => { a.href = `https://yandex.ru/maps/?rtext=~${to}&rtt=${a.dataset.rtt}`; });
    setRoute(q);
    if (!mapBox) return;
    mapBox.href = yandex;
    const my = ++mapReq;
    try {
      const meta = mapCache[key] || (mapCache[key] = await fetch(`/img/map/${key}.json`, { cache: 'no-cache' })
        .then((r) => { if (!r.ok) throw new Error('нет карты'); return r.json(); }));
      if (my !== mapReq) return;
      setRoute(`${meta.lat},${meta.lon}`);
      const imgs = [];
      for (let row = 0; row < meta.rows; row += 1) {
        for (let col = 0; col < meta.cols; col += 1) {
          const img = document.createElement('img');
          img.src = `/img/map/${key}/${col}-${row}.png?v=${meta.updated}`;
          img.alt = '';
          img.width = meta.size;
          img.height = meta.size;
          img.decoding = 'async';
          imgs.push(img);
        }
      }
      mapTiles.replaceChildren(...imgs);
      mapTiles.style.setProperty('--cols', meta.cols);
      mapTiles.style.setProperty('--pin-x', `${meta.pinX}px`);
      mapTiles.style.setProperty('--pin-y', `${meta.pinY}px`);
      mapBox.classList.add('is-ready');
      if (mapEmpty) mapEmpty.hidden = true;
    } catch (e) {
      if (my !== mapReq) return;
      delete mapCache[key];
      mapTiles.replaceChildren();
      mapBox.classList.remove('is-ready');
      if (mapEmpty) mapEmpty.hidden = false;
    }
  }

  $$('.map__tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.map__tab').forEach((t) => {
        const on = t === tab;
        t.classList.toggle('is-active', on);
        t.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      showMap(tab.dataset.map, tab.dataset.address);
    });
  });
  // Маршрут «Пешком / Транспорт / На машине»: Яндекс.Карты строят путь от места, где сейчас человек.
  // Если карта уже подготовлена (есть координаты), ведём точно к метке, иначе — по адресу.
  $$('.bento__branch').forEach((card) => {
    fetch(`/img/map/${card.dataset.map}.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((meta) => {
        if (!meta) return;
        card.querySelectorAll('.route__btn').forEach((a) => {
          a.href = `https://yandex.ru/maps/?rtext=~${meta.lat},${meta.lon}&rtt=${a.dataset.rtt}`;
        });
      })
      .catch(() => {});
  });

  // «Сейчас открыто / закрыто» — по времени Барнаула, барбершоп работает ежедневно 10:00–22:00
  (function openStatus() {
    const box = $('#open-status');
    if (!box) return;
    const OPEN = 10;
    const CLOSE = 22;
    const update = () => {
      let h;
      let m;
      try {
        const parts = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Barnaul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
        h = Number(parts.find((p) => p.type === 'hour').value);
        m = Number(parts.find((p) => p.type === 'minute').value);
      } catch (e) { return; }
      const now = h + m / 60;
      const open = now >= OPEN && now < CLOSE;
      box.classList.toggle('is-closed', !open);
      box.lastElementChild.textContent = open
        ? (CLOSE - now <= 1 ? `Открыто · закроемся в ${CLOSE}:00` : 'Сейчас открыто')
        : `Закрыто · откроемся ${now >= CLOSE ? 'завтра ' : ''}в ${OPEN}:00`;
      box.hidden = false;
    };
    update();
    setInterval(update, 60 * 1000);
  })();

  /* ---------- Карманные часы в «Контактах»: время в Барнауле (UTC+7, без перехода на летнее) ---------- */
  (function watch() {
    const svg = $('.watch');
    if (!svg) return;
    const hands = { h: $('.watch__hand--h', svg), m: $('.watch__hand--m', svg), s: $('.watch__hand--s', svg) };
    const local = () => Date.now() / 1000 + 7 * 3600;
    const base = Math.floor(local() / 43200) * 43200;   // начало текущих 12 часов: углы только растут, стрелки не крутятся назад
    let timer = null;
    const tick = () => {
      const t = local() - base;
      hands.h.style.setProperty('--deg', `${(t / 43200) * 360}deg`);
      hands.m.style.setProperty('--deg', `${(Math.floor(t) / 3600) * 360}deg`);
      hands.s.style.setProperty('--deg', `${Math.floor(t) * 6}deg`);
    };
    const start = () => {
      if (timer) return;
      svg.classList.remove('is-running');   // после возврата на вкладку стрелки встают на место без долгой прокрутки
      tick();
      requestAnimationFrame(() => requestAnimationFrame(() => svg.classList.add('is-running')));
      timer = setInterval(tick, 1000);
    };
    const stop = () => { clearInterval(timer); timer = null; };
    // Часы идут, только когда их видно, — не тратим заряд телефона
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => (e.isIntersecting && !document.hidden ? start() : stop())).observe(svg);
      document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else { const r = svg.getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight) start(); } });
    } else {
      start();
    }
    tick();
  })();

  const firstTab = $('.map__tab.is-active') || $('.map__tab');
  if (firstTab) showMap(firstTab.dataset.map, firstTab.dataset.address);

  /* ---------- Данные сайта ---------- */
  let SITE = null;
  const masterById = (id) => SITE && SITE.masters.find((m) => m.id === Number(id));
  const serviceById = (id) => SITE && SITE.services.find((s) => s.id === Number(id));

  function scheduleText(m) {
    const days = m.schedule;
    if (!days.length) return '';
    const byBranch = {};
    days.forEach((d) => { (byBranch[d.address] = byBranch[d.address] || []).push(d.weekday); });
    const hours = `${days[0].start}–${days[0].end}`;
    const range = (wds) => {
      wds.sort((a, b) => a - b);
      if (wds.length === 7) return 'ежедневно';
      if (wds.length > 2 && wds[wds.length - 1] - wds[0] === wds.length - 1) return `${WD[wds[0]]}–${WD[wds[wds.length - 1]]}`;
      return wds.map((w) => WD[w]).join(', ');
    };
    const parts = Object.entries(byBranch).sort((a, b) => b[1].length - a[1].length)
      .map(([addr, wds]) => `${range(wds)} ${shortAddr(addr)}`);
    const off = [1, 2, 3, 4, 5, 6, 7].filter((w) => !days.some((d) => d.weekday === w));
    return `${hours} · ${parts.join(', ')}${off.length ? ` · ${off.map((w) => WD[w]).join(', ')} выходной` : ''}`;
  }

  /* Реквизиты оператора персональных данных в подвале (берутся из .env через /api/site) */
  function renderRequisites(op) {
    const box = $('#footer-legal');
    if (!box || !op) return;
    const parts = {
      name: op.name,
      inn: op.inn && `ИНН ${op.inn}`,
      ogrn: op.ogrn && `${op.ogrn.length === 15 ? 'ОГРНИП' : 'ОГРН'} ${op.ogrn}`,
      address: op.address,
    };
    let any = false;
    Object.entries(parts).forEach(([key, text]) => {
      const span = box.querySelector(`[data-req="${key}"]`);
      if (!span) return;
      span.textContent = text || '';
      span.hidden = !text;
      if (text) any = true;
    });
    box.hidden = !any;
  }

  /* Онлайн-запись выключена (настройка online_booking): вместо формы — карточка
   * с кнопками «Позвонить» и WhatsApp. Ссылки «Записаться» ведут к этой карточке. */
  /* Онлайн-запись выключена (настройка online_booking): блок записи на странице не показываем,
   * а «Записаться» в шапке открывает окно «Позвонить / WhatsApp / Telegram». */
  let bookingOn = true;
  const cDialog = $('#contact-dialog');
  function renderBookingOff() {
    bookingOn = false;
    const box = $('#booking');
    if (box) box.hidden = true;
    const contacts = $('.contacts');
    if (contacts) contacts.classList.add('contacts--single');
    const title = $('#contacts-title');
    if (title) title.textContent = 'Контакты';
  }
  function openContact(trigger) {
    if (!cDialog) return;
    // На компьютере окно появляется прямо под нажатой кнопкой (оттуда же «вырастает»)
    if (trigger && window.matchMedia('(min-width: 641px)').matches) {
      const r = trigger.getBoundingClientRect();
      cDialog.style.setProperty('--cs-top', `${Math.round(r.bottom + 10)}px`);
      cDialog.style.setProperty('--cs-right', `${Math.max(16, Math.round(window.innerWidth - r.right))}px`);
    }
    if (typeof cDialog.showModal === 'function') cDialog.showModal();
    else cDialog.setAttribute('open', '');
  }
  function closeContact() {
    if (!cDialog) return;
    if (typeof cDialog.close === 'function') cDialog.close();
    else cDialog.removeAttribute('open');
  }
  if (cDialog) {
    $('#contact-close') && $('#contact-close').addEventListener('click', closeContact);
    cDialog.addEventListener('click', (e) => {
      if (e.target === cDialog) closeContact();                  // нажатие на фон вокруг окна
      else if (e.target.closest('.contact-action')) setTimeout(closeContact, 300);   // выбрали способ связи
    });
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href="#booking"]');
    if (!a || bookingOn || !cDialog) return;
    e.preventDefault();
    openContact(a);
  });

  function renderSite() {
    renderRequisites(SITE.operator);
    if (SITE.rules && SITE.rules.online_booking === false) renderBookingOff();
    // Круглые кнопки «записаться» на фото мастеров показываются, только когда работает онлайн-запись
    else document.body.classList.add('booking-on');
    // Прайс-лист
    const prices = $('#prices');
    if (prices && SITE.services.length) {
      prices.replaceChildren(...SITE.services.map((s) => {
        const li = el('li');
        li.appendChild(el('span', 'prices__name', s.name));
        const val = s.min_price !== s.max_price ? `от ${rub(s.min_price)}` : rub(s.min_price);
        li.appendChild(el('span', 'prices__val', val));
        return li;
      }));
    }
    // График и рейтинг мастеров
    SITE.masters.forEach((m) => {
      const sch = $(`[data-schedule-for="${m.id}"]`);
      if (sch) sch.textContent = scheduleText(m);
      const r = $(`[data-rating-for="${m.id}"]`);
      if (r) r.textContent = m.reviews ? `★ ${m.rating.toFixed(1).replace('.', ',')} · ${m.reviews} ${plural(m.reviews, ['отзыв', 'отзыва', 'отзывов'])}` : 'Пока нет отзывов — станьте первым.';
    });
    // Списки мастеров в формах
    [$('#master'), $('#review-master')].forEach((sel) => {
      if (!sel || sel.tagName !== 'SELECT') return;
      SITE.masters.forEach((m) => {
        const o = el('option', null, m.name);
        o.value = String(m.id);
        sel.appendChild(o);
      });
    });
  }

  /* ---------- Запись ---------- */
  const form = $('#booking-form');
  const masterSel = $('#master');
  const svcList = $('#svc-list');
  const svcTotal = $('#svc-total');
  const dateSel = $('#date');
  const timeSel = $('#time');
  const branchHint = $('#branch-hint');
  const msg = $('#form-msg');
  let days = [];
  let req = 0;

  const selectedServices = () => $$('input[name="svc"]:checked', svcList).map((i) => Number(i.value));

  function setOptions(sel, items, placeholder) {
    sel.replaceChildren();
    const ph = el('option', null, placeholder);
    ph.value = '';
    sel.appendChild(ph);
    items.forEach(([value, text]) => { const o = el('option', null, text); o.value = value; sel.appendChild(o); });
  }

  function renderServices() {
    const m = masterById(masterSel.value);
    svcList.replaceChildren();
    if (!m) { svcList.appendChild(el('p', 'svc-list__empty', 'Сначала выберите мастера')); return; }
    m.services.forEach((ms) => {
      const s = serviceById(ms.id);
      if (!s) return;
      const row = el('label', 'svc');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.name = 'svc'; cb.value = String(ms.id);
      row.appendChild(cb);
      row.appendChild(el('span', 'svc__name', s.name));
      const meta = el('span', 'svc__meta', rub(ms.price));
      meta.appendChild(el('span', 'svc__dur', fmtDuration(ms.duration)));
      row.appendChild(meta);
      cb.addEventListener('change', () => { if (selectedServices().length > 6) cb.checked = false; updateTotal(); loadSlots(); });
      svcList.appendChild(row);
    });
    updateTotal();
  }

  function updateTotal() {
    const m = masterById(masterSel.value);
    const ids = selectedServices();
    if (!m || !ids.length) { svcTotal.hidden = true; return; }
    let sum = 0, dur = 0;
    ids.forEach((id) => { const ms = m.services.find((x) => x.id === id); if (ms) { sum += ms.price; dur += ms.duration; } });
    svcTotal.replaceChildren(document.createTextNode('Итого: '), el('b', null, rub(sum)), document.createTextNode(` · ${fmtDuration(dur)}`));
    svcTotal.hidden = false;
  }

  async function loadDays() {
    const id = masterSel.value;
    dateSel.disabled = true; timeSel.disabled = true;
    setOptions(dateSel, [], 'Загружаем дни…');
    setOptions(timeSel, [], 'Сначала выберите день');
    branchHint.hidden = true;
    if (!id) return;
    try {
      const r = await api(`/api/days?master=${encodeURIComponent(id)}`);
      if (masterSel.value !== id) return;
      days = r.days;
      setOptions(dateSel, days.map((d) => {
        const [y, mo, da] = d.date.split('-').map(Number);
        const label = new Date(y, mo - 1, da).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
        return [d.date, `${label} — ${shortAddr(d.address)}`];
      }), days.length ? 'Выберите день' : 'Нет свободных дней');
      dateSel.disabled = !days.length;
    } catch (e) {
      setOptions(dateSel, [], 'Не удалось загрузить');
      showMsg(msg, 'error', e.message);
    }
  }

  async function loadSlots() {
    const id = masterSel.value, date = dateSel.value, svcs = selectedServices();
    const my = ++req;
    const prev = timeSel.value;
    timeSel.disabled = true;
    const day = days.find((d) => d.date === date);
    if (day) {
      branchHint.textContent = `В этот день мастер работает по адресу: ${day.address}`;
      branchHint.hidden = false;
    } else branchHint.hidden = true;
    if (!id || !date) { setOptions(timeSel, [], 'Сначала выберите день'); return; }
    if (!svcs.length) { setOptions(timeSel, [], 'Сначала выберите услугу'); return; }
    setOptions(timeSel, [], 'Ищем свободное время…');
    try {
      const r = await api(`/api/slots?master=${encodeURIComponent(id)}&date=${encodeURIComponent(date)}&services=${svcs.join(',')}`);
      if (my !== req) return;
      setOptions(timeSel, r.slots.map((t) => [t, t]), r.slots.length ? 'Выберите время' : 'На этот день мест нет');
      timeSel.disabled = !r.slots.length;
      if (r.slots.includes(prev)) timeSel.value = prev;
    } catch (e) {
      if (my !== req) return;
      setOptions(timeSel, [], 'Не удалось загрузить');
      showMsg(msg, 'error', e.message);
    }
  }

  function pickMaster(id) {
    if (!masterSel || !masterSel.isConnected) return;   // онлайн-запись выключена
    masterSel.value = String(id);
    masterSel.dispatchEvent(new Event('change'));
  }

  if (form) {
    masterSel.addEventListener('change', () => { showMsg(msg, '', ''); renderServices(); loadDays(); });
    dateSel.addEventListener('change', () => { showMsg(msg, '', ''); loadSlots(); });
    $$('.master__book').forEach((a) => a.addEventListener('click', () => pickMaster(a.dataset.masterId)));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showMsg(msg, '', '');
      const f = new FormData(form);
      const body = {
        master_id: Number(masterSel.value) || null,
        service_ids: selectedServices(),
        date: dateSel.value,
        time: timeSel.value,
        name: String(f.get('name') || '').trim(),
        phone: String(f.get('phone') || '').trim(),
        email: String(f.get('email') || '').trim(),
        comment: String(f.get('comment') || '').trim(),
        promo: String(f.get('promo') || '').trim(),
        consent: $('#consent').checked,
        website: String(f.get('website') || ''),
      };
      const digits = body.phone.replace(/\D/g, '');
      if (!body.master_id) return showMsg(msg, 'error', 'Выберите мастера.');
      if (!body.service_ids.length) return showMsg(msg, 'error', 'Выберите хотя бы одну услугу.');
      if (!body.date) return showMsg(msg, 'error', 'Выберите день.');
      if (!body.time) return showMsg(msg, 'error', 'Выберите время.');
      if (body.name.length < 2) return showMsg(msg, 'error', 'Введите имя.');
      if (digits.length < 10 || digits.length > 11) return showMsg(msg, 'error', 'Проверьте телефон: нужно 10–11 цифр.');
      if (!body.consent) return showMsg(msg, 'error', 'Отметьте согласие на обработку персональных данных — без него мы не можем записать вас онлайн.');

      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Записываем…';
      try {
        const r = await postJson('/api/bookings', body);
        const b = r.booking;
        if (!b) throw new Error('Не удалось записаться. Позвоните нам: +7 (929) 377-41-40.');
        const dl = $('#booked-details');
        const rows = [['Дата', b.date], ['Время', `${b.start}–${b.end}`], ['Мастер', b.master], ['Адрес', b.branch], ['Услуги', b.services],
          ['Стоимость', b.discount ? `${rub(b.total)} (скидка ${rub(b.discount)})` : rub(b.total)], ['Номер записи', String(b.id)]];
        dl.replaceChildren(...rows.flatMap(([k, val]) => [el('dt', null, k), el('dd', null, val)]));
        form.hidden = true;
        const booked = $('#booked');
        booked.hidden = false;
        booked.focus();
        form.reset();
      } catch (err) {
        showMsg(msg, 'error', err.message);
        if (err.code === 'slot_taken' || err.code === 'booking_rules' || err.code === 'no_shift') loadSlots();
      } finally {
        btn.disabled = false;
        btn.textContent = 'Записаться';
      }
    });

    $('#booked-again').addEventListener('click', () => {
      $('#booked').hidden = true;
      form.hidden = false;
      renderServices();
      loadDays();
    });
  }

  /* ---------- Отзывы: внутри карточки мастера ---------- */
  // Отзывы о мастере подгружаются, когда посетитель раскрывает «Об Усмане» и т. п.;
  // кнопка «Оставить отзыв» открывает окно с формой, мастер в ней уже выбран.
  const rForm = $('#review-form');
  const rMsg = $('#review-msg');
  const rDialog = $('#review-dialog');
  const loadedFor = new Set();

  function renderReviewsInto(box, reviews) {
    box.replaceChildren();
    if (!reviews.length) return;   // «Пока нет отзывов» уже написано в строке рейтинга
    reviews.forEach((r) => {
      const item = el('article', 'review');
      const head = el('div', 'review__head');
      head.appendChild(el('span', 'review__author', r.author));
      const stars = el('span', 'review__stars', '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating));
      stars.setAttribute('aria-label', `Оценка ${r.rating} из 5`);
      head.appendChild(stars);
      head.appendChild(el('span', 'review__meta', r.date));
      item.appendChild(head);
      item.appendChild(el('p', 'review__text', r.text));
      if (r.reply) {
        const rep = el('div', 'review__reply');
        rep.appendChild(el('b', null, 'Ответ Black Boroda'));
        rep.appendChild(document.createTextNode(r.reply));
        item.appendChild(rep);
      }
      box.appendChild(item);
    });
  }

  async function loadMasterReviews(id, force) {
    const box = $(`[data-reviews-for="${id}"]`);
    if (!box || (loadedFor.has(id) && !force)) return;
    loadedFor.add(id);
    if (!force) box.replaceChildren(el('p', 'reviews__empty', 'Загружаем отзывы…'));
    try {
      const r = await api(`/api/reviews?limit=5&master=${encodeURIComponent(id)}`);
      renderReviewsInto(box, r.reviews);
    } catch (e) {
      loadedFor.delete(id);
      box.replaceChildren(el('p', 'reviews__empty', 'Не удалось загрузить отзывы. Попробуйте позже.'));
    }
  }

  function openReview(id) {
    if (!rDialog || !rForm) return;
    const m = masterById(id);
    $('#review-master').value = String(id);
    $('#review-title').textContent = m ? `Отзыв о мастере ${m.name}` : 'Оставить отзыв';
    showMsg(rMsg, '', '');
    if (typeof rDialog.showModal === 'function') rDialog.showModal();
    else rDialog.setAttribute('open', '');
  }
  function closeReview() {
    if (!rDialog) return;
    if (typeof rDialog.close === 'function') rDialog.close();
    else rDialog.removeAttribute('open');
  }
  if (rDialog) {
    $('#review-close') && $('#review-close').addEventListener('click', closeReview);
    // Нажатие на затемнённый фон вокруг окна закрывает его
    rDialog.addEventListener('click', (e) => { if (e.target === rDialog) closeReview(); });
  }

  function initReviews() {
    $$('.mcard').forEach((card) => {
      const id = card.dataset.masterId;
      const more = card.querySelector('.mcard__more');
      if (more) more.addEventListener('toggle', () => { if (more.open) loadMasterReviews(id); });
    });
    $$('.mcard__review-btn').forEach((b) => b.addEventListener('click', () => openReview(b.dataset.masterId)));
  }

  if (rForm) {
    rForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showMsg(rMsg, '', '');
      const f = new FormData(rForm);
      const body = {
        master_id: Number(f.get('master_id')) || null,
        name: String(f.get('name') || '').trim(),
        rating: Number(f.get('rating') || 0),
        text: String(f.get('text') || '').trim(),
        consent: $('#review-consent').checked,
        website: String(f.get('website') || ''),
      };
      if (!body.master_id) return showMsg(rMsg, 'error', 'Выберите мастера.');
      if (body.name.length < 2) return showMsg(rMsg, 'error', 'Введите имя.');
      if (!body.rating) return showMsg(rMsg, 'error', 'Поставьте оценку от 1 до 5.');
      if (body.text.length < 5) return showMsg(rMsg, 'error', 'Напишите хотя бы пару слов о работе мастера.');
      if (!body.consent) return showMsg(rMsg, 'error', 'Отметьте согласие на публикацию отзыва.');
      const btn = rForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const r = await postJson('/api/reviews', body);
        const masterId = body.master_id;
        rForm.reset();
        $('#review-master').value = String(masterId);
        showMsg(rMsg, 'ok', r.status === 'pending' ? 'Спасибо! Отзыв появится на сайте после проверки.' : 'Спасибо за отзыв!');
        loadMasterReviews(String(masterId), true);
        setTimeout(closeReview, 2500);
      } catch (err) {
        showMsg(rMsg, 'error', err.message);
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* ---------- Оформление в стиле Apple ---------- */
  // iOS Safari включает :active (реакцию в момент касания) только если на странице есть touchstart
  document.addEventListener('touchstart', () => {}, { passive: true });

  // Прозрачная шапка: пока страница вверху, класс is-top убирает подложку.
  // Высоту шапки передаём в CSS, чтобы главный экран точно заезжал под неё.
  (function transparentHeader() {
    const header = $('.header');
    if (!header) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--header-h', `${header.offsetHeight}px`);
    const update = () => header.classList.toggle('is-top', window.scrollY < 8);
    measure();
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', measure);
  })();

  // Блоки мягко появляются, когда до них доходит прокрутка. Без JavaScript всё видно сразу:
  // класс .reveal ставится только здесь.
  (function reveal() {
    if (!('IntersectionObserver' in window)) return;
    const items = $$('.section h2, .prices, .split > *, .team > li, .gallery:not(.gallery--carousel) figure, .gallery--carousel, .bento__card, .map');
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach((node) => {
      const index = node.parentElement ? Array.prototype.indexOf.call(node.parentElement.children, node) : 0;
      node.style.setProperty('--d', `${Math.min(index, 4) * 70}ms`);   // соседние элементы появляются по очереди
      node.classList.add('reveal');
      io.observe(node);
    });
  })();

  /* ---------- Запуск ---------- */
  api('/api/site')
    .then((data) => {
      SITE = data;
      renderSite();
      initReviews();
    })
    .catch((e) => {
      if (msg) showMsg(msg, 'error', 'Онлайн-запись временно недоступна. Запишитесь по телефону +7 (929) 377-41-40.');
      console.error(e);
    });
})();
