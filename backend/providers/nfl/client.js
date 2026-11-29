'use strict';
/**
 * Proveedor NFL — Delegado a TheSportsDB cuando hay API key configurada.
 *
 * TheSportsDB es una API gratuita (requiere registro en https://www.thesportsdb.com)
 * que cubre NBA y NFL. Sin API key, lanza error NO_PROVIDER para no inventar datos.
 */
const config = require('../../config');
const { TheSportsDbProvider } = require('./thesportsdb/client');

class NflProvider {
  constructor() {
    this.name = 'nfl';
    this.requestCount = 0;
    this.apiKey = config.thesportsdb?.apiKey ?? null;
    this._delegate = this.apiKey ? new TheSportsDbProvider({ sport: 'nfl', apiKey: this.apiKey }) : null;
  }

  async getScheduledMatches(date) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getScheduledMatches(date);
  }

  async getTeamRecentMatches(teamId, limit = 5) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getTeamRecentMatches(teamId, limit);
  }

  async getMatch(matchId) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getMatch(matchId);
  }

  async getMatchStats(matchId) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getMatchStats(matchId);
  }

  async getMatchIncidents(matchId) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getMatchIncidents(matchId);
  }

  async getH2H(match) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getH2H(match);
  }

  async getStandings(tournamentId, seasonId) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getStandings(tournamentId, seasonId);
  }

  async getOdds(matchId) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getOdds(matchId);
  }

  async getLineups(matchId) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getLineups(matchId);
  }

  defaultCompetitions() {
    return this._delegate ? this._delegate.defaultCompetitions() : [];
  }

  async getRecentSeasons(competitionId, count = 3) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getRecentSeasons(competitionId, count);
  }

  async getSeasonMatches(competitionId, seasonId) {
    if (!this._delegate) {
      const err = new Error('NFL sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env');
      err.code = 'NO_PROVIDER';
      throw err;
    }
    this.requestCount = this._delegate.requestCount;
    return this._delegate.getSeasonMatches(competitionId, seasonId);
  }
}

module.exports = { NflProvider };
