# PLAN DE ACCIÓN – AUDITORÍA HTML_Forecaster v0.6.1

**Proyecto:** HTML_Forecaster  
**Ruta del repositorio:** `C:\Users\sebas\OneDrive\Escritorio\HTML_Forecaster`  
**Rama base:** `unificacion-v0.6`  
**Versión actual:** v0.6.1  
**Fecha del plan:** 2026-11-28  
**Estado:** Borrador para ejecución

---

## 1. OBJETIVO Y ALCANCE

Este documento traduce la **Auditoría Completa v0.6.1** (`AUDITORIA-COMPLETA-v0.6.1.md`) en un plan de acción ejecutable, dividido en 4 fases. Cada fase incluye:

- **Qué archivos tocar** (rutas relativas al repositorio).
- **Cambios específicos** (qué modificar, crear o eliminar).
- **Criterios de aceptación** (cómo verificar que la tarea está terminada).
- **Dependencias** (qué debe estar listo antes de empezar y qué depende de esto).

**Reglas invariables del proyecto (no romper):**
1. Sin datos inventados: los sintéticos solo viven en `tests/`.
2. No pronosticar sin muestra suficiente (`minTeamSample`).
3. Cero fuga de información: solo partidos terminados antes del inicio del partido a pronosticar.
4. Validación obligatoria: entrada inválida → rechazada; estadística inválida → campo anulado; pronóstico inválido → no se guarda.
5. Trazabilidad total: cada pronóstico guarda versión de modelo, parámetros, entradas, salida, calidad y análisis post-partido.

**Convención de ramas:** crear una rama por fase, ej. `feature/fase1-inmediato`, `feature/fase2-corto-plazo`, etc. Hacer `merge` a `unificacion-v0.6` tras pasar pruebas.

---

## 2. FASE 1 – INMEDIATO (esta semana, sin APIs externas)

Objetivo: reforzar el núcleo de predicción y el registro de cuotas usando solo datos ya disponibles localmente. No requiere claves de API nuevas ni llamadas de red adicionales.

### 1.1 Mejorar teamForm.js (xG Form 5/10, xGA Form 5/10, xG differential, Pressure Rating, Conversion Rate, Finishing Index, Goalkeeping Index)

**Archivos a tocar:**
- `backend/analyzers/teamForm.js` (principal)
- `backend/config.js` (posibles nuevos parámetros de umbral/pesos)
- `backend/modelConfig.js` (valores por defecto de los nuevos índices)
- `backend/engine/quality.js` (opcional: incluir nuevos índices en calidad del dato)
- `frontend/assets/analysis.js` (opcional: mostrar los nuevos índices en la UI)

**Cambios específicos:**
1. Añadir métricas de forma por ventana 5 y 10 partidos (además de 20/50 existentes):
   - `xGForm5`, `xGForm10`: media de xG a favor en los últimos 5 y 10 partidos.
   - `xGAForm5`, `xGAForm10`: media de xG en contra en los últimos 5 y 10 partidos.
   - `xGDifferential`: `xGForm - xGAForm` (diferencial de goles esperados).
2. Añadir índices derivados:
   - `Pressure Rating`: función de tiros, tiros al arco, dangerous attacks y posesión recientes (normalizado 0–100).
   - `Conversion Rate`: goles reales ÷ xG (eficiencia de definición).
   - `Finishing Index`: combinación de Conversion Rate y calidad de ocasiones (shots on target / shots).
   - `Goalkeeping Index`: xGA en contra ÷ goles reales recibidos (rendimiento del portero/defensa; >1 = porteroSobreactuado, <1 = subrendimiento).
3. Mantener el modelo Gamma-Poisson bayésiano existente y las fuerzas Maher; los nuevos índices son complementarios, no reemplazan λ.
4. Añadir validación de rangos: todos los índices entre 0 y 100 (o 0 y 1 para tasas); NaN → null/anulado.
5. Exponer los nuevos campos en el objeto de perfil de equipo que consume `engine/forecast.js`.

**Criterios de aceptación:**
- `teamForm.js` exporta funciones `xgForm5(teamId, beforeSec)`, `xgForm10(...)`, `xgaForm5(...)`, `xgaForm10(...)`, `xgDifferential(...)`, `pressureRating(...)`, `conversionRate(...)`, `finishingIndex(...)`, `goalkeepingIndex(...)`.
- Cada función devuelve `null` si hay < `minStatsSample` partidos con xG disponible (no inventar).
- Pruebas unitarias en `tests/math.test.js` o nuevo `tests/teamForm.test.js` que verifiquen rangos y comportamiento con muestra insuficiente.
- Pipeline `npm run forecast` no falla y los pronósticos incluyen los nuevos campos en `inputs_json` / `components_json`.

**Dependencias:**
- Ninguna API externa. Requiere que `match_stats` tenga xG poblado (ya se recolecta de Sofascore/API-Football).
- Debe coordinarse con `backend/database/repositories.js` si se necesitan nuevas consultas de historial de xG por equipo.

---

### 1.2 CLV (Closing Line Value): modificar schema.sql, repositories.js y handlers.js

**Archivos a tocar:**
- `backend/database/schema.sql`
- `backend/database/repositories.js`
- `backend/database/migrations.js` (migración idempotente para tablas existentes)
- `backend/routes/handlers.js` (endpoint de consulta de CLV)
- `backend/services.js` (orquestación de guarda de cuotas apertura/cierre)
- `backend/collectors/fixtures.js` o `collectors/historical.js` (captura de cuotas en dos momentos)
- `backend/validators/index.js` (validación de cuotas apertura/cierre)

