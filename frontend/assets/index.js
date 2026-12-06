/* Dashboard principal: partidos del día + rankings Top 10 + recolección. */
HF.pages.index = (root) => {
const $ = (id) => document.getElementById(id);
const state = { date: HF.param('date') || HF.today(), matches: [], rankings: null, tab: 'confidence', suggestion: null, coverageMode:'all', minProbability:65, showExcluded:false };
root.innerHTML = `
  <section class="flex flex-wrap items-end gap-3">
    <div>
      <h1 class="text-xl font-bold">Partidos del día</h1>
      <p class="text-sm muted">Probabilidades basadas en datos históricos reales. Cada cifra muestra su calidad de dato.</p>
    </div>
    <div class="ml-auto flex flex-wrap items-center gap-2">
      <button class="btn btn-ghost" id="prev" aria-label="Día anterior">‹</button>
      <input type="date" id="date">
      <button class="btn btn-ghost" id="next" aria-label="Día siguiente">›</button>
      <select id="coverage-mode" aria-label="Cobertura de jornada"><option value="all">Toda la jornada</option><option value="selected">Torneos seleccionados</option></select>
      ${HF.standalone
    ? `<button class="btn btn-ghost" id="collect" title="Conexión directa: Sofascore suele rechazarla (HTTP 403)">Conexión directa</button>
      <label class="btn" style="cursor:pointer" title="Importar el archivo descargado con el recolector desde sofascore.com">Importar datos (.json)<input type="file" id="import-json" accept=".json,application/json" class="hidden"></label>`
    : '<button class="btn" id="collect">Recolectar y pronosticar</button>'}
      <button class="btn btn-ghost" id="settle-date" title="Actualizar marcador, estado y resultados de los pronósticos guardados">Actualizar resultados</button>
      ${HF.standalone?'<label class="btn btn-ghost" style="cursor:pointer">Importar resultados (.json)<input type="file" id="import-results" accept=".json,application/json" class="hidden"></label>':''}
      <button class="btn btn-ghost" id="notify" title="Abre WhatsApp Web con el Top 10 y las apuestas de valor ya escritos">Enviar por WhatsApp</button>
      <button class="btn btn-ghost" id="notify-cfg" title="Cambiar el número de destino" aria-label="Cambiar número de WhatsApp">⚙</button>
    </div>
  </section>
  ${HF.standalone ? `<div class="panel panel-b text-sm" id="howto">
    <b>Cómo cargar datos:</b> 1) En <a href="${HF.link('settings')}">Datos y ajustes</a> arrastra el botón «⚽ HF Recolector» a la barra de marcadores (una sola vez).
    2) Abre <a href="https://www.sofascore.com" target="_blank" rel="noopener">www.sofascore.com</a> y pulsa ese marcador; descargará <code>sofascore_AAAA-MM-DD.json</code>.
    3) Vuelve aquí y pulsa <b>«Importar datos (.json)»</b>.</div>` : ''}
  <div id="bootstrap-banner"></div>
  <div id="date-hint"></div>
  <div id="coverage" class="panel panel-b text-sm"></div>
  <div id="job" class="hidden panel panel-b space-y-2"><div class="text-sm" id="job-label"></div><div class="progress"><div id="job-bar" style="width:0"></div></div></div>
  <section class="grid grid-cols-2 md:grid-cols-4 gap-3" id="kpis"></section>
  <section class="panel">
    <div class="panel-h"><h2>Rankings y opciones</h2><div class="tabs" id="rank-tabs"></div></div>
    <div class="panel-b flex flex-wrap gap-2 items-center"><label>Probabilidad mínima (opciones): <input type="number" id="min-prob" min="0" max="100" value="65" class="w-20"> %</label><span class="text-xs muted">Estimaciones individuales. Varias opciones del mismo encuentro pueden ser interrelacionadas: no representan una múltiple compatible.</span></div>
    <div class="panel-b flex flex-wrap gap-2 items-center"><span class="text-xs muted" id="kickoff-zone"></span><button class="btn btn-ghost" id="export-analysis">Exportar informe de pronósticos (.txt)</button></div>
    <div class="scroll-x" id="rank-body"></div>
  </section>
  <section class="panel">
    <div class="panel-h"><h2>Todos los partidos</h2>
      <div class="flex gap-2 items-center"><input id="filter" placeholder="Filtrar equipo o liga" class="w-48"><label class="text-xs muted flex items-center gap-1"><input type="checkbox" id="only-fc"> solo con pronóstico</label></div>
    </div>
    <div class="scroll-x" id="matches"></div>
  </section>
  <p class="text-xs muted">Las probabilidades son estimaciones estadísticas, no certezas. Confianza 0–100 (A+ ≥ 90, A ≥ 80, B ≥ 70, C ≥ 60, D): calidad del dato, acuerdo entre modelos, calibración y precisión del mercado y consistencia de los equipos. El ranking ordena por probabilidad × (0.5 + 0.5 × confianza/100).</p>`;

