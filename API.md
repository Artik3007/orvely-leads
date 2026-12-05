# API панели Orvely для агента Grok Bot

Этот файл можно целиком отдать агенту как инструкцию.

## Подключение

- **Адрес:** `https://<ID-проекта>.supabase.co/functions/v1/agent-api`
- **Метод:** всегда `POST`, тело — JSON.
- **Заголовки:**
  - `Content-Type: application/json`
  - `x-api-key: <секретный ключ ORVELY_AGENT_KEY>`
- В каждом запросе есть поле `action`: `check`, `add`, `update`, `add_reply`, `sources`.
- Ответ всегда JSON: `{ "ok": true, ... }` или `{ "ok": false, "error": "..." }`.

## Правила

1. Агент **ничего не удаляет** и **не ставит статус `sent` («отправлено»)**. Это делает только человек.
2. Агент **никому ничего не отправляет** и не отвечает клиентам.
3. Если человек изменил поле (например, черновик или оценку), агент его больше не перезапишет.
   Такие поля приходят в ответе в `skipped_fields`. Это не ошибка.
4. Дубли отсекает база: ссылки сравниваются без `https://`, `www.`, `utm_*` и т.п.
   Повторное `add` с той же ссылкой обновит заявку, а не создаст новую.
5. Если у той же компании есть заявка с похожим названием, новая получит пометку
   `possible_duplicate_of` (id похожей заявки). Её всё равно сохранят, решает человек.
6. Не больше 100 заявок за один запрос.

## Поля заявки

| Поле | Тип | Значения / пример |
|---|---|---|
| `company` | строка | `"Acme GmbH"`. Компания создаётся сама, `Acme GmbH` и `ACME Inc.` считаются одной |
| `poster_type` | строка | `customer` (заказчик), `intermediary` (посредник), `individual` (частное лицо) |
| `title` | строка, **обязательно** | `"Pitch deck for Series A"` |
| `original_text` | строка | оригинальный текст заявки как есть |
| `url` | строка | `https://...`, ссылка на оригинал (по ней ищутся дубли) |
| `source` | строка | название источника, например `"Upwork"`. Если такого нет, он добавится в список |
| `country` | строка | `"DE"`, `"US"`, `"Remote"` |
| `direction` | строка | `ads_kv` (реклама и Key Visual), `presentations` (презентации и pitch deck), `graphic` (графдизайн), `branding` (брендинг), `web_ui` (веб / UI/UX), `motion` (motion и видео) |
| `format` | строка | `one_off` (разовый), `long_term` (долгосрочный), `outsource` (аутсорс / white-label), `vacancy` (вакансия) |
| `budget_amount` | число | `1500` |
| `budget_currency` | строка | `"EUR"` |
| `budget_period` | строка | `project`, `hour`, `month`, `unspecified` |
| `published_at` | дата | `"2026-12-01"` |
| `found_at` | дата/время | по умолчанию — сейчас |
| `score` | целое 1–5 | `4` |
| `score_reason` | строка | почему такая оценка (можно по-русски) |
| `portfolio_pages` | список строк | `["https://orvely.../work/deck"]` |
| `draft_en` | строка | черновик отклика на английском |
| `notes` | строка | заметки |
| `status` | строка | агенту можно только `found`, `draft`, `not_fit`. Если есть `draft_en`, статус сам станет `draft` |

## 1. Проверить, есть ли заявка — `check`

```json
{ "action": "check",
  "items": [ { "url": "https://www.upwork.com/jobs/~01abc", "company": "Acme", "title": "Pitch deck" } ] }
```
Ответ: для каждой — `exists`, `id`, `status`, `company_contacted` (компании уже писали), `similar` (похожие заявки этой компании).

## 2. Добавить одну или пачку — `add`

```json
{ "action": "add", "lead": { "company": "Acme GmbH", "title": "Pitch deck for Series A", "url": "https://...", "source": "Upwork",
  "direction": "presentations", "format": "one_off", "score": 4, "score_reason": "...", "draft_en": "Hi! ..." } }
```
или `{ "action": "add", "leads": [ {...}, {...} ] }`.

Ответ: `{ ok, created, total, results: [ { index, ok, id, result: "created" | "updated" | "unchanged", status, skipped_fields, possible_duplicate_of, error? } ] }`.
Ошибка в одной заявке не мешает остальным.

## 3. Обновить — `update`

Нужен `id` или `url` заявки и поля, которые меняются:
```json
{ "action": "update", "id": "6f1c...", "score": 5, "score_reason": "...", "draft_en": "...", "notes": "..." }
```
Ответ: `{ ok, data: { ok, id, result, status, skipped_fields } }`.

## 4. Добавить ответ клиента — `add_reply`

Текст — в оригинале, без перевода и правок:
```json
{ "action": "add_reply", "url": "https://...", "body": "Hallo, klingt gut! ...", "sender": "Max Muster", "received_at": "2026-12-05T10:20:00Z" }
```
Заявка перейдёт в статус «Ответ», а сообщение появится во «Входящих». Повторная отправка того же текста вернёт `result: "duplicate"`.
Отвечать клиенту агент **не должен**.

## 5. Список источников — `sources`

```json
{ "action": "sources" }
```
Вернёт источники и признак `active`. Ищите только в активных.

## Коды ответа

- `200`: запрос выполнен (внутри всё равно смотрите `ok` у каждой заявки).
- `400`: ошибка в данных, текст в `error`.
- `401`: неверный ключ.
- `403`: запрещённое действие (удаление, отправка).
- `500`: на сервере не задан ключ `ORVELY_AGENT_KEY`.