**Cambios específicos:**
1. **schema.sql:** añadir columnas a la tabla `odds` (o tabla auxiliar `odds_snapshot`):
   - `opening_odds` (cuota de apertura capturada al publicar el partido).
   - `closing_odds` (cuota de cierre capturada justo antes del inicio).
   - `odds_movement` (diferencia relativa: `(closing - opening) / opening`).
   - `captured_at_opening`, `captured_at_closing` (timestamps).
   - Índice en `(match_id, market, selection, source)`.
   - Mantener compatibilidad: columnas existentes `decimal_odds` siguen siendo la última captura.
2. **repositories.js:**
   - `saveOdds(matchId, oddsRows, capturedAt)`: guarda captura con timestamp y tipo (apertura/cierre).
   - `getOddsHistory(matchId, market, selection)`: devuelve serie temporal de cuotas.
   - `getClv(matchId)`: devuelve apertura, cierre, movimiento y CLV implícito.
   - `upsertOddsSnapshot(...)` idempotente (no duplicar captura igual).
3. **handlers.js:** endpoint `GET /odds/:matchId/clv` que devuelve apertura, cierre, % de movimiento y sentido (hacia local/empate/visitante).
4. **services.js:** en el ciclo de recolección, capturar cuotas de apertura al crear el partido y de cierre antes del forecast (o en `settle` para validación post-partido).
5. **validators/index.js:** `validateOdds` ya existe; ampliar para aceptar campos de apertura/cierre sin romper el contrato actual.

**Criterios de aceptación:**
- La base de datos acepta migración nueva sin perder datos existentes (`npm run health` pasa).
- Se pueden guardar al menos dos capturas de cuotas por partido/mercado/selección (apertura y cierre).
- El endpoint `/odds/:matchId/clv` devuelve JSON con `opening`, `closing`, `movementPct`, `direction`.
- Pruebas en `tests/api.test.js` que verifiquen guarda y lectura de cuotas apertura/cierre.
- El CLV se calcula como `(1/closing) / (1/opening) - 1` o equivalente documentado.

**Dependencias:**
- `providers/` ya provee cuotas (Sofascore `event/{id}/odds/1/all`, API-Football odds). No nuevo proveedor.
- Dependencia lógica de Fase 1.1 (teamForm) solo si se usa CLV como feature del modelo; en esta fase es registro puro.

---

### 1.3 Dynamic Ensemble Weights: pesos del ensamble por liga/mercado/cantidad de datos en learning/weights.js

**Archivos a tocar:**
- `backend/learning/weights.js` (principal)
- `backend/learning/params.js` (parámetros efectivos por alcance)
- `backend/modelConfig.js` (pesos por defecto base)
- `backend/database/schema.sql` (tabla `model_weights` o uso de `model_params` con scope)
- `backend/database/repositories.js` (consultas de pesos por torneo/mercado)
- `backend/engine/forecast.js` (consumo de pesos dinámicos)
- `backend/services.js` (paso `learn` guarda pesos por torneo)

**Cambios específicos:**
1. Extender `learning/weights.js` para que los pesos del ensamble no sean globales, sino con **scope**:
   - Por torneo (`tournament_id`).
   - Por mercado (`1X2`, `O/U`, `BTTS`, etc. — por ahora 1X2, preparar para otros).
   - Por cantidad de datos (muestra `n`: encogimiento α = n/(n+200) hacia pesos por defecto).
2. Mantener la lógica actual (rejilla sobre símplex paso 0.1, validación temporal expanding-window, paired improvement, reglas de no-cambio).
3. Añadir función `getEnsembleWeights({tournamentId, market, sampleSize})` que devuelva los pesos aplicables:
   - Si hay datos aprendidos para ese torneo/mercado y muestra suficiente → usarlos.
   - Si no → caer en pesos globales aprendidos.
   - Si no hay globales → pesos por defecto de `modelConfig.js`.
4. `forecast.js` debe recibir los pesos dinámicos al calcular `final1X2 = Σ wₘ·Pₘ`.
5. Guardar decisión en `ml_training_history` (ya existe) con scope de torneo/mercado.

**Criterios de aceptación:**
- `getEnsembleWeights` devuelve pesos que suman 1 (o se normalizan).
- Con muestra pequeña (n < 60), pesos ≈ valores por defecto (encogimiento).
- Con muestra grande (n ≥ 600), pesos convergen a los óptimos aprendidos por torneo.
- Pruebas en `tests/enterprise.test.js` o `tests/pipeline.test.js` que verifiquen selección de pesos por torneo y encogimiento por muestra.
- `npm run learn` guarda pesos por torneo sin romper pesos globales existentes.

**Dependencias:**
- Requiere que Fase 1.2 (CLV) y schema estén estables si se guarda scope en BD.
- Requiere mínimos partidos liquidados (`minLearningSample = 60`) para que tenga efecto real; antes, usa por defecto.

---

### 1.4 Strength of Schedule: calcular fuerza de rivales recientes en teamForm.js o repositorios

