'use strict';
// Disabled until a documented, authorized structured data feed is available.
// Never fabricate a fixture, infer selections from HTML, or authenticate automatically.
const { BaseProvider } = require('../BaseProvider');
class WplayProvider extends BaseProvider {
  get name() { return 'wplay'; }
  async getScheduledMatches() { throw new Error('Wplay: fuente deshabilitada; no hay feed estructurado autorizado configurado.'); }
  async getMatch() { return null; }
  async getOdds() { return []; }
  async getTeamRecentMatches() { return []; }
}
module.exports = { WplayProvider };
