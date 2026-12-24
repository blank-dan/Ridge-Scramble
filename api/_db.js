// Turso (libSQL) access, schema migrations, and shared JSON helpers.
import { createClient } from "@libsql/client";

let client;
let migrated;

function db() {
  if (!client) {
    const url = process.env.TURSO_DATABASE_URL;
    if (!url) throw new Error("TURSO_DATABASE_URL is not set");
    client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  }
  return client;
}

// Names and tiers only; no contact details live in this public repository.
const SEED_PLAYERS = [
  ["Aaron Sampsel", "low"],
  ["Bob Holts", "regular"],
  ["Bob Pulsfort", "regular"],
  ["Dan Sabo", "regular"],
  ["Danny Stewart", "low"],
  ["Dave Neel", "regular"],
  ["David Kampfe", "regular"],
  ["Doug Martin", "regular"],
  ["Gary Hefner", "regular"],
  ["Gary Noggle", "regular"],
  ["Gary Scheiderer", "regular"],
  ["Henry Clement", "regular"],
  ["James Grubb", "regular"],
  ["Jimi Hofstetter", "regular"],
  ["Mike Rausch", "regular"],
  ["Mike Stuthard", "regular"],
  ["Nicholas Stropoli", "regular"],
  ["Pete Geiger", "regular"],
  ["Richard Fuller", "regular"],
  ["Roger Grondin", "regular"],
  ["Ron Rausch", "regular"],
  ["Stan Russell", "regular"],
  ["Steve Rausch", "regular"],
  ["Steve Schultz", "regular"],
  ["Tim McCarty", "regular"],
  ["Will Mohney", "regular"],
  ["Will Balsiger", "regular"],
];

async function isApplied(tx, version) {
  const result = await tx.execute({
    sql: "SELECT 1 FROM schema_migrations WHERE version = ?",
    args: [version],
  });
  return result.rows.length > 0;
}

async function record(tx, version, name) {
  await tx.execute({
    sql: "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, datetime('now'))",
    args: [version, name],
  });
}

