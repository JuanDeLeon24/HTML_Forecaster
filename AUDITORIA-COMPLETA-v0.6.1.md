# AUDITORÍA COMPLETA – HTML_FORECASTER v0.6.1

Fecha de generación: 2026-11-28 · Actualizado con datos reales: 2026-12-06
Repositorio: C:\Users\sebas\OneDrive\Escritorio\HTML_Forecaster
Rama principal: unificacion-v0.6
Ramas adicionales: feature/nba, feature/nfl
Versión: 0.6.1
Node.js: >= 22.5.0
Dependencias de producción: express ^4.21.2
Dependencias de desarrollo: chart.js ^4.4.1, esbuild ^0.24.2, sql.js ^1.12.0, tailwindcss ^3.4.16

---

## 1. RESUMEN EJECUTIVO

HTML_Forecaster es una plataforma local de análisis y predicción probabilística de fútbol basada en evidencia estadística. No es una casa de apuestas ni un servicio en la nube: se ejecuta localmente (servidor Node.js o archivo único autocontenido para abrir con doble clic en el navegador).

### Funcionamiento principal
1. **Recolección**: descarga partidos de una fecha desde un proveedor (Sofascore por defecto, con respaldo Football-Data y API-Football), guarda histórico de equipos, estadísticas, H2H, clasificaciones y cuotas.
2. **Pronóstico**: para cada partido no iniciado, combina modelos (Poisson, Dixon-Coles, Elo, ponderado, xG, logística) en un ensamble, calcula probabilidades para múltiples mercados, evalúa apuestas de valor (EV, Kelly), asigna calidad del dato y confianza (0–100, niveles A+…D).
3. **Liquidación**: cuando los partidos terminan, compara las predicciones con el resultado real y guarda el análisis post-partido ("¿por qué falló?").
4. **Aprendizaje**: reajusta pesos del ensamble, ρ de Dixon-Coles, calibración por mercado y regresión logística usando validación temporal (sin fuga de información).
5. **Interfaz**: dashboard, análisis por partido, apuestas de valor, estadísticas y backtesting, historial, en vivo y WhatsApp.

### Reglas invariables
- **Sin datos inventados**: los datos sintéticos solo viven en `tests/`.
- **No pronosticar sin muestra suficiente**: si un equipo tiene menos de `minTeamSample` partidos, no se emite pronóstico.
- **Cero fuga de información**: solo se usan partidos terminados antes del inicio del partido a pronosticar; solo se pronostican partidos no iniciados.
- **Validación obligatoria**: partido inválido → rechazado; estadística inválida → campo anulado; pronóstico inválido → no se guarda.
- **Trazabilidad total**: cada pronóstico guarda versión de modelo, parámetros, entradas, salida, calidad y análisis post-partido.

---

## 2. ARQUITECTURA DEL SISTEMA

### 2.1 Estructura de directorios

```
HTML_Forecaster/
├── backend/
│   ├── server.js              # Express: /api + estáticos
│   ├── cli.js                 # Línea de comandos (collect, forecast, settle, learn, daily, bootstrap)
│   ├── scheduler.js           # Planificador interno opcional (ciclo diario, backup, settle)
│   ├── services.js            # Casos de uso (collect, forecast, settle, learn, daily, bootstrap)
│   ├── config.js              # Configuración central (env + parámetros)
│   ├── modelConfig.js         # Parámetros por defecto del modelo (versión 0.6.1)
│   ├── providers/             # Fuentes de datos
│   │   ├── BaseProvider.js    # Contrato canónico
│   │   ├── index.js           # Registro de proveedores
│   │   ├── fallback.js        # Failover automático con enrutado por prefijo de ID
│   │   ├── sofascore/         # client.js + mapper.js (API JSON no oficial)
│   │   ├── footballData/      # client.js (API gratuita, 10 req/min)
│   │   └── apiFootball/       # client.js (api-sports.io, 100 req/día plan gratuito)
│   ├── collectors/            # Recolección de datos
│   │   ├── index.js           # runDailyCollection (presupuesto de peticiones)
│   │   ├── bootstrap.js       # Carga inicial de temporadas completas
│   │   ├── fixtures.js        # Partidos del día (sin mezclar proveedores)
│   │   ├── historical.js      # Histórico, estadísticas, H2H, clasificaciones
│   │   ├── results.js         # Actualización de resultados
│   │   └── live.js            # Refresco de partidos en vivo
│   ├── analyzers/             # Motores de análisis
│   │   ├── teamForm.js        # Perfil de equipo (5/10/20/50 partidos, sede, bayesiano Gamma-Poisson)
│   │   ├── h2h.js             # Head to Head
│   │   ├── goals.js           # Goles esperados (λ) Poisson + Dixon-Coles
│   │   ├── corners.js         # Corners
│   │   ├── cards.js           # Tarjetas
│   │   ├── countModel.js      # Modelo genérico de conteos (Poisson / Binomial Negativa)
│   │   ├── results.js         # Ensamble 1X2
│   │   └── valuebets.js       # Valor esperado, probabilidad implícita sin margen
│   ├── models/                # Modelos matemáticos
│   │   ├── poisson.js         # Matriz Poisson + Dixon-Coles + fitRho
│   │   ├── bivariatePoisson.js # Poisson bivariado Karlis-Ntzoufras
│   │   ├── elo.js             # Elo general, ofensivo, defensivo, local/visitante
│   │   ├── weighted.js        # Modelo ponderado heurístico (nivel 1)
│   │   └── logistic.js        # Regresión logística multinomial softmax
│   ├── engine/                # Motor de pronóstico
│   │   ├── forecast.js        # forecastMatch + runForecasts (orquestador principal)
│   │   ├── combinations.js    # Probabilidad conjunta exacta + combinaciones sugeridas
│   │   ├── ranking.js         # Rankings Top 10 (confianza, valor, combinaciones, BTTS, Over, etc.)
│   │   ├── quality.js         # Calidad del dato 0–100
│   │   ├── confidence.js      # Score de confianza 0–100 con factores
│   │   ├── valueBets.js       # Evaluación de apuestas de valor (EV, Kelly, descartes)
│   │   ├── explain.js         # Explicabilidad "¿por qué?"
│   │   ├── markets.js         # Catálogo de mercados, etiquetas, liquidación
│   │   └── live.js            # Análisis en vivo (Poisson sobre tiempo restante)
│   ├── validation/            # Validación y liquidación
│   │   ├── settle.js          # Liquidación de predicciones pendientes
│   │   ├── metrics.js         # Métricas (Brier, LogLoss, RPS, ECE, ROI, Yield, bootstrap IC)
│   │   └── failureAnalysis.js # Análisis post-partido "¿por qué falló?"
│   ├── learning/              # Aprendizaje continuo
│   │   ├── params.js          # Parámetros efectivos = default + aprendidos
│   │   ├── weights.js         # Pesos del ensamble, ρ, logística, calibración, derive detection
│   │   └── walkForward.js     # Validación temporal (expanding/rolling), deriva, paired improvement
│   ├── calibration/           # Calibración automática por mercado
│   │   ├── index.js           # ECE, MCE, sharpness, chooseCalibration
│   │   ├── platt.js           # Platt scaling (logit)
│   │   └── isotonic.js        # Regresión isotónica (PAV)
│   ├── database/
│   │   ├── schema.sql         # Esquema SQLite (MVP, compatible PostgreSQL)
│   │   ├── db.js              # Acceso a node:sqlite (WAL, foreign_keys, busy_timeout)
│   │   ├── migrations.js      # Migraciones idempotentes
│   │   └── repositories.js    # TODO el SQL de la aplicación
│   ├── validators/            # Validación de datos antes de guardar
│   │   └── index.js           # validateMatch, sanitizeStats, validateOdds, validateForecastOutput
│   ├── lib/                   # Utilidades
│   │   ├── http.js            # RateLimitedClient (límite de ritmo, reintentos, timeout)
│   │   ├── dates.js           # localDate, today, shiftDate, dayRange, nowSec
│   │   ├── logger.js          # Logging estructurado, rotación de archivos de log
│   │   ├── env.js             # Cargador .env mínimo
│   │   ├── jobs.js            # Gestor de tareas en segundo plano
│   │   ├── math.js            # Utilidades estadísticas puras (Poisson, logGamma, countOver, etc.)
│   │   ├── backup.js          # Copias de seguridad SQLite (VACUUM INTO)
│   │   └── whatsapp.js        # Envío Meta Cloud API / Twilio, buildTopMessage
│   └── routes/
│       ├── api.js             # Express router (rate limiting, token, auditoría)
│       └── handlers.js        # Manejadores de API independientes del transporte
├── frontend/                  # Interfaz de usuario (sin build, vanilla JS)
│   ├── index.html, analysis.html, stats.html, history.html, live.html, value.html
│   └── assets/
│       ├── common.js          # Utilidades compartidas (HF.api, tabla, gráficos, WhatsApp Web)
│       ├── index.js           # Dashboard principal (partidos del día, Top 10, recolección)
│       ├── analysis.js        # Análisis detallado de un partido
│       ├── stats.js           # Calibración y backtesting
│       ├── history.js         # Historial de predicciones
│       ├── live.js            # En vivo (probabilidades por minuto)
│       ├── value.js           # Centro de apuestas de valor
│       └── app.css            # Tokens de diseño (claro/oscuro)
├── standalone/                # Versión de archivo único (navegador)
│   ├── main.js                # Punto de entrada (sql.js, IndexedDB, transporte, bookmarklet)
│   ├── config.js              # Configuración standalone (localStorage)
│   ├── db.js                  # BrowserDatabase (sql.js + IndexedDB)
│   ├── cachedHttp.js          # Cliente HTTP desde archivo importado
│   ├── bookmarklet.src.js     # Recolector para ejecutar dentro de sofascore.com
│   ├── logger.js              # Logger de navegador
│   ├── dbStub.js              # Stub para node:sqlite en navegador
│   └── settings.js            # Página "Datos y ajustes" (standalone)
├── scripts/
│   ├── build-standalone.js    # Genera dist/HTML_Forecaster.html (esbuild + esbuild)
│   ├── backup-db.js           # Copia de seguridad manual
│   ├── health-check.js        # Integridad de la base, conteos, últimos errores
│   ├── generate-data-report.js # Genera docs/DATOS-OBTENIDOS.md
│   ├── test-provider.js       # Prueba de conexión con el proveedor
│   └── tailwind.config.js     # Configuración Tailwind para el archivo único
├── dist/
│   └── HTML_Forecaster.html   # Archivo único autocontenido (1.31 MB)
├── tests/
│   ├── v06.test.js            # Pruebas de proveedores, failover, fixtures, bootstrap
│   ├── api.test.js            # Pruebas de integración API completa
│   ├── pipeline.test.js       # Pipeline completo (recolectar → pronosticar → liquidar → métricas)
│   ├── math.test.js           # Pruebas matemáticas (Poisson, Elo, ponderado, métricas, mapper)
│   ├── enterprise.test.js     # Pruebas enterprise (validación, calibración, walk-forward, backtesting, logística, confianza, valor)
│   └── helpers/fakeProvider.js # Proveedor sintético SOLO para tests
├── docs/
│   ├── ARCHITECTURE.md, MODELS.md, CALIBRATION.md, API.md, DATABASE.md, COMPLIANCE.md
│   ├── AUDIT.md, ENTERPRISE_PLAN.md, BASELINE.md, ROADMAP.md
│   ├── UNIFICACION-v0.6.md, CAMBIOS-v0.6.1.md, GUIA-INSTALACION-LOCAL.md, DATOS-OBTENIDOS.md
│   └── prompts/               # Prompts de desarrollo y auditoría
├── package.json
├── .env.example
└── README.md
```

