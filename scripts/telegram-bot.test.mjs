import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNum, parseAlert, handleMessage, evaluate, buildCtx, emptyState } from './telegram-bot.mjs';

const ctx = {
  usd: 928.5454, eur: 1016.3, usdt: 1048, usdtBuy: 1049, usdtSell: 1047,
  bcvDate: '2026-12-01', bcvValue: 930, eurValueOnBcvDate: 1012.5, today: '2026-11-30', updatedAt: '',
};

test('parseNum', () => {
  assert.equal(parseNum('1.050,50'), 1050.5);
  assert.equal(parseNum('1100'), 1100);
  assert.equal(parseNum('1.100'), 1100);
  assert.equal(parseNum('1100.5'), 1100.5);
});

test('parseAlert entiende varias formas', () => {
  assert.deepEqual(parseAlert('usdt > 1100'), { series: 'usdt', dir: 'above', value: 1100 });
  assert.deepEqual(parseAlert('usdt>1100'), { series: 'usdt', dir: 'above', value: 1100 });
  assert.deepEqual(parseAlert('Dólar baja de 900'), { series: 'usd_bcv', dir: 'below', value: 900 });
  assert.deepEqual(parseAlert('euro sube 1.050,50'), { series: 'eur_bcv', dir: 'above', value: 1050.5 });
  assert.equal(parseAlert('usdt'), null);
  assert.equal(parseAlert('oro > 5'), null);
});

test('el primer /start se queda con el bot y otros quedan fuera', () => {
  const st = emptyState();
  const r1 = handleMessage(st, { chat: { id: 1 }, text: '/start' }, ctx, null);
  assert.equal(st.chatId, 1);
  assert.match(r1[0].text, /tuyo/);
  const r2 = handleMessage(st, { chat: { id: 2 }, text: '/tasas' }, ctx, null);
  assert.equal(r2[0].text, 'Este bot es privado.');
});

test('crear, listar y borrar alertas', () => {
  const st = { ...emptyState(), chatId: 1 };
  handleMessage(st, { chat: { id: 1 }, text: '/alerta usdt > 1100' }, ctx, null);
  handleMessage(st, { chat: { id: 1 }, text: '/alerta dolar < 900' }, ctx, null);
  assert.equal(st.alerts.length, 2);
  assert.match(handleMessage(st, { chat: { id: 1 }, text: '/alertas' }, ctx, null)[0].text, /1\. USDT/);
  handleMessage(st, { chat: { id: 1 }, text: '/borrar 1' }, ctx, null);
  assert.deepEqual(st.alerts.map((a) => a.id), [2]);
  handleMessage(st, { chat: { id: 1 }, text: '/borrar todas' }, ctx, null);
  assert.equal(st.alerts.length, 0);
});

test('evaluate avisa nueva tasa BCV solo cuando cambia', () => {
  const st = emptyState();
  assert.deepEqual(evaluate(st, ctx), []);
  assert.equal(st.lastBcvDate, '2026-12-01');
  const st2 = { ...emptyState(), lastBcvDate: '2026-11-30' };
  const out = evaluate(st2, ctx);
  assert.equal(out.length, 1);
  assert.match(out[0], /01\/12/);
  assert.equal(evaluate(st2, ctx).length, 0);
});

test('evaluate dispara y borra alertas cumplidas', () => {
  const st = { ...emptyState(), lastBcvDate: '2026-12-01', alerts: [
    { id: 1, series: 'usdt', dir: 'above', value: 1000 },
    { id: 2, series: 'usdt', dir: 'above', value: 2000 },
  ] };
  const out = evaluate(st, ctx);
  assert.equal(out.length, 1);
  assert.deepEqual(st.alerts.map((a) => a.id), [2]);
});

test('buildCtx separa vigente y próxima', () => {
  const latest = { updatedAt: 'x', rates: {
    usd_bcv: { value: 928.5, date: '2026-11-30' }, eur_bcv: { value: 1016, date: '2026-11-30' },
    usdt: { value: 1048, buy: 1049, sell: 1047 },
  } };
  const history = { usd_bcv: [['2026-11-30', 928.5], ['2026-12-01', 930]], eur_bcv: [['2026-12-01', 1012]] };
  const c = buildCtx(latest, history, '2026-11-30');
  assert.equal(c.usd, 928.5);
  assert.equal(c.bcvDate, '2026-12-01');
  assert.equal(c.bcvValue, 930);
  assert.equal(c.eurValueOnBcvDate, 1012);
});
