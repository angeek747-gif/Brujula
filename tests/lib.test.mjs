import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAmount, fmtPlain, rateTable, convert, officialNow, previousValue, weekAgo,
  lastDays, gapSeries, dueAlerts, differential,
} from '../lib.js';

test('parseAmount entiende formatos venezolanos', () => {
  assert.equal(parseAmount('1.234,56'), 1234.56);
  assert.equal(parseAmount('1234,56'), 1234.56);
  assert.equal(parseAmount('1234.56'), 1234.56);
  assert.equal(parseAmount('1,234.56'), 1234.56);
  assert.equal(parseAmount('1.500'), 1500);
  assert.equal(parseAmount('2.5'), 2.5);
  assert.equal(parseAmount('1.000.000'), 1000000);
  assert.equal(parseAmount(' 100 $'), 100);
  assert.ok(Number.isNaN(parseAmount('')));
  assert.ok(Number.isNaN(parseAmount('abc')));
});

test('fmtPlain para bancos', () => {
  assert.equal(fmtPlain(92854.539), '92854,54');
});

test('rateTable y convert', () => {
  const base = { usd: 100, eur: 110, usdt: 120 };
  assert.equal(rateTable(base, 'bcv', NaN).USD, 100);
  assert.equal(rateTable(base, 'usdt', NaN).USD, 120);
  assert.equal(rateTable(base, 'avg', NaN).USD, 110);
  assert.equal(rateTable(base, 'custom', 130).USD, 130);
  assert.equal(rateTable(base, 'custom', NaN).USD, 100);
  const t = rateTable(base, 'bcv', NaN);
  assert.equal(convert(10, 'USD', 'VES', t), 1000);
  assert.equal(convert(1200, 'VES', 'USDT', t), 10);
  assert.ok(Math.abs(convert(11, 'EUR', 'USD', t) - 12.1) < 1e-9);
  assert.ok(Number.isNaN(convert(NaN, 'USD', 'VES', t)));
});

test('officialNow separa vigente y próxima', () => {
  const series = [['2026-11-27', 900], ['2026-11-30', 920], ['2026-12-01', 930]];
  const r = officialNow(series, { value: 930, date: '2026-12-01' }, '2026-11-30');
  assert.equal(r.current?.value, 920);
  assert.equal(r.next?.value, 930);
  const r2 = officialNow(series, { value: 920, date: '2026-11-30' }, '2026-11-30');
  assert.equal(r2.current?.value, 920);
  assert.equal(r2.next?.value, 930);
});

test('previousValue, weekAgo, lastDays', () => {
  const s = [['2026-11-20', 1], ['2026-11-23', 2], ['2026-11-29', 3], ['2026-11-30', 4]];
  assert.equal(previousValue(s, '2026-11-30'), 3);
  assert.equal(weekAgo(s, '2026-11-30'), 2);
  assert.equal(lastDays(s, 7, '2026-11-30').length, 2);
});

test('gapSeries usa la última oficial conocida', () => {
  const g = gapSeries([['2026-11-28', 100]], [['2026-11-28', 110], ['2026-11-29', 120]]);
  assert.deepEqual(g.map((p) => Math.round(p[1])), [10, 20]);
});

test('dueAlerts', () => {
  const a = [
    { id: '1', series: 'usdt', dir: 'above', value: 1000 },
    { id: '2', series: 'usdt', dir: 'below', value: 1000 },
    { id: '3', series: 'usdt', dir: 'above', value: 1000, fired: 'x' },
  ];
  assert.deepEqual(dueAlerts(/** @type {any} */ (a), { usdt: 1050 }).map((x) => x.id), ['1']);
});

test('differential: pagar en Bs a BCV conviene si el USDT está por encima', () => {
  const r = differential({ price: 10, cur: 'USD', storeRate: NaN, feeBs: 0, feeUsd: 0 }, { usd: 100, usdt: 125 });
  assert.equal(r?.best, 'bs');
  assert.equal(r?.payBs.usdtCost, 8);
  assert.equal(r?.payUsd.usdtCost, 10);
  const r2 = differential({ price: 10, cur: 'USD', storeRate: 130, feeBs: 0, feeUsd: 0 }, { usd: 100, usdt: 125 });
  assert.equal(r2?.best, 'usd');
  assert.equal(differential({ price: 0, cur: 'USD', storeRate: 0, feeBs: 0, feeUsd: 0 }, { usd: 1, usdt: 1 }), null);
});

test('officialNow detecta la próxima tasa en el historial', () => {
  const r = officialNow([['2026-11-30', 920], ['2026-12-01', 930]], { value: 920, date: '2026-11-30' }, '2026-11-30');
  assert.equal(r.current?.value, 920);
  assert.equal(r.next?.value, 930);
});

test('usdtFor elige compra, venta o promedio', async () => {
  const { usdtFor } = await import('../lib.js');
  const r = { value: 100, buy: 101, sell: 99 };
  assert.equal(usdtFor(r, 'buy'), 101);
  assert.equal(usdtFor(r, 'sell'), 99);
  assert.equal(usdtFor(r, 'avg'), 100);
  assert.equal(usdtFor({ value: 100, buy: null, sell: null }, 'buy'), 100);
  assert.ok(Number.isNaN(usdtFor(undefined, 'avg')));
});