### 2.2 Reglas de dependencia (Clean Architecture)

1. `models/` y `lib/math.js` son **funciones puras**: no conocen la base de datos ni la red.
2. `analyzers/` y `engine/` trabajan con filas de la base y objetos canónicos, nunca con JSON de un proveedor.
3. Solo `providers/<x>/` conoce el formato de una fuente externa.
4. Solo `database/repositories.js` contiene SQL → migrar a PostgreSQL implica reescribir `db.js` y adaptar ese archivo.
5. `services.js` orquesta; API, CLI y planificador solo llaman a servicios.

---

## 3. FLUJO DE DATOS COMPLETO

### 3.1 Flujo diario (ciclo `daily`)

```
settle → learn → collect → forecast
  ↓       ↓       ↓       ↓
Liquidar  Reajustar Descargar Pronosticar
resultados parámetros partidos    partidos
                                      no iniciados
```

### 3.2 Detalle de cada fase

#### A) `settle` (liquidación de resultados)
- Refresca partidos terminados hace ≥ 2.5 horas desde el proveedor.
- Para cada partido terminado, liquida todas las predicciones pendientes usando `engine/markets.settle()`.
- Partidos aplazados/cancelados → predicciones anuladas (`outcome = null`).
- Guarda análisis post-partido (`failureAnalysis.analyze`) con causas: expulsiones, penales fallados, goles tempranos, varianza de definición (xG vs goles), perfil de juego diferente.
- También liquida las apuestas de valor registradas antes del partido.

#### B) `learn` (aprendizaje continuo)
- **Regresión logística**: entrena con partidos jugados, se adopta si supera a Poisson-DixonColes fuera de muestra (validación temporal).
- **Pesos del ensamble**: rejilla sobre el símplex (paso 0.1) minimizando el Brier del 1X2; encogidos hacia los valores por defecto según muestra (α = n/(n+200)).
- **ρ de Dixon-Coles**: máxima verosimilitud condicional a λ guardados, encogido hacia el valor por defecto (α = n/(n+300)).
- **Calibración por mercado**: Platt o Isotónica, adoptada solo si mejora el Brier fuera de muestra con ≥ 300 predicciones y ≥ 1 error estándar.
- **Detección de deriva**: prueba z de medias entre error reciente y histórico; congela pesos si z > 2.
- Toda decisión queda registrada en `ml_training_history`.

#### C) `collect` (recolección de datos)
1. **fixtures**: descarga partidos programados de la fecha desde el proveedor.
2. **histórico por equipo**: si el equipo no tiene partido reciente en la base (≤ `teamHistoryMaxAgeDays` días), descarga sus últimos N partidos terminados.
3. **estadísticas**: para partidos terminados sin stats, descarga estadísticas (corners, tarjetas, tiros, posesión, xG, etc.) hasta `maxStatsPerRun`.
4. **H2H**: si hay menos de 3 enfrentamientos guardados, descarga H2H y sus estadísticas.
5. **clasificaciones**: descarga clasificación del torneo/temporada si no está guardada.
6. **cuotas**: descarga cuotas del partido si queda presupuesto de peticiones.

Presupuesto: `maxRequestsPerRun` (default 85) y `maxStatsPerRun` (default 25). Al agotarse, el ciclo termina con los datos obtenidos.

#### D) `forecast` (pronóstico)
Para cada partido no iniciado:
1. Construye perfiles de ambos equipos (últimos 50 partidos, ventanas 5/10/20/50, por sede).
2. Calcula λ (goles esperados) con Poisson + Dixon-Coles + ajuste H2H.
3. Combina modelos en ensamble (Poisson-DC, Elo, ponderado, xG, logística).
4. Reescala la matriz de marcadores para que el 1X2 coincida con el ensamble.
5. Calcula mercados derivados: DC, O/U (0.5–4.5), BTTS, TEAM_OU, CORNERS, CARDS.
6. Evalúa calidad del dato (0–100) y score de confianza (0–100).
7. Calcula apuestas de valor (EV, Kelly, descartes automáticos).
8. Genera explicabilidad por ablación y combinaciones sugeridas.
9. Guarda todo en la base de datos.

---

## 4. CONFIGURACIÓN

### 4.1 .env.example (referencia completa)

```
# Puerto y host del servidor (por defecto solo localhost: los endpoints de recolección no tienen autenticación)
PORT=3000
HOST=127.0.0.1

# Zona horaria usada para decidir a qué "día" pertenece un partido
TIMEZONE=America/Bogota

# Ruta de la base de datos SQLite
DB_PATH=./data/forecaster.db

# Proveedor de datos activo: sofascore | football-data | api-football
DATA_PROVIDER=sofascore
# Respaldo automático si el principal falla (vacío = sin respaldo)
FALLBACK_PROVIDER=

# football-data.org — clave gratuita en https://www.football-data.org/client/register
# (plan gratuito: resultados y calendario; SIN estadísticas, cuotas ni H2H)
FOOTBALL_DATA_API_KEY=
# IDs de football-data (NO son los de Sofascore): 2021 Premier, 2016 Championship, 2014 LaLiga,
# 2002 Bundesliga, 2019 Serie A, 2015 Ligue 1, 2001 Champions League
FOOTBALL_DATA_COMPETITIONS=2021,2016,2014,2002,2019,2015,2001

# API-Football (api-sports.io) — plan gratuito 100 peticiones/día
API_FOOTBALL_API_KEY=
# IDs de API-Football: 39 Premier, 40 Championship, 140 LaLiga, 78 Bundesliga, 135 Serie A, 61 Ligue 1, 2 UCL, 3 UEL, 848 UECL
API_FOOTBALL_LEAGUES=39,40,140,78,135,61,2,3,848
# Primera temporada que permite el plan (el gratuito solo accede a 2022–2024)
API_FOOTBALL_SEASON_START=2024

# Temporadas completas a cargar en el histórico inicial (npm run bootstrap), 1–5
BOOTSTRAP_SEASONS=2
SOFASCORE_BASE_URL=https://api.sofascore.com/api/v1

# Milisegundos mínimos entre peticiones (respetar al proveedor)
REQUEST_INTERVAL_MS=450
REQUEST_RETRIES=3
REQUEST_TIMEOUT_MS=15000

# Profundidad del histórico
HISTORY_DEPTH=20        # partidos por equipo para goles/forma (máx. 50)
STATS_DEPTH=10          # partidos por equipo con estadísticas (corners/tarjetas)
H2H_STATS_DEPTH=5       # enfrentamientos directos con estadísticas

# IDs de "uniqueTournament" de SOFASCORE separados por coma (vacío = todos). Solo aplican a Sofascore.
TOURNAMENTS=17,18,8,35,23,34,7,679,17015
# Máximo de partidos a procesar por día (0 = sin límite)
MAX_MATCHES=0

# Presupuesto por ciclo de recolección (el plan gratuito de API-Football permite 100 peticiones/día).
MAX_REQUESTS_PER_RUN=85
# Estadísticas nuevas (corners/tarjetas/xG) por ciclo
MAX_STATS_PER_RUN=25
# Si el equipo ya tiene un partido en la base más reciente que estos días, no se repite su histórico
TEAM_HISTORY_MAX_AGE_DAYS=3

# Planificador interno (cron simplificado): 1 = activo
SCHEDULER_ENABLED=0

LOG_LEVEL=info

# Token opcional para las acciones POST de la API (vacío = sin token, solo localhost)
API_TOKEN=

# WhatsApp Web (tu propia cuenta, sin APIs): número de DESTINO con código de país, solo dígitos.
WHATSAPP_WEB_TO=

# WhatsApp API oficial (opcional, envío 100 % automático; requiere número de WhatsApp Business)
WHATSAPP_ENABLED=0
# 1 = enviar automáticamente tras el ciclo diario del planificador
WHATSAPP_AUTO=0
WHATSAPP_PROVIDER=meta
WHATSAPP_TO=
WHATSAPP_META_TOKEN=
WHATSAPP_META_PHONE_ID=
TWILIO_SID=
TWILIO_TOKEN=
TWILIO_FROM=
```

### 4.2 config.js (configuración central)

Carga variables de entorno desde `.env` y expone un objeto `config` con todas las secciones:
- `root`, `port`, `host`, `timezone`, `dbPath`, `logLevel`, `logFile`
- `provider`, `fallbackProvider`
- `sofascore`, `footballData`, `apiFootball`, `whatsapp`, `http`, `collection`, `scheduler`, `model`

### 4.3 modelConfig.js (parámetros del modelo v0.6.1)

```js
module.exports = {
  version: '0.6.1',
  weightedFactors: { form: 0.35, h2h: 0.2, home: 0.1, attack: 0.2, defense: 0.15 },
  weightedSlope: 3.0,
  ensemble: { poisson: 0.4, elo: 0.2, weighted: 0.2, xg: 0.2, logistic: 0 },
  dixonColesRho: -0.08,
  eloK: 20,
  eloHomeAdvantage: 65,
  eloInitial: 1500,
  baseDrawRate: 0.26,
  shrinkageGames: 3,
  decayHalfLifeDays: 180,
  h2hGoalsWeight: 0.15,
  maxGoals: 10,
  bivariateLambda3: 0.1,
  minXgSample: 5,
  minCalibrationSample: 300,
  minLearningSample: 60,
  holdoutFraction: 0.3,
  minLogisticSample: 200,
  logisticL2: 1.0,
  bankroll: 100,
  kellyFraction: 0.25,
  maxStakePct: 0.05,
  minValueConfidence: 60,
  minEdge: 0.02,
  maxOverround: 0.08,
  maxBetsPerDay: 5,
  maxDailyStakePct: 0.15,
  minTeamSample: 5,
  minStatsSample: 3,
};
```

