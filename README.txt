Black Boroda: новый дизайн (версия 18, по макету 805, языки RU/EN/TJ/UZ)

Файлы (кладутся рядом со старыми, старый сайт не меняется):
  public/new.html          - новая главная для проверки: https://blackboroda.ru/new.html
  public/index.new.html    - та же страница для замены главной
  public/css/bb.css        - стили
  public/js/bb.js, public/js/bb-theme.js - логика
  public/js/bb-i18n.js     - переводы (английский, таджикский, узбекский)
  public/img/bb/           - фото, карта, логотип
  public/fonts/bb/         - шрифты Manrope, Oswald, Dela Gothic One

Заменить главную (после проверки):
  cd /var/www/black-boroda/public
  cp index.html index.old.html
  cp index.new.html index.html

Вернуть старую:
  cp index.old.html index.html
