// ¿Cuánto es? — interfaz. La lógica de cálculo vive en lib.js.
import {
  CURRENCIES, SERIES_LABEL, parseAmount, fmt, fmtPlain, fmtPct, fmtMoney, caracasToday, shortDate,
  officialNow, previousValue, usdtFor, pctChange, rateTable, convert, lastDays, weekAgo, gapSeries, dueAlerts, differential,
} from './lib.js';

/** @typedef {import('./lib.js').Cur} Cur */
/** @typedef {import('./lib.js').History} History */
/** @typedef {import('./lib.js').Rates} Rates */
/** @typedef {import('./lib.js').Alert} Alert */

const KEY = 'brujula:v1';
const CURS = /** @type {Cur[]} */ (['VES', 'USD', 'EUR', 'USDT']);
const $ = (/** @type {string} */ s) => /** @type {HTMLElement} */ (document.querySelector(s));

// ---------- estado guardado en el teléfono ----------
const defaults = {
  usdMode: /** @type {import('./lib.js').UsdMode} */ ('bcv'),
  usdtSide: /** @type {import('./lib.js').UsdtSide} */ ('avg'),
  theme: /** @type {'auto'|'light'|'dark'} */ ('auto'),
  bcvNotify: false,
  custom: '',
  from: /** @type {Cur} */ ('USD'),
  to: /** @type {Cur} */ ('VES'),
  amount: '',
  favs: /** @type {{amount:number, cur:Cur}[]} */ ([]),
  list: { cur: /** @type {Cur} */ ('USD'), items: /** @type {{id:string,name:string,qty:number,price:number}[]} */ ([]) },
  alerts: /** @type {Alert[]} */ ([]),
  recent: /** @type {{at:string,amount:number,from:Cur,to:Cur,result:number,mode:string}[]} */ ([]),
  series: /** @type {keyof History} */ ('usd_bcv'),
  range: 7,
  diff: { price: '', cur: 'USD', store: '', feeBs: '', feeUsd: '' },
  data: /** @type {{ latest: { updatedAt: string, rates: Rates } | null, history: History, fetchedAt: string|null }} */ ({
    latest: null, history: { usd_bcv: [], eur_bcv: [], usdt: [] }, fetchedAt: null,
  }),
};
/** @type {typeof defaults} */
let S;
try { S = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { S = { ...defaults }; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* sin espacio o modo privado */ } };

let online = true;

/** Puente con la app de Android (no existe en el navegador). */
// @ts-ignore
const android = /** @type {any} */ (window.BrujulaAndroid || null);
const hasNative = (/** @type {string} */ fn) => !!android && typeof android[fn] === 'function';

// ---------- tema ----------
function effectiveDark() {
  return S.theme === 'dark' || (S.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
}
function applyTheme() {
  const root = document.documentElement;
  if (S.theme === 'auto') delete root.dataset.theme; else root.dataset.theme = S.theme;
  document.querySelectorAll('#theme-seg button').forEach((b) => b.classList.toggle('on', /** @type {HTMLElement} */ (b).dataset.theme === S.theme));
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.setAttribute('title', effectiveDark() ? 'Modo claro' : 'Modo oscuro');
  if (hasNative('setDarkMode')) try { android.setDarkMode(effectiveDark()); } catch { /* nada */ }
  if (document.querySelector('#view-hist.active')) renderHist();
}

// ---------- utilidades de interfaz ----------
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), 2800);
}
async function copy(text, msg = 'Copiado') {
  try {
    if (hasNative('copy')) { android.copy(text); if (navigator.vibrate) navigator.vibrate(15); toast(msg); return; }
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.append(ta); ta.select();
    try { document.execCommand('copy'); } catch { /* nada */ }
    ta.remove();
  }
  if (navigator.vibrate) navigator.vibrate(15);
  toast(msg);
}
const esc = (/** @type {string} */ s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
const uid = () => Math.random().toString(36).slice(2, 9);
const COPY_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="2"/></svg>';

// ---------- tasas actuales ----------
function current() {
  const today = caracasToday();
  const r = S.data.latest?.rates || {};
  const h = S.data.history;
  const usd = officialNow(h.usd_bcv, r.usd_bcv, today);
  const eur = officialNow(h.eur_bcv, r.eur_bcv, today);
  return {
    today,
    usd: usd.current?.value ?? NaN,
    usdDate: usd.current?.date,
    usdNext: usd.next,
    eur: eur.current?.value ?? NaN,
    eurNext: eur.next,
    usdt: usdtFor(r.usdt, S.usdtSide),
    usdtAvg: r.usdt?.value ?? NaN,
    hasSides: Number(r.usdt?.buy) > 0 && Number(r.usdt?.sell) > 0,
    usdtRate: r.usdt,
  };
}
function table() {
  const c = current();
  return rateTable({ usd: c.usd, eur: c.eur, usdt: c.usdt }, S.usdMode, parseAmount(S.custom));
}
const usdModeLabel = () => ({ bcv: 'BCV', usdt: 'USDT', avg: 'promedio', custom: 'propia' }[S.usdMode]);

// ---------- datos ----------
async function getJson(url) {
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}
/**
 * USDT en vivo desde Binance P2P. Solo dentro de la app de Android: el navegador no deja
 * pedirle datos a Binance directamente, pero la app sí puede hacerlo desde el teléfono.
 * @returns {Promise<{ buy: number, sell: number } | null>}
 */
function liveUsdt() {
  if (!hasNative('fetchLive')) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 15000);
    // @ts-ignore
    window.__brujulaLive = (/** @type {any} */ r) => {
      clearTimeout(timer);
      resolve(r && r.ok && r.buy > 0 && r.sell > 0 ? { buy: r.buy, sell: r.sell } : null);
    };
    try { android.fetchLive(); } catch { clearTimeout(timer); resolve(null); }
  });
}