### Ponderaciones del ensamble (por defecto)
| Modelo | Peso | Descripción |
|--------|------|-------------|
| Poisson-DixonColes | 0.40 | Modelo matemático de goles |
| Elo | 0.20 | Rating de fuerza relativa |
| Ponderado | 0.20 | Heurístico (forma, H2H, localía, ataque, defensa) |
| xG/xGA | 0.20 | Goles esperados |
| Regresión logística | 0.00 | Entrenado si supera a Poisson-DC fuera de muestra |

Los pesos se aprenden con validación temporal y se encogen hacia los valores por defecto según la muestra (α = n/(n+200)).

---

## 5. BASE DE DATOS (schema.sql)

Todas las tablas usan IDs con prefijo de proveedor (ej. `sofascore:team:44`) para permitir múltiples fuentes sin colisiones.

### 5.1 Tablas principales

| Tabla | Descripción |
|-------|-------------|
| `tournaments` | Competiciones (id, provider, name, category, updated_at) |
| `teams` | Equipos (id, provider, name, short_name, country, updated_at) |
| `matches` | Partidos (id, provider, provider_ref, tournament_id, season_id, round, start_time, status, home_team_id, away_team_id, home_goals, away_goals, home_goals_ht, away_goals_ht, updated_at) |
| `match_stats` | Estadísticas por partido (corners, amarillas, rojas, tiros, tiros al arco, posesión, faltas, xG, available) |
| `match_incidents` | Incidencias (goles, expulsiones, amarillas, penales fallados, minuto, lado, jugador) |
| `h2h_links` | Enlaces H2H (match_id, h2h_match_id) |
| `standings` | Clasificaciones (tournament_id, season_id, team_id, position, points, played, wins, draws, losses, goals_for, goals_against) |
| `odds` | Cuotas (match_id, market, selection, line, decimal_odds, source, fetched_at) |
| `forecasts` | Instantánea de pronóstico (match_id, created_at, model_version, params_json, inputs_json, output_json, quality_json, post_analysis_json, is_latest) |
| `predictions` | Predicciones binarias (forecast_id, match_id, market, selection, line, probability, raw_probability, calibrated, confidence_score, components_json, odds, is_pick, outcome, void, settled_at) |
| `model_params` | Parámetros aprendidos (key, value_json, sample_size, metric_json, updated_at) |
| `model_params_history` | Historial de parámetros aprendidos |
| `collection_runs` | Ejecuciones de recolección (kind, target_date, started_at, finished_at, status, requests, summary_json, error) |
| `elo_ratings` | Snapshots de Elo (team_id, elo_overall, elo_attack, elo_defense, elo_home, elo_away, games, calculated_at) |
| `model_predictions` | 1X2 por modelo individual (forecast_id, match_id, model_name, home_probability, draw_probability, away_probability, expected_home_goals, expected_away_goals) |
| `value_bets` | Apuestas de valor (forecast_id, match_id, market, selection, line, odds, model_probability, bookmaker_probability, edge_percent, expected_value, kelly_fraction, stake, confidence_score, accepted, discard_reason, outcome, profit) |
| `calibration_results` | Resultados de calibración (scope, n, brier_score, logloss, rps, ece, mce, sharpness, method) |
| `backtesting_results` | Resultados de backtesting (strategy, total_bets, wins, losses, staked, profit, roi, yield, max_drawdown) |
| `ml_training_history` | Historial de entrenamiento ML (model_name, training_samples, validation_samples, accuracy, logloss, brier, baseline_brier, adopted, reason) |

### 5.2 Vistas
- `recent_matches`: partidos recientes con nombres de equipos
- `model_roi`: ROI promedio por estrategia

### 5.3 Repositorios (database/repositories.js)

Todo el SQL vive aquí. Funciones clave:
- `upsertMatch(m)`: valida y guarda un partido (rechaza si falla validación)
- `saveStats(matchId, raw)`: guarda estadísticas (campos inválidos → null)
- `saveForecast(f, predictions)`: guarda pronóstico en transacción (anula predicciones anteriores pendientes)
- `matchesBetween(fromSec, toSec)`: partidos en un rango horario
- `teamHistory(teamId, beforeSec, limit)`: últimos partidos terminados de un equipo
- `h2hHistory(homeId, awayId, beforeSec, limit)`: enfrentamientos directos
- `goalBaseline(tournamentId, beforeSec)`: medias de goles del pool (torneo si ≥ 40 partidos, si no global)
- `xgBaseline(tournamentId, beforeSec)`: xG medio del pool
- `settledPredictions({...})`: predicciones liquidadas con filtros
- `settledLambdas()`: λ de pronósticos liquidados (para ajuste de ρ)
- `settledForecastOutputs()`: salidas de pronóstico liquidados (para entrenamiento ML)
- `saveValueBets(forecastId, matchId, rows)`: guarda apuestas de valor (filtra NaN)
- `applyDailyExposure(fromSec, toSec, {maxBets, maxStake})`: limita exposición diaria
- `startRun(kind, targetDate)` / `finishRun(id, status, {...})`: registro de ejecuciones
- `counts()`: conteos globales (matches, finished, teams, stats, forecasts, settled)

---

## 6. PROVEEDORES DE DATOS

### 6.1 BaseProvider (contrato canónico)

Define la interfaz que todos los proveedores deben implementar. Objeto canónico Match:
```
{
  id: 'proveedor:event:123', provider, providerRef?,
  tournament: { id, name, category } | null, seasonId?, round?,
  startTime: unixSeconds, status: 'notstarted'|'inprogress'|'finished'|'postponed'|'canceled'|'unknown',
  home: { id, name, shortName?, country? }, away: {...},
  homeGoals?, awayGoals?, homeGoalsHt?, awayGoalsHt?
}
```

### 6.2 Proveedores implementados

#### Sofascore (por defecto)
- URL base: `https://api.sofascore.com/api/v1`
- Endpoints: scheduled-events, team/{id}/events/last, event/{id}, event/{id}/statistics, event/{id}/incidents, event/{id}/h2h/events, unique-tournament/{ut}/season/{sid}/standings/total, event/{id}/odds/1/all, event/{id}/lineups
- **Problema conocido**: devuelve HTTP 403 a peticiones que no salen de su web. Se resuelve con el bookmarklet/recolector que se ejecuta dentro de sofascore.com.
- Mapper en `backend/providers/sofascore/mapper.js`: traduce JSON de Sofascore a objetos canónicos.

#### Football-Data (respaldo)
- URL base: `https://api.football-data.org/v4`
- Límite: 10 peticiones/minuto (plan gratuito)
- Datos: resultados y calendario (SIN estadísticas, cuotas ni H2H)
- IDs propios de competición (no son los de Sofascore)

#### API-Football (respaldo)
- URL base: `https://v3.football.api-sports.io`
- Límite: 100 peticiones/día (plan gratuito), 10/min
- Datos: fixtures, estadísticas, cuotas, H2H, alineaciones, clasificaciones
- **Crítico**: devuelve HTTP 200 aunque falle (error en campo `errors`). El cliente lanza error con código `QUOTA` para activar failover.

### 6.3 FailoverProvider

Intenta el proveedor principal y, si falla, pasa al siguiente. **Enrutado por prefijo de ID**: si un partido vino de Football-Data, las llamadas posteriores (histórico, stats) van a Football-Data, no se mezclan proveedores.

```
_id pattern: proveedor:type:id
ej: api-football:team:33, football-data:team:108, sofascore:team:44
```

---

## 7. COLECTORES DE DATOS

### 7.1 runDailyCollection (collectors/index.js)

Orquestador con presupuesto de peticiones. Flujo:
1. `collectFixtures`: partidos del día
2. Para cada equipo: histórico si no hay partido reciente (≤ `teamHistoryMaxAgeDays` días)
3. Estadísticas (hasta `maxStatsPerRun`)
4. H2H (solo si < 3 guardados)
5. Clasificaciones (una por torneo/temporada)
6. Cuotas (si queda presupuesto)

### 7.2 collectFixtures (collectors/fixtures.js)

Descarga partidos de una fecha, filtra por proveedor y competiciones permitidas, verifica que no se mezclen proveedores en la misma fecha (evita duplicados y equipos cruzados), valida y guarda.

### 7.3 bootstrap (collectors/bootstrap.js)

Carga inicial de temporadas completas (actual + anteriores) de cada competición. Solo guarda partidos terminados. Usado cuando hay < 500 partidos terminados en la base.

### 7.4 historical (collectors/historical.js)

- `collectTeamHistory`: últimos N partidos de un equipo
- `collectStats`: estadísticas de partidos terminados sin stats (cache permanente con `hasStats`)
- `collectH2H`: enfrentamientos directos + sus estadísticas
- `collectStandings`: clasificación de torneo/temporada

### 7.5 results y live

- `refreshMatchResult`: actualiza resultado, estadísticas e incidencias de un partido
- `refreshLive`: refresca partidos en vivo de una fecha

---

## 8. VALIDADORES (validators/index.js)

### 8.1 validateMatch
Rechaza: partido vacío, id inválido, id de equipo inválido, mismo equipo local/visitante, nombre vacío, fecha fuera de rango (1990–2 años futuro), estado desconocido, torneo incompleto, resultado inválido en partido terminado, marcador en partido no terminado.

### 8.2 sanitizeStats
Campos inválidos → null. Reglas por estadística:
- Corners: [0, 40], Yellow: [0, 15], Red: [0, 5], Shots: [0, 60], Sot: [0, 40], Possession: [0, 100], Fouls: [0, 60], Xg: [0, 10]
- Posesión local + visitante debe sumar ~100
- Tiros al arco ≤ tiros

### 8.3 validateOdds
Mercado debe ser 1X2, DC, OU o BTTS. Cuota decimal > 1.001 y ≤ 1000. Línea ≥ 0.

### 8.4 validateForecastOutput
- Probabilidades en [0, 1]
- 1X2 debe sumar 1 (±0.005)
- λ home y away > 0
- Confianza en [0, 100]

---

## 9. ANALIZADORES

### 9.1 teamForm.js (perfil del equipo)

**Perspectiva**: normaliza una fila de partido desde la perspectiva de un equipo (goles a favor/en contra, resultado W/D/L, corners, tarjetas, xG, tiros, etc.).

**Summarize**: métricas de una ventana (n, wins, draws, losses, ppg, goalsFor, goalsAgainst, btts, over15/25/35, cleanSheets, failedToScore, corners, cards, ataque/defensa).

