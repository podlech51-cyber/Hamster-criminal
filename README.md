# Хамстер Криминал

Telegram Mini App для бота [@Hmstrcriminalbot](https://t.me/Hmstrcriminalbot).

## Production

- Игра и API: https://hamster-criminal.onrender.com/
- Проверка сервера: https://hamster-criminal.onrender.com/healthz
- Бот: https://t.me/Hmstrcriminalbot
- Render service: https://dashboard.render.com/web/srv-dc6noi0u01pc73cv65bg

## Архитектура

- Node.js HTTP-сервер (server.js) раздаёт index.html и статические ресурсы.
- /api/game проксирует игровые действия в Supabase Edge Function game.
- /api/market проксирует запросы общей биржи в Supabase Edge Function market.
- /api/telegram/webhook принимает Telegram updates и выдаёт кнопку запуска Mini App.
- /api/telegram/setup — защищённый endpoint повторной настройки webhook и меню бота.
- Render автоматически развёртывает ветку main.

## Переменные окружения Render

Добавить в Environment сервиса:

- TELEGRAM_BOT_TOKEN — токен бота из BotFather.

Секрет webhook выводится детерминированно из токена на сервере и не хранится в репозитории. Внешний адрес сервиса берётся из RENDER_EXTERNAL_URL.

После добавления токена сервер автоматически установит webhook, кнопку Mini App и команды бота при запуске.

## Данные и сохранения

- Игровая логика и серверное состояние игроков обслуживаются Supabase Edge Function game.
- Общая биржа и рыночные свечи обслуживаются Supabase Edge Function market.
- Render не содержит отдельной базы игроков; перенос хостинга не требует сброса данных Supabase.
- Клиент использует jake_clicker_v5 как локальный кэш интерфейса и jake_clicker_v4_uid для привязки к Telegram-пользователю. Источник серверного прогресса — игровая функция Supabase.

## Разработка

Node.js 22 или новее:

    npm install
    npm start

Render использует npm install и npm start.
