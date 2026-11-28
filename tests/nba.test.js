'use strict';
/**
 * Pruebas sintéticas de NBA (solo en tests/, sin datos inventados en producción).
 * Verifican que el proveedor NBA rechaza explícitamente cuando no hay
 * credenciales configuradas, en lugar de devolver datos vacíos en silencio.
 */
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const { NbaProvider } = require('../backend/providers/nba/client');

test('NBA getScheduledMatches lanza error NO_PROVIDER si no hay API key', async () => {
  const p = new NbaProvider();
  p.apiKey = null;
  await assert.rejects(
    () => p.getScheduledMatches('2026-12-01'),
    (e) => e.code === 'NO_PROVIDER' && /falta NBA_API_KEY/i.test(e.message)
  );
});

test('NBA getTeamRecentMatches lanza error NO_PROVIDER si no hay API key', async () => {
  const p = new NbaProvider();
  p.apiKey = null;
  await assert.rejects(
    () => p.getTeamRecentMatches('nba:team:lakers', 5),
    (e) => e.code === 'NO_PROVIDER'
  );
});

test('NBA getMatchStats lanza error NO_PROVIDER si no hay API key', async () => {
  const p = new NbaProvider();
  p.apiKey = null;
  await assert.rejects(
    () => p.getMatchStats('nba:game:12345'),
    (e) => e.code === 'NO_PROVIDER'
  );
});
