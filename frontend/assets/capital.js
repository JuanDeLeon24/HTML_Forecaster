/* Local capital record and neutral scenario calculator. Real and virtual ledgers never mix. */
HF.pages.capital = root => {
  const core=globalThis.HFCapital,key='hf-capital-v1', money=n=>Number(n).toLocaleString('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0});
  const esc=HF.esc, $=id=>root.querySelector('#'+id);
  let mode='virtual', data, raw, chart=null;
  const empty=()=>({virtual:core.create(10000),real:core.create(0)});
  function read(){
    raw=localStorage.getItem(key);
    data=raw===null?empty():JSON.parse(raw);
    core.replay(data.virtual);core.replay(data.real);
  }
  try{read();}catch(e){root.textContent='No se pudo leer el registro local. No se ha sobrescrito: '+e.message;return;}
  function save(next){
    core.replay(next.virtual);core.replay(next.real);
    if(localStorage.getItem(key)!==raw)throw new Error('El registro cambió en otra pestaña. Recarga antes de guardar.');
    const encoded=JSON.stringify(next);localStorage.setItem(key,encoded);raw=encoded;data=next;
  }
  function change(book){save({...data,[mode]:book});}
  const at=()=>new Date().toISOString(), num=id=>{const v=$(id).value;return v.trim()===''?NaN:Number(v);};
  const message=(s,error=false)=>{const e=$('cap-msg');e.textContent=s;e.style.color=error?'var(--bad)':'';};
  function safe(fn){try{fn();}catch(e){message(e.message,true);}}
  root.innerHTML=`
  <section><h1 class="text-xl font-bold">Capital · registro y simulación</h1><p class="text-sm muted">Las apuestas pueden producir pérdidas totales. Ninguna cuota asegura ganancias. No se realizan apuestas ni movimientos reales desde aquí.</p></section>
  <section class="panel panel-b space-y-3"><label>Cuenta <select id="cap-mode"><option value="virtual">Virtual · práctica sin dinero</option><option value="real">Real · registro manual</option></select></label>
  <div class="text-xs muted">Datos separados, guardados en este navegador; exporta una copia. El saldo virtual inicia en $10.000 COP como ejemplo, el real en cero.</div>
  <div id="cap-kpis" class="grid grid-cols-2 md:grid-cols-4 gap-3"></div><div id="cap-alert" role="status"></div><div id="cap-msg" role="status" class="text-sm"></div></section>
  <div class="grid lg:grid-cols-2 gap-4">
  <section class="panel"><div class="panel-h"><h2>Escenarios manuales</h2></div><div class="panel-b space-y-3">
  <label>Importe (COP) <input id="cap-stake" type="number" min="1" step="1" placeholder="Importe elegido"></label>
  <label>Cuota decimal <input id="cap-odds" type="number" min="1.01" max="1000" step="0.01" placeholder="Cuota"></label>
  <div id="cap-scenario" class="text-sm"></div>
  <label>Descripción opcional <input id="cap-note" maxlength="160" placeholder="Evento"></label>
  <button class="btn" id="cap-add">Registrar operación pendiente</button>
  <p class="text-xs muted">Importes elegidos por ti. Escenarios brutos, sin impuestos, comisiones ni pagos parciales.</p></div></section>
  <section class="panel"><div class="panel-h"><h2>Reserva y límites personales</h2></div><div class="panel-b space-y-3">
  <label>Reserva fija COP <input id="cap-reserve" type="number" min="0" step="1"></label>
  <label>Límite acumulado de pérdidas COP (0 = sin definir) <input id="cap-limit" type="number" min="0" step="1"></label>
  <button class="btn" id="cap-config">Guardar límites</button>
  <p class="text-xs muted">Las alertas no impiden registrar hechos reales. El límite acumula pérdidas brutas de operaciones liquidadas y no se reinicia al ganar.</p>
  <hr><label>Movimiento de saldo COP <input id="cap-transfer" type="number" min="1" step="1"></label>
  <div class="flex gap-2"><button class="btn btn-ghost" id="cap-deposit">Registrar ingreso</button><button class="btn btn-ghost" id="cap-withdraw">Registrar retiro</button></div>
  </div></section></div>
  <section class="panel"><div class="panel-h"><h2>Evolución del saldo registrado</h2></div><div class="panel-b"><div style="height:240px"><canvas id="cap-chart"></canvas></div><p id="cap-chart-info" class="text-xs muted"></p></div></section>
  <section class="panel"><div class="panel-h"><h2>Historial y liquidación manual</h2></div><div id="cap-history" class="scroll-x"></div></section>
  <section class="panel panel-b flex gap-3 flex-wrap"><button class="btn btn-ghost" id="cap-export">Exportar cuentas JSON</button><label>Importar copia JSON <input type="file" accept=".json,application/json" id="cap-import"></label></section>`;
  function preview(){
    try{const s=core.replay(data[mode]),v=core.scenario(s.cash,num('cap-stake'),num('cap-odds'));
      const alert=s.cash-num('cap-stake')<s.reserve?' · Compromete la reserva':'';
      $('cap-scenario').textContent='Retorno bruto: '+money(v.gross)+' · Beneficio si gana: '+money(v.profit)+' · Saldo disponible si gana: '+money(v.win)+' · Si pierde: '+money(v.loss)+' · Si se anula: '+money(v.void)+' · Equilibrio teórico: '+(100*v.breakEven).toFixed(2)+'%'+alert;
    }catch(e){$('cap-scenario').textContent='Introduce cuota e importe válidos para comparar los escenarios.';}
  }
  function render(){
    const b=data[mode],s=core.replay(b);
    $('cap-reserve').value=b.reserve;$('cap-limit').value=b.lossLimit;
    $('cap-kpis').innerHTML=[['Disponible',s.cash],['Pendiente (importe)',s.pending],['Saldo contable',s.equity],['Resultado neto',s.pnl],['Reserva declarada',s.reserve],['Disponible tras reserva',s.freeAfterReserve],['Pérdidas acumuladas',s.losses],['Caída máxima neta',s.drawdown]].map(([l,v])=>'<div class="panel kpi"><div class="l">'+esc(l)+'</div><div class="v">'+esc(money(v))+'</div></div>').join('');
    const alerts=[];if(s.reserveBreached)alerts.push('La reserva está comprometida.');if(s.limitReached)alerts.push('Límite personal de pérdidas alcanzado. Detén la exposición.');if(s.lossLimit===0)alerts.push('No has definido límite de pérdidas.');
    $('cap-alert').textContent=alerts.join(' ');$('cap-alert').style.color=alerts.length?'var(--bad)':'';
    $('cap-history').innerHTML='<table class="t"><thead><tr><th>Fecha</th><th>Registro</th><th>Importe</th><th>Cuota</th><th>Estado</th><th>Resultado neto</th><th>Acción</th></tr></thead><tbody>'+
    b.events.map(e=>{
      if(e.type==='settle')return '';
      if(e.type!=='bet')return '<tr><td>'+esc(e.at.slice(0,10))+'</td><td>'+esc(e.type==='deposit'?'Ingreso':'Retiro')+'</td><td>'+esc(money(e.amount))+'</td><td>—</td><td>Registrado</td><td>—</td><td>—</td></tr>';
      const x=s.bets.find(x=>x.id===e.id);
      const action=x.status==='pending'?['win','loss','void'].map((v,i)=>'<button class="btn btn-ghost" data-result="'+v+'" data-id="'+esc(x.id)+'">'+['Ganó','Perdió','Anulada'][i]+'</button>').join(' '):'—';
      return '<tr><td>'+esc(e.at.slice(0,10))+'</td><td>'+esc(e.note||'Operación')+'</td><td>'+esc(money(x.stake))+'</td><td>'+esc(x.odds)+'</td><td>'+esc(({pending:'Pendiente',win:'Ganada',loss:'Perdida',void:'Anulada'})[x.status])+'</td><td>'+esc(x.status==='pending'?'—':money(x.return-x.stake))+'</td><td>'+action+'</td></tr>';
    }).join('')+'</tbody></table>';
    $('cap-history').querySelectorAll('button[data-result]').forEach(btn=>btn.onclick=()=>safe(()=>{
      if(!confirm('Confirmar liquidación manual: '+btn.textContent+'?'))return;
      change(core.append(data[mode],{type:'settle',id:btn.dataset.id,result:btn.dataset.result,at:at()}));render();message('Resultado registrado.');
    }));
    if(chart){chart.destroy();chart=null;}
    if(typeof Chart!=='undefined'){
      chart=new Chart($('cap-chart'),{type:'line',data:{labels:s.curve.map(x=>x.label),datasets:[{label:'Saldo contable (COP)',data:s.curve.map(x=>x.balance),borderColor:HF.themeColors?.()?.accent||'#2563eb',pointRadius:1}]},options:{responsive:true,maintainAspectRatio:false}});
    }
    $('cap-chart-info').textContent='Incluye ingresos, retiros y valor nominal pendiente; no representa rentabilidad proyectada. '+s.wins+' ganadas · '+s.lost+' perdidas · '+s.voids+' anuladas.';
    preview();
  }
  $('cap-mode').onchange=()=>{mode=$('cap-mode').value;$('cap-stake').value='';$('cap-odds').value='';$('cap-note').value='';$('cap-transfer').value='';message('');render();};
  $('cap-stake').oninput=preview;$('cap-odds').oninput=preview;
  $('cap-config').onclick=()=>safe(()=>{change(core.configure(data[mode],num('cap-reserve'),num('cap-limit')));render();message('Límites guardados.');});
  $('cap-add').onclick=()=>safe(()=>{
    const s=core.replay(data[mode]),stake=num('cap-stake'),odds=num('cap-odds');
    core.scenario(s.cash,stake,odds);
    if(mode==='virtual'&&(s.limitReached||s.cash-stake<s.reserve||(s.lossLimit>0&&s.losses+s.pending+stake>s.lossLimit)))throw new Error('La simulación excede los límites personales.');
    if(mode==='real'&&(s.limitReached||s.cash-stake<s.reserve)&&!confirm('Este registro compromete un límite personal. Confirma solo si documenta una operación que ya ocurrió.'))return;
    const id=globalThis.crypto?.randomUUID?.()??(at()+'-'+Math.random().toString(36).slice(2));
    change(core.append(data[mode],{type:'bet',id,stake,odds,note:$('cap-note').value,at:at()}));
    $('cap-stake').value='';$('cap-odds').value='';$('cap-note').value='';render();message('Operación registrada; pendiente de resultado.');
  });
  for(const [id,type] of [['cap-deposit','deposit'],['cap-withdraw','withdraw']])$(id).onclick=()=>safe(()=>{change(core.append(data[mode],{type,amount:num('cap-transfer'),at:at()}));$('cap-transfer').value='';render();message('Movimiento registrado.');});
  $('cap-export').onclick=()=>safe(()=>HF.download('capital-hf.json',JSON.stringify(data,null,2),'application/json;charset=utf-8'));
  $('cap-import').onchange=async()=>{try{const f=$('cap-import').files[0];if(!f)return;if(f.size>5000000)throw new Error('Archivo demasiado grande');const next=JSON.parse((await f.text()).replace(/^\uFEFF/,''));core.replay(next.virtual);core.replay(next.real);if(!confirm('Reemplazar ambas cuentas locales con la copia seleccionada? Exporta primero si deseas conservarlas.'))return;save({virtual:next.virtual,real:next.real});render();message('Copia importada.');}catch(e){message(e.message,true);}finally{if($('cap-import'))$('cap-import').value='';}};
  HF.onLeave=()=>{if(chart)chart.destroy();};
  render();
};
