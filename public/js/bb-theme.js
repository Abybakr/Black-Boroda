/* Тема оформления выбирается до отрисовки страницы, чтобы не было вспышки.
 * Сначала сохранённый выбор посетителя, иначе фирменная тёмная тема. */
(function () {
  var t = null;
  try { t = localStorage.getItem('bb-theme'); } catch (e) { /* хранилище недоступно */ }
  if (t !== 'light' && t !== 'dark') {
    t = 'dark';
  }
  document.documentElement.setAttribute('data-theme', t);
}());