**Archivos a tocar:**
- `backend/analyzers/teamForm.js` (principal)
- `backend/database/repositories.js` (consulta de rivales y sus fuerzas)
- `backend/engine/forecast.js` (consumo del SoS como ajuste opcional)
- `backend/modelConfig.js` (peso del ajuste SoS, default bajo)

**Cambios específicos:**
1. Añadir función `strengthOfSchedule(teamId, beforeSec, windowGames)` que:
   - Toma los últimos N partidos terminados del equipo.
   - Para cada rival, obtiene su fuerza actual (ataque/defensa Elo o Maher) en la fecha de ese partido (sin fuga: fuerza calculada solo con partidos anteriores a ese rival).
   - Devuelve promedio ponderado de fuerza de rivales (SoS) y desviación.
2. Exponer `sosAttack` y `sosDefense` (o combinado) en el perfil de equipo.
3. En `forecast.js`, usar SoS como ajuste menor sobre λ o sobre el ensamble (peso configurable, default ≤ 0.05 para no desestabilizar).
4. Validar cero fuga de información: la fuerza del rival se calcula con historial estrictamente anterior al enfrentamiento.

**Criterios de aceptación:**
- `strengthOfSchedule` devuelve `null` si hay < `minTeamSample` partidos.
- No hay fuga: fuerza de rival en fecha T usa solo partidos del rival antes de T.
- Pruebas unitarias que verifiquen SoS con equipos de fuerza conocida (fakeProvider o datos sintéticos en tests).
- Integración en `npm run forecast` sin romper pronósticos existentes (ajuste opcional, desactivable por config).

**Dependencias:**
- Depende de `teamForm.js` y `elo.js` / fuerzas Maher existentes.
- No API externa.

---

### 1.5 Corner model mejorado: separar corners For/Against Home/Away

**Archivos a tocar:**
- `backend/analyzers/corners.js` (principal)
- `backend/models/countModel.js` (opcional: soporte para 4 tasas separadas)
- `backend/database/repositories.js` (consultas de corners por sede y rol)
- `backend/engine/forecast.js` (cálculo de corners con nuevo modelo)
- `backend/validators/index.js` (rangos de corners por sede)

**Cambios específicos:**
1. Actualizar `sanitizeStats` y `saveStats` para distinguir corners a favor/en contra por sede (local vs visitante). Actualmente `match_stats` guarda corners globales; añadir semántica `cornersForHome`, `cornersAgainstHome`, `cornersForAway`, `cornersAgainstAway` o derivarlo de `homeCorners` / `awayCorners`.
2. En `corners.js`, calcular:
   - E[corners local] = f(corners a favor local en casa, corners en contra visitante fuera).
   - E[corners visitante] = f(corners a favor visitante fuera, corners en contra local en casa).
   - Mezcla con H2H (≤ 20 %) como hoy.
3. Usar `countModel`: Poisson si varianza ≈ media, Binomial Negativa si sobredispersión.
4. Requisito de muestra: ≥ `minStatsSample` (3) partidos con estadísticas de corners por equipo y sede.

**Criterios de aceptación:**
- El modelo de corners devuelve λ separado para local y visitante basado en For/Against por sede.
- Pruebas en `tests/math.test.js` que verifiquen Poisson vs Binomial Negativa según sobredispersión.
- `npm run forecast` calcula mercado CORNERS con el nuevo modelo sin errores.
- Calidad del dato refleja cobertura de corners por sede.

**Dependencias:**
- `match_stats` debe tener corners por equipo (ya se recolecta).
- Depende de `countModel.js` existente.

---

### 1.6 CI95% para value bets: intervalo de confianza en engine/valueBets.js

**Archivos a tocar:**
- `backend/engine/valueBets.js` (principal)
- `backend/database/schema.sql` (columnas CI en `value_bets` o tabla nueva)
- `backend/database/repositories.js` (guarda/lectura de CI)
- `backend/routes/handlers.js` (exponer CI en API de value bets)
- `frontend/assets/value.js` (opcional: mostrar CI en UI)
- `backend/lib/math.js` (función de intervalo de confianza binomial/beta si no existe)

**Cambios específicos:**
1. Añadir cálculo de IC95% para la probabilidad del modelo de una selección de valor:
   - Usar aproximación normal o intervalo de Clopper-Pearson (exacto) para proporción binomial con n = muestra de calibration/entrenamiento del mercado.
   - `ciLower`, `ciUpper` para `model_probability`.
2. Guardar `ci_lower`, `ci_upper` en `value_bets` al crear la apuesta de valor.
3. Regla de descartado adicional (opcional, configurable): si `ci_lower <= bookmaker_probability`, no considerar value bet (la ventaja no es significativa al 95 %).
4. Exponer CI en endpoint `GET /value-bets?date=` y en `GET /forecasts/:matchId`.
5. Documentar en `docs/CALIBRATION.md` o `docs/DATABASE.md`.

**Criterios de aceptación:**
- `valueBets.js` exporta `confidenceInterval95(probability, n)` devolviendo `[lower, upper]`.
- Las value bets guardadas incluyen `ci_lower` y `ci_upper`.
- Pruebas en `tests/enterprise.test.js` que verifiquen CI con n conocido y probabilidad conocida.
- El descarte por CI (si se activa) es configurable vía `config.js` / `.env` y desactivado por defecto para no romper comportamiento actual.