/** Mete el USDT en vivo en los datos si es razonable comparado con el del robot. */
function applyLive(/** @type {{buy:number,sell:number}} */ live) {
  const r = S.data.latest?.rates;
  if (!r) return false;
  const value = (live.buy + live.sell) / 2;
  const ref = Number(r.usdt?.value);
  if (ref > 0 && (value / ref < 0.7 || value / ref > 1.3)) return false;
  r.usdt = { value, buy: live.buy, sell: live.sell, source: 'Binance P2P (en vivo)', at: new Date().toISOString() };
  return true;
}

/** Fecha de la cifra más reciente que tenemos (robot o en vivo). */
function freshest() {
  const l = S.data.latest;
  if (!l) return null;
  const at = l.rates?.usdt?.at;
  return at && at > l.updatedAt ? at : l.updatedAt;
}

let loading = false;
async function loadData(manual = false) {
  if (loading) return;
  loading = true;
  $('#refresh').classList.add('spin');
  const prevUsdt = S.data.latest?.rates?.usdt;
  const livePromise = liveUsdt();
  let gotLive = false;
  try {
    const [latest, history] = await Promise.all([getJson('data/latest.json'), getJson('data/history.json')]);
    S.data = { latest, history: { usd_bcv: [], eur_bcv: [], usdt: [], ...history }, fetchedAt: new Date().toISOString() };
    // No perder un USDT en vivo más nuevo que el del robot.
    if (prevUsdt?.at && latest.rates?.usdt?.at && prevUsdt.at > latest.rates.usdt.at && /en vivo/.test(prevUsdt.source || '')) {
      latest.rates.usdt = prevUsdt;
    }
    online = navigator.onLine !== false;
  } catch {
    online = false;
  }
  const live = await livePromise;
  if (live && applyLive(live)) { gotLive = true; online = true; }
  save();
  loading = false;
  $('#refresh').classList.remove('spin');
  renderAll();
  checkAlerts();
  if (manual) {
    const f = freshest();
    if (!online) toast('Sin conexión: uso las últimas tasas guardadas');
    else if (gotLive) toast(`USDT en vivo: ${fmt(Number(S.data.latest?.rates?.usdt?.value))} Bs`);
    else toast(f ? `Tasas del robot de las ${new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', hour: 'numeric', minute: '2-digit' }).format(new Date(f))} (se renuevan cada 15 min)` : 'Tasas al día');
  }
}

// ---------- render: estado y tarjetas ----------
function ago(iso) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'ahora mismo';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
}
function timeStr(iso) {
  return new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}
function renderStatus() {
  const el = $('#status');
  const up = freshest();
  el.classList.remove('stale', 'offline');
  if (!up) { $('#status-text').textContent = online ? 'Cargando tasas…' : 'Sin conexión y sin tasas guardadas'; return; }
  const old = Date.now() - new Date(up).getTime() > 3 * 3600e3;
  if (!online) el.classList.add('offline'); else if (old) el.classList.add('stale');
  const sameDay = caracasToday(new Date(up)) === caracasToday();
  const when = sameDay ? new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', hour: 'numeric', minute: '2-digit' }).format(new Date(up)) : timeStr(up);
  $('#status-text').textContent = online ? `Act. ${ago(up)} · ${when}` : `Sin conexión · tasas de ${when}`;
  $('#status').title = `Última actualización: ${timeStr(up)}`;
}

function changeHtml(pct) {
  if (!Number.isFinite(pct)) return '<span class="chg flat">—</span>';
  const cls = pct > 0.005 ? 'up' : pct < -0.005 ? 'down' : 'flat';
  const arrow = cls === 'up' ? '▲' : cls === 'down' ? '▼' : '●';
  return `<span class="chg ${cls}">${arrow} ${fmt(Math.abs(pct))} %</span>`;
}
function renderRates() {
  const c = current();
  const h = S.data.history;
  const cards = [
    { k: 'usd_bcv', cls: '', label: 'Dólar BCV', v: c.usd, chg: c.usdDate ? pctChange(c.usd, previousValue(h.usd_bcv, c.usdDate)) : NaN, when: c.usdDate ? `Vigente ${shortDate(c.usdDate)}` : '' },
    { k: 'eur_bcv', cls: '', label: 'Euro BCV', v: c.eur, chg: c.usdDate ? pctChange(c.eur, previousValue(h.eur_bcv, c.usdDate)) : NaN, when: c.usdDate ? `Vigente ${shortDate(c.usdDate)}` : '' },
    { k: 'usdt', cls: 'usdt', label: 'USDT P2P', v: c.usdtAvg, chg: pctChange(c.usdtAvg, previousValue(h.usdt, c.today)), when: c.hasSides ? `C ${fmt(Number(c.usdtRate?.buy))} · V ${fmt(Number(c.usdtRate?.sell))}` : c.usdtRate?.at ? `A las ${new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', hour: 'numeric', minute: '2-digit' }).format(new Date(c.usdtRate.at))}` : '' },
  ];
  $('#rate-cards').innerHTML = cards.map((x) => `
    <button class="rate ${x.cls}" data-series="${x.k}" aria-label="${x.label}: ${fmt(x.v)} bolívares">
      <span class="label">${x.label}</span>
      <span class="val">${fmt(x.v)}</span>
      ${changeHtml(x.chg)}
      <span class="when">${x.when}</span>
    </button>`).join('');

  const nr = $('#next-rate');
  if (c.usdNext && Number.isFinite(c.usdNext.value) && c.usdNext.date) {
    nr.hidden = false;
    nr.innerHTML = `El BCV ya publicó la tasa del ${shortDate(c.usdNext.date)}: <b>${fmt(c.usdNext.value, 4)} Bs</b> (${fmtPct(pctChange(c.usdNext.value, c.usd))}). <button id="use-next">Calcular con ella</button>`;
  } else nr.hidden = true;
}

