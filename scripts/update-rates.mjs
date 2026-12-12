// Robot de tasas de ¿Cuánto es? (se ejecuta cada 15 min en GitHub Actions).
// Corre en GitHub Actions (Node 22, sin dependencias) y escribe:
//   data/latest.json  -> últimas tasas + hora de actualización
//   data/history.json -> una cifra por día y por tasa (para los gráficos)
//
// Fuentes, en orden de preferencia:
//   Dólar y euro oficiales: bcv.org.ve  -> respaldo ve.dolarapi.com
//   USDT P2P:               Binance P2P -> respaldo ve.dolarapi.com (paralelo)

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const LATEST = path.join(DATA_DIR, 'latest.json');
const HISTORY = path.join(DATA_DIR, 'history.json');
const MAX_DAYS = 800;
const TZ = 'America/Caracas';
const UA = 'Mozilla/5.0 (compatible; BrujulaBot/1.0; +https://github.com/angeek747-gif/brujula)';

/** @typedef {[string, number]} Point  fecha YYYY-MM-DD, valor en Bs */
/** @typedef {{ usd_bcv: Point[], eur_bcv: Point[], usdt: Point[] }} History */
/** @typedef {{ value: number, date: string, source: string }} OfficialRate */
/** @typedef {{ value: number, buy: number|null, sell: number|null, source: string, at: string }} UsdtRate */

// ---------- utilidades ----------

/** Fecha YYYY-MM-DD en hora de Caracas. @param {Date} d */
export function caracasDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** "928,54540000" -> 928.5454 ; "1.076,14" -> 1076.14 @param {string} s */
export function parseVeNumber(s) {
  const clean = String(s).trim().replace(/\s/g, '');
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : NaN;
}

/** @param {number[]} xs */
export function median(xs) {
  const a = xs.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** GET/POST con tiempo límite. insecure solo para bcv.org.ve (su certificado suele venir incompleto). */
function request(url, { method = 'GET', body = null, insecure = false, timeout = 20000, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method,
      headers: { 'User-Agent': UA, 'Accept': '*/*', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      rejectUnauthorized: !insecure,
      timeout,
    }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        resolve(request(new URL(res.headers.location, url).toString(), { method, body, insecure, timeout, headers }));
        return;
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) reject(new Error(`HTTP ${res.statusCode} ${url}`));
        else resolve(data);
      });
    });
    req.on('timeout', () => req.destroy(new Error(`timeout ${url}`)));
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

// ---------- parsers (puros, probados en tests) ----------

/**
 * Extrae dólar, euro y fecha valor de la portada del BCV.
 * @param {string} html
 * @returns {{ usd: number, eur: number, date: string } | null}
 */
