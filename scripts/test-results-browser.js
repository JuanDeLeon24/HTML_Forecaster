'use strict';
const {chromium}=require('playwright');
const {createApp}=require('../backend/server');
const {Database}=require('../backend/database/db');
const {createRepositories}=require('../backend/database/repositories');
const services=require('../backend/services');
const {pathToFileURL}=require('node:url'),path=require('node:path'),assert=require('node:assert/strict');
async function main(){
 const db=new Database(':memory:');services.setRepos(createRepositories(db));
 const server=createApp().listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined,args:['--no-sandbox']});
 try{
  for(const url of ['http://127.0.0.1:'+server.address().port+'/',pathToFileURL(path.resolve('dist/HTML_Forecaster.html')).href]){
   const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(url,{waitUntil:'domcontentloaded'});
   await page.waitForSelector('#settle-date',{timeout:30000});
   await page.click('#settle-date');
   await page.waitForFunction(()=>document.querySelector('#job-label')?.textContent.includes('Jornada: 0 partidos'));
   await page.waitForFunction(()=>!document.querySelector('#settle-date').disabled);
   await page.evaluate(()=>{const orig=HF.api;HF.api=(p,o)=>p==='/settle-date'?Promise.resolve(undefined):orig(p,o);});
   await page.click('#settle-date');
   await page.waitForFunction(()=>document.querySelector('#job-label')?.textContent.includes('no devolvió un resumen'));
   await page.waitForFunction(()=>!document.querySelector('#settle-date').disabled);
   const time=await page.evaluate(()=>{HF.tz='America/Bogota';return HF.dateTime(Date.parse('2026-12-01T02:30:00Z')/1000);});
   assert.match(time,/30\/11\/2026.*21:30/);
   await page.waitForSelector('#export-analysis');
   const diagnosis=await page.evaluate(()=>HF.dependencyReport({available:true,joint:.5,probabilityKind:'independence_scenario',bounds:{lower:.2,upper:.7},dependency:{sameMatch:true,pairs:[{first:'OU|over|1.5',second:'BTTS|yes|0',relation:'nested'}]},assumptions:[]}));
   assert.match(diagnosis,/Una implica la otra/);assert.match(diagnosis,/no verificada/);assert.match(diagnosis,/independencia/);
   assert.deepEqual(errors,[]);console.log('BROWSER_RESULTS_OK '+url);
   await page.close();
  }
 }finally{await browser.close();await new Promise(r=>server.close(r));db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
