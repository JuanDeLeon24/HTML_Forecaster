'use strict';
/**
 * Proveedor Wplay (apuestas en vivo Colombia).
 *
 * Hace login automático con tus credenciales (WPLAY_EMAIL / WPLAY_PASSWORD en .env)
 * y extrae cuotas en vivo de los partidos que configuraste en WPLAY_LIVE_EVENT_IDS.
 *
 * ⚠️ IMPORTANTE:
 *   - Tus credenciales NUNCA se guardan en este archivo ni se suben a GitHub.
 *   - Configúralas en C:\Users\sebas\OneDrive\Escritorio\HTML_Forecaster\.env
 *   - Wplay puede tener protecciones anti-bot; si falla, usa el login manual.
 *
 * IDs de evento conocidos (ejemplo): 34122057 = Toulouse vs Rennes
 * Para encontrar más IDs, abre la URL del partido en Wplay y copia el número de la ruta.
 */
const config = require('../../config');
const { BaseProvider } = require('../BaseProvider');

const WPLAY_BASE = config.wplay.baseUrl.replace(/\/$/, '');
const LOGIN_URL = config.wplay.loginUrl.replace(/\/$/, '');

/**
 * Cliente HTTP simple con manejo de cookies (jar en memoria).
 * Usa node:fetch (disponible en Node >= 18).
 */
class WplayHttpClient {
  constructor() {
    this.cookies = new Map(); // name -> value
    this.loggedIn = false;
  }

  async fetch(url, options = {}) {
    const headers = { ...options.headers };
    // Añadir cookies guardadas
    if (this.cookies.size > 0) {
      const cookieStr = [...this.cookies.entries()]
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      headers['Cookie'] = cookieStr;
    }
    const res = await fetch(url, { ...options, headers });
    // Guardar cookies de la respuesta
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      for (const part of setCookie.split(',')) {
        const kv = part.split(';')[0].trim();
        const eq = kv.indexOf('=');
        if (eq > 0) {
          this.cookies.set(kv.slice(0, eq), kv.slice(eq + 1));
        }
      }
    }
    return res;
  }

  async postJson(url, body) {
    return this.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async getText(url) {
    return this.fetch(url, { headers: { Accept: 'text/html,application/xhtml+xml' } });
  }
}

class WplayProvider extends BaseProvider {
  constructor({ baseUrl = WPLAY_BASE, loginUrl = LOGIN_URL, email, password, liveEventIds = [], http } = {}) {
    super();
    this.baseUrl = baseUrl;
    this.loginUrl = loginUrl;
    this.email = email ?? config.wplay.email;
    this.password = password ?? config.wplay.password;
    this.liveEventIds = liveEventIds;
    this.http = http ?? new WplayHttpClient();
    this._loginPromise = null;
  }

  get name() { return 'wplay'; }

  /** Asegura que hay sesión activa (login si es necesario). */
  async ensureLogin() {
    if (this.http.loggedIn) return;
    if (this._loginPromise) return this._loginPromise;
    this._loginPromise = (async () => {
      if (!this.email || !this.password) {
        throw new Error('Wplay sin credenciales: configura WPLAY_EMAIL y WPLAY_PASSWORD en .env');
      }
      try {
        const res = await this.http.postJson(this.loginUrl, {
          email: this.email,
          password: this.password,
        });
        if (res.ok) {
          this.http.loggedIn = true;
          console.log('[Wplay] Login exitoso');
        } else {
          const text = await res.text().catch(() => '');
          throw new Error(`Wplay login falló: HTTP ${res.status} ${text.slice(0, 200)}`);
        }
      } catch (err) {
        this._loginPromise = null;
        throw err;
      }
    })();
    return this._loginPromise;
  }

