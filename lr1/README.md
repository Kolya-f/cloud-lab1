# ЛР1 · В14. Служба підтримки IT

Безсерверний HTTP API: Cloudflare Workers (Hono, JavaScript) + Google Cloud Firestore.
Параметри варіанта: сторінка 25, `Cache-Control: max-age=30`.

**Адреса API:** `https://lr1-tickets.ignatenko-lr1.workers.dev`

## Дані
Колекція `tickets` (id призначає Firestore): `title` рядок, `priority` ∈ {низький, середній, високий, критичний},
`category` ∈ {мережа, обліковий запис, ПЗ, обладнання}, `created_at` дата й час UTC (`2026-09-15T10:00:00Z`),
`resolved` логічне, `hours_spent` число 0…500.
Підколекція `tickets/{id}/comments`: `author` рядок, `body` рядок, `at` дата й час UTC.

Складений індекс Firestore (колекція `tickets`): `resolved` ↑, `priority` ↑, `created_at` ↑ (для запиту 1).
Для запиту 2, якщо Firestore вимагатиме: `resolved` ↑, `category` ↑, `hours_spent` ↑.
Правила бази даних: `allow read, write: if false;` (доступ лише через API).

## Маршрути
| Метод і адреса | Опис | Коди |
|---|---|---|
| `GET /api/tickets?priority=…&limit=…&offset=…` | **Запит 1**: невирішені звернення пріоритету `priority` (обов’язковий), за `created_at` за зростанням (за рівних — за id). `limit` 1…100, за замовчуванням 25; `offset` ≥ 0. Відповідь `{items, next_offset}` (`next_offset` = null, якщо сторінка неповна). Заголовок `x-read-count` — прочитані документи. | 200, 400 |
| `GET /api/tickets/stats?category=…` | **Запит 2**: вирішені звернення категорії `category` (обов’язковий). Відповідь `{category, resolved_count, total_hours, avg_hours}`; для порожньої вибірки `0`, `0`, `null`. Часу в запиті немає, тож меж періоду нема. | 200, 400 |
| `GET /api/tickets/:id` | одне звернення | 200, 404 |
| `GET /api/tickets/:id/comments` | **Запит 3**: коментарі звернення за `at` за зростанням (за рівних — за id); параметрів немає | 200, 404 |
| `POST /api/tickets` | створити звернення (усі 6 полів, типи перевіряються) | 201, 400, 401 |
| `POST /api/tickets/:id/comments` | додати коментар (`author`, `body`, `at`) | 201, 400, 401, 404 |
| `PUT`, `PATCH`, `DELETE` `/api/*` | не підтримуються | 405 |

Усі `GET` з кодом 200 мають `Cache-Control: max-age=30`: список і агрегат можуть відставати від бази до 30 с.
`POST` лише з `Authorization: Bearer <ADMIN_TOKEN>`, інакше 401; без секрету `ADMIN_TOKEN` запис вимкнено.
Тлумачення: «середній час роботи» — середнє `hours_spent` за зверненнями з `resolved = true`; «невирішені» — `resolved = false`.

## Приклади відповідей
```
GET /api/tickets?priority=високий&limit=2
200 max-age=30  x-read-count: 2
{"items":[{"id":"Kp3x…","title":"Звернення 6","priority":"високий","category":"обліковий запис","created_at":"2026-07-…Z","resolved":false,"hours_spent":…},…],"next_offset":2}

GET /api/tickets/stats?category=ПЗ
{"category":"ПЗ","resolved_count":2,"total_hours":…,"avg_hours":…}
GET /api/tickets/stats?category=обладнання      (вирішених немає)
{"category":"обладнання","resolved_count":0,"total_hours":0,"avg_hours":null}

GET /api/tickets/<id>/comments
{"items":[{"id":"…","author":"…","body":"Коментар 1 до звернення 6","at":"2026-10-10T08:30:00Z"},…]}
```
(Значення в прикладах умовні; точні числа залежать від даних `seed.mjs`.)

## Запуск
```
npm install
npx wrangler dev                                        # локально; секрети з .dev.vars (не в git)
npx wrangler secret bulk .dev.vars                      # секрети в Worker
npx wrangler deploy
node --env-file=.dev.vars seed.mjs <адреса> 20          # початкові дані
node --env-file=.dev.vars checks.mjs <адреса>           # перевірки
node req.mjs GET "<адреса>/api/tickets?priority=високий&limit=5&offset=10"   # x-read-count
```
`.dev.vars`: `ADMIN_TOKEN=<43 символи>` і `GCP_SA_KEY=<ключ lr1-api одним рядком JSON>`.