const TABS = [
  ['confidence', 'Top confianza'], ['opportunities','Todas las opciones'], ['value', 'Mejor valor (EV)'], ['combinations', 'Escenarios conjuntos'],
  ['btts', 'BTTS'], ['over', 'Over 2.5'], ['under', 'Under 2.5'], ['corners', 'Corners +8.5'], ['cards', 'Tarjetas +3.5'],
];

function setDate(d) {
  state.date = d;
  $('date').value = d;
  HF.setQuery({ date: d });
  load();
}
function shift(days) {
  const d = new Date(`${state.date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days);
  setDate(d.toISOString().slice(0, 10));
}

async function load() {
  $('matches').innerHTML = '<div class="empty">Cargando…</div>';
  try {
    const [m, r, perf, health] = await Promise.all([HF.api(`/matches?date=${state.date}`), HF.api(`/rankings?date=${state.date}`), HF.api('/performance').catch(() => null), HF.api('/health').catch(() => null)]);
    if(m.date!==state.date)return;
    if(m.timezone)HF.tz=m.timezone;
    $('kickoff-zone').textContent='Fecha y hora de inicio · '+HF.kickoffZone();
    state.matches = m.matches; state.coverage=m.coverage; state.rankings = r; state.perf = perf; state.suggestion = m.nearest || null;
    renderBootstrap(health); renderDateHint();renderCoverage();
    renderKpis(); renderTabs(); renderRanking(); renderMatches();
  } catch (e) {
    $('matches').innerHTML = `<div class="empty">Error: ${HF.esc(e.message)}</div>`;
  }
}

function renderBootstrap(h) {
  const el = $('bootstrap-banner');
  if (!h || HF.standalone) { el.innerHTML = ''; return; }
  el.innerHTML = h.needsBootstrap ? `<div class="warn-box flex flex-wrap items-center gap-3"><div><b>Histórico insuficiente:</b> la base tiene ${h.counts.finished} partidos terminados.
    Con pocos partidos por equipo las probabilidades son poco fiables. Carga las temporadas completas de tus competiciones (una sola vez, unos minutos).</div>
    <button class="btn" id="bootstrap">Cargar histórico completo</button></div>` : '';
  const b = $('bootstrap');
  if (b) b.onclick = () => runJob('/bootstrap', 'Cargando histórico', (res) => `Histórico cargado: ${res.saved} partidos guardados de ${res.matches} (${res.seasons} temporadas, ${res.errors.length} errores). Ahora pulsa «Recolectar y pronosticar».`);
}

/** Si el día elegido no tiene partidos, ofrece el día más cercano que sí tiene. */
function renderDateHint() {
  const el = $('date-hint');
  const s = state.suggestion;
  if (!s || state.matches.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="warn-box flex flex-wrap items-center gap-3">
    <div>No hay partidos guardados el <b>${HF.dateLabel(state.date)}</b>. El día más cercano con datos es el <b>${HF.dateLabel(s.date)}</b> (${s.count} partido${s.count === 1 ? '' : 's'}).</div>
    <button class="btn" id="go-suggested">Ver ${HF.dateLabel(s.date)}</button></div>`;
  $('go-suggested').onclick = () => setDate(s.date);
}

async function runJob(path, labelText, done) {
  $('job').classList.remove('hidden');
  $('job-label').textContent = `${labelText}…`;
  try {
    const { job } = await HF.api(path, { method: 'POST', body: JSON.stringify({ date: state.date }) });
    for (;;) {
      await new Promise((res) => setTimeout(res, 1500));
      const j = await HF.api(`/jobs/${job.id}`);
      if (j.progress) {
        $('job-label').textContent = `${labelText} ${j.progress.done ?? ''}/${j.progress.total ?? ''}: ${j.progress.label}`;
        if (j.progress.total) $('job-bar').style.width = `${(j.progress.done / j.progress.total) * 100}%`;
      }
      if (j.status === 'done') { $('job-label').textContent = done(j.result); break; }
      if (j.status === 'error') { $('job-label').textContent = `Error: ${j.error}`; break; }
    }
  } catch (e) { $('job-label').textContent = `Error: ${e.message}`; }
  HF.refreshHealth();
  load();
}

function renderCoverage(){
 const c=state.coverage?.coverage;
 const matches=state.matches,ok=matches.filter(m=>m.forecast?.status==='ok').length;
 const insufficient=matches.filter(m=>m.forecast?.status==='insufficient').length;
 const started=matches.filter(m=>m.status!=='notstarted').length;
 $('coverage').textContent=(c?'Fuente: '+c.received+' detectados · '+c.competitions+' torneos · '+c.rejected+' rechazados · '+c.selected+' seleccionados para enriquecer. ':'Sin diagnóstico de recolección para esta fecha. ')+matches.length+' guardados · '+ok+' pronosticados · '+insufficient+' insuficientes · '+started+' no programados. '+(state.coverage?.budgetReached?'Presupuesto agotado: vuelve a recolectar para completar datos. ':'')+(c?.blockedBySource?'Otra fuente ya ocupaba la fecha; no se mezclaron identificadores. ':'')+(c?.excludedByCompetition?'Sin enriquecimiento por filtro: '+c.excludedByCompetition+'. ':'')+'Cobertura limitada a la fuente disponible.';
}
function visibleOptions(m){
 return (m.forecast?.opportunities||[]).filter(o=>o.probability>=state.minProbability/100);
}
function renderKpis() {
  const fc = state.matches.filter((m) => m.forecast?.status === 'ok');
  const ins = state.matches.filter((m) => m.forecast?.status === 'insufficient').length;
  const avgQ = fc.length ? Math.round(fc.reduce((s, m) => s + m.forecast.quality.score, 0) / fc.length) : null;
  const kp = [
    ['Partidos', state.matches.length, 'en la base para esta fecha'],
    ['Pronosticados', fc.length, `${ins} con muestra insuficiente`],
    ['Calidad media', avgQ ?? '—', 'sobre 100'],
    ['Con cuotas', state.rankings?.meta?.withOdds ?? 0, 'permiten calcular valor esperado'],
  ];
  const o = state.perf?.overall;
  const pk = state.perf?.roi;
  const pa = state.perf?.pickAudit;
  const top = pa?.topOverall;
  kp.push(
    ['Brier histórico', o?.n ? HF.n(o.brier, 3) : '—', o?.n ? `${o.n} predicciones liquidadas` : 'aún sin resultados'],
    ['Calibración (ECE)', o?.n ? HF.pct(o.ece, 1) : '—', 'error medio entre prob. y frecuencia'],
    ['Acierto picks', pa?.n ? HF.pct(pa.hitRate, 1) : '—', pa?.n ? `${pa.wins}/${pa.n} · IC95 ${HF.pct(pa.interval?.low, 1)}–${HF.pct(pa.interval?.high, 1)}` : ''],
    ['Top 10 reconstruido', top?.n ? HF.pct(top.hitRate, 1) : '—', top?.selected ? `${top.n}/${top.selected} liquidados · sin filtro histórico` : 'sin muestra'],
    ['Yield picks', pk?.bets ? HF.pct(pk.yield, 1) : '—', pk?.bets ? `${pk.bets} con cuota` : 'sin cuotas liquidadas'],
  );
  $('kpis').innerHTML = kp.map(([l, v, s]) => `<div class="panel kpi"><div class="l">${l}</div><div class="v num">${v}</div><div class="text-xs muted">${s}</div></div>`).join('');
}

function renderTabs() {
  $('rank-tabs').innerHTML = TABS.map(([k, l]) => `<button data-k="${k}" class="${state.tab === k ? 'active' : ''}">${l}</button>`).join('');
  $('rank-tabs').querySelectorAll('button').forEach((b) => { b.onclick = () => { state.tab = b.dataset.k; renderTabs(); renderRanking(); }; });
}

const resultLabel=s=>({won:'Acertado',lost:'Fallado',void:'Anulado',pending:'Pendiente',unrecorded:'Sin registro'})[s]||'—';
const matchStatus=s=>({finished:'Finalizado',inprogress:'En vivo',notstarted:'Programado',postponed:'Aplazado',canceled:'Cancelado',unknown:'Desconocido'})[s]||'Desconocido';
const resultBadge=s=>`<span class="${s==='won'?'ok':s==='lost'?'ko':'muted'}">${resultLabel(s)}</span>`;
function renderRanking() {
  if(state.tab==='opportunities'){
    const rows=state.matches.filter(m=>m.forecast?.status==='ok').flatMap(m=>visibleOptions(m).map(o=>({...o,matchId:m.id,match:m.home+' vs '+m.away,tournament:m.tournament,status:m.status,startTime:m.startTime}))).sort((a,b)=>b.probability-a.probability);
    const counts=new Map();for(const o of rows)counts.set(o.matchId,(counts.get(o.matchId)||0)+1);
    HF.table($('rank-body'),{columns:['Fecha y hora','Partido','Mercado','Prob.','Confianza','Cuota registrada','Estado','Resultado'],sortCol:3,rows:rows.map(o=>({text:[HF.dateTime(o.startTime),o.match,o.tournament,o.label,o.status].join(' '),sort:[o.startTime,o.match,o.label,o.probability,o.confidenceScore??-1,o.odds??-1,o.status,resultLabel(o.result)],cells:[HF.esc(HF.dateTime(o.startTime)),`<a href="${HF.link('analysis',{id:o.matchId})}">${HF.esc(o.match)}</a><div class="text-xs muted">${HF.esc(o.tournament||'')}</div>${counts.get(o.matchId)>1?'<div class="text-xs muted">'+counts.get(o.matchId)+' opciones del mismo encuentro · dependencia posible</div>':''}`,HF.esc(o.label),HF.pct(o.probability,1),o.confidenceScore==null?'—':String(o.confidenceScore),o.odds==null?'—':HF.n(o.odds),HF.esc(matchStatus(o.status)),resultBadge(o.result)]}))});
    return;
  }
  let list = state.rankings?.[state.tab] || [];
  let banner = '';
  if (state.tab === 'confidence') {
    const all = list;
    const reliable = state.rankings?.confidenceReliable;
    const excluded = state.rankings?.confidenceExcluded || [];
    if (Array.isArray(reliable)) list = state.showExcluded ? all : reliable;
    banner = `<div class="panel-b flex flex-wrap items-center gap-2 text-xs muted">
      <span>${state.showExcluded ? 'Vista sin filtro: incluye picks con señales de riesgo.' : 'Vista filtrada: picks sin ciertas alertas heurísticas (filtro no validado).'}${excluded.length ? ` ${excluded.length} excluido${excluded.length === 1 ? '' : 's'} del Top.` : ''}</span>
      <button class="btn btn-ghost" id="toggle-excluded">${state.showExcluded ? 'Aplicar filtro de fiabilidad' : 'Ver también los excluidos'}</button>
      <span>El filtro no cambia la probabilidad ni demuestra mayor acierto.</span><span id="snapshot-state" class="muted"></span><button class="btn btn-ghost" id="snapshot-export">Exportar capturas</button></div>`;
  }
  const attachToggle = () => {
    const b = $('toggle-excluded');
    if (b) b.onclick = () => { state.showExcluded = !state.showExcluded; renderRanking(); };
    const e=$('snapshot-export');if(e)e.onclick=async()=>{try{const r=await HF.api(`/rankings/snapshots?date=${state.date}`);const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(r.items,null,2)],{type:'application/json'}));a.download='top-confianza-'+state.date+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);}catch(err){const el=$('snapshot-state');if(el)el.textContent=err.message;}};
    if(state.tab==='confidence'&&list.length&&state.date===HF.today()){
      const el=$('snapshot-state');const body={date:state.date,mode:state.showExcluded?'unfiltered':'filtered',rows:list.map(r=>({matchId:r.matchId,forecastId:r.forecastId,market:r.market,selection:r.selection,line:r.line,probability:r.probability}))};
      if(el)el.textContent='Registrando vista…';
      HF.api('/rankings/snapshot',{method:'POST',body:JSON.stringify(body)}).then(r=>{if(el?.isConnected)el.textContent=r.saved?'Vista registrada #'+r.id:r.error||r.reason||'Sin captura';}).catch(err=>{if(el?.isConnected)el.textContent='No se registró: '+err.message;});
    }
  };
  if (!list.length) {
    const msg = state.tab === 'value' ? 'No hay cuotas registradas con valor esperado positivo para esta fecha.'
      : state.tab === 'confidence' ? 'Ningún pick de esta fecha supera el filtro de fiabilidad. Usa «Ver también los excluidos» para revisar los descartes.'
      : `Sin pronósticos para esta fecha. Pulsa “Recolectar y pronosticar”${HF.standalone ? ' o importa los datos descargados desde sofascore.com (ver «Datos y ajustes»)' : ''}.`;
    $('rank-body').innerHTML = banner + `<div class="empty">${msg}</div>`;
    attachToggle();
    return;
  }
  const extraH = state.tab === 'value' ? '<th>Cuota</th><th>Edge</th><th>EV</th><th>Stake</th>' : state.tab === 'combinations' ? '<th>Tipo de estimación</th><th>Compatibilidad</th>' : '';
  $('rank-body').innerHTML = banner + `<table class="t"><thead><tr><th>#</th><th>Fecha y hora</th><th>Partido</th><th>Selección</th><th>Prob.</th>${state.tab === 'confidence' ? '<th>Original → calibrada</th><th>Acierto histórico del mercado</th>' : ''}<th>Confianza</th>${extraH}<th>Dato</th></tr></thead><tbody>${list.map((r, i) => `
    <tr><td class="num muted">${i + 1}</td><td class="num">${HF.esc(HF.dateTime(state.matches.find(m=>m.id===r.matchId)?.startTime??r.startTime))}</td>
      <td><a href="${HF.link('analysis', { id: r.matchId })}">${HF.esc(r.match)}</a><div class="text-xs muted">${HF.esc(r.tournament || '')}</div></td>
      <td>${HF.esc(r.label)}${r.assumptions?.length ? `<div class="text-xs muted">${HF.esc(r.assumptions.join(' '))}</div>` : ''}${r.riskFlags?.length ? `<div class="text-xs" style="color:var(--warn)">${r.riskFlags.map((x) => HF.esc(x)).join(' · ')}</div>` : ''}${r.reliable === false ? '<div class="text-xs ko">Excluido del Top fiable</div>' : ''}</td>
      <td class="num" style="min-width:90px">${HF.pct(r.probability, 1)}${HF.pbar(r.probability)}</td>
      ${state.tab === 'confidence' ? `<td>${Number.isFinite(r.originalProbability) ? HF.pct(r.originalProbability,2)+' → '+HF.pct(r.probability,2) : 'Sin calibración validada registrada'}</td><td>${r.marketRecord?.n ? HF.pct(r.marketRecord.wins/r.marketRecord.n,1)+' ('+r.marketRecord.wins+'/'+r.marketRecord.n+' picks previos)' : 'Sin picks previos liquidados'}</td>` : ''}
      <td>${r.confidenceGrade ? HF.cBadge(r.confidenceGrade, r.confidenceScore) : HF.pct(r.confidence, 1)}</td>
      ${state.tab === 'value' ? `<td class="num">${HF.n(r.odds)}</td><td class="num ok">${r.edge !== null && r.edge !== undefined ? '+' + HF.pct(r.edge, 1) : '—'}</td><td class="num ok">+${HF.pct(r.ev, 1)}</td><td class="num">${r.stake !== null && r.stake !== undefined ? HF.n(r.stake) : HF.pct(r.kellyQuarter, 1)}</td>` : ''}
      ${state.tab === 'combinations' ? `<td>${r.probabilityKind==='independence_scenario'?'Independencia no validada':'Matriz / familia'}</td><td class="text-xs muted">Mismo encuentro · no verificada</td>` : ''}
      <td>${HF.qBadge(r.quality, r.qualityScore)}</td></tr>`).join('')}</tbody></table>`;
  attachToggle();
}

