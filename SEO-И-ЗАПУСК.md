# SEO и выкладка сайта Black Boroda

Что уже сделано в коде, и что нужно сделать руками после покупки сервера и домена.

## Уже сделано в коде

| Что | Как работает |
|---|---|
| robots.txt | Отдаёт сервер: индексировать можно всё, кроме `/admin` и `/api/`. Внизу ссылка на sitemap |
| sitemap.xml | Отдаёт сервер: `/`, `/privacy`, `/consent` с датой изменения |
| Индексация | На страницах `index, follow`. Админка и страница 404 закрыты (`noindex`) |
| canonical | Строится только из `SITE_ORIGIN`. Если он не задан, canonical не выводится, поэтому localhost в выдачу не попадёт |
| title и description | Уникальные на каждой странице |
| H1–H3 | Один H1 на странице, H2 у разделов, H3 внутри разделов |
| alt и размеры картинок | У всех картинок, страница не «прыгает» при загрузке (CLS = 0) |
| Микроразметка | JSON-LD Schema.org: Organization, WebSite и два BarberShop (оба адреса, телефон, часы, цены) |
| Превью в соцсетях | Open Graph и Twitter Card, картинка `img/og.jpg` 1200×630 |
| Отзывы | Сервер вставляет их в HTML, поэтому поисковик видит их без JavaScript |
| Короткие адреса | `/privacy.html` и `/privacy/` → 301 на `/privacy`, без дублей |
| Один домен | `http` → `https`, `www` и технический домен хостинга → 301 на `SITE_ORIGIN` |
| 404 | Настоящий статус 404, не «мягкая» 404 |
| Сжатие | gzip для HTML, CSS, JS. Картинки пережаты, для телефонов отдельное лёгкое фото |
| Hash-роутинг | Его нет: `#services` и т. п. — это якоря на одной странице, они не мешают индексации |

## 1. Настройки `.env` на сервере

```
SITE_ORIGIN=https://blackboroda.ru
COOKIE_SECURE=true
TRUST_PROXY=true
```
Домен впишите свой: с `https://`, без `www` и без `/` в конце.

`HOST` не указывайте: по умолчанию сайт слушает только `127.0.0.1`, и снаружи до него
можно достучаться лишь через nginx с HTTPS. Порт 3000 в файрволе провайдера не открывайте,
открытыми должны быть только 22, 80 и 443. PostgreSQL тоже только локально
(`listen_addresses = 'localhost'` в `postgresql.conf`).

## 2. nginx (HTTPS принудительно, сжатие, закрытые файлы)

```nginx
# http → https
server {
    listen 80;
    server_name blackboroda.ru www.blackboroda.ru;
    return 301 https://blackboroda.ru$request_uri;
}

# www → без www
server {
    listen 443 ssl;
    server_name www.blackboroda.ru;
    ssl_certificate     /etc/letsencrypt/live/blackboroda.ru/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/blackboroda.ru/privkey.pem;
    return 301 https://blackboroda.ru$request_uri;
}

server {
    listen 443 ssl;
    http2 on;
    server_name blackboroda.ru;
    ssl_certificate     /etc/letsencrypt/live/blackboroda.ru/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/blackboroda.ru/privkey.pem;

    gzip on;
    gzip_types text/css application/javascript text/javascript application/json application/xml image/svg+xml;

    location ~ /\.                                 { return 404; }
    location ~* \.(sql|bak|zip|tar|gz|log|env)$    { return 404; }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```
Сертификат: `sudo certbot certonly --nginx -d blackboroda.ru -d www.blackboroda.ru`

## 3. Проверка после выкладки