**Dependencias:**
- `lib/math.js` ya tiene utilidades estadísticas; añadir función de CI si falta.
- Depende de que existan predicciones liquidadas para estimar n de calibración; si n es pequeño, CI ancho (comportamiento esperado).

---

## 3. FASE 2 – CORTO PLAZO (2-4 semanas, datos gratuitos)

Objetivo: diversificar fuentes de datos y ampliar cobertura a xG avanzado y ligas americanas (NBA/NFL), sin depender de APIs de pago.

### 2.1 Integrar FBref y Understat para xG avanzado

**Archivos a tocar:**
- `backend/providers/` (nuevo directorio `fbref/` y `understat/` o archivos `client.js` + `mapper.js`)
- `backend/providers/index.js` (registro de proveedores)
- `backend/providers/fallback.js` (failover si aplica)
- `backend/collectors/historical.js` (recolección de xG de estos proveedores)
- `backend/database/schema.sql` (campos xG avanzados si no existen: xG, xGA, xGChain, xGBuildup, etc.)
- `backend/config.js` (endpoints y claves — gratuitas, sin key o con key opcional)
- `backend/validators/index.js` (validación de xG de FBref/Understat)

**Cambios específicos:**
1. Crear proveedores `FBref` y `Understat` siguiendo `BaseProvider`:
   - Objeto canónico `Match` idéntico al de Sofascore.
   - `client.js`: cliente HTTP con rate limit y reintentos (usar `lib/http.js`).
   - `mapper.js`: traducir JSON/HTML de la fuente a objetos canónicos.
2. FBref: tablas de estadísticas de equipos (xG, xGA, xG/90, xGA/90, xG difference, etc.) por temporada y liga.
3. Understat: xG por partido y por equipo (JSON embebido en páginas).
4. `collectors/historical.js`: recolectar xG avanzado para partidos terminados sin stats xG o para enriquecer `match_stats`.
5. Validar rangos: xG ≥ 0, xGA ≥ 0, xG difference sin límite fijo pero razonable.
6. No mezclar proveedores en la misma fecha (regla de failover actual).

**Criterios de aceptación:**
- `npm run test-provider` puede probar FBref y Understat (conexión y mapeo).
- Los datos de xG de FBref/Understat se guardan en `match_stats` sin duplicar ni corruptar datos de Sofascore.
- Pruebas en `tests/v06.test.js` o nuevo `tests/providers/fbref.test.js` / `understat.test.js`.
- El modelo xG en `teamForm.js` (Fase 1.1) puede consumir xG de estas fuentes.

**Dependencias:**
- FBref y Understat son sitios web (scraping/JSON embebido): verificar robots.txt y términos; usar rate limit respetuoso.
- Pueden requerir headers de usuario (User-Agent) para no ser bloqueados.
- No requieren API key (gratuitos), pero son menos estables que APIs oficiales.

---

### 2.2 Integrar TheSportsDB como proveedor gratuito para NBA/NFL

**Archivos a tocar:**
- `backend/providers/thesportsdb/` (nuevo: `client.js`, `mapper.js`)
- `backend/providers/index.js` (registro)
- `backend/collectors/fixtures.js` (soporte para deportes distintos a fútbol)
- `backend/database/schema.sql` (soportar `sport` en torneos/equipos/partidos, o tabla nueva)
- `backend/modelConfig.js` (parámetros específicos NBA/NFL si es necesario)
- `backend/engine/` (modelos 1X2 no aplican directamente a NBA/NFL; preparar adaptador o dejar esqueleto)
- `tests/` (pruebas sintéticas sin API key, como ya existen en ramas feature/nba, feature/nfl)

**Cambios específicos:**
1. Crear proveedor TheSportsDB siguiendo `BaseProvider`. Endpoints gratuitos: búsqueda de equipos, eventos por fecha, resultados.
2. Mapear a objeto canónico `Match` con campo `sport: 'NBA' | 'NFL' | ...`.
3. `schema.sql`: añadir columna `sport` a `tournaments`, `teams`, `matches` (o asegurar que el prefijo de ID `thesportsdb:nba:team:...` evite colisiones).
4. `collectors/fixtures.js`: permitir filtrar por deporte y torneo al recolectar partidos del día.
5. Dejar modelos de pronóstico para NBA/NFL como esqueleto (los modelos actuales son de fútbol 1X2); documentar que Fase 2 solo integra **datos**, no pronósticos NBA/NFL funcionando.
6. Las ramas existentes `feature/nba` y `feature/nfl` deben integrarse o usarse como referencia.

**Criterios de aceptación:**
- Proveedor TheSportsDB responde y mapea partidos NBA/NFL a objetos canónicos.
- `npm run collect -- --sport NBA --date D` recolecta partidos sin fallar.
- No hay colisión de IDs con fútbol (prefijo de proveedor).
- Pruebas en `tests/` que verifiquen mapeo sin API key (usando datos simulados o estructura).

**Dependencias:**
- TheSportsDB tiene plan gratuito con límites de peticiones; respetar rate limit.
- Los modelos matemáticos actuales son fútbol-specifico; NBA/NFL requieren modelos distintos (fase posterior). Documentar límite.

---

### 2.3 Integrar Football-Data.co.uk para datos históricos con cuotas de cierre