function renderMatches() {
  const q = $('filter').value.trim().toLowerCase();
  const only = $('only-fc').checked;
  const rows = state.matches.filter((m) => (!q || `${m.home} ${m.away} ${m.tournament}`.toLowerCase().includes(q)) && (!only || m.forecast?.status === 'ok'));
  if (!rows.length) {
    $('matches').innerHTML = `<div class="empty">${state.matches.length ? 'Ningún partido coincide con el filtro.' : 'No hay partidos guardados para esta fecha. Pulsa “Recolectar y pronosticar” para descargarlos.'}</div>`;
    return;
  }
  $('matches').innerHTML = `<table class="t"><thead><tr><th>Fecha y hora</th><th>Partido</th><th>1 · X · 2</th><th>λ goles</th><th>O2.5</th><th>BTTS</th><th>Opciones por partido</th><th>Confianza</th></tr></thead><tbody>${rows.map((m) => {
    const f = m.forecast;
    const score = Number.isInteger(m.homeGoals)&&Number.isInteger(m.awayGoals) ? `<span class="font-semibold num">${m.homeGoals}-${m.awayGoals}</span>` : '';
    let cells;
    if (!f) cells = '<td colspan="5" class="muted text-xs">Sin pronóstico (partido ya iniciado o datos no recolectados)</td><td></td>';
    else if (f.status !== 'ok') cells = `<td colspan="5" class="text-xs" style="color:var(--warn)">${HF.esc(f.reason)}</td><td>${HF.qBadge(f.quality.grade, f.quality.score)}</td>`;
    else cells = `<td>${HF.bar3(f.p1X2)}<div class="text-xs muted num mt-1">${HF.pct(f.p1X2[1])} · ${HF.pct(f.p1X2.X)} · ${HF.pct(f.p1X2[2])}</div></td>
      <td class="num text-xs">${HF.n(f.lambdas.home)} – ${HF.n(f.lambdas.away)}</td>
      <td class="num">${HF.pct(f.over25)}</td><td class="num">${HF.pct(f.btts)}</td>
      <td class="text-xs">${f.pick ? `<div><b>Principal:</b> ${HF.esc(f.pick.label)} <b class="num">${HF.pct(f.pick.probability)}</b> · ${resultBadge(f.pickResult)}</div>` : '—'}<details><summary>${visibleOptions(m).length} opciones ≥ ${state.minProbability}%</summary><div class="text-xs muted">Opciones del mismo encuentro: pueden ser dependientes o excluyentes.</div>${visibleOptions(m).map(o=>`<div>${HF.esc(o.label)} · <b>${HF.pct(o.probability,1)}</b>${o.odds==null?' · sin cuota':' · cuota '+HF.n(o.odds)} · ${resultBadge(o.result)}</div>`).join('')||'No hay opciones en el filtro.'}</details></td>
      <td>${f.confidence ? HF.cBadge(f.confidence.grade, f.confidence.score) : HF.qBadge(f.quality.grade, f.quality.score)}</td>`;
    return `<tr><td class="num">${HF.esc(HF.dateTime(m.startTime))}<div class="text-xs muted">${HF.esc(matchStatus(m.status))}</div></td>
      <td><a href="${HF.link('analysis', { id: m.id })}">${HF.esc(m.home)} vs ${HF.esc(m.away)}</a> ${score}<div class="text-xs muted">${HF.esc(m.category ? m.category + ' · ' : '')}${HF.esc(m.tournament || '')}</div></td>${cells}</tr>`;
  }).join('')}</tbody></table>`;
}