- `https://домен/robots.txt` и `https://домен/sitemap.xml` открываются, в них ваш домен
- `http://домен` и `https://www.домен` перенаправляют на `https://домен`
- `https://домен/.env`, `/server.js`, `/db/01_schema.sql`, `/любая-чушь` → 404
- [PageSpeed Insights](https://pagespeed.web.dev/): Core Web Vitals на телефоне и ПК
- [Rich Results Test](https://search.google.com/test/rich-results): микроразметка без ошибок
- Превью ссылки: отправьте адрес себе в Telegram или VK

## 4. Поисковики

**Яндекс Вебмастер** (в России главный поисковик): webmaster.yandex.ru → добавить сайт → подтвердить (DNS-запись или файл) → «Файлы Sitemap» → `https://домен/sitemap.xml`. Там же указать регион «Барнаул».

**Google Search Console**: search.google.com/search-console → «Доменный ресурс» → подтвердить TXT-записью в DNS → «Файлы Sitemap» → `sitemap.xml` → «Проверка URL» главной → «Запросить индексирование».

## 5. Cloudflare, геоблок, технический домен

- **Cloudflare для этого сайта не нужен.** В России он часто работает нестабильно. Если всё же подключите: **не включайте** «Under Attack Mode» и «Bot Fight Mode», не ставьте правила WAF с проверкой (Challenge) для всех. Иначе Googlebot и YandexBot не смогут зайти.
- **Геоблок:** не закрывайте доступ из других стран в файрволе хостинга и nginx. Googlebot заходит в основном из США.
- **Технический домен хостинга** (вида `xxx.twc1.net`) сервер сам перенаправляет на основной, так что дублей в выдаче не будет.

## 6. Внешние ссылки (бэклинки) для местного бизнеса

Самые полезные и бесплатные, на оба адреса:
1. **Яндекс Бизнес** (карточка в Яндекс.Картах)
2. **2ГИС**
3. **Google Business Profile** (карточка в Google Картах)
4. Сообщество **ВКонтакте** и **Telegram-канал** со ссылкой на сайт
5. Каталоги: Zoon, Yell, Flamp, YCLIENTS-каталог

В карточках везде пишите **одинаково** название, адрес и телефон. Ссылки не покупайте: поисковики за это наказывают.

## 7. Резервные копии базы

Автобэкапы сервера у хостинга (Timeweb) не выключайте. Дополнительно каждую ночь делается
копия самой базы — её проще восстановить, если, например, случайно удалили записи.

Разовая копия (пишется в папку `backups/`, хранятся последние 14):
```
npm run db:backup
```

Каждую ночь в 03:30 — `crontab -e` на сервере и строка (путь к проекту свой):
```
30 3 * * * cd /var/www/black-boroda && /usr/bin/npm run db:backup >> /var/log/boroda-backup.log 2>&1
```

Восстановление из копии:
```
pg_restore --clean --if-exists -d black_boroda backups/black_boroda_2026-11-12-03-30-00.dump
```
Папка `backups/` в git не попадает. Раз в месяц полезно скачать свежую копию к себе на компьютер.

## 8. Чек-лист перед запуском (152-ФЗ и техника)

- [ ] В `.env` на сервере: `SITE_ORIGIN=https://…`, `COOKIE_SECURE=true`, `TRUST_PROXY=true`, строки `HOST` нет.
- [ ] Сертификат выпущен (certbot), сайт открывается только по https.
- [ ] Реквизиты в `.env`: `OPERATOR_NAME` (для ИП — «ИП Фамилия Имя Отчество»), `OPERATOR_INN`, `OPERATOR_OGRN` (ОГРНИП), `OPERATOR_ADDRESS`, `OPERATOR_EMAIL`. Они выводятся в подвале, в Политике и в тексте согласия.
- [ ] Владелец подал уведомление об обработке персональных данных в Роскомнадзор (pd.rkn.gov.ru) до начала приёма записей.
- [ ] Сервер и база — в России.
- [ ] Сайт добавлен в Яндекс.Вебмастер, загружен sitemap.xml.
- [ ] Проверена запись с телефона и компьютера, пришло уведомление в Telegram.
