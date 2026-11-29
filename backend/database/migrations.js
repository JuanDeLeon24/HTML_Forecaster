'use strict';
/**
 * Migraciones incrementales e idempotentes (bases creadas con versiones anteriores,
 * incluida la base guardada en el navegador por la versión de archivo único).
 *
 * Soporta dos tipos de migración:
 *  - ALTER TABLE ADD COLUMN (para columnas nuevas en tablas existentes)
 *  - CREATE TABLE IF NOT EXISTS (para tablas nuevas)
 */
const COLUMNS = [
  ['predictions', 'calibrated', 'INTEGER NOT NULL DEFAULT 0'],
  ['predictions', 'raw_probability', 'REAL'],
  ['predictions', 'confidence_score', 'REAL'],
  ['odds', 'opening_odds', 'REAL'],
  ['odds', 'closing_odds', 'REAL'],
  ['odds', 'opening_fetched_at', 'INTEGER'],
  ['odds', 'closing_fetched_at', 'INTEGER'],
  ['value_bets', 'closing_odds', 'REAL'],
  ['value_bets', 'closing_implied_no_vig', 'REAL'],
  ['value_bets', 'clv', 'REAL'],
];

const TABLES = [
  `CREATE TABLE IF NOT EXISTS live_final_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, match_id TEXT NOT NULL REFERENCES matches(id),
    observed_at INTEGER NOT NULL, home_goals INTEGER NOT NULL CHECK(home_goals>=0),
    away_goals INTEGER NOT NULL CHECK(away_goals>=0), provider TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_live_final_match ON live_final_observations(match_id,observed_at)`,
  `CREATE TABLE IF NOT EXISTS historical_odds (
     match_id TEXT NOT NULL REFERENCES matches(id), market TEXT NOT NULL, selection TEXT NOT NULL,
     line REAL NOT NULL, source TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('historical_opening','historical_closing')),
     decimal_odds REAL NOT NULL CHECK(decimal_odds>1 AND decimal_odds<=1000), imported_at INTEGER NOT NULL,
     PRIMARY KEY(match_id,market,selection,line,source,phase)
  )`,
  `CREATE TABLE IF NOT EXISTS live_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT, match_id TEXT NOT NULL REFERENCES matches(id),
    captured_at INTEGER NOT NULL, forecast_id INTEGER, payload_json TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_live_snapshots_match ON live_snapshots(match_id,captured_at)`,
  `CREATE TABLE IF NOT EXISTS live_quote_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, snapshot_id INTEGER NOT NULL REFERENCES live_snapshots(id),
    bet_id INTEGER REFERENCES live_bets(id), observed_at INTEGER NOT NULL, source TEXT NOT NULL,
    market TEXT NOT NULL, selection TEXT NOT NULL, line REAL NOT NULL, odds REAL NOT NULL CHECK(odds>1 AND odds<=1000),
    provenance TEXT NOT NULL
  )`,
  `
  CREATE TABLE IF NOT EXISTS live_bets (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id              TEXT NOT NULL REFERENCES matches(id),
    market                TEXT NOT NULL,
    selection             TEXT NOT NULL,
    line                  REAL NOT NULL DEFAULT 0,
    odds                  REAL NOT NULL,
    live_odds REAL,
    model_probability     REAL NOT NULL,
    implied_probability   REAL NOT NULL,
    edge_percent          REAL NOT NULL,
    expected_value        REAL NOT NULL,
    kelly_fraction        REAL NOT NULL,
    stake                 REAL NOT NULL,
    confidence_score      REAL NOT NULL,
    minute                INTEGER NOT NULL,
    home_goals_at_bet     INTEGER,
    away_goals_at_bet     INTEGER,
    outcome               INTEGER,
    profit                REAL,
    created_at            INTEGER NOT NULL,
    settled_at            INTEGER
  )
  `,
  `CREATE INDEX IF NOT EXISTS idx_livebet_match ON live_bets(match_id)`,
  `CREATE INDEX IF NOT EXISTS idx_livebet_open ON live_bets(outcome, settled_at)`,
];

function migrate(db) {
  for (const [table, col, def] of COLUMNS) {
    const cols = db.all(`PRAGMA table_info(${table})`).map((c) => c.name);
    if (cols.length && !cols.includes(col)) db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  }
  for (const stmt of TABLES) {
    db.run(stmt);
  }
}

module.exports = { migrate };