async function collect() {
  $('collect').disabled = true;
  $('job').classList.remove('hidden');
  $('job-label').textContent = 'Iniciando recolección…';
  try {
    const { job } = await HF.api('/collect', { method: 'POST', body: JSON.stringify({ date: state.date,coverageMode:$('coverage-mode').value }) });
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500));
      const j = await HF.api(`/jobs/${job.id}`);
      if (j.progress) {
        $('job-label').textContent = `Recolectando ${j.progress.done}/${j.progress.total}: ${j.progress.label}`;
        $('job-bar').style.width = `${(j.progress.done / j.progress.total) * 100}%`;
      }
      if (j.status === 'done') {
        const c = j.result.collected; const f = j.result.forecasted;
        HF.refreshHealth();
        $('job-label').textContent = `Listo: ${c.matches} partidos, ${c.teams} equipos, ${c.statsFetched} estadísticas nuevas, ${c.errors.length} errores · ${f.forecasted} pronósticos, ${f.insufficient} con muestra insuficiente, ${f.skippedStarted} ya iniciados/no programados.${c.budgetReached?' Presupuesto alcanzado.':''}${c.mixedSources ? ' La fecha ya tenía partidos de otra fuente: se conservaron para no duplicar.' : ''}`;
        break;
      }
      if (j.status === 'error') { $('job-label').textContent = `Error: ${j.error}`; break; }
    }
  } catch (e) {
    $('job-label').textContent = `Error: ${e.message}`;
  }
  $('collect').disabled = false;
  await load();

}

