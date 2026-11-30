'use strict';
/**
 * Proveedor con failover automático: intenta el proveedor principal y, si falla,
 * reintenta con el siguiente. Implementa BaseProvider.
 * Nota: los IDs son por proveedor; un partido obtenido del respaldo es un registro distinto
 * (no se mezclan identificadores de fuentes diferentes).
 */
const { BaseProvider } = require('./BaseProvider');
const { createLogger } = require('../lib/logger');

const log = createLogger('failover');

class FailoverProvider extends BaseProvider {
  constructor(providers) {
    super();
    this.providers = providers.filter(Boolean);
    if (!this.providers.length) throw new Error('FailoverProvider requiere al menos un proveedor');
  }
  get name() { return `failover(${this.providers.map((p) => p.name).join('->')})`; }
  get requestCount() { return this.providers.reduce((s, p) => s + (p.requestCount || 0), 0); }

  async _try(method, args) {
    let lastErr;
    for (const p of this._order(args)) {
      try { return await p[method](...args); } catch (err) {
        lastErr = err;
        log.warn(`Proveedor ${p.name} falló en ${method}; se intenta el siguiente`, { error: err.message });
      }
    }
    throw lastErr;
  }

  /**
   * Los IDs llevan el proveedor en el prefijo (`api-football:team:33`). Si el partido vino
   * del respaldo, sus llamadas posteriores deben ir a ese mismo proveedor: usar el ID de
   * API-Football contra Football-Data devolvería el equipo equivocado o un 404.
   */
  _order(args) {
    const arg=args[0],id=typeof arg==='string'?arg:arg?.id;
    const prefix=typeof id==='string'&&/^[a-z0-9_-]+:[a-z]+:/.test(id)?id.split(':')[0]:null;
    if(!prefix)return this.providers;
    const provider=this.providers.find(p=>p.name===prefix);
    if(!provider)throw new Error('Proveedor del identificador no configurado: '+prefix);
    return [provider];
  }

  async getScheduledMatches(...a) { return this._try('getScheduledMatches', a); }
  async getTeamRecentMatches(...a) { return this._try('getTeamRecentMatches', a); }
  async getMatch(...a) { return this._try('getMatch', a); }
  async getMatchStats(...a) { return this._try('getMatchStats', a); }
  async getMatchIncidents(...a) { return this._try('getMatchIncidents', a); }
  async getH2H(...a) { return this._try('getH2H', a); }
  async getStandings(...a) { return this._try('getStandings', a); }
  async getOdds(...a) { return this._try('getOdds', a); }
  async getLineups(...a) { return this._try('getLineups', a); }
  /** Unión de competiciones: si el principal no responde, el respaldo carga las suyas. */
  defaultCompetitions() {
    return [...new Set(this.providers.flatMap((p) => p.defaultCompetitions()))];
  }
  async getRecentSeasons(...a) { return this._try('getRecentSeasons', a); }
  async getSeasonMatches(...a) { return this._try('getSeasonMatches', a); }
}

module.exports = { FailoverProvider };
