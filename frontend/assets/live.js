/* LIVE v2 — experimental, paper observations only. */
HF.pages.live = function(root) {
  const $ = id=>root.querySelector('#'+id), esc=HF.esc;
  const state={date:HF.param('date')||HF.today(),matches:[],busy:false,closed:false,request:0,offset:0,modal:null,timer:null};
  root.innerHTML='<section class="flex flex-wrap items-end gap-3"><div><h1 class="text-xl font-bold">LIVE Intelligence · Laboratorio</h1><p class="muted text-sm">Estimaciones no calibradas; registro en papel. No se ejecutan apuestas.</p></div><div class="ml-auto flex gap-2"><input type="date" id="live-date"><select id="live-interval"><option value="30">30 s</option><option value="60">60 s</option><option value="120">120 s</option></select><button class="btn btn-ghost" id="live-refresh">Actualizar</button></div></section><div id="live-status" role="status" class="muted text-xs"></div><section class="panel" id="live-body"></section><section class="panel mt-4"><h2>Laboratorio LIVE · resultados provisionales</h2><div id="live-lab" class="scroll-x"></div><button class="btn btn-ghost" id="live-lab-refresh">Actualizar métricas</button></section><section class="panel mt-4"><h2>Historial de observaciones virtuales</h2><div id="live-history" class="scroll-x"></div><button class="btn btn-ghost" id="live-prev">Anterior</button> <button class="btn btn-ghost" id="live-next">Siguiente</button></section><dialog id="live-dialog"><form id="live-form" class="panel space-y-3"><h2>Registrar observación experimental</h2><p id="live-context"></p><label>Mercado<select id="live-leg" required></select></label><p id="live-prob" class="muted"></p><label>Cuota decimal observada<input id="live-odds" type="number" min="1.001" max="1000" step="any" required></label><label>Fuente declarada<input id="live-source" type="text" maxlength="80" required></label><label>Unidades virtuales (0,01–1)<input id="live-stake" type="number" min="0.01" max="1" step="0.01" value="0.01" required></label><label><input id="live-confirm" type="checkbox" required> Confirmo que observé esta cuota para este marcador y periodo. No está verificada por el proveedor.</label><p id="live-expiry" class="muted"></p><p role="alert" id="live-error"></p><button class="btn" type="submit" id="live-submit">Registrar en papel</button> <button type="button" class="btn btn-ghost" id="live-cancel">Cancelar</button></form></dialog>';
  $('live-date').value=state.date;
  const fmt=p=>Number.isFinite(p)?HF.pct(p):'—';
  function closeModal(){state.modal=null;if($('live-dialog').open)$('live-dialog').close();}
  function marketRows(p){
    const rows=[];
    const push=(market,selection,line,prob)=>{if(Number.isFinite(prob))rows.push({market,selection,line,prob});};
    for(const market of ['1X2','DC','BTTS'])for(const [s,v] of Object.entries(p[market]||{}))push(market,s,0,v);
    for(const market of ['OU','CORNERS','CARDS'])for(const [l,v] of Object.entries(p[market]?.over||{})){push(market,'over',Number(l),v);push(market,'under',Number(l),1-v);}
    for(const side of ['home','away'])for(const [l,v] of Object.entries(p.TEAM_OU?.[side]||{}))push('TEAM_OU',side,Number(l),v);
    return rows;
  }
  function render(){
    $('live-body').innerHTML=state.matches.length?state.matches.map((x,i)=>{
      const m=x.match,L=x.live,p=L.probabilities,age=Math.max(0,Math.floor(Date.now()/1000)-x.capturedAt);
      return '<article class="panel space-y-2"><div><b>'+esc(m.home_name)+' vs '+esc(m.away_name)+'</b> · '+esc(m.tournament_name||'')+'</div><div class="num text-lg">'+esc(L.score)+' · '+(L.minute??'—')+'′ '+esc(m.livePeriod||'')+(L.minuteEstimated?' (estimado)':'')+'</div><div class="muted text-xs">Captura local hace '+age+' s · origen '+esc(x.provider)+' · hora del proveedor no verificada</div>'+
      (p?'<div>'+HF.bar3(p['1X2'])+'<p>1 / X / 2: '+[p['1X2']['1'],p['1X2'].X,p['1X2']['2']].map(fmt).join(' · ')+'</p><p>Más de 2,5: '+fmt(p.over['2.5'])+' · Ambos anotan: '+fmt(p.btts)+'</p><p>Próximo gol (solo pronóstico): local '+fmt(p.NEXT_GOAL?.['1'])+' · visitante '+fmt(p.NEXT_GOAL?.['2'])+' · ninguno '+fmt(p.NEXT_GOAL?.X)+'</p><details><summary>Todos los mercados calculados</summary><div class="scroll-x"><table class="t"><thead><tr><th>Mercado</th><th>Selección</th><th>Línea</th><th>Prob.</th></tr></thead><tbody>'+marketRows(p).map(z=>'<tr><td>'+esc(z.market)+'</td><td>'+esc(z.selection)+'</td><td>'+z.line+'</td><td>'+fmt(z.prob)+'</td></tr>').join('')+'</tbody></table></div></details>':'')+
      '<p class="muted text-xs">'+esc(L.basis||'')+'</p><p class="muted text-xs">'+esc((L.factors||[]).join(' · '))+'</p><p>Calibración: pendiente · incertidumbre: no cuantificada</p>'+
      (p&&age<=30&&!L.minuteEstimated&&L.minute<85&&L.quality?.statPairs>=2&&x.incidents!==null?'<button class="btn btn-ghost" data-live="'+i+'">Registrar observación</button>':'<span class="muted">Solo observación; no se habilita registro</span>')+'</article>';
    }).join(''):'<div class="empty">Sin capturas LIVE válidas. Comprueba el proveedor y el histórico prepartido.</div>';
    $('live-body').querySelectorAll('[data-live]').forEach(b=>b.onclick=()=>openModal(state.matches[Number(b.dataset.live)]));
  }
  function openModal(x){
    if(!x||state.busy||Math.floor(Date.now()/1000)-x.capturedAt>30)return;
    const legs=marketRows(x.live.probabilities).filter(l=>l.prob>0&&l.prob<1);
    if(!legs.length)return;
    state.modal={x,legs,observedAt:null};
    $('live-context').textContent=x.match.home_name+' vs '+x.match.away_name+' · '+x.live.score+' · '+x.live.minute+'′';
    $('live-leg').replaceChildren(...legs.map((l,i)=>{const o=document.createElement('option');o.value=String(i);o.textContent=l.market+' / '+l.selection+' / '+l.line;return o;}));
    $('live-odds').value='';$('live-source').value='';$('live-stake').value='0.01';$('live-confirm').checked=false;$('live-error').textContent='';
    $('live-prob').textContent='Probabilidad experimental: '+fmt(legs[0].prob);
    $('live-submit').disabled=false;$('live-dialog').showModal();
  }
  $('live-leg').onchange=()=>{if(!state.modal)return;$('live-prob').textContent='Probabilidad experimental: '+fmt(state.modal.legs[Number($('live-leg').value)].prob);$('live-odds').value='';$('live-confirm').checked=false;state.modal.observedAt=null;};
  $('live-odds').oninput=()=>{if(state.modal){state.modal.observedAt=null;$('live-confirm').checked=false;}};
  $('live-source').oninput=()=>{if(state.modal){state.modal.observedAt=null;$('live-confirm').checked=false;}};
  $('live-confirm').onchange=()=>{if(state.modal)state.modal.observedAt=$('live-confirm').checked?Math.floor(Date.now()/1000):null;};
  $('live-cancel').onclick=closeModal;
  $('live-dialog').addEventListener('close',()=>{state.modal=null;});
  $('live-form').onsubmit=async e=>{
    e.preventDefault();const m=state.modal;if(!m||!m.observedAt)return;
    const l=m.legs[Number($('live-leg').value)];$('live-submit').disabled=true;
    try{
      await HF.api('/live-bet',{method:'POST',body:JSON.stringify({matchId:m.x.match.id,snapshotId:m.x.snapshotId,market:l.market,selection:l.selection,line:l.line,stake:Number($('live-stake').value),odds:Number($('live-odds').value),source:$('live-source').value,observedAt:m.observedAt,confirmed:$('live-confirm').checked})});
      if(!state.closed){closeModal();$('live-status').textContent='Observación en papel registrada.';await loadHistory();}
    }catch(e){if(!state.closed&&state.modal===m)$('live-error').textContent=e.message;}
    finally{if(!state.closed)$('live-submit').disabled=false;}
  };
  async function loadLab(){
    try{
      const r=await HF.api('/live-lab');
      if(state.closed)return;
      $('live-lab').innerHTML=r.results.length?'<table class="t"><thead><tr><th>Modelo</th><th>Minutos</th><th>Partidos</th><th>Brier</th><th>Log loss</th><th>Acierto</th></tr></thead><tbody>'+r.results.map(x=>'<tr><td>'+esc(x.model)+'</td><td>'+x.fromMinute+'–'+x.toMinute+'</td><td>'+x.n+'</td><td>'+HF.n(x.brier)+'</td><td>'+HF.n(x.logLoss)+'</td><td>'+fmt(x.accuracy)+'</td></tr>').join('')+'</tbody></table><p class="muted">Evaluación observacional, no calibración ni backtest walk-forward.</p>':'<p class="muted">Sin suficientes partidos finalizados con capturas válidas.</p>';
      const temporal=r.temporal?.results||[];
      if(temporal.length)$('live-lab').innerHTML+='<h3>Validación temporal de candidatos (sin promoción)</h3><table class="t"><thead><tr><th>Modelo</th><th>Minuto</th><th>Prueba</th><th>Log loss base</th><th>Log loss candidato</th><th>Estado</th></tr></thead><tbody>'+temporal.map(x=>'<tr><td>'+esc(x.model)+'</td><td>'+x.fromMinute+'</td><td>'+x.testN+'</td><td>'+ (x.rawLogLoss==null?'—':HF.n(x.rawLogLoss))+'</td><td>'+(x.calibratedLogLoss==null?'—':HF.n(x.calibratedLogLoss))+'</td><td>'+esc(x.status)+'</td></tr>').join('')+'</tbody></table>';
    }catch(e){if(!state.closed)$('live-lab').textContent=e.message;}
  }
  async function loadHistory(){
    const offset=state.offset;
    try{
      const data=await HF.api('/live-bets?limit=50&offset='+offset);
      if(state.closed||offset!==state.offset)return;
      $('live-history').innerHTML='<table class="t"><thead><tr><th>Partido</th><th>Mercado</th><th>Cuota</th><th>Unidades</th><th>Procedencia</th><th>Resultado</th><th></th></tr></thead><tbody>'+data.bets.map(b=>'<tr><td>'+esc(b.home_name)+' vs '+esc(b.away_name)+'</td><td>'+esc(b.market)+' '+esc(b.selection)+' '+b.line+'</td><td>'+HF.n(b.odds)+'</td><td>'+HF.n(b.stake)+'</td><td>'+esc(b.provenance||'Legado no verificado')+'</td><td>'+ (b.outcome===null?'Pendiente':b.outcome===1?'Ganada':b.outcome===0?'Perdida':'Nula')+' '+(b.profit==null?'':HF.n(b.profit))+'</td><td>'+(b.outcome===null?'<button class="btn btn-ghost" data-settle="'+b.id+'">Verificar resultado</button>':'')+'</td></tr>').join('')+'</tbody></table>';
      $('live-prev').disabled=offset===0;$('live-next').disabled=data.bets.length<50;
      $('live-history').querySelectorAll('[data-settle]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await HF.api('/live-bet/'+b.dataset.settle+'/settle',{method:'POST',body:'{}'});await loadHistory();}catch(e){if(!state.closed)$('live-status').textContent=e.message;}finally{b.disabled=false;}});
    }catch(e){if(!state.closed)$('live-history').textContent=e.message;}
  }
  async function load(){
    if(state.closed||state.busy||state.modal)return;
    state.busy=true;const request=++state.request,date=state.date;
    $('live-status').textContent='Actualizando capturas…';$('live-refresh').disabled=true;
    try{
      const r=await HF.api('/live?date='+encodeURIComponent(date));
      if(state.closed||request!==state.request||date!==state.date)return;
      state.matches=r.matches||[];render();$('live-status').textContent=r.count+' capturas · '+(r.refreshError||'Recepción local '+new Date().toLocaleTimeString());
    }catch(e){if(!state.closed&&request===state.request){state.matches=[];render();$('live-status').textContent='Fuente no disponible: '+e.message;}}
    finally{state.busy=false;if(!state.closed){$('live-refresh').disabled=false;if(date!==state.date)load();}}
  }
  function resetTimer(){clearInterval(state.timer);state.timer=setInterval(load,Number($('live-interval').value)*1000);}
  const expiry=setInterval(()=>{if(state.closed)return;if(state.modal){const left=Math.max(0,45-(Math.floor(Date.now()/1000)-state.modal.x.capturedAt));$('live-expiry').textContent='Caducidad de captura: '+left+' s';if(!left){$('live-submit').disabled=true;$('live-error').textContent='Captura caducada. Cierra y actualiza.';}}},1000);
  $('live-date').onchange=e=>{closeModal();state.date=e.target.value;state.matches=[];render();load();};
  $('live-interval').onchange=resetTimer;
  $('live-refresh').onclick=()=>{closeModal();load();loadHistory();};
  $('live-prev').onclick=()=>{state.offset=Math.max(0,state.offset-50);loadHistory();};
  $('live-next').onclick=()=>{state.offset+=50;loadHistory();};
  HF.onLeave=()=>{state.closed=true;clearInterval(state.timer);clearInterval(expiry);};
  $('live-lab-refresh').onclick=loadLab;
  resetTimer();load();loadHistory();loadLab();
};