$('date').onchange = (e) => setDate(e.target.value);
$('prev').onclick = () => shift(-1);
$('next').onclick = () => shift(1);
$('collect').onclick = collect;
async function updateResults(file=null){
  const date=state.date,btn=$('settle-date');
  btn.disabled=true;
  $('job').classList.remove('hidden');$('job-bar').style.width='0%';
  $('job-label').textContent='Actualizando resultados de '+HF.dateLabel(date)+'…';
  try{
    const response=file?await HF.standalone.importResults(file,date):await HF.api('/settle-date',{method:'POST',body:JSON.stringify({date})});
    const r=HF.resultsSummary(response,date);
    $('job-label').textContent=r.message+(r.issues?.length?' '+r.issues.slice(0,3).map(x=>x.match+': '+x.error).join(' | '):'')+(HF.standalone&&r.errors?' · Si la conexión directa falla, importa resultados desde el recolector.':'');
    $('job-bar').style.width='100%';
    HF.refreshHealth();
    await load();
  }catch(e){$('job-label').textContent='Error: '+(e?.message||String(e??'Respuesta desconocida'))+(HF.standalone?' · Puedes importar un JSON de resultados del recolector.':'');}
  finally{btn.disabled=false;}
}
$('settle-date').onclick=()=>updateResults();
if(HF.standalone)$('import-results').onchange=e=>{const file=e.target.files[0];if(file)updateResults(file);e.target.value='';};
$('notify').onclick = async () => {
  $('job').classList.remove('hidden');
  $('job-bar').style.width = '0';
  try {
    // Con la API oficial configurada (WHATSAPP_ENABLED=1) el envío es automático; si no, WhatsApp Web
    if (HF.health?.whatsapp) {
      const r = await HF.api('/notify', { method: 'POST', body: JSON.stringify({ date: state.date }) });
      $('job-label').textContent = 'Enviado por la API de WhatsApp.';
      return r;
    }
    const r = await HF.api(`/notify/preview?date=${state.date}`);
    if (HF.whatsapp.open(r.text)) $('job-label').textContent = 'Se abrió WhatsApp Web con el mensaje escrito: revisa la pestaña y pulsa Enter para enviarlo.';
    else $('job-label').textContent = 'Envío cancelado.';
  } catch (e) { $('job-label').textContent = `No se pudo preparar el mensaje: ${e.message}`; }
  return null;
};
$('notify-cfg').onclick = () => { const to = HF.whatsapp.askTo(true); if (to) { $('job').classList.remove('hidden'); $('job-label').textContent = `Número de destino guardado: +${to}`; } };
if (HF.standalone) $('import-json').onchange = (e) => importJson(e.target.files[0]);

