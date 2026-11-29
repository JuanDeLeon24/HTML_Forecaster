/* En vivo: probabilidades actualizadas con el minuto y el marcador (Poisson sobre el tiempo restante). */
HF.pages.live = (root) => {
  const $ = (id) => document.getElementById(id);
  const state = { date: HF.param('date') || HF.today(), openBets: [] };
  root.innerHTML = `
  <section class="flex flex-wrap items-end gap-3">
    <div><h1 class="text-xl font-bold">En vivo</h1>
      <p class="text-sm muted">Probabilidades recalculadas con el minuto y el marcador. Se actualiza cada 60 s.</p></div>
    <div class="ml-auto flex items-center gap-2">
      <input type="date" id="date"><button class="btn btn-ghost" id="refresh">Actualizar ahora</button><span id="status" class="text-xs muted"></span>
    </div>
  </section>
  <section class="panel"><div class="scroll-x" id="live-body"><div class="empty">Cargando…</div></div></section>
  <section class="panel panel-b mt-4">
    <div class="panel-h"><h2>Apuestas en vivo abiertas</h2></div>
    <div class="scroll-x" id="live-bets-body"><div class="empty">Sin apuestas en vivo activas.</div></div>
  </section>
  <p class="text-xs muted">Supuesto: intensidad de goles constante durante el partido; no ajusta expulsiones ni cambios tácticos. Úsalo como referencia, no como recomendación automática.</p>`;

  async function load() {
    $('date').value = state.date;
    try {
      const [r, bets] = await Promise.all([
        HF.api(`/live?date=${state.date}`),
        HF.api('/live-bets'),
      ]);
      render(r);
      renderOpenBets(bets);
      $('status').textContent = `${r.count} en juego · ${new Date().toLocaleTimeString()}${r.refreshError ? ' · no se pudo actualizar: ' + r.refreshError : ''}`;
    } catch (e) { $('live-body').innerHTML = `<div class="empty">Error: ${HF.esc(e.message)}</div>`; }
  }

  function renderOpenBets(bets) {
    const rows = bets.bets || bets || [];
    if (!rows.length) {
      $('live-bets-body').innerHTML = '<div class="empty">Sin apuestas en vivo activas.</div>';
      return;
    }
    $('live-bets-body').innerHTML = `<table class="t"><thead><tr><th>Partido</th><th>Selección</th><th>Prob.</th><th>Cuota</th><th>Edge</th><th>Stake</th><th>Minuto</th><th>Estado</th><th>Acción</th></tr></thead><tbody>${rows.map((b) => `
      <tr><td class="text-xs">${HF.esc(b.home_name || '')} vs ${HF.esc(b.away_name || '')}</td>
        <td class="text-xs">${HF.esc(b.selection)} ${b.line ? `@${b.line}` : ''}</td>
        <td class="num text-xs">${HF.pct(b.model_probability, 1)}</td>
        <td class="num text-xs">${HF.n(b.odds)}</td>
        <td class="num text-xs ${b.edge_percent > 0 ? 'ok' : 'ko'}">${(b.edge_percent * 100).toFixed(1)}%</td>
        <td class="num text-xs">${HF.n(b.stake)}</td>
        <td class="num text-xs">${b.minute ?? '—'}'</td>
        <td class="text-xs muted">abierta</td>
        <td><button class="btn btn-ghost text-xs" onclick="settleLiveBet(${b.id}, 1)">Ganada</button><button class="btn btn-ghost text-xs" onclick="settleLiveBet(${b.id}, 0)">Perdida</button></td>
      </tr>`).join('')}</tbody></table>`;
  }

  window.settleLiveBet = async (betId, outcome) => {
    if (!confirm(`¿Marcar apuesta #${betId} como ${outcome === 1 ? 'ganada' : 'perdida'}?`)) return;
    try {
      const r = await HF.api(`/live-bet/${betId}/settle`, { method: 'POST', body: JSON.stringify({ outcome, profit: outcome === 1 ? 0 : 0 }) });
      load();
    } catch (e) { alert(`Error: ${e.message}`); }
  };

  function render(r) {
    if (!r.matches.length) { $('live-body').innerHTML = '<div class="empty">No hay partidos en juego en esta fecha.</div>'; return; }
    $('live-body').innerHTML = `<table class="t"><thead><tr><th>Partido</th><th>Marcador</th><th>Min</th><th>1 · X · 2 ahora</th><th>O1.5</th><th>O2.5</th><th>BTTS</th><th>Corners</th><th>Tarjetas</th><th>Señales (≥ 80%)</th><th>Apostar</th></tr></thead><tbody>${r.matches.map((x) => {
      const m = x.match;
      const L = x.live;
      const p = L.probabilities;
      const betHtml = p ? `
        <div class="flex gap-1">
          <button class="btn btn-ghost text-xs" onclick="openBetModal('${m.id}', '${m.home_name}', '1X2', '1', 0)">1</button>
          <button class="btn btn-ghost text-xs" onclick="openBetModal('${m.id}', '${m.away_name}', '1X2', '2', 0)">2</button>
          <button class="btn btn-ghost text-xs" onclick="openBetModal('${m.id}', 'Empate', '1X2', 'X', 0)">X</button>
          <button class="btn btn-ghost text-xs" onclick="openBetModal('${m.id}', 'Over 2.5', 'OU', 'over', 2.5)">O2.5</button>
          <button class="btn btn-ghost text-xs" onclick="openBetModal('${m.id}', 'BTTS Sí', 'BTTS', 'yes', 0)">BTTS</button>
        </div>` : '<span class="text-xs muted">—</span>';
      return `<tr><td><a href="${HF.link('analysis', { id: m.id })}">${HF.esc(m.home_name)} vs ${HF.esc(m.away_name)}</a><div class="text-xs muted">${HF.esc(m.tournament_name || '')}</div></td>
        <td class="num font-semibold">${HF.esc(L.score)}</td><td class="num">${L.minute ?? '—'}'</td>
        <td>${p ? `${HF.bar3(p['1X2'])}<div class="text-xs muted num mt-1">${HF.pct(p['1X2'][1])} · ${HF.pct(p['1X2'].X)} · ${HF.pct(p['1X2'][2])}</div>` : `<span class="text-xs muted">${HF.esc(L.basis || '')}</span>`}</td>
        <td class="num">${p ? HF.pct(p.over['1.5']) : '—'}</td><td class="num">${p ? HF.pct(p.over['2.5']) : '—'}</td><td class="num">${p ? HF.pct(p.btts) : '—'}</td>
        <td class="num">${L.corners ?? '—'}${p?.cornersOver ? `<div class="text-xs muted">O8.5 ${HF.pct(p.cornersOver['8.5'])}</div>` : ''}</td>
        <td class="num">${L.cards ?? '—'}</td>
        <td class="text-xs">${L.signals.length ? L.signals.map((t) => `<div>${HF.esc(t)}</div>`).join('') : '<span class="muted">—</span>'}</td>
        <td>${betHtml}</td></tr>`;
    }).join('')}</tbody></table>`;
  }

  window.openBetModal = (matchId, matchName, market, selection, line) => {
    const stake = prompt(`Apuesta en vivo: ${matchName}\nMercado: ${market} ${selection}${line ? ` @${line}` : ''}\nStake (unidades):`);
    if (stake === null) return;
    const s = parseFloat(stake);
    if (!s || s <= 0) { alert('Stake inválido.'); return; }
    HF.api('/live-bet', { method: 'POST', body: JSON.stringify({ matchId, market, selection, line, stake: s }) })
      .then((r) => {
        alert(`Apuesta en vivo registrada (ID ${r.betId}).`);
        load();
      })
      .catch((e) => alert(`Error: ${e.message}`));
  };

  $('date').onchange = (e) => { state.date = e.target.value; load(); };
  $('refresh').onclick = load;
  const timer = setInterval(load, 60000);
  HF.onLeave = () => clearInterval(timer);
  load();
};
