// Перевірки опублікованого API: node --env-file=.dev.vars checks.mjs <адреса API>
const base = process.argv[2].replace(/\/$/, "");
const token = process.env.ADMIN_TOKEN;
let failed = 0;
const ok = (name, cond, extra = "") => { console.log(`${cond ? "OK  " : "FAIL"} ${name} ${extra}`); if (!cond) failed++; };
const get = async (p) => { const r = await fetch(base + p); return { r, j: await r.json().catch(() => null) }; };
const post = async (p, body, auth) => {
  const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(body) });
  return r.status;
};

// Запит 1
let ticketId = null;
for (const p of ["низький", "середній", "високий", "критичний"]) {
  const { r, j } = await get(`/api/tickets?priority=${encodeURIComponent(p)}`);
  ok(`GET tickets?priority=${p}`, r.status === 200 && Array.isArray(j.items), `x-read-count=${r.headers.get("x-read-count")}`);
  ok("  cache-control max-age=30", r.headers.get("cache-control") === "max-age=30");
  ok("  лише невирішені цього пріоритету", j.items.every((t) => !t.resolved && t.priority === p));
  ok("  created_at за зростанням", j.items.every((t, i) => i === 0 || j.items[i - 1].created_at <= t.created_at));
  if (!ticketId && j.items.length) ticketId = j.items[0].id;
}
ok("GET tickets без priority → 400", (await get("/api/tickets")).r.status === 400);
ok("GET tickets?priority=xxx → 400", (await get("/api/tickets?priority=xxx")).r.status === 400);

// Сторінки без повторів і пропусків
const all = (await get("/api/tickets?priority=" + encodeURIComponent("високий") + "&limit=100")).j.items.map((t) => t.id);
const seen = []; let off = 0;
while (off !== null) {
  const { j } = await get(`/api/tickets?priority=${encodeURIComponent("високий")}&limit=2&offset=${off}`);
  seen.push(...j.items.map((t) => t.id)); off = j.next_offset;
}
ok("сторінки по 2 = повний список", JSON.stringify(seen) === JSON.stringify(all), `(${seen.length} з ${all.length})`);

// Запит 2
for (const c of ["мережа", "обліковий запис", "ПЗ", "обладнання"]) {
  const { r, j } = await get(`/api/tickets/stats?category=${encodeURIComponent(c)}`);
  ok(`GET stats?category=${c}`, r.status === 200, JSON.stringify(j));
}
ok("stats без category → 400", (await get("/api/tickets/stats")).r.status === 400);

// Запит 3, 404
if (ticketId) {
  const { r, j } = await get(`/api/tickets/${ticketId}/comments`);
  ok("GET comments", r.status === 200 && j.items.length > 0);
  ok("  at за зростанням", j.items.every((c, i) => i === 0 || j.items[i - 1].at <= c.at));
  ok("GET tickets/:id", (await get(`/api/tickets/${ticketId}`)).r.status === 200);
}
ok("GET tickets/немає → 404", (await get("/api/tickets/nonexistent")).r.status === 404);
ok("GET comments/немає → 404", (await get("/api/tickets/nonexistent/comments")).r.status === 404);

// Запис
const good = { title: "t", priority: "високий", category: "ПЗ", created_at: "2026-12-01T10:00:00Z", resolved: false, hours_spent: 1.5 };
ok("POST без токена → 401", (await post("/api/tickets", good)) === 401);
ok("POST з хибним токеном → 401", (await post("/api/tickets", good, "wrong")) === 401);
ok("POST hours_spent рядком → 400", (await post("/api/tickets", { ...good, hours_spent: "5" }, token)) === 400);
ok("POST hours_spent 501 → 400", (await post("/api/tickets", { ...good, hours_spent: 501 }, token)) === 400);
ok("POST без поля → 400", (await post("/api/tickets", { title: "t" }, token)) === 400);
ok("DELETE → 405", (await fetch(base + "/api/tickets", { method: "DELETE" })).status === 405);
console.log(failed ? `\nпровалено: ${failed}` : "\nусі перевірки пройдено");
process.exit(failed ? 1 : 0);
