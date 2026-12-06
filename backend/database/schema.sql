-- HTML_FORECASTER – esquema SQLite (MVP). Compatible en lo esencial con PostgreSQL.
-- Los IDs son texto con prefijo de proveedor ("sofascore:44") para permitir
-- varias fuentes de datos sin colisiones.

CREATE TABLE IF NOT EXISTS tournaments (
  id            TEXT PRIMARY KEY,
  provider      TEXT NOT NULL,
  name          TEXT NOT NULL,
  category      TEXT,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
  id            TEXT PRIMARY KEY,
  provider      TEXT NOT NULL,
  name          TEXT NOT NULL,
  short_name    TEXT,
  country       TEXT,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  id              TEXT PRIMARY KEY,
  provider        TEXT NOT NULL,
  provider_ref    TEXT,               -- id alternativo (p. ej. customId de Sofascore para H2H)
  tournament_id   TEXT REFERENCES tournaments(id),
  tournament_name TEXT,
  season_id       TEXT,
  round           TEXT,
  start_time      INTEGER NOT NULL,   -- unix segundos
  status          TEXT NOT NULL,      -- notstarted | inprogress | finished | postponed | canceled | unknown
  home_team_id    TEXT NOT NULL REFERENCES teams(id),
  away_team_id    TEXT NOT NULL REFERENCES teams(id),
  home_goals      INTEGER,            -- marcador a 90' (tiempo reglamentario)
  away_goals      INTEGER,
  home_goals_ht   INTEGER,
  away_goals_ht   INTEGER,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_matches_time ON matches(start_time);
CREATE INDEX IF NOT EXISTS idx_matches_home ON matches(home_team_id, start_time);
CREATE INDEX IF NOT EXISTS idx_matches_away ON matches(away_team_id, start_time);

-- available = 0 significa "el proveedor no tiene estadísticas" (no se reintenta)
CREATE TABLE IF NOT EXISTS match_stats (
  match_id        TEXT PRIMARY KEY REFERENCES matches(id),
  available       INTEGER NOT NULL,
  home_corners    INTEGER, away_corners    INTEGER,
  home_yellow     INTEGER, away_yellow     INTEGER,
  home_red        INTEGER, away_red        INTEGER,
  home_shots      INTEGER, away_shots      INTEGER,
  home_sot        INTEGER, away_sot        INTEGER,
  home_possession REAL,    away_possession REAL,
  home_fouls      INTEGER, away_fouls      INTEGER,
  home_xg         REAL,    away_xg         REAL,
  fetched_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS match_incidents (
  match_id   TEXT NOT NULL REFERENCES matches(id),
  type       TEXT NOT NULL,        -- goal | red_card | yellow_card | penalty_miss | substitution
  minute     INTEGER,
  side       TEXT,                 -- home | away
  player     TEXT,
  detail     TEXT
);
CREATE INDEX IF NOT EXISTS idx_incidents_match ON match_incidents(match_id);

CREATE TABLE IF NOT EXISTS h2h_links (
  match_id      TEXT NOT NULL,     -- partido programado
  h2h_match_id  TEXT NOT NULL,     -- enfrentamiento histórico
  PRIMARY KEY (match_id, h2h_match_id)
);

CREATE TABLE IF NOT EXISTS standings (
  tournament_id TEXT NOT NULL,
  season_id     TEXT NOT NULL,
  team_id       TEXT NOT NULL,
  position      INTEGER, points INTEGER, played INTEGER,
  wins INTEGER, draws INTEGER, losses INTEGER,
  goals_for INTEGER, goals_against INTEGER,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (tournament_id, season_id, team_id)
);

CREATE TABLE IF NOT EXISTS odds (
  match_id   TEXT NOT NULL,
  market     TEXT NOT NULL,        -- 1X2 | DC | OU | BTTS
  selection  TEXT NOT NULL,        -- 1 | X | 2 | 1X | over | yes ...
  line       REAL NOT NULL DEFAULT 0,
  decimal_odds REAL NOT NULL,      -- cuota actual (última captura)
  opening_odds REAL,              -- cuota de apertura (primera captura)
  closing_odds REAL,              -- cuota de cierre (captura al iniciar/terminar partido)
  opening_fetched_at INTEGER,      -- cuándo se capturó la apertura
  closing_fetched_at INTEGER,     -- cuándo se capturó el cierre
  source     TEXT,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, market, selection, line)
);

-- Instantánea completa de cada pronóstico (trazabilidad total)
CREATE TABLE IF NOT EXISTS forecasts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id        TEXT NOT NULL REFERENCES matches(id),
  created_at      INTEGER NOT NULL,
  model_version   TEXT NOT NULL,
  params_json     TEXT NOT NULL,
  inputs_json     TEXT NOT NULL,     -- datos de entrada (medias, muestras, Elo...)
  output_json     TEXT NOT NULL,     -- probabilidades, matriz, explicación
  quality_json    TEXT NOT NULL,
  post_analysis_json TEXT,           -- análisis tras el partido (por qué falló)
  is_latest       INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_forecasts_match ON forecasts(match_id, is_latest);

-- Una fila por evento binario pronosticado (base de métricas)
CREATE TABLE IF NOT EXISTS predictions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  forecast_id   INTEGER NOT NULL REFERENCES forecasts(id),
  match_id      TEXT NOT NULL REFERENCES matches(id),
  market        TEXT NOT NULL,      -- 1X2 | DC | OU | BTTS | CORNERS | CARDS | TEAM_OU
  selection     TEXT NOT NULL,
  line          REAL NOT NULL DEFAULT 0,
  probability   REAL NOT NULL,
  components_json TEXT,             -- probabilidad de cada submodelo
  odds          REAL,
  is_pick       INTEGER NOT NULL DEFAULT 0,
  outcome       INTEGER,            -- 1 ocurrió, 0 no, NULL pendiente
  void          INTEGER NOT NULL DEFAULT 0,
  settled_at    INTEGER,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pred_match ON predictions(match_id);
CREATE INDEX IF NOT EXISTS idx_pred_open ON predictions(outcome, void);

CREATE TABLE IF NOT EXISTS model_params (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  sample_size INTEGER,
  metric_json TEXT,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS model_params_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  key         TEXT NOT NULL,
  value_json  TEXT NOT NULL,
  sample_size INTEGER,
  metric_json TEXT,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,
  target_date TEXT,
  started_at  INTEGER NOT NULL,
  finished_at INTEGER,
  status      TEXT NOT NULL,
  requests    INTEGER,
  summary_json TEXT,
  error       TEXT
);

-- ===================== Tablas de la especificación Enterprise =====================

-- Instantáneas de Elo (general, ofensivo, defensivo, local y visitante)
CREATE TABLE IF NOT EXISTS elo_ratings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id       TEXT NOT NULL REFERENCES teams(id),
  elo_overall   REAL NOT NULL,
  elo_attack    REAL NOT NULL,
  elo_defense   REAL NOT NULL,
  elo_home      REAL,
  elo_away      REAL,
  games         INTEGER NOT NULL,
  calculated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_elo_team ON elo_ratings(team_id, calculated_at);

-- Probabilidades 1X2 de cada modelo individual por pronóstico (comparador de modelos)
CREATE TABLE IF NOT EXISTS model_predictions (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  forecast_id         INTEGER NOT NULL REFERENCES forecasts(id),
  match_id            TEXT NOT NULL REFERENCES matches(id),
  model_name          TEXT NOT NULL,
  home_probability    REAL NOT NULL,
  draw_probability    REAL NOT NULL,
  away_probability    REAL NOT NULL,
  expected_home_goals REAL,
  expected_away_goals REAL,
  generated_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_modelpred_match ON model_predictions(match_id);

-- Apuestas de valor detectadas en el momento del pronóstico (antes del partido)
CREATE TABLE IF NOT EXISTS value_bets (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  forecast_id           INTEGER NOT NULL REFERENCES forecasts(id),
  match_id              TEXT NOT NULL REFERENCES matches(id),
  market                TEXT NOT NULL,
  selection             TEXT NOT NULL,
  line                  REAL NOT NULL DEFAULT 0,
  odds                  REAL NOT NULL,
  closing_odds REAL,                -- cuota de cierre (si disponible)
  model_probability     REAL NOT NULL,
  bookmaker_probability REAL NOT NULL,
  closing_implied_no_vig REAL,      -- probabilidad implícita sin margen del cierre
  edge_percent          REAL NOT NULL,
  expected_value        REAL NOT NULL,
  kelly_fraction        REAL NOT NULL,
  stake                 REAL NOT NULL,
  confidence_score      REAL NOT NULL,
  accepted              INTEGER NOT NULL,      -- 1 recomendada, 0 descartada
  discard_reason        TEXT,
  clv REAL,                  -- Closing Line Value (cierre - apertura)
  outcome               INTEGER,
  profit                REAL,
  created_at            INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_value_match ON value_bets(match_id);

-- Apuestas en vivo (live betting) - entradas realizadas durante el partido
CREATE TABLE IF NOT EXISTS live_bets (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id              TEXT NOT NULL REFERENCES matches(id),
  market                TEXT NOT NULL,        -- 1X2 | DC | OU | BTTS | CORNERS | CARDS | TEAM_OU
  selection             TEXT NOT NULL,        -- 1 | X | 2 | 1X | over | yes | home | away ...
  line                  REAL NOT NULL DEFAULT 0,
  odds                  REAL NOT NULL,        -- cuota en el momento de la apuesta
  live_odds REAL,                             -- cuota actual del mercado (para seguimiento)
  model_probability     REAL NOT NULL,        -- probabilidad del modelo en vivo en el momento
  implied_probability   REAL NOT NULL,        -- 1/odds (probabilidad implícita de la cuota)
  edge_percent          REAL NOT NULL,
  expected_value        REAL NOT NULL,
  kelly_fraction        REAL NOT NULL,
  stake                 REAL NOT NULL,
  confidence_score      REAL NOT NULL,
  minute                INTEGER NOT NULL,     -- minuto del partido cuando se apostó
  home_goals_at_bet     INTEGER,              -- marcador local al apostar
  away_goals_at_bet     INTEGER,              -- marcador visitante al apostar
  outcome               INTEGER,              -- 1 ganó, 0 perdió, NULL pendiente
  profit                REAL,
  created_at            INTEGER NOT NULL,
  settled_at            INTEGER
);
CREATE INDEX IF NOT EXISTS idx_livebet_match ON live_bets(match_id);
CREATE INDEX IF NOT EXISTS idx_livebet_open ON live_bets(outcome, settled_at);

CREATE TABLE IF NOT EXISTS calibration_results (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  scope       TEXT NOT NULL,                 -- mercado o modelo
  n           INTEGER NOT NULL,
  brier_score REAL, logloss REAL, rps REAL, ece REAL, mce REAL, sharpness REAL,
  method      TEXT,                          -- none | platt | isotonic
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS backtesting_results (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  strategy     TEXT NOT NULL,
  total_bets   INTEGER NOT NULL,
  wins         INTEGER NOT NULL,
  losses       INTEGER NOT NULL,
  staked       REAL NOT NULL,
  profit       REAL NOT NULL,
  roi          REAL,
  yield        REAL,
  max_drawdown REAL,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ml_training_history (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  model_name        TEXT NOT NULL,
  training_samples  INTEGER NOT NULL,
  validation_samples INTEGER NOT NULL,
  accuracy          REAL,
  logloss           REAL,
  brier             REAL,
  baseline_brier    REAL,
  adopted           INTEGER NOT NULL,
  reason            TEXT,
  started_at        INTEGER NOT NULL,
  finished_at       INTEGER NOT NULL
);

-- Vistas
CREATE VIEW IF NOT EXISTS recent_matches AS
  SELECT m.*, ht.name AS home_name, at.name AS away_name FROM matches m
  JOIN teams ht ON ht.id = m.home_team_id JOIN teams at ON at.id = m.away_team_id
  ORDER BY m.start_time DESC;

CREATE VIEW IF NOT EXISTS model_roi AS
  SELECT strategy, AVG(roi) AS avg_roi, SUM(profit) AS total_profit, MAX(created_at) AS last_run
  FROM backtesting_results GROUP BY strategy;

-- Immutable snapshots of a displayed ranking, not a betting ledger.
CREATE TABLE IF NOT EXISTS ranking_snapshots (
 id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('filtered','unfiltered')), captured_at INTEGER NOT NULL, payload_json TEXT NOT NULL,
 UNIQUE(day,mode,payload_json)
);
-- All emitted versions remain available for longitudinal analysis. Only the
-- current pick contributes to the application's primary performance metrics.
CREATE VIEW IF NOT EXISTS prediction_history_results AS
SELECT p.id AS prediction_id, p.forecast_id, p.match_id, f.model_version,
       f.is_latest, p.created_at, m.start_time, p.market, p.selection, p.line,
       p.probability, p.confidence_score, p.is_pick, m.status,
       m.home_goals, m.away_goals, p.void, p.outcome AS recorded_outcome,
       CASE
         WHEN p.created_at >= m.start_time OR m.status <> 'finished'
           OR m.home_goals IS NULL OR m.away_goals IS NULL THEN NULL
         WHEN p.outcome IS NOT NULL THEN p.outcome
         WHEN p.market = '1X2' THEN CASE p.selection WHEN '1' THEN m.home_goals > m.away_goals WHEN 'X' THEN m.home_goals = m.away_goals WHEN '2' THEN m.home_goals < m.away_goals END
         WHEN p.market = 'DC' THEN CASE p.selection WHEN '1X' THEN m.home_goals >= m.away_goals WHEN 'X2' THEN m.home_goals <= m.away_goals WHEN '12' THEN m.home_goals <> m.away_goals END
         WHEN p.market = 'OU' THEN CASE p.selection WHEN 'over' THEN m.home_goals + m.away_goals > p.line WHEN 'under' THEN m.home_goals + m.away_goals < p.line END
         WHEN p.market = 'BTTS' THEN CASE p.selection WHEN 'yes' THEN MIN(m.home_goals,m.away_goals)>0 WHEN 'no' THEN MIN(m.home_goals,m.away_goals)=0 END
         WHEN p.market = 'TEAM_OU' THEN CASE p.selection WHEN 'home' THEN m.home_goals > p.line WHEN 'away' THEN m.away_goals > p.line END
         WHEN p.market IN ('CORNERS','CARDS') THEN
           (SELECT MIN(q.outcome) FROM predictions q WHERE q.match_id=p.match_id
              AND q.market=p.market AND q.selection=p.selection AND q.line=p.line
              AND q.void=0 HAVING MIN(q.outcome)=MAX(q.outcome))
       END AS historical_outcome
FROM predictions p JOIN forecasts f ON f.id=p.forecast_id JOIN matches m ON m.id=p.match_id;