export function parseBcvHtml(html) {
  const pick = (id) => {
    const m = html.match(new RegExp(`id=["']${id}["'][\\s\\S]*?<strong>\\s*([\\d.,]+)\\s*</strong>`, 'i'));
    return m ? parseVeNumber(m[1]) : NaN;
  };
  const usd = pick('dolar');
  const eur = pick('euro');
  const dm = html.match(/Fecha Valor[\s\S]*?content=["'](\d{4}-\d{2}-\d{2})/i);
  if (!(usd > 0) || !(eur > 0)) return null;
  return { usd, eur, date: dm ? dm[1] : caracasDate() };
}

/**
 * @param {Array<{fuente:string, promedio:number, fechaActualizacion:string}>} list
 * @param {string} fuente
 */
export function pickDolarApi(list, fuente) {
  const it = Array.isArray(list) ? list.find((x) => x && x.fuente === fuente) : null;
  if (!it || !(Number(it.promedio) > 0)) return null;
  return { value: Number(it.promedio), date: caracasDate(new Date(it.fechaActualizacion || Date.now())) };
}

/** Precios de anuncios de Binance P2P. @param {any} json */
export function parseBinanceAds(json) {
  const rows = json && Array.isArray(json.data) ? json.data : [];
  return rows.map((r) => Number(r && r.adv && r.adv.price)).filter((n) => n > 0);
}

/**
 * Inserta o reemplaza el valor del día y recorta a MAX_DAYS.
 * @param {Point[]} series @param {string} date @param {number} value
 */
export function upsertPoint(series, date, value) {
  const out = series.filter((p) => p[0] !== date);
  out.push([date, round(value)]);
  out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return out.slice(-MAX_DAYS);
}

/** @param {any[]} list @param {string} fuente @returns {Point[]} */
export function historyFromDolarApi(list, fuente) {
  if (!Array.isArray(list)) return [];
  /** @type {Map<string, number>} */
  const byDate = new Map();
  for (const it of list) {
    if (it && it.fuente === fuente && Number(it.promedio) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(it.fecha)) {
      byDate.set(it.fecha, round(Number(it.promedio)));
    }
  }
  return [...byDate.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-MAX_DAYS);
}

/** Une dos series; la segunda gana en fechas repetidas. @param {Point[]} a @param {Point[]} b */
export function mergeSeries(a, b) {
  const m = new Map(a);
  for (const [d, v] of b) m.set(d, v);
  return [...m.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1)).slice(-MAX_DAYS);
}

/** Un valor nuevo es creíble si no se aleja más de 50 % del anterior. */
export function plausible(next, prev) {
  if (!(next > 0)) return false;
  if (!(prev > 0)) return true;
  const r = next / prev;
  return r > 0.5 && r < 1.5;
}

const round = (n) => Math.round(n * 1e4) / 1e4;

/**
 * Variación (%) del valor de `date` frente al día anterior con dato. null si falta alguno.
 * @param {Point[]} series @param {string} date
 */
export function dailyChange(series, date) {
  const i = series.findIndex((p) => p[0] === date);
  if (i < 1) return null;
  const now = series[i][1], prev = series[i - 1][1];
  if (!(now > 0) || !(prev > 0)) return null;
  return Math.round(((now - prev) / prev) * 1e4) / 100;
}

// ---------- obtención ----------

async function getOfficial() {
  try {
    const html = await request('https://www.bcv.org.ve/', { insecure: true, timeout: 25000 });
    const r = parseBcvHtml(html);
    if (r) return { usd: { value: r.usd, date: r.date, source: 'BCV' }, eur: { value: r.eur, date: r.date, source: 'BCV' } };
    console.warn('BCV: no se pudo leer la página');
  } catch (e) { console.warn('BCV falló:', e.message); }

  try {
    const [d, e] = await Promise.all([
      request('https://ve.dolarapi.com/v1/dolares').then(JSON.parse),
      request('https://ve.dolarapi.com/v1/euros').then(JSON.parse),
    ]);
    const usd = pickDolarApi(d, 'oficial');
    const eur = pickDolarApi(e, 'oficial');
    if (usd && eur) return { usd: { ...usd, source: 'BCV (vía DolarApi)' }, eur: { ...eur, source: 'BCV (vía DolarApi)' } };
  } catch (e) { console.warn('DolarApi oficial falló:', e.message); }
  return null;
}

/** @param {'BUY'|'SELL'} tradeType */
async function binanceSide(tradeType) {
  const json = JSON.parse(await request('https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search', {
    method: 'POST',
    body: { fiat: 'VES', asset: 'USDT', tradeType, page: 1, rows: 15, payTypes: [], publisherType: 'merchant', countries: [] },
  }));
  const prices = parseBinanceAds(json);
  if (prices.length < 3) throw new Error(`Binance ${tradeType}: pocos anuncios`);
  return median(prices);
}

/** @returns {Promise<UsdtRate|null>} */
async function getUsdt() {
  const at = new Date().toISOString();
  try {
    const [buy, sell] = await Promise.all([binanceSide('BUY'), binanceSide('SELL')]);
    return { value: round((buy + sell) / 2), buy: round(buy), sell: round(sell), source: 'Binance P2P', at };
  } catch (e) { console.warn('Binance falló:', e.message); }
  try {
    const p = pickDolarApi(JSON.parse(await request('https://ve.dolarapi.com/v1/dolares')), 'paralelo');
    if (p) return { value: round(p.value), buy: null, sell: null, source: 'Paralelo (vía DolarApi)', at };
  } catch (e) { console.warn('DolarApi paralelo falló:', e.message); }
  return null;
}

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}

