'use strict';
/**
 * Proveedor NFL — ESQUELETO inicial.
 *
 * API-Sports (api-sports.io) cubre NFL, pero el plan gratuito ya está agotado
 * para fútbol y no garantiza acceso a fútbol americano. Este archivo lanza un
 * error claro si no hay API key configurada, para no inventar datos ni hacer
 * pronósticos sin muestra real.
 *
 * Cuando se configure NFL_API_KEY en .env, implementar aquí:
 *   - getScheduledMatches(date)
 *   - getTeamRecentMatches(teamId, limit)
 *   - getMatchStats(matchId)
 *
 * Las IDs deben llevar prefijo `nfl:` (p. ej. `nfl:team:cowboys`) para no
 * colisionar con fútbol (`api-football:team:33`) ni NBA (`nba:team:lakers`).
 */
const config = require('../../config');

class NflProvider {
  constructor() {
    this.name = 'nfl';
    this.requestCount = 0;
    this.apiKey = config.nfl?.apiKey ?? null;
  }

  async getScheduledMatches(date) {
    if (!this.apiKey) {
      const err = new Error('NFL sin proveedor configurado: falta NFL_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    throw new Error('NFL getScheduledMatches no implementado aún');
  }

  async getTeamRecentMatches(teamId, limit = 5) {
    if (!this.apiKey) {
      const err = new Error('NFL sin proveedor configurado: falta NFL_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    throw new Error('NFL getTeamRecentMatches no implementado aún');
  }

  async getMatchStats(matchId) {
    if (!this.apiKey) {
      const err = new Error('NFL sin proveedor configurado: falta NFL_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    throw new Error('NFL getMatchStats no implementado aún');
  }
}

module.exports = { NflProvider };
