'use strict';
const path = require('node:path');
const express = require('express');
const config = require('./config');
const { createLogger } = require('./lib/logger');
const api = require('./routes/api');
const { startScheduler } = require('./scheduler');

const log = createLogger('server');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // The server is local by default; reject unexpected Host headers (DNS rebinding).
  const local=['127.0.0.1','localhost','::1'].includes(config.host);
  if(!local&&!process.env.API_TOKEN)throw new Error('HOST no local requiere API_TOKEN');
  app.use((req,res,next)=>{
    if(local&&!['127.0.0.1','localhost','[::1]'].includes(req.hostname))return res.status(403).json({error:'Host no autorizado'});
    res.set('X-Content-Type-Options','nosniff');res.set('Referrer-Policy','no-referrer');res.set('X-Frame-Options','DENY');next();
  });
  app.use((req, _res, next) => { if (req.path.startsWith('/api')) log.debug(`${req.method} ${req.originalUrl}`); next(); });
  app.use('/api', api);
  app.use(express.static(path.join(config.root, 'frontend'), { extensions: ['html'], setHeaders(res,file){if(/\.(?:html|js)$/.test(file))res.setHeader('Cache-Control','no-store');} }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) log.error('Error no controlado', err);
    res.status(status).json({ error: err.message || 'Error interno' });
  });
  return app;
}

if (require.main === module) {
  const app = createApp();
  app.listen(config.port, config.host, () => {
    log.info(`HTML_FORECASTER escuchando en http://${config.host}:${config.port} (zona ${config.timezone}, proveedor ${config.provider})`);
    if (config.scheduler.enabled) startScheduler();
    if(process.env.LIVE_MONITOR_ENABLED==='1'){
      const {createMonitor}=require('./collectors/liveMonitor');
      const services=require('./services'),{getProvider}=require('./providers');
      const number=(v,def,lo,hi)=>Math.max(lo,Math.min(hi,Number.parseInt(v,10)||def));
      const tick=createMonitor({provider:getProvider(),repos:services.getRepos(),maxCapturesPerDay:number(process.env.LIVE_MONITOR_DAILY_CAP,20,1,5000),maxPerTick:number(process.env.LIVE_MONITOR_BATCH,2,1,10)});
      const run=()=>tick().then(r=>{if(r.attempted)log.info('Monitor LIVE',r);}).catch(e=>log.warn('Monitor LIVE: '+e.message));
      run();setInterval(run,number(process.env.LIVE_MONITOR_INTERVAL_SEC,120,60,3600)*1000);
    }
  });
}

module.exports = { createApp };
