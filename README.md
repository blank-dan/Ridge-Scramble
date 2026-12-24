# Ridge-Scramble

Public deployment of the Senior-Scramble app, a mobile-friendly web app for a
weekly Monday senior golf scramble (check-in, fees, team draws, pairing
history, and results with payouts). The app itself is developed in
`Senior-Scramble`.

## Contents

- The release WebAssembly build of the Senior-Scramble frontend (`trunk build
  --release`): `index.html`, the JS loader, the `*_bg.wasm` bundle, and
  `assets/` (including the JetBrainsMono Nerd Font Mono font).
- Vercel Functions under `api/` that serve the JSON API (players, chip-in pot,
  tournaments, and scores), backed by a Turso (libSQL) SQLite database through
  `@libsql/client`. The functions apply schema migrations on startup.

## Links

- `#teams`: saved team draws, with `< Prev` / `Next >` history.
- `#results`: saved rounds, scores, and payouts.

## Configuration

The database connection comes from the `TURSO_DATABASE_URL` and
`TURSO_AUTH_TOKEN` environment variables set in Vercel. Never commit them.