async function runMigrations() {
  const c = db();
  await c.execute(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version INTEGER PRIMARY KEY,
       name TEXT NOT NULL,
       applied_at TEXT NOT NULL
     )`,
  );

  let tx = await c.transaction("write");
  try {
    if (!(await isApplied(tx, 1))) {
      await tx.execute(
        `CREATE TABLE IF NOT EXISTS players (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           name TEXT NOT NULL,
           email TEXT NOT NULL DEFAULT '',
           phone TEXT NOT NULL DEFAULT '',
           handicap_tier TEXT NOT NULL DEFAULT 'regular'
         )`,
      );
      await tx.execute(
        `CREATE TABLE IF NOT EXISTS league_state (
           key TEXT PRIMARY KEY,
           value TEXT NOT NULL
         )`,
      );
      await tx.execute(
        "INSERT OR IGNORE INTO league_state (key, value) VALUES ('chip_in_carryover_dollars', '0')",
      );
      await record(tx, 1, "001_create_tables");
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }

  await c.execute("PRAGMA foreign_keys = ON");

  tx = await c.transaction("write");
  try {
    if (!(await isApplied(tx, 2))) {
      const count = await tx.execute("SELECT COUNT(*) AS n FROM players");
      if (Number(count.rows[0].n) === 0) {
        for (let i = 0; i < SEED_PLAYERS.length; i++) {
          const [name, tier] = SEED_PLAYERS[i];
          await tx.execute({
            sql: "INSERT INTO players (id, name, email, phone, handicap_tier) VALUES (?, ?, '', '', ?)",
            args: [i + 1, name, tier],
          });
        }
      }
      await record(tx, 2, "002_seed_initial_players");
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }

  tx = await c.transaction("write");
  try {
    if (!(await isApplied(tx, 3))) {
      await tx.execute(
        `CREATE TABLE IF NOT EXISTS tournaments (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           played_on TEXT NOT NULL,
           created_at TEXT NOT NULL
         )`,
      );
      await tx.execute(
        `CREATE INDEX IF NOT EXISTS idx_tournaments_played_on
           ON tournaments (played_on DESC, id DESC)`,
      );
      await tx.execute(
        `CREATE TABLE IF NOT EXISTS tournament_team_members (
           tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
           team_number INTEGER NOT NULL,
           slot_order INTEGER NOT NULL,
           player_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
           player_name TEXT NOT NULL,
           handicap_tier TEXT NOT NULL,
           is_captain INTEGER NOT NULL DEFAULT 0,
           PRIMARY KEY (tournament_id, team_number, slot_order)
         )`,
      );
      await record(tx, 3, "003_tournament_pairings");
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }

  tx = await c.transaction("write");
  try {
    if (!(await isApplied(tx, 4))) {
      await tx.execute(
        `CREATE TABLE IF NOT EXISTS tournament_team_scores (
           tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
           team_number INTEGER NOT NULL,
           score_to_par INTEGER NOT NULL,
           PRIMARY KEY (tournament_id, team_number)
         )`,
      );
      await record(tx, 4, "004_tournament_scores");
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }

  tx = await c.transaction("write");
  try {
    if (!(await isApplied(tx, 5))) {
      const info = await tx.execute("SELECT name FROM pragma_table_info('tournaments')");
      const columns = info.rows.map((row) => String(row.name));
      if (!columns.includes("winner_team_number")) {
        await tx.execute("ALTER TABLE tournaments ADD COLUMN winner_team_number INTEGER");
      }
      if (!columns.includes("second_place_team_number")) {
        await tx.execute("ALTER TABLE tournaments ADD COLUMN second_place_team_number INTEGER");
      }
      await record(tx, 5, "005_tournament_tiebreaks");
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }

  tx = await c.transaction("write");
  try {
    if (!(await isApplied(tx, 6))) {
      const info = await tx.execute("SELECT name FROM pragma_table_info('tournament_team_scores')");
      const columns = info.rows.map((row) => String(row.name));
      if (!columns.includes("payout_cents")) {
        await tx.execute("ALTER TABLE tournament_team_scores ADD COLUMN payout_cents INTEGER");
      }
      if (!columns.includes("payout_kind")) {
        await tx.execute("ALTER TABLE tournament_team_scores ADD COLUMN payout_kind TEXT");
      }
      await record(tx, 6, "006_tournament_payouts");
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

/// Returns a migrated client, running migrations once per cold start.
export async function getDb() {
  if (!migrated) {
    migrated = runMigrations().catch((err) => {
      migrated = undefined;
      throw err;
    });
  }
  await migrated;
  return db();
}

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export function empty(status = 204) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export function error(status, message) {
  return json({ error: message }, status);
}

export function rowToPlayer(row) {
  const email = String(row.email ?? "");
  return {
    id: Number(row.id),
    name: String(row.name),
    email: email === "" ? null : email,
    phone: String(row.phone ?? ""),
    handicap_tier: String(row.handicap_tier).toLowerCase() === "low" ? "Low" : "Regular",
  };
}

/// Validates and normalizes a create/update payload like Rust's PlayerInput.
export function validateInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "invalid JSON body" };
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return { error: "name must not be empty" };
  let tier = "regular";
  if (body.handicap_tier !== undefined && body.handicap_tier !== null) {
    if (typeof body.handicap_tier !== "string") return { error: "invalid handicap_tier" };
    const t = body.handicap_tier.trim().toLowerCase();
    if (t !== "low" && t !== "regular") return { error: "invalid handicap_tier" };
    tier = t;
  }
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  return { value: { name, email, phone, tier } };
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

export async function getPlayer(c, id) {
  const result = await c.execute({
    sql: "SELECT id, name, email, phone, handicap_tier FROM players WHERE id = ?",
    args: [id],
  });
  return result.rows.length ? rowToPlayer(result.rows[0]) : null;
}

export function parseId(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}