// ---------- render: calculadora ----------
function fillCurSelect(sel, value) {
  sel.innerHTML = CURS.map((c) => `<option value="${c}" ${c === value ? 'selected' : ''}>${CURRENCIES[c].short}</option>`).join('');
}
function calcResult() {
  const amt = parseAmount(S.amount);
  return { amt, res: convert(amt, S.from, S.to, table()) };
}
function renderCalc() {
  document.querySelectorAll('#usd-mode button').forEach((b) => b.classList.toggle('on', /** @type {HTMLElement} */ (b).dataset.mode === S.usdMode));
  $('#custom-rate-wrap').hidden = S.usdMode !== 'custom';
  const cc = current();
  $('#usdt-side-wrap').hidden = !cc.hasSides;
  document.querySelectorAll('#usdt-side button').forEach((b) => b.classList.toggle('on', /** @type {HTMLElement} */ (b).dataset.side === S.usdtSide));
  const { amt, res } = calcResult();
  $('#result').textContent = Number.isFinite(res) ? fmt(res) : '0,00';
  const t = table();
  $('#equiv').innerHTML = CURS.map((c) => {
    const v = Number.isFinite(amt) ? convert(amt, S.from, c, t) : NaN;
    return `<li><span class="cur-name">${CURRENCIES[c].name}${c === 'USD' ? ` <small>(tasa ${usdModeLabel()})</small>` : ''}</span>
      <span class="amt">${Number.isFinite(v) ? fmtMoney(v, c) : '—'}</span>
      <button class="copy-mini" data-copy="${Number.isFinite(v) ? fmtPlain(v) : ''}" aria-label="Copiar ${CURRENCIES[c].name}">${COPY_ICON}</button></li>`;
  }).join('');
  $('#favs-card').hidden = !S.favs.length;
  $('#favs').innerHTML = S.favs.map((f, i) => `<span class="chip"><button class="link" data-fav="${i}" style="color:inherit">${fmtMoney(f.amount, f.cur)}</button><button class="x" data-unfav="${i}" aria-label="Quitar">×</button></span>`).join('');
}
function summaryText() {
  const { amt } = calcResult();
  const t = table();
  const c = current();
  const lines = [`💱 ¿Cuánto es? · ${timeStr(new Date().toISOString())}`];
  lines.push(`${fmtMoney(amt, S.from)} equivalen a:`);
  for (const cur of CURS) if (cur !== S.from) lines.push(`• ${fmtMoney(convert(amt, S.from, cur, t), cur)}`);
  const rateLine = S.usdMode === 'custom' ? `Tasa propia ${fmt(t.USD, 2)} Bs/$` : `Dólar ${usdModeLabel()} ${fmt(t.USD, 4)} Bs`;
  lines.push(`${rateLine} · Euro BCV ${fmt(c.eur, 4)} · USDT${S.usdtSide === 'avg' ? '' : S.usdtSide === 'buy' ? ' compra' : ' venta'} ${fmt(c.usdt, 2)}`);
  return lines.join('\n');
}
let recentTimer = 0;
function scheduleRecent() {
  clearTimeout(recentTimer);
  recentTimer = window.setTimeout(addRecent, 2500);
}
function addRecent() {
  const { amt, res } = calcResult();
  if (!(amt > 0) || !Number.isFinite(res) || S.from === S.to) return;
  const top = S.recent[0];
  if (top && top.amount === amt && top.from === S.from && top.to === S.to && top.mode === S.usdMode) return;
  S.recent.unshift({ at: new Date().toISOString(), amount: amt, from: S.from, to: S.to, result: res, mode: S.usdMode });
  S.recent = S.recent.slice(0, 30);
  save();
  renderRecent();
}

// ---------- render: historial ----------
/**
 * Gráfico de línea en SVG, sin librerías.
 * @param {HTMLElement} el @param {[string, number][]} pts @param {{ fmtY: (n:number)=>string, color?: string }} o
 */
