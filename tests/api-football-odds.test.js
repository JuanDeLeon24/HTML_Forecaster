'use strict';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ApiFootballProvider } = require('../backend/providers/apiFootball/client');

const bet = (name, values) => ({ name, values: values.map(([value, odd]) => ({ value, odd: String(odd) })) });

function providerWith(bets) {
  const provider = new ApiFootballProvider({ apiKey: 'test', http: {} });
  provider.get = async () => ({ response: [{ bookmakers: [{ id: 7, name: 'Test Book', bets }] }] });
  return provider;
}

test('getOdds acepta solo los mercados de partido completo', async () => {
  const provider = providerWith([
    bet('Match Winner', [['Home', 2.0], ['Draw', 3.2], ['Away', 3.8]]),
    bet('Second Half Winner', [['Home', 3.8], ['Draw', 2.6], ['Away', 2.1]]),
    bet('Goals Over/Under', [['Over 2.5', 1.9], ['Under 2.5', 1.9]]),
    bet('Goals Over/Under First Half', [['Over 2.5', 4.33], ['Under 2.5', 1.2]]),
    bet('Goals Over/Under - Second Half', [['Over 2.5', 3.25], ['Under 2.5', 1.33]]),
    bet('Goals Over/Under Home', [['Over 2.5', 5.0], ['Under 2.5', 1.15]]),
    bet('Both Teams Score', [['Yes', 1.8], ['No', 2.0]]),
    bet('Both Teams Score - First Half', [['Yes', 3.4], ['No', 1.3]]),
    bet('Double Chance', [['Home/Draw', 1.3], ['Home/Away', 1.3], ['Draw/Away', 1.4]]),
    bet('Double Chance - First Half', [['Home/Draw', 1.6], ['Home/Away', 1.5], ['Draw/Away', 1.2]]),
  ]);

  const rows = await provider.getOdds('api-football:event:1');
  const by = (market) => rows.filter((r) => r.market === market);

  assert.deepEqual(by('OU').map((r) => [r.selection, r.line, r.decimalOdds]), [
    ['over', 2.5, 1.9],
    ['under', 2.5, 1.9],
  ]);
  assert.deepEqual(by('BTTS').map((r) => [r.selection, r.decimalOdds]), [['yes', 1.8], ['no', 2.0]]);
  assert.deepEqual(by('DC').map((r) => [r.selection, r.decimalOdds]), [['1X', 1.3], ['12', 1.3], ['X2', 1.4]]);
  assert.deepEqual(by('1X2').map((r) => [r.selection, r.decimalOdds]), [['1', 2.0], ['X', 3.2], ['2', 3.8]]);
});

test('getOdds no inventa OU de partido completo si solo hay mercados por periodo', async () => {
  const provider = providerWith([
    bet('Match Winner', [['Home', 2.0], ['Draw', 3.2], ['Away', 3.8]]),
    bet('Goals Over/Under First Half', [['Over 2.5', 4.33], ['Under 2.5', 1.2]]),
    bet('Goals Over/Under - Second Half', [['Over 2.5', 3.25], ['Under 2.5', 1.33]]),
  ]);

  const rows = await provider.getOdds('api-football:event:2');
  assert.equal(rows.filter((r) => r.market === 'OU').length, 0);
  assert.equal(rows.filter((r) => r.market === '1X2').length, 3);
});

test('getOdds descarta un mercado OU incompleto', async () => {
  const provider = providerWith([
    bet('Match Winner', [['Home', 2.0], ['Draw', 3.2], ['Away', 3.8]]),
    bet('Goals Over/Under', [['Over 2.5', 1.9]]),
  ]);

  const rows = await provider.getOdds('api-football:event:3');
  assert.equal(rows.filter((r) => r.market === 'OU').length, 0);
  assert.equal(rows.filter((r) => r.market === '1X2').length, 3);
});
