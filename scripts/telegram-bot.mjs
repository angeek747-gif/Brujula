// Bot de Telegram de ¿Cuánto es?. Corre después del robot de tasas (cada 30 min en GitHub Actions).
// - Avisa cuando el BCV publica una tasa nueva.
// - Avisa cuando una tasa cruza un umbral (/alerta usdt > 1100).
// - Responde /tasas, /alertas, /borrar, /ayuda (la respuesta llega en la siguiente corrida).
// Necesita el secreto TELEGRAM_BOT_TOKEN. Sin él, no hace nada.
// El estado (dueño del bot, alertas, último aviso) se guarda fuera del repo, en la caché de Actions.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_FILE = process.env.BOT_STATE || path.join(ROOT, '.bot-state', 'state.json');
const APP_URL = 'https://angeek747-gif.github.io/Brujula/';

/** @typedef {'usd_bcv'|'eur_bcv'|'usdt'} Series */
/** @typedef {{ id: number, series: Series, dir: 'above'|'below', value: number }} BotAlert */
/** @typedef {{ offset: number, chatId: number|null, alerts: BotAlert[], nextId: number, lastBcvDate: string|null }} BotState */
/** @typedef {{ usd: number, eur: number, usdt: number, usdtBuy: number, usdtSell: number, bcvDate: string|null, bcvValue: number, eurValueOnBcvDate: number, today: string, updatedAt: string }} Ctx */

export const NAMES = { usd_bcv: 'Dólar BCV', eur_bcv: 'Euro BCV', usdt: 'USDT P2P' };

/** @returns {BotState} */
export const emptyState = () => ({ offset: 0, chatId: null, alerts: [], nextId: 1, lastBcvDate: null });

const nf2 = new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf4 = new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
export const f2 = (/** @type {number} */ n) => (Number.isFinite(n) ? nf2.format(n) : '—');
const f4 = (/** @type {number} */ n) => (Number.isFinite(n) ? nf4.format(n) : '—');

