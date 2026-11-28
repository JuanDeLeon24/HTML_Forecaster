'use strict';
/**
 * Proveedor NBA — ESQUELETO inicial.
 *
 * API-Sports (api-sports.io) cubre NBA, pero el plan gratuito ya está agotado
 * para fútbol y no garantiza acceso a baloncesto. Este archivo lanza un error
 * claro si no hay API key configurada, para no inventar datos ni hacer
 * pronósticos sin muestra real.
 *
 * Cuando se configure NBA_API_KEY en .env, implementar aquí:
 *   - getScheduledMatches(date)
 *   - getTeamRecentMatches(teamId, limit)
 *   - getMatchStats(matchId)
 *
 * Las IDs deben llevar prefijo `nba:` (p. ej. `nba:team:lakers`) para no
 * colisionar con fútbol (`api-football:team:33`, `football-data:team:108`).
 */
const config = require('../../config');

class NbaProvider {
  constructor() {
    this.name = 'nba';
    this.requestCount = 0;
    this.apiKey = config.nba?.apiKey ?? null;
  }

  async getScheduledMatches(date) {
    if (!this.apiKey) {
      const err = new Error('NBA sin proveedor configurado: falta NBA_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    throw new Error('NBA getScheduledMatches no implementado aún');
  }

  async getTeamRecentMatches(teamId, limit = 5) {
    if (!this.apiKey) {
      const err = new Error('NBA sin proveedor configurado: falta NBA_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    throw new Error('NBA getTeamRecentMatches no implementado aún');
  }

  async getMatchStats(matchId) {
    if (!this.apiKey) {
      const err = new Error('NBA sin proveedor configurado: falta NBA_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    throw new Error('NBA getMatchStats no implementado aún');
  }
}

module.exports = { NbaProvider };