**Archivos a tocar:**
- `backend/providers/footballData/` (ya existe `client.js`; ampliar)
- `backend/collectors/bootstrap.js` (carga histórica desde CSVs de football-data.co.uk)
- `backend/collectors/historical.js` (descarga de temporadas completas)
- `backend/database/schema.sql` (campos de cuotas de cierre: B365, BS, BW, etc., o tabla `odds` con source `football-data`)
- `backend/database/repositories.js` (guarda cuotas históricas de cierre)
- `backend/validators/index.js` (validación de cuotas de football-data)
- `backend/config.js` (IDs de competición y temporadas)

**Cambios específicos:**
1. Football-Data.co.uk ofrece CSVs gratuitos por temporada con cuotas de cierre de múltiples bookies (B365, BS, BW, GB, IB, SJ, etc.).
2. `bootstrap.js`: descargar CSV de temporadas históricas (ej. 2018-2024) para ligas principales (Premier, LaLiga, Bundesliga, Serie A, Ligue 1, Champions).
3. Parsear CSV y guardar en `matches` (resultado) y `odds` (cuotas de cierre, source=`football-data`).
4. Usar cuotas de cierre como `closing_odds` en el esquema CLV de Fase 1.2.
5. Validar que no se mezclen proveedores para el mismo partido (failover por prefijo de ID).

**Criterios de aceptación:**
- `npm run bootstrap -- --source football-data` carga al menos una temporada completa con cuotas de cierre.
- Las cuotas de cierre se guardan en `odds` con `source='football-data'` y se pueden consultar como cierre para CLV.
- Pruebas en `tests/v06.test.js` que verifiquen parseo de CSV y guarda.
- Datos históricos sin fuga: solo partidos terminados.

**Dependencias:**
- football-data.co.uk es gratuito pero requiere registro para API v4; los CSVs históricos son abiertos.
- Los IDs de competición de football-data son distintos a Sofascore (mapeo necesario).

---

### 2.4 ClubElo para validar Elo contra mercado

**Archivos a tocar:**
- `backend/providers/clubelo/` (nuevo: `client.js`, `mapper.js`)
- `backend/models/elo.js` (comparación, no modificación del algoritmo principal)
- `backend/engine/elo.js` (si existe; si no, usar `models/elo.js`)
- `backend/database/repositories.js` (guardar snapshots de ClubElo para comparación)
- `backend/services.js` o script `scripts/` (tarea de validación periódica)
- `docs/` (documentar resultado de validación)

**Cambios específicos:**
1. Crear proveedor ligero `ClubElo` (clubeselo.com) que devuelve ratings Elo de equipos por fecha.
2. Guardar snapshot de ClubElo en `elo_ratings` o tabla de comparación con fuente `clubelo`.
3. Comparar predicciones del modelo interno (Elo propio) vs. ClubElo para los mismos partidos:
   - Métrica: error absoluto, correlación, Brier de Elo vs. mercado.
4. Ejecutar validación semanal o por ciclo `learn`; registrar en `ml_training_history` o logs.
5. Usar resultados para ajustar `eloK`, `eloHomeAdvantage`, `eloInitial` si hay sesgo sistemático.

**Criterios de aceptación:**
- Se obtienen ratings ClubElo para equipos de ligas principales sin API key (web pública).
- Existe informe/script que compara Elo interno vs. ClubElo vs. cuotas de mercado (implicita).
- Decisión documentada: ajustar o no parámetros Elo internos según validación.
- No se rompe el flujo principal si ClubElo falla (opcional, mejor-effort).

**Dependencias:**
- ClubElo es gratuito y público, pero no es una API formal (HTML scraping ligero).
- Dependencia de Fase 1 (Elo ya implementado en `models/elo.js`).

---

## 4. FASE 3 – MEDIO PLAZO (1-3 meses)

Objetivo: introducir machine learning, variables contextuales y análisis en vivo, una vez haya suficiente muestra de partidos liquidados.

### 3.1 XGBoost/LightGBM/CatBoost cuando haya 5000+ partidos liquidados

**Archivos a tocar:**
- `backend/learning/` (nuevo módulo `ml_models.js` o `gbm.js`)
- `backend/database/repositories.js` (exportar dataset de entrenamiento: features + resultado)
- `backend/services.js` (tarea `learn` incluye entrenamiento GBM si muestra suficiente)
- `backend/engine/forecast.js` (opción de usar GBM como modelo adicional del ensamble)
- `backend/modelConfig.js` (umbral de muestra 5000, pesos GBM)
- `backend/validators/` (validación de salida GBM: probabilidades en [0,1])
- `scripts/` o `automation` (entrenamiento offline, no en caliente)

**Cambios específicos:**
1. Umbral de activación: solo si `counts().settled >= 5000` (partidos 1X2 liquidados con features completos).
2. Exportar features desde BD: Poisson λ, Elo, xG, forma, H2H, descanso, posición tabla, cuotas, etc.
3. Entrenar XGBoost/LightGBM/CatBoost (entorno Python o ONNX runtime en Node) con validación temporal (holdout).
4. Comparar contra Poisson-DixonColes fuera de muestra; adoptar solo si mejora Brier con significancia.
5. Si se adopta, añadir como modelo `gbm` en el ensamble con peso aprendido (Fase 1.3).
6. Guardar versión del modelo y parámetros en `model_params` / `ml_training_history`.

