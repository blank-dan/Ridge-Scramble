// Tournament pairing history: GET lists saved pairings newest first,
// POST saves one. Every save is kept, even for a date that already has one.
import { error, getDb, json, readJson } from "../_db.js";

function tierToJson(text) {
  return String(text).toLowerCase() === "low" ? "Low" : "Regular";
}

/// Normalizes one member from the Rust `TeamMember` JSON.
function normalizeMember(member) {
  if (!member || typeof member !== "object") return { error: "invalid team member" };
  const name = typeof member.name === "string" ? member.name.trim() : "";
  if (!name) return { error: "player names must not be empty" };
  const isCaptain = member.is_captain === true;
  let low = member.is_low_handicap === true || isCaptain;
  if (typeof member.handicap_tier === "string") {
    const tier = member.handicap_tier.trim().toLowerCase();
    if (tier !== "low" && tier !== "regular") return { error: "invalid handicap_tier" };
    low = tier === "low" || isCaptain;
  }
  let playerId = null;
  if (member.player_id !== undefined && member.player_id !== null) {
    const id = Number(member.player_id);
    if (!Number.isSafeInteger(id)) return { error: "invalid player_id" };
    playerId = id;
  }
  return { value: { name, isCaptain, tier: low ? "low" : "regular", playerId } };
}

function validateTournament(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "invalid JSON body" };
  }
  const playedOn = typeof body.played_on === "string" ? body.played_on.trim() : "";
  if (!playedOn) return { error: "played_on must not be empty" };
  if (!Array.isArray(body.teams)) return { error: "teams must not be empty" };
  const teams = [];
  let memberCount = 0;
  for (let i = 0; i < body.teams.length; i++) {
    const team = body.teams[i];
    if (!team || typeof team !== "object" || !Array.isArray(team.members)) {
      return { error: "invalid team" };
    }
    const number = Number.isSafeInteger(Number(team.number)) && Number(team.number) > 0
      ? Number(team.number)
      : i + 1;
    const members = [];
    for (const member of team.members) {
      const { value, error: invalid } = normalizeMember(member);
      if (invalid) return { error: invalid };
      members.push(value);
    }
    memberCount += members.length;
    teams.push({ number, members });
  }
  if (memberCount === 0) return { error: "teams must not be empty" };
  return { value: { playedOn, teams } };
}

export async function loadTournaments(c, onlyId = null) {
  const heads = onlyId === null
    ? await c.execute(
        "SELECT id, played_on, created_at, winner_team_number, second_place_team_number FROM tournaments ORDER BY played_on DESC, id DESC",
      )
    : await c.execute({
        sql: "SELECT id, played_on, created_at, winner_team_number, second_place_team_number FROM tournaments WHERE id = ?",
        args: [onlyId],
      });
  const records = [];
  for (const head of heads.rows) {
    const rows = await c.execute({
      sql: `SELECT team_number, player_id, player_name, handicap_tier, is_captain
            FROM tournament_team_members WHERE tournament_id = ?
            ORDER BY team_number ASC, slot_order ASC`,
      args: [head.id],
    });
    const scoreRows = await c.execute({
      sql: "SELECT team_number, score_to_par, payout_cents, payout_kind FROM tournament_team_scores WHERE tournament_id = ?",
      args: [head.id],
    });
    const scores = new Map(
      scoreRows.rows.map((row) => [Number(row.team_number), Number(row.score_to_par)]),
    );
    const payouts = new Map(
      scoreRows.rows.map((row) => {
        const cents = row.payout_cents === null || row.payout_cents === undefined ? null : Number(row.payout_cents);
        const kind = row.payout_kind === "win" || row.payout_kind === "refund" ? row.payout_kind : null;
        return [Number(row.team_number), cents !== null && kind !== null ? { cents, kind } : null];
      }),
    );
    const teams = [];
    for (const row of rows.rows) {
      const number = Number(row.team_number);
      let team = teams[teams.length - 1];
      if (!team || team.number !== number) {
        team = { number, members: [], score_to_par: scores.has(number) ? scores.get(number) : null,
          payout_cents: payouts.get(number)?.cents ?? null,
          payout_kind: payouts.get(number)?.kind ?? null };
        teams.push(team);
      }
      team.members.push({
        player_id: row.player_id === null || row.player_id === undefined ? null : Number(row.player_id),
        name: String(row.player_name),
        is_captain: Number(row.is_captain) !== 0,
        is_low_handicap: tierToJson(row.handicap_tier) === "Low",
      });
    }
    records.push({
      id: Number(head.id),
      played_on: String(head.played_on),
      created_at: String(head.created_at),
      teams,
      winner_team_number:
        head.winner_team_number === null || head.winner_team_number === undefined
          ? null
          : Number(head.winner_team_number),
      second_place_team_number:
        head.second_place_team_number === null || head.second_place_team_number === undefined
          ? null
          : Number(head.second_place_team_number),
    });
  }
  return records;
}

async function list() {
  const c = await getDb();
  return json(await loadTournaments(c));
}

async function create(request) {
  const { value, error: invalid } = validateTournament(await readJson(request));
  if (invalid) return error(400, invalid);
  const c = await getDb();
  const tx = await c.transaction("write");
  let id;
  try {
    await tx.execute("PRAGMA foreign_keys = ON");
    const inserted = await tx.execute({
      sql: "INSERT INTO tournaments (played_on, created_at) VALUES (?, datetime('now'))",
      args: [value.playedOn],
    });
    id = Number(inserted.lastInsertRowid);
    for (const team of value.teams) {
      for (let slot = 0; slot < team.members.length; slot++) {
        const m = team.members[slot];
        let playerId = m.playerId;
        if (playerId !== null) {
          const exists = await tx.execute({
            sql: "SELECT 1 FROM players WHERE id = ?",
            args: [playerId],
          });
          if (exists.rows.length === 0) playerId = null;
        }
        await tx.execute({
          sql: `INSERT INTO tournament_team_members
                  (tournament_id, team_number, slot_order, player_id, player_name, handicap_tier, is_captain)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [id, team.number, slot, playerId, m.name, m.tier, m.isCaptain ? 1 : 0],
        });
      }
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }
  const [record] = await loadTournaments(c, id);
  return json(record, 201);
}

async function handle(fn) {
  try {
    return await fn();
  } catch (err) {
    console.error(err);
    return error(500, "database error");
  }
}

export function GET() {
  return handle(list);
}

export function POST(request) {
  return handle(() => create(request));
}
