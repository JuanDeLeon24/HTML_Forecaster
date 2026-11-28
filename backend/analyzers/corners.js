'use strict';
const config = require('../config');
const { countModel } = require('./countModel');

const CORNER_LINES = [7.5, 8.5, 9.5, 10.5, 11.5];

function cornersForecast(home, away, h2h) {
  // Usar corners por sede (venue) cuando estén disponibles, si no caer a globales
  const homeFor = home.venue?.cornersFor ?? home.corners.for;
  const homeAgainst = home.venue?.cornersAgainst ?? home.corners.against;
  const homeN = home.venue?.statsN ?? home.corners.n;
  const awayFor = away.venue?.cornersFor ?? away.corners.for;
  const awayAgainst = away.venue?.cornersAgainst ?? away.corners.against;
  const awayN = away.venue?.statsN ?? away.corners.n;
  return countModel(home, away, h2h.avgCorners, h2h.cornersN, CORNER_LINES, 'corners', config.model, {
    homeFor, homeAgainst, homeN, awayFor, awayAgainst, awayN,
  });
}

module.exports = { cornersForecast, CORNER_LINES };
