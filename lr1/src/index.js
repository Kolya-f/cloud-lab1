import { Hono } from "hono";                          // маршрути
import { bearerAuth } from "hono/bearer-auth";        // перевірка заголовка Authorization: Bearer
import { validator } from "hono/validator";          // перевірка параметрів і тіла
import { z } from "zod";                              // опис схем
import { firestore, fromDoc, toFields, where, and } from "./firestore.js";

const PAGE_SIZE = 25;   // «На сторінці» для В14
const MAX_AGE = 30;     // «max-age» для В14

const PRIORITIES = ["низький", "середній", "високий", "критичний"];
const CATEGORIES = ["мережа", "обліковий запис", "ПЗ", "обладнання"];

// Схеми тіла POST: усі поля обов’язкові й мають свій тип.
const Ticket = z.object({
  title: z.string(),
  priority: z.enum(PRIORITIES),
  category: z.enum(CATEGORIES),
  created_at: z.string().datetime(),                  // UTC: "2026-09-15T10:00:00Z"
  resolved: z.boolean(),
  hours_spent: z.number().min(0).max(500),
});
const Comment = z.object({ author: z.string(), body: z.string(), at: z.string().datetime() });

// Схеми параметрів адреси.
const ListQuery = z.object({
  priority: z.enum(PRIORITIES),
  limit: z.coerce.number().int().min(1).max(100).default(PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
});
const StatsQuery = z.object({ category: z.enum(CATEGORIES) });

// Перевірка за схемою; на помилку відповідь 400 з назвою першого неправильного поля.
const valid = (target, schema) => validator(target, (value, c) => {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    return c.json({ error: `${issue.path.join(".")}: ${issue.message}` }, 400);
  }
  return result.data;
});

const app = new Hono();

// Відповіді GET з кодом 200 браузер може кешувати MAX_AGE секунд.
app.use("*", async (c, next) => {
  await next();
  if (c.req.method === "GET" && c.res.status === 200) c.res.headers.set("cache-control", `max-age=${MAX_AGE}`);
});
// Кожен POST лише з токеном; без секрету ADMIN_TOKEN запис вимкнено (401).
app.post("/api/*", bearerAuth({ verifyToken: (token, c) => !!c.env.ADMIN_TOKEN && token === c.env.ADMIN_TOKEN }));

// Запит 1: невирішені звернення заданого пріоритету, за created_at за зростанням.
app.get("/api/tickets", valid("query", ListQuery), async (c) => {
  const q = c.req.valid("query");
  const rows = await firestore(c.env, ":runQuery", {
    structuredQuery: {
      from: [{ collectionId: "tickets" }],
      where: and(where("resolved", "EQUAL", false), where("priority", "EQUAL", q.priority)),
      // __name__ упорядковує звернення з однаковим created_at, щоб сторінки не повторювалися.
      orderBy: [{ field: { fieldPath: "created_at" }, direction: "ASCENDING" },
                { field: { fieldPath: "__name__" }, direction: "ASCENDING" }],
      offset: q.offset, limit: q.limit,
    },
    explainOptions: { analyze: true },                // лічильник прочитаних документів
  });
  const items = rows.filter((r) => r.document).map((r) => fromDoc(r.document));
  c.header("x-read-count", String(rows.at(-1).explainMetrics?.executionStats?.readOperations ?? ""));
  return c.json({ items, next_offset: items.length === q.limit ? q.offset + q.limit : null });
});

// Значення з відповіді агрегації як число; null, якщо агрегат порожній (avg без записів).
const num = (v) => (!v || "nullValue" in v) ? null : Number("integerValue" in v ? v.integerValue : v.doubleValue);
const round2 = (x) => (x === null ? null : Math.round(x * 100) / 100);

// Запит 2: середній час роботи над вирішеними зверненнями категорії.
app.get("/api/tickets/stats", valid("query", StatsQuery), async (c) => {
  const q = c.req.valid("query");
  const res = await firestore(c.env, ":runAggregationQuery", {
    structuredAggregationQuery: {
      structuredQuery: {
        from: [{ collectionId: "tickets" }],
        where: and(where("resolved", "EQUAL", true), where("category", "EQUAL", q.category)),
      },
      aggregations: [
        { alias: "n", count: {} },
        { alias: "total", sum: { field: { fieldPath: "hours_spent" } } },
        { alias: "mean", avg: { field: { fieldPath: "hours_spent" } } },
      ],
    },
  });
  const f = res[0].result.aggregateFields;
  return c.json({
    category: q.category,
    resolved_count: num(f.n) ?? 0,
    total_hours: round2(num(f.total) ?? 0),
    avg_hours: round2(num(f.mean)),                   // null для порожньої вибірки
  });
});

// Звернення з :id в адресі або null.
async function getTicket(c) {
  const doc = await firestore(c.env, `/tickets/${c.req.param("id")}`);
  return doc && fromDoc(doc);
}

app.get("/api/tickets/:id", async (c) => {
  const ticket = await getTicket(c);
  return ticket ? c.json(ticket) : c.json({ error: "звернення немає" }, 404);
});

// Запит 3: коментарі до звернення в хронологічному порядку.
app.get("/api/tickets/:id/comments", async (c) => {
  if (!(await getTicket(c))) return c.json({ error: "звернення немає" }, 404);
  const rows = await firestore(c.env, `/tickets/${c.req.param("id")}:runQuery`, {
    structuredQuery: {
      from: [{ collectionId: "comments" }],
      orderBy: [{ field: { fieldPath: "at" }, direction: "ASCENDING" },
                { field: { fieldPath: "__name__" }, direction: "ASCENDING" }],
    },
  });
  return c.json({ items: rows.filter((r) => r.document).map((r) => fromDoc(r.document)) });
});

// POST на колекцію створює документ з id, який призначає Firestore.
app.post("/api/tickets", valid("json", Ticket), async (c) => {
  const doc = await firestore(c.env, "/tickets", { fields: toFields(c.req.valid("json")) });
  return c.json(fromDoc(doc), 201);
});

app.post("/api/tickets/:id/comments", valid("json", Comment), async (c) => {
  if (!(await getTicket(c))) return c.json({ error: "звернення немає" }, 404);
  const doc = await firestore(c.env, `/tickets/${c.req.param("id")}/comments`, { fields: toFields(c.req.valid("json")) });
  return c.json(fromDoc(doc), 201);
});

// Методи, яких в API немає: 405. Невідома адреса: 404 (так відповідає Hono).
app.on(["PUT", "PATCH", "DELETE"], "/api/*", (c) => c.json({ error: "метод не підтримується" }, 405));

export default app;
