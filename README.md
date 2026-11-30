# Хамстер Криминал

Telegram Mini App для бота [@Hmstrcriminalbot](https://t.me/Hmstrcriminalbot).

## Единая точка входа
- Игра: https://hamster-criminal-site.vercel.app/
- Бот: https://t.me/Hmstrcriminalbot
- Webhook: https://hamster-criminal-site.vercel.app/api/telegram/webhook
- Серверные API: `/api/telegram/*` и `/api/market`

Игра запускается внутри Telegram Web App. Telegram не размещает HTML/JavaScript Mini App непосредственно в боте: для него необходим HTTPS-хостинг.

## Функции
- Основной кликер, бизнес, доход, задания, бусты и лиги.
- Отдельная вкладка «Трейдинг» рядом с лигами.
- 10 общих монет и серверные котировки в Neon Postgres.
- Свечные графики с периодами 1 час, 6 часов и 24 часа; рыночный шаг — 15 секунд.
- Telegram webhook обрабатывает `/start` и `/help`, кнопка «Играть» открывает Mini App.

## Сохранение
Прогресс основной игры хранится в Telegram WebView localStorage под ключом `jake_clicker_v4`. Деплой не меняет ключ и не очищает сохранения. Общие котировки рынка хранятся в Neon Postgres.

История и открытые сделки игрока пока находятся в локальном сохранении; для защищённого финансового реестра потребуется отдельный перенос игровой экономики на сервер.