**Criterios de aceptación:**
- Script de entrenamiento funciona con datos de SQLite y produce modelo exportable (ONNX/PMML o JSON).
- Umbral 5000 respetado: si hay menos, no se entrena ni se usa GBM.
- Comparativa documentada: Brier GBM vs. Brier Poisson-DC fuera de muestra.
- Integración en ensamble opcional y reversible.

**Dependencias:**
- Requiere entorno Python o librería JS equivalente; evaluar impacto en standalone (archivo único).
- Depende de tener 5000+ partidos liquidados (meta de datos, puede requerir meses de recolección o bootstrap masivo).

---

### 3.2 Árbitro como variable (Yellow avg, Red avg, Fouls avg por árbitro)

**Archivos a tocar:**
- `backend/database/schema.sql` (tabla `referees`: id, nombre, yellow_avg, red_avg, fouls_avg, partidos pitados)
- `backend/database/repositories.js` (guardar/consultar stats de árbitro)
- `backend/analyzers/` (nuevo `referee.js` o dentro de `teamForm.js`)
- `backend/collectors/historical.js` (recolección de nombre de árbitro por partido)
- `backend/engine/forecast.js` (ajuste opcional por árbitro en tarjetas/faltas, y menor en goles)
- `backend/validators/index.js` (validar datos de árbitro)

**Cambios específicos:**
1. Tabla `referees` con promedios móviles de tarjetas amarillas, rojas y faltas por partido pitado.
2. Al guardar `match_incidents` o `match_stats`, registrar `referee_id` y actualizar promedios del árbitro.
3. En modelos de `cards.js` y `corners.js`, usar avg del árbitro como ajuste (más tarjetas → más amarillas/rojas esperadas).
4. En `goals.js` / Poisson, efecto del árbitro sobre goles es menor/debatible; usar como feature débil o no usar en 1X2.
5. Validar que el árbitro se asigne solo de partidos terminados (sin fuga).

**Criterios de aceptación:**
- Se guarda al menos un árbitro por partido y se actualizan sus promedios.
- `cards.js` usa `referee yellow_avg` como feature con peso configurable (default bajo).
- Pruebas que verifiquen que un árbitro "estricto" sube ligeramente la erwartete de amarillas.
- No hay fuga: stats del árbitro usan solo partidos anteriores al actual.

**Dependencias:**
- Los proveedores de datos deben proporcionar nombre/ID de árbitro (Sofascore incidents, API-Football).
- Si el proveedor no da árbitro, dejar campo opcional y no bloquear.

---

### 3.3 Viajes con Haversine (lat/long de estadios)

**Archivos a tocar:**
- `backend/database/schema.sql` (tabla `stadiums`: id, nombre, lat, lon, ciudad, equipo_id)
- `backend/database/repositories.js` (consulta de estadio y distancia)
- `backend/lib/math.js` (función `haversineDistance(lat1, lon1, lat2, lon2)`)
- `backend/analyzers/teamForm.js` (fatiga por viaje: distancia, cambio de zona horaria)
- `backend/engine/forecast.js` (ajuste menor por viaje en fatiga/rest)
- `backend/config.js` (umbral de distancia larga, coeficiente de fatiga)

**Cambios específicos:**
1. Tabla `stadiums` con lat/lon de estadios de ligas principales.
2. Función Haversine pura en `lib/math.js` para calcular distancia km entre estadios.
3. En `teamForm.js`, calcular `travelDistanceKm` para el visitante (desde su último estadio al estadio actual) y `timezoneChange`.
4. Ajuste de fatiga: viajes > 400 km o cambio de zona horaria reducen ligeramente λ o fuerza del visitante (coeficiente configurable, default conservador).
5. Validar coordenadas: lat [-90,90], lon [-180,180].

**Criterios de aceptación:**
- `haversineDistance` devuelve km correctos para pares conocidos (ej. Madrid-Barcelona ~ 505 km).
- `teamForm.js` expone `travelFatigue` o similar.
- Pronóstico incluye ajuste por viaje desactivable por config.
- Pruebas unitarias en `tests/math.test.js`.

**Dependencias:**
- Fuente de coordenadas de estadios: datos públicos (Wikipedia, openfootball, etc.) importados una vez; no API en caliente.
- Bajo riesgo: es un ajuste menor.

---

### 3.4 Situación tabla (necesita ganar, lucha descenso, etc.)

**Archivos a tocar:**
- `backend/database/schema.sql` (tabla `standings` ya existe; añadir `relegation_zone`, `europe_zone`, `title_contender`, `points_to_safety`, etc., o calcular en runtime)
- `backend/analyzers/` (nuevo `situation.js` o dentro de `standings`)
- `backend/engine/forecast.js` (ajuste motivacional)
- `backend/modelConfig.js` (pesos de situación, default bajo)
- `backend/database/repositories.js` (consulta de clasificación actual)

**Cambios específicos:**
1. A partir de `standings` (posición, puntos, partidos jugados, zona), clasificar situación de cada equipo:
   - Lucha por título (top 2-4 con opciones).
   - Competición europea (zona Champions/Europa/Conference).
   - Zona tranquila (medio tabla sin objetivo claro).
   - Lucha por descenso (últimos 3 o puntos de distancia al descenso < umbral).
   - "Necesita ganar" (último partido perdido y cerca de zona roja).
2. Ajuste motivacional sobre λ o ensamble (peso bajo, ≤ 0.05): equipos en lucha por descenso o título pueden rendir por encima/bajo de lo esperado.
3. Situación calculada con clasificación **antes** del partido (sin fuga).

