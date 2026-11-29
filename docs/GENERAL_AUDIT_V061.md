# Auditoría general v0.6.1 — ampliación del PR #2

Auditoría recibida sobre 08ac925, contrastada con fix/live-audit-v061. Cambios adicionales:

- CSV histórico: conserva cero goles, analiza comillas y campos con comas, valida fecha y equipos, IDs ASCII estables, corrige constructor con getter heredado y temporada de referencia. Cuotas históricas se guardan por bookmaker/fase en historical_odds, separadas de cuotas operativas; no hay vinculación entre IDs de proveedores.
- API-Football: pausa temporal tras errores de cuota, conserva un solo bookmaker con mercados completos por captura. Los colectores verifican presupuesto antes de cada consulta estadística; no es un contador global persistente y las llamadas internas/reintentos pueden sobrepasarlo.
- Cuotas prepartido: no se guardan capturas posteriores al inicio como cierres, no se mezclan grupos incompletos, duplicados, fuentes ni timestamps. DC deriva del 1X2 completo de la misma fuente. El CLV operativo se desactiva hasta disponer de cierre verificable, no se inventan cierres.
- Modelo: aplica pesos por torneo al pronosticar, filtra registros de entrenamiento posteriores al kickoff, conserva coherencia entre matriz de marcadores y probabilidades derivadas. La calibración independiente OU/BTTS no se aplica hasta tener calibración conjunta. Los campos antiguos ci95 describen dispersión (media ± desviación típica), no un IC95. Se ocultan intervalos legados en las vistas revisadas.
- Perfil de equipo: excluye partidos posteriores, ajenos y resultados inválidos; no transforma campos estadísticos ausentes en cero. Los snapshots LIVE no sobrescriben estadísticas finales. Liquidación de conteos exige ambos lados observados.
- Seguridad: protección de origen y host local, JSON en acciones, rate limit acotado, cabeceras defensivas, token requerido para iniciar con HOST no local. El token ya usaba timingSafeEqual antes de la auditoría; sigue siendo opcional para acciones locales. No es una plataforma multiusuario segura para Internet.
- Pruebas de regresión: CSV, preservación de cero, separación histórica, no-vig, capturas post-kickoff, dispersión, perfiles y pesos por torneo.

## Pendientes
No se verificó conectividad externa ni cuota real del usuario. Football-Data.co.uk solo es histórico y no reemplaza un feed LIVE. Wplay continúa deshabilitado. No hay CI95 predictivo calibrado, ni validación prospectiva con corpus LIVE; no se afirma rentabilidad. No se probó el navegador real ni migración sobre la base privada del usuario. La seguridad no es un pentest. El histórico de cuotas importadas aún no alimenta un backtest temporal independiente. No se reescribe historial Git ni se rotan secretos. El servidor sigue destinado al uso local. Las ramas NBA/NFL no se modifican.
