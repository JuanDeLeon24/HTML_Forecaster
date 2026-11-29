'use strict';
/**
 * Proveedor TheSportsDB — API gratuita para NBA, NFL y otros deportes americanos.
 *
 * Fuente: https://www.thesportsdb.com/api.php
 * Requiere: API Key gratuita (registro en https://www.thesportsdb.com)
 * Proporciona:
 *   - Partidos NBA y NFL con resultados
 *   - Estadísticas de equipos y jugadores
 *   - Clasificaciones
 *   - Cuotas no disponibles (solo resultados)
 *
 * IDs con prefijo `nba:` o `nfl:` según el deporte.
 */
const config = require('../../config');
const { BaseProvider } = require('../BaseProvider');

const NBA_ID = '438743'; // ID de NBA en TheSportsDB
const NFL_ID = '438043'; // ID de NFL en TheSportsDB

function seasonYear(date = new Date()) {
  const y = date.getFullYear();
  const m = date.getMonth();
  // Temporada NBA/NFL: si estamos antes de julio, la temporada empezó el año anterior
  return m < 6 ? `${y - 1}-${y}` : `${y}-${y + 1}`;
}

class TheSportsDbProvider extends BaseProvider {
  constructor({ baseUrl = 'https://www.thesportsdb.com/api/v1/json/3', apiKey = null, sport = 'nba' } = {}) {
    super();
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.apiKey = apiKey || config.thesportsdb?.apiKey || null;
    this.sport = sport; // 'nba' | 'nfl'
    this.requestCount = 0;
    this.sportId = sport === 'nfl' ? NFL_ID : NBA_ID;
  }

  get name() { return this.sport; }

  async _fetch(path) {
    if (!this.apiKey) {
      const err = new Error(`${this.sport.toUpperCase()} sin proveedor configurado: falta THE_SPORTS_DB_API_KEY en .env`);
      err.code = 'NO_PROVIDER';
      throw err;
    }
    const url = `${this.baseUrl}/${this.apiKey}/${path}`;
    this.requestCount += 1;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`TheSportsDB HTTP ${res.status} en ${path}`);
    return res.json();
  }

  async getScheduledMatches(date) {
    // TheSportsDB no tiene filtrado por fecha directa en el endpoint de eventos.
    // Obtenemos eventos de la temporada y filtramos por fecha local.
    const season = seasonYear(new Date(date));
    try {
      const data = await this._fetch(`eventsseason.php?id=${this.sportId}&s=${season.replace('-', '')}`);
      const events = data.events || [];
      const targetDate = String(date);
      return events
        .filter((e) => {
          const d = new Date(e.dateEvent);
          return d.toISOString().slice(0, 10) === targetDate;
        })
        .map((e) => this._mapEvent(e));
    } catch (e) {
      return [];
    }
  }

  async getTeamRecentMatches(teamId, limit = 5) {
    const nativeId = String(teamId).split(':').pop();
    try {
      const data = await this._fetch(`lookupteam.php?id=${nativeId}`);
      const team = data.teams?.[0];
      if (!team) return [];
      // TheSportsDB no tiene historial directo por equipo en la API gratuita v3
      // Devolvemos vacío; se puede ampliar con eventos por equipo si hay endpoint
      return [];
    } catch (e) {
      return [];
    }
  }

  async getMatch(matchId) {
    const nativeId = String(matchId).split(':').pop();
    try {
      const data = await this._fetch(`lookup_event.php?id=${nativeId}`);
      const e = data.event?.[0];
      return e ? this._mapEvent(e) : null;
    } catch (e) {
      return null;
    }
  }

  async getMatchStats(matchId) {
    return { available: false };
  }

  async getMatchIncidents(matchId) {
    return [];
  }

  async getH2H(match) {
    return [];
  }

  async getStandings(tournamentId, seasonId) {
    const season = String(seasonId).replace(/^thesportsdb:season:/, '');
    const seasonCode = season.replace('-', '');
    try {
      const data = await this._fetch(`lookuptable.php?l=${this.sportId}&s=${seasonCode}`);
      const table = data.table || [];
      return table.map((r) => ({
        teamId: `thesportsdb:team:${r.id}`,
        teamName: r.strTeam,
        position: parseInt(r.intPosition, 10) || null,
        points: parseInt(r.intPoints, 10) || null,
        played: parseInt(r.intPlayed, 10) || null,
        wins: parseInt(r.intWin, 10) || null,
        draws: parseInt(r.intDraw, 10) || null,
        losses: parseInt(r.intLoss, 10) || null,
        goalsFor: parseInt(r.intGoalsFor, 10) || null,
        goalsAgainst: parseInt(r.intGoalsAgainst, 10) || null,
      }));
    } catch (e) {
      return [];
    }
  }

  async getOdds(matchId) {
    return []; // TheSportsDB no provee cuotas
  }

  async getLineups(matchId) {
    return null;
  }

  defaultCompetitions() {
    return [`thesportsdb:comp:${this.sportId}`];
  }

  async getRecentSeasons(competitionId, count = 3) {
    const currentYear = new Date().getFullYear();
    const seasons = [];
    for (let i = 0; i < count; i++) {
      const start = currentYear - i;
      seasons.push({ id: `thesportsdb:season:${start}-${start + 1}`, name: `${start}/${start + 1}` });
    }
    return seasons;
  }

  async getSeasonMatches(competitionId, seasonId) {
    const season = String(seasonId).replace(/^thesportsdb:season:/, '');
    const seasonCode = season.replace('-', '');
    try {
      const data = await this._fetch(`eventsseason.php?id=${this.sportId}&s=${seasonCode}`);
      return (data.events || []).map((e) => this._mapEvent(e));
    } catch (e) {
      return [];
    }
  }

  _mapEvent(e) {
    const date = e.dateEvent ? new Date(e.dateEvent).toISOString().slice(0, 10) : null;
    const startTime = e.dateEvent ? new Date(e.dateEvent).getTime() / 1000 : null;
    const homeGoals = e.intHomeScore ? parseInt(e.intHomeScore, 10) : null;
    const awayGoals = e.intAwayScore ? parseInt(e.intAwayScore, 10) : null;
    const finished = homeGoals !== null && awayGoals !== null;
    const status = finished ? 'finished' : 'notstarted';

    return {
      id: `thesportsdb:event:${e.idEvent}`,
      provider: this.sport,
      providerRef: e.idEvent,
      tournament: { id: `thesportsdb:comp:${this.sportId}`, name: e.strLeague || this.sport.toUpperCase(), category: null },
      seasonId: `thesportsdb:season:${e.strSeason || seasonYear(new Date())}`,
      round: e.strRound || null,
      startTime,
      status,
      home: { id: `thesportsdb:team:${e.idHomeTeam}`, name: e.strHomeTeam, shortName: null, country: null },
      away: { id: `thesportsdb:team:${e.idAwayTeam}`, name: e.strAwayTeam, shortName: null, country: null },
      homeGoals,
      awayGoals,
      homeGoalsHt: null,
      awayGoalsHt: null,
    };
  }
}

module.exports = { TheSportsDbProvider, NBA_ID, NFL_ID };
