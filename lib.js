// Lógica pura de ¿Cuánto es? (sin DOM): números, conversiones, historial, alertas y diferencial.

/** @typedef {'VES'|'USD'|'EUR'|'USDT'} Cur */
/** @typedef {'bcv'|'usdt'|'avg'|'custom'} UsdMode */
/** @typedef {'avg'|'buy'|'sell'} UsdtSide */
/** @typedef {[string, number]} Point */
/** @typedef {{ value: number, date?: string, source?: string, buy?: number|null, sell?: number|null, at?: string }} Rate */
/** @typedef {{ usd_bcv?: Rate, eur_bcv?: Rate, usdt?: Rate }} Rates */
/** @typedef {{ usd_bcv: Point[], eur_bcv: Point[], usdt: Point[] }} History */
/** @typedef {{ id: string, series: keyof History, dir: 'above'|'below', value: number, fired?: string|null }} Alert */

/** @type {Record<Cur, { sym: string, name: string, short: string }>} */
export const CURRENCIES = {
  VES: { sym: 'Bs', name: 'Bolívares', short: 'Bs' },
  USD: { sym: '$', name: 'Dólares', short: 'USD' },
  EUR: { sym: '€', name: 'Euros', short: 'EUR' },
  USDT: { sym: 'USDT', name: 'Tether', short: 'USDT' },
};

export const SERIES_LABEL = { usd_bcv: 'Dólar BCV', eur_bcv: 'Euro BCV', usdt: 'USDT P2P' };

/**
 * Convierte lo que escribe la persona en número. Acepta "1.234,56", "1234,56", "1234.56", "1.500".
 * @param {string} raw
 */
