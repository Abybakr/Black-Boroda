/* Панель администратора Black Boroda.
 * Все данные вставляются через textContent/DOM, без innerHTML с пользовательскими строками. */
(function () {
  'use strict';

  /* ================= Утилиты ================= */
  const $ = (s, r) => (r || document).querySelector(s);
  function h(tag, attrs, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') n[k] = !!v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) n.append(c instanceof Node ? c : String(c));
    return n;
  }
  const rub = (n) => (n === null || n === undefined ? '—' : `${Number(n).toLocaleString('ru-RU')} ₽`);
  const short = (a) => String(a || '').replace('г. Барнаул, ', '').replace('Красноармейский проспект', 'Красноармейский пр.');
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const ruDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' }); };
  const WD = ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const STATUS = { new: 'Новая', confirmed: 'Подтверждена', completed: 'Выполнена', cancelled: 'Отменена', no_show: 'Неявка' };
  const SOURCE = { site: 'сайт', phone: 'телефон', walk_in: 'без записи', admin: 'администратор' };
  const ROLE = { owner: 'Владелец', admin: 'Администратор', master: 'Мастер' };
  const KIND = { vacation: 'Отпуск', day_off: 'Выходной', sick_leave: 'Больничный', training: 'Обучение' };
  const badge = (st, text) => h('span', { class: `st st--${st}` }, text || STATUS[st] || st);

  async function api(path, opts = {}) {
    const init = { credentials: 'same-origin', headers: { Accept: 'application/json' }, ...opts };
    if (opts.body !== undefined) {
      init.body = JSON.stringify(opts.body);
      init.headers = { ...init.headers, 'Content-Type': 'application/json' };
    }
    if (init.method && init.method !== 'GET') init.headers['X-Requested-With'] = 'fetch';
    let res;
    try { res = await fetch(path, init); } catch (e) { throw new Error('Нет связи с сервером.'); }
    let json = null;
    try { json = await res.json(); } catch (e) { /* пусто */ }
    if (res.status === 401 && !path.endsWith('/login')) { showLogin('Сессия завершена. Войдите снова.'); throw new Error('Сессия завершена.'); }
    if (!res.ok || !json || !json.ok) {
      const err = new Error((json && json.message) || 'Ошибка запроса.');
      err.code = json && json.error;
      if (err.code === 'must_change') { go('profile'); }
      throw err;
    }
    return json;
  }
  const post = (p, body) => api(p, { method: 'POST', body });

  let toastTimer;
  function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  /* Модальное окно: onOk возвращает промис; ошибка показывается внутри окна */
  function modal(title, body, onOk, okText = 'Сохранить') {
    $('#modal-title').textContent = title;
    $('#modal-body').replaceChildren(body);
    $('#modal-msg').textContent = '';
    $('#modal-ok').textContent = okText;
    $('#modal').hidden = false;
    const first = $('#modal-body input, #modal-body select, #modal-body textarea');
    if (first) first.focus();
    return new Promise((resolve) => {
      const close = (v) => { $('#modal').hidden = true; $('#modal-ok').onclick = null; $('#modal-cancel').onclick = null; resolve(v); };
      $('#modal-cancel').onclick = () => close(false);
      $('#modal-ok').onclick = async () => {
        $('#modal-ok').disabled = true;
        try { await onOk(); close(true); } catch (e) { $('#modal-msg').textContent = e.message; } finally { $('#modal-ok').disabled = false; }
      };
    });
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) $('#modal-cancel').click(); });

  const isPhone = () => window.matchMedia('(max-width: 760px)').matches;

  /* На телефоне таблицы показываются карточками: каждой ячейке нужна подпись из заголовка столбца.
   * Подписи расставляются автоматически после любой перерисовки раздела. */
  function labelTables(root) {
    root.querySelectorAll('table').forEach((t) => {
      const ths = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
      if (!ths.length) return;
      t.querySelectorAll('tbody tr').forEach((tr) => {
        if (tr.classList.contains('day-row')) return;
        [...tr.children].forEach((td, i) => { if (ths[i] && !td.dataset.label) td.dataset.label = ths[i]; });
      });
    });
  }
  let labelRaf = 0;
  new MutationObserver(() => { cancelAnimationFrame(labelRaf); labelRaf = requestAnimationFrame(() => { labelTables($('#main')); labelTables($('#modal-body')); }); })
    .observe(document.body, { childList: true, subtree: true });

  const field = (label, input) => h('div', null, h('label', null, label), input);
  // обязательное поле: красная звёздочка после подписи
  const star = () => null;   // красные звёздочки у обязательных полей убраны
  const reqField = (label, input) => { input.required = true; return h('div', null, h('label', null, label, star()), input); };
  const selectOf = (items, value, placeholder) => h('select', null,
    placeholder ? h('option', { value: '' }, placeholder) : null,
    items.map(([v, t]) => h('option', { value: String(v), selected: String(v) === String(value) }, t)));

  /* ================= Состояние ================= */
  let ME = null;
  let META = null;
  let bookingsPoll = null;   // таймер автообновления списка записей
  let current = 'bookings';
  const main = $('#main');

  const TABS = [
    { id: 'bookings', title: 'Записи', roles: ['owner', 'admin', 'master'] },
    { id: 'new', title: 'Новая запись', roles: ['owner', 'admin', 'master'] },
    { id: 'reviews', title: 'Отзывы', roles: ['owner', 'admin'] },
    { id: 'schedule', title: 'График', roles: ['owner', 'admin'] },
    { id: 'services', title: 'Услуги и цены', roles: ['owner', 'admin'] },
    { id: 'clients', title: 'Клиенты', roles: ['owner', 'admin'] },
    { id: 'reports', title: 'Отчёты', roles: ['owner', 'admin'] },
    { id: 'staff', title: 'Сотрудники', roles: ['owner'] },
    { id: 'profile', title: 'Профиль', roles: ['owner', 'admin', 'master'] },
  ];

  function showLogin(text) {
    $('#app-view').hidden = true;
    $('#login-view').hidden = false;
    $('#login-msg').textContent = text || '';
    $('#password').value = '';
    $('#login').focus();
  }

  async function start() {
    try {
      const r = await fetch('/api/admin/me', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const j = await r.json();
      if (!j.ok || !j.me) return showLogin();
      ME = j.me;
    } catch (e) { return showLogin('Нет связи с сервером.'); }
    $('#login-view').hidden = true;
    $('#app-view').hidden = false;
    $('#me-name').textContent = ME.name;
    $('#me-role').textContent = ROLE[ME.role] || ME.role;
    $('#nav').replaceChildren();
    // фильтры и выбранные периоды не должны переходить от одного сотрудника к другому
    Object.assign(bookingFilter, { from: null, to: null, branch: '', master: '', status: '', q: '' });
    weekFrom = null; reportMonth = null; reportDay = null; clientQuery = ''; reviewStatus = 'pending';
    if (ME.must_change) { renderNav(); return go('profile'); }
    try {
      META = await api('/api/admin/meta');
    } catch (e) {
      main.replaceChildren(h('p', { class: 'msg' }, e.message));
      return;
    }
    renderNav();
    const hash = location.hash.slice(1);
    go(TABS.some((t) => t.id === hash && t.roles.includes(ME.role)) ? hash : 'bookings');
  }

  /* Нижнее меню на телефоне: 4 главных раздела + «Ещё» (остальные разделы и выход) */
  const SVGNS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    bookings: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 12h3M8 16h6',
    new: 'M12 5v14M5 12h14',
    schedule: 'M12 7v5l3 2M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z',
    reviews: 'M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z',
    reports: 'M5 20V10M12 20V4M19 20v-7',
    services: 'M4 7h16M4 12h16M4 17h10',
    clients: 'M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    staff: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19v-1a5 5 0 0 1 10 0v1M17 11a2.5 2.5 0 1 0 0-5M21 19v-1a4 4 0 0 0-3-3.9',
    profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21v-1a6 6 0 0 1 12 0v1',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
  };
  function icon(name) {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVGNS, 'path');
    path.setAttribute('d', ICONS[name] || ICONS.more);
    svg.append(path);
    return svg;
  }
  // «Новая запись» не в нижнем меню — для неё круглая кнопка «+» справа внизу
  const PRIMARY = ['bookings', 'schedule', 'reviews', 'reports'];
  function renderTabbar() {
    const mine = TABS.filter((t) => t.roles.includes(ME.role) && !(ME.must_change && t.id !== 'profile'));
    const main4 = PRIMARY.map((id) => mine.find((t) => t.id === id)).filter(Boolean).slice(0, 4);
    const rest = mine.filter((t) => !main4.includes(t));
    const tab = (id, title, onclick) => h('button', { type: 'button', class: 'tabbar__item', 'data-tab': id, onclick },
      icon(id), h('span', null, title), id === 'reviews' ? h('i', { class: 'tabbar__dot', id: 'pending-dot', hidden: true }) : null);
    $('#tabbar').replaceChildren(...main4.map((t) => tab(t.id, t.title.replace('Новая запись', 'Новая'), () => go(t.id))),
      tab('more', 'Ещё', openMore));
    $('#more-name').textContent = ME.name;
    $('#more-role').textContent = ROLE[ME.role] || ME.role;
    $('#more-list').replaceChildren(...rest.map((t) => h('button', { type: 'button', class: 'more__item', 'data-tab': t.id, onclick: () => { closeMore(); go(t.id); } },
      icon(t.id), h('span', null, t.title), t.id === 'reviews' ? h('span', { class: 'badge', id: 'pending-badge-more', hidden: true }) : null)));
    markActive();
  }
  function markActive() {
    document.querySelectorAll('#nav button, #tabbar button, #more-list button').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === current));
    const inMore = !!$(`#more-list button[data-tab="${current}"]`);
    const more = $('#tabbar button[data-tab="more"]');
    if (more) more.classList.toggle('is-active', inMore);
    const fab = $('#fab');
    fab.hidden = !ME || ME.must_change || current === 'new' || !TABS.some((t) => t.id === 'new' && t.roles.includes(ME.role));
  }
  function openMore() {
    const m = $('#more');
    m.hidden = false;
    requestAnimationFrame(() => requestAnimationFrame(() => m.classList.add('is-open')));
  }
  // закрытие с анимацией: лист уезжает вниз, затем прячется
  function closeMore(instant) {
    const m = $('#more');
    if (m.hidden) return;
    m.classList.remove('is-open');
    const box = $('.more__box', m);
    box.style.transform = '';
    m.style.removeProperty('--dim');
    if (instant === true || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { m.hidden = true; return; }
    setTimeout(() => { if (!m.classList.contains('is-open')) m.hidden = true; }, 320);
  }
  $('#more').addEventListener('click', (e) => { if (e.target.id === 'more') closeMore(); });

  /* Смахивание листа вниз (как в iOS): лист идёт за пальцем, вверх — с сопротивлением.
   * Отпустили быстро вниз или утянули больше чем на треть — лист закрывается,
   * иначе мягко возвращается на место. Касание без движения — обычное нажатие кнопки. */
  function sheetSwipe(box, handle, onClose, backdrop) {
    let y0 = 0, dy = 0, dragging = false, id = null, hist = [];
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !isPhone()) return;
      y0 = e.clientY; dy = 0; dragging = false; id = e.pointerId; hist = [[e.timeStamp, e.clientY]];
    });
    handle.addEventListener('pointermove', (e) => {
      if (id !== e.pointerId) return;
      dy = e.clientY - y0;
      if (!dragging) {
        if (Math.abs(dy) < 8) return;              // небольшой порог: дрожание пальца не считается
        dragging = true;
        handle.setPointerCapture(id);
        box.classList.add('is-dragging');
      }
      const off = dy > 0 ? dy : -Math.sqrt(-dy) * 2;   // вверх — тянется с сопротивлением
      box.style.transform = `translateY(${off}px)`;
      if (backdrop) backdrop.style.setProperty('--dim', String(Math.max(0, 1 - off / box.offsetHeight)));
      hist.push([e.timeStamp, e.clientY]);
      if (hist.length > 5) hist.shift();
    });
    const end = (e) => {
      if (id !== e.pointerId) return;
      id = null;
      if (!dragging) return;
      dragging = false;
      box.classList.remove('is-dragging');
      const [t1, yA] = hist[0];
      const [t2, yB] = hist[hist.length - 1];
      const v = t2 > t1 ? ((yB - yA) / (t2 - t1)) * 1000 : 0;          // скорость, px/с
      const projected = dy + (v / 1000) * 0.998 / (1 - 0.998);         // куда «долетит» по инерции
      // после отпускания пальца браузер может прислать click — не даём ему нажать кнопку
      const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, true), 50);
      if (dy > 0 && (projected > box.offsetHeight * 0.35 || v > 700)) {
        box.style.transform = 'translateY(100%)';
        if (backdrop) backdrop.style.setProperty('--dim', '0');
        setTimeout(() => { onClose(); box.style.transform = ''; if (backdrop) backdrop.style.removeProperty('--dim'); }, 260);
      } else {
        box.style.transform = '';
        if (backdrop) backdrop.style.removeProperty('--dim');
      }
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
  sheetSwipe($('.more__box'), $('.more__box'), () => closeMore(true), $('#more'));
  sheetSwipe($('#modal .modal__box'), $('#modal .sheet-grab-zone'), () => $('#modal-cancel').click(), $('#modal'));
  $('#more-logout').addEventListener('click', () => { closeMore(); $('#logout').click(); });
  $('#fab').addEventListener('click', () => go('new'));

  /* Тема: светлая, тёмная или «Авто» — как в настройках телефона. Запоминается на этом устройстве. */
  const THEME_KEY = 'bb_admin_theme';
  const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
  let themeMode = 'light';
  try { themeMode = localStorage.getItem(THEME_KEY) || 'light'; } catch (e) { /* без памяти */ }
  if (!['light', 'dark', 'auto'].includes(themeMode)) themeMode = 'light';
  function applyTheme() {
    const dark = themeMode === 'dark' || (themeMode === 'auto' && darkMq.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#0e0c0b' : '#1e1a17';
    document.querySelectorAll('[data-theme-set]').forEach((b) => b.classList.toggle('is-on', b.dataset.themeSet === themeMode));
  }
  applyTheme();
  darkMq.addEventListener('change', () => { if (themeMode === 'auto') applyTheme(); });
  document.querySelectorAll('.seg--theme').forEach((g) => g.addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-set]');
    if (!b) return;
    themeMode = b.dataset.themeSet;
    try { localStorage.setItem(THEME_KEY, themeMode); } catch (er) { /* без памяти */ }
    applyTheme();
  }));

  /* Размер текста (кнопки «А А А» в «Ещё»): всё увеличивается вместе с текстом и
   * перестраивается под ширину экрана — не нужно водить страницу пальцем, как при щипке.
   * Выбор запоминается на этом телефоне. */
  const ZOOM_KEY = 'bb_admin_text';
  function applyZoom(z) {
    document.documentElement.style.zoom = z === 1 ? '' : String(z);
    document.querySelectorAll('#text-size button').forEach((b) => b.classList.toggle('is-on', Number(b.dataset.z) === z));
  }
  let zoom = 1;
  try { zoom = Number(localStorage.getItem(ZOOM_KEY)) || 1; } catch (e) { /* без памяти */ }
  if (![1, 1.15, 1.3].includes(zoom)) zoom = 1;
  applyZoom(zoom);
  $('#text-size').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    zoom = Number(b.dataset.z);
    applyZoom(zoom);
    try { localStorage.setItem(ZOOM_KEY, String(zoom)); } catch (er) { /* без памяти */ }
  });

  function renderNav() {
    const nav = $('#nav');
    nav.replaceChildren(...TABS.filter((t) => t.roles.includes(ME.role)).map((t) =>
      h('button', { type: 'button', 'data-tab': t.id, class: t.id === current ? 'is-active' : '', onclick: () => go(t.id) },
        h('span', null, t.title), t.id === 'reviews' ? h('span', { class: 'badge', id: 'pending-badge', hidden: true }) : null)));
    renderTabbar();
    if (ME.role !== 'master' && !ME.must_change) refreshPending();
  }
  async function refreshPending() {
    try {
      const r = await api('/api/admin/reviews?status=pending');
      const b = $('#pending-badge');
      if (b) { b.textContent = String(r.reviews.length); b.hidden = !r.reviews.length; }
      const dot = $('#pending-dot');
      if (dot) dot.hidden = !r.reviews.length;
      const bm = $('#pending-badge-more');
      if (bm) { bm.textContent = String(r.reviews.length); bm.hidden = !r.reviews.length; }
    } catch (e) { /* не критично */ }
  }

  function go(id) {
    if (ME && ME.must_change && id !== 'profile') id = 'profile';
    current = id;
    history.replaceState(null, '', '#' + id);
    markActive();
    if (isPhone()) window.scrollTo(0, 0);
    main.replaceChildren(h('p', { class: 'sub' }, 'Загрузка…'));
    const view = VIEWS[id];
    Promise.resolve(view()).catch((e) => main.replaceChildren(h('p', { class: 'msg' }, e.message)));
    main.focus({ preventScroll: true });
  }

  /* ================= Вход и выход ================= */
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    $('#login-msg').textContent = '';
    try {
      await post('/api/admin/login', { login: $('#login').value.trim(), password: $('#password').value });
      $('#password').value = '';
      await start();
    } catch (err) {
      $('#login-msg').textContent = err.message;
    } finally { btn.disabled = false; }
  });
  $('#logout').addEventListener('click', async () => {
    try { await post('/api/admin/logout', {}); } catch (e) { /* всё равно выходим */ }
    ME = null;
    META = null;
    $('#nav').replaceChildren();
    $('#tabbar').replaceChildren();
    $('#fab').hidden = true;
    main.replaceChildren();
    showLogin('Вы вышли из панели.');
  });

  /* ================= Записи ================= */
  const bookingFilter = { from: null, to: null, branch: '', master: '', status: '', q: '' };

  async function viewBookings() {
    if (!bookingFilter.from) { bookingFilter.from = META.today; bookingFilter.to = addDays(META.today, 6); }
    if (ME.role === 'admin' && ME.branch_id && bookingFilter.branch === '') bookingFilter.branch = String(ME.branch_id);
    const f = bookingFilter;
    const from = h('input', { type: 'date', value: f.from });
    const to = h('input', { type: 'date', value: f.to });
    const branch = selectOf(META.branches.map((b) => [b.id, short(b.address)]), f.branch, 'Все филиалы');
    const master = selectOf(META.masters.map((m) => [m.id, m.name]), f.master, 'Все мастера');
    const status = selectOf([['active', 'Новые и подтверждённые'], ...Object.entries(STATUS)], f.status, 'Все статусы');
    const q = h('input', { type: 'search', value: f.q, placeholder: 'Имя или телефон', 'aria-label': 'Поиск по имени или телефону' });
    const box = h('div', { id: 'bookings-box' });
    const apply = () => {
      Object.assign(f, { from: from.value, to: to.value || from.value, branch: branch.value, master: master.value, status: status.value, q: q.value.trim() });
      markQuick();
      loadBookings(box);
    };
    [from, to, branch, master, status].forEach((x) => x.addEventListener('change', apply));
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') apply(); });
    const quick = (label, a, b) => h('button', { class: 'btn btn--small', type: 'button', onclick: () => { from.value = a; to.value = b; apply(); } }, label);
    // На телефоне сверху только быстрые кнопки и поиск, остальные фильтры свёрнуты
    const fmt = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d}.${String(m).padStart(2, '0')}`; };
    const extra = [f.branch && 'филиал', f.master && 'мастер', f.status && 'статус'].filter(Boolean);
    const sumText = `Фильтры · ${f.from === f.to ? fmt(f.from) : `${fmt(f.from)}–${fmt(f.to)}`}${extra.length ? ' · ' + extra.join(', ') : ''}`;
    const quickBox = h('div', { class: 'actions quick' },
      quick('Сегодня', META.today, META.today), quick('Завтра', addDays(META.today, 1), addDays(META.today, 1)), quick('Неделя', META.today, addDays(META.today, 6)));
    // Подсветка переходит на ту быструю кнопку, чей период сейчас выбран (и снимается, если даты заданы вручную)
    const sumEl = h('summary', null, sumText);
    function markQuick() {
      const ranges = [[META.today, META.today], [addDays(META.today, 1), addDays(META.today, 1)], [META.today, addDays(META.today, 6)]];
      [...quickBox.children].forEach((b, i) => {
        const on = f.from === ranges[i][0] && f.to === ranges[i][1];
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      const ex = [f.branch && 'филиал', f.master && 'мастер', f.status && 'статус'].filter(Boolean);
      sumEl.textContent = `Фильтры · ${f.from === f.to ? fmt(f.from) : `${fmt(f.from)}–${fmt(f.to)}`}${ex.length ? ' · ' + ex.join(', ') : ''}`;
    }
    markQuick();
    main.replaceChildren(
      h('h1', null, ME.role === 'master' ? 'Мои записи' : 'Записи'),
      h('div', { class: 'filters filters--top' }, quickBox, h('div', { class: 'search' }, field('Поиск', q))),
      h('details', { class: 'filters-more', open: !isPhone() }, sumEl,
        h('div', { class: 'filters' },
          field('С', from), field('По', to),
          ME.role === 'master' ? null : field('Филиал', branch),
          ME.role === 'master' ? null : field('Мастер', master),
          field('Статус', status))),
      box);
    await loadBookings(box);
    startBookingsPoll(box);
  }

  /* Автообновление «Записей» без перезагрузки страницы: каждые 15 секунд список тихо
   * запрашивается заново и перерисовывается, только если что-то изменилось.
   * Пока вкладка свёрнута или открыто окно (отмена, оплата), запросы не делаются. */
  const POLL_MS = 15 * 1000;
  function startBookingsPoll(box) {
    clearInterval(bookingsPoll);
    const tick = () => {
      if (!box.isConnected) { clearInterval(bookingsPoll); return; }   // ушли в другой раздел
      if (document.hidden || !$('#modal').hidden) return;
      loadBookings(box, true).catch(() => { /* нет сети — попробуем в следующий раз */ });
    };
    bookingsPoll = setInterval(tick, POLL_MS);
    box.refreshNow = tick;
  }
  document.addEventListener('visibilitychange', () => {
    // вернулись на вкладку — обновляем сразу, не дожидаясь таймера
    const box = $('#bookings-box');
    if (!document.hidden && box && box.refreshNow) box.refreshNow();
  });

  // Короткий сигнал о новой записи (браузер разрешает звук после первого клика на странице)
  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.15, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.4);
      o.onended = () => ctx.close();
    } catch (e) { /* без звука */ }
  }

  async function loadBookings(box, silent) {
    const f = bookingFilter;
    const qs = new URLSearchParams({ from: f.from, to: f.to });
    ['branch', 'master', 'status', 'q'].forEach((k) => { if (f[k]) qs.set(k, f[k]); });
    if (!silent) box.replaceChildren(h('p', { class: 'sub' }, 'Загрузка…'));
    const { bookings } = await api('/api/admin/bookings?' + qs);
    // «Отпечаток» списка: если при тихом обновлении ничего не поменялось — не трогаем страницу
    const sig = JSON.stringify(bookings);
    const known = box.knownIds;
    box.knownIds = new Set(bookings.map((b) => b.id));
    if (silent && sig === box.sig) return;
    box.sig = sig;
    const fresh = silent && known ? bookings.filter((b) => !known.has(b.id)) : [];
    if (fresh.length) {
      const b = fresh[0];
      toast(fresh.length === 1
        ? `Новая запись: ${ruDate(b.date)}, ${b.start}${b.master ? ' · ' + b.master : ''}`
        : `Новых записей: ${fresh.length}`);
      beep();
    }
    const freshIds = new Set(fresh.map((b) => b.id));
    if (!bookings.length) { box.replaceChildren(h('div', { class: 'card empty' }, 'Записей нет')); return; }
    const isMaster = ME.role === 'master';
    const rows = [];
    let day = null;
    for (const b of bookings) {
      if (b.date !== day) {
        day = b.date;
        const n = bookings.filter((x) => x.date === day && ['new', 'confirmed', 'completed'].includes(x.status)).length;
        rows.push(h('tr', { class: 'day-row' }, h('td', { colspan: isMaster ? 6 : 8 }, `${ruDate(day)} · записей: ${n}`)));
      }
      const tr = bookingRow(b, isMaster, box);
      if (freshIds.has(b.id)) tr.classList.add('row--fresh');   // подсветка только что появившейся записи
      rows.push(tr);
    }
    const total = bookings.filter((b) => b.status !== 'cancelled' && b.status !== 'no_show').reduce((s, b) => s + b.total_rub, 0);
    box.replaceChildren(
      h('p', { class: 'sub' }, `Найдено: ${bookings.length}${isMaster ? '' : ` · сумма без отмен и неявок: ${rub(total)}`}`),
      h('div', { class: 'table-wrap' }, h('table', { class: 'tbl-bookings' },
        h('thead', null, h('tr', null, h('th', null, 'Время'), isMaster ? null : h('th', null, 'Мастер'), h('th', null, 'Клиент'),
          h('th', null, 'Услуги'), h('th', { class: 'num' }, 'Сумма'), isMaster ? null : h('th', { class: 'num' }, 'Оплачено'),
          h('th', null, 'Статус'), h('th', null, 'Действия'))),
        h('tbody', null, rows))));
  }

  /* Изменение записи: клиент, мастер, дата, время, услуги, комментарий.
   * Свободное время подбирается так же, как при создании, но время самой записи
   * считается свободным (запрос с exclude=<номер>). */
  function editBooking(b, box) {
    const isMaster = ME.role === 'master';
    const master = isMaster
      ? selectOf(META.masters.filter((m) => m.id === ME.master_id).map((m) => [m.id, m.name]), String(ME.master_id))
      : selectOf(META.masters.filter((m) => m.is_active || m.id === b.master_id).map((m) => [m.id, m.name]), String(b.master_id));
    if (isMaster) master.disabled = true;
    const date = h('input', { type: 'date', value: b.date });
    const time = h('select');
    const svcBox = h('div', { class: 'svc-pick' });
    const total = h('p', { class: 'sub' });
    const name = h('input', { maxlength: 60, value: b.client, autocomplete: 'off' });
    const phone = h('input', { type: 'tel', maxlength: 25, value: b.phone || '', autocomplete: 'off' });
    const comment = h('textarea', { rows: 2, maxlength: 500 });
    comment.value = b.comment || '';
    let chosen = new Set(b.service_ids || []);
    let req = 0;
    const picked = () => Array.from(svcBox.querySelectorAll('input:checked')).map((i) => Number(i.value));
    const updTotal = () => {
      const ids = picked();
      const list = META.master_services.filter((x) => String(x.master_id) === master.value && ids.includes(x.service_id));
      total.textContent = ids.length ? `Итого: ${rub(list.reduce((s, x) => s + x.price, 0))} · ${list.reduce((s, x) => s + x.duration, 0)} мин` : '';
    };
    const renderSvcs = () => {
      const list = META.master_services.filter((x) => String(x.master_id) === master.value);
      svcBox.replaceChildren(...(list.length
        ? serviceTiles(master.value, (id) => chosen.has(id), () => { chosen = new Set(picked()); updTotal(); loadSlots(); })
        : [h('p', { class: 'empty' }, 'Мастер не выполняет услуг')]));
      updTotal();
    };
    const loadSlots = async () => {
      const my = ++req;
      const keep = time.value || b.start;
      time.disabled = true;
      if (!date.value || !picked().length) { time.replaceChildren(h('option', { value: '' }, 'Выберите услуги и дату')); return; }
      time.replaceChildren(h('option', { value: '' }, 'Ищем свободное время…'));
      try {
        const r = await api(`/api/admin/slots?master=${master.value}&date=${date.value}&services=${picked().join(',')}&exclude=${b.id}`);
        if (my !== req) return;
        time.replaceChildren(h('option', { value: '' }, r.slots.length ? 'Выберите время' : 'Свободного времени нет'),
          ...r.slots.map((t) => h('option', { value: t, selected: t === keep }, t)));
        time.disabled = !r.slots.length;
      } catch (e) { if (my === req) time.replaceChildren(h('option', { value: '' }, e.message)); }
    };
    master.addEventListener('change', () => { renderSvcs(); loadSlots(); });
    date.addEventListener('change', loadSlots);
    renderSvcs();
    loadSlots();

    const dpE = datePicker(date);
    const body = h('div', { class: 'edit-grid' },
      h('div', null, reqField('Мастер', master), h('label', null, 'Услуги', star()), svcBox, total),
      h('div', null, h('div', { class: 'pair' }, reqField('Дата', dpE.box), reqField('Время', time)), dpE.strip, reqField('Имя клиента', name),
        field('Телефон (по желанию)', phone), field('Комментарий', comment)));
    const boxEl = $('#modal .modal__box');
    boxEl.classList.add('modal__box--wide');
    modal(`Изменить запись №${b.id}`, body, async () => {
      if (!time.value) throw new Error('Выберите время.');
      await api(`/api/admin/bookings/${b.id}`, { method: 'PUT', body: {
        master_id: Number(master.value), date: date.value, time: time.value, service_ids: picked(),
        name: name.value.trim(), phone: phone.value.trim(), comment: comment.value.trim() } });
      toast(`Запись №${b.id} изменена`);
      loadBookings(box);
    }).then(() => boxEl.classList.remove('modal__box--wide'));
  }

  function bookingRow(b, isMaster, box) {
    const act = h('div', { class: 'actions' });
    const btn = (text, fn, cls) => h('button', { class: `btn btn--small ${cls || ''}`, type: 'button', onclick: fn }, text);
    const setStatus = async (status, reason) => {
      await post(`/api/admin/bookings/${b.id}/status`, { status, reason });
      toast(`Запись №${b.id}: ${STATUS[status].toLowerCase()}`);
      loadBookings(box);
    };
    if (b.status === 'new') act.append(btn('Подтвердить', () => setStatus('confirmed').catch((e) => toast(e.message))));
    if (b.status === 'confirmed') {
      act.append(btn('Выполнена', () => setStatus('completed').catch((e) => toast(e.message))));
      act.append(btn('Неявка', () => setStatus('no_show').catch((e) => toast(e.message))));
    }
    if (b.status === 'new' || b.status === 'confirmed') {
      act.append(btn('Изменить', () => editBooking(b, box)));
      act.append(btn('Отменить', () => {
        const reason = h('input', { maxlength: 200 });
        modal(`Отменить запись №${b.id}?`, field('Причина отмены', reason), () => {
          if (!reason.value.trim()) throw new Error('Укажите причину.');
          return setStatus('cancelled', reason.value.trim());
        }, 'Отменить запись');
      }, 'btn--danger'));
    }
    if (!isMaster && b.status === 'completed' && b.paid < b.total_rub) {
      act.append(btn('Оплата', () => {
        const amount = h('input', { type: 'number', min: 1, value: b.total_rub - b.paid });
        const method = selectOf([['cash', 'Наличные'], ['card', 'Карта'], ['sbp', 'СБП']], 'card');
        modal(`Оплата записи №${b.id}`, h('div', null, field('Сумма, ₽', amount), field('Способ', method)), async () => {
          await post(`/api/admin/bookings/${b.id}/payment`, { amount: Number(amount.value), method: method.value });
          toast('Оплата принята');
          loadBookings(box);
        }, 'Принять оплату');
      }));
    }
    if (!isMaster) {
      act.append(btn('История', async () => {
        try {
          const { log } = await api(`/api/admin/bookings/${b.id}/log`);
          const list = h('table', null, h('tbody', null, log.map((l) => h('tr', null, h('td', null, l.at), h('td', null, l.old ? `${STATUS[l.old]} → ${STATUS[l.new]}` : STATUS[l.new]), h('td', null, l.who)))));
          modal(`История записи №${b.id}`, list, async () => {}, 'Закрыть');
        } catch (e) { toast(e.message); }
      }));
    }
    const client = h('div', null, h('div', null, b.client),
      b.phone ? h('a', { class: 'call', href: `tel:${b.phone}` }, b.phone) : h('div', { class: 'sub' }, 'без телефона'));
    if (b.comment) client.append(h('div', { class: 'sub' }, `«${b.comment}»`));
    return h('tr', { class: `bk bk--${b.status}` },
      h('td', { class: 'c-time' }, h('b', null, `${b.start}–${b.end}`), h('div', { class: 'sub' }, short(b.branch))),
      isMaster ? null : h('td', { class: 'c-master' }, b.master),
      h('td', { class: 'c-client' }, client),
      h('td', { class: 'c-svc' }, b.services, h('div', { class: 'sub' }, `№${b.id} · ${SOURCE[b.source] || b.source}`)),
      h('td', { class: 'num c-sum' }, rub(b.total_rub), b.discount_rub ? h('div', { class: 'sub' }, `скидка ${rub(b.discount_rub)}`) : null),
      isMaster ? null : h('td', { class: 'num c-paid' }, b.status === 'completed' ? rub(b.paid) : '—'),
      h('td', { class: 'c-status' }, badge(b.status), b.cancel_reason ? h('div', { class: 'sub' }, b.cancel_reason) : null),
      h('td', { class: 'c-act' }, act.children.length ? act : null));
  }

  /* ================= Новая запись ================= */
  /* Услуги мастера компактным списком по разделам (Стрижки, Борода и бритьё…): всё видно сразу,
   * без прокрутки ленты. Нажатие на строку отмечает услугу, повторное — снимает. */
  function serviceTiles(masterId, isOn, onChange) {
    const mine = META.master_services.filter((x) => String(x.master_id) === String(masterId));
    return META.services.filter((s) => mine.some((x) => x.service_id === s.id)).map((s) => {
      const ms = mine.find((x) => x.service_id === s.id);
      return h('label', { class: 'svc2' },
        h('input', { type: 'checkbox', value: String(s.id), checked: isOn(s.id), onchange: onChange }),
        h('span', { class: 'svc2__text' }, h('span', null, s.name), h('span', { class: 'sub' }, `${rub(ms.price)} · ${ms.duration} мин`)));
    });
  }

  /* Поле даты для записи. Нажатие на дату — маленькое «колесо» дат, как таймер в iPhone:
   * крутите пальцем вверх-вниз, выбранной становится дата в середине. Значок справа —
   * полный календарь телефона. Само поле input[type=date] остаётся (прозрачное, поверх значка). */
  function datePicker(input, days = 90) {
    const ROW = 34;
    const fmt = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' }).replace('.', ''); };
    const text = h('button', { type: 'button', class: 'datebox__text', 'aria-haspopup': 'listbox' });
    const cal = h('span', { class: 'datebox__cal', 'aria-hidden': 'true' });
    const calIcon = document.createElementNS(SVGNS, 'svg');
    calIcon.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(SVGNS, 'path');
    path.setAttribute('d', ICONS.bookings);
    calIcon.append(path);
    cal.append(calIcon);
    input.setAttribute('aria-label', 'Открыть календарь');
    input.addEventListener('click', () => { try { input.showPicker(); } catch (e) { /* откроется сам */ } });
    const field = h('div', { class: 'datebox' }, text, h('span', { class: 'datebox__calwrap' }, cal, input));

    const isos = Array.from({ length: days }, (_, i) => addDays(META.today, i));
    const items = isos.map((iso, i) => h('div', { class: 'wheel__item', role: 'option', 'data-i': String(i) },
      i === 0 ? 'Сегодня' : i === 1 ? 'Завтра' : fmt(iso)));
    const list = h('div', { class: 'wheel__list', role: 'listbox', 'aria-label': 'Дата' }, items);
    const wheel = h('div', { class: 'wheel', hidden: true }, list);
    const box = h('div', { class: 'datewrap' }, field, wheel);

    const sync = () => { text.textContent = input.value ? fmt(input.value) : ''; };
    const idx = () => Math.max(0, Math.min(items.length - 1, Math.round(list.scrollTop / ROW)));
    // чем дальше строка от середины — тем она бледнее и мельче, как у барабана iPhone
    const paint = () => {
      const c = list.scrollTop / ROW;
      items.forEach((it, i) => {
        const d = Math.min(3, Math.abs(i - c));
        it.style.setProperty('--o', String(1 - d * 0.28));
        it.style.setProperty('--s', String(1 - d * 0.07));
        it.classList.toggle('is-on', Math.round(c) === i);
      });
    };
    let settle = 0;
    const commit = () => {
      const iso = isos[idx()];
      if (input.value !== iso) { input.value = iso; input.dispatchEvent(new Event('change', { bubbles: true })); }
    };
    list.addEventListener('scroll', () => {
      requestAnimationFrame(paint);
      clearTimeout(settle);
      settle = setTimeout(commit, 140);   // палец отпущен и барабан остановился — дата выбрана
    }, { passive: true });
    list.addEventListener('click', (e) => {
      const it = e.target.closest('.wheel__item');
      if (!it) return;
      const i = Number(it.dataset.i);
      if (i === idx()) { close(); return; }   // нажали на дату в середине — готово
      list.scrollTo({ top: i * ROW, behavior: 'smooth' });
    });
    const outside = (e) => { if (!box.contains(e.target)) close(); };
    function open() {
      wheel.hidden = false;
      field.classList.add('is-open');
      const i = Math.max(0, isos.indexOf(input.value));
      list.scrollTop = i * ROW;
      paint();
      document.addEventListener('pointerdown', outside, true);
    }
    function close() {
      clearTimeout(settle);
      commit();
      wheel.hidden = true;
      field.classList.remove('is-open');
      document.removeEventListener('pointerdown', outside, true);
    }
    text.addEventListener('click', () => (wheel.hidden ? open() : close()));
    input.addEventListener('change', sync);
    sync();
    return { box, strip: null };
  }

  /* Кто «я» среди мастеров для владельца и администратора (у мастера это всегда он сам):
   * 1) мастер, которого этот сотрудник выбирал в прошлый раз на этом устройстве;
   * 2) мастер с тем же именем, что у учётной записи (логин usman → мастер Усман). */
  const MY_MASTER_KEY = 'bb_admin_my_master_';
  const LAT = { a: 'а', b: 'б', v: 'в', g: 'г', d: 'д', e: 'е', z: 'з', i: 'и', y: 'й', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о',
    p: 'п', r: 'р', s: 'с', t: 'т', u: 'у', f: 'ф', h: 'х', c: 'ц', w: 'в', x: 'кс', j: 'дж', q: 'к' };
  const toCyr = (t) => String(t || '').toLowerCase()
    .replace(/shch/g, 'щ').replace(/sh/g, 'ш').replace(/ch/g, 'ч').replace(/zh/g, 'ж').replace(/kh/g, 'х')
    .replace(/ya/g, 'я').replace(/yu/g, 'ю').replace(/yo/g, 'ё').replace(/[a-z]/g, (ch) => LAT[ch] || ch);
  const sameName = (a, b) => toCyr(a).replace(/ё/g, 'е') === toCyr(b).replace(/ё/g, 'е');
  function myMasterId() {
    const active = META.masters.filter((m) => m.is_active);
    let saved = null;
    try { saved = localStorage.getItem(MY_MASTER_KEY + ME.login); } catch (e) { /* без памяти */ }
    if (saved && active.some((m) => String(m.id) === saved)) return Number(saved);
    const byName = active.find((m) => sameName(m.name, ME.name) || sameName(m.name, ME.login));
    return byName ? byName.id : null;
  }

  function viewNew() {
    // Новые записи заблокированы настройкой admin_booking: вместо формы — только сообщение
    if (META.admin_booking === false) {
      main.replaceChildren(h('h1', null, 'Новая запись'),
        h('div', { class: 'card empty' }, 'Новая запись временно заблокирована.'));
      return;
    }
    // Мастер записывает клиентов только к себе: в списке один он, и выбор заблокирован
    // (сервер всё равно подставит мастера из сессии, даже если запрос подменить).
    const isMaster = ME.role === 'master';
    const master = isMaster
      ? selectOf(META.masters.filter((m) => m.id === ME.master_id).map((m) => [m.id, m.name]), String(ME.master_id))
      : selectOf(META.masters.filter((m) => m.is_active).map((m) => [m.id, m.name]), '', 'Выбрать');
    if (isMaster) master.disabled = true;
    // Мастера — отдельными кнопками в один ряд; сам список остаётся скрытым и хранит выбор
    master.hidden = true;
    const mBtns = (isMaster ? META.masters.filter((m) => m.id === ME.master_id) : META.masters.filter((m) => m.is_active)).map((m) =>
      h('button', { class: 'btn mpick__b', type: 'button', 'data-id': String(m.id), 'aria-pressed': 'false', disabled: isMaster,
        onclick: () => { if (master.value === String(m.id)) return; master.value = String(m.id); master.dispatchEvent(new Event('change')); } }, m.name));
    const mpick = h('div', { class: 'mpick', role: 'group', 'aria-label': 'Мастер' }, mBtns, master);
    mpick.style.setProperty('--n', String(Math.max(1, mBtns.length)));
    const markMaster = () => mBtns.forEach((b) => { const on = b.dataset.id === master.value; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    const svcBox = h('div', { class: 'svc-pick' });
    const total = h('p', { class: 'sub' });
    const date = h('input', { type: 'date', value: META.today });
    const time = h('select', { disabled: true }, h('option', { value: '' }, ''));
    const name = h('input', { maxlength: 60, autocomplete: 'off' });
    const phone = h('input', { type: 'tel', maxlength: 25, autocomplete: 'off' });
    const email = h('input', { type: 'email', maxlength: 120, autocomplete: 'off' });
    const comment = h('textarea', { rows: 2, maxlength: 500 });
    const source = selectOf([['phone', 'По телефону'], ['walk_in', 'Без записи (пришёл сам)'], ['admin', 'Другое']], 'phone');
    const msg = h('p', { class: 'msg' });
    const picked = () => Array.from(svcBox.querySelectorAll('input:checked')).map((i) => Number(i.value));
    let req = 0;

    const renderSvcs = () => {
      const was = picked();
      const onChange = () => { updTotal(); loadSlots(); };
      // мастер не выбран — показываем все услуги, которые делает хоть один мастер (цена базовая)
      const tiles = master.value
        ? serviceTiles(master.value, (id) => was.includes(id), onChange)
        : META.services.filter((sv) => META.master_services.some((x) => x.service_id === sv.id && META.masters.some((m) => m.id === x.master_id && m.is_active)))
          .map((sv) => h('label', { class: 'svc2' },
            h('input', { type: 'checkbox', value: String(sv.id), checked: was.includes(sv.id), onchange: onChange }),
            h('span', { class: 'svc2__text' }, h('span', null, sv.name), h('span', { class: 'sub' }, `${rub(sv.price)} · ${sv.duration} мин`))));
      svcBox.replaceChildren(...(tiles.length ? tiles : [h('p', { class: 'empty' }, 'Нет услуг')]));
      updTotal();
      loadSlots();
    };
    const updTotal = () => {
      const ids = picked();
      const list = master.value
        ? META.master_services.filter((x) => String(x.master_id) === master.value && ids.includes(x.service_id))
        : META.services.filter((x) => ids.includes(x.id));
      total.textContent = ids.length ? `Итого: ${master.value ? '' : 'от '}${rub(list.reduce((s, x) => s + x.price, 0))} · ${list.reduce((s, x) => s + x.duration, 0)} мин` : '';
    };
    /* Время видно сразу, без выбора мастера и услуг: пока мастер не выбран, показываем время,
     * свободное хотя бы у одного мастера; пока не выбраны услуги — время для самой короткой услуги
     * мастера. Кто свободен в выбранное время, запоминаем, чтобы при записи без выбора мастера
     * подставить первого свободного. */
    let freeAt = new Map();
    const loadSlots = async () => {
      const my = ++req;
      const keep = time.value;
      if (!date.value) { time.replaceChildren(h('option', { value: '' }, '')); return; }
      const ids = picked();
      const cands = (master.value ? META.masters.filter((m) => String(m.id) === master.value) : META.masters.filter((m) => m.is_active))
        .map((m) => {
          const mine = META.master_services.filter((x) => x.master_id === m.id);
          if (ids.length) return ids.every((id) => mine.some((x) => x.service_id === id)) ? [m.id, ids] : null;
          const shortest = mine.slice().sort((a, b) => a.duration - b.duration)[0];
          return shortest ? [m.id, [shortest.service_id]] : null;
        }).filter(Boolean);
      time.disabled = false;
      time.replaceChildren(h('option', { value: '' }, 'Ищем…'));
      try {
        const res = await Promise.all(cands.map(([mid, sv]) => api(`/api/admin/slots?master=${mid}&date=${date.value}&services=${sv.join(',')}`)
          .then((r) => [mid, r.slots || []]).catch(() => [mid, []])));
        if (my !== req) return;
        freeAt = new Map();
        res.forEach(([mid, sl]) => sl.forEach((t) => { if (!freeAt.has(t)) freeAt.set(t, []); freeAt.get(t).push(mid); }));
        const times = [...freeAt.keys()].sort();
        time.replaceChildren(h('option', { value: '' }, times.length ? '' : 'Нет свободного'), ...times.map((t) => h('option', { value: t }, t)));
        if (keep && freeAt.has(keep)) time.value = keep;
      } catch (e) { msg.textContent = e.message; }
    };
    master.addEventListener('change', () => {
      try { localStorage.setItem(MY_MASTER_KEY + ME.login, master.value); } catch (e) { /* без памяти */ }
      markMaster();
      renderSvcs();
    });
    date.addEventListener('change', loadSlots);
    // Владелец или администратор, который сам стрижёт: его мастер выбран сразу, но его можно сменить
    if (!isMaster) {
      const mine = myMasterId();
      if (mine) master.value = String(mine);
    }
    markMaster();
    renderSvcs();   // услуги и время показываем сразу, даже если мастер ещё не выбран

    const submit = h('button', { class: 'btn btn--primary', type: 'button', onclick: async () => {
      msg.textContent = ''; msg.className = 'msg';
      // Новые записи заблокированы настройкой admin_booking (сервер тоже не даст создать запись)
      if (META.admin_booking === false) {
        msg.textContent = 'Новая запись временно заблокирована.';
        toast('Новая запись временно заблокирована');
        return;
      }
      submit.disabled = true;
      try {
        // мастер не выбран — записываем к первому, кто свободен в это время
        const mid = master.value || (time.value && freeAt.has(time.value) ? String(freeAt.get(time.value)[0]) : '');
        const r = await post('/api/admin/bookings', { master_id: Number(mid), service_ids: picked(), date: date.value, time: time.value,
          name: name.value.trim(), phone: phone.value.trim(), email: email.value.trim(), comment: comment.value.trim(), source: source.value });
        msg.className = 'msg is-ok';
        msg.textContent = `Запись №${r.id} создана и подтверждена.`;
        [name, phone, email, comment].forEach((x) => { x.value = ''; });
        markExtra();
        loadSlots();
      } catch (e) { msg.textContent = e.message; } finally { submit.disabled = false; }
    } }, 'Записать клиента');

    // Телефон, e-mail и комментарий — по желанию, поэтому свёрнуты в одну строку
    const extraSum = h('summary', null, 'Телефон, e-mail, комментарий');
    const extra = h('details', { class: 'form-more' }, extraSum,
      field('Телефон', phone), field('E-mail', email), field('Комментарий', comment));
    const markExtra = () => {
      const filled = [phone.value.trim() && 'телефон', email.value.trim() && 'e-mail', comment.value.trim() && 'комментарий'].filter(Boolean);
      extraSum.dataset.filled = filled.length ? `✓ ${filled.length}` : '';
      extraSum.title = filled.length ? `Заполнено: ${filled.join(', ')}` : 'По желанию';
    };
    [phone, email, comment].forEach((x) => x.addEventListener('input', markExtra));
    markExtra();
    submit.classList.add('form-submit');

    const dp = datePicker(date);
    main.replaceChildren(
      h('div', { class: 'card card--form' },
        h('h1', { class: 'card__title' }, isMaster ? 'Записать клиента к себе' : 'Новая запись'),
        reqField('Мастер', mpick),
        reqField('Имя клиента', name),
        h('div', { class: 'grid2' },
          h('div', null, h('label', null, 'Услуги', star()), svcBox, total),
          h('div', null,
            h('div', { class: 'pair' }, reqField('Дата', dp.box), reqField('Время', time)),
            dp.strip,
            extra, field('Источник', source))),
        submit, msg));
  }

  /* ================= Отзывы ================= */
  let reviewStatus = 'pending';
  /* Отзывы: у вкладок — сколько отзывов в каждой; каждый отзыв — отдельная карточка.
   * Ответ спрятан под кнопкой «Ответить», есть готовые фразы в одно касание.
   * Отклонённый отзыв можно опубликовать позже, опубликованный — скрыть с сайта. */
  const REPLY_TEMPLATES = [
    'Спасибо за отзыв! Будем рады видеть вас снова.',
    'Спасибо! Передадим ваши слова мастеру.',
    'Простите за неудобства. Мы разберёмся и сделаем выводы.',
  ];
  const RV_TABS = [['pending', 'На проверке'], ['published', 'Опубликованные'], ['rejected', 'Отклонённые'], ['', 'Все']];
  const RV_EMPTY = { pending: 'Новых отзывов нет — всё проверено.', published: 'Опубликованных отзывов пока нет.', rejected: 'Отклонённых отзывов нет.', '': 'Отзывов пока нет.' };

  async function viewReviews() {
    const { reviews: all } = await api('/api/admin/reviews');
    const count = { pending: 0, published: 0, rejected: 0, '': all.length };
    all.forEach((r) => { count[r.status] += 1; });
    const list = reviewStatus ? all.filter((r) => r.status === reviewStatus) : all;
    const tabs = h('div', { class: 'chips', role: 'tablist' }, RV_TABS.map(([v, t]) =>
      h('button', { class: `btn btn--small chip ${reviewStatus === v ? 'is-on' : ''}`, type: 'button', role: 'tab', 'aria-selected': reviewStatus === v ? 'true' : 'false',
        onclick: () => { reviewStatus = v; viewReviews(); } },
      t, count[v] ? h('span', { class: `chip__n ${v === 'pending' ? 'chip__n--hot' : ''}` }, String(count[v])) : null)));
    const box = h('div', { class: 'rv-list' },
      list.length ? list.map(reviewCard) : h('div', { class: 'card empty' }, RV_EMPTY[reviewStatus]));
    main.replaceChildren(h('h1', null, 'Отзывы'), tabs, box);
  }

  function reviewCard(r) {
    const card = h('article', { class: `card rv rv--${r.status}` });
    const done = async (status, reply, text) => {
      const body = {};
      if (status) body.status = status;
      if (reply !== undefined) body.reply = reply;
      await post(`/api/admin/reviews/${r.id}`, body);
      toast(text);
      refreshPending();
      // карточка плавно уходит из списка, потом список обновляется
      if (status && reviewStatus && status !== reviewStatus) {
        card.classList.add('is-leaving');
        setTimeout(viewReviews, 260);
      } else viewReviews();
    };
    const act = (label, cls, fn) => h('button', { class: `btn ${cls || ''}`, type: 'button', onclick: (e) => {
      e.currentTarget.disabled = true;
      fn().catch((er) => { toast(er.message); e.currentTarget.disabled = false; });
    } }, label);

    // ответ: показ готового ответа или редактор с готовыми фразами
    const replyBox = h('div', { class: 'rv__reply' });
    let editor = null;
    const showReply = () => {
      editor = null;
      replyBox.replaceChildren(r.reply
        ? h('div', { class: 'rv__answer' }, h('div', { class: 'rv__answer-t' }, 'Ответ барбершопа'), h('p', null, r.reply),
          h('button', { class: 'btn btn--link rv__link', type: 'button', onclick: openEditor }, 'Изменить ответ'))
        : h('button', { class: 'btn btn--link rv__link', type: 'button', onclick: openEditor }, '+ Ответить на отзыв'));
    };
    function openEditor() {
      const ta = h('textarea', { rows: 3, maxlength: 1000, 'aria-label': 'Ответ на отзыв' });
      ta.value = r.reply || '';
      editor = ta;
      replyBox.replaceChildren(h('div', { class: 'rv__editor' },
        h('div', { class: 'rv__tpl' }, REPLY_TEMPLATES.map((t) => h('button', { class: 'btn btn--small', type: 'button', onclick: () => { ta.value = t; ta.focus(); } }, t))),
        ta,
        h('div', { class: 'rv__row' },
          act('Сохранить ответ', 'btn--primary', () => done(null, ta.value.trim(), ta.value.trim() ? 'Ответ сохранён' : 'Ответ удалён')),
          h('button', { class: 'btn', type: 'button', onclick: showReply }, 'Отмена'))));
      ta.focus();
    }
    showReply();
    const replyNow = () => (editor ? editor.value.trim() : undefined);   // ответ уходит вместе с публикацией, если его начали писать

    const actions = h('div', { class: 'rv__row rv__actions' },
      r.status !== 'published' ? act('Опубликовать', 'btn--primary', () => done('published', replyNow(), 'Отзыв опубликован на сайте')) : null,
      r.status === 'pending' ? act('Отклонить', 'btn--danger', () => done('rejected', replyNow(), 'Отзыв отклонён — его можно вернуть во вкладке «Отклонённые»')) : null,
      r.status === 'published' ? act('Скрыть с сайта', 'btn--danger', () => done('rejected', undefined, 'Отзыв скрыт с сайта')) : null);

    const initial = (r.author || '?').trim().charAt(0).toUpperCase();
    card.append(
      h('div', { class: 'rv__head' },
        h('span', { class: 'rv__ava', 'aria-hidden': 'true' }, initial),
        h('div', { class: 'rv__who' }, h('b', null, r.author),
          h('span', { class: 'sub' }, `мастер ${r.master} · ${r.created.slice(0, 10)}${r.booking_id ? ` · визит №${r.booking_id}` : ''}`)),
        reviewStatus ? null : badge(r.status, { pending: 'На проверке', published: 'Опубликован', rejected: 'Отклонён' }[r.status])),
      h('div', { class: 'rv__stars', 'aria-label': `Оценка ${r.rating} из 5` },
        h('span', { class: 'rv__on' }, '★'.repeat(r.rating)), h('span', { class: 'rv__off' }, '★'.repeat(5 - r.rating))),
      h('p', { class: 'rv__text' }, r.text),
      replyBox,
      actions);
    return card;
  }

  /* ================= График ================= */
  let weekFrom = null;
  async function viewSchedule() {
    if (!weekFrom) weekFrom = META.today;
    const to = addDays(weekFrom, 6);
    const data = await api(`/api/admin/schedule?from=${weekFrom}&to=${to}`);
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekFrom, i));
    const masters = META.masters.filter((m) => m.is_active);
    const grid = h('div', { class: 'week' });
    grid.style.gridTemplateColumns = `120px repeat(7, minmax(110px, 1fr))`;
    grid.append(h('div', { class: 'hd' }, 'Мастер'), ...days.map((d) => h('div', { class: 'hd' }, ruDate(d))));
    for (const m of masters) {
      grid.append(h('div', { class: 'hd' }, m.name));
      for (const d of days) {
        const cell = h('div');
        const sh = data.shifts.find((s) => s.master_id === m.id && s.date === d);
        if (sh) {
          cell.append(h('button', { class: 'shift', type: 'button', onclick: () => editShift(sh) },
            h('b', null, `${sh.start}–${sh.end}`), h('span', { class: 'sub' }, short(sh.branch)), h('div', { class: 'sub' }, `записей: ${sh.bookings}`)));
        } else cell.append(h('span', { class: 'sub' }, 'выходной'));
        data.time_off.filter((t) => t.master_id === m.id && t.starts.slice(0, 10) <= d && t.ends.slice(0, 10) >= d && !(t.ends.slice(0, 10) === d && t.ends.slice(11) === '00:00'))
          .forEach((t) => cell.append(h('div', { class: 'off' }, `${KIND[t.kind]} ${t.starts.slice(0, 10) === d ? t.starts.slice(11) : '00:00'}–${t.ends.slice(0, 10) === d ? t.ends.slice(11) : '24:00'}`)));
        grid.append(cell);
      }
    }
    const offRows = data.time_off.map((t) => h('tr', null, h('td', null, t.master), h('td', null, KIND[t.kind]), h('td', null, `${t.starts} — ${t.ends}`),
      h('td', null, t.comment || ''), h('td', null, h('button', { class: 'btn btn--small btn--danger', type: 'button', onclick: async () => {
        await api(`/api/admin/time-off/${t.id}`, { method: 'DELETE' }).catch((e) => toast(e.message));
        viewSchedule();
      } }, 'Удалить'))));

    main.replaceChildren(h('h1', null, 'График мастеров'),
      h('div', { class: 'filters' },
        h('button', { class: 'btn', type: 'button', onclick: () => { weekFrom = addDays(weekFrom, -7); viewSchedule(); } }, '← Неделя'),
        h('button', { class: 'btn', type: 'button', onclick: () => { weekFrom = META.today; viewSchedule(); } }, 'Сегодня'),
        h('button', { class: 'btn', type: 'button', onclick: () => { weekFrom = addDays(weekFrom, 7); viewSchedule(); } }, 'Неделя →'),
        h('button', { class: 'btn btn--primary', type: 'button', onclick: addTimeOff }, 'Добавить отпуск или выходной')),
      grid,
      h('p', { class: 'hint' }, 'Нажмите на смену, чтобы изменить часы или филиал. Чтобы мастер не работал в какой-то день, добавьте выходной: смены по недельному графику создаются автоматически.'),
      h('h2', null, 'Отпуска, выходные, обучение на этой неделе'),
      data.time_off.length ? h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null, offRows))) : h('p', { class: 'sub' }, 'Нет'),
      h('h2', null, 'Недельный график'),
      templateEditor(data.template));
  }

  function editShift(sh) {
    const start = h('input', { type: 'time', value: sh.start, step: 900 });
    const end = h('input', { type: 'time', value: sh.end, step: 900 });
    const branch = selectOf(META.branches.map((b) => [b.id, short(b.address)]), sh.branch_id);
    modal(`${sh.master}, ${ruDate(sh.date)}`, h('div', { class: 'grid3' }, field('Начало', start), field('Конец', end), field('Филиал', branch)), async () => {
      await post(`/api/admin/shifts/${sh.id}`, { start: start.value, end: end.value, branch_id: Number(branch.value) });
      toast('Смена изменена');
      viewSchedule();
    });
  }

  function addTimeOff() {
    const master = selectOf(META.masters.filter((m) => m.is_active).map((m) => [m.id, m.name]), '', 'Выберите мастера');
    const kind = selectOf(Object.entries(KIND), 'day_off');
    const fromD = h('input', { type: 'date', value: META.today });
    const fromT = h('input', { type: 'time', step: 900 });
    const toD = h('input', { type: 'date', value: META.today });
    const toT = h('input', { type: 'time', step: 900 });
    const comment = h('input', { maxlength: 200 });
    modal('Отсутствие мастера', h('div', null, field('Мастер', master), field('Тип', kind),
      h('div', { class: 'grid2' }, field('С даты', fromD), field('Время (пусто — с начала дня)', fromT), field('По дату', toD), field('Время (пусто — до конца дня)', toT)),
      field('Комментарий (виден только сотрудникам)', comment)), async () => {
      if (!master.value) throw new Error('Выберите мастера.');
      await post('/api/admin/time-off', { master_id: Number(master.value), kind: kind.value, from_date: fromD.value, from_time: fromT.value || null,
        to_date: toD.value || fromD.value, to_time: toT.value || null, comment: comment.value });
      toast('Отсутствие добавлено');
      viewSchedule();
    }, 'Добавить');
  }

  function templateEditor(template) {
    const wrap = h('div');
    const masterSel = selectOf(META.masters.filter((m) => m.is_active).map((m) => [m.id, m.name]), META.masters[0] && META.masters[0].id);
    const body = h('tbody');
    const render = () => {
      const mid = Number(masterSel.value);
      body.replaceChildren(...[1, 2, 3, 4, 5, 6, 7].map((wd) => {
        const t = template.find((x) => x.master_id === mid && x.weekday === wd);
        const on = h('input', { type: 'checkbox', checked: !!t });
        const br = selectOf(META.branches.map((b) => [b.id, short(b.address)]), t ? t.branch_id : META.branches[0].id);
        const s = h('input', { type: 'time', value: t ? t.start : '10:00', step: 900 });
        const e = h('input', { type: 'time', value: t ? t.end : '22:00', step: 900 });
        const tr = h('tr', null, h('td', null, h('label', { class: 'check' }, on, WD[wd])), h('td', null, br), h('td', null, s), h('td', null, e));
        tr.dataset.wd = wd;
        tr.get = () => (on.checked ? { weekday: wd, branch_id: Number(br.value), start: s.value, end: e.value } : null);
        return tr;
      }));
    };
    masterSel.addEventListener('change', render);
    render();
    const save = h('button', { class: 'btn btn--primary', type: 'button', onclick: async () => {
      const days = Array.from(body.children).map((tr) => tr.get()).filter(Boolean);
      try {
        const r = await api(`/api/admin/template/${masterSel.value}`, { method: 'PUT', body: { days } });
        toast(`График сохранён. Перестроено смен: ${r.removed}`);
        viewSchedule();
      } catch (e) { toast(e.message); }
    } }, 'Сохранить график');
    wrap.append(h('div', { class: 'card' }, h('div', { class: 'filters' }, field('Мастер', masterSel)),
      h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'День'), h('th', null, 'Филиал'), h('th', null, 'С'), h('th', null, 'До'))), body)),
      h('p', { class: 'hint' }, 'Изменения применяются к будущим дням. Дни, на которые уже есть записи, не меняются — их правьте вручную в сетке выше.'), save));
    return wrap;
  }

  /* ================= Услуги и цены ================= */
  async function viewServices() {
    META = await api('/api/admin/meta');
    const rows = META.services.map((s) => {
      const price = h('input', { type: 'number', min: 0, value: s.price });
      const dur = h('input', { type: 'number', min: 15, step: 15, value: s.duration });
      const active = h('input', { type: 'checkbox', checked: s.is_active });
      const save = h('button', { class: 'btn btn--small', type: 'button', onclick: async () => {
        try { await post(`/api/admin/services/${s.id}`, { price: Number(price.value), duration: Number(dur.value), active: active.checked }); toast('Сохранено'); } catch (e) { toast(e.message); }
      } }, 'Сохранить');
      return h('tr', null, h('td', { class: 's-name' }, h('b', null, s.name), h('div', { class: 'sub' }, s.category)), h('td', null, price), h('td', null, dur), h('td', { class: 's-on' }, h('label', { class: 'check' }, active, h('span', { class: 's-on__t' }, 'На сайте'))), h('td', { class: 's-save' }, save));
    });
    const masters = META.masters.filter((m) => m.is_active);
    const matrix = META.services.map((s) => h('tr', null, h('td', null, s.name), ...masters.map((m) => {
      const ms = META.master_services.find((x) => x.master_id === m.id && x.service_id === s.id);
      const on = h('input', { type: 'checkbox', checked: !!ms });
      const own = h('input', { type: 'number', min: 0, placeholder: String(s.price), value: ms && ms.own_price !== null ? ms.own_price : '' });
      own.style.width = '90px';
      const save = async () => {
        try {
          await post('/api/admin/master-services', { master_id: m.id, service_id: s.id, enabled: on.checked, price: own.value === '' ? null : Number(own.value), duration: ms ? ms.own_duration : null });
          toast(`${m.name}: сохранено`);
        } catch (e) { toast(e.message); }
      };
      on.addEventListener('change', save);
      own.addEventListener('change', save);
      return h('td', null, h('div', { class: 'actions' }, on, own));
    })));
    main.replaceChildren(h('h1', null, 'Услуги и цены'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'tbl-svc' }, h('thead', null, h('tr', null, h('th', null, 'Услуга'), h('th', null, 'Цена, ₽'), h('th', null, 'Минут'), h('th', null, 'На сайте'), h('th', null, ''))), h('tbody', null, rows))),
      h('h2', null, 'Кто из мастеров выполняет услугу'),
      h('p', { class: 'hint' }, 'Галочка — мастер выполняет услугу. В поле можно указать цену мастера, если она отличается от базовой (пусто — базовая цена).'),
      h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Услуга'), ...masters.map((m) => h('th', null, m.name)))), h('tbody', null, matrix))));
  }

  /* ================= Клиенты ================= */
  let clientQuery = '';
  async function viewClients() {
    const q = h('input', { type: 'search', value: clientQuery, placeholder: 'Имя или телефон', 'aria-label': 'Поиск по имени или телефону' });
    const box = h('div');
    const search = async () => {
      clientQuery = q.value.trim();
      const { clients } = await api('/api/admin/clients?q=' + encodeURIComponent(clientQuery));
      box.replaceChildren(clients.length ? h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Клиент'), h('th', { class: 'num' }, 'Визитов'), h('th', { class: 'num' }, 'Неявок'), h('th', { class: 'num' }, 'Потратил'), h('th', null, 'Последний визит'), h('th', null, ''))),
        h('tbody', null, clients.map((c) => h('tr', null,
          h('td', null, c.name, h('div', { class: 'sub' }, c.phone + (c.email ? ` · ${c.email}` : ''))),
          h('td', { class: 'num' }, c.visits), h('td', { class: 'num' }, c.no_shows), h('td', { class: 'num' }, rub(c.spent)),
          h('td', null, c.last_visit || '—', c.blocked ? h('div', null, badge('no_show', 'онлайн-запись закрыта')) : null),
          h('td', null, h('button', { class: 'btn btn--small', type: 'button', onclick: () => openClient(c.id) }, 'Открыть'))))))) : h('div', { class: 'card empty' }, 'Не найдено'));
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') search().catch((er) => toast(er.message)); });
    main.replaceChildren(h('h1', null, 'Клиенты'), h('div', { class: 'filters' }, field('Поиск', q),
      h('button', { class: 'btn', type: 'button', onclick: () => search().catch((e) => toast(e.message)) }, 'Найти')), box);
    await search();
  }

  async function openClient(id) {
    const { client: c, visits } = await api(`/api/admin/clients/${id}`);
    const notes = h('textarea', { rows: 3, maxlength: 500 });
    notes.value = c.notes || '';
    const blocked = h('input', { type: 'checkbox', checked: c.blocked });
    const body = h('div', null,
      h('p', null, h('b', null, c.name), ' · ', c.phone, c.email ? ` · ${c.email}` : ''),
      h('p', { class: 'sub' }, `Клиент с ${c.created}. Согласие на обработку данных: ${c.consent_at}.`),
      field('Заметки (видны только сотрудникам)', notes),
      h('label', { class: 'check' }, blocked, 'Закрыть онлайн-запись (например, после неявок)'),
      h('h3', null, 'Визиты'),
      visits.length ? h('table', null, h('tbody', null, visits.map((v) => h('tr', null, h('td', null, v.at), h('td', null, v.master), h('td', null, v.services), h('td', null, badge(v.status)))))) : h('p', { class: 'sub' }, 'Визитов нет'),
      h('p', { class: 'hint' }, 'По запросу клиента его персональные данные можно удалить: история визитов останется для учёта, но без имени и телефона.'),
      h('button', { class: 'btn btn--small btn--danger', type: 'button', onclick: () => anonymize(c) }, 'Удалить персональные данные'));
    await modal('Карточка клиента', body, async () => {
      await post(`/api/admin/clients/${id}`, { notes: notes.value, blocked: blocked.checked });
      toast('Сохранено');
      viewClients();
    });
  }

  function anonymize(c) {
    const confirmInput = h('input', { placeholder: 'удалить' });
    modal('Удалить персональные данные?', h('div', null,
      h('p', null, `Имя, телефон, e-mail и заметки клиента «${c.name}» будут удалены без возможности восстановления. Это действие выполняется по заявлению клиента (ст. 21 152-ФЗ).`),
      field('Для подтверждения введите слово «удалить»', confirmInput)), async () => {
      if (confirmInput.value.trim().toLowerCase() !== 'удалить') throw new Error('Введите «удалить» для подтверждения.');
      await post(`/api/admin/clients/${c.id}/anonymize`, {});
      toast('Персональные данные удалены');
      viewClients();
    }, 'Удалить данные');
  }

  /* ================= Отчёты ================= */
  let reportMonth = null;
  let reportDay = null;            // null = сегодня (дату присылает сервер)
  const METHOD = { cash: 'наличные', card: 'карта', sbp: 'СБП' };
  const kpi = (v, t) => h('div', { class: 'kpi' }, h('b', null, v), h('span', null, t));

  /* Блок «Выручка за день»: получено денег, способы оплаты, визиты и разбивка по мастерам */
  function daySection(d) {
    const isToday = d.date === META.today;
    const total = d.paid.reduce((s, x) => s + x.sum, 0);
    const done = d.masters.reduce((s, x) => s + x.done, 0);
    const planned = d.masters.reduce((s, x) => s + x.planned, 0);
    const expected = d.masters.reduce((s, x) => s + x.expected, 0);
    const cnt = Object.fromEntries(d.counts.map((x) => [x.status, x.n]));
    const methods = d.paid.length
      ? d.paid.map((x) => `${METHOD[x.method] || x.method}: ${rub(x.sum)} (${x.n})`).join(' · ')
      : 'Оплат за этот день нет';
    const rows = d.masters.filter((x) => x.done || x.planned || x.paid || x.expected);
    const dayInput = h('input', { type: 'date', value: d.date, onchange: (e) => { reportDay = e.target.value || null; viewReports(); } });
    return [
      h('h2', null, isToday ? 'Выручка за сегодня' : `Выручка за ${ruDate(d.date)}`),
      h('div', { class: 'filters' }, field('День', dayInput),
        isToday ? null : h('div', { class: 'actions' }, h('button', { class: 'btn btn--small', type: 'button', onclick: () => { reportDay = null; viewReports(); } }, 'Сегодня'))),
      h('div', { class: 'kpis' },
        kpi(rub(total), isToday ? 'получено сегодня' : 'получено за день'),
        kpi(String(done), 'визитов выполнено'),
        kpi(String(planned), isToday ? 'ещё ожидается' : 'не закрыто (новые и подтверждённые)'),
        kpi(rub(expected), 'стоимость записей дня'),
        kpi(String((cnt.cancelled || 0) + (cnt.no_show || 0)), 'отмен и неявок')),
      h('p', { class: 'sub' }, methods),
      rows.length
        ? h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Мастер'), h('th', { class: 'num' }, 'Выполнено'), h('th', { class: 'num' }, 'Ожидается'),
            h('th', { class: 'num' }, 'Стоимость записей'), h('th', { class: 'num' }, 'Получено'))),
          h('tbody', null, rows.map((x) => h('tr', null, h('td', null, x.master), h('td', { class: 'num' }, x.done), h('td', { class: 'num' }, x.planned),
            h('td', { class: 'num' }, rub(x.expected)), h('td', { class: 'num' }, rub(x.paid)))))))
        : h('p', { class: 'sub' }, d.counts.length ? 'Выполненных и предстоящих записей нет — только отменённые или неявки.' : 'В этот день записей нет.'),
    ];
  }

  async function viewReports() {
    if (!reportMonth) reportMonth = META.today.slice(0, 7);
    const month = h('input', { type: 'month', value: reportMonth, onchange: (e) => { reportMonth = e.target.value; viewReports(); } });
    const [r, d] = await Promise.all([
      api(`/api/admin/reports?month=${reportMonth}`),
      api(`/api/admin/reports/day${reportDay ? `?date=${encodeURIComponent(reportDay)}` : ''}`),
    ]);
    const cnt = Object.fromEntries(r.counts.map((x) => [x.status, x.n]));
    const revenue = r.revenue.reduce((s, x) => s + x.revenue, 0);
    const visits = r.revenue.reduce((s, x) => s + x.visits, 0);
    const maxPop = Math.max(1, ...r.popular.map((p) => p.revenue));
    main.replaceChildren(h('h1', null, 'Отчёты'), ...daySection(d),
      h('h2', null, 'За месяц'), h('div', { class: 'filters' }, field('Месяц', month)),
      h('div', { class: 'kpis' }, kpi(rub(revenue), 'выручка за месяц'), kpi(String(visits), 'оплаченных визитов'),
        kpi(visits ? rub(Math.round(revenue / visits)) : '—', 'средний чек'), kpi(String(cnt.no_show || 0), 'неявок'),
        kpi(String(cnt.cancelled || 0), 'отмен'), kpi(String(r.pending_reviews), 'отзывов ждут проверки')),
      h('h2', null, 'Мастера'),
      h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Мастер'), h('th', { class: 'num' }, 'Визитов'), h('th', { class: 'num' }, 'Выручка'), h('th', { class: 'num' }, 'Средний чек'), h('th', null, 'Загрузка смен'))),
        h('tbody', null, r.revenue.map((x) => {
          const l = r.load.find((y) => y.master === x.master);
          const bar = h('div', { class: 'bar' }, h('i'));
          bar.firstChild.style.width = `${l ? Math.min(100, l.load) : 0}%`;
          return h('tr', null, h('td', null, x.master), h('td', { class: 'num' }, x.visits), h('td', { class: 'num' }, rub(x.revenue)), h('td', { class: 'num' }, rub(x.avg_check)),
            h('td', null, bar, h('div', { class: 'sub' }, l ? `${l.load}% · смен: ${l.shifts}` : '—')));
        })))),
      h('h2', null, 'Популярность услуг за 90 дней'),
      h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null, r.popular.map((p) => {
        const bar = h('div', { class: 'bar' }, h('i'));
        bar.firstChild.style.width = `${Math.round(100 * p.revenue / maxPop)}%`;
        return h('tr', null, h('td', null, p.service), h('td', { class: 'num' }, `${p.count} раз`), h('td', { class: 'num' }, rub(p.revenue)), h('td', null, bar));
      })))),
      h('h2', null, 'Неоплаченные визиты'),
      r.unpaid.length ? h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null, r.unpaid.map((u) => h('tr', null, h('td', null, u.at), h('td', null, u.master),
        h('td', null, u.client, h('div', { class: 'sub' }, u.phone)), h('td', { class: 'num' }, `долг ${rub(u.debt)}`)))))) : h('p', { class: 'sub' }, 'Нет'));
  }

  /* ================= Сотрудники ================= */
  async function viewStaff() {
    const r = await api('/api/admin/staff');
    main.replaceChildren(h('h1', null, 'Сотрудники'),
      h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Логин'), h('th', null, 'Роль'), h('th', null, 'Мастер / филиал'), h('th', null, 'Последний вход'), h('th', null, 'Состояние'))),
        h('tbody', null, r.staff.map((s) => h('tr', null, h('td', null, s.login, s.name !== s.login ? h('div', { class: 'sub' }, s.name) : null), h('td', null, ROLE[s.role]),
          h('td', null, s.master || short(s.branch) || 'все филиалы'), h('td', null, s.last_login || '—'),
          h('td', null, !s.active ? badge('cancelled', 'отключён') : s.locked_until ? badge('no_show', `заблокирован до ${s.locked_until}`) : badge('completed', 'активен'))))))),
      h('h2', null, 'Журнал входов'),
      h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null, r.log.map((l) => h('tr', null, h('td', null, l.at), h('td', null, l.login), h('td', null, l.ip || ''),
        h('td', null, l.success ? badge('completed', 'вход') : badge('no_show', { bad_password: 'неверный пароль', unknown: 'нет такого логина', locked: 'заблокирован', inactive: 'отключён' }[l.reason] || l.reason))))))));
  }

  /* ================= Профиль ================= */
  function viewProfile() {
    const oldP = h('input', { type: 'password', autocomplete: 'current-password' });
    const newP = h('input', { type: 'password', autocomplete: 'new-password', minlength: 10 });
    const newP2 = h('input', { type: 'password', autocomplete: 'new-password' });
    const msg = h('p', { class: 'msg' });
    const btn = h('button', { class: 'btn btn--primary', type: 'button', onclick: async () => {
      msg.className = 'msg'; msg.textContent = '';
      if (newP.value !== newP2.value) { msg.textContent = 'Новые пароли не совпадают.'; return; }
      btn.disabled = true;
      try {
        await post('/api/admin/password', { old: oldP.value, new: newP.value });
        msg.className = 'msg is-ok';
        msg.textContent = 'Пароль изменён. Другие сеансы входа закрыты.';
        [oldP, newP, newP2].forEach((x) => { x.value = ''; });
        if (ME.must_change) { ME.must_change = false; META = await api('/api/admin/meta'); renderNav(); }
      } catch (e) { msg.textContent = e.message; } finally { btn.disabled = false; }
    } }, 'Сменить пароль');
    main.replaceChildren(h('h1', null, 'Профиль'),
      ME.must_change ? h('p', { class: 'notice' }, 'Вы вошли с временным паролем. Придумайте свой пароль, чтобы продолжить работу.') : null,
      h('div', { class: 'card' }, h('p', null, `${ME.name} · ${ROLE[ME.role]}`),
        field('Текущий пароль', oldP), field('Новый пароль (не короче 10 символов, буквы и цифры)', newP), field('Новый пароль ещё раз', newP2), btn, msg),
      h('p', { class: 'hint' }, 'Сессия закрывается после 30 минут бездействия. Не входите в панель с чужих компьютеров и всегда нажимайте «Выйти».'));
  }

  const VIEWS = { bookings: viewBookings, new: viewNew, reviews: viewReviews, schedule: viewSchedule, services: viewServices,
    clients: viewClients, reports: viewReports, staff: viewStaff, profile: viewProfile };

  start();
})();
