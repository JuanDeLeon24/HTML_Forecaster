'use strict';
const test=require('node:test'),fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
test('all frontend scripts parse separately (regression for malformed map callback)',()=>{
 for(const name of fs.readdirSync('frontend/assets').filter(n=>n.endsWith('.js'))){
   const path='frontend/assets/'+name;
   assert.doesNotThrow(()=>new vm.Script(fs.readFileSync(path,'utf8'),{filename:path}),path);
 }
});
test('analysis scenario renderer does not depend on undeclared risk variables or claim verified compatibility',()=>{
 const source=fs.readFileSync('frontend/assets/analysis.js','utf8');
 const a=source.indexOf('function combosList(c)'),b=source.indexOf('const LEG_OPTIONS',a);
 const ctx=vm.createContext({HF:{esc:s=>String(s),pct:n=>String(n)}});
 vm.runInContext(source.slice(a,b),ctx);
 const html=ctx.combosList([{label:'Example',joint:.55,assumptions:[]}]);
 assert.match(html,/no boletos/);assert.match(html,/verificada/);assert.doesNotMatch(html,/SEGURO|cuota justa/);
});
