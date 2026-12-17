/* Подставляет реквизиты оператора из настроек сервера (.env: OPERATOR_NAME, OPERATOR_INN и т. д.).
 * Незаполненные поля выделяются, чтобы владелец не забыл их указать. */
(function () {
  'use strict';
  const nodes = Array.from(document.querySelectorAll('[data-op]'));
  const mark = (n) => {
    if (!n.dataset.fill) return;
    n.textContent = `[${n.dataset.fill}]`;
    n.classList.add('fill');
  };
  fetch('/api/legal', { headers: { Accept: 'application/json' } })
    .then((r) => r.json())
    .then((j) => {
      const op = (j && j.operator) || {};
      nodes.forEach((n) => {
        const v = op[n.dataset.op];
        if (v) { n.textContent = v; n.classList.remove('fill'); } else mark(n);
      });
    })
    .catch(() => nodes.forEach((n) => { if (n.textContent === '—') mark(n); }));
})();
