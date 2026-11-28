'use strict';
const config = require('../config');
/**
 * Tarjetas = amarillas + rojas mostradas (cada tarjeta cuenta 1).
 * Limitación conocida: no se modela todavía al árbitro (Fase 3).
 */
const { countModel } = require('./countModel');

const CARD_LINES = [2.5, 3.5, 4.5, 5.5];

function cardsForecast(home, away, h2h) {
  // Usar tarjetas por sede (venue) cuando estén disponibles, si no caer a globales
  const homeFor = home.venue?.cardsFor ?? home.cards.for;
  const homeAgainst = home.venue?.cardsAgainst ?? home.cards.against;
  const homeN = home.venue?.statsN ?? home.cards.n;
  const awayFor = away.venue?.cardsFor ?? away.cards.for;
  const awayAgainst = away.venue?.cardsAgainst ?? away.cards.against;
  const awayN = away.venue?.statsN ?? away.cards.n;
  return countModel(home, away, h2h.avgCards, h2h.cardsN, CARD_LINES, 'cards', config.model, {
    homeFor, homeAgainst, homeN, awayFor, awayAgainst, awayN,
  });
}

module.exports = { cardsForecast, CARD_LINES };
