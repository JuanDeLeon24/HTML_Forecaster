'use strict';
/**
 * Proveedor Multi-Fuente - Intenta obtener datos de múltiples proveedores
 * en orden de prioridad. Usa la primera fuente que tenga datos válidos.
 *
 * Esto permite que el sistema no dependa de una sola fuente de datos.
 * Si una fuente falla (cuota agotada, sin conexión, etc.), automáticamente
 * intenta la siguiente.
 *
 * Configuración en .env:
 *   MULTI_PROVIDER_ORDER=api-football,football-data,football-data-co-uk,sofascore
 *   MULTI_PROVIDER_PRIMARY=api-football
 */
const config = require('../../config');
const { BaseProvider } = require('../BaseProvider');

class MultiProvider extends BaseProvider {
  constructor({ providers = null, order = null, ...rest } = {}) {
    super();
    this.name = 'multi';
    this.requestCount = 0;
    
    // Orden de proveedores a intentar (de prioridad alta a baja)
    this.providerOrder = order || [
      'api-football',
      'football-data-co-uk',
      'football-data',
      'sofascore',
      'thesportsdb',
    ];
    
    // Proveedores instanciados
    this.providers = [];
    
    // Inicializar proveedores
    this._initProviders(providers);
  }

  _initProviders(providers = null) {
    const registry = {
      sofascore: () => require('../sofascore/client').SofascoreProvider(),
      'football-data': () => require('../footballData/client').FootballDataProvider(),
      'football-data-co-uk': () => require('../footballDataCoUk/client').FootballDataCoUkProvider(),
      'api-football': () => require('../apiFootball/client').ApiFootballProvider(),
      thesportsdb: () => require('../thesportsdb/client').TheSportsDbProvider(),
      wplay: () => require('../wplay/client').WplayProvider(),
    };

    const order = this.providerOrder;
    for (const name of order) {
      if (registry[name]) {
        try {
          const provider = registry[name]();
          provider._sourceName = name; // Marcar el nombre del proveedor
          this.providers.push(provider);
        } catch (err) {
          console.warn(`[multi] No se pudo inicializar proveedor ${name}:`, err.message);
        }
      }
    }

    // Si no se pudieron cargar proveedores, al menos intentar con uno vacío para evitar errores
    if (this.providers.length === 0) {
      console.warn('[multi] No se pudo cargar ningún proveedor, usando proveedor vacío');
      this.providers.push(new class extends BaseProvider {
        constructor() { super(); this.name = 'empty'; }
        async getScheduledMatches() { return []; }
        async getTeamRecentMatches() { return []; }
        async getMatchStats() { return { available: false }; }
        async getMatch() { return null; }
        async getH2H() { return []; }
        async getStandings() { return []; }
        async getOdds() { return []; }
        async getMatchIncidents() { return []; }
        async getLineups() { return null; }
        async getRecentSeasons() { return []; }
        async getSeasonMatches() { return []; }
        defaultCompetitions() { return []; }
      }());
    }
  }

  async getScheduledMatches(date) {
    // Intentar cada proveedor en orden hasta encontrar uno que devuelva datos
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const matches = await provider.getScheduledMatches(date);
        if (matches && matches.length > 0) {
          console.log(`[multi] Proveedor ${provider.name} devolvió ${matches.length} partidos`);
          return matches;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getScheduledMatches:`, err.message);
      }
    }
    // Si ningún proveedor devolvió datos, devolver array vacío
    return [];
  }

  async getTeamRecentMatches(teamId, limit = 5) {
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const matches = await provider.getTeamRecentMatches(teamId, limit);
        if (matches && matches.length > 0) {
          return matches;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getTeamRecentMatches:`, err.message);
      }
    }
    return [];
  }

  async getMatch(matchId) {
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const match = await provider.getMatch(matchId);
        if (match) {
          return match;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getMatch:`, err.message);
      }
    }
    return null;
  }

  async getMatchStats(matchId) {
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const stats = await provider.getMatchStats(matchId);
        if (stats && stats.available) {
          return stats;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getMatchStats:`, err.message);
      }
    }
    return { available: false };
  }

  async getMatchIncidents(matchId) {
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const incidents = await provider.getMatchIncidents(matchId);
        if (incidents && incidents.length > 0) {
          return incidents;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getMatchIncidents:`, err.message);
      }
    }
    return [];
  }

  async getH2H(match) {
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const h2h = await provider.getH2H(match);
        if (h2h && h2h.length > 0) {
          return h2h;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getH2H:`, err.message);
      }
    }
    return [];
  }

  async getStandings(tournamentId, seasonId) {
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const standings = await provider.getStandings(tournamentId, seasonId);
        if (standings && standings.length > 0) {
          return standings;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getStandings:`, err.message);
      }
    }
    return [];
  }

  async getOdds(matchId) {
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const odds = await provider.getOdds(matchId);
        if (odds && odds.length > 0) {
          return odds;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getOdds:`, err.message);
      }
    }
    return [];
  }

  async getLineups(matchId) {
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const lineups = await provider.getLineups(matchId);
        if (lineups) {
          return lineups;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getLineups:`, err.message);
      }
    }
    return null;
  }

  async getRecentSeasons(competitionId, count = 2) {
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const seasons = await provider.getRecentSeasons(competitionId, count);
        if (seasons && seasons.length > 0) {
          return seasons;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getRecentSeasons:`, err.message);
      }
    }
    return [];
  }

  async getSeasonMatches(competitionId, seasonId) {
    for (const provider of this.providers) {
      try {
        this.requestCount++;
        const matches = await provider.getSeasonMatches(competitionId, seasonId);
        if (matches && matches.length > 0) {
          return matches;
        }
      } catch (err) {
        console.warn(`[multi] Proveedor ${provider.name} falló en getSeasonMatches:`, err.message);
      }
    }
    return [];
  }

  defaultCompetitions() {
    // Devolver competiciones de todos los proveedores
    const comps = [];
    for (const provider of this.providers) {
      try {
        const comps = provider.defaultCompetitions();
        if (comps && comps.length > 0) {
          comps.push(...comps);
        }
      } catch (err) {
        // Ignorar errores de proveedores individuales
      }
    }
    return comps;
  }

  get providerName() {
    // Devolver el nombre del último proveedor que tuvo éxito
    // Esto es informativo para depuración
    return this.name;
  }

  get providerNames() {
    return this.providers.map(p => p.name || p.constructor.name);
  }
}

module.exports = { MultiProvider };