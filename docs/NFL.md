# Integración NFL (rama feature/nfl)

## Estado

Esqueleto inicial. **Sin proveedor de datos configurado** y sin credenciales, por lo que no se hacen pronósticos reales.

## Qué falta para activar NFL

1. **Proveedor de datos:** API-Sports (api-sports.io) cubre NFL en sus planes de pago. El plan gratuito ya está agotado para fútbol y no garantiza acceso a baloncesto ni fútbol americano.
   - Crear `backend/providers/nfl/client.js` implementando `getScheduledMatches(date)`, `getTeamRecentMatches(teamId, limit)`, `getMatchStats(matchId)`.
   - Las IDs deben llevar prefijo `nfl:` (p. ej. `nfl:team:cowboys`) para no colisionar con fútbol ni NBA.

2. **Credenciales:** Añadir a `.env`:
   ```
   NFL_API_KEY=...
   NFL_ENABLED=1
   ```

3. **Esquema BD:** Las tablas existentes son compatibles, pero los mercados cambian:
   - Fútbol: 1X2, DC, OU (goles), BTTS, corners, tarjetas
   - NFL: moneyline, spread (handicap), total de puntos (OU), cuartos, player props

4. **Motor de pronóstico:** Reemplazar Poisson/Dixon-Coles (goles) por un modelo basado en yardas, puntos por posesión, DVOA y eficiencia ofensiva/defensiva.

## Reglas de datos (no negociables)

- **Sin datos inventados:** los datos sintéticos solo viven en `tests/`.
- **No pronosticar sin muestra suficiente:** un equipo necesita al menos N partidos recientes antes de generar probabilidades.
- **Sin fuga de datos:** solo se pronostican partidos con `status = notstarted` y `start_time > ahora`.

## Archivos de esta rama

- `docs/NFL.md` — este documento
- `tests/nfl.test.js` — pruebas sintéticas que verifican que el sistema rechaza sin credenciales
