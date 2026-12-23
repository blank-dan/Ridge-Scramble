import {
  error,
  getDb,
  getPlayer,
  json,
  empty,
  parseId,
  readJson,
  validateInput,
} from "../_db.js";

function idFrom(request) {
  const parts = new URL(request.url).pathname.split("/").filter(Boolean);
  return parseId(decodeURIComponent(parts[parts.length - 1] ?? ""));
}

async function update(request) {
  const id = idFrom(request);
  if (id === null) return error(404, "player not found");
  const { value, error: invalid } = validateInput(await readJson(request));
  if (invalid) return error(400, invalid);
  const c = await getDb();
  const result = await c.execute({
    sql: "UPDATE players SET name = ?, email = ?, phone = ?, handicap_tier = ? WHERE id = ?",
    args: [value.name, value.email, value.phone, value.tier, id],
  });
  if (result.rowsAffected === 0) return error(404, "player not found");
  return json(await getPlayer(c, id));
}

async function remove(request) {
  const id = idFrom(request);
  if (id === null) return error(404, "player not found");
  const c = await getDb();
  const result = await c.execute({ sql: "DELETE FROM players WHERE id = ?", args: [id] });
  return result.rowsAffected === 0 ? error(404, "player not found") : empty(204);
}

async function handle(request, fn) {
  try {
    return await fn(request);
  } catch (err) {
    console.error(err);
    return error(500, "database error");
  }
}

export function PUT(request) {
  return handle(request, update);
}

export function DELETE(request) {
  return handle(request, remove);
}