**Criterios de aceptación:**
- `standings` puede clasificar a un equipo en una de las 5 situaciones.
- Ajuste es opcional y desactivable por defecto (riesgo de subjetividad).
- Pruebas que verifiquen clasificación por posición y puntos.
- Documentar que es una heurística, no un modelo probado.

**Dependencias:**
- `standings` debe estar actualizado (colector de clasificaciones ya existe).
- Subjetivo: validar con backtesting antes de activar por defecto.

---

### 3.5 Momentum Score LIVE con shots, dangerous attacks, possession, xG live

**Archivos a tocar:**
- `backend/engine/live.js` (principal)
- `backend/collectors/live.js` (recolección de eventos en vivo minuto a minuto)
- `backend/database/schema.sql` (tabla `live_events` o `match_incidents` ampliado con minuto, xG acumulado, dangerous attacks)
- `backend/database/repositories.js` (guardar/consultar estado live)
- `frontend/assets/live.js` (mostrar momentum en UI)
- `backend/routes/handlers.js` (endpoint `/live?date=` ya existe; enriquecer)

**Cambios específicos:**
1. `live.js`: calcular `momentumScore` por equipo en tiempo real (ventana móvil de últimos 10-15 minutos):
   - Factores: shots, shots on target, dangerous attacks, possession, xG acumulado, ocasiones claras.
   - Score 0–100 por equipo; diferencial = momentum local − momentum visitante.
2. Ajustar probabilidades en vivo (Poisson sobre tiempo restante) con el momentum como corrección corta.
3. Guardar eventos live en `match_incidents` o nueva tabla con minuto y tipo.
4. Actualizar cada 60 s (ya existe ciclo live).
5. UI: barra de momentum por equipo en `live.html`.

**Criterios de aceptación:**
- `/live?date=` devuelve `momentumScore` para local y visitante.
- Pruebas en `tests/` que verifiquen cálculo de momentum con eventos simulados.
- Probabilidades en vivo se recalculan con momentum sin romper la base Poisson.
- UI muestra momentum claramente.

**Dependencias:**
- Datos live requieren proveedor con incidencias minuto a minuto (Sofascore eventos, API-Football).
- El bookmarklet de Sofascore puede capturar live si se ejecuta durante el partido.

---

## 5. FASE 4 – LARGO PLAZO

Objetivo: profesionalización completa, múltiples bookies, ML avanzado y ensamble dinámico maduro. Estas dependen de volumen de datos y posiblemente infraestructura externa.

### 4.1 Múltiples bookies (Bet365, Pinnacle, Marathon, 1xBet, Stake, Betano)

**Archivos a tocar:**
- `backend/database/schema.sql` (tabla `bookmakers`: id, nombre, activo; `odds` con `bookmaker_id` o `source`)
- `backend/database/repositories.js` (guardar cuotas por bookie, mejor cuota por selección)
- `backend/providers/` (adaptadores por bookie o agregador de cuotas)
- `backend/engine/valueBets.js` (usar mejor cuota disponible entre bookies para EV y Kelly)
- `backend/routes/handlers.js` (endpoint de cuotas comparadas por bookie)
- `backend/config.js` (bookies habilitados, prioridades)

**Cambios específicos:**
1. `odds` incluye `bookmaker` / `source` (ya tiene `source`; ampliar para distinguir bookie).
2. Función `getBestOdds(matchId, market, selection)` que devuelva la cuota máxima entre todos los bookies guardados.
3. `valueBets.js` usa `bestOdds` en lugar de cuota única para EV/Kelly (mejora el valor real).
4. Comparativa de overround por bookie (detectar quién tiene menor margen).
5. No implementar apuestas automáticas; solo registro y comparación (cumplir reglas de uso local).

**Criterios de aceptación:**
- Se pueden guardar cuotas de al menos 2 bookies distintos para el mismo mercado/selección.
- Endpoint devuelve cuota por bookie y mejor cuota.
- Value bets calculadas con mejor cuota disponible.
- Ninguna integración de apuesta real (mantener fuera de alcance).

**Dependencias:**
- Fuentes de cuotas de múltiples bookies requieren APIs de pago o scraping (área gris legal); evaluar proveedores como API-Football (odds) o odds-API.
- Riesgo legal/términos de servicio de las casas de apuestas.

---

### 4.2 ML avanzado con miles de partidos liquidados

**Archivos a tocar:**
- `backend/learning/` (módulo `ml_advanced.js` o servicio externo Python)
- `backend/database/repositories.js` (export masivo de features y resultados)
- `backend/engine/forecast.js` (modelo ML como entrada del ensamble)
- `backend/modelConfig.js` (umbrales, retraining cadence)
- `scripts/` (entrenamiento por lotes, backtesting walk-forward)

**Cambios específicos:**
1. Pipeline de ML offline (Python/scikit-learn/XGBoost) que lee SQLite, genera features, entrena y exporta modelo.
2. Modelo servido vía ONNX Runtime o reimplementado en JS puro para mantener el archivo único standalone funcional.
3. Reentrenamiento periódico (mensual) con walk-forward; adoptar solo si supera al baseline con significancia.
4. Features avanzados: todos los de Fase 1-3 (SoS, árbitro, viaje, situación, momentum histórico, CLV).
5. Trazabilidad: cada predicción ML guarda versión del modelo y features usadas.

