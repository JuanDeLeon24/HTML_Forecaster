'use strict';
const {captureOne}=require('./live');
const {today}=require('../lib/dates');
// Process-local budget: upper bound on captures, not on all HTTP retries.
// No network activity unless explicitly enabled in the local server.
function createMonitor({provider,repos,maxCapturesPerDay=20,maxPerTick=2,clock=()=>Math.floor(Date.now()/1000),day=today}){
 let key=null,spent=0,running=false,cursor=0;
 return async function tick(){
  if(running)return {status:'busy'};
  const d=day();if(key!==d){key=d;spent=0;cursor=0;}
  if(spent>=maxCapturesPerDay)return {status:'budget',spent};
  running=true;
  try{
   const now=clock();
   const matches=repos.matchesBetween(now-4*3600,now+300).filter(m=>['notstarted','inprogress'].includes(m.status));
   let attempted=0,captured=0,errors=0;
   const count=Math.min(matches.length,maxPerTick,maxCapturesPerDay-spent);
   for(let i=0;i<count;i++){
    const m=matches[(cursor+i)%matches.length];spent++;attempted++;
    try{if(await captureOne({provider,repos,matchId:m.id}))captured++;}catch{errors++;}
   }
   if(matches.length)cursor=(cursor+count)%matches.length;
   return {status:'ok',attempted,captured,errors,spent,remaining:maxCapturesPerDay-spent};
  }finally{running=false;}
 };
}
module.exports={createMonitor};
