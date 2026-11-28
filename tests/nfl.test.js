'use strict';
/**
 * Pruebas sintéticas de NFL (solo en tests/, sin datos inventados en producción).
 * Verifican que el proveedor NFL rechaza explícitamente cuando no hay
 * credenciales configuradas, en lugar de devolver datos vacíos en silencio.
 */
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const { NflProvider } = require('../backend/providers/nfl/client');

test('NFL getScheduledMatches lanza error NO_PROVIDER si no hay API key', async () => {
  const p = new NflProvider();
  p.apiKey = null;
  await assert.rejects(
    () => p.getScheduledMatches('2026-12-01'),
    (e) => e.code === 'NO_PROVIDER' && /falta NFL_API_KEY/i.test(e.message)
  );
});

test('NFL getTeamRecentMatches lanza error NO_PROVIDER si no hay API key', async () => {
  const p = new NflProvider();
  p.apiKey = null;
  await assert.rejects(
    () => p.getTeamRecentMatches('nfl:team:cowboys', 5),
    (e) => e.code === 'NO_PROVIDER'
  );
});

test('NFL getMatchStats lanza error NO_PROVIDER si no hay API key', async () => {
  const p = new NflProvider();
  p.apiKey = null;
  await assert.rejects(
    () => p.getMatchStats('nfl:game:12345'),
    (e) => e.code === 'NO_PROVIDER'
  );
});
