import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVeNumber, median, parseBcvHtml, pickDolarApi, parseBinanceAds,
  upsertPoint, historyFromDolarApi, mergeSeries, plausible, caracasDate, dailyChange,
} from './update-rates.mjs';

const BCV_HTML = `
<div id="euro" class="col-sm-12 col-xs-12 "><div class="field-content"><div class="row recuadrotsmc">
<div class="col-sm-6 col-xs-6"><span> EUR </span></div>
<div class="col-sm-6 col-xs-6 centrado"><strong> 1.016,30222575 </strong> </div></div></div></div>
<div id="dolar" class="col-sm-12 col-xs-12 "><div class="field-content"><div class="row recuadrotsmc">
<div class="col-sm-6 col-xs-6"><span> USD </span></div>
<div class="col-sm-6 col-xs-6 centrado"><strong> 928,54540000 </strong> </div></div></div></div>
<div class="pull-right dinpro center">Fecha Valor: <span class="date-display-single" property="dc:date"
 datatype="xsd:dateTime" content="2026-12-01T00:00:00-04:00">Martes, 01 Diciembre  2026</span></div>`;

test('parseVeNumber', () => {
  assert.equal(parseVeNumber('928,54540000'), 928.5454);
  assert.equal(parseVeNumber(' 1.016,30 '), 1016.3);
  assert.equal(parseVeNumber('1076.14'), 1076.14);
  assert.ok(Number.isNaN(parseVeNumber('abc')));
});

test('median', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.ok(Number.isNaN(median([])));
});

test('parseBcvHtml', () => {
  assert.deepEqual(parseBcvHtml(BCV_HTML), { usd: 928.5454, eur: 1016.30222575, date: '2026-12-01' });
  assert.equal(parseBcvHtml('<html>mantenimiento</html>'), null);
});

test('pickDolarApi', () => {
  const list = [
    { fuente: 'oficial', promedio: 928.5454, fechaActualizacion: '2026-11-30T00:00:00-04:00' },
    { fuente: 'paralelo', promedio: 1076.14, fechaActualizacion: '2026-11-30T12:01:43.375Z' },
  ];
  assert.deepEqual(pickDolarApi(list, 'oficial'), { value: 928.5454, date: '2026-11-30' });
  assert.equal(pickDolarApi(list, 'otro'), null);
  assert.equal(pickDolarApi(null, 'oficial'), null);
});

test('parseBinanceAds', () => {
  const json = { data: [{ adv: { price: '1080.50' } }, { adv: { price: '1079' } }, { adv: {} }, null] };
  assert.deepEqual(parseBinanceAds(json), [1080.5, 1079]);
  assert.deepEqual(parseBinanceAds({}), []);
});

test('upsertPoint reemplaza el día y ordena', () => {
  const s = [['2026-11-28', 900], ['2026-11-29', 910]];
  assert.deepEqual(upsertPoint(s, '2026-11-29', 915), [['2026-11-28', 900], ['2026-11-29', 915]]);
  assert.deepEqual(upsertPoint(s, '2026-11-27', 890)[0], ['2026-11-27', 890]);
});

test('historyFromDolarApi + mergeSeries', () => {
  const list = [
    { fuente: 'oficial', promedio: 1, fecha: '2026-01-02' },
    { fuente: 'paralelo', promedio: 2, fecha: '2026-01-02' },
    { fuente: 'oficial', promedio: 3, fecha: '2026-01-01' },
    { fuente: 'oficial', promedio: 0, fecha: '2026-01-03' },
  ];
  const h = historyFromDolarApi(list, 'oficial');
  assert.deepEqual(h, [['2026-01-01', 3], ['2026-01-02', 1]]);
  assert.deepEqual(mergeSeries(h, [['2026-01-02', 9]]), [['2026-01-01', 3], ['2026-01-02', 9]]);
});

test('plausible', () => {
  assert.ok(plausible(100, undefined));
  assert.ok(plausible(110, 100));
  assert.ok(!plausible(300, 100));
  assert.ok(!plausible(0, 100));
});

test('caracasDate', () => {
  assert.equal(caracasDate(new Date('2026-12-01T02:00:00Z')), '2026-11-30');
});

test('dailyChange', () => {
  const s = [['2026-11-29', 100], ['2026-11-30', 101], ['2026-12-01', 99.99]];
  assert.equal(dailyChange(s, '2026-11-30'), 1);
  assert.equal(dailyChange(s, '2026-12-01'), -1);
  assert.equal(dailyChange(s, '2026-11-29'), null);
  assert.equal(dailyChange(s, '2026-12-05'), null);
});
