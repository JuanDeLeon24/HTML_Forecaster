/* Pure COP ledger, shared by browser and Node tests. No transactions or staking recommendations. */
(function(factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else globalThis.HFCapital=api;})(function(){
'use strict';
const money=n=>Number.isSafeInteger(n)&&n>=0&&n<=1e12;
const check=(ok,msg)=>{if(!ok)throw new Error(msg);};
const sum=(a,b)=>{const n=a+b;check(money(n),'Saldo fuera de rango');return n;};
function scenario(balance,stake,odds){
  check(money(balance)&&money(stake)&&stake>0&&stake<=balance,'Importe inválido o superior al saldo disponible');
  check(Number.isFinite(odds)&&odds>1&&odds<=1000,'Cuota decimal inválida');
  const gross=Math.round(stake*odds);check(money(gross),'Retorno fuera de rango');
  return {gross,profit:gross-stake,win:sum(balance-stake,gross),loss:balance-stake,void:balance,breakEven:1/odds};
}
function create(initial=0){check(money(initial),'Capital inicial inválido');return {version:1,initial,reserve:0,lossLimit:0,events:[]};}
function replay(book){
  check(book?.version===1&&money(book.initial)&&money(book.reserve)&&money(book.lossLimit)&&Array.isArray(book.events)&&book.events.length<=20000,'Registro inválido');
  let cash=book.initial, pending=0, deposits=0,withdrawals=0,pnl=0,losses=0,peak=book.initial,drawdown=0,wins=0,lost=0,voids=0;
  const bets=new Map(),curve=[{label:'Inicio',balance:cash}];
  for(const [i,e] of book.events.entries()){
    check(e&&typeof e==='object'&&typeof e.at==='string'&&Number.isFinite(Date.parse(e.at)),'Operación inválida');
    if(e.type==='deposit'||e.type==='withdraw'){
      check(money(e.amount)&&e.amount>0,'Importe inválido');
      if(e.type==='deposit'){cash=sum(cash,e.amount);deposits=sum(deposits,e.amount);}
      else{check(e.amount<=cash,'Retiro superior al disponible');cash-=e.amount;withdrawals=sum(withdrawals,e.amount);}
      peak=cash+pending-deposits+withdrawals;
      // Do not count transfers as gambling profit; preserve prior drawdown.
    }else if(e.type==='bet'){
      check(typeof e.id==='string'&&e.id.length>0&&e.id.length<=80&&!bets.has(e.id),'Identificador duplicado o inválido');
      check(typeof e.note==='string'&&e.note.length<=160,'Descripción inválida');
      scenario(cash,e.stake,e.odds);
      cash-=e.stake;pending=sum(pending,e.stake);bets.set(e.id,{...e,status:'pending',return:0});
    }else if(e.type==='settle'){
      const b=bets.get(e.id);check(b?.status==='pending','Apuesta inexistente o ya liquidada');
      check(['win','loss','void'].includes(e.result),'Resultado inválido');
      const returned=e.result==='win'?Math.round(b.stake*b.odds):e.result==='void'?b.stake:0;
      cash=sum(cash,returned);pending-=b.stake;pnl+=returned-b.stake;
      check(Number.isSafeInteger(pnl),'Beneficio fuera de rango');
      if(e.result==='loss'){losses=sum(losses,b.stake);lost++;}else if(e.result==='win')wins++;else voids++;
      bets.set(e.id,{...b,status:e.result,return:returned,settledAt:e.at});
    }else throw new Error('Tipo de operación desconocido');
    const adjusted=book.initial+pnl;peak=Math.max(peak,adjusted);drawdown=Math.max(drawdown,peak-adjusted);
    curve.push({label:String(i+1),balance:cash+pending});
  }
  return {cash,pending,equity:cash+pending,deposits,withdrawals,pnl,losses,wins,lost,voids,drawdown,bets:[...bets.values()],curve,
    reserve:book.reserve,freeAfterReserve:Math.max(0,cash-book.reserve),reserveBreached:cash<book.reserve,
    limitReached:book.lossLimit>0&&losses>=book.lossLimit,lossLimit:book.lossLimit};
}
function append(book,event){const next={...book,events:[...book.events,event]};replay(next);return next;}
function configure(book,reserve,lossLimit){const next={...book,reserve,lossLimit};replay(next);return next;}
return {create,replay,scenario,append,configure};
});
