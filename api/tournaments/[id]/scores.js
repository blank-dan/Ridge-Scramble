// Saves final team scores (relative to par) for one saved tournament:
// PUT /api/tournaments/{id}/scores with
// {"scores": [{"team_number": 1, "score_to_par": -5}, ...]}.
// A null score_to_par clears that team's score.
import { error, getDb, json, readJson } from "../../_db.js";
import { loadTournaments } from "../index.js";

function parseId(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function validateScores(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body.scores)) {
    return { error: "invalid scores JSON" };
  }
  const scores = [];
  for (const entry of body.scores) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { error: "invalid scores JSON" };
    }
    const team = entry.team_number;
    if (typeof team !== "number" || !Number.isSafeInteger(team) || team < 0) {
      return { error: "invalid team_number" };
    }
    let score = null;
    if (entry.score_to_par !== undefined && entry.score_to_par !== null) {
      if (typeof entry.score_to_par !== "number" || !Number.isInteger(entry.score_to_par)) {
        return { error: "score_to_par must be an integer" };
      }
      if (entry.score_to_par < -2147483648 || entry.score_to_par > 2147483647) {
        return { error: "score_to_par out of range" };
      }
      score = entry.score_to_par;
    }
    scores.push({ team, score });
  }
  const picks = {};
  for (const field of ["winner_team_number", "second_place_team_number"]) {
    const value = body[field];
    if (value === undefined || value === null) {
      picks[field] = null;
    } else if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      return { error: `${field} must be a team number` };
    } else {
      picks[field] = value;
    }
  }
  return { value: scores, picks };
}

async function save(request, id) {
  const { value: scores, picks, error: invalid } = validateScores(await readJson(request));
  if (invalid) return error(400, invalid);
  const c = await getDb();
  const exists = await c.execute({ sql: "SELECT 1 FROM tournaments WHERE id = ?", args: [id] });
  if (exists.rows.length === 0) return error(404, "tournament not found");
  for (const { team } of scores) {
    const known = await c.execute({
      sql: "SELECT 1 FROM tournament_team_members WHERE tournament_id = ? AND team_number = ?",
      args: [id, team],
    });
    if (known.rows.length === 0) return error(400, "unknown team_number");
  }
  for (const [field, message] of [
    ["winner_team_number", "unknown winner_team_number"],
    ["second_place_team_number", "unknown second_place_team_number"],
  ]) {
    if (picks[field] !== null) {
      const known = await c.execute({
        sql: "SELECT 1 FROM tournament_team_members WHERE tournament_id = ? AND team_number = ?",
        args: [id, picks[field]],
      });
      if (known.rows.length === 0) return error(400, message);
    }
  }
  if (
    picks.winner_team_number !== null &&
    picks.winner_team_number === picks.second_place_team_number
  ) {
    return error(400, "second_place_team_number must differ from winner_team_number");
  }
  const tx = await c.transaction("write");
  try {
    await tx.execute({
      sql: "UPDATE tournaments SET winner_team_number = ?, second_place_team_number = ? WHERE id = ?",
      args: [picks.winner_team_number, picks.second_place_team_number, id],
    });
    for (const { team, score } of scores) {
      if (score === null) {
        await tx.execute({
          sql: "DELETE FROM tournament_team_scores WHERE tournament_id = ? AND team_number = ?",
          args: [id, team],
        });
      } else {
        await tx.execute({
          sql: `INSERT INTO tournament_team_scores (tournament_id, team_number, score_to_par)
                VALUES (?, ?, ?)
                ON CONFLICT(tournament_id, team_number)
                DO UPDATE SET score_to_par = excluded.score_to_par`,
          args: [id, team, score],
        });
      }
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }
  const [record] = await loadTournaments(c, id);
  return json(record);
}

export async function PUT(request, context) {
  try {
    // Vercel's Node runtime does not reliably pass dynamic segments in
    // `context.params`, so fall back to the request path.
    const params = context && context.params ? await context.params : {};
    let raw = params && typeof params.id === "string" ? params.id : null;
    if (raw === null) {
      const segments = new URL(request.url).pathname.split("/").filter(Boolean);
      const at = segments.lastIndexOf("scores");
      raw = at > 0 ? decodeURIComponent(segments[at - 1]) : undefined;
    }
    const id = parseId(raw);
    if (id === null) return error(400, "invalid tournament id");
    return await save(request, id);
  } catch (err) {
    console.error(err);
    return error(500, "database error");
  }
}
