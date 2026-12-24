import { error, getDb, json, readJson } from "./_db.js";

const KEY = "chip_in_carryover_dollars";

async function read() {
  const c = await getDb();
  const result = await c.execute({ sql: "SELECT value FROM league_state WHERE key = ?", args: [KEY] });
  const parsed = result.rows.length ? Number.parseInt(String(result.rows[0].value), 10) : 0;
  return json({ carryover_dollars: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0 });
}

async function write(request) {
  const body = await readJson(request);
  const value = body && typeof body === "object" ? body.carryover_dollars : undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 4294967295) {
    return error(400, "carryover_dollars must be a non-negative integer");
  }
  const c = await getDb();
  await c.execute({
    sql: "INSERT INTO league_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    args: [KEY, String(value)],
  });
  return json({ carryover_dollars: value });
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
  return handle(request, read);
}

export function PUT(request) {
  return handle(request, write);
}