  /** Extrae cuotas de una página de partido de Wplay. */
  async _extractOddsFromHtml(html, eventId) {
    const out = [];
    const text = typeof html === 'string' ? html : await html.text();

    // Buscar patrones de cuotas en el HTML (formato típico: "★ Toulouse 2.30")
    const patterns = [
      // 1X2: Equipo Nombre Cuota
      /(Toulouse|Rennes|Empate|Draw|Home|Away|1|X|2)\s*([\d]{1,2}\.\d{2})/gi,
      // Formato con estrella: ★ Toulouse 2.30
      /★\s*([^\d]{2,30}?)\s*([\d]{1,2}\.\d{2})/gi,
    ];

    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const name = match[1].trim();
        const odd = parseFloat(match[2]);
        if (!isNaN(odd) && odd > 1.01 && odd < 100) {
          out.push({ name, odd });
        }
      }
    }

    // Deduplicar por nombre (mantener la primera)
    const seen = new Set();
    const unique = [];
    for (const o of out) {
      const key = o.name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(o);
      }
    }

    // Mapear a mercados canónicos
    const mapped = [];
    for (const o of unique) {
      const n = o.name.toLowerCase();
      if (n.includes('toulouse') || n === '1' || n.includes('home')) {
        mapped.push({ market: '1X2', selection: '1', line: 0, decimalOdds: o.odd, source: 'wplay' });
      } else if (n.includes('rennes') || n === '2' || n.includes('away')) {
        mapped.push({ market: '1X2', selection: '2', line: 0, decimalOdds: o.odd, source: 'wplay' });
      } else if (n.includes('empate') || n === 'x' || n === 'draw') {
        mapped.push({ market: '1X2', selection: 'X', line: 0, decimalOdds: o.odd, source: 'wplay' });
      }
    }

    return mapped;
  }

  async getScheduledMatches(date) {
    // Wplay se usa principalmente para cuotas en vivo de eventos específicos
    await this.ensureLogin();
    const matches = [];
    for (const eventId of this.liveEventIds) {
      try {
        const url = `${this.baseUrl}/es/e/${eventId}`;
        const res = await this.http.getText(url);
        this.requestCount += 1;
        if (!res.ok) continue;
        const odds = await this._extractOddsFromHtml(res, eventId);
        if (odds.length > 0) {
          matches.push({
            id: `wplay:event:${eventId}`,
            provider: 'wplay',
            providerRef: eventId,
            tournament: { id: 'wplay:comp:ligue1', name: 'Ligue 1', category: 'Francia' },
            seasonId: 'wplay:season:2026-27',
            round: null,
            startTime: Math.floor(Date.now() / 1000),
            status: 'inprogress',
            home: { id: 'wplay:team:home', name: 'Home', shortName: null, country: null },
            away: { id: 'wplay:team:away', name: 'Away', shortName: null, country: null },
            homeGoals: null, awayGoals: null,
            odds,
          });
        }
      } catch (err) {
        console.warn(`[Wplay] Error extrayendo evento ${eventId}:`, err.message);
      }
    }
    return matches;
  }

  async getTeamRecentMatches(teamId, limit = 5) {
    await this.ensureLogin();
    return []; // Wplay scraping no expone historial fácilmente sin más endpoints
  }

  async getMatch(matchId) {
    await this.ensureLogin();
    const eventId = String(matchId).split(':').pop();
    try {
      const url = `${this.baseUrl}/es/e/${eventId}`;
      const res = await this.http.getText(url);
      this.requestCount += 1;
      if (!res.ok) return null;
      const odds = await this._extractOddsFromHtml(res, eventId);
      return { id: matchId, provider: 'wplay', providerRef: eventId, odds };
    } catch (err) {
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
    return [];
  }

  async getOdds(matchId) {
    await this.ensureLogin();
    const eventId = String(matchId).split(':').pop();
    try {
      const url = `${this.baseUrl}/es/e/${eventId}`;
      const res = await this.http.getText(url);
      this.requestCount += 1;
      if (!res.ok) return [];
      return this._extractOddsFromHtml(res, eventId);
    } catch (err) {
      return [];
    }
  }

  async getLineups(matchId) {
    return null;
  }

  defaultCompetitions() {
    return ['wplay:comp:ligue1'];
  }

  async getRecentSeasons(competitionId, count = 2) {
    return [
      { id: 'wplay:season:2026-27', name: '2026/27' },
      { id: 'wplay:season:2025-26', name: '2025/26' },
    ];
  }

  async getSeasonMatches(competitionId, seasonId) {
    return [];
  }
}

module.exports = { WplayProvider };