/**
 * Rellena el historial la primera vez (desde 2023) y, en cada corrida, trae los últimos días
 * oficiales: así aparece la tasa del día siguiente en cuanto el BCV la publica.
 * @param {History} h
 */
async function syncHistory(h) {
  try {
    const list = JSON.parse(await request('https://ve.dolarapi.com/v1/historicos/dolares', { timeout: 40000 }));
    const off = historyFromDolarApi(list, 'oficial');
    h.usd_bcv = mergeSeries(h.usd_bcv, h.usd_bcv.length < 30 ? off : off.slice(-15));
    if (h.usdt.length < 30) h.usdt = mergeSeries(historyFromDolarApi(list, 'paralelo'), h.usdt);
  } catch (e) { console.warn('Historial dólar no disponible:', e.message); }
  try {
    const list = JSON.parse(await request('https://ve.dolarapi.com/v1/historicos/euros', { timeout: 40000 }));
    const off = historyFromDolarApi(list, 'oficial');
    h.eur_bcv = mergeSeries(h.eur_bcv, h.eur_bcv.length < 30 ? off : off.slice(-15));
  } catch (e) { console.warn('Historial euro no disponible:', e.message); }
}

async function main() {
  await mkdir(DATA_DIR, { recursive: true });
  const prev = await readJson(LATEST, { rates: {} });
  /** @type {History} */
  const history = { usd_bcv: [], eur_bcv: [], usdt: [], ...(await readJson(HISTORY, {})) };

  await syncHistory(history);

  const [official, usdt] = await Promise.all([getOfficial(), getUsdt()]);
  const rates = { ...prev.rates };
  const today = caracasDate();

  if (official && plausible(official.usd.value, prev.rates?.usd_bcv?.value) && plausible(official.eur.value, prev.rates?.eur_bcv?.value)) {
    rates.usd_bcv = { ...official.usd, value: round(official.usd.value) };
    rates.eur_bcv = { ...official.eur, value: round(official.eur.value) };
    history.usd_bcv = upsertPoint(history.usd_bcv, official.usd.date, official.usd.value);
    history.eur_bcv = upsertPoint(history.eur_bcv, official.eur.date, official.eur.value);
  } else console.warn('Se mantiene la tasa oficial anterior');

  if (usdt && plausible(usdt.value, prev.rates?.usdt?.value)) {
    rates.usdt = usdt;
    history.usdt = upsertPoint(history.usdt, today, usdt.value);
  } else console.warn('Se mantiene el USDT anterior');

  if (!rates.usd_bcv || !rates.usdt) {
    console.error('No hay tasas disponibles todavía');
    process.exitCode = 1;
  }

  // Si el BCV ya publicó la tasa de un día futuro, se anuncia aparte (la app y el aviso en Android la usan).
  const lastU = history.usd_bcv[history.usd_bcv.length - 1];
  const nextEur = lastU ? history.eur_bcv.find((p) => p[0] === lastU[0]) : null;
  const bcvNext = lastU && lastU[0] > today ? { date: lastU[0], usd: lastU[1], eur: nextEur ? nextEur[1] : null } : null;

  const changes = {
    usd_bcv: dailyChange(history.usd_bcv, rates.usd_bcv?.date || today),
    eur_bcv: dailyChange(history.eur_bcv, rates.eur_bcv?.date || today),
    usdt: dailyChange(history.usdt, today),
  };

  const latest = { updatedAt: new Date().toISOString(), rates, bcvNext, changes };
  await writeFile(LATEST, JSON.stringify(latest, null, 2) + '\n');
  await writeFile(HISTORY, JSON.stringify(history) + '\n');
  console.log('OK', JSON.stringify(rates));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error(e); process.exitCode = 1; });
}