async function importJson(file) {
  if (!file) return;
  $('job').classList.remove('hidden');
  $('job-label').textContent = 'Importando…';
  try {
    const r = await HF.standalone.importSofascore(file, (p) => {
      $('job-label').textContent = p.total ? `Procesando ${p.done}/${p.total}: ${p.label}` : p.label;
      if (p.total) $('job-bar').style.width = `${(p.done / p.total) * 100}%`;
    });
    const c = r.collected; const f = r.forecasted; const s = r.settled;
    $('job-label').textContent = `Importado ${r.date}: ${c.matches} partidos, ${c.teams} equipos, ${c.statsFetched} estadísticas · ${f.forecasted} pronósticos (${f.insufficient} con muestra insuficiente, ${f.skippedStarted} ya iniciados) · ${s.predictions} predicciones liquidadas${c.errors.length ? ` · ${c.errors.length} avisos` : ''}.`;
    const dg = c.diagnostics;
    if (!c.matches && dg) {
      $('job-label').innerHTML = dg.eventsThatDay
        ? `El archivo tiene ${dg.eventsThatDay} partidos el ${HF.esc(r.date)}, pero ninguno de tus torneos (${HF.esc(dg.tournaments.join(', ') || 'todos')}). Torneos que juegan ese día: ${dg.available.map((t) => `<b>${t.id}</b> ${HF.esc(t.name)} (${t.n})`).join(' · ')}. Añade los que quieras en <a href="${HF.link('settings')}">Datos y ajustes → Torneos</a>, guarda, vuelve a arrastrar el marcador y repite la descarga.`
        : `El archivo no contiene partidos del ${HF.esc(r.date)}. Comprueba la fecha elegida en el recolector.`;
    }
    HF.refreshHealth();
    if (r.date !== state.date) { setDate(r.date); return; }
  } catch (e) {
    $('job-label').textContent = `Error: ${e.message}`;
  }
  load();
}
$('coverage-mode').value=HF.standalone?.config?.collection?.coverageMode||'all';
$('coverage-mode').onchange=()=>{if(HF.standalone)HF.standalone.saveSettings({coverageMode:$('coverage-mode').value});};
$('min-prob').onchange=()=>{state.minProbability=Math.max(0,Math.min(100,Number($('min-prob').value)||0));$('min-prob').value=state.minProbability;renderRanking();renderMatches();};
$('export-analysis').onclick=()=>{if(!state.matches.length)return;HF.download('pronosticos_'+state.date+'.txt',HF.forecastReport(state.matches,state.minProbability/100),'text/plain;charset=utf-8');};
$('filter').oninput = renderMatches;
$('only-fc').onchange = renderMatches;
setDate(state.date);
};
