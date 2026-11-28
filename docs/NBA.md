# Integración NBA (rama feature/nba)

## Estado

Esqueleto inicial. **Sin proveedor de datos configurado** y sin credenciales, por lo que no se hacen pronósticos reales.

## Qué falta para activar NBA

1. **Proveedor de datos:** API-Sports (api-sports.io) cubre NBA en sus planes de pago. El plan gratuito ya está agotado para fútbol y no garantiza acceso a NBA/NFL.
   - Crear `backend/providers/nba/client.js` implementando `getScheduledMatches(date)`, `getTeamRecentMatches(teamId, limit)`, `getMatchStats(matchId)`.
   - Las IDs deben llevar prefijo `nba:` (p. ej. `nba:team:lakers`) para no colisionar con fútbol.

2. **Credenciales:** Añadir a `.env`:
   ```
   NBA_API_KEY=...
   NBA_ENABLED=1
   ```

3. **Esquema BD:** Las tablas existentes (`matches`, `teams`, `odds`, `forecasts`, `predictions`, `value_bets`) son compatibles, pero los mercados cambian:
   - Fútbol: 1X2, DC, OU (goles), BTTS, corners, tarjetas
   - NBA: moneyline, spread (handicap), total de puntos (OU), cuartos (1Q, 2Q, 3Q, 4Q), player props

4. **Motor de pronóstico:** Reemplazar Poisson/Dixon-Coles (goles) por un modelo de ritmo y eficiencia ofensiva/defensiva (puntos por 100 posesiones).

## Reglas de datos (no negociables)

- **Sin datos inventados:** los datos sintéticos solo viven en `tests/`.
- **No pronosticar sin muestra suficiente:** un equipo necesita al menos N partidos recientes antes de generar probabilidades.
- **Sin fuga de datos:** solo se pronostican partidos con `status = notstarted` y `start_time > ahora`.

## Archivos de esta rama

- `docs/NBA.md` — este documento
- `tests/nba.test.js` — pruebas sintéticas que verifican que el sistema rechaza sin credenciales
