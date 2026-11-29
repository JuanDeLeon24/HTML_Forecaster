# Auditoría combinada LIVE — v0.6.1

Base: unificacion-v0.6, commit 08ac925. La rama anterior feature/live-intelligence correspondía a v0.4 y no se sobrescribe.

## Implementado
- Marcador parcial explícito; reloj por periodo del proveedor, no hora programada ni descanso fijo. Se bloquea el cálculo si el tiempo añadido o periodo no están confirmados.
- Poisson residual con cola adaptativa; ajustes simétricos experimentales de marcador, xG, tiros a puerta y expulsiones. Mercados 1X2, DC, OU dinámico, BTTS, TEAM_OU, corners, tarjetas y próximo gol (este último solo cálculo).
- Probabilidades DC calculadas como eventos superpuestos. No se normalizan cuotas DC como 1X2. La comparación de cuotas manuales usa probabilidad implícita BRUTA, sin presentar un no-vig ficticio.
- Solo se usa un forecast guardado antes del inicio registrado; no hay reconstrucción retrospectiva con parámetros actuales.
- Captura con verificación del estado antes y después de estadísticas, un vuelo por partido, caché corta por fecha y bloqueo al fallar. Identificadores del mismo proveedor; no hay failover de ID ajeno.
- Snapshots con reloj, marcador, datos e incidencias, forecast de referencia y versión del modelo; diagnóstico de delta entre capturas. Si una petición de incidencias falla no se borra el histórico por ese fallo.
- Cuotas exclusivamente autodeclaradas con fuente y confirmación temporal, vinculadas a la captura. Nunca se generan cuotas de mercado con 1/p ni se usan cuotas prepartido como live. No hay ejecución en casas de apuestas. Wplay deshabilitado hasta obtener un feed autorizado y documentado.
- Registro experimental con límites conservadores de 1 unidad virtual por partido y 5 por día/abiertas, sin duplicados ni selección opuesta simultánea, no Kelly operativo ni ranking de valor no calibrado. Registros antiguos sin procedencia quedan segregados.
- Liquidación por resultado final en servidor, no outcome/profit del cliente; cálculo de P&L virtual y protección contra doble liquidación. Corners solo si hay datos finales reglamentarios; tarjetas requieren contrato de conteo validado. No se liquida próximo gol sin secuencia oficial verificable. El ciclo settle procesa registros nuevos.
- UI con diálogo, campos separados por partido, caducidad, refresco configurable, sin solicitudes de lista simultáneas, sin interpolar nombres en onclick, historial paginado, errores inline. No muestra confianza falsa como probabilidad de acierto.
- Laboratorio observacional GET /live-lab: Brier multicategoría, log loss, acierto y bins de calibración por modelo y franja de 15 minutos, deduplicación por partido/franja. No es entrenamiento ni calibración fuera de muestra.
- Pruebas de regresión y CI con Node 22, npm test y build:standalone.

## Pendiente de evidencia externa y desarrollo
- Feed live autorizado, metadatos de cuota, identidad de bookmaker, mercados completos simultáneos, estado suspendido, marcas de tiempo de publicación y cobertura real. La hora local de recepción no prueba la frescura de origen.
- El tiempo añadido no se extrapola si no se conoce; falta un contrato de reloj completo y confirmación de VAR, lesiones y cambios tácticos. El modelo aún supone independencia de goles, utiliza ajustes heurísticos y no ofrece CI95.
- No existe corpus LIVE etiquetado suficiente para calibración por liga/mercado/minuto, walk-forward, aprendizaje adaptativo, validación de drift y registro completo de versiones promovidas. Se captura cuando se consulta LIVE, no existe servicio de adquisición continuo independiente. Las métricas actuales son provisionales; la muestra es de partidos consultados.
- Las cuotas autodeclaradas no permiten verificar CLV ni retirar margen de forma confiable; no se recomienda Kelly o exposición con dinero real.
- La liquidación de mercados ambiguos se bloquea; no se fabrican resultados.
- El informe externo contiene una afirmación incorrecta: con 3-0 el Over 3.5 no está cumplido; Over 2.5 sí. Football-Data.co.uk proporciona históricos, no se considera un feed live de cuotas.
- Se mantiene la API local con token opcional y rate limiting existentes; no exponer el servidor a Internet. El archivo de ejemplo tenía posibles credenciales en comentarios del historial: eliminadas de la nueva versión, deben revocarse/rotarse si eran reales. No se reescribe el historial Git.

## Ejecutar
```sh
git fetch origin
git switch --track origin/fix/live-audit-v061
npm ci
npm test
npm start
```
Abrir http://127.0.0.1:3000/live. Hacer copia de la base SQLite antes de actualizar. El código no modifica la base local del usuario hasta que lo ejecute.
