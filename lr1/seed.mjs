// Заповнює базу даних через API: node --env-file=.dev.vars seed.mjs <адреса API> <кількість> [<початковий номер>]
// Для виміру етапу 4 до наявних 20: seed.mjs <адреса> 180 21
const base = process.argv[2];
const count = Number(process.argv[3] ?? 20);
const start = Number(process.argv[4] ?? 1);          // номер першого запису: дані наступної порції не повторюють попередню          // для В14 — 20; для виміру етапу 4 — 200
const PRIORITIES = ["низький", "середній", "високий", "критичний"];
const CATEGORIES = ["мережа", "обліковий запис", "ПЗ", "обладнання"];
const AUTHORS = ["Олена", "Андрій", "Ірина", "Максим"];
const two = (n) => String(n).padStart(2, "0");

async function post(path, body) {
  const r = await fetch(base + path, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.ADMIN_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status !== 201) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
}

let comments = 0;
for (let i = start; i < start + count; i++) {
  const category = CATEGORIES[Math.floor(i / 4) % 4];
  // Вирішено ~40%, але жодного вирішеного в «обладнання»: так є категорія з порожньою вибіркою для запиту 2.
  const resolved = i % 5 >= 3 && category !== "обладнання";
  const ticket = await post("/api/tickets", {
    title: `Звернення ${i}`,
    priority: PRIORITIES[i % 4],
    category,
    created_at: `2026-${two(1 + (i % 12))}-${two(1 + ((i * 7) % 28))}T${two(i % 24)}:00:00Z`,
    resolved,
    hours_spent: ((i * 137) % 5001) / 10,             // 0…500
  });
  const n = 1 + (i % 4);                              // 1…4 коментарі
  for (let k = n - 1; k >= 0; k--) {                  // у зворотному порядку: порядок вставки ≠ хронологічний
    await post(`/api/tickets/${ticket.id}/comments`, {
      author: AUTHORS[(i + k) % 4],
      body: `Коментар ${k + 1} до звернення ${i}`,
      at: `2026-10-${two(10 + k * 3)}T${two(8 + k)}:30:00Z`,
    });
    comments++;
  }
}
console.log(`створено ${count} звернень і ${comments} коментарів`);