**Gamma-Poisson bayesiano** (modelo 9):
- Prior Gamma(α₀ = k·μ, β₀ = k) sobre la tasa de goles
- Cada partido aporta (w·goles, w)
- Posterior: α = α₀ + Σw·g, β = β₀ + Σw
- Media = α/β, desviación típica = √α/β

**Fuerzas (Maher)**:
- μ = (media goles local + media goles visitante) / 2
- h = √(media local / media visitante)
- goles anotados ajustados por sede (en casa ÷ h, fuera × h)
- ponderados por decaimiento temporal (vida media 180 días)
- encogidos hacia μ con k = 3 partidos ficticios
- ataque = (Σw·g + k·μ) / (Σw + k) / μ
- defensa igual con goles recibidos

**xG strength**: misma estructura con goles esperados (requiere ≥ 5 partidos con xG y pool ≥ 20).

**Fatiga**: días de descanso, partidos en últimos 7 y 14 días.

### 9.2 h2h.js (head to head)

Enfrentamientos directos reales entre ambos equipos (cualquier sede). Ventanas 5, 10, 20. Métricas: victorias local/empate/victoria visitante, goles promedio, BTTS, over 1.5/2.5/3.5, corners, tarjetas.

### 9.3 goals.js (goles esperados λ)

```
λlocal = μ · Ataque_local · Defensa_visitante · h
λvisit = μ · Ataque_visitante · Defensa_local / h
```

Ajuste H2H opcional sobre el total de goles (peso ≤ 15 %, encogido por muestra: `h2hWeight = h2hGoalsWeight * (n / (n + 5))`).

### 9.4 corners.js y cards.js

Usan `countModel`:
- E[local] = (corners/tarjetas a favor local + en contra visitante) / 2
- E[visitante] = igual
- Mezcla con H2H (≤ 20 %)
- Poisson si varianza ≈ media, Binomial Negativa si sobredispersión (var > media)
- Requiere ≥ 3 partidos con estadísticas por equipo (minStatsSample)

### 9.5 results.js (ensamble 1X2)

`blend1X2(models, weights)`: mezcla ponderada de modelos. Normaliza por suma de pesos.

### 9.6 valuebets.js

- `impliedNoVig(oddsRows)`: probabilidad implícita sin margen. Para 1X2 con 3 cuotas: `(1/cuota) / Σ(1/cuota)`. Para DC se deriva del 1X2 sin margen.
- `valueOf(probability, odds)`: EV = p·cuota − 1, Kelly = (b·p − q) / b, Kelly fraccional = Kelly / 4.

---

## 10. MODELOS MATEMÁTICOS

### 10.1 poisson.js

**Matriz de marcadores** [golesLocal][golesVisitante] 0–10:
```
P(x,y) = τ(x,y) · Pois(x; λh) · Pois(y; λa)
τ(0,0) = 1 − λh·λa·ρ
τ(0,1) = 1 + λh·ρ
τ(1,0) = 1 + λa·ρ
τ(1,1) = 1 − ρ
```
ρ limitado para mantener τ ≥ 0: ρ ∈ [max(−1/λh, −1/λa), min(1/(λh·λa), 1)]

**Mercados derivados**: 1X2, DC, O/U (0.5–4.5), BTTS, cleanSheet, teamOver, expectedGoals, topScores.

**fitRho**: máxima verosimilitud en grid [−0.2, 0, 0.005], requiere ≥ 150 partidos. Devuelve ρ aprendido.

### 10.2 bivariatePoisson.js

Modelo Karlis & Ntzoufras (2003):
```
X = W1 + W3, Y = W2 + W3, Wi ~ Poisson(λi)
P(x,y) = e^{-(λ1+λ2+λ3)} · λ1^x/x! · λ2^y/y! · Σ_{k=0}^{min(x,y)} C(x,k)·C(y,k)·k!·(λ3/(λ1·λ2))^k
```
λ3 = covarianza (default 0.1). Conserva medias: λ1 = λh − λ3, λ2 = λa − λ3.

### 10.3 elo.js

**Elo general** (World Football Elo):
- E = 1 / (1 + 10^{-(ΔR + homeAdv)/400})
- Delta = K · goalMultiplier(diff) · (s − e)
- goalMultiplier: d≤1 → 1, d=2 → 1.5, d>2 → (11+d)/8
- K = 20, homeAdv = 65, initial = 1500

**Elo local/visitante**: ratings separados por sede.

**Elo ofensivo/defensivo**:
- expH = baseGoals · 1.1 · 10^((atk − def)/400)
- expA = baseGoals · 0.9 · 10^((atk − def)/400)
- delta = goalK · clamp(goles − esperados, −3, 3)

**1X2 desde Elo**:
- e = expectedScore(rHome, rAway, homeAdv)
- pDraw = clamp(drawRate · 1.12 · exp(−(((e − 0.5)/0.32)²)), 0.05, 0.4)
- pHome = e − pDraw/2, pAway = 1 − e − pDraw/2, normalizado.

### 10.4 weighted.js (modelo ponderado, nivel 1)

```
S = 0.35·Forma + 0.20·H2H + 0.10·Localía + 0.20·Ataque + 0.15·Defensa
```
Cada componente ∈ [−1, 1].
- Forma: 0.6·ppg(last5) + 0.4·ppg(last10), escalado /3
- H2H: ((wins − losses)/n) · (n/(n+3))
- Localía: (ppg_venue_home − ppg_venue_away)/3
- Ataque: tanh(log(atk_home/atk_away))
- Defensa: tanh(log(def_away/def_home))

Logit ordenado: P(1) = σ(a·S − c), P(2) = σ(−a·S − c), P(X) = resto, c = ln((1+d)/(1−d)) para empate base d.

### 10.5 logistic.js (regresión logística multinomial)

Softmax con L2. Características: diferencia Poisson 1−2, Poisson X, Elo 1−2, score ponderado, xG 1−2, Δλ, λ total, Δ forma, Δ descanso, Δ posición. Entrena con validación temporal (holdout 30 %).

---

## 11. MOTOR DE PRONÓSTICO (engine/forecast.js)

### 11.1 computeCore (núcleo de cálculo)

Combina todos los modelos con soporte para explicabilidad por ablación (`ov` neutraliza factores):
- Poisson-DixonColes, clásico, bivariado
- Elo (general, ofensivo, defensivo)
- Ponderado
- xG/xGA
- Regresión logística

**Ensamble**: `final1X2 = Σ wₘ·Pₘ`. Matriz reescalada para coherencia.

### 11.2 forecastMatch

1. Resuelve baseline (medias de goles del pool)
2. Construye perfiles de ambos equipos
3. Resume H2H
4. Obtiene cuotas del partido
5. Evalúa calidad del dato
6. Calcula núcleo (modelos)
7. Reescala matriz
8. Calcula corners y tarjetas
9. Aplica calibración por mercado
10. Calcula confianza por selección
11. Evalúa apuestas de valor
12. Valida salida (validateForecastOutput)
13. Genera explicación por ablación

### 11.3 runForecasts

Pronostica todos los partidos no iniciados de un rango horario. Guarda snapshots de Elo. Calcula exposición diaria.

---

## 12. COMBINACIONES (engine/combinations.js)

**marginal(output, leg)**: probabilidad marginal de una selección desde las probabilidades del modelo.

**jointProbability(output, legs)**: probabilidad conjunta EXACTA para legs de goles (suma celdas de la matriz). Para corners/tarjetas asume independencia (declarado explícitamente).

**suggestCombinations**: genera combinaciones de 2 y 3 legs de familias distintas, ordenadas por probabilidad conjunta ponderada por número de legs.

---

## 13. VALIDACIÓN Y LIQUIDACIÓN

### 13.1 settle.js

Liquida predicciones pendientes de partidos terminados (≥ 2.5 h). Usa `markets.settle()` para determinar resultado (1 = ocurrió, 0 = no ocurrió, null = anular). También liquida apuestas de valor y genera análisis post-partido.

### 13.2 metrics.js

| Métrica | Fórmula |
|---------|---------|
| Brier | media((p − o)²) |
| LogLoss | −media(o·ln p + (1−o)·ln(1−p)) |
| Accuracy | (tp + tn) / n |
| Precision | tp / (tp + fp) |
| Recall | tp / (tp + fn) |
| F1 | 2·P·R / (P + R) |
| Brier Skill | 1 − brier / (baseRate · (1 − baseRate)) |
| RPS (1X2) | ((cp₁ − co₁)² + (cp₁+cp₂ − co₁−co₂)²) / 2 |
| ECE | Σ (nᵢ/n) · |predᵢ − obsᵢ| (10 tramos) |
| MCE | max |predᵢ − obsᵢ| |
| Sharpness | media(|p − 0.5| · 2) |
| Yield | beneficio / total apostado |
| ROI | beneficio / banca inicial |

**primaryRows**: una fila por evento binario (over no under, sí no no, etc.) para evitar doble conteo.

**bootstrapCI**: 1000 remuestreos con semilla fija (42), intervalo de confianza 95 %.

**multiclass1X2**: agrupa las 3 filas de 1X2 por forecast_id, evalúa como multiclase.

---

## 14. APRENDIZAJE CONTINUO (learning/weights.js)

### 14.1 Aprendizaje de pesos del ensamble

1. Recopila partidos 1X2 liquidados con componentes de cada modelo
2. Validación temporal expanding-window (3 folds, minTrain 40 %)
3. Optimiza pesos con rejilla sobre símplex (paso 0.1)
4. Evalúa fuera de muestra: paired improvement (media, SE, t-test)
5. Reglas de no-cambio:
   - Mejora fuera de muestra ≤ 0.0002 Brier → no cambia
   - Mejora < 1 error estándar → no cambia (alta varianza)
   - Mejora dentro muestra > 4× mejora fuera de muestra → sobreajuste, no cambia
6. Si se adopta: `w = α·w_opt + (1−α)·w_def`, α = n/(n+200)

### 14.2 Aprendizaje de regresión logística

- Entrena con 70 % más antiguo, evalúa con 30 % más reciente
- Se adopta si mejora a Poisson-DC fuera de muestra (t ≥ 1)
- Reentrena con todos los datos si se adopta

### 14.3 Calibración automática

- Candidatos: none, Platt, Isotónica
- minSample 300, holdout 30 %, minGain 0.0005, t ≥ 1
- Se ajusta sobre probabilidad cruda (`raw_probability`)

### 14.4 ρ de Dixon-Coles

- Máxima verosimilitud sobre λ guardados
- Encogido: ρ = α·ρ_mle + (1−α)·ρ_def, α = n/(n+300)

### 14.5 Detección de deriva