/** Número escrito a la venezolana o a la inglesa. @param {string} raw */
export function parseNum(raw) {
  let s = String(raw || '').trim().replace(/\s|bs/gi, '');
  if (!s) return NaN;
  const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
  if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (c >= 0) s = s.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/** @param {string} w @returns {Series|null} */
export function seriesFrom(w) {
  const x = w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (['dolar', 'usd', 'bcv', '$', 'dolarbcv'].includes(x)) return 'usd_bcv';
  if (['euro', 'eur', '€', 'eurobcv'].includes(x)) return 'eur_bcv';
  if (['usdt', 'binance', 'p2p', 'paralelo', 'tether'].includes(x)) return 'usdt';
  return null;
}

/**
 * "usdt > 1100", "dolar baja de 900", "euro sube 1.050,50"
 * @param {string} text @returns {{ series: Series, dir: 'above'|'below', value: number } | null}
 */
export function parseAlert(text) {
  const t = text.trim().replace(/\s+de\s+/i, ' ').replace(/(>=?|<=?)/, ' $1 ').split(/\s+/).filter(Boolean);
  if (t.length < 3) return null;
  const series = seriesFrom(t[0]);
  const op = t[1].toLowerCase();
  const dir = ['>', '>=', 'sube', 'suba', 'mayor', 'arriba'].includes(op) ? 'above'
    : ['<', '<=', 'baja', 'baje', 'menor', 'abajo'].includes(op) ? 'below' : null;
  const value = parseNum(t.slice(2).join(''));
  if (!series || !dir || !(value > 0)) return null;
  return { series, dir, value };
}

/** @param {Ctx} c @param {Series} s */
const valueOf = (c, s) => (s === 'usd_bcv' ? c.usd : s === 'eur_bcv' ? c.eur : c.usdt);

const HELP = [
  '<b>Comandos de ¿Cuánto es?</b>',
  '/tasas — tasas actuales',
  '/alerta usdt &gt; 1100 — avísame si el USDT sube de 1.100',
  '/alerta dolar &lt; 900 — avísame si el dólar BCV baja de 900',
  '/alertas — ver mis alertas',
  '/borrar 2 — borrar la alerta 2 (o /borrar todas)',
  '',
  'Reviso cada 30 minutos, así que mis respuestas pueden tardar ese tiempo.',
  'Te aviso solo cuando el BCV publica una tasa nueva.',
].join('\n');

/** @param {Ctx} c */
export function ratesText(c) {
  const lines = ['🧭 <b>Tasas de hoy</b>'];
  lines.push(`💵 Dólar BCV: <b>${f4(c.usd)} Bs</b>`);
  lines.push(`💶 Euro BCV: <b>${f4(c.eur)} Bs</b>`);
  lines.push(`🪙 USDT P2P: <b>${f2(c.usdt)} Bs</b>${c.usdtBuy > 0 && c.usdtSell > 0 ? ` (compra ${f2(c.usdtBuy)} · venta ${f2(c.usdtSell)})` : ''}`);
  if (c.usd > 0 && c.usdt > 0) lines.push(`📊 Brecha: ${f2(((c.usdt - c.usd) / c.usd) * 100)} %`);
  if (c.bcvDate && c.bcvDate > c.today) lines.push(`📢 Próxima BCV (${shortDate(c.bcvDate)}): ${f4(c.bcvValue)} Bs`);
  lines.push(`<a href="${APP_URL}">Abrir ¿Cuánto es?</a>`);
  return lines.join('\n');
}

/** "2026-12-01" -> "01/12" @param {string} iso */
export function shortDate(iso) {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

/**
 * Procesa un mensaje recibido.
 * @param {BotState} st @param {{ chat: { id: number }, text?: string }} msg @param {Ctx} c @param {number|null} fixedOwner
 * @returns {{ chatId: number, text: string }[]}
 */
export function handleMessage(st, msg, c, fixedOwner) {
  const chatId = msg.chat.id;
  const text = (msg.text || '').trim();
  const owner = fixedOwner ?? st.chatId;
  if (owner == null && /^\/start\b/i.test(text)) st.chatId = chatId;
  if ((fixedOwner ?? st.chatId) !== chatId) return [{ chatId, text: 'Este bot es privado.' }];

  const m = text.match(/^\/(\w+)(?:@\w+)?\s*([\s\S]*)$/);
  if (!m) return [{ chatId, text: 'No entendí. Escribe /ayuda para ver los comandos.' }];
  const cmd = m[1].toLowerCase();
  const args = m[2].trim();

  if (cmd === 'start') return [{ chatId, text: `👋 ¡Listo! Este bot es tuyo.\n\n${HELP}` }];
  if (cmd === 'ayuda' || cmd === 'help') return [{ chatId, text: HELP }];
  if (cmd === 'tasas') return [{ chatId, text: ratesText(c) }];
  if (cmd === 'alerta') {
    const a = parseAlert(args);
    if (!a) return [{ chatId, text: 'Escríbela así: /alerta usdt &gt; 1100  ·  /alerta dolar &lt; 900  ·  /alerta euro sube 1050' }];
    if (st.alerts.length >= 20) return [{ chatId, text: 'Tienes 20 alertas, borra alguna con /borrar.' }];
    const al = { id: st.nextId++, ...a };
    st.alerts.push(al);
    return [{ chatId, text: `🔔 Alerta ${al.id}: ${NAMES[al.series]} ${al.dir === 'above' ? 'sube de' : 'baja de'} ${f2(al.value)} Bs.\nAhora está en ${f2(valueOf(c, al.series))} Bs.` }];
  }
  if (cmd === 'alertas') {
    if (!st.alerts.length) return [{ chatId, text: 'No tienes alertas. Crea una con /alerta usdt &gt; 1100' }];
    return [{ chatId, text: ['<b>Tus alertas</b>', ...st.alerts.map((a) => `${a.id}. ${NAMES[a.series]} ${a.dir === 'above' ? 'sube de' : 'baja de'} ${f2(a.value)} Bs`)].join('\n') }];
  }
  if (cmd === 'borrar') {
    if (/^todas?$/i.test(args)) { st.alerts = []; return [{ chatId, text: 'Borré todas tus alertas.' }]; }
    const id = Number(args);
    const before = st.alerts.length;
    st.alerts = st.alerts.filter((a) => a.id !== id);
    return [{ chatId, text: st.alerts.length < before ? `Borré la alerta ${id}.` : 'No encontré esa alerta. Mira la lista con /alertas' }];
  }
  return [{ chatId, text: 'No conozco ese comando. Escribe /ayuda' }];
}

/**
 * Avisos automáticos: nueva tasa BCV y alertas cumplidas (que se borran al avisar).
 * @param {BotState} st @param {Ctx} c @returns {string[]}
 */
export function evaluate(st, c) {
  /** @type {string[]} */
  const out = [];
  if (c.bcvDate) {
    if (st.lastBcvDate && c.bcvDate > st.lastBcvDate && c.bcvValue > 0) {
      const chg = c.usd > 0 && c.bcvDate > c.today ? ` (${c.bcvValue >= c.usd ? '+' : ''}${f2(((c.bcvValue - c.usd) / c.usd) * 100)} %)` : '';
      const eur = c.eurValueOnBcvDate > 0 ? `\n💶 Euro: <b>${f4(c.eurValueOnBcvDate)} Bs</b>` : '';
      out.push(`📢 <b>El BCV publicó la tasa del ${shortDate(c.bcvDate)}</b>\n💵 Dólar: <b>${f4(c.bcvValue)} Bs</b>${chg}${eur}`);
    }
    if (!st.lastBcvDate || c.bcvDate > st.lastBcvDate) st.lastBcvDate = c.bcvDate;
  }
  const keep = [];
  for (const a of st.alerts) {
    const v = valueOf(c, a.series);
    if (v > 0 && (a.dir === 'above' ? v >= a.value : v <= a.value)) {
      out.push(`🔔 <b>${NAMES[a.series]} ${a.dir === 'above' ? 'subió' : 'bajó'} a ${f2(v)} Bs</b>\nTu alerta era ${a.dir === 'above' ? 'más de' : 'menos de'} ${f2(a.value)} Bs. Ya la borré; crea otra si quieres.`);
    } else keep.push(a);
  }
  st.alerts = keep;
  return out;
}

/** Arma el contexto desde los archivos de datos. @param {any} latest @param {any} history @param {string} today @returns {Ctx} */
export function buildCtx(latest, history, today) {
  const r = latest?.rates || {};
  const hu = Array.isArray(history?.usd_bcv) ? history.usd_bcv : [];
  const he = Array.isArray(history?.eur_bcv) ? history.eur_bcv : [];
  const lastH = hu[hu.length - 1];
  let bcvDate = r.usd_bcv?.date || null;
  let bcvValue = r.usd_bcv?.value ?? NaN;
  if (lastH && (!bcvDate || lastH[0] > bcvDate)) { bcvDate = lastH[0]; bcvValue = lastH[1]; }
  const eurAt = he.find((p) => p[0] === bcvDate);
  // tasa vigente hoy = último punto con fecha <= hoy
  const curU = [...hu].reverse().find((p) => p[0] <= today);
  const curE = [...he].reverse().find((p) => p[0] <= today);
  const usd = r.usd_bcv?.date && r.usd_bcv.date <= today ? r.usd_bcv.value : curU ? curU[1] : r.usd_bcv?.value;
  const eur = r.eur_bcv?.date && r.eur_bcv.date <= today ? r.eur_bcv.value : curE ? curE[1] : r.eur_bcv?.value;
  return {
    usd: Number(usd), eur: Number(eur),
    usdt: Number(r.usdt?.value), usdtBuy: Number(r.usdt?.buy), usdtSell: Number(r.usdt?.sell),
    bcvDate, bcvValue: Number(bcvValue),
    eurValueOnBcvDate: eurAt ? eurAt[1] : (r.eur_bcv?.date === bcvDate ? r.eur_bcv.value : NaN),
    today, updatedAt: latest?.updatedAt || '',
  };
}

// ---------- Telegram ----------
async function tg(token, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) throw new Error(`Telegram ${method}: ${json.description || res.status}`);
  return json.result;
}

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) { console.log('Bot de Telegram sin configurar (falta TELEGRAM_BOT_TOKEN).'); return; }
  const fixedOwner = process.env.TELEGRAM_CHAT_ID ? Number(process.env.TELEGRAM_CHAT_ID) : null;

  /** @type {BotState} */
  let st;
  try { st = { ...emptyState(), ...JSON.parse(await readFile(STATE_FILE, 'utf8')) }; } catch { st = emptyState(); }

  const latest = JSON.parse(await readFile(path.join(ROOT, 'data', 'latest.json'), 'utf8'));
  const history = JSON.parse(await readFile(path.join(ROOT, 'data', 'history.json'), 'utf8'));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const ctx = buildCtx(latest, history, today);

  /** @type {{ chatId: number, text: string }[]} */
  const outbox = [];
  const updates = await tg(token, 'getUpdates', { offset: st.offset, timeout: 0, allowed_updates: ['message'] });
  for (const u of updates) {
    st.offset = Math.max(st.offset, u.update_id + 1);
    if (u.message?.chat?.id) outbox.push(...handleMessage(st, u.message, ctx, fixedOwner));
  }

  const owner = fixedOwner ?? st.chatId;
  const auto = evaluate(st, ctx);
  if (owner != null) for (const text of auto) outbox.push({ chatId: owner, text });

  for (const m of outbox) {
    try { await tg(token, 'sendMessage', { chat_id: m.chatId, text: m.text, parse_mode: 'HTML', disable_web_page_preview: true }); }
    catch (e) { console.warn(e.message); }
  }

  await mkdir(path.dirname(STATE_FILE), { recursive: true });
  await writeFile(STATE_FILE, JSON.stringify(st));
  console.log(`Bot: ${updates.length} mensajes recibidos, ${outbox.length} enviados, ${st.alerts.length} alertas activas.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error('Bot:', e.message); });
}
