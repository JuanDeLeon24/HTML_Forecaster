'use strict';
/**
 * Registro de proveedores. Para añadir una fuente nueva:
 *   1. Crear providers/<nombre>/client.js extendiendo BaseProvider.
 *   2. Registrarla aquí.
 *   3. DATA_PROVIDER=<nombre> en .env (y opcionalmente FALLBACK_PROVIDER=<otro>).
 */
const config = require('../config');
const { SofascoreProvider } = require('./sofascore/client');
const { FootballDataProvider } = require('./footballData/client');
const { ApiFootballProvider } = require('./apiFootball/client');
const { FootballDataCoUkProvider } = require('./footballDataCoUk/client');
const { TheSportsDbProvider } = require('./thesportsdb/client');
const { WplayProvider } = require('./wplay/client');
const { MultiProvider } = require('./multi/client');
const { FailoverProvider } = require('./fallback');

const registry = {
  sofascore: () => new SofascoreProvider(),
  'football-data': () => new FootballDataProvider(),
  'football-data-co-uk': () => new FootballDataCoUkProvider(),
  'api-football': () => new ApiFootballProvider(),
  thesportsdb: () => new TheSportsDbProvider(),
  wplay: () => new WplayProvider(),
  multi: () => new MultiProvider(),
};

let current = null;
let override = null;
function getProvider(name = config.provider) {
  if (override) return override;
  if (current && current.key === name) return current;
  const factory = Object.hasOwn(registry,name)?registry[name]:null;
  if (!factory) throw new Error(`Proveedor desconocido: ${name}. Disponibles: ${Object.keys(registry).join(', ')}`);
  const primary = factory();
  const fb = config.fallbackProvider && config.fallbackProvider !== name ? (Object.hasOwn(registry,config.fallbackProvider)?registry[config.fallbackProvider]:null) : null;
  current = fb ? new FailoverProvider([primary, fb()]) : primary;
  current.key = name;
  return current;
}
/** Fija un proveedor concreto (archivo único, pruebas o importación desde archivo). */
function setProvider(p) { override = p; }

module.exports = { getProvider, setProvider, registry };
