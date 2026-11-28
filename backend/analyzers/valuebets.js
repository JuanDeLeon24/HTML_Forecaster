'use strict';
/**
 * Valor esperado frente a cuotas reales del mercado (si existen).
 *   EV = p · cuota − 1
 *   Probabilidad implícita sin margen: (1/cuota) / Σ(1/cuota) del mercado
 *   Kelly fraccional (¼) como referencia de gestión de riesgo, nunca como consejo.
 *   CLV (Closing Line Value): mide si la cuota se movió a favor o en contra.
 *     CLV > 0: la cuota cerró más baja que la apertura (valor capturado).
 *     CLV < 0: la cuota cerró más alta (valor perdido).
 */

function impliedNoVig(oddsRows) {
  // 1X2 sin margen: base para derivar la Doble Oportunidad sin margen
  const oneX2 = oddsRows.filter((o) => o.market === '1X2');
  let base = null;
  if (oneX2.length === 3) {
    const s3 = oneX2.reduce((a, r) => a + 1 / r.decimal_odds, 0);
    base = Object.fromEntries(oneX2.map((r) => [r.selection, (1 / r.decimal_odds) / s3]));
  }
  // Base para apertura y cierre si existen
  let openingBase = null;
  if (oneX2.length === 3 && oneX2.every((r) => r.opening_odds !== null && r.opening_odds > 0)) {
    const s3o = oneX2.reduce((a, r) => a + 1 / r.opening_odds, 0);
    openingBase = Object.fromEntries(oneX2.map((r) => [r.selection, (1 / r.opening_odds) / s3o]));
  }
  let closingBase = null;
  if (oneX2.length === 3 && oneX2.every((r) => r.closing_odds !== null && r.closing_odds > 0)) {
    const s3c = oneX2.reduce((a, r) => a + 1 / r.closing_odds, 0);
    closingBase = Object.fromEntries(oneX2.map((r) => [r.selection, (1 / r.closing_odds) / s3c]));
  }
  const groups = new Map();
  for (const o of oddsRows) {
    const key = `${o.market}|${o.line}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  }
  const out = new Map();
  for (const rows of groups.values()) {
    const complete = rows[0].market === 'DC' ? false : true; // DC no es un mercado de suma 1
    const s = rows.reduce((a, r) => a + 1 / r.decimal_odds, 0);
    const so = complete ? rows.reduce((a, r) => a + (r.opening_odds ? 1 / r.opening_odds : 0), 0) : 0;
    const sc = complete ? rows.reduce((a, r) => a + (r.closing_odds ? 1 / r.closing_odds : 0), 0) : 0;
    for (const r of rows) {
      let nv = complete && s > 0 ? (1 / r.decimal_odds) / s : null;
      if (r.market === 'DC' && base) nv = r.selection === '1X' ? base['1'] + base.X : r.selection === 'X2' ? base.X + base['2'] : base['1'] + base['2'];
      let openingNv = null;
      if (complete && so > 0 && r.opening_odds) openingNv = (1 / r.opening_odds) / so;
      if (r.market === 'DC' && openingBase) openingNv = r.selection === '1X' ? openingBase['1'] + openingBase.X : r.selection === 'X2' ? openingBase.X + openingBase['2'] : openingBase['1'] + openingBase['2'];
      let closingNv = null;
      if (complete && sc > 0 && r.closing_odds) closingNv = (1 / r.closing_odds) / sc;
      if (r.market === 'DC' && closingBase) closingNv = r.selection === '1X' ? closingBase['1'] + closingBase.X : r.selection === 'X2' ? closingBase.X + closingBase['2'] : closingBase['1'] + closingBase['2'];
      // CLV: diferencia entre probabilidad implícita de cierre y apertura (sin margen)
      // CLV > 0 = la cuota cerró más baja que la apertura → valor capturado
      let clv = null;
      if (openingNv !== null && closingNv !== null) {
        clv = closingNv - openingNv;
      }
      out.set(`${r.market}|${r.selection}|${r.line}`, {
        odds: r.decimal_odds,
        openingOdds: r.opening_odds ?? null,
        closingOdds: r.closing_odds ?? null,
        implied: 1 / r.decimal_odds,
        impliedNoVig: nv,
        openingImplied: r.opening_odds ? 1 / r.opening_odds : null,
        closingImplied: r.closing_odds ? 1 / r.closing_odds : null,
        openingImpliedNoVig: openingNv,
        closingImpliedNoVig: closingNv,
        clv,
        overround: complete ? s - 1 : null,
      });
    }
  }
  return out;
}

function valueOf(probability, odds) {
  const ev = probability * odds - 1;
  const b = odds - 1;
  const kelly = b > 0 ? Math.max(0, (b * probability - (1 - probability)) / b) : 0;
  return { ev, kellyQuarter: kelly / 4 };
}

module.exports = { impliedNoVig, valueOf };