**Criterios de aceptación:**
- Modelo ML existe y se puede entrenar con datos locales.
- Comparativa documentada vs. Poisson-DixonColes.
- Integración en ensamble opcional.
- Pruebas de regresión: el modelo standalone sigue funcionando sin Python.

**Dependencias:**
- Miles de partidos liquidados (meta de datos).
- Infraestructura de entrenamiento separada del runtime de predicción.

---

### 4.3 Dynamic Ensemble completo por liga/mercado

**Archivos a tocar:**
- `backend/learning/weights.js` (madurar la versión de Fase 1.3)
- `backend/database/schema.sql` (tabla `ensemble_weights` con torneo, mercado, versión)
- `backend/engine/forecast.js` (selección automática de pesos por contexto)
- `backend/services.js` (`learn` ajusta pesos por torneo/mercado)
- `frontend/assets/stats.js` (visualización de pesos por liga/mercado)

**Cambios específicos:**
1. Pesos del ensamble completamente dinámicos: cada torneo y mercado tiene su propio vector de pesos aprendido.
2. Selección automática en `forecast.js`: según `tournament_id` y `market`, usar pesos específicos o caer a globales.
3. Validación temporal por torneo: solo adoptar pesos de un torneo si muestra suficiente (≥ `minLearningSample`).
4. UI en `stats.js` que muestre pesos actuales por liga y mercado (transparencia del modelo).
5. Historial de cambios de pesos en `model_params_history`.

**Criterios de aceptación:**
- `getEnsembleWeights(tournament, market)` devuelve pesos específicos cuando hay datos.
- Con muestra insuficiente, cae a pesos globales o por defecto sin error.
- `npm run learn` genera pesos por torneo/mercado y los guarda.
- UI muestra pesos y permite ver evolución histórica.

**Dependencias:**
- Depende de Fase 1.3 (base de pesos dinámicos).
- Requiere volumen de partidos por torneo para que tenga sentido (ligas principales primero).

---

## 6. CRONOGRAMA CONSOLIDADO E HITOS

| Hito | Fase | Fecha objetivo (desde inicio) | Entregable principal |
|------|------|------------------------------|----------------------|
| H1 | Fase 1 | Semana 1 | teamForm mejorado, CLV registrado, pesos dinámicos base, SoS, corners separados, CI95% value bets |
| H2 | Fase 2 | Semana 6 | FBref/Understat xG, TheSportsDB NBA/NFL, Football-Data histórico, ClubElo validación |
| H3 | Fase 3 | Mes 4 | XGBoost (si 5000 partidos), árbitro, viajes Haversine, situación tabla, momentum LIVE |
| H4 | Fase 4 | Mes 7+ | Múltiples bookies, ML avanzado, ensamble completo por liga/mercado |

**Condición de parada para Fase 3.1 (GBM):** no ejecutar hasta alcanzar 5000 partidos liquidados. Mientras tanto, enfocarse en recolección (Fase 2) para acumular muestra.

---

## 7. MÉTRICAS DE ÉXITO Y SEGUIMIENTO

- **Calidad del dato:** % de pronósticos con calidad A/B (meta > 70 %).
- **Confianza:** distribución de niveles A+/A (meta > 40 % de picks de valor).
- **Brier score 1X2:** debe mejorar o mantenerse tras cada fase (no degradar).
- **Yield/ROI de value bets:** seguir en backtesting; objetivo positivo a largo plazo (no garantizado).
- **Cobertura de xG:** % de partidos con xG poblado (meta > 90 % tras Fase 2).
- **Tiempo de ciclo diario:** `npm run daily` debe completarse dentro del presupuesto de peticiones.

Revisar métricas semanalmente en `stats.js` y `performance` API.

---

## 8. RIESGOS Y MITIGACIONES

| Riesgo | Impacto | Mitigación |
|--------|---------|------------|
| Sofascore HTTP 403 | Alto | Mantener bookmarklet + proveedores de respaldo + failover por prefijo de ID. |
| Scraping FBref/Understat bloqueado | Medio | Rate limit respetuoso, User-Agent, usar como fuente secundaria no crítica. |
| ML requiere 5000 partidos y tarda | Medio | Fase 3.1 es condicional; no bloquear el resto del plan. |
| Múltiples bookies (legales/términos) | Medio | Solo registro/comparativa de cuotas, sin apuestas automáticas. |
| Overfitting en pesos dinámicos | Alto | Reglas de no-cambio ya existentes (paired improvement, sobreajuste 4×). |
| Fuga de información en SoS/Árbitro/Viaje | Alto | Validar estrictamente que los cálculos usen solo partidos anteriores. |

---

## 9. NOTAS DE IMPLEMENTACIÓN

- Todas las ramas de fase deben hacerse sobre `unificacion-v0.6`.
- Antes de empezar cada fase, crear rama y ejecutar `npm test` para tener baseline verde.
- Tras cada cambio, ejecutar `npm test` y `npm run health`.
- No modificar `tests/helpers/fakeProvider.js` excepto para añadir casos de prueba de la nueva funcionalidad.
- Documentar cada cambio en `docs/CAMBIOS-vX.Y.md` al cerrar la fase.

---

*Fin del plan. Este documento es una guía ejecutiva; los cambios de código deben revisarse contra el archivo fuente correspondiente antes de aplicarse.*