Prueba z de medias entre pérdidas recientes (50) y históricas. Si z > 2, congela pesos.

---

## 15. CALIBRACIÓN (calibration/)

### 15.1 Platt scaling

p' = σ(a·logit(p) + b), ajustado por Newton-Raphson (máxima verosimilitud).

### 15.2 Isotónica (PAV)

Mapa monótono no decreciente p → frecuencia observada. Interpolación lineal entre bloques.

### 15.3 Selección automática

`chooseCalibration(points)`: compara métodos con validación temporal. Adopta solo si mejora Brier fuera de muestra consistentemente.

---

## 16. API REST (routes/handlers.js)

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/health` | Versión, proveedor, conteos, últimas ejecuciones |
| GET | `/matches?date=` | Partidos de la fecha con resumen de pronóstico |
| GET | `/forecasts/:matchId` | Pronóstico completo, predicciones, cuotas, incidencias, stats |
| GET | `/rankings?date=&limit=` | Top: confidence, value, combinations, btts, over, under, corners, cards |
| POST | `/combination` | Probabilidad conjunta de legs |
| GET | `/performance?from=&to=&market=&tournament=&team=` | Métricas y calibración |
| GET | `/history?from=&to=&tournament=&team=` | Historial de pronósticos |
| GET | `/teams?q=` | Búsqueda de equipos |
| GET | `/model` | Parámetros efectivos y aprendidos |
| POST | `/collect` | Tarea en segundo plano (recolectar + pronosticar) |
| POST | `/forecast` | Recalcular pronósticos |
| POST | `/settle` | Liquidar resultados |
| POST | `/learn` | Reajustar parámetros |
| GET | `/jobs`, `/jobs/:id` | Estado y progreso de tareas |
| GET | `/notify/preview?date=` | Texto para WhatsApp Web |
| POST | `/notify?date=` | Enviar por WhatsApp (si WHATSAPP_ENABLED=1) |
| GET | `/export?type=` | CSV de predicciones o valor |
| GET | `/live?date=` | Partidos en vivo |
| GET | `/backtesting` | Resultados de backtesting |
| GET | `/value-bets?date=` | Apuestas de valor de una fecha |

---

## 17. FRONTEND

### 17.1 common.js (utilidades compartidas)

- `HF.api(path, opts)`: llamada a API (servidor o transporte standalone)
- `HF.link(page, params)`: navegación entre páginas
- `HF.mount(page)`: monta una página en #root
- `HF.table(...)`: tabla ligera con búsqueda, orden y paginación
- `HF.whatsapp`: WhatsApp Web (abre web.whatsapp.com con mensaje prellenado)
- `HF.pct`, `HF.n`, `HF.time`, `HF.dateLabel`: formateo
- `HF.cBadge`, `HF.qBadge`: insignias de calidad y confianza
- `HF.bar3`, `HF.pbar`: barras visuales
- `HF.esc`: escape HTML (previene XSS)

### 17.2 index.js (dashboard principal)

Partidos del día, Top 10 (múltiples pestañas), recolección y pronóstico, aviso de fecha cercana con datos, auto-salto tras recolección vacía, WhatsApp.

### 17.3 analysis.js (análisis detallado)

Comparador de modelos, factores principales (ablación), mercados, explicación "¿por qué?", perfiles de equipos, H2H, calidad del dato, calor de marcadores exactos, valor esperado, combinaciones, combinador de eventos, análisis post-partido.

### 17.4 stats.js (calibración y backtesting)

Curva de calibración, distribución sharpness, backtesting por estrategia, monitoreo diario/semanal/mensual, historial de aprendizaje, parámetros del modelo, 1X2 multiclase.

### 17.5 history.js

Historial con filtros (fecha, competición, equipo), exportación CSV.

### 17.6 live.js

Partidos en vivo con probabilidades recalculadas por minuto (Poisson sobre tiempo restante). Actualización cada 60 s.

### 17.7 value.js

Centro de apuestas de valor: recomendadas y descartadas (con motivo).

### 17.8 app.css

Tokens de diseño claro/oscuro con variables CSS.

---

## 18. VERSIÓN STANDALONE (archivo único)

### 18.1 Arquitectura

`dist/HTML_Forecaster.html` es un archivo autocontenido que incluye:
- Motor completo (bundelado con esbuild)
- SQLite en WebAssembly (sql.js)
- Chart.js para gráficos
- Tailwind CSS y estilos personalizados
- Todo el frontend inline

La base de datos se guarda en IndexedDB del navegador. No requiere servidor ni instalación.

### 18.2 Diferencias con el servidor

| Aspecto | Servidor | Standalone |
|---------|----------|------------|
| Base de datos | node:sqlite (archivo) | sql.js + IndexedDB |
| Proveedor | configurable | solo Sofascore |
| WhatsApp | Meta/Twilio o Web | solo Web |
| Planificador | opcional | no |
| Copias de seguridad | automáticas | exportar/importar manual |
| Recolección directa | sí (API) | no (HTTP 403/CORS) |
| Importación de datos | no | sí (JSON del bookmarklet) |

### 18.3 Bookmarklet (recolector para sofascore.com)

Ejecutado dentro de www.sofascore.com para evitar HTTP 403. Descarga partidos, histórico, estadísticas, H2H, clasificaciones, cuotas y resultados recientes. Genera `sofascore_AAAA-MM-DD.json` que se importa en la herramienta.

---

## 19. PRUEBAS (tests/)

### 19.1 v06.test.js (41 pruebas)

- football-data: mapeo, temporadas, temporada completa
- filtro de competiciones por proveedor
- API-Football: incidencias sin repetir petición
- failover: principal falla → usa respaldo
- API-Football: cuota agotada lanza error QUOTA
- no mezcla proveedores en la misma fecha
- failover: enrutado por prefijo de ID
- carga inicial del histórico
- métricas sin doble conteo
- Doble Oportunidad sin margen
- vivo: probabilidades con tiempo restante
- exposición diaria
- ρ de Dixon-Coles restringido [−0.2, 0]
- WhatsApp: mensaje con nivel de confianza

### 19.2 api.test.js (integración completa)

Recolectar → pronosticar → consultar todos los endpoints. Verifica health, matches, forecasts, rankings, combinations, value-bets, performance, backtesting, history, model, collect, forecast, learn, jobs, export, notify/preview, notify (sin WhatsApp → error 500 controlado).

### 19.3 pipeline.test.js

Pipeline completo con proveedor sintético: recolectar → pronosticar → liquidar → métricas. Verifica muestras insuficientes, aprendizaje de pesos, análisis post-partido.

### 19.4 math.test.js

Matriz Poisson, Dixon-Coles, fitRho, PoissonOver/Binomial Negativa, Elo, modelo ponderado, métricas, liquidación, probabilidad conjunta, reescalado de matriz, mapper Sofascore.

### 19.5 enterprise.test.js

Validación de partidos/estadísticas/cuotas/probabilidades, Poisson bivariado, Elo local/visitante, calibración (isotónica/Platt/ECE/MCE/sharpness), calibración automática, walk-forward, backtesting, regresión logística, score de confianza, apuestas de valor.

### 19.6 fakeProvider.js (solo tests)

Proveedor sintético con liga ficticia, fuerzas conocidas, resultados Poisson con semilla fija. Usado para pruebas sin red.

---

## 20. MÉTRICAS Y CÁLCULOS DETALLADOS

### 20.1 Calidad del dato (0–100) - engine/quality.js

| Componente | Peso | Fórmula | Satura en |
|------------|------|---------|-----------|
| Muestra de goles | 45 | 45 × min(1, nMin / 15) | 15 partidos |
| Cobertura estadísticas | 20 | 20 × min(1, sMin / 8) | 8 partidos |
| H2H | 10 | 10 × min(1, h2h.n / 5) | 5 enfrentamientos |
| Frescura | 15 | ≤ 21 días: 15; ≤ 60 días: 7; > 60: 0 | — |
| Pool de normalización | 10 | 10 × min(1, baseline.n / 200) | 200 partidos |

Grados: A ≥ 80, B ≥ 60, C ≥ 40, D < 60.

### 20.2 Score de confianza (0–100) - engine/confidence.js

| Factor | Peso | Fórmula |
|--------|------|---------|
| Calidad del dato | 40 | 40 × quality.score / 100 |
| Acuerdo entre modelos | 20 | 20 × clamp01(1 − dispersión / 0.15) |
| Calibración del mercado | 15 | 15 × clamp01(1 − ECE / 0.1) (neutral 0.5 si n < 100) |
| Precisión reciente | 15 | 15 × clamp01(0.5 + BrierSkill) (neutral 0.5 si n < 100) |
| Consistencia histórica | 10 | 10 × clamp01((cons(home) + cons(away)) / 2) |

Niveles: A+ ≥ 90, A 80–89, B 70–79, C 60–69, D < 60.

**Índice de confianza** = p × (0.5 + 0.5 × score / 100).

### 20.3 Apuestas de valor - engine/valueBets.js

- **Edge** = P(modelo) − P(implícita sin margen)
- **EV** = P(modelo) · cuota − 1 (EV+ si > 0)
- **Kelly** = (b·p − q) / b, b = cuota − 1
- **Kelly fraccional** = kellyFraction × Kelly (default 0.25)
- **Stake** = min(banca · Kelly fraccional, banca · maxStakePct) (default 100 · 0.05 = 5 u)

**Descartes automáticos** (con motivo visible):
1. EV ≤ 0
2. edge < minEdge (0.02 = 2 %)
3. confianza < minValueConfidence (60)
4. mercado mal calibrado (Brier Skill < 0 o ECE > 0.06 con ≥ 100 liquidaciones)
5. poca liquidez (overround > maxOverround 0.08 = 8 %)

**Exposición diaria**: máximo `maxBetsPerDay` (5) apuestas y `maxDailyStakePct` (15 % de banca). Se conservan las de mayor EV.

**Correlación**: en un mismo partido, solo la mejor selección por familia de mercado.

---

## 21. LIMITACIONES Y RIESGOS CONOCIDOS

### 21.1 Documentadas en COMPLIANCE.md

| Área | Estado | Nota |
|------|--------|------|
| Sofascore: alineaciones, lesiones, live scores | ❌ | Siguiente fase de datos |
| Torneos adicionales (TheSportsDB, Understat, FBref) | ❌ | Pendientes |
| Cadenas de Markov | ❌ | Sin datos minuto a minuto suficientes |
| ML (Random Forest, XGBoost, etc.) | ❌ | Requiere ≥ 2000 partidos liquidados y entorno Python/ONNX |
| Viajes, motivación, importancia | ❌ | Sin dato objetivo fiable |
| Cuotas apertura/cierre | 🟡 | Una captura por recolección |
| PDF reportes | ❌ | Solo CSV |
| Autenticación JWT/Login | ❌ | Uso local de una persona |
| TypeScript/React/Vite/Docker | ❌ | Decisión explicada en COMPLIANCE.md |

### 21.2 No declaradas (de AUDIT.md)

- xG recogido pero no consumido por el modelo principal
- Elo ofensivo/defensivo calculado pero no usado en λ
- Sin ajuste por sede para corners/tarjetas
- Sin validación de esquema de respuestas del proveedor
- Sin CI ni automatización de pruebas
- Sin rotación de logs (crecen indefinidamente)
- Sin migraciones versionadas de BD
- Endpoints de acción sin autenticación (mitigado por bind a 127.0.0.1)

### 21.3 Riesgo principal: dependencia de API

Sofascore es una API JSON no oficial que devuelve HTTP 403 a peticiones automatizadas desde fuera de su web. Se mitiga con:
1. Bookmarklet/recolector que se ejecuta dentro de sofascore.com
2. Proveedores de respaldo (Football-Data, API-Football)
3. Failover automático con enrutado por prefijo de ID

---

## 22. FLUJO DE IMPORTACIÓN (ARCHIVO ÚNICO)

1. Usuario abre `dist/HTML_Forecaster.html`
2. En "Datos y ajustes", arrastra el botón "⚽ HF Recolector" a la barra de marcadores
3. Abre www.sofascore.com y pulsa el marcador
4. Elige la fecha, espera el progreso, se descarga `sofascore_AAAA-MM-DD.json`
5. Vuelve a HTML_Forecaster y pulsa "Importar datos (.json)"
6. El sistema: liquida resultados pendientes → aprende → guarda partidos → pronostica

---

## 23. COMANDOS DISPONIBLES

| Comando | Descripción |
|---------|-------------|
| `npm start` | Inicia servidor en http://127.0.0.1:3000 |
| `npm run collect -- --date D` | Recolecta y pronostica fecha D |
| `npm run forecast -- --date D` | Recalcula pronósticos (sin red) |
| `npm run settle` | Liquida resultados de partidos terminados |
| `npm run learn` | Reajusta parámetros (pesos, ρ, calibración, logística) |
| `npm run daily` | settle → learn → collect → forecast |
| `npm run bootstrap` | Carga temporadas completas (histórico inicial) |
| `npm test` | Ejecuta todas las pruebas |
| `npm run coverage` | Pruebas con informe de cobertura |
| `npm run build:standalone` | Regenera dist/HTML_Forecaster.html |
| `npm run backup` | Copia de seguridad manual de la base |
| `npm run health` | Integridad, conteos, últimos errores |
| `npm run report` | Genera docs/DATOS-OBTENIDOS.md |
| `npm run test-provider` | Prueba de conexión con el proveedor |

---

## 24. VERSIONES

| Versión | Cambios principales |
|---------|---------------------|
| v0.6.1 | Failover real cuando API-Football agota cuota, presupuesto de peticiones, aviso de fecha con datos, no mezclar proveedores, corrección NaN en model_probability |
| v0.6.0 | Unificación v0.4 + v0.5, proveedores football-data y api-football, failover, WhatsApp, en vivo reescrito, métricas sin doble conteo, bootstrap de histórico |
| v0.5 | Desarrollada por separado, parcialmente incorporada en v0.6 |

---

## 25. ARCHIVOS CREADO EN ESTA AUDITORÍA

Este documento: `AUDITORIA-COMPLETA-v0.6.1.md`

También existen las ramas `feature/nba` y `feature/nfl` en GitHub con esqueleto inicial para análisis de NBA y NFL (sin proveedor de datos configurado, pruebas sintéticas que rechazan sin API key).

---

*Documento generado automáticamente a partir de la lectura completa de todos los archivos del repositorio HTML_Forecaster v0.6.1. Incluye todo el código fuente, configuración, documentación y pruebas.*

---

## 26. AUDITORÍA CON DATOS REALES · 2026-12-06

Esta sección se añade después de contrastar la base de producción (`C:\HTML_Forecaster\data\forecaster.db`) con resultados publicados en la web. No sustituye a la auditoría de código: mide cómo se comportó el modelo en las jornadas del 27 de noviembre al 5 de diciembre de 2026.

### 26.1 Qué se midió y qué se corrigió

El porcentaje de acierto que se mostraba en algunas pantallas no era el del pick principal. Se calculaba sobre todas las selecciones con probabilidad ≥50%, incluyendo pares complementarios (over/under, sí/no, 1/X/2). Eso produce una cifra que se parece a la probabilidad media y no representa lo que el usuario apuesta.

Cambios aplicados:

- **`backend/validation/pickAudit.js`**: auditoría de picks principales con IC95 de Wilson, calibración (acierto − probabilidad media), Brier, desglose por día, confianza, probabilidad y mercado, y reconstrucción del Top 10 diario por posición, línea y versión.
- **`/api/performance`**: nuevo bloque `pickAudit`; se mantiene `predictionAudit` por compatibilidad.
- **`/api/history`**: `hitRate` ahora es el resultado del pick (1/0); la métrica antigua queda como `selectionHitRate` y la UI la etiqueta como secundaria.
- **`/api/predictions`**: se añaden `pickWins`, `pickSettled`, `pickLosses`, `pickPrecision` y `stats.pick`. `stats.precision` sigue siendo la precisión de todas las filas para no romper consumidores.
- **`/api/health` y `/api/predictions`**: `counts.superseded` (filas reemplazadas por una versión nueva del pronóstico) y `counts.annulled` (filas de la versión vigente anuladas al liquidar). Los 4.239 `void` históricos son **reemplazadas**, no apuestas anuladas.
- **Top confianza**: cada pick lleva `reliable`, `reliability.score` y `riskFlags`. La pestaña muestra por defecto solo picks fiables y permite ver los excluidos. El filtro no altera la probabilidad; solo oculta señales de sobreconfianza.
- **Córners y tarjetas**: se añaden avisos específicos. La línea se compara con el total esperado del modelo, no con la suma de promedios: distancia ≤1,5 → señal alta; ≤2,5 → media. Muestra <5 partidos → alta; <10 → media. En tarjetas se avisa siempre que el modelo no incorpora al árbitro. Con el modelo corregido, Tottenham–Arsenal pasa de U10.5 córners (86,2%) a O1.5 (78,4%) y Atlético–Betis de U4.5 tarjetas (85,3%) a O1.5 (78,7%); los picks de córners/tarjetas dejan de ser el pick principal.
- **`backend/analyzers/countModel.js`**: la muestra por sede (casa/fuera) solo se usa si ambos equipos tienen al menos `minStatsSample` partidos en esa condición. Antes se usaba con 1–3 partidos, lo que producía estimaciones inestables (7,5 córners en Tottenham, 2,56 tarjetas en Atlético). Ahora cae a la muestra global cuando la sede es insuficiente.
- **Analizador de combinaciones**: ya no llama «cuota justa» al inverso de la probabilidad; muestra «cuota de equilibrio», advierte redundancia/exclusión/dependencia no modelada y recuerda que la compatibilidad con la casa no está verificada.

### 26.2 Resultado real de los picks principales

Base auditada: 9.917 partidos. Al corte del 6 de diciembre (15:50 UTC), tras recalcular los partidos aún no iniciados, hay 3.187 versiones de pronóstico, 2.891 predicciones vigentes (2.495 liquidadas y 396 abiertas), 4.870 filas reemplazadas y 0 anuladas. La auditoría de acierto usa las 2.495 liquidadas; las 4.870 reemplazadas son versiones anteriores, no apuestas anuladas. La liquidación interna coincide con los marcadores reales en las 2.495 filas: 0 discrepancias y 0 filas sin marcador.

| Métrica | Resultado | IC95 |
|---|---:|---:|
| Picks principales | **84 / 103 = 81,6%** | 73,0% – 87,9% |
| Top 5 confianza reconstruido | **37 / 43 = 86,0%** | 72,7% – 93,4% |
| Top 10 confianza reconstruido | **57 / 69 = 82,6%** | 72,0% – 89,8% |

Al desglosar el Top 10 por posición diaria, el **puesto #1 acierta 6/9 (66,7%)** con probabilidad media 88,4% y brecha −21,8 pp: es el tramo más sobreconfiado. Los puestos 2–5 suman **31/34 (91,2%)** y el Top 5 agregado 37/43 (86,0%). La muestra es pequeña y no justifica cambiar el ranking, pero sí advierte de que apostar solo el #1 no equivale a apostar el Top 5.

Por día (picks principales): 27 nov 6/6, 28 nov 15/18, 29 nov 15/20, 30 nov 1/3, 1 dic 5/5, 2 dic 19/20, 3 dic 4/6, 4 dic 5/9, 5 dic 14/16.

Por probabilidad:

| Tramo | Aciertos | % | Lectura |
|---|---:|---:|---|
| 90–95% | 2/4 | 50,0% | **Sobreconfianza severa**; muestra mínima |
| 85–90% | 14/15 | 93,3% | Mejor tramo observado |
| 80–85% | 37/42 | 88,1% | Robusto |
| 75–80% | 25/33 | 75,8% | Ligeramente sobreconfiado |
| 70–75% | 6/9 | 66,7% | Peor de lo declarado |

Por grado de confianza: A 13/15 (86,7%), B 24/29 (82,8%), C 45/56 (80,4%), D 2/3 (66,7%). El grado alto acierta más, pero la muestra es pequeña y no es una garantía.

### 26.3 Casos concretos verificados en la web

- **3 dic**: Tottenham 1-1 Fulham (O1.5 acertado), Juventus 2-1 Sassuolo (U3.5 acertado), Omonia 0-0 Pafos (O1.5 fallado), Rijeka 1-2 Dinamo Zagreb (O1.5 acertado), Partizani 0-3 Egnatia (O1.5 acertado), Levski 0-1 Ludogorets (O1.5 fallado). Total 4/6.
- **4 dic**: Bayern Múnich 1-0 Paderborn. El pick era O1.5 al **91,65%** y falló; otro modelo publicado daba 78,9%. Lens 0-1 Le Havre, pick O1.5 al **91,21%**, también falló.
- **5 dic**: 14/16 picks principales. Los dos fallos no fueron los de mayor probabilidad.
- **Hoy 6 dic**: el Top 1 sin filtro es Schalke 04 vs Borussia Dortmund, O1.5 al **96,53%**, con λ total 5,10, un resultado reciente con diferencia ≥4 goles y sin xG. El filtro lo excluye. El primer pick fiable es Getafe vs Valencia, U3.5 al 86,79%.

### 26.4 Diagnóstico

1. **El problema no es el acierto global: es la cola >90%.** El modelo acierta 81,6% de sus picks, pero cuando declara 90–95% solo acierta 2/4. La probabilidad extrema se apoya en resultados recientes muy extremos (1-8, 2-5) y en λ alto, sin xG que module la estimación.
2. **El Top confianza histórico funciona, pero con muestra pequeña.** 37/43 (86,0%) es mejor que el global, aunque el IC95 es amplio (72,7%–93,4%). No se debe presentar como certeza.
3. **Los 4.870 `void` no son apuestas anuladas.** Son filas pendientes de versiones anteriores del pronóstico, reemplazadas antes del inicio. Contarlas como anuladas distorsiona la lectura. La versión vigente tiene 0 anuladas. El contador subió de 4.239 a 4.870 tras los recálculos del 6 de diciembre.
4. **Las value bets prácticamente no se están recomendando.** 45 liquidadas: 1 aceptada y perdida (−4,12 u), 44 descartadas con 21 aciertos (47,7%) y cuota media 3,724. El filtro de valor es demasiado restrictivo o el mercado no ofrece edge; no debe usarse como fuente principal.
5. **No existen informes formales guardados de días pasados.** La auditoría se reconstruyó desde `logs/predictions.log`, `logs/system.log`, la base de datos y `/api/history`; la verificación web se hizo para los partidos citados, no para todos.
6. **La sobreconfianza de córners/tarjetas tenía una causa concreta.** El modelo usaba promedios de casa/fuera con 1–3 partidos, lo que inflaba la seguridad: el U4.5 de tarjetas de Atlético–Betis cayó de 85,3% a 69,4% al usar la muestra global (2,56 → 3,66 tarjetas esperadas), y el U10.5 de córners de Tottenham–Arsenal de 86,2% a 81,6% (7,5 → 8,0 córners). No era solo un problema de presentación.

### 26.5 Recomendación operativa

- Usar la pestaña **Top confianza filtrada** como vista por defecto. No apostar por el simple hecho de que una probabilidad sea ≥90%; en esta muestra ese tramo es el peor.
- Tratar los picks con `riskFlags` como advertencias, no como prohibiciones automáticas: un solo resultado extremo no invalida el pick, pero dos señales medias o una alta sí lo excluyen del Top fiable.
- No interpretar el 81,6% como rendimiento futuro. El IC95 (73,0%–87,9%) sigue siendo compatible con un rendimiento menor.
- No usar el analizador de combinaciones para multiplicar probabilidades. Una pata anidada (O1.5 + O2.5) no es un boleto independiente y la casa puede rechazarla o liquidarla como una sola apuesta; la compatibilidad externa no está verificada.
- Antes de cambiar pesos o cuotas, acumular más jornadas y repetir esta auditoría. Con 103 picks, un solo resultado mueve el porcentaje casi un punto.

### 26.6 Limitaciones

- La muestra es pequeña y no es un backtest walk-forward: los picks se reconstruyeron a posteriori.
- La verificación web cubre los partidos citados, no las 2.495 filas.
- El filtro de fiabilidad es una regla heurística basada en esta muestra; no está validada fuera de muestra.
- La corrección de muestra por sede se validó con dos casos concretos (córners y tarjetas), no con un backtest completo de mercados de conteo.
- La definición de córners y tarjetas del proveedor puede no coincidir con la de las referencias externas; las comparaciones son orientativas.
- Las referencias de Taktik, Accurena y Matchday Briefing son estimaciones, no probabilidades certificadas ni resultados.
- La tabla de `/history` muestra como máximo las 500 filas más recientes por consulta; para el acumulado completo hay que usar `/performance` (pickAudit) o la exportación CSV, que no tienen ese límite.
- El Top 10 diario se reconstruye a posteriori con el último pick anterior al inicio de cada partido; los pendientes y anulados conservan su posición y no se sustituyen por picks peores. La reconstrucción histórica es **sin filtro de fiabilidad**. La vista filtrada real solo puede auditarse con las capturas guardadas desde el 6 de diciembre; antes no hay capturas y no se pueden inventar.
- La API-Football tenía la cuota diaria agotada y Wplay devolvía HTTP 404; la auditoría usó la base ya guardada y Football-Data como respaldo.

### 26.7 Contraste con la auditoría externa del 6 de diciembre

La auditoría externa comparó los 10 pronósticos del día con Taktik, Accurena y Matchday Briefing. Esas referencias son estimaciones, no resultados ni probabilidades certificadas, pero coinciden en dos alertas que el filtro ya detecta: Schalke–Dortmund y los mercados de córners/tarjetas.

| Partido | Nuestro pick | Nuestra prob. | Conf. / dato | Referencia externa | Lectura |
|---|---|---:|---:|---:|---|
| Getafe–Valencia | U3.5 goles | 86,8% | 76 / 81 | 83% | Favorable; sin señales |
| Rennes–Brest | O1.5 goles | 87,0% | 70 / 66 | 82% | Favorable; un resultado extremo reciente |
| Milan–Parma | 1X | 84,3% | 70 / 77 | — | Favorable; sin señales |
| Athletic–Real Madrid | O1.5 goles | 84,6% | 74 / 78 | 83% | Favorable; un resultado extremo reciente |
| Marseille–Nice | O1.5 goles | 83,7% | 74 / 78 | 78% | Moderado; un resultado extremo reciente |
| Schalke–Dortmund | O1.5 goles | 96,5% | 77 / 69 | 77%–82% | **Excluido**: >90%, λ 5,10, sin xG |
| Juventus–Udinese | U3.5 goles | 80,4% | 79 / 83 | 72% | Moderado; sin señales |
| Elversberg–Stuttgart | O1.5 goles | 88,2% | 62 / 46 | — | **Excluido**: calidad 46 |
| Tottenham–Arsenal | U10.5 córners | 86,2% | 69 / 86 | — | **Excluido**: línea a 0,5 del promedio 11,0 y muestra corta |
| Atlético–Betis | U4.5 tarjetas | 85,3% | 70 / 93 | ~4,6–4,8 tarjetas | **Excluido**: modelo sin árbitro y línea a 1,3 del promedio del modelo |

Antes del recálculo con la muestra por sede corregida, el Top fiable quedaba en 6 picks: Getafe, Rennes, Milan, Athletic, Marseille y Juventus. Ese conjunto cambió al recalcular (ver 26.8): ahora son 8, porque Tottenham y Atlético dejan de proponer córners/tarjetas y pasan a O1.5. Schalke sigue excluido: la auditoría externa lo llama moderado, pero no considera fiable el 96,5%.

**Sobre la sobreconfianza sistemática.** La auditoría externa observa que nuestras probabilidades son más altas que las referencias. En la muestra liquidada, sin embargo, la probabilidad media de los 103 picks fue 81,16% y el acierto observado 81,55% (brecha +0,39 puntos). El problema no es un sesgo global: está concentrado en el tramo >90% (2/4) y en mercados con variables no modeladas (árbitro en tarjetas, línea muy cercana al promedio en córners). Bajar todas las probabilidades un 5%–10% habría empeorado la calibración de los tramos 80–90%, que son los que más aportan.

**Tarjetas.** El modelo actual (`backend/analyzers/cards.js`) reconoce explícitamente que no modela al árbitro. Para Atlético–Betis el pronóstico guardado estimaba 2,56 tarjetas usando 2 partidos en casa y 3 fuera; con la muestra global corregida estima 3,66 y la probabilidad de U4.5 cae de 85,3% a 69,4%. Pinnacle daba una cuota de 1,65 (60,6% implícito), así que la brecha se reduce pero no desaparece. La referencia externa proyecta 4,6–4,8 tarjetas. Haría falta guardar el árbitro en `matches` y construir su historial; hasta entonces, el pick se excluye del Top fiable y se muestra con advertencia.

**Córners.** El promedio reciente de córners de Tottenham y Arsenal (10,5 y 10,2) está pegado a la línea 10,5. El pronóstico guardado estimaba 7,5 córners con 1 partido en casa y 2 fuera; con la muestra global estima 8,0 y el U10.5 cae de 86,2% a 81,6%. La muestra sigue siendo de 4 y 3 partidos y el promedio externo está por encima del modelo, así que el mercado no es fiable; además, la definición de córners del proveedor puede no coincidir con la de las referencias.

### 26.8 Recálculo con la muestra por sede corregida

`countModel` usaba los promedios de casa/fuera aunque solo hubiera 1–3 partidos. Eso hacía que córners y tarjetas parecieran más seguros de lo que eran. Ahora solo usa la sede si ambos equipos alcanzan `minStatsSample` (3); si no, usa la muestra global. Se recalcularon los 13 partidos aún no iniciados del 6 de diciembre (640 ya habían comenzado).

| Partido | Antes del recálculo | Después del recálculo | Lectura |
|---|---|---|---|
| Tottenham–Arsenal | U10.5 córners 86,2%; E 7,5 con 1/2 partidos por sede | O1.5 78,4%; E córners 8,0 con 4/3 partidos globales | El pick de córners deja de ser principal; el O1.5 no tiene señales |
| Atlético–Betis | U4.5 tarjetas 85,3%; E 2,56 con 2/3 partidos por sede | O1.5 78,7%; E tarjetas 3,66 con 5/6 partidos globales | La probabilidad de tarjetas se acerca a Pinnacle (60,6%) |
| Schalke–Dortmund | O1.5 96,5% | O1.5 96,5% | Sigue excluido por λ 5,10, sin xG y >90% |

El Top fiable pasó de 6 a 8 picks y los excluidos de 10 a 8. Los recálculos elevaron el contador a 3.187 versiones de pronóstico, 2.891 filas vigentes y 4.870 reemplazadas; las anuladas siguen en 0.

### 26.9 Combinaciones correlacionadas

Prueba real contra producción (`POST /api/combination`) con Getafe–Valencia y dos patas del mismo mercado:

- **O1.5 + O2.5**: probabilidad conjunta **31,64%**, producto ingenuo 18,61% (lift 1,70). La segunda pata contiene a la primera, así que el resultado correcto es el de O2.5.
- **Dependencia**: `pairs: OU|over|1.5 ↔ OU|over|2.5: nested`, `hasRedundancy: true`, `externalCompatibility: not_verified`.
- **Riesgo**: alto. `fairOdds: 3,16` es simplemente 1 / 0,3164, no una cuota ofrecida.

La UI ya no llama «cuota justa» a ese número: muestra «cuota de equilibrio (1 / probabilidad)», advierte que una selección contiene a la otra y que la casa puede rechazar el boleto o liquidarlo como una sola apuesta, y recuerda que la compatibilidad externa no está verificada. Las combinaciones entre mercados correlacionados siguen bloqueadas en el constructor con advertencia.

### 26.10 Estado operativo al corte del 6 de diciembre

- **Jornadas pasadas liquidadas**: del 27 de noviembre al 5 de diciembre, 0 predicciones pendientes. Las 396 abiertas son del 6 de diciembre, día aún en juego.
- **Exportación CSV**: 2.891 filas y 18 columnas (`fecha`, `partido`, `torneo`, `mercado`, `seleccion`, `linea`, `probabilidad`, `prob_cruda`, `confianza`, `cuota`, `pick`, `estado`, `resultado`, `match_id`, `forecast_id`, `version_modelo`, `emitido_utc`, `liquidado_utc`). Contiene 1.252 ACERTADA, 1.243 FALLADA y 396 PENDIENTE. Entre los picks principales: 84 ACERTADA, 19 FALLADA y 16 PENDIENTE. La exportación de value bets tiene 45 filas y 20 columnas, con los mismos identificadores y versión.
- **Producción**: `/api/health` responde `ok: true`, con 9.917 partidos, 3.187 versiones de pronóstico, 2.495 predicciones liquidadas, 4.870 filas reemplazadas y 0 anuladas.
- **Top confianza del 6 dic**: 8 picks fiables y 8 excluidos. El primer pick fiable es Getafe–Valencia U3.5 (86,8%); el primero excluido sigue siendo Schalke–Dortmund O1.5 (96,5%).

### 27. Bug de cuotas API-Football: mercados de periodo mezclados

La auditoría del CSV de value bets destapó un problema que no era de calibración del modelo, sino de origen del dato.

**Síntoma.** Las 45 value bets liquidadas no eran 45 apuestas independientes: provenían de solo 3 partidos (Lecce–Atalanta, Cagliari–Milan y Espanyol–Getafe). Las cuotas de totales eran incompatibles entre sí: over 2.5 a 4.5 cuando el over 2.25 estaba a 1.42, over 3.5 a 10 cuando el over 3.25 estaba a 2.18, y over 1.25 a 1.08 por debajo del over 1 a 1.56. El único pick con cuota del CSV, Cagliari–Milan over 1.5 a 2.62, era en realidad una cuota de primera parte.

**Causa.** El parser de API-Football usaba `name.includes('goals over/under')`, `includes('both teams score')` e `includes('double chance')`. La API devuelve también `Goals Over/Under First Half`, `Goals Over/Under - Second Half`, `Goals Over/Under Home/Away`, `Both Teams Score - First Half` y `Double Chance - First Half/Second Half`. Al no distinguir el periodo, mezclaba mercados de partido completo con mercados de primera/segunda parte y los guardaba como si fueran el mismo mercado. Además, las selecciones de Doble Oportunidad llegaban como `HOME/DRAW` y no se normalizaban a `1X`, por lo que se descartaban.

**Alcance medido en producción.**

| Dato | Antes | Después |
|---|---:|---:|
| Filas de cuotas totales | 840 | 80 |
| Filas OU (todas mezcladas) | 712 | 0 |
| Filas DC con selección inválida | 48 | 0 |
| Predicciones OU con cuota | 333 | 0 |
| Value bets OU | 30 | 30 (marcadas como inválidas) |
| Picks con cuota | 1 (falsa) | 0 |

Las 30 value bets OU se conservan para trazabilidad, pero quedan con `accepted=0`, `stake=0` y el motivo `dato invalidado: cuota OU de periodo (1ª/2ª parte)`. La única value bet aceptada era un BTTS (mercado de partido completo), no un total; se mantiene y perdió −4,12 u. Las 48 cuotas 1X2 y 32 BTTS conservadas también son de partido completo: hay exactamente 3 y 2 selecciones por partido, sin duplicados por periodo, y los niveles de BTTS (sí 1,44–2,00) corresponden a tiempo completo, no a primera parte.

**Corrección.**

1. El parser acepta solo los nombres exactos de partido completo: `Match Winner`, `Goals Over/Under`, `Both Teams Score` y `Double Chance`. Cualquier variante por periodo, por equipo o con otro nombre se ignora. La fuente de cada cuota nueva incluye el ID del bookmaker (`api-football:<id>`) para que el no-vig no mezcle casas; las filas antiguas conservan `api-football` genérico porque su casa original no se guardó.
2. Las selecciones de Doble Oportunidad se normalizan a `1X`, `X2` y `12`.
3. `impliedNoVig` incorpora una comprobación de coherencia: la probabilidad implícita de `over` debe bajar al subir la línea. Si sube, se descarta todo el OU del partido en vez de recomendar una cuota que no corresponde al mercado.
4. Pruebas nuevas: `tests/api-football-odds.test.js` (mercados de periodo, OU incompleto y DC) y `tests/odds-coherence.test.js` (monotonía del OU). La suite pasa de 87 a **93/93**.

**Efecto en las métricas.** No cambia el acierto de picks: 84/103 = 81,6%; Top 5 37/43 = 86,0%; Top 10 57/69 = 82,6%; todas las selecciones 1.252/2.495 = 50,2%. El backtest de picks con cuota pierde su única apuesta (la cuota falsa de 2.62), lo cual es más honesto que contabilizarla. El backtest de value bets conserva la única aceptada (BTTS, perdida, −4,12 u); las 30 OU invalidadas ya no pueden recomendarse.

**Lectura correcta.** Este hallazgo refuerza una conclusión anterior: las value bets no son una fuente principal de decisión. Con 45 filas de 3 partidos no había muestra suficiente para evaluar el módulo; además, una parte de esas filas comparaba probabilidades de partido completo con cuotas de primera parte. Hasta acumular cuotas de partido completo verificadas, el Top confianza debe seguir basándose en el pick principal y no en el edge contra el mercado.

### 27.1 Verificación al corte (6 dic)

- **Suite en ese momento**: 93/93 pruebas; tras integrar la auditoría Top Confidence, 96/96 (ver sección 28).
- **Partidos jugados**: 0 partidos finalizados con predicciones vigentes sin liquidar. Las 396 pendientes son 92 filas de 4 partidos en juego y 304 de 12 partidos aún no iniciados, todas del 6 dic; no hay pendientes de días anteriores.
- **Export de predicciones**: 2.891 filas (1.252 ACERTADA, 1.243 FALLADA, 396 PENDIENTE), 119 picks (84/19/16) y 0 picks con cuota. Se elimina la única cuota falsa que quedaba.
- **Export de value bets**: 45 filas, 1 aceptada (BTTS no, perdida, −4,12 u), 44 descartadas y 30 marcadas como dato invalidado.
- **Cuotas**: 80 filas de 16 partidos (48 1X2 + 32 BTTS), 0 OU y 0 DC malformadas; 0 predicciones OU con cuota. Los 32 BTTS son de tiempo completo (2 por partido, sin duplicados de periodo).
- **Top confianza**: 16 candidatos, 8 fiables y 8 excluidos; 0 value bets aceptadas en las recomendaciones del 6 dic.
- **Producción**: `/api/health` en `ok: true`, 0 anuladas, planificador activo (`SCHEDULER_ENABLED=1`, liquidación cada 3 h).
- **Sincronización**: `backend`, `frontend`, `scripts`, `tests` y `standalone` idénticos entre repo y producción; `dist/HTML_Forecaster.html` regenerado por CI y con el mismo SHA-256 en ambos.

### 28. Integración de la auditoría Top Confidence y capturas reales

La rama de auditoría del otro agente se integró en `unificacion-v0.6` y se desplegó tras revisar el diff y ejecutar la suite completa: **96/96 pruebas**.

**Qué añade.**

1. `pickAudit` reconstruye el Top 10 diario con el **último pronóstico creado antes del inicio** de cada partido, sin fuga de datos. Conserva pendientes y anulados en su posición; no los sustituye por picks peores. Ya no ordena solo con los picks ya liquidados.
2. Desgloses nuevos por **posición diaria, selección/línea, probabilidad y versión del modelo**. El IC95 sigue siendo orientativo y no corrige la dependencia entre partidos.
3. `lineAudit` agrupa por mercado/selección/línea y calcula Brier, ECE y brecha. No activa ninguna calibración: ningún grupo alcanza el mínimo de 300 (el mayor tiene 103) y el candidato queda en `none`.
4. `snapshotAudit` audita **capturas reales** de la vista mostrada, no reconstrucciones. La tabla `ranking_snapshots` guarda la primera captura por fecha y modo; la evaluación excluye filas ya iniciadas y exige coincidencia exacta de partido, mercado, selección y línea.
5. La exportación incorpora `match_id`, `forecast_id`, `version_modelo`, `emitido_utc` y `liquidado_utc` (18 columnas en predicciones, 20 en value bets). También se registra `under 0.5` en pronósticos nuevos; es una fila más, no un pick.

**Resultados verificados contra producción.**

| Métrica | Resultado | Lectura |
|---|---:|---|
| Picks principales | 84 / 103 = 81,6% | IC95 73,0–87,9 |
| Top 5 agregado (posiciones 1–5) | 37 / 43 = 86,0% | mejor que el global |
| Top 10 reconstruido | 57 / 69 = 82,6% | `pickAudit.topOverall` actual |
| Puesto #1 diario | 6 / 9 = 66,7% | P media 88,4%; brecha −21,8 pp |
| Puestos 2–5 | 31 / 34 = 91,2% | muestra pequeña |

El hallazgo operativo es que **el puesto #1 es el más sobreconfiado**, no el más fiable. No se cambia el ranking con 9 observaciones, pero el usuario no debería apostar solo el primer pick. El Top 5 agregado sigue siendo la referencia más estable; el Top 10 diluye el resultado.

**Capturas del 6 dic.** Se registraron dos capturas reales: filtrada (8 filas, 7 futuras al capturar) y sin filtro (10 filas, 8 futuras). `snapshotAudit` las muestra como pendientes (n=0) porque los partidos aún no habían terminado; se actualizará con la liquidación. La captura filtrada es la primera evidencia prospectiva de la vista que realmente ve el usuario; la serie histórica de 57/69 es una reconstrucción **sin filtro** y no demuestra que el filtro mejore el acierto.

**Producción.** La tabla `ranking_snapshots` se creó al reiniciar; `/api/performance` devuelve `pickAudit`, `lineAudit` y `snapshotAudit`; `/api/rankings` expone `forecastId`, `modelVersion` e `issuedAt`; los endpoints `POST /rankings/snapshot` y `GET /rankings/snapshots` responden y deduplican por contenido. El planificador sigue liquidando cada 3 h.