function drawChart(el, pts, o) {
  if (pts.length < 2) {
    el.innerHTML = '<div class="empty-chart">Aún no hay suficientes datos para este rango. El historial se va llenando solo.</div>';
    return;
  }
  const W = el.clientWidth || 320, H = el.clientHeight || 190, P = 6;
  const ys = pts.map((p) => p[1]);
  let min = Math.min(...ys), max = Math.max(...ys);
  if (max === min) { max += 1; min -= 1; }
  const pad = (max - min) * 0.12;
  min -= pad; max += pad;
  const x = (i) => P + (i * (W - 2 * P)) / (pts.length - 1);
  const y = (v) => P + ((max - v) * (H - 2 * P - 14)) / (max - min) + 14;
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
  const color = o.color || 'var(--coral)';
  const gid = `g${uid()}`;
  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Gráfico">
      <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".25"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path d="${line}L${x(pts.length - 1)},${H}L${x(0)},${H}Z" fill="url(#${gid})"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      <line class="cross" x1="0" x2="0" y1="10" y2="${H}" stroke="var(--muted)" stroke-dasharray="3 3" opacity="0"/>
      <circle class="pt" r="4.5" fill="${color}" stroke="var(--paper)" stroke-width="2" opacity="0"/>
    </svg><div class="tip" hidden></div>`;
  const svg = /** @type {SVGSVGElement} */ (el.querySelector('svg'));
  const tip = /** @type {HTMLElement} */ (el.querySelector('.tip'));
  const cross = /** @type {SVGLineElement} */ (el.querySelector('.cross'));
  const dot = /** @type {SVGCircleElement} */ (el.querySelector('.pt'));
  const show = (/** @type {number} */ clientX) => {
    const r = svg.getBoundingClientRect();
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(((clientX - r.left) / r.width) * (W - 2 * P) / ((W - 2 * P) / (pts.length - 1)))));
    const px = x(i), py = y(pts[i][1]);
    cross.setAttribute('x1', String(px)); cross.setAttribute('x2', String(px)); cross.setAttribute('opacity', '1');
    dot.setAttribute('cx', String(px)); dot.setAttribute('cy', String(py)); dot.setAttribute('opacity', '1');
    tip.hidden = false;
    tip.textContent = `${shortDate(pts[i][0])} · ${o.fmtY(pts[i][1])}`;
    tip.style.left = `${Math.max(60, Math.min(r.width - 60, (px / W) * r.width))}px`;
  };
  const hide = () => { tip.hidden = true; cross.setAttribute('opacity', '0'); dot.setAttribute('opacity', '0'); };
  el.onpointermove = (e) => show(e.clientX);
  el.onpointerdown = (e) => show(e.clientX);
  el.onpointerleave = hide;
}

function renderHist() {
  const c = current();
  const h = S.data.history;
  document.querySelectorAll('#series-seg button').forEach((b) => b.classList.toggle('on', /** @type {HTMLElement} */ (b).dataset.series === S.series));
  document.querySelectorAll('#range-seg button').forEach((b) => b.classList.toggle('on', Number(/** @type {HTMLElement} */ (b).dataset.range) === S.range));
  const series = h[S.series] || [];
  const nowVal = S.series === 'usd_bcv' ? c.usd : S.series === 'eur_bcv' ? c.eur : c.usdtAvg;
  const refDate = S.series === 'usdt' ? c.today : (c.usdDate || c.today);
  const pts = lastDays(series.filter((p) => p[0] <= c.today), S.range, c.today);
  $('#hist-label').textContent = SERIES_LABEL[S.series];
  $('#hist-value').textContent = `${fmt(nowVal, S.series === 'usdt' ? 2 : 4)} Bs`;
  drawChart($('#chart'), pts, { fmtY: (v) => `${fmt(v)} Bs` });

  const daily = pctChange(nowVal, previousValue(series, refDate));
  const weekly = pctChange(nowVal, weekAgo(series, c.today));
  const ys = pts.map((p) => p[1]);
  const rangePct = pts.length ? pctChange(nowVal, pts[0][1]) : NaN;
  const cls = (/** @type {number} */ n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');
  $('#hist-stats').innerHTML = [
    ['Variación diaria', fmtPct(daily), cls(daily)],
    ['Variación semanal', fmtPct(weekly), cls(weekly)],
    [`En ${S.range === 365 ? '1 año' : `${S.range} días`}`, fmtPct(rangePct), cls(rangePct)],
    ['Mín – máx', ys.length ? `${fmt(Math.min(...ys))} – ${fmt(Math.max(...ys))}` : '—', ''],
  ].map(([k, v, cl]) => `<div class="stat"><div class="k">${k}</div><div class="v ${cl}">${v}</div></div>`).join('');

  // brecha
  const gapNow = pctChange(c.usdtAvg, c.usd);
  $('#gap').innerHTML = `<span class="pct">${fmtPct(gapNow)}</span><span class="muted">${fmt(c.usdtAvg - c.usd)} Bs más por cada dólar en USDT</span>`;
  const gpts = lastDays(gapSeries(h.usd_bcv, h.usdt).filter((p) => p[0] <= c.today), S.range, c.today);
  drawChart($('#gap-chart'), gpts, { fmtY: (v) => fmtPct(v, 1), color: 'var(--chart-2)' });

  // tabla de días
  const days = [...new Set([...h.usd_bcv, ...h.usdt].map((p) => p[0]))].filter((d) => d <= c.today).sort().reverse().slice(0, 10);
  const mu = new Map(h.usd_bcv), me = new Map(h.eur_bcv), mt = new Map(h.usdt);
  $('#days').innerHTML = days.length
    ? `<tr><th>Día</th><th>Dólar BCV</th><th>Euro BCV</th><th>USDT</th></tr>${days.map((d) => `<tr><td>${shortDate(d)}</td><td>${mu.has(d) ? fmt(/** @type {number} */ (mu.get(d))) : '—'}</td><td>${me.has(d) ? fmt(/** @type {number} */ (me.get(d))) : '—'}</td><td>${mt.has(d) ? fmt(/** @type {number} */ (mt.get(d))) : '—'}</td></tr>`).join('')}`
    : '<tr><td class="muted">El historial se llenará en la próxima actualización.</td></tr>';
}

// ---------- render: lista ----------
function listTotal() {
  return S.list.items.reduce((s, it) => s + it.qty * it.price, 0);
}
function renderList() {
  fillCurSelect($('#list-cur'), S.list.cur);
  const cur = S.list.cur;
  $('#items').innerHTML = S.list.items.map((it) => `
    <li data-id="${it.id}">
      <div class="name">${esc(it.name || 'Monto')}<div class="sub">${fmt(it.qty, it.qty % 1 ? 2 : 0)} × ${fmtMoney(it.price, cur)}</div></div>
      <span class="qty"><button data-q="-1" aria-label="Menos">−</button><span>${fmt(it.qty, it.qty % 1 ? 2 : 0)}</span><button data-q="1" aria-label="Más">+</button></span>
      <span class="line">${fmtMoney(it.qty * it.price, cur)}</span>
      <button class="del" data-del aria-label="Quitar">×</button>
    </li>`).join('');
  $('#items-empty').hidden = S.list.items.length > 0;
  const total = listTotal();
  const t = table();
  $('#list-totals').innerHTML = CURS.map((c) => {
    const v = convert(total, cur, c, t);
    return `<li><span class="cur-name">${CURRENCIES[c].name}${c === 'USD' ? ` <small>(tasa ${usdModeLabel()})</small>` : ''}</span><span class="amt">${fmtMoney(v, c)}</span><button class="copy-mini" data-copy="${fmtPlain(v)}" aria-label="Copiar">${COPY_ICON}</button></li>`;
  }).join('');
}
function listText() {
  const cur = S.list.cur;
  const t = table();
  const total = listTotal();
  const lines = ['🧾 Lista · ¿Cuánto es?'];
  for (const it of S.list.items) lines.push(`• ${it.name || 'Monto'}: ${fmt(it.qty, it.qty % 1 ? 2 : 0)} × ${fmtMoney(it.price, cur)} = ${fmtMoney(it.qty * it.price, cur)}`);
  lines.push('Total:');
  for (const c of CURS) lines.push(`  ${fmtMoney(convert(total, cur, c, t), c)}`);
  lines.push(`Dólar ${usdModeLabel()} ${fmt(t.USD, 4)} Bs`);
  return lines.join('\n');
}

// ---------- render: más ----------
function renderDiff() {
  const c = current();
  const d = S.diff;
  const r = differential({
    price: parseAmount(d.price), cur: /** @type {'USD'|'VES'} */ (d.cur), storeRate: parseAmount(d.store),
    feeBs: parseAmount(d.feeBs), feeUsd: parseAmount(d.feeUsd),
  }, { usd: c.usd, usdt: c.usdt });
  const el = $('#diff');
  if (!r) { el.innerHTML = '<p class="muted small">Escribe un precio para comparar.</p>'; return; }
  el.innerHTML = `
    <div class="opt ${r.best === 'bs' ? 'best' : ''}"><div><div class="t">Pagar en bolívares</div><div class="d">${fmt(r.payBs.bs)} Bs a ${fmt(r.rate, 2)} Bs/$</div></div><div class="c">${fmt(r.payBs.usdtCost)} USDT</div></div>
    <div class="opt ${r.best === 'usd' ? 'best' : ''}"><div><div class="t">Pagar en $ / USDT</div><div class="d">${fmt(r.payUsd.usd)} $ con comisión</div></div><div class="c">${fmt(r.payUsd.usdtCost)} USDT</div></div>
    <p class="verdict">${r.best === 'equal' ? 'Da lo mismo cómo pagues.'
      : `Te conviene pagar en ${r.best === 'bs' ? 'bolívares' : 'dólares/USDT'}: ahorras ${fmt(r.savings)} USDT (${fmt(r.savingsPct, 1)} %).`}</p>
    <p class="muted small">Calculado con USDT ${({ avg: 'promedio', buy: 'compra', sell: 'venta' })[S.usdtSide]} a ${fmt(c.usdt)} Bs: lo que te cuesta conseguir los bolívares.</p>`;
}

function renderAlerts() {
  $('#alerts').innerHTML = S.alerts.map((a) => `
    <li class="${a.fired ? 'fired' : ''}" data-id="${a.id}">
      <span class="txt">${SERIES_LABEL[a.series]} ${a.dir === 'above' ? 'sube de' : 'baja de'} <b>${fmt(a.value)} Bs</b>${a.fired ? ` · avisado ${timeStr(a.fired)}` : ''}</span>
      ${a.fired ? '<button class="link" data-rearm>Reactivar</button>' : ''}
      <button class="del" data-del aria-label="Borrar alerta">×</button>
    </li>`).join('') || '<li class="muted small">No tienes alertas.</li>';
  const nb = $('#notif-btn');
  nb.hidden = hasNative('requestNotifications') || !('Notification' in window) || Notification.permission !== 'default' || !S.alerts.length;
  $('#bcv-notify-wrap').hidden = !hasNative('saveAlerts');
  /** @type {HTMLInputElement} */ ($('#bcv-notify')).checked = S.bcvNotify;
}

function renderRecent() {
  $('#recent').innerHTML = S.recent.map((r, i) => `
    <li data-i="${i}"><span class="txt">${fmtMoney(r.amount, r.from)} → <b>${fmtMoney(r.result, r.to)}</b><div class="when">${timeStr(r.at)} · tasa ${({ bcv: 'BCV', usdt: 'USDT', avg: 'promedio', custom: 'propia' })[r.mode] || r.mode}</div></span></li>`).join('');
  $('#recent-empty').hidden = S.recent.length > 0;
}

function renderSources() {
  const r = S.data.latest?.rates;
  if (!r) { $('#sources').innerHTML = ''; return; }
  const usdt = r.usdt;
  $('#sources').innerHTML = [
    r.usd_bcv && `<li>Dólar: <b>${fmt(r.usd_bcv.value, 4)} Bs</b> · ${esc(r.usd_bcv.source || '')}</li>`,
    r.eur_bcv && `<li>Euro: <b>${fmt(r.eur_bcv.value, 4)} Bs</b> · ${esc(r.eur_bcv.source || '')}</li>`,
    usdt && `<li>USDT: <b>${fmt(usdt.value)} Bs</b>${usdt.buy && usdt.sell ? ` (compra ${fmt(usdt.buy)} · venta ${fmt(usdt.sell)})` : ''} · ${esc(usdt.source || '')}</li>`,
  ].filter(Boolean).join('');
}

function renderAll() {
  renderStatus();
  renderRates();
  renderCalc();
  renderList();
  renderDiff();
  renderAlerts();
  renderRecent();
  renderSources();
  if ($('#view-hist').classList.contains('active')) renderHist();
}

// ---------- alertas ----------
async function syncAlertsToWorker() {
  if (hasNative('saveAlerts')) {
    try { android.saveAlerts(JSON.stringify({ alerts: S.alerts, bcvNotify: S.bcvNotify })); } catch { /* nada */ }
  }
  try {
    const cache = await caches.open('brujula-state');
    await cache.put('./__alerts', new Response(JSON.stringify(S.alerts), { headers: { 'Content-Type': 'application/json' } }));
  } catch { /* sin caché disponible */ }
}
async function pullFiredFromWorker() {
  if (hasNative('getFired')) {
    try {
      /** @type {Record<string,string>} */
      const fired = JSON.parse(android.getFired() || '{}');
      let changed = false;
      for (const a of S.alerts) if (!a.fired && fired[a.id]) { a.fired = fired[a.id]; changed = true; }
      if (changed) { save(); renderAlerts(); }
    } catch { /* nada */ }
  }
  try {
    const cache = await caches.open('brujula-state');
    const res = await cache.match('./__fired');
    if (!res) return;
    /** @type {Record<string,string>} */
    const fired = await res.json();
    let changed = false;
    for (const a of S.alerts) if (!a.fired && fired[a.id]) { a.fired = fired[a.id]; changed = true; }
    if (changed) { save(); renderAlerts(); }
  } catch { /* nada */ }
}
async function checkAlerts() {
  const c = current();
  const due = dueAlerts(S.alerts, { usd_bcv: c.usd, eur_bcv: c.eur, usdt: c.usdtAvg });
  if (!due.length) return;
  const now = new Date().toISOString();
  const msgs = due.map((a) => {
    a.fired = now;
    const v = a.series === 'usd_bcv' ? c.usd : a.series === 'eur_bcv' ? c.eur : c.usdtAvg;
    return `${SERIES_LABEL[a.series]} ${a.dir === 'above' ? 'subió' : 'bajó'} a ${fmt(v)} Bs (tu alerta: ${fmt(a.value)})`;
  });
  save();
  renderAlerts();
  syncAlertsToWorker();
  const banner = $('#alert-banner');
  banner.hidden = false;
  banner.innerHTML = `<div><span>🔔 ${esc(msgs.join(' · '))}</span><button aria-label="Cerrar">×</button></div>`;
  if (hasNative('notify')) {
    for (const m of msgs) try { android.notify('¿Cuánto es?', m); } catch { /* el banner ya avisa */ }
  } else if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      for (const m of msgs) await reg.showNotification('¿Cuánto es?', { body: m, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: m });
    } catch { /* el banner ya avisa */ }
  }
}
async function enablePeriodicSync() {
  try {
    const reg = await navigator.serviceWorker.ready;
    // @ts-ignore: API disponible en Chrome Android con la app instalada
    if (!reg.periodicSync) return;
    // @ts-ignore
    const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
    // @ts-ignore
    if (st.state === 'granted') await reg.periodicSync.register('brujula-rates', { minInterval: 60 * 60 * 1000 });
  } catch { /* no soportado */ }
}

// ---------- eventos ----------
function switchView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('on', /** @type {HTMLElement} */ (b).dataset.view === name));
  window.scrollTo({ top: 0 });
  if (name === 'hist') renderHist();
  if (name === 'more') pullFiredFromWorker();
}

/** Pasa la tasa propia al widget calculadora de Android (0 la borra). */
function syncCustomToWidget() {
  if (!hasNative('setCustomRate')) return;
  const n = parseAmount(S.custom);
  try { android.setCustomRate(String(n > 0 ? n : 0)); } catch { /* nada */ }
}

/** Si en el widget se fijó una tasa propia, la app la adopta (el widget guarda siempre la última). */
function adoptCustomFromWidget() {
  if (!hasNative('getCustomRate')) return;
  let n = NaN;
  try { n = Number(android.getCustomRate()); } catch { /* nada */ }
  if (!(n > 0) || Math.abs(n - parseAmount(S.custom)) < 1e-6) return;
  S.custom = fmtPlain(n, 4).replace(/0+$/, '').replace(/,$/, '');
  save();
}

function bind() {
  adoptCustomFromWidget();
  const amount = /** @type {HTMLInputElement} */ ($('#amount'));
  const from = /** @type {HTMLSelectElement} */ ($('#from'));
  const to = /** @type {HTMLSelectElement} */ ($('#to'));
  const custom = /** @type {HTMLInputElement} */ ($('#custom-rate'));
  amount.value = S.amount;
  custom.value = S.custom;
  fillCurSelect(from, S.from);
  fillCurSelect(to, S.to);

  amount.addEventListener('input', () => { S.amount = amount.value; save(); renderCalc(); scheduleRecent(); });
  from.addEventListener('change', () => { S.from = /** @type {Cur} */ (from.value); if (S.from === S.to) { S.to = S.from === 'VES' ? 'USD' : 'VES'; fillCurSelect(to, S.to); } save(); renderCalc(); });
  to.addEventListener('change', () => { S.to = /** @type {Cur} */ (to.value); if (S.from === S.to) { S.from = S.to === 'VES' ? 'USD' : 'VES'; fillCurSelect(from, S.from); } save(); renderCalc(); });
  custom.addEventListener('input', () => { S.custom = custom.value; save(); syncCustomToWidget(); renderCalc(); renderList(); });

  $('#swap').addEventListener('click', () => {
    const { res } = calcResult();
    [S.from, S.to] = [S.to, S.from];
    if (Number.isFinite(res) && res > 0) { S.amount = fmtPlain(res); amount.value = S.amount; }
    fillCurSelect(from, S.from); fillCurSelect(to, S.to);
    save(); renderCalc();
  });
  $('#clear').addEventListener('click', () => { S.amount = ''; amount.value = ''; save(); renderCalc(); amount.focus(); });
  $('#copy-amount').addEventListener('click', () => {
    const { res } = calcResult();
    if (!Number.isFinite(res)) return toast('Escribe un monto');
    addRecent();
    copy(fmtPlain(res), `Copiado: ${fmtPlain(res)}`);
  });
  $('#copy-summary').addEventListener('click', () => {
    if (!(calcResult().amt > 0)) return toast('Escribe un monto');
    addRecent();
    copy(summaryText(), 'Resumen copiado, listo para WhatsApp');
  });
  $('#save-fav').addEventListener('click', () => {
    const amt = parseAmount(S.amount);
    if (!(amt > 0)) return toast('Escribe un monto para guardarlo');
    if (!S.favs.some((f) => f.amount === amt && f.cur === S.from)) S.favs.unshift({ amount: amt, cur: S.from });
    S.favs = S.favs.slice(0, 12);
    save(); renderCalc(); toast('Guardado en frecuentes');
  });
  $('#favs').addEventListener('click', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (t.dataset.unfav) { S.favs.splice(Number(t.dataset.unfav), 1); save(); renderCalc(); return; }
    if (t.dataset.fav) {
      const f = S.favs[Number(t.dataset.fav)];
      S.amount = fmtPlain(f.amount); amount.value = S.amount; S.from = f.cur;
      if (S.to === S.from) S.to = S.from === 'VES' ? 'USD' : 'VES';
      fillCurSelect(from, S.from); fillCurSelect(to, S.to); save(); renderCalc();
    }
  });
  $('#usd-mode').addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('button');
    if (!b) return;
    S.usdMode = /** @type {any} */ (b.dataset.mode);
    save(); renderCalc(); renderList();
    if (S.usdMode === 'custom') custom.focus();
  });
  $('#usdt-side').addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('button');
    if (!b) return;
    S.usdtSide = /** @type {any} */ (b.dataset.side);
    save(); renderCalc(); renderList(); renderDiff();
  });
  $('#next-rate').addEventListener('click', (e) => {
    if (/** @type {HTMLElement} */ (e.target).id !== 'use-next') return;
    const n = current().usdNext;
    if (!n) return;
    S.usdMode = 'custom'; S.custom = fmtPlain(n.value, 4); custom.value = S.custom;
    save(); syncCustomToWidget(); renderCalc(); toast('Calculando con la próxima tasa BCV');
  });
  document.body.addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('[data-copy]');
    if (b && /** @type {HTMLElement} */ (b).dataset.copy) copy(/** @type {string} */ (/** @type {HTMLElement} */ (b).dataset.copy), `Copiado: ${/** @type {HTMLElement} */ (b).dataset.copy}`);
  });
  $('#rate-cards').addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('.rate');
    if (!b) return;
    S.series = /** @type {any} */ (/** @type {HTMLElement} */ (b).dataset.series);
    save(); switchView('hist');
  });

  // pestañas
  document.querySelector('.tabbar')?.addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('button');
    if (b?.dataset.view) switchView(b.dataset.view);
  });
  $('#refresh').addEventListener('click', () => loadData(true));
  $('#theme-toggle').addEventListener('click', () => {
    S.theme = effectiveDark() ? 'light' : 'dark';
    save(); applyTheme();
  });
  $('#theme-seg').addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('button');
    if (!b) return;
    S.theme = /** @type {any} */ (b.dataset.theme);
    save(); applyTheme();
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.theme === 'auto') applyTheme(); });
  $('#bcv-notify').addEventListener('change', () => {
    S.bcvNotify = /** @type {HTMLInputElement} */ ($('#bcv-notify')).checked;
    save(); syncAlertsToWorker();
    if (S.bcvNotify && hasNative('requestNotifications')) try { android.requestNotifications(); } catch { /* nada */ }
  });

  // historial
  $('#series-seg').addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('button');
    if (b) { S.series = /** @type {any} */ (b.dataset.series); save(); renderHist(); }
  });
  $('#range-seg').addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('button');
    if (b) { S.range = Number(b.dataset.range); save(); renderHist(); }
  });
  let rt = 0;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = window.setTimeout(() => { if ($('#view-hist').classList.contains('active')) renderHist(); }, 150); });

  // lista
  const listCur = /** @type {HTMLSelectElement} */ ($('#list-cur'));
  listCur.addEventListener('change', () => { S.list.cur = /** @type {Cur} */ (listCur.value); save(); renderList(); });
  $('#add-item').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = /** @type {HTMLInputElement} */ ($('#item-name'));
    const qty = /** @type {HTMLInputElement} */ ($('#item-qty'));
    const price = /** @type {HTMLInputElement} */ ($('#item-price'));
    const p = parseAmount(price.value);
    const q = parseAmount(qty.value);
    if (!(p > 0)) return toast('Escribe un precio válido');
    S.list.items.push({ id: uid(), name: name.value.trim().slice(0, 60), qty: q > 0 ? q : 1, price: p });
    name.value = ''; price.value = ''; qty.value = '1';
    save(); renderList(); price.focus();
  });
  $('#items').addEventListener('click', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    const li = t.closest('li');
    if (!li) return;
    const it = S.list.items.find((x) => x.id === li.dataset.id);
    if (!it) return;
    if (t.hasAttribute('data-del')) S.list.items = S.list.items.filter((x) => x !== it);
    else if (t.dataset.q) { it.qty = Math.max(0, it.qty + Number(t.dataset.q)); if (it.qty === 0) S.list.items = S.list.items.filter((x) => x !== it); }
    else return;
    save(); renderList();
  });
  $('#copy-list').addEventListener('click', () => (S.list.items.length ? copy(listText(), 'Lista copiada') : toast('La lista está vacía')));
  $('#clear-list').addEventListener('click', () => {
    if (!S.list.items.length) return;
    if (confirm('¿Vaciar la lista?')) { S.list.items = []; save(); renderList(); }
  });

  // diferencial
  /** @type {[string, keyof typeof S.diff][]} */
  const diffFields = [['#d-price', 'price'], ['#d-cur', 'cur'], ['#d-store', 'store'], ['#d-fee-bs', 'feeBs'], ['#d-fee-usd', 'feeUsd']];
  for (const [sel, key] of diffFields) {
    const el = /** @type {HTMLInputElement} */ ($(sel));
    el.value = S.diff[key];
    el.addEventListener('input', () => { S.diff[key] = el.value; save(); renderDiff(); });
  }

  // alertas
  $('#alert-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = parseAmount(/** @type {HTMLInputElement} */ ($('#a-value')).value);
    if (!(v > 0)) return toast('Escribe un valor en Bs');
    S.alerts.push({
      id: uid(),
      series: /** @type {any} */ (/** @type {HTMLSelectElement} */ ($('#a-series')).value),
      dir: /** @type {any} */ (/** @type {HTMLSelectElement} */ ($('#a-dir')).value),
      value: v,
      fired: null,
    });
    /** @type {HTMLInputElement} */ ($('#a-value')).value = '';
    save(); renderAlerts(); syncAlertsToWorker();
    toast('Alerta creada');
    if (hasNative('requestNotifications')) {
      try { android.requestNotifications(); } catch { /* nada */ }
    } else if ('Notification' in window && Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch { /* nada */ }
      renderAlerts(); enablePeriodicSync();
    }
    checkAlerts();
  });
  $('#alerts').addEventListener('click', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    const li = t.closest('li');
    const a = S.alerts.find((x) => x.id === li?.dataset.id);
    if (!a) return;
    if (t.hasAttribute('data-del')) S.alerts = S.alerts.filter((x) => x !== a);
    else if (t.hasAttribute('data-rearm')) a.fired = null;
    else return;
    save(); renderAlerts(); syncAlertsToWorker();
  });
  $('#notif-btn').addEventListener('click', async () => {
    try { await Notification.requestPermission(); } catch { /* nada */ }
    renderAlerts(); enablePeriodicSync();
  });
  $('#alert-banner').addEventListener('click', (e) => {
    if (/** @type {HTMLElement} */ (e.target).tagName === 'BUTTON') $('#alert-banner').hidden = true;
  });

  // conversiones recientes
  $('#recent').addEventListener('click', (e) => {
    const li = /** @type {HTMLElement} */ (e.target).closest('li');
    if (!li?.dataset.i) return;
    const r = S.recent[Number(li.dataset.i)];
    S.amount = fmtPlain(r.amount); S.from = r.from; S.to = r.to;
    if (r.mode !== 'custom') S.usdMode = /** @type {any} */ (r.mode);
    amount.value = S.amount; fillCurSelect(from, S.from); fillCurSelect(to, S.to);
    save(); switchView('calc'); renderCalc();
  });
  $('#clear-history').addEventListener('click', () => { S.recent = []; save(); renderRecent(); });

  // instalar
  /** @type {any} */
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('#install-btn').hidden = false; });
  $('#install-btn').addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice;
    deferred = null; $('#install-btn').hidden = true;
  });
  const standalone = window.matchMedia('(display-mode: standalone)').matches || /** @type {any} */ (navigator).standalone;
  if (standalone || android || /BrujulaApp/.test(navigator.userAgent)) $('#install-card').hidden = true;
  else if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
    $('#install-text').innerHTML = 'En iPhone: abre esta página en Safari, toca <b>Compartir</b> y luego <b>Agregar a inicio</b>.';
  }

  // refresco automático
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    const before = S.custom;
    adoptCustomFromWidget();
    if (S.custom !== before) { /** @type {HTMLInputElement} */ ($('#custom-rate')).value = S.custom; renderCalc(); renderList(); }
    loadData();
  });
  window.addEventListener('online', () => loadData());
  window.addEventListener('offline', () => { online = false; renderStatus(); });
  setInterval(() => { if (!document.hidden) loadData(); }, 5 * 60 * 1000);
  setInterval(renderStatus, 60 * 1000);
}

// ---------- arranque ----------
bind();
applyTheme();
renderAll();
{
  const h = location.hash.replace('#', '');
  if (['calc', 'hist', 'list', 'more'].includes(h)) switchView(h);
}
loadData();
syncAlertsToWorker();
pullFiredFromWorker();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(() => enablePeriodicSync()).catch(() => { /* sin modo offline */ });
}
