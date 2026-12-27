



# Идемпотентный приём вебхуков CRM (PostgreSQL + Prisma + Next.js)

Сервис принимает события из Битрикс24 и amoCRM (`POST /webhooks/sync`), проверяет подпись/токен запроса, защищает базу от повторной обработки дублей по `idempotencyKey`, сохраняет сделки и контакты в PostgreSQL через Prisma и показывает журнал событий в веб-панели на Next.js.

## Какую задачу бизнеса решает

- Исключает дублирование событий, сделок и контактов при повторной доставке вебхуков со стороны CRM.
- Отсекает неавторизованные запросы (проверка `x-bitrix24-token` через `crypto.timingSafeEqual`).
- Хранит статус каждого события (`PENDING`, `PROCESSED`, `FAILED`) и позволяет перезапустить обработку через `POST /api/events/:id/retry`.

## Архитектура и модель данных

- `WebhookEvent` — журнал событий с уникальным `idempotencyKey`, источником (`bitrix24` / `amoCRM`), типом события, `payload` и статусом.
- `Deal` и `Contact` — синхронизируемые сущности с уникальным внешним `sourceId`.
- `DealContact` — связь многие-ко-многим (`@@id([dealId, contactId])`, `onDelete: Cascade`).
- `web/` — панель просмотра журнала на Next.js (App Router) + React + Tailwind CSS с фильтром по источнику и пагинацией по 20 записей.

## Стек

Node.js, TypeScript, Express, Zod, Prisma 5, PostgreSQL (Supabase), Next.js (App Router), React, Tailwind CSS v4.

## Быстрый запуск локально

1. Установить зависимости бэкенда и веб-панели:
   ```bash
   npm install && npm --prefix web install
   ```
2. Скопировать `.env.example` в `.env` (и при необходимости `web/.env.example` в `web/.env.local`) и заполнить строку подключения к PostgreSQL (`DATABASE_URL`) и токены CRM (`BITRIX24_APP_TOKEN`, `AMOCRM_CLIENT_SECRET`).
3. Сгенерировать Prisma Client и применить схему к базе данных:
   ```bash
   npx prisma generate && npx prisma db push
   ```
4. В первом терминале (из корня проекта) собрать и запустить бэкенд на порту `3000`:
   ```bash
   npm start
   ```
5. Во втором терминале перейти в папку `web/` и запустить панель журнала на порту `3001`:
   ```bash
   cd web && npx next dev -p 3001
   ```
   Для продакшен-запуска панели вместо режима разработки выполни:
   ```bash
   cd web && npm run build && npx next start -p 3001
   ```
6. Открыть журнал в браузере: `http://localhost:3001`.

## Проверка и API

- `POST /webhooks/sync` — приём события с заголовком `x-bitrix24-token` (первый запрос возвращает `{"ok":true,"id":...}`, повтор с тем же `eventId` — `{"ok":true,"duplicate":true}`).
- `GET /api/events?page=1&source=bitrix24` — постраничная выборка журнала.
- `POST /api/events/:id/retry` — повторная обработка события по `id`.

## Видео-демо

https://github.com/user-attachments/assets/092428b7-e089-4ca5-bb9e-3fedea137674
