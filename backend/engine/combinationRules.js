'use strict';
/**
 * Reglas de compatibilidad para combinaciones de apuestas.
 * Algunas combinaciones de mercados del mismo partido son rechazadas por las casas
 * de apuestas porque están correlacionadas (apuestas "interrelacionadas").
 *
 * Reglas:
 * - Mismo mercado: NO se pueden combinar (ej: 1 y 2 de 1X2, over 2.5 y under 3.5)
 * - 1X2 + OU: Correlacionadas (si gana local es más probable que haya goles)
 * - 1X2 + BTTS: Correlacionadas
 * - DC + OU: Correlacionadas
 * - OU + BTTS: Correlacionadas (si hay muchos goles es más probable que ambos anoten)
 * - 1X2 + TEAM_OU: Correlacionadas
 * - DC + TEAM_OU: Correlacionadas
 *
 * Combinaciones SEGURAS (generalmente aceptadas por casas de apuestas):
 * - 1X2 + CORNERS (no correlacionadas directamente)
 * - 1X2 + CARDS (no correlacionadas directamente)
 * - DC + CORNERS (no correlacionadas directamente)
 * - DC + CARDS (no correlacionadas directamente)
 * - OU + CORNERS (baja correlación)
 * - OU + CARDS (baja correlación)
 * - BTTS + CORNERS (baja correlación)
 * - BTTS + CARDS (baja correlación)
 * - CORNERS + CARDS (baja correlación)
 * - TEAM_OU + CORNERS (baja correlación)
 * - TEAM_OU + CARDS (baja correlación)
 */

const FAMILY = { '1X2': 'result', DC: 'result', OU: 'goals', BTTS: 'btts', TEAM_OU: 'teamgoals', CORNERS: 'corners', CARDS: 'cards' };

// Familias que NO se pueden combinar entre sí (correlacionadas)
const INCOMPATIBLE_FAMILIES = {
  '1X2': ['1X2', 'DC', 'OU', 'BTTS', 'TEAM_OU'],
  'DC': ['1X2', 'DC', 'OU', 'BTTS', 'TEAM_OU'],
  'OU': ['1X2', 'DC', 'OU', 'BTTS', 'TEAM_OU'],
  'BTTS': ['1X2', 'DC', 'OU', 'BTTS'],
  'TEAM_OU': ['1X2', 'DC', 'OU', 'TEAM_OU'],
  'CORNERS': [], // Corners son bastante independientes
  'CARDS': [], // Tarjetas son bastante independientes
};

// Combinaciones específicamente prohibidas (market + selection específicos)
const INCOMPATIBLE_SPECIFIC = [
  // No permitir 1 y 2 del mismo partido (imposible que ambos ganen)
  { market: '1X2', selection: '1', incompatibleWith: [{ market: '1X2', selection: '2' }] },
  { market: '1X2', selection: '2', incompatibleWith: [{ market: '1X2', selection: '1' }] },
  // No permitir over y under de la misma línea
  { market: 'OU', selection: 'over', incompatibleWith: [{ market: 'OU', selection: 'under', line: 2.5 }] },
  { market: 'OU', selection: 'under', incompatibleWith: [{ market: 'OU', selection: 'over', line: 2.5 }] },
];

function getFamily(market) {
  return FAMILY[market] || market;
}

function areFamiliesIncompatible(market1, market2) {
  const f1 = getFamily(market1);
  const f2 = getFamily(market2);
  return INCOMPATIBLE_FAMILIES[f1]?.includes(f2) || INCOMPATIBLE_FAMILIES[f2]?.includes(f1);
}

function areLegsIncompatible(leg1, leg2) {
  // Mismo mercado exacto = siempre incompatible (no puedes apostar a 1 y 2 al mismo tiempo)
  if (leg1.market === leg2.market && leg1.selection === leg2.selection && leg1.line === leg2.line) {
    return { incompatible: true, reason: 'Selección duplicada' };
  }

  // Misma selección exacta = duplicada
  if (leg1.market === leg2.market && leg1.selection === leg2.selection && leg1.line === leg2.line) {
    return { incompatible: true, reason: 'Selección duplicada' };
  }

  // Verificar incompatibilidades específicas
  for (const rule of INCOMPATIBLE_SPECIFIC) {
    if (leg1.market === rule.market && leg1.selection === rule.selection && (!rule.line || leg1.line === rule.line)) {
      const match = rule.incompatibleWith.find(r => 
        leg2.market === r.market && leg2.selection === r.selection && (!r.line || leg2.line === r.line)
      );
      if (match) {
        return { incompatible: true, reason: `Selecciones correlacionadas: ${leg1.market} ${leg1.selection} y ${leg2.market} ${leg2.selection}` };
      }
    }
  }

  // Verificar familias incompatibles
  if (areFamiliesIncompatible(leg1.market, leg2.market)) {
    return { incompatible: true, reason: `Mercados correlacionados: ${leg1.market} y ${leg2.market} no se pueden combinar en apuesta múltiple` };
  }

  return { incompatible: false };
}

/**
 * Valida una lista de piernas y devuelve cuáles son incompatibles.
 * @param {Array} legs - Array de { market, selection, line }
 * @returns {Array} Lista de incompatibilidades encontradas
 */
function validateCombination(legs) {
  const issues = [];
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) {
      const result = areLegsIncompatible(legs[i], legs[j]);
      if (result.incompatible) {
        issues.push({
          leg1: legs[i],
          leg2: legs[j],
          reason: result.reason,
        });
      }
    }
  }
  return issues;
}

/**
 * Filtra combinaciones que contengan piernas incompatibles.
 * @param {Array} combos - Array de combinaciones { legs: [...] }
 * @returns {Array} Solo combinaciones válidas
 */
function filterIncompatibleCombinations(combos) {
  return combos.filter(combo => {
    const legs = combo.legs || [];
    const issues = validateCombination(legs);
    return issues.length === 0;
  });
}

/**
 * Marca combinaciones con su nivel de riesgo para el usuario.
 * @param {Array} combos - Array de combinaciones
 * @returns {Array} Con campo riskLevel agregado
 */
function annotateCombinationRisk(combos) {
  return combos.map(combo => {
    const legs = combo.legs || [];
    const issues = validateCombination(legs);
    
    let riskLevel = 'low';
    let riskReason = '';
    
    if (issues.length > 0) {
      // Si hay incompatibilidades directas, es alto riesgo
      riskLevel = 'high';
      riskReason = issues.map(i => i.reason).join(', ');
    } else {
      // Verificar si hay combinaciones potencialmente correlacionadas pero no prohibidas
      const has1X2 = legs.some(l => l.market === '1X2');
      const hasOU = legs.some(l => l.market === 'OU');
      const hasBTTS = legs.some(l => l.market === 'BTTS');
      
      if ((has1X2 && hasOU) || (has1X2 && hasBTTS) || (hasOU && hasBTTS)) {
        riskLevel = 'medium';
        riskReason = 'Combinación de mercados relacionados - revisar reglas de la casa de apuestas';
      }
    }
    
    return {
      ...combo,
      riskLevel,
      riskReason,
      compatibilityIssues: issues,
    };
  });
}

module.exports = { 
  FAMILY, 
  getFamily, 
  areFamiliesIncompatible, 
  areLegsIncompatible, 
  validateCombination, 
  filterIncompatibleCombinations, 
  annotateCombinationRisk,
  INCOMPATIBLE_FAMILIES,
  INCOMPATIBLE_SPECIFIC,
};