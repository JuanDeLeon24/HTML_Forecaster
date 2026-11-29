/* LIVE INTELLIGENCE: seguimiento de encuentros y probabilidades en juego. */
HF.pages.live = function(root) {
  var state = { matches: [], selected: null, detail: null, lastInput: null, analysis: null, timer: null, busy: false };
  var $ = function(id) { return root.querySelector('#' + id); };
  var esc = HF.esc;
  var fmt = function(v,d) { return v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d == null ? 2 : d); };
  var pct = function(v) { return v == null ? '—' : (Number(v) * 100).toFixed(1) + '%'; };
  var stat = function(s,k) { return s && s[k] != null ? s[k] : '—'; };

  root.innerHTML =
    '<section class="flex flex-wrap items-center gap-3"><div><h1 class="text-xl font-bold">LIVE INTELLIGENCE</h1><p class="text-sm muted">Análisis condicionado al marcador, minuto y rendimiento observado.</p></div><div class="ml-auto flex gap-2 items-center"><span id="live-state" class="badge">Sin conexión</span><button class="btn btn-ghost" id="live-refresh">Actualizar ahora</button></div></section>' +
    '<section class="grid grid-cols-1 lg:grid-cols-12 gap-4"><aside class="panel lg:col-span-4 space-y-3"><div class="panel-h"><h2>Partidos en curso</h2><span class="text-xs muted" id="live-count">0</span></div><div id="live-list" class="space-y-2"><div class="empty">Buscando partidos…</div></div><p class="text-xs muted">Fuente Sofascore mediante endpoint no oficial. La hora de actualización permite detectar datos atrasados.</p></aside>' +
    '<div class="lg:col-span-8 space-y-4"><section class="panel" id="live-match"><div class="empty">Selecciona un encuentro en curso.</div></section>' +
    '<section class="panel space-y-3"><div class="panel-h"><div><h2>Parámetros de análisis</h2><p class="text-xs muted">Las lambdas iniciales provienen del modelo prepartido o se introducen manualmente.</p></div></div>' +
    '<div class="grid grid-cols-2 md:grid-cols-4 gap-3">' +
    '<label class="text-xs muted">Minuto<input class="w-full mt-1" type="number" id="live-minute" min="0" max="120"></label>' +
    '<label class="text-xs muted">Goles local<input class="w-full mt-1" type="number" id="live-home-goals" min="0"></label>' +
    '<label class="text-xs muted">Goles visitante<input class="w-full mt-1" type="number" id="live-away-goals" min="0"></label>' +
    '<label class="text-xs muted">Periodo<select class="w-full mt-1" id="live-period"><option value="regular">Tiempo reglamentario</option><option value="halftime">Descanso (45′)</option></select></label>' +
    '<label class="text-xs muted">Lambda prepartido local<input class="w-full mt-1" type="number" id="live-lambda-home" min="0.01" max="5" step="0.01" placeholder="Ej. 1.45"></label>' +
    '<label class="text-xs muted">Lambda prepartido visitante<input class="w-full mt-1" type="number" id="live-lambda-away" min="0.01" max="5" step="0.01" placeholder="Ej. 1.10"></label>' +
    '<label class="text-xs muted">Media prepartido corners<input class="w-full mt-1" type="number" id="live-base-corners" min="0.1" max="30" step="0.1" placeholder="Automática si existe"></label>' +
    '<label class="text-xs muted">Media prepartido tarjetas<input class="w-full mt-1" type="number" id="live-base-cards" min="0.1" max="20" step="0.1" placeholder="Automática si existe"></label></div>' +
    '<div class="border-t pt-3" style="border-color:var(--border)"><div class="flex justify-between items-center"><b class="text-sm">Cuotas IN-PLAY verificadas (decimales)</b><span class="text-xs muted">No se copian automáticamente las cuotas de referencia del proveedor</span></div><div class="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-2">' +
    '<label class="text-xs muted">Local 1<input type="number" min="1.01" step="0.01" id="odd-1" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Empate X<input type="number" min="1.01" step="0.01" id="odd-X" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Visitante 2<input type="number" min="1.01" step="0.01" id="odd-2" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Over 2.5<input type="number" min="1.01" step="0.01" id="odd-over" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Under 2.5<input type="number" min="1.01" step="0.01" id="odd-under" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">BTTS Sí<input type="number" min="1.01" step="0.01" id="odd-btts" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">BTTS No<input type="number" min="1.01" step="0.01" id="odd-btts-no" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Próximo gol local<input type="number" min="1.01" step="0.01" id="odd-next-1" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Próximo gol visitante<input type="number" min="1.01" step="0.01" id="odd-next-2" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Sin más goles<input type="number" min="1.01" step="0.01" id="odd-next-X" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Doble oportunidad 1X<input type="number" min="1.01" step="0.01" id="odd-1X" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Doble oportunidad X2<input type="number" min="1.01" step="0.01" id="odd-X2" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Doble oportunidad 12<input type="number" min="1.01" step="0.01" id="odd-12" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Local +0.5 goles<input type="number" min="1.01" step="0.01" id="odd-team-home" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Visitante +0.5 goles<input type="number" min="1.01" step="0.01" id="odd-team-away" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Local −0.5 goles<input type="number" min="1.01" step="0.01" id="odd-team-home-under" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Visitante −0.5 goles<input type="number" min="1.01" step="0.01" id="odd-team-away-under" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Local +1.5 goles<input type="number" min="1.01" step="0.01" id="odd-team-home-15" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Visitante +1.5 goles<input type="number" min="1.01" step="0.01" id="odd-team-away-15" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Local −1.5 goles<input type="number" min="1.01" step="0.01" id="odd-team-home-under-15" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Visitante −1.5 goles<input type="number" min="1.01" step="0.01" id="odd-team-away-under-15" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Corners Over 8.5<input type="number" min="1.01" step="0.01" id="odd-corners" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Corners Under 8.5<input type="number" min="1.01" step="0.01" id="odd-corners-under" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Tarjetas Over 3.5<input type="number" min="1.01" step="0.01" id="odd-cards" class="w-full mt-1" placeholder="Cuota"></label>' +
    '<label class="text-xs muted">Tarjetas Under 3.5<input type="number" min="1.01" step="0.01" id="odd-cards-under" class="w-full mt-1" placeholder="Cuota"></label></div></div>' +
    '<div class="flex flex-wrap items-center gap-2"><button class="btn" id="live-analyze">Ejecutar análisis exhaustivo</button><span class="text-xs muted" id="live-freshness">Sin estadísticas cargadas</span></div></section>' +
    '<section class="panel space-y-3" id="live-output"><div class="empty">Carga un partido y ejecuta el análisis para ver probabilidades y condiciones de entrada.</div></section></div></section>' +
    '<section class="panel space-y-3"><div class="panel-h"><div><h2>Registro de seguimiento</h2><p class="text-xs muted">Entradas simuladas en unidades; no se envían apuestas reales.</p></div><button class="btn btn-ghost" id="entries-refresh">Actualizar</button></div><div id="live-entries"><div class="empty">Cargando registro…</div></div></section>' +
    '<p class="text-xs muted">Nota metodológica: Poisson residual condicionado al marcador y tiempo restante, ajustado limitadamente por xG, tiros a puerta, posesión y expulsiones. Versión inicial no calibrada con históricos live ni validada fuera de muestra. No hay ejecución automática.</p>';

  function renderMatchList() {
    $('live-count').textContent = state.matches.length + ' activos';
    $('live-list').innerHTML = state.matches.length ? state.matches.map(function(m) {
      return '<button class="w-full text-left p-3 rounded-lg border" data-match="' + esc(m.id) + '" style="border-color:' + (state.selected === m.id ? 'var(--accent)' : 'var(--border)') + ';background:' + (state.selected === m.id ? 'var(--panel-2)' : 'transparent') + '">' +
        '<div class="flex justify-between text-xs muted"><span>' + esc(m.tournament || 'Fútbol') + '</span><span>' + (m.minute == null ? 'En juego' : m.minute + '′' + (m.minuteEstimated ? '*' : '')) + '</span></div>' +
        '<div class="flex items-center justify-between mt-2 gap-2"><span class="font-semibold">' + esc(m.home) + '</span><b class="num text-lg">' + (m.homeGoals == null ? '–' : m.homeGoals) + ' : ' + (m.awayGoals == null ? '–' : m.awayGoals) + '</b><span class="font-semibold text-right">' + esc(m.away) + '</span></div>' +
        '<div class="text-xs muted mt-1">' + (m.hasPreMatchModel ? 'Modelo prepartido disponible' : 'Sin modelo prepartido') + '</div></button>';
    }).join('') : '<div class="empty">No se encontraron partidos en curso.</div>';
    $('live-list').querySelectorAll('[data-match]').forEach(function(b) { b.onclick = function() { selectMatch(b.dataset.match); }; });
  }

  function renderDetail() {
    var d = state.detail;
    if (!d) return;
    var m = d.match, s = d.stats || {};
    $('live-match').innerHTML =
      '<div class="flex justify-between items-center text-xs muted"><span>' + esc(m.tournament || 'Partido en vivo') + '</span><span>Datos: ' + HF.dateTime(d.fetchedAt) + (m.minuteEstimated ? ' · minuto aproximado' : '') + '</span></div>' +
      '<div class="grid grid-cols-3 items-center gap-2 py-4"><div class="text-center font-semibold text-base md:text-xl">' + esc(m.home) + '</div><div class="text-center"><div class="text-3xl md:text-4xl font-bold num">' + (m.homeGoals == null ? '–' : m.homeGoals) + ' <span class="muted">:</span> ' + (m.awayGoals == null ? '–' : m.awayGoals) + '</div><div class="text-sm muted mt-1">' + (m.minute == null ? 'En juego' : m.minute + '′') + ' ' + esc(m.statusDescription || '') + '</div></div><div class="text-center font-semibold text-base md:text-xl">' + esc(m.away) + '</div></div>' +
      '<div class="grid grid-cols-2 md:grid-cols-4 gap-2">' +
      [['xG',stat(s,'homeXg'),stat(s,'awayXg')],['Tiros a puerta',stat(s,'homeSot'),stat(s,'awaySot')],['Remates',stat(s,'homeShots'),stat(s,'awayShots')],['Corners',stat(s,'homeCorners'),stat(s,'awayCorners')],['Posesión',s.homePossession == null ? '—' : s.homePossession+'%',s.awayPossession == null ? '—' : s.awayPossession+'%'],['Amarillas',stat(s,'homeYellow'),stat(s,'awayYellow')],['Rojas',stat(s,'homeRed'),stat(s,'awayRed')],['Faltas',stat(s,'homeFouls'),stat(s,'awayFouls')]].map(function(r) {
        return '<div class="rounded-lg p-2 text-center" style="background:var(--panel-2)"><div class="text-xs muted">' + r[0] + '</div><div class="font-semibold num">' + r[1] + ' <span class="muted">–</span> ' + r[2] + '</div></div>';
      }).join('') + '</div>' +
      '<div class="mt-3"><b class="text-sm">Incidencias recientes</b><div class="text-xs muted mt-1">' +
      ((d.incidents || []).slice(-5).reverse().map(function(i) { return (i.minute == null ? '?' : i.minute) + '′ ' + (i.type === 'goal' ? 'Gol' : i.type === 'red_card' ? 'Roja' : i.type === 'yellow_card' ? 'Amarilla' : i.type) + ' · ' + (i.side === 'home' ? m.home : i.side === 'away' ? m.away : '') + ' ' + esc(i.player || ''); }).join('<br>') || 'Sin incidencias recibidas') + '</div></div>';
    if (m.minute != null && $('live-minute').dataset.manual !== 'true') $('live-minute').value = m.minute;
    if (m.homeGoals != null && $('live-home-goals').dataset.manual !== 'true') $('live-home-goals').value = m.homeGoals;
    if (m.awayGoals != null && $('live-away-goals').dataset.manual !== 'true') $('live-away-goals').value = m.awayGoals;
    if (d.baselineLambdas) {
      if (!$('live-lambda-home').value || $('live-lambda-home').dataset.auto === 'true') { $('live-lambda-home').value = d.baselineLambdas.home; $('live-lambda-home').dataset.auto = 'true'; }
      if (!$('live-lambda-away').value || $('live-lambda-away').dataset.auto === 'true') { $('live-lambda-away').value = d.baselineLambdas.away; $('live-lambda-away').dataset.auto = 'true'; }
    }
    if (d.baselineCounts) {
      if (d.baselineCounts.corners != null && (!$('live-base-corners').value || $('live-base-corners').dataset.auto === 'true')) { $('live-base-corners').value = d.baselineCounts.corners; $('live-base-corners').dataset.auto = 'true'; }
      if (d.baselineCounts.cards != null && (!$('live-base-cards').value || $('live-base-cards').dataset.auto === 'true')) { $('live-base-cards').value = d.baselineCounts.cards; $('live-base-cards').dataset.auto = 'true'; }
    }
    if (Array.isArray(d.liveOdds)) {
      var oddsMap = { '1X2|1|0':'odd-1', '1X2|X|0':'odd-X', '1X2|2|0':'odd-2', 'OU|over|2.5':'odd-over', 'OU|under|2.5':'odd-under', 'BTTS|yes|0':'odd-btts', 'BTTS|no|0':'odd-btts-no', 'NEXT_GOAL|1|0':'odd-next-1', 'NEXT_GOAL|2|0':'odd-next-2', 'NEXT_GOAL|X|0':'odd-next-X', 'DC|1X|0':'odd-1X', 'DC|X2|0':'odd-X2', 'DC|12|0':'odd-12', 'TEAM_OU|home|0.5':'odd-team-home', 'TEAM_OU|away|0.5':'odd-team-away', 'CORNERS|over|8.5':'odd-corners', 'CORNERS|under|8.5':'odd-corners-under', 'CARDS|over|3.5':'odd-cards', 'CARDS|under|3.5':'odd-cards-under' };
      d.liveOdds.forEach(function(o) { var id = oddsMap[o.market + '|' + o.selection + '|' + Number(o.line || 0)]; if (id && o.odds > 1 && !$(id).dataset.manual) { $(id).value = o.odds; $(id).dataset.oddsAt = String(d.oddsFetchedAt || d.fetchedAt); } });
    }
    $('live-freshness').textContent = 'Datos recibidos ' + HF.dateTime(d.fetchedAt) + (m.minuteEstimated ? ' · minuto aproximado' : ' · minuto del proveedor') + (d.liveOdds && d.liveOdds.length ? ' · ' + d.liveOdds.length + ' cuotas del proveedor: verifica que sean de mercado en vivo' : ' · sin cuotas del proveedor; introduce precios en vivo verificados');
  }

  async function fetchDetail() {
    if (!state.selected) return;
    state.detail = await HF.api('/live/matches/' + encodeURIComponent(state.selected));
    renderDetail();
  }
  async function loadMatches() {
    try {
      var data = await HF.api('/live/matches');
      state.matches = data.matches || [];
      $('live-state').textContent = 'Conectado · ' + HF.dateTime(data.updatedAt);
      $('live-state').className = 'badge q-A';
      renderMatchList();
      if (state.selected && state.matches.some(function(m) { return m.id === state.selected; })) {
        const recalculate = !!state.analysis;
        await fetchDetail();
        if (recalculate) await runAnalysis();
      }
      else if (state.matches.length) await selectMatch(state.matches[0].id);
      else { state.selected = null; state.detail = null; $('live-match').innerHTML = '<div class="empty">No hay partidos en curso.</div>'; }
    } catch (e) {
      $('live-state').textContent = 'Fuente no disponible';
      $('live-state').className = 'badge q-E';
      $('live-list').innerHTML = '<div class="empty">No se pudo conectar con la fuente LIVE: ' + esc(e.message) + '</div>';
    }
  }
  async function selectMatch(id) {
    state.selected = id; state.analysis = null;
    $('live-output').innerHTML = '<div class="empty">Partido seleccionado. Cargando estadísticas…</div>';
    renderMatchList();
    try { await fetchDetail(); } catch (e) { $('live-match').innerHTML = '<div class="empty">No se pudieron obtener estadísticas: ' + esc(e.message) + '</div>'; }
  }
  function oddsInput() {
    var list = [['1X2','1',0,'odd-1'],['1X2','X',0,'odd-X'],['1X2','2',0,'odd-2'],['OU','over',2.5,'odd-over'],['OU','under',2.5,'odd-under'],['BTTS','yes',0,'odd-btts'],['BTTS','no',0,'odd-btts-no'],['NEXT_GOAL','1',0,'odd-next-1'],['NEXT_GOAL','2',0,'odd-next-2'],['NEXT_GOAL','X',0,'odd-next-X'],['DC','1X',0,'odd-1X'],['DC','X2',0,'odd-X2'],['DC','12',0,'odd-12'],['TEAM_OU','home',0.5,'odd-team-home'],['TEAM_OU','away',0.5,'odd-team-away'],['TEAM_OU','home_under',0.5,'odd-team-home-under'],['TEAM_OU','away_under',0.5,'odd-team-away-under'],['TEAM_OU','home',1.5,'odd-team-home-15'],['TEAM_OU','away',1.5,'odd-team-away-15'],['TEAM_OU','home_under',1.5,'odd-team-home-under-15'],['TEAM_OU','away_under',1.5,'odd-team-away-under-15'],['CORNERS','over',8.5,'odd-corners'],['CORNERS','under',8.5,'odd-corners-under'],['CARDS','over',3.5,'odd-cards'],['CARDS','under',3.5,'odd-cards-under']];
    return list.map(function(x) { return { market:x[0], selection:x[1], line:x[2], odds:Number($(x[3]).value), observedAt:Number($(x[3]).dataset.oddsAt) || null }; }).filter(function(o) { return Number.isFinite(o.odds) && o.odds > 1; });
  }
  function buildInput() {
    if (!state.detail) throw new Error('Selecciona un partido y carga sus estadísticas.');
    var m = state.detail.match, lh = Number($('live-lambda-home').value), la = Number($('live-lambda-away').value);
    if (!Number.isFinite(lh) || !Number.isFinite(la) || lh <= 0 || la <= 0) throw new Error('No hay lambdas prepartido guardadas. Introduce una lambda para cada equipo.');
    return { matchId:state.selected, minute:Number($('live-minute').value), homeGoals:Number($('live-home-goals').value), awayGoals:Number($('live-away-goals').value),
      period:$('live-period').value, baselineLambdas:{home:lh,away:la}, baselineCounts:{corners:Number($('live-base-corners').value) || state.detail.baselineCounts?.corners || null,cards:Number($('live-base-cards').value) || state.detail.baselineCounts?.cards || null}, stats:state.detail.stats, incidents:state.detail.incidents,
      observedAt:state.detail.fetchedAt, minuteEstimated:m.minuteEstimated, odds:oddsInput() };
  }
  async function runAnalysis() {
    if (state.busy) return;
    state.busy = true; $('live-analyze').disabled = true;
    try {
      state.lastInput = buildInput();
      state.analysis = await HF.api('/live/analyze', {method:'POST',body:JSON.stringify(state.lastInput)});
      renderAnalysis();
    } catch (e) { $('live-output').innerHTML = '<div class="empty">No se pudo analizar: ' + esc(e.message) + '</div>'; }
    finally { state.busy = false; $('live-analyze').disabled = false; }
  }
  function renderAnalysis() {
    var a = state.analysis;
    if (!a || a.status !== 'ok') { $('live-output').innerHTML = '<div class="empty">' + esc((a && a.errors || ['No hay datos suficientes.']).join(' ')) + '</div>'; return; }
    var p = a.probabilities, q = a.quality, rows = a.entries || [];
    $('live-output').innerHTML =
      '<div class="panel-h"><div><h2>Resultado del modelo LIVE</h2><p class="text-xs muted">' + esc(a.model) + ' · No calibrado con históricos live</p></div><span class="badge q-' + q.grade + '">' + q.grade + ' · ' + q.score + '/100</span></div>' +
      '<div class="grid grid-cols-2 md:grid-cols-4 gap-2">' +
      [['Gana local',p['1X2']['1']],['Empate',p['1X2'].X],['Gana visitante',p['1X2']['2']],['Over 2.5 final',p.OU['2.5'].over]].map(function(x) { return '<div class="kpi"><div class="l">' + x[0] + '</div><div class="v num">' + pct(x[1]) + '</div></div>'; }).join('') + '</div>' +
      '<div class="grid grid-cols-2 md:grid-cols-3 gap-2">' +
      [['BTTS sí',p.BTTS.yes],['Local +0.5 goles',p.TEAM_OU.home['0.5'].over],['Visitante +0.5 goles',p.TEAM_OU.away['0.5'].over],['Local +1.5 goles',p.TEAM_OU.home['1.5'].over],['Visitante +1.5 goles',p.TEAM_OU.away['1.5'].over],['Próximo gol local',p.NEXT_GOAL['1']],['Próximo gol visitante',p.NEXT_GOAL['2']],['Sin más goles',p.NEXT_GOAL.X]].map(function(x) { return '<div class="rounded-lg p-3" style="background:var(--panel-2)"><div class="text-xs muted">' + x[0] + '</div><b class="text-lg num">' + pct(x[1]) + '</b></div>'; }).join('') + '</div>' +
      '<div><b class="text-sm">Goles esperados restantes</b><div class="text-sm num mt-1">' + fmt(a.remainingLambdas.home) + ' local · ' + fmt(a.remainingLambdas.away) + ' visitante</div></div>' +
      '<div class="grid grid-cols-2 gap-2">' +
      '<div class="rounded-lg p-3" style="background:var(--panel-2)"><div class="text-xs muted">Corners proyectados al final</div><b class="text-lg num">' + (a.countProjections.corners ? fmt(a.countProjections.corners.projectedFinal,1) : 'Sin base') + '</b><div class="text-xs muted">Over 8.5: ' + (p.CORNERS ? pct(p.CORNERS['8.5'].over) : '—') + '</div></div>' +
      '<div class="rounded-lg p-3" style="background:var(--panel-2)"><div class="text-xs muted">Tarjetas proyectadas al final</div><b class="text-lg num">' + (a.countProjections.cards ? fmt(a.countProjections.cards.projectedFinal,1) : 'Sin base') + '</b><div class="text-xs muted">Over 3.5: ' + (p.CARDS ? pct(p.CARDS['3.5'].over) : '—') + '</div></div></div>' +
      '<div><b class="text-sm">Marcadores finales más probables</b><div class="text-xs muted mt-1">' + a.topScorelines.map(function(s) { return '<span class="inline-block rounded p-2 mr-1 mb-1" style="background:var(--panel-2)"><b class="num">' + s.home + '-' + s.away + '</b> ' + pct(s.probability) + '</span>'; }).join('') + '</div></div>' +
      '<div><b class="text-sm">Factores del modelo</b><div class="text-xs muted mt-1">' +
      (a.factors.length ? a.factors.map(function(f) { return '<div class="flex justify-between gap-2 py-1"><span>' + esc(f.label) + ' · ' + esc(f.evidence) + '</span><b class="num">' + (f.impact >= 0 ? '+' : '') + fmt(f.impact,3) + '</b></div>'; }).join('') : 'Sin indicadores para ajustar la proporción prepartido.') + '</div></div>' +
      '<div><b class="text-sm">Evaluación de posibles entradas con tus cuotas</b><div class="scroll-x mt-2"><table class="t"><thead><tr><th>Mercado</th><th>Prob.</th><th>Cuota</th><th>Edge</th><th>EV</th><th>Decisión</th><th></th></tr></thead><tbody>' +
      (rows.length ? rows.map(function(e,i) { return '<tr><td>' + esc(e.market) + ' · ' + esc(e.selection) + ' ' + (e.line || '') + '</td><td class="num">' + pct(e.probability) + '</td><td class="num">' + fmt(e.odds) + '</td><td class="num">' + pct(e.edge) + '</td><td class="num">' + pct(e.expectedValue) + '</td><td><span class="badge ' + (e.status === 'CANDIDATE' ? 'q-A' : 'q-E') + '">' + (e.status === 'CANDIDATE' ? 'Candidata' : 'No entrar') + '</span><div class="text-xs muted">' + esc(e.reasons.join(' ')) + '</div></td><td>' + (e.status === 'CANDIDATE' ? '<button class="btn btn-ghost" data-track="' + i + '">Registrar</button>' : '—') + '</td></tr>'; }).join('') : '<tr><td colspan="7" class="empty">Sin cuotas válidas; no se calcula valor esperado.</td></tr>') +
      '</tbody></table></div></div>' +
      (a.noEntryReasons.length ? '<div class="text-sm p-3 rounded-lg" style="background:var(--panel-2)"><b>Filtros y advertencias</b><ul class="list-disc ml-5 mt-1">' + a.noEntryReasons.map(function(x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' : '') +
      '<p class="text-xs muted">' + esc(a.disclaimer) + ' · Antigüedad fuente: ' + q.ageSeconds + 's · ' + q.statCount + ' campos numéricos.</p>';
    $('live-output').querySelectorAll('[data-track]').forEach(function(b) { b.onclick = function() { recordEntry(rows[Number(b.dataset.track)]); }; });
  }
  async function recordEntry(candidate) {
    var stake = Number(prompt('Unidades virtuales a registrar (máximo 10):','0.25'));
    if (!Number.isFinite(stake) || stake <= 0 || stake > 10) return;
    try {
      var r = await HF.api('/live/entries',{method:'POST',body:JSON.stringify({matchId:state.selected,stakeUnits:stake,market:candidate.market,selection:candidate.selection,line:candidate.line,input:state.lastInput})});
      alert(r.note); await loadEntries();
    } catch(e) { alert('No se pudo registrar: ' + e.message); }
  }
  async function loadEntries() {
    try {
      var data = await HF.api('/live/entries'), rows = data.entries || [];
      $('live-entries').innerHTML = rows.length ? '<div class="scroll-x"><table class="t"><thead><tr><th>Fecha</th><th>Partido</th><th>Minuto / marcador</th><th>Mercado</th><th>Cuota</th><th>Prob.</th><th>Stake</th><th>Estado / P&L</th><th>Liquidar papel</th></tr></thead><tbody>' +
        rows.map(function(e) { return '<tr><td class="num">' + HF.dateTime(e.created_at) + '</td><td>' + esc(e.home_name) + ' vs ' + esc(e.away_name) + '</td><td class="num">' + e.minute + '′ · ' + e.home_goals + '-' + e.away_goals + '</td><td>' + esc(e.market) + ' ' + esc(e.selection) + ' ' + (e.line || '') + '</td><td class="num">' + fmt(e.odds) + '</td><td class="num">' + pct(e.probability) + '</td><td class="num">' + fmt(e.stake_units) + ' u</td><td>' + esc(e.state) + ' ' + (e.profit_units == null ? '' : '<b class="num">' + fmt(e.profit_units) + ' u</b>') + '</td><td>' + (e.state === 'open' ? '<button class="btn btn-ghost" data-settle="' + e.id + '" data-result="won">Ganada</button> <button class="btn btn-ghost" data-settle="' + e.id + '" data-result="lost">Perdida</button> <button class="btn btn-ghost" data-settle="' + e.id + '" data-result="void">Nula</button>' : '—') + '</td></tr>'; }).join('') +
        '</tbody></table></div>' : '<div class="empty">Todavía no has registrado seguimientos en modo papel.</div>';
      $('live-entries').querySelectorAll('[data-settle]').forEach(function(b) { b.onclick = async function() {
        try { await HF.api('/live/entries/' + b.dataset.settle + '/settle',{method:'POST',body:JSON.stringify({result:b.dataset.result})}); await loadEntries(); }
        catch(e) { alert(e.message); }
      }; });
    } catch(e) { $('live-entries').innerHTML = '<div class="empty">Error al leer el registro: ' + esc(e.message) + '</div>'; }
  }
  ['live-minute','live-home-goals','live-away-goals','live-lambda-home','live-lambda-away'].forEach(function(id) {
    $(id).addEventListener('input',function() { $(id).dataset.manual = 'true'; if(id.indexOf('lambda') >= 0) $(id).dataset.auto = 'false'; if(id.indexOf('odd-') === 0) $(id).dataset.oddsAt = String(Math.floor(Date.now() / 1000)); });
  });
  $('live-analyze').onclick = runAnalysis;
  $('live-refresh').onclick = loadMatches;
  $('entries-refresh').onclick = loadEntries;
  state.timer = setInterval(function() { if (!state.busy) loadMatches(); },30000);
  HF.onUnmount = function() { clearInterval(state.timer); };
  loadEntries(); loadMatches();
};
