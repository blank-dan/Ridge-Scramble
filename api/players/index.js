import { error, getDb, json, readJson, rowToPlayer, validateInput, getPlayer } from "../_db.js";

async function list(request) {
  const c = await getDb();
  const result = await c.execute(
    "SELECT id, name, email, phone, handicap_tier FROM players ORDER BY id ASC",
  );
  return json(result.rows.map(rowToPlayer));
}

async function create(request) {
  const { value, error: invalid } = validateInput(await readJson(request));
  if (invalid) return error(400, invalid);
  const c = await getDb();
  const inserted = await c.execute({
    sql: "INSERT INTO players (name, email, phone, handicap_tier) VALUES (?, ?, ?, ?)",
    args: [value.name, value.email, value.phone, value.tier],
  });
  const player = await getPlayer(c, Number(inserted.lastInsertRowid));
  return json(player, 201);
}

async function handle(request, fn) {
  try {
    return await fn(request);
  } catch (err) {
    console.error(err);
    return error(500, "database error");
  }
}

export function GET(request) {
  return handle(request, list);
}

export function POST(request) {
  return handle(request, create);
}