export function parseAmount(raw) {
  let s = String(raw ?? '').trim().replace(/[\s$€]|Bs|USDT/gi, '');
  if (!s) return NaN;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    const dec = lastComma > lastDot ? ',' : '.';
    const thou = dec === ',' ? '.' : ',';
    s = s.split(thou).join('').replace(dec, '.');
  } else if (lastComma >= 0) {
    s = (s.match(/,/g) || []).length > 1 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (lastDot >= 0) {
    const dots = (s.match(/\./g) || []).length;
    if (dots > 1 || /^\d{1,3}\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
  }
  if (!/^-?\d*\.?\d+$|^-?\d+\.$/.test(s)) return NaN;
  return Number(s);
}

const nf = new Map();
/** Formato venezolano: 1.234,56 @param {number} n @param {number} [dec] */
export function fmt(n, dec = 2) {
  if (!Number.isFinite(n)) return '—';
  if (!nf.has(dec)) nf.set(dec, new Intl.NumberFormat('es-VE', { minimumFractionDigits: dec, maximumFractionDigits: dec }));
  return nf.get(dec).format(n);
}

/** Sin separador de miles, para pegar en apps bancarias: 92854,54 @param {number} n */
export function fmtPlain(n, dec = 2) {
  if (!Number.isFinite(n)) return '';
  return n.toFixed(dec).replace('.', ',');
}

/** @param {number} n */
export function fmtPct(n, dec = 2) {
  if (!Number.isFinite(n)) return '—';
  return `${n > 0 ? '+' : ''}${fmt(n, dec)} %`;
}

/** @param {number} n @param {Cur} cur */
export function fmtMoney(n, cur) {
  const c = CURRENCIES[cur];
  return cur === 'USD' ? `${fmt(n)} $` : cur === 'EUR' ? `${fmt(n)} €` : `${fmt(n)} ${c.sym}`;
}

/** Fecha YYYY-MM-DD en Caracas. */
export function caracasToday(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** "2026-11-30" -> "lun 30/11" */
export function shortDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  const wd = new Intl.DateTimeFormat('es-VE', { weekday: 'short', timeZone: 'UTC' }).format(dt).replace('.', '');
  return `${wd} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

/**
 * Tasa oficial vigente hoy y, si el BCV ya publicó la de un día futuro, la próxima.
 * @param {Point[]} series @param {Rate|undefined} latest @param {string} today
 * @returns {{ current: Rate|null, next: Rate|null }}
 */
export function officialNow(series, latest, today) {
  if (!latest) return { current: null, next: null };
  if (latest.date && latest.date > today) {
    const past = [...series].reverse().find((p) => p[0] <= today);
    return { current: past ? { ...latest, value: past[1], date: past[0] } : latest, next: latest };
  }
  const last = series[series.length - 1];
  const next = last && last[0] > today ? { ...latest, value: last[1], date: last[0] } : null;
  return { current: latest, next };
}

/**
 * Valor anterior (último punto con fecha menor que `date`).
 * @param {Point[]} series @param {string} date
 */
export function previousValue(series, date) {
  for (let i = series.length - 1; i >= 0; i--) if (series[i][0] < date) return series[i][1];
  return NaN;
}

/** @param {number} now @param {number} before */
export const pctChange = (now, before) => (now > 0 && before > 0 ? ((now - before) / before) * 100 : NaN);

/**
 * Bs por unidad de cada moneda.
 * @param {{ usd: number, eur: number, usdt: number }} base
 * @param {UsdMode} mode @param {number} custom
 * @returns {Record<Cur, number>}
 */
export function rateTable(base, mode, custom) {
  const usd = mode === 'usdt' ? base.usdt
    : mode === 'avg' ? (base.usd + base.usdt) / 2
    : mode === 'custom' && custom > 0 ? custom
    : base.usd;
  return { VES: 1, USD: usd, EUR: base.eur, USDT: base.usdt };
}

/** @param {number} amount @param {Cur} from @param {Cur} to @param {Record<Cur, number>} table */
export function convert(amount, from, to, table) {
  if (!Number.isFinite(amount) || !(table[from] > 0) || !(table[to] > 0)) return NaN;
  return (amount * table[from]) / table[to];
}

/**
 * Puntos de los últimos `days` días.
 * @param {Point[]} series @param {number} days @param {string} today
 */
export function lastDays(series, days, today) {
  const [y, m, d] = today.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
  return series.filter((p) => p[0] > from);
}

/** Valor de hace ~7 días (el punto más reciente con fecha <= hoy-7). */
export function weekAgo(series, today) {
  const [y, m, d] = today.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1, d - 7)).toISOString().slice(0, 10);
  for (let i = series.length - 1; i >= 0; i--) if (series[i][0] <= target) return series[i][1];
  return NaN;
}

/** Brecha (%) entre USDT y BCV por fecha común. @param {Point[]} usd @param {Point[]} usdt */
export function gapSeries(usd, usdt) {
  const off = new Map(usd);
  /** @type {Point[]} */
  const out = [];
  let lastOff = NaN;
  const dates = [...new Set([...usd.map((p) => p[0]), ...usdt.map((p) => p[0])])].sort();
  const mk = new Map(usdt);
  for (const dt of dates) {
    if (off.has(dt)) lastOff = /** @type {number} */ (off.get(dt));
    if (mk.has(dt) && lastOff > 0) out.push([dt, pctChange(/** @type {number} */ (mk.get(dt)), lastOff)]);
  }
  return out;
}

/**
 * Alertas que se cumplen ahora y aún no se habían disparado.
 * @param {Alert[]} alerts @param {Record<string, number>} values
 */
export function dueAlerts(alerts, values) {
  return alerts.filter((a) => {
    if (a.fired) return false;
    const v = values[a.series];
    if (!(v > 0)) return false;
    return a.dir === 'above' ? v >= a.value : v <= a.value;
  });
}

/**
 * ¿Qué conviene pagar? Todo se lleva a USDT (lo que realmente cuesta).
 * @param {{ price: number, cur: 'USD'|'VES', storeRate: number, feeBs: number, feeUsd: number }} i
 * @param {{ usd: number, usdt: number }} r
 */
export function differential(i, r) {
  if (!(i.price > 0) || !(r.usd > 0) || !(r.usdt > 0)) return null;
  const rate = i.storeRate > 0 ? i.storeRate : r.usd;
  const fb = 1 + (i.feeBs > 0 ? i.feeBs : 0) / 100;
  const fu = 1 + (i.feeUsd > 0 ? i.feeUsd : 0) / 100;
  const bs = (i.cur === 'USD' ? i.price * rate : i.price) * fb;
  const usd = (i.cur === 'USD' ? i.price : i.price / rate) * fu;
  const payBs = { bs, usdtCost: bs / r.usdt };
  const payUsd = { usd, usdtCost: usd };
  const diff = payBs.usdtCost - payUsd.usdtCost;
  const best = Math.abs(diff) < 0.005 ? 'equal' : diff < 0 ? 'bs' : 'usd';
  const savings = Math.abs(diff);
  const savingsPct = (savings / Math.max(payBs.usdtCost, payUsd.usdtCost)) * 100;
  return { rate, payBs, payUsd, best, savings, savingsPct };
}

/**
 * Tasa USDT según el lado elegido: compra (lo que pagas al comprar USDT), venta (lo que te dan al venderlo) o promedio.
 * @param {Rate|undefined} r @param {UsdtSide} side
 */
export function usdtFor(r, side) {
  if (!r) return NaN;
  if (side === 'buy' && Number(r.buy) > 0) return Number(r.buy);
  if (side === 'sell' && Number(r.sell) > 0) return Number(r.sell);
  return r.value;
}
