# Auditoría predictiva y control de capital
Base: unificacion-v0.6, commit 80fea037226f6a91771c780ec2ea58f9ce375625. Trabajo aislado, sin fusión automática.

## Hallazgos y cambios
- settledPredictions seleccionaba todas las versiones previas al inicio. Ahora elige una instantánea determinista: última emitida antes del kickoff, incluso si existe una versión posterior al kickoff. No se elige retrospectivamente según el resultado. Si la instantánea no está liquidada, no se sustituye por una anterior.
- Accuracy binaria (umbral 0.5) no es hit rate de los picks. El panel muestra tasa de aciertos de picks liquidados, con o sin cuota; excluye picks ambiguos e inválidos. La cobertura se refiere a los partidos con filas liquidadas válidas dentro de los filtros, no al universo programado.
- Intervalos bootstrap de métricas generales remuestrean por partido. IC Wilson de picks es orientativo, no corrige correlaciones entre jornadas/ligas. Los umbrales son descriptivos y no se seleccionan para producción mediante el mismo conjunto de evaluación.
- Comparación 1X2 de componentes vs ensamble en muestras pareadas; Brier y log loss además de hit rate. No promueve candidatos automáticamente.
- Aprendizaje de pesos: probabilidades completas, selección de modelos por conjunto de entrenamiento, rechazo cuando la muestra temporal verificable es insuficiente. Los cortes excluyen partidos simultáneos y resultados no observables antes del corte. Calibración y logística también usan cortes temporales estrictos. Las marcas de liquidación pueden ser tardías: el criterio es intencionalmente conservador.
- No se modifica la fórmula de ranking, ni los umbrales de recomendación, hasta contar con una evaluación independiente. No hay evidencia aquí de un aumento de aciertos ni de rentabilidad.

## Capital
Ruta /capital (servidor), #/capital (archivo único tras reconstruir).
Dos cuentas locales independientes: virtual inicial 10000 COP, real inicial 0. Ingresos/retiros manuales, importe y cuota introducidos por el usuario, escenarios de ganancia/pérdida/anulación, registros pendientes, liquidación irreversible en la interfaz, historial, resultado neto, exposición nominal, reserva fija, límite acumulado de pérdidas, curva y copia JSON. Sin recomendación automática de montos, cuotas, apuestas o recuperación de pérdidas. No hay operaciones financieras reales. La reserva y los límites no equivalen a una garantía; el modo virtual bloquea registros que los exceden, el real permite registrar hechos ya ocurridos con advertencia. Sin comisiones, impuestos, apuestas parcialmente liquidadas, sincronización entre dispositivos o múltiples monedas. El navegador puede borrar localStorage; exportar copia. El importe y retorno se redondean al peso colombiano.

## Validación
npm ci
npm test
npm run build:standalone

La rama conserva dist anterior hasta que se compile. El CI existente construye un artefacto HTML en cada PR; únicamente publica dist en unificacion-v0.6 tras validación de esa rama.

## Antes de afirmar mejora
1. Usar auditoría empírica independiente y datos con timestamp de disponibilidad, incluyendo resultados, estadísticas y cuotas autorizadas. No usar datos futuros.
2. Congelar versión de modelos, periodo y criterios antes de evaluar. Medir cobertura completa, hit rate, Brier, log loss, ECE, tamaños de muestra y dispersión por mercado, liga, línea y deporte. Comparar candidatos con el modelo actual en las mismas observaciones, reservar un periodo final intacto.
3. Verificar consistencia de probabilidades 1X2, dependencias de líneas y mercados, calidad del feed, cambios de identidad de partidos, disponibilidad de resultados. Auditoría de NBA/NFL y LIVE por separado.
4. No adoptar cambios de ranking, filtros de selección o parámetros especializados sin mejora robusta fuera de muestra, con intervalo por clusters y mínimo de cobertura predefinido. No presentar aciertos como ganancias.
5. Evaluar deriva y fallos por mercado y versión; revisar el ajuste de rho y el comparador de calibración por línea con un periodo independiente. Estos cambios quedan pendientes de evidencia.
