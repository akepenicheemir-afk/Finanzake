/* Finanzake — finanzas personales: ingresos, gastos, presupuesto, ahorro, tarjetas y préstamos.
   Sin dependencias. Los datos se guardan en este dispositivo (localStorage) y, cuando la app
   corre como página publicada en claude.ai, también en la cuenta del usuario. */
(() => {
'use strict';

const KEY = 'finanzake:v1';
const UI_KEY = 'finanzake:ui';

/* =========================================================
   Utilidades
   ========================================================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-5);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const todayISO = () => iso(today());
const mKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const shiftMonth = (key, n) => { const [y, m] = key.split('-').map(Number); return mKey(new Date(y, m - 1 + n, 1)); };
const daysInMonth = (y, m0) => new Date(y, m0 + 1, 0).getDate();
const dateWithDay = (y, m0, day) => { const b = new Date(y, m0, 1); return new Date(b.getFullYear(), b.getMonth(), Math.min(day, daysInMonth(b.getFullYear(), b.getMonth()))); };
const daysBetween = (a, b) => Math.round((b - a) / 86400000);
const monthsBetween = (a, b) => (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
const sum = arr => arr.reduce((a, b) => a + b, 0);
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const monthLabel = key => { const [y, m] = key.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };
const monthShort = key => { const [y, m] = key.split('-').map(Number); return MONTHS[m - 1].slice(0, 3); };
const fmtDate = (s, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => parseISO(s).toLocaleDateString('es-MX', opts);

/** Convierte "1,234.50", "1.234,50" o "1234" en número. */
function parseAmount(v) {
  if (typeof v === 'number') return v;
  let s = String(v ?? '').trim().replace(/[^\d.,-]/g, '');
  if (!s) return NaN;
  const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (lastComma > -1) {
    s = /,\d{1,2}$/.test(s) && (s.match(/,/g) || []).length === 1 ? s.replace(',', '.') : s.replace(/,/g, '');
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : NaN;
}

/* Generador pseudoaleatorio con semilla (para datos de ejemplo estables) */
function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

/* =========================================================
   Modelo de datos
   ========================================================= */
const DEFAULT_CATS = {
  gasto: ['Vivienda', 'Servicios', 'Supermercado', 'Transporte', 'Restaurantes', 'Salud', 'Educación', 'Entretenimiento', 'Ropa', 'Suscripciones', 'Seguros', 'Intereses y comisiones', 'Regalos', 'Otros gastos'],
  ingreso: ['Salario', 'Freelance', 'Negocio', 'Inversiones', 'Reembolsos', 'Otros ingresos'],
};
const NEEDS = new Set(['Vivienda', 'Servicios', 'Supermercado', 'Transporte', 'Salud', 'Educación', 'Seguros', 'Intereses y comisiones']);

const TYPES = {
  gasto:         { label: 'Gasto', from: ['acc', 'card'], to: null, cat: 'gasto', fromLabel: 'Pagado con', badge: '−' },
  ingreso:       { label: 'Ingreso', from: null, to: ['acc'], cat: 'ingreso', toLabel: 'Depositado en', badge: '+' },
  transferencia: { label: 'Transferencia', from: ['acc', 'card'], to: ['acc'], fromLabel: 'Desde', toLabel: 'Hacia', badge: '⇄' },
  pago_tarjeta:  { label: 'Pago de tarjeta', from: ['acc'], to: ['card'], fromLabel: 'Pagado desde', toLabel: 'Tarjeta', badge: 'TC' },
  pago_prestamo: { label: 'Pago de préstamo', from: ['acc'], to: ['loan'], fromLabel: 'Pagado desde', toLabel: 'Préstamo', badge: 'P' },
  aporte:        { label: 'Aporte a ahorro', from: ['acc'], to: ['goal'], fromLabel: 'Desde', toLabel: 'Meta de ahorro', badge: 'A' },
  retiro:        { label: 'Retiro de ahorro', from: ['goal'], to: ['acc'], fromLabel: 'Meta de ahorro', toLabel: 'Hacia', badge: 'R' },
  inversion:     { label: 'Aporte a inversión', from: ['acc'], to: ['inv'], fromLabel: 'Desde', toLabel: 'Inversión', badge: 'IN' },
  rescate:       { label: 'Retiro de inversión', from: ['inv'], to: ['acc'], fromLabel: 'Inversión', toLabel: 'Hacia', badge: 'RI' },
};
const ACC_KINDS = { debito: 'Cuenta bancaria', efectivo: 'Efectivo', inversion: 'Inversión', otro: 'Otro' };
const CURRENCIES = ['MXN', 'USD', 'EUR', 'COP', 'ARS', 'CLP', 'PEN', 'GTQ', 'DOP', 'UYU', 'BOB', 'CRC'];

function emptyState() {
  return {
    version: 1,
    demo: false,
    updatedAt: 0,
    settings: { currency: 'MXN', debtBudget: 0, debtMethod: 'avalancha', inflation: 4, projMonthly: null, projRate: null, projYears: 10 },
    categories: { gasto: [...DEFAULT_CATS.gasto], ingreso: [...DEFAULT_CATS.ingreso] },
    accounts: [], cards: [], loans: [], goals: [], investments: [],
    budgets: {},
    transactions: [],
  };
}

function normalize(raw) {
  const s = emptyState();
  if (!raw || typeof raw !== 'object') return s;
  s.demo = !!raw.demo;
  s.updatedAt = Number(raw.updatedAt) || 0;
  Object.assign(s.settings, raw.settings || {});
  if (raw.categories) {
    s.categories.gasto = Array.isArray(raw.categories.gasto) ? raw.categories.gasto.map(String) : s.categories.gasto;
    s.categories.ingreso = Array.isArray(raw.categories.ingreso) ? raw.categories.ingreso.map(String) : s.categories.ingreso;
  }
  for (const k of ['accounts', 'cards', 'loans', 'goals', 'investments', 'transactions']) if (Array.isArray(raw[k])) s[k] = raw[k].filter(x => x && x.id);
  s.investments.forEach(v => { v.history = Array.isArray(v.history) ? v.history.filter(h => h && h.date).map(h => ({ date: String(h.date), value: Number(h.value) || 0 })) : []; });
  if (raw.budgets && typeof raw.budgets === 'object') s.budgets = raw.budgets;
  s.transactions.forEach(t => { t.amount = Number(t.amount) || 0; t.from = t.from || ''; t.to = t.to || ''; });
  return s;
}

const hasData = s => s.accounts.length + s.cards.length + s.loans.length + s.goals.length + s.investments.length + s.transactions.length > 0;
const INV_KINDS = {
  deuda: 'Renta fija (CETES, bonos, pagarés)',
  etf: 'ETF o fondo indexado',
  fondo: 'Fondo de inversión',
  acciones: 'Acciones individuales',
  retiro: 'Retiro (Afore, PPR)',
  cripto: 'Criptomonedas',
  inmuebles: 'Bienes raíces',
  negocio: 'Negocio propio',
  otro: 'Otro',
};
const INV_SHORT = { deuda: 'Renta fija', etf: 'ETF', fondo: 'Fondo', acciones: 'Acciones', retiro: 'Retiro', cripto: 'Cripto', inmuebles: 'Inmuebles', negocio: 'Negocio', otro: 'Otro' };
const DIVERSIFIED = new Set(['etf', 'fondo', 'retiro']);

function demoState() {
  const s = emptyState();
  s.demo = true;
  const t = today();
  const start = new Date(t.getFullYear(), t.getMonth() - 5, 1);
  const since = iso(start);
  const id = { nomina: uid(), efectivo: uid(), oro: uid(), dep: uid(), auto: uid(), emerg: uid(), viaje: uid() };
  s.accounts = [
    { id: id.nomina, name: 'Cuenta nómina', kind: 'debito', initial: 30000, since },
    { id: id.efectivo, name: 'Efectivo', kind: 'efectivo', initial: 1500, since },
  ];
  s.cards = [
    { id: id.oro, name: 'Tarjeta Oro', bank: 'Banco Norte', limit: 45000, initial: 14800, apr: 42, cutDay: 5, payDay: 25, minPct: 5, since },
    { id: id.dep, name: 'Tarjeta departamental', bank: 'Tienda Central', limit: 15000, initial: 9800, apr: 58, cutDay: 18, payDay: 8, minPct: 6, since },
  ];
  s.loans = [
    { id: id.auto, name: 'Crédito automotriz', lender: 'Financiera Sur', original: 240000, initial: 172000, apr: 13.5, payment: 5900, payDay: 10, since },
  ];
  s.goals = [
    { id: id.emerg, name: 'Fondo de emergencia', target: 60000, initial: 8000, deadline: iso(new Date(t.getFullYear(), t.getMonth() + 12, 1)), kind: 'emergencia', since },
    { id: id.viaje, name: 'Viaje de verano', target: 25000, initial: 4000, deadline: iso(new Date(t.getFullYear(), t.getMonth() + 7, 15)), kind: 'meta', since },
  ];
  s.budgets = { Vivienda: 9500, Supermercado: 5500, Restaurantes: 2200, Transporte: 2200, Servicios: 1800, Entretenimiento: 1200, Suscripciones: 450, Ropa: 1000 };
  s.settings.debtBudget = 14000;

  const rnd = mulberry32(20261127);
  const r = (a, b) => round2(a + rnd() * (b - a));
  const A = x => 'acc:' + x, C = x => 'card:' + x;
  const add = (date, type, amount, desc, category, from, to) => {
    if (date > t) return;
    s.transactions.push({ id: uid(), date: iso(date), type, amount: round2(amount), desc, category: category || '', from: from || '', to: to || '' });
  };
  for (let i = 0; i < 6; i++) {
    const base = new Date(start.getFullYear(), start.getMonth() + i, 1);
    const y = base.getFullYear(), m = base.getMonth();
    const D = d => dateWithDay(y, m, d);
    add(D(1), 'gasto', 9500, 'Renta del departamento', 'Vivienda', A(id.nomina));
    add(D(2), 'transferencia', 1500, 'Retiro en cajero', '', A(id.nomina), A(id.efectivo));
    add(D(15), 'ingreso', 16250, 'Quincena', 'Salario', '', A(id.nomina));
    add(D(31), 'ingreso', 16250, 'Quincena', 'Salario', '', A(id.nomina));
    if (i % 2 === 0) add(D(20), 'ingreso', r(3200, 5600), 'Proyecto de diseño', 'Freelance', '', A(id.nomina));
    [3, 10, 17, 24].forEach(d => add(D(d), 'gasto', r(1050, 1500), 'Súper de la semana', 'Supermercado', A(id.nomina)));
    add(D(6), 'gasto', r(850, 1100), 'Gasolina', 'Transporte', C(id.oro));
    add(D(21), 'gasto', r(850, 1100), 'Gasolina', 'Transporte', C(id.oro));
    add(D(6), 'gasto', r(340, 420), 'Intereses Tarjeta Oro', 'Intereses y comisiones', C(id.oro));
    add(D(9), 'gasto', 249, 'Streaming de video', 'Suscripciones', C(id.oro));
    add(D(9), 'gasto', 129, 'Música', 'Suscripciones', C(id.oro));
    add(D(12), 'gasto', r(1380, 1650), 'Luz, agua e internet', 'Servicios', A(id.nomina));
    add(D(8), 'gasto', r(380, 720), 'Cena con amigos', 'Restaurantes', C(id.oro));
    add(D(19), 'gasto', r(300, 650), 'Comida fuera', 'Restaurantes', C(id.oro));
    add(D(26), 'gasto', r(250, 520), 'Cafetería', 'Restaurantes', A(id.efectivo));
    add(D(13), 'gasto', r(280, 520), 'Cine', 'Entretenimiento', A(id.efectivo));
    add(D(27), 'gasto', r(300, 600), 'Concierto', 'Entretenimiento', A(id.efectivo));
    add(D(14), 'gasto', r(1100, 1700), i % 2 ? 'Ropa de temporada' : 'Zapatos', 'Ropa', C(id.dep));
    if (i === 2) add(D(22), 'gasto', 1350, 'Consulta médica', 'Salud', A(id.nomina));
    add(D(7), 'pago_tarjeta', 1500, 'Pago tarjeta departamental', '', A(id.nomina), C(id.dep));
    add(D(24), 'pago_tarjeta', 4500, 'Pago Tarjeta Oro', '', A(id.nomina), C(id.oro));
    add(D(10), 'pago_prestamo', 5900, 'Mensualidad del auto', '', A(id.nomina), 'loan:' + id.auto);
    add(D(16), 'aporte', 2000, 'Ahorro quincenal', '', A(id.nomina), 'goal:' + id.emerg);
    add(D(16), 'aporte', 1500, 'Ahorro para el viaje', '', A(id.nomina), 'goal:' + id.viaje);
  }
  // inversiones: valor registrado al cierre de cada mes y aportes mensuales desde la nómina
  const invs = [
    { name: 'CETES a 28 días', kind: 'deuda', platform: 'Plataforma de gobierno', initial: 20000, start: 1.01, expected: 10, monthly: 1000, rets: [0.0085, 0.0085, 0.0084, 0.0083, 0.0082, 0.0081] },
    { name: 'Fondo indexado global', kind: 'etf', platform: 'Casa de bolsa', initial: 35000, start: 1.06, expected: 9, monthly: 1500, rets: [0.021, -0.032, 0.041, 0.015, -0.011, 0.028] },
    { name: 'Criptomonedas', kind: 'cripto', platform: 'Exchange', initial: 8000, start: 1, expected: 0, monthly: 0, rets: [-0.1, 0.16, -0.07, 0.12, -0.05, 0.04] },
  ];
  invs.forEach(x => {
    const invId = uid();
    let v = x.initial * x.start;
    const history = [{ date: since, value: round2(v) }];
    for (let i = 0; i < 6; i++) {
      const base = new Date(start.getFullYear(), start.getMonth() + i, 1);
      const y = base.getFullYear(), m = base.getMonth();
      const aporte = dateWithDay(y, m, 18);
      if (x.monthly && aporte <= t) { add(aporte, 'inversion', x.monthly, `Aporte ${x.name}`, '', A(id.nomina), 'inv:' + invId); v += x.monthly; }
      const monthEnd = dateWithDay(y, m, 31);
      const end = monthEnd > t ? t : monthEnd;
      if (end <= start) continue;
      v *= 1 + x.rets[i] * (end < monthEnd ? end.getDate() / daysInMonth(y, m) : 1);
      history.push({ date: iso(end), value: round2(v) });
    }
    s.investments.push({ id: invId, name: x.name, kind: x.kind, platform: x.platform, initial: x.initial, expected: x.expected || null, since, history });
  });
  s.transactions.sort((a, b) => a.date.localeCompare(b.date));
  return s;
}

/* =========================================================
   Estado, persistencia y sincronización
   ========================================================= */
let state;
const ui = { view: 'inicio', month: mKey(today()), txType: '', txQuery: '', debtTab: 'tarjetas' };

function loadLocal() { try { const r = localStorage.getItem(KEY); return r ? JSON.parse(r) : null; } catch { return null; } }
function saveLocal() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* almacenamiento bloqueado */ } }
function loadUI() { try { Object.assign(ui, JSON.parse(localStorage.getItem(UI_KEY) || '{}'), { month: mKey(today()) }); } catch { } }
function saveUI() { try { localStorage.setItem(UI_KEY, JSON.stringify({ debtTab: ui.debtTab })); } catch { } }

function commit(msg) {
  state.updatedAt = Date.now();
  invalidate();
  saveLocal();
  schedulePush();
  render();
  if (msg) toast(msg);
}

/* --- nube (solo cuando corre como página publicada con base de datos) --- */
let cloud = null;
let lastPushed = {};
let pushTimer = null;
let pushChain = Promise.resolve();
const SYNC_TEXT = { local: 'Guardado en este dispositivo', connecting: 'Conectando…', saving: 'Guardando…', cloud: 'Guardado en tu cuenta', error: 'No se pudo guardar en tu cuenta', slow: 'Sin conexión con tu cuenta' };
function setSync(s) { const el = $('#sync'); if (el) { el.dataset.state = s; el.textContent = SYNC_TEXT[s] || ''; } }

function splitByYear(txs) {
  const out = {};
  txs.forEach(t => { const y = t.date.slice(0, 4); (out[y] ||= []).push(t); });
  return out;
}

async function pushRemote() {
  if (!cloud || state.demo) return;
  setSync('saving');
  const { db, base } = cloud;
  const byYear = splitByYear(state.transactions);
  const years = Object.keys(byYear).sort();
  const known = new Set([...years, ...Object.keys(lastPushed).filter(k => k.startsWith('tx-')).map(k => k.slice(3))]);
  for (const y of known) {
    const json = JSON.stringify(byYear[y] || []);
    if (lastPushed['tx-' + y] === json) continue;
    await db.doc(`${base}/tx-${y}`).set({ json });
    lastPushed['tx-' + y] = json;
  }
  const { transactions, ...core } = state;
  const coreJson = JSON.stringify(core);
  if (lastPushed.core !== coreJson) {
    await db.doc(`${base}/core`).set({ json: coreJson, txYears: years, updatedAt: state.updatedAt });
    lastPushed.core = coreJson;
  }
  setSync('cloud');
}

function schedulePush() {
  if (!cloud || state.demo) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushChain = pushChain.then(pushRemote).catch(err => {
      setSync('error');
      if (err && err.code === 'quota_exceeded') toast('Tu cuenta llegó al límite de almacenamiento. Exporta un respaldo desde Ajustes.');
    });
  }, 700);
}

async function initCloud() {
  const c = window.claude;
  if (!c || typeof c.use !== 'function') return;
  setSync('connecting');
  let db = null, user = null;
  try { [db, user] = await Promise.all([c.use('db'), c.use('user')]); } catch { }
  if (!db || !user) { setSync('local'); return; }
  const userId = await Promise.resolve(user.id()).catch(() => null);
  if (!userId) { setSync('local'); return; }
  const base = `data/users/${userId}`;
  const slow = setTimeout(() => setSync('slow'), 10000);
  try {
    const coreSnap = await db.doc(`${base}/core`).get();
    cloud = { db, base };
    if (coreSnap.exists) {
      const d = coreSnap.data();
      const years = Array.isArray(d.txYears) ? d.txYears : [];
      const snaps = await Promise.all(years.map(y => db.doc(`${base}/tx-${y}`).get()));
      const txs = [];
      snaps.forEach((sn, i) => {
        if (!sn.exists) return;
        const json = String(sn.data().json || '[]');
        lastPushed['tx-' + years[i]] = json;
        try { txs.push(...JSON.parse(json)); } catch { }
      });
      lastPushed.core = String(d.json || '');
      const remote = normalize({ ...JSON.parse(d.json || '{}'), transactions: txs });
      remote.updatedAt = Number(d.updatedAt) || remote.updatedAt;
      if (state.demo || !hasData(state) || remote.updatedAt >= (state.updatedAt || 0)) {
        state = remote;
        invalidate();
        saveLocal();
        render();
      } else {
        await pushRemote();
      }
    } else if (!state.demo && hasData(state)) {
      await pushRemote();
    }
    clearTimeout(slow);
    setSync('cloud');
  } catch (e) {
    clearTimeout(slow);
    setSync(e && e.code === 'not_granted' ? 'local' : 'error');
  }
}

/* =========================================================
   Formato de dinero
   ========================================================= */
const fmtCache = new Map();
function nf(digits, compact) {
  const k = `${state.settings.currency}|${digits}|${compact ? 1 : 0}`;
  if (!fmtCache.has(k)) {
    let f;
    try {
      f = new Intl.NumberFormat('es-MX', compact
        ? { style: 'currency', currency: state.settings.currency, notation: 'compact', maximumFractionDigits: 1 }
        : { style: 'currency', currency: state.settings.currency, minimumFractionDigits: digits, maximumFractionDigits: digits });
    } catch { f = new Intl.NumberFormat('es-MX', { maximumFractionDigits: digits }); }
    fmtCache.set(k, f);
  }
  return fmtCache.get(k);
}
const money = (n, digits = 2) => nf(digits).format(Math.abs(n) < 0.005 ? 0 : n);
const money0 = n => money(n, 0);
const moneyCompact = n => nf(0, true).format(n);
const pct = (n, d = 0) => `${(n * 100).toLocaleString('es-MX', { maximumFractionDigits: d, minimumFractionDigits: d })}%`;
const currencySymbol = () => { try { return nf(0).formatToParts(0).find(p => p.type === 'currency')?.value || '$'; } catch { return '$'; } };

/* =========================================================
   Cálculos financieros
   ========================================================= */
let cache = null;
function invalidate() { cache = null; healthCache = {}; }

const ref = (kind, id) => `${kind}:${id}`;
const splitRef = r => { const i = String(r || '').indexOf(':'); return i < 0 ? ['', ''] : [r.slice(0, i), r.slice(i + 1)]; };

/** Saldos de cuentas, metas, tarjetas y préstamos hasta una fecha (inclusive).
 *  Con `cut`, solo cuenta lo que ya estaba registrado en esa fecha (para comparar periodos sin
 *  confundir "registré una deuda nueva" con "mi deuda subió"). */
function balancesAt(upTo, cut) {
  const acc = {}, goal = {}, card = {}, loanPays = {};
  const exists = x => !upTo || !x.since || x.since <= upTo;
  const keep = x => !cut || !x.since || x.since <= cut;
  state.accounts.filter(keep).forEach(a => { acc[a.id] = exists(a) ? (+a.initial || 0) : 0; });
  state.goals.filter(keep).forEach(g => { goal[g.id] = exists(g) ? (+g.initial || 0) : 0; });
  state.cards.filter(keep).forEach(c => { card[c.id] = exists(c) ? (+c.initial || 0) : 0; });
  state.loans.filter(keep).forEach(l => { loanPays[l.id] = []; });
  for (const t of state.transactions) {
    if (upTo && t.date > upTo) continue;
    const amt = +t.amount || 0;
    const [fk, fid] = splitRef(t.from), [tk, tid] = splitRef(t.to);
    if (fk === 'acc' && fid in acc) acc[fid] -= amt;
    if (fk === 'goal' && fid in goal) goal[fid] -= amt;
    if (fk === 'card' && fid in card) card[fid] += amt;
    if (tk === 'acc' && tid in acc) acc[tid] += amt;
    if (tk === 'goal' && tid in goal) goal[tid] += amt;
    if (tk === 'card' && tid in card) card[tid] -= amt;
    if (tk === 'loan' && tid in loanPays) loanPays[tid].push(t);
  }
  const loan = {};
  state.loans.filter(keep).forEach(l => { loan[l.id] = loanRun(l, loanPays[l.id], upTo); });
  const inv = {};
  state.investments.filter(keep).forEach(v => { inv[v.id] = exists(v) ? (invValueAt(v, upTo) ?? 0) : 0; });
  return { acc, goal, card, loan, inv };
}

/** Valor de una inversión: último valor registrado hasta la fecha + aportes − retiros posteriores. */
function invValueAt(v, upTo) {
  const hist = v.history.filter(h => !upTo || h.date <= upTo).sort((a, b) => a.date.localeCompare(b.date));
  const last = hist[hist.length - 1];
  if (!last) return null;
  const r = ref('inv', v.id);
  let val = last.value;
  for (const t of state.transactions) {
    if (t.date <= last.date || (upTo && t.date > upTo)) continue;
    if (t.to === r) val += t.amount;
    if (t.from === r) val -= t.amount;
  }
  return val;
}
/** Capital neto aportado: lo aportado al registrarla + aportes − retiros. */
function invContributedAt(v, upTo) {
  const r = ref('inv', v.id);
  let c = +v.initial || 0;
  for (const t of state.transactions) {
    if (upTo && t.date > upTo) continue;
    if (t.to === r) c += t.amount;
    if (t.from === r) c -= t.amount;
  }
  return c;
}
function invInfo(v) {
  const value = calc().inv[v.id] ?? 0;
  const contributed = invContributedAt(v, null);
  const gain = value - contributed;
  const ret = contributed > 0 ? gain / contributed : null;
  const perf = dietz([v]);
  const lastVal = [...v.history].sort((a, b) => b.date.localeCompare(a.date))[0];
  const stale = lastVal ? daysBetween(parseISO(lastVal.date), today()) : null;
  return { value, contributed, gain, ret, annual: perf ? perf.annual : null, perf, lastVal, stale };
}
/** Rendimiento desde que registraste las inversiones (Dietz modificado): pondera cada aporte o
 *  retiro por el tiempo que estuvo invertido. Necesita al menos 90 días de historia. */
function dietz(invs) {
  const starts = invs.map(v => v.history.map(h => h.date).sort()[0]).filter(Boolean).sort();
  if (!starts.length) return null;
  const start = parseISO(starts[0]);
  const T = daysBetween(start, today());
  if (T < 90) return null;
  const k = calc();
  let V0 = 0, V1 = 0;
  const flows = [];
  invs.forEach(v => {
    const first = [...v.history].sort((a, b) => a.date.localeCompare(b.date))[0];
    if (!first) return;
    const d0 = daysBetween(start, parseISO(first.date));
    if (d0 <= 0) V0 += first.value; else flows.push([d0, first.value]);
    V1 += k.inv[v.id] ?? 0;
    const r = ref('inv', v.id);
    state.transactions.forEach(t => {
      if (t.date <= first.date) return;
      if (t.to === r) flows.push([daysBetween(start, parseISO(t.date)), t.amount]);
      if (t.from === r) flows.push([daysBetween(start, parseISO(t.date)), -t.amount]);
    });
  });
  const F = sum(flows.map(f => f[1]));
  const denom = V0 + sum(flows.map(([d, a]) => a * (T - d) / T));
  if (denom <= 0) return null;
  const R = (V1 - V0 - F) / denom;
  if (1 + R <= 0) return null;
  return { R, annual: Math.pow(1 + R, 365 / T) - 1, days: T };
}
function portfolio() {
  const list = state.investments.map(v => [v, invInfo(v)]);
  const value = sum(list.map(([, i]) => i.value));
  const contributed = sum(list.map(([, i]) => i.contributed));
  const gain = value - contributed;
  const byKind = {};
  list.forEach(([v, i]) => { byKind[v.kind || 'otro'] = (byKind[v.kind || 'otro'] || 0) + Math.max(0, i.value); });
  const ret = contributed > 0 ? gain / contributed : null;
  const perf = dietz(state.investments);
  const withExp = list.filter(([v, i]) => +v.expected > 0 && i.value > 0);
  const wExp = sum(withExp.map(([, i]) => i.value));
  const expected = wExp > 0 ? sum(withExp.map(([v, i]) => +v.expected * i.value)) / wExp : 0;
  return { list, value, contributed, gain, ret, perf, annual: perf ? perf.annual : null, byKind, expected };
}

/** Recorre los pagos del préstamo separando interés (por días transcurridos) y capital. */
function loanRun(l, pays, upTo) {
  let bal = (!upTo || !l.since || l.since <= upTo) ? (+l.initial || 0) : 0;
  let last = l.since ? parseISO(l.since) : null;
  let interestPaid = 0, principalPaid = 0;
  const sorted = [...pays].sort((a, b) => a.date.localeCompare(b.date));
  for (const p of sorted) {
    const d = parseISO(p.date);
    const days = last ? clamp(daysBetween(last, d), 0, 31) : 30;
    const interest = bal * (+l.apr || 0) / 100 * days / 365;
    const paidInt = Math.min(interest, p.amount);
    interestPaid += paidInt;
    principalPaid += p.amount - paidInt;
    bal = Math.max(0, bal + interest - p.amount);
    last = d;
  }
  return { bal: round2(bal), interestPaid, principalPaid, pays: sorted };
}

function calc() {
  if (cache) return cache;
  const b = balancesAt(null);
  const invested = sum(Object.values(b.inv));
  const assets = sum(Object.values(b.acc)) + sum(Object.values(b.goal)) + invested;
  const cardDebt = sum(Object.values(b.card).map(v => Math.max(0, v)));
  const loanDebt = sum(Object.values(b.loan).map(v => v.bal));
  cache = { ...b, assets, invested, cardDebt, loanDebt, debt: cardDebt + loanDebt, netWorth: assets - cardDebt - loanDebt };
  return cache;
}

function debtOf(b) { return sum(Object.values(b.card).map(v => Math.max(0, v))) + sum(Object.values(b.loan).map(v => v.bal)); }
function netWorthOf(b) { return sum(Object.values(b.acc)) + sum(Object.values(b.goal)) + sum(Object.values(b.inv)) - debtOf(b); }
function netWorthAt(dateISO, cut) { return netWorthOf(balancesAt(dateISO, cut)); }

const monthStats = key => statsRange(`${key}-01`, `${key}-31`);
function statsRange(from, to) {
  const r = { income: 0, expense: 0, saved: 0, invested: 0, debtPaid: 0, byCat: {}, incByCat: {}, count: 0 };
  for (const t of state.transactions) {
    if (t.date < from || t.date > to) continue;
    r.count++;
    const a = +t.amount || 0;
    if (t.type === 'ingreso') { r.income += a; r.incByCat[t.category || 'Sin categoría'] = (r.incByCat[t.category || 'Sin categoría'] || 0) + a; }
    else if (t.type === 'gasto') { r.expense += a; r.byCat[t.category || 'Sin categoría'] = (r.byCat[t.category || 'Sin categoría'] || 0) + a; }
    else if (t.type === 'aporte') r.saved += a;
    else if (t.type === 'retiro') r.saved -= a;
    else if (t.type === 'inversion') r.invested += a;
    else if (t.type === 'rescate') r.invested -= a;
    else if (t.type === 'pago_tarjeta' || t.type === 'pago_prestamo') r.debtPaid += a;
  }
  r.net = r.income - r.expense;
  r.rate = r.income > 0 ? r.net / r.income : null;
  return r;
}

const daysAgo = n => { const d = today(); d.setDate(d.getDate() - n); return d; };
/** Ventana que evalúa el semáforo: el mes elegido o, si es el mes en curso, los últimos 30 días
 *  (para que el día 3 del mes no salga todo en rojo porque aún no llega la quincena). */
function windowFor(key) {
  const cur = mKey(today());
  if (key > cur) return null;
  if (key === cur) return { from: iso(daysAgo(29)), to: todayISO(), end: todayISO(), prevEnd: iso(daysAgo(30)), label: 'últimos 30 días', rolling: true };
  const [y, m] = key.split('-').map(Number);
  return { from: `${key}-01`, to: iso(new Date(y, m, 0)), end: iso(new Date(y, m, 0)), prevEnd: iso(new Date(y, m - 1, 0)), label: monthLabel(key), rolling: false };
}
const avgIncome90 = () => statsRange(iso(daysAgo(89)), todayISO()).income / 3;

function avgMonthlyExpense(n = 3) {
  const cur = mKey(today());
  const vals = [];
  for (let i = 1; i <= n; i++) { const s = monthStats(shiftMonth(cur, -i)); if (s.count) vals.push(s.expense); }
  if (!vals.length) { const s = monthStats(cur); return s.expense; }
  return sum(vals) / vals.length;
}

/* --- fechas de corte y pago --- */
function nextDateForDay(day, from = today()) {
  let d = dateWithDay(from.getFullYear(), from.getMonth(), day);
  if (d < from) d = dateWithDay(from.getFullYear(), from.getMonth() + 1, day);
  return d;
}
function prevDateForDay(day, from = today()) {
  const n = nextDateForDay(day, from);
  return dateWithDay(n.getFullYear(), n.getMonth() - 1, day);
}
function paidSince(refStr, afterISO) {
  return sum(state.transactions.filter(t => t.to === refStr && t.date > afterISO).map(t => t.amount));
}

/* --- tarjetas --- */
function cardInfo(c) {
  const k = calc();
  const debt = Math.max(0, k.card[c.id] ?? 0);
  const credit = Math.max(0, -(k.card[c.id] ?? 0));
  const limit = +c.limit || 0;
  const util = limit > 0 ? debt / limit : 0;
  const monthlyInterest = debt * (+c.apr || 0) / 1200;
  const minPay = cardMinPayment(debt, c);
  const nextCut = nextDateForDay(+c.cutDay || 1);
  const nextPay = nextDateForDay(+c.payDay || 1);
  const prevPay = prevDateForDay(+c.payDay || 1);
  const paidThisPeriod = paidSince(ref('card', c.id), iso(prevPay));
  return { debt, credit, limit, util, available: Math.max(0, limit - debt), monthlyInterest, minPay, nextCut, nextPay, paidThisPeriod };
}
function cardMinPayment(debt, c) {
  if (debt <= 0) return 0;
  const interest = debt * (+c.apr || 0) / 1200;
  const floor = Math.max(1, (+c.limit || 0) * 0.01); // pago mínimo fijo aproximado
  return Math.min(debt, Math.max(debt * (+c.minPct || 5) / 100, interest + debt * 0.01, floor));
}
const utilStatus = u => u < 0.3 ? ['good', 'Saludable'] : u < 0.7 ? ['warn', 'Moderada'] : ['crit', 'Alta'];

/* --- préstamos --- */
function pmt(rateMonthly, n, pv) {
  if (n <= 0) return pv;
  if (!rateMonthly) return pv / n;
  return pv * rateMonthly / (1 - Math.pow(1 + rateMonthly, -n));
}
function projectLoan(bal, apr, payment, extra = 0, maxMonths = 600) {
  const r = (+apr || 0) / 1200;
  const pay = (+payment || 0) + (+extra || 0);
  if (bal <= 0) return { months: 0, interest: 0, rows: [] };
  if (pay <= bal * r + 0.005) return { months: Infinity, interest: Infinity, rows: [] };
  let b = bal, months = 0, interest = 0;
  const rows = [];
  while (b > 0.005 && months < maxMonths) {
    months++;
    const i = b * r;
    const p = Math.min(pay, b + i);
    interest += i;
    b = b + i - p;
    rows.push({ n: months, payment: p, interest: i, principal: p - i, balance: Math.max(0, b) });
  }
  return { months: b > 0.005 ? Infinity : months, interest, rows };
}
function loanInfo(l) {
  const k = calc();
  const run = k.loan[l.id] || { bal: +l.initial || 0, interestPaid: 0, principalPaid: 0, pays: [] };
  const bal = run.bal;
  const original = Math.max(+l.original || 0, +l.initial || 0, bal);
  const proj = projectLoan(bal, l.apr, l.payment);
  const nextPay = nextDateForDay(+l.payDay || 1);
  const prevPay = prevDateForDay(+l.payDay || 1);
  const paidThisPeriod = paidSince(ref('loan', l.id), iso(prevPay));
  const payoff = Number.isFinite(proj.months) ? dateWithDay(nextPay.getFullYear(), nextPay.getMonth() + proj.months - 1, +l.payDay || 1) : null;
  return { bal, original, progress: original > 0 ? 1 - bal / original : 0, proj, nextPay, paidThisPeriod, payoff, run };
}

/* --- metas --- */
function goalInfo(g) {
  const saved = calc().goal[g.id] ?? 0;
  const target = +g.target || 0;
  const remaining = Math.max(0, target - saved);
  let monthsLeft = null, perMonth = null;
  if (g.deadline) {
    const dl = parseISO(g.deadline);
    monthsLeft = Math.max(0, monthsBetween(today(), dl) + (dl.getDate() >= today().getDate() ? 0 : -1));
    perMonth = remaining > 0 ? remaining / Math.max(1, monthsLeft) : 0;
  }
  const cur = mKey(today());
  let recent = 0;
  for (let i = 1; i <= 3; i++) {
    const key = shiftMonth(cur, -i);
    recent += sum(state.transactions.filter(t => t.date.startsWith(key) && (t.to === ref('goal', g.id))).map(t => t.amount))
      - sum(state.transactions.filter(t => t.date.startsWith(key) && (t.from === ref('goal', g.id))).map(t => t.amount));
  }
  const pace = recent / 3;
  const etaMonths = remaining > 0 && pace > 0 ? Math.ceil(remaining / pace) : null;
  return { saved, target, remaining, progress: target > 0 ? saved / target : 0, monthsLeft, perMonth, pace, etaMonths };
}

/* --- plan de deudas (avalancha / bola de nieve) --- */
function debtList() {
  const k = calc();
  const list = [];
  state.cards.forEach(c => {
    const debt = Math.max(0, k.card[c.id] ?? 0);
    if (debt > 0.5) list.push({ id: c.id, kind: 'card', name: c.name, bal: debt, apr: +c.apr || 0, minPay: b => cardMinPayment(b, c) });
  });
  state.loans.forEach(l => {
    const bal = k.loan[l.id]?.bal ?? 0;
    if (bal > 0.5) list.push({ id: l.id, kind: 'loan', name: l.name, bal, apr: +l.apr || 0, minPay: b => Math.min(b * (1 + (+l.apr || 0) / 1200), +l.payment || 0) });
  });
  return list;
}

function simulateDebts(debts, budget, method) {
  const ds = debts.map(d => ({ ...d, done: false, month: null }));
  const minNow = sum(ds.map(d => d.minPay(d.bal)));
  if (method !== 'minimos' && budget + 0.01 < minNow) return { error: 'below-min', minNow };
  let month = 0, interest = 0, paidTotal = 0;
  const order = [];
  const MAX = 600;
  while (ds.some(d => d.bal > 0.005) && month < MAX) {
    month++;
    for (const d of ds) if (d.bal > 0.005) { const i = d.bal * d.apr / 1200; d.bal += i; interest += i; }
    let avail = method === 'minimos' ? Infinity : budget;
    for (const d of ds) {
      if (d.bal <= 0.005) continue;
      const p = Math.min(d.bal, d.minPay(d.bal - d.bal * d.apr / 1200 / (1 + d.apr / 1200)), avail);
      d.bal -= p; avail -= p; paidTotal += p;
    }
    if (method !== 'minimos' && avail > 0.005) {
      const active = ds.filter(d => d.bal > 0.005);
      active.sort(method === 'avalancha' ? (a, b) => b.apr - a.apr || a.bal - b.bal : (a, b) => a.bal - b.bal || b.apr - a.apr);
      for (const d of active) {
        if (avail <= 0.005) break;
        const p = Math.min(avail, d.bal);
        d.bal -= p; avail -= p; paidTotal += p;
      }
    }
    for (const d of ds) if (!d.done && d.bal <= 0.005) { d.done = true; d.month = month; order.push({ name: d.name, kind: d.kind, month }); }
    if (method === 'minimos' && month > 1 && ds.every(d => d.bal <= 0.005 || d.minPay(d.bal) <= d.bal * d.apr / 1200)) break;
  }
  const finished = ds.every(d => d.bal <= 0.005);
  return { months: finished ? month : Infinity, interest, paidTotal, order, minNow };
}

const monthsText = m => {
  if (!Number.isFinite(m)) return 'más de 50 años';
  const y = Math.floor(m / 12), r = m % 12;
  return [y ? `${y} ${y === 1 ? 'año' : 'años'}` : '', r ? `${r} ${r === 1 ? 'mes' : 'meses'}` : ''].filter(Boolean).join(' y ') || '0 meses';
};
const dateAfterMonths = m => { const t = today(); return new Date(t.getFullYear(), t.getMonth() + m, 1); };
const monthYear = d => `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

/* --- entidades --- */
function entityName(r) {
  const [k, id] = splitRef(r);
  const list = { acc: state.accounts, card: state.cards, loan: state.loans, goal: state.goals, inv: state.investments }[k];
  return list?.find(x => x.id === id)?.name || '—';
}
function entityOptions(kinds) {
  const out = [];
  (kinds || []).forEach(k => {
    const list = { acc: state.accounts, card: state.cards, loan: state.loans, goal: state.goals, inv: state.investments }[k] || [];
    const prefix = { acc: '', card: 'Tarjeta · ', loan: 'Préstamo · ', goal: 'Meta · ', inv: 'Inversión · ' }[k];
    list.forEach(x => out.push({ value: ref(k, x.id), label: prefix + x.name }));
  });
  return out;
}

/* =========================================================
   Semáforo financiero
   ========================================================= */
const LIGHT = { good: 'Verde', warn: 'Amarillo', crit: 'Rojo', none: 'Sin datos' };
const LIGHT_MSG = { good: 'Vas bien', warn: 'Ponle atención', crit: 'Aquí vas mal', none: 'Faltan datos' };
const SCORE = { good: 100, warn: 50, crit: 0 };
const worstOf = list => list.includes('crit') ? 'crit' : list.includes('warn') ? 'warn' : list.includes('good') ? 'good' : 'none';
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + money0(Math.abs(n));

function emergencyInfo() {
  const k = calc();
  const avgExp = avgMonthlyExpense(3);
  const em = state.goals.filter(g => g.kind === 'emergencia');
  const fund = em.length ? sum(em.map(g => k.goal[g.id] ?? 0)) : sum(Object.values(k.goal));
  return { avgExp, fund, coverage: avgExp > 0 ? fund / avgExp : null, flagged: em.length > 0 };
}
function savingsFor(w) {
  if (!w) return { status: 'none' };
  const s = statsRange(w.from, w.to);
  if (!(s.income > 0)) return { status: s.expense > 0 ? 'crit' : 'none', s, rate: null };
  const rate = s.net / s.income;
  return { status: rate >= 0.2 ? 'good' : rate >= 0.1 ? 'warn' : 'crit', s, rate };
}
function budgetFor(key) {
  const cats = Object.entries(state.budgets).filter(([, v]) => +v > 0);
  if (!cats.length || key > mKey(today())) return { status: 'none', over: [], near: [] };
  const ms = monthStats(key);
  const over = cats.filter(([c, l]) => (ms.byCat[c] || 0) > +l).map(([c, l]) => ({ c, sp: ms.byCat[c], l: +l }));
  const near = cats.filter(([c, l]) => { const r = (ms.byCat[c] || 0) / +l; return r >= 0.85 && r <= 1; }).map(([c]) => c);
  const total = sum(cats.map(([, l]) => +l)), spent = sum(cats.map(([c]) => ms.byCat[c] || 0));
  let progress = 1;
  if (key === mKey(today())) { const t = today(); progress = t.getDate() / daysInMonth(t.getFullYear(), t.getMonth()); }
  const fast = progress < 1 && spent > total * progress * 1.1 + 0.01;
  const status = over.length >= 2 || spent > total ? 'crit' : over.length === 1 || fast ? 'warn' : 'good';
  return { status, over, near, total, spent, progress, fast };
}
/** Tendencia entre el cierre del periodo anterior y el cierre del periodo (solo con lo ya registrado entonces). */
function trendFor(w, kind) {
  if (!w) return { status: 'none' };
  const a = balancesAt(w.prevEnd, w.prevEnd), b = balancesAt(w.end, w.prevEnd);
  const n = Object.keys(a.acc).length + Object.keys(a.goal).length + Object.keys(a.card).length + Object.keys(a.loan).length + Object.keys(a.inv).length;
  if (!n) return { status: 'none' };
  if (kind === 'nw') {
    const from = netWorthOf(a), to = netWorthOf(b), diff = to - from;
    const flat = Math.max(1, Math.abs(from) * 0.003);
    return { status: diff > flat ? 'good' : diff < -flat ? 'crit' : 'warn', diff, from, to };
  }
  const from = debtOf(a), to = debtOf(b), diff = to - from;
  if (from < 0.5 && to < 0.5) return { status: 'good', diff: 0, from: 0, to: 0, free: true };
  const flat = Math.max(1, from * 0.002);
  return { status: diff < -flat ? 'good' : diff > flat ? 'crit' : 'warn', diff, from, to };
}

let healthCache = {};
function health(key = ui.month) {
  if (healthCache[key]) return healthCache[key];
  const k = calc();
  const w = windowFor(key);
  const cur = mKey(today());
  const endKey = key > cur ? cur : key;
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(endKey, i - 5));
  const items = [];
  const add = o => items.push(o);
  const inc = avgIncome90();
  const cards = state.cards.map(c => [c, cardInfo(c)]);
  const loans = state.loans.map(l => [l, loanInfo(l)]);

  /* ---- Riesgos: tu situación de hoy ---- */
  if (cards.length) {
    const limit = sum(cards.map(([, ci]) => ci.limit)), debt = sum(cards.map(([, ci]) => ci.debt));
    const u = limit ? debt / limit : 0;
    const worst = cards.reduce((a, b) => (b[1].util > a[1].util ? b : a));
    let status = u < 0.3 ? 'good' : u < 0.6 ? 'warn' : 'crit';
    if (worst[1].util >= 0.9) status = 'crit';
    else if (status === 'good' && worst[1].util >= 0.6) status = 'warn';
    const toPay = sum(cards.map(([, ci]) => Math.max(0, ci.debt - ci.limit * 0.3)));
    add({ id: 'util', group: 'riesgo', name: 'Uso de tarjetas', value: pct(u), status, link: '#deudas',
      detail: `Debes ${money0(debt)} de ${money0(limit)} de línea. La más usada es ${worst[0].name} (${pct(worst[1].util)}).`,
      tip: toPay > 0 ? `Abona ${money0(toPay)} para dejar cada tarjeta debajo de 30% de su línea.` : 'Mantén cada tarjeta debajo de 30% de su línea; cuida tu historial crediticio.',
      rule: 'Verde menos de 30% · Amarillo 30–60% · Rojo 60% o más, o una tarjeta arriba de 90%' });
  }
  const mins = sum(cards.map(([, ci]) => ci.minPay)) + sum(loans.map(([l, li]) => (li.bal > 0.5 ? +l.payment || 0 : 0)));
  if (cards.length || loans.length) {
    const base = { id: 'dti', group: 'riesgo', name: 'Carga de deudas', link: '#deudas', rule: 'Pagos mínimos contra ingreso: Verde menos de 20% · Amarillo 20–36% · Rojo más de 36%' };
    if (mins <= 0.5) add({ ...base, value: '0%', status: 'good', detail: 'No tienes pagos de deuda pendientes.', tip: 'Usa tus tarjetas solo por lo que puedas pagar completo.' });
    else if (!(inc > 0)) add({ ...base, value: '—', status: 'none', detail: `Pagas ${money0(mins)} al mes en mínimos y mensualidades.`, tip: 'Registra tus ingresos para medir cuánto se llevan tus deudas.' });
    else {
      const r = mins / inc;
      const status = r < 0.2 ? 'good' : r < 0.36 ? 'warn' : 'crit';
      add({ ...base, value: pct(r), status, detail: `Tus pagos mínimos y mensualidades (${money0(mins)}) son ${pct(r)} de tu ingreso promedio de ${money0(inc)} al mes.`,
        tip: status === 'good' ? 'Tienes margen. Evita sumar deudas nuevas.' : 'No tomes deuda nueva y usa el plan de pago para liquidar primero la más cara.' });
    }
  }
  const intMonth = sum(cards.map(([, ci]) => ci.monthlyInterest)) + sum(loans.map(([l, li]) => li.bal * (+l.apr || 0) / 1200));
  if (intMonth > 0.5) {
    const priciest = [...cards.filter(([, ci]) => ci.debt > 0.5).map(([c]) => c), ...loans.filter(([, li]) => li.bal > 0.5).map(([l]) => l)].sort((a, b) => (+b.apr || 0) - (+a.apr || 0))[0];
    const base = { id: 'interest', group: 'riesgo', name: 'Costo de intereses', value: `${money0(intMonth)}/mes`, link: '#deudas', rule: 'Intereses contra ingreso: Verde menos de 5% · Amarillo 5–10% · Rojo más de 10%' };
    const tip = priciest ? `Lo más caro es ${priciest.name} (${+priciest.apr || 0}% anual): ahí rinde más cada peso extra.` : '';
    if (!(inc > 0)) add({ ...base, status: 'none', detail: `Pagas cerca de ${money0(intMonth)} al mes en intereses.`, tip });
    else { const r = intMonth / inc; add({ ...base, status: r < 0.05 ? 'good' : r < 0.1 ? 'warn' : 'crit', detail: `Pagas cerca de ${money0(intMonth)} al mes en intereses, ${pct(r, 1)} de tu ingreso.`, tip }); }
  }
  const em = emergencyInfo();
  {
    const base = { id: 'emergency', group: 'riesgo', name: 'Fondo de emergencia', link: '#ahorro', rule: 'Verde 3 meses de gastos o más · Amarillo 1–3 meses · Rojo menos de 1 mes' };
    if (em.coverage === null) add({ ...base, value: '—', status: 'none', detail: 'Aún no hay gastos registrados para calcularlo.', tip: 'Registra tus gastos de un mes.' });
    else {
      const c = em.coverage;
      add({ ...base, value: `${c.toLocaleString('es-MX', { maximumFractionDigits: 1 })} ${c >= 0.95 && c < 1.05 ? 'mes' : 'meses'}`, status: c >= 3 ? 'good' : c >= 1 ? 'warn' : 'crit',
        detail: `Tienes ${money0(em.fund)} ${em.flagged ? 'en tu fondo de emergencia' : 'en metas de ahorro'}; tus gastos promedian ${money0(em.avgExp)} al mes.`,
        tip: c < 3 ? `Te faltan ${money0(em.avgExp * 3 - em.fund)} para cubrir 3 meses.` : 'Bien cubierto. El siguiente objetivo son 6 meses.' });
    }
  }
  if (cards.length || loans.length) {
    const up = upcomingPayments().filter(u => !u.paid);
    const urgent = up.filter(u => u.days <= 2), soon = up.filter(u => u.days <= 7);
    const next = up[0];
    add({ id: 'dues', group: 'riesgo', name: 'Pagos próximos', link: '#deudas', status: urgent.length ? 'crit' : soon.length ? 'warn' : 'good',
      value: up.length ? `${up.length} ${up.length === 1 ? 'pendiente' : 'pendientes'}` : 'Al corriente',
      detail: next ? `El siguiente es ${next.name}, vence ${dueText(next.date)}.` : 'No tienes pagos pendientes en los próximos 31 días.',
      tip: urgent.length ? `Paga ya ${urgent.map(u => u.name).join(' y ')} para evitar recargos e intereses.` : soon.length ? 'Programa estos pagos esta semana.' : 'Sigue pagando antes de la fecha límite.',
      rule: 'Verde nada vence en 7 días · Amarillo vence en 3 a 7 días · Rojo vence en 2 días o menos' });
  }
  if (state.accounts.length) {
    const neg = state.accounts.filter(a => (k.acc[a.id] ?? 0) < -0.005);
    const liquid = sum(state.accounts.map(a => Math.max(0, k.acc[a.id] ?? 0)));
    const need = em.avgExp * 0.25;
    add({ id: 'cash', group: 'riesgo', name: 'Dinero disponible', value: money0(liquid), link: '#inicio',
      status: neg.length ? 'crit' : liquid < need ? 'warn' : 'good',
      detail: neg.length ? `En negativo: ${neg.map(a => a.name).join(', ')}.` : `Tienes ${money0(liquid)} en tus cuentas, fuera de tus metas.`,
      tip: neg.length ? 'Registra el ingreso que falta o transfiere para cubrir ese saldo.' : liquid < need ? 'Te alcanza para menos de una semana de gastos.' : 'Tienes para tus gastos inmediatos.',
      rule: 'Verde al menos una semana de gastos · Amarillo menos de una semana · Rojo alguna cuenta en negativo' });
  }

  const pf = state.investments.length ? portfolio() : null;
  if (pf && pf.value > 0) {
    const kinds = Object.entries(pf.byKind).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]);
    const [topKind, topVal] = kinds[0];
    const share = topVal / pf.value;
    const risky = (pf.byKind.cripto || 0) / pf.value;
    let status = share < 0.5 ? 'good' : share < 0.8 ? 'warn' : 'crit';
    if (DIVERSIFIED.has(topKind) && status !== 'good') status = status === 'crit' ? 'warn' : 'good';
    if (risky > 0.2 && status === 'good') status = 'warn';
    add({ id: 'diversif', group: 'riesgo', name: 'Diversificación', value: `${pct(share)} en ${INV_SHORT[topKind] || 'Otro'}`, status, link: '#inversiones',
      detail: `Tu portafolio vale ${money0(pf.value)}, repartido en ${kinds.length} ${kinds.length === 1 ? 'tipo' : 'tipos'} de inversión${risky > 0 ? `; ${pct(risky)} está en criptomonedas` : ''}.`,
      tip: status === 'good' ? 'Buen reparto. Revísalo una o dos veces al año.'
        : risky > 0.2 && share < 0.8 && topKind !== 'cripto' ? 'Las criptomonedas son muy volátiles: mantenlas como una parte pequeña del portafolio.'
        : `Tienes ${pct(share)} en ${(INV_KINDS[topKind] || 'un solo tipo').toLowerCase()}. Repartir entre varios tipos reduce el golpe si uno cae.`,
      rule: 'Verde ningún tipo pasa de 50% (o es un fondo diversificado) y cripto hasta 20% · Amarillo 50–80% · Rojo más de 80% en un solo tipo' });
  }

  /* ---- Progreso: cómo vas en el periodo, con historial ---- */
  const hist = fn => months.map(m => [m, fn(m)]);
  {
    const sv = savingsFor(w);
    const s = sv.s;
    add({ id: 'savings', group: 'progreso', name: 'Tasa de ahorro', link: '#movimientos', status: sv.status,
      value: sv.rate === null || sv.rate === undefined ? '—' : pct(sv.rate),
      detail: s && (s.income || s.expense) ? `Ingresaste ${money0(s.income)} y gastaste ${money0(s.expense)} (${w.label}).` : 'Sin ingresos ni gastos en este periodo.',
      tip: sv.rate === null || sv.rate === undefined ? 'Registra tus ingresos y gastos.' : sv.rate < 0.2 ? `Para llegar a 20% necesitas gastar ${money0(s.expense - s.income * 0.8)} menos.` : 'Excelente. Lleva ese excedente a tus metas o a tus deudas.',
      rule: 'Lo que te queda de tus ingresos: Verde 20% o más · Amarillo 10–20% · Rojo menos de 10%',
      history: hist(m => savingsFor(windowFor(m)).status) });
  }
  {
    const b = budgetFor(key);
    const base = { id: 'budget', group: 'progreso', name: 'Presupuesto', link: '#presupuesto', rule: 'Verde todo dentro del límite · Amarillo una categoría excedida o gasto más rápido que el mes · Rojo dos o más excedidas o el total excedido' };
    if (b.status === 'none') add({ ...base, status: 'none', value: '—', detail: 'No tienes límites definidos para este mes.', tip: 'Define cuánto quieres gastar por categoría en Presupuesto.' });
    else add({ ...base, status: b.status,
      value: b.over.length ? `${b.over.length} ${b.over.length === 1 ? 'excedida' : 'excedidas'}` : pct(b.total ? b.spent / b.total : 0),
      detail: `Llevas ${money0(b.spent)} de ${money0(b.total)} presupuestados en ${monthLabel(key)}${b.progress < 1 ? `, con ${pct(b.progress)} del mes transcurrido` : ''}.`,
      tip: b.over.length ? `Te pasaste en ${b.over.map(o => `${o.c} (+${money0(o.sp - o.l)})`).join(', ')}.` : b.fast ? 'Vas gastando más rápido de lo que avanza el mes.' : b.near.length ? `Casi al límite: ${b.near.join(', ')}.` : 'Todas tus categorías van dentro del límite.',
      history: hist(m => budgetFor(m).status) });
  }
  if (state.goals.length) {
    const rated = state.goals.map(g => {
      const gi = goalInfo(g);
      const st = gi.remaining <= 0 ? 'good' : gi.monthsLeft !== null && gi.monthsLeft <= 0 ? 'crit' : gi.perMonth !== null && !(gi.pace >= gi.perMonth * 0.95) ? 'warn' : 'good';
      return { g, gi, st };
    });
    const ok = rated.filter(r => r.st === 'good').length;
    const behind = rated.filter(r => r.st !== 'good').sort((a, b) => (a.st === 'crit' ? -1 : 1) - (b.st === 'crit' ? -1 : 1));
    const first = behind[0];
    add({ id: 'goals', group: 'progreso', name: 'Metas de ahorro', link: '#ahorro', status: worstOf(rated.map(r => r.st)),
      value: `${ok} de ${rated.length} a tiempo`,
      detail: `Llevas ${money0(sum(rated.map(r => r.gi.saved)))} de ${money0(sum(rated.map(r => r.gi.target)))} en tus metas.`,
      tip: !first ? 'Todas tus metas van al ritmo necesario.' : first.st === 'crit' ? `${first.g.name} pasó su fecha sin completarse: ajusta la fecha o la meta.` : `${first.g.name}: aparta ${money0(first.gi.perMonth)} al mes (hoy apartas ${money0(Math.max(0, first.gi.pace))}).`,
      rule: 'Verde todas a tiempo · Amarillo alguna atrasada · Rojo alguna venció sin completarse' });
  }
  {
    const t = trendFor(w, 'nw');
    add({ id: 'nw', group: 'progreso', name: 'Patrimonio neto', link: '#inicio', status: t.status,
      value: t.status === 'none' ? '—' : signed(t.diff),
      detail: t.status === 'none' ? 'Necesita al menos un mes de historial desde que registraste tus cuentas.' : `Pasó de ${money0(t.from)} a ${money0(t.to)} (${w.label}).`,
      tip: t.status === 'crit' ? 'Bajó: gastaste más de lo que ingresaste o tus deudas crecieron. Revisa tus gastos más grandes.' : t.status === 'good' ? 'Sube: lo que tienes menos lo que debes va en aumento.' : t.status === 'warn' ? 'Sin cambios este periodo.' : 'Vuelve en unas semanas.',
      rule: 'Verde sube · Amarillo sin cambio · Rojo baja',
      history: hist(m => trendFor(windowFor(m), 'nw').status) });
  }
  if (cards.length || loans.length) {
    const t = trendFor(w, 'debt');
    add({ id: 'debt', group: 'progreso', name: 'Reducción de deuda', link: '#deudas', status: t.status,
      value: t.status === 'none' ? '—' : t.free ? 'Sin deuda' : signed(t.diff),
      detail: t.status === 'none' ? 'Necesita al menos un mes de historial desde que registraste tus deudas.' : t.free ? 'No tienes deudas.' : `Tu deuda pasó de ${money0(t.from)} a ${money0(t.to)} (${w.label}).`,
      tip: t.status === 'crit' ? 'Subió: tus compras con tarjeta superaron lo que pagaste.' : t.status === 'good' ? (t.free ? 'Sigue así.' : `Bajaste ${money0(-t.diff)}. Sigue así.`) : t.status === 'warn' ? 'No se movió: abona más que el mínimo.' : 'Vuelve en unas semanas.',
      rule: 'Verde baja · Amarillo sin cambio · Rojo sube',
      history: hist(m => trendFor(windowFor(m), 'debt').status) });
  }
  if (pf && pf.value > 0) {
    const infl = (+state.settings.inflation || 0) / 100;
    const base = { id: 'invret', group: 'progreso', name: 'Rendimiento de inversiones', link: '#inversiones',
      rule: `Rendimiento anual contra la inflación (${pct(infl, 1)}): Verde la supera · Amarillo positivo pero debajo · Rojo negativo` };
    if (pf.annual === null) {
      add({ ...base, status: 'none', value: pf.ret === null ? '—' : `${pf.ret >= 0 ? '+' : ''}${pct(pf.ret, 1)} total`,
        detail: 'Se necesitan al menos 3 meses de historial para calcular el rendimiento anual.', tip: 'Actualiza el valor de tus inversiones cada mes.' });
    } else {
      const a = pf.annual;
      const status = a >= infl ? 'good' : a >= 0 ? 'warn' : 'crit';
      add({ ...base, status, value: `${a >= 0 ? '+' : ''}${pct(a, 1)} anual`,
        detail: `Ganancia de ${signed(pf.gain)} sobre ${money0(pf.contributed)} aportados. Anualizado desde que registraste tus inversiones.`,
        tip: status === 'good' ? `Le ganas a la inflación por ${pct(a - infl, 1)} al año.` : status === 'warn' ? 'Ganas, pero menos que la inflación: tu dinero pierde poder de compra.' : 'Vas en pérdida. Si es dinero de largo plazo, evita vender por pánico y revisa tu diversificación.' });
    }
  }

  const rated = items.filter(i => i.status !== 'none');
  const score = rated.length ? Math.round(sum(rated.map(i => SCORE[i.status])) / rated.length) : null;
  const reds = items.filter(i => i.status === 'crit'), yellows = items.filter(i => i.status === 'warn'), greens = items.filter(i => i.status === 'good');
  const status = score === null ? 'none' : reds.length >= 2 || score < 45 ? 'crit' : reds.length === 1 || score < 75 ? 'warn' : 'good';
  const names = l => l.map(i => i.name.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' y $1');
  const headline = status === 'none' ? 'Registra tus datos para encender el semáforo.'
    : status === 'good' ? 'Vas bien. Sigue así.'
    : status === 'crit' ? `Mira aquí: vas mal en ${names(reds.length ? reds : yellows.slice(0, 2))}.`
    : reds.length ? `Mira aquí: ${names(reds)} está en rojo.` : `Vas bien, pero cuida ${names(yellows.slice(0, 2))}.`;
  return (healthCache[key] = { items, score, status, reds, yellows, greens, w, headline, months });
}

/* =========================================================
   Gráficas (SVG a mano)
   ========================================================= */
function niceStep(x) {
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  const f = x / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function niceRange(lo, hi, count = 4) {
  if (hi - lo < 1e-9) { const pad0 = Math.abs(hi) * 0.1 || 1; lo -= pad0; hi += pad0; }
  const step = niceStep((hi - lo) / count);
  return { min: Math.floor(lo / step) * step, max: Math.ceil(hi / step) * step, step };
}
function barPath(x, y, w, h) {
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function columnChart(w, labels, series, tips, aria) {
  const h = 220, m = { l: 58, r: 6, t: 12, b: 26 };
  const all = series.flatMap(s => s.values);
  const { max, step } = niceRange(0, Math.max(1, ...all));
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const y = v => m.t + ih - (v / max) * ih;
  let g = '';
  for (let v = 0; v <= max + step / 2; v += step) {
    g += `<line class="grid" x1="${m.l}" x2="${w - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${esc(moneyCompact(v))}</text>`;
  }
  const gw = iw / labels.length;
  const bw = Math.max(4, Math.min(22, (gw - 16) / series.length - 2));
  const inner = series.length * bw + (series.length - 1) * 2;
  labels.forEach((lab, i) => {
    const x0 = m.l + gw * i + (gw - inner) / 2;
    series.forEach((s, j) => {
      const v = s.values[i];
      if (v > 0) g += `<path class="${s.cls}" d="${barPath(x0 + j * (bw + 2), y(v), bw, y(0) - y(v))}"/>`;
    });
    g += `<text class="tick" x="${m.l + gw * i + gw / 2}" y="${h - 8}" text-anchor="middle">${esc(lab)}</text>`;
  });
  g += `<line class="axis" x1="${m.l}" x2="${w - m.r}" y1="${y(0)}" y2="${y(0)}"/>`;
  labels.forEach((lab, i) => { g += `<rect class="hit" x="${m.l + gw * i}" y="${m.t}" width="${gw}" height="${ih}" data-tip="${esc(tips[i])}"/>`; });
  return `<svg viewBox="0 0 ${w} ${h}" height="${h}" role="img" aria-label="${esc(aria)}">${g}</svg>`;
}

/** Gráfica de línea. `series` es una lista de números (una serie) o [{cls:'k1'|'k2', values}]. */
function lineChart(w, labels, series, tips, aria, opts = {}) {
  if (typeof series[0] === 'number') series = [{ cls: 'k1', values: series }];
  const values = series[0].values;
  const all = series.flatMap(s => s.values);
  const h = opts.height || 200, m = { l: 58, r: 14, t: 26, b: 26 };
  const { min, max, step } = niceRange(opts.zero ? Math.min(0, ...all) : Math.min(...all), Math.max(...all));
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const y = v => m.t + ih - ((v - min) / (max - min)) * ih;
  const gw = iw / labels.length;
  const x = i => m.l + gw * i + gw / 2;
  let g = '';
  for (let v = min; v <= max + step / 2; v += step) {
    g += `<line class="grid" x1="${m.l}" x2="${w - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${esc(moneyCompact(v))}</text>`;
  }
  const pts = values.map((v, i) => `${x(i)},${y(v)}`);
  g += `<path class="area" d="M${x(0)},${m.t + ih}L${pts.join('L')}L${x(values.length - 1)},${m.t + ih}Z"/>`;
  [...series].reverse().forEach(s => { g += `<path class="line ${s.cls}" d="M${s.values.map((v, i) => `${x(i)},${y(v)}`).join('L')}"/>`; });
  labels.forEach((lab, i) => { if (lab) g += `<text class="tick" x="${x(i)}" y="${h - 8}" text-anchor="middle">${esc(lab)}</text>`; });
  const li = values.length - 1;
  series.slice(1).forEach(s => { g += `<circle class="dot ${s.cls}" cx="${x(li)}" cy="${y(s.values[li])}" r="4"/>`; });
  g += `<circle class="dot" cx="${x(li)}" cy="${y(values[li])}" r="5"/>`;
  const below = li > 0 && values[li - 1] > values[li];
  g += `<text class="end-label" x="${x(li) - 8}" y="${y(values[li]) + (below ? 22 : -12)}" text-anchor="end">${esc(money0(values[li]))}</text>`;
  labels.forEach((lab, i) => { g += `<rect class="hit" x="${m.l + gw * i}" y="${m.t - 10}" width="${gw}" height="${ih + 10}" data-tip="${esc(tips[i])}"/>`; });
  return `<svg viewBox="0 0 ${w} ${h}" height="${h}" role="img" aria-label="${esc(aria)}">${g}</svg>`;
}

function hbars(entries, total, what = 'del gasto', emptyMsg = 'Sin gastos registrados en este mes.', showPct = false) {
  if (!entries.length) return `<div class="empty">${esc(emptyMsg)}</div>`;
  const max = Math.max(...entries.map(e => e[1]));
  return `<div class="hbars">${entries.map(([name, v]) => `
    <div class="hbar" data-tip="${esc(`${name}\n${money(v)} · ${pct(total ? v / total : 0)} ${what}`)}">
      <div class="hbar-top"><span>${esc(name)}</span><span class="num">${showPct ? `<span class="muted">${pct(total ? v / total : 0)}</span> · ` : ''}${esc(money0(v))}</span></div>
      <div class="hbar-track"><span style="width:${(v / max * 100).toFixed(2)}%"></span></div>
    </div>`).join('')}</div>`;
}

const afterRender = [];
function drawCharts() {
  while (afterRender.length) { try { afterRender.shift()(); } catch (e) { console.error(e); } }
}

/* =========================================================
   Componentes de interfaz
   ========================================================= */
const tile = (label, value, sub = '', cls = '') => `<div class="tile ${cls}"><div class="tile-label">${label}</div><div class="tile-value">${value}</div>${sub ? `<div class="tile-sub">${sub}</div>` : ''}</div>`;
const pill = (kind, text) => `<span class="pill ${kind}">${esc(text)}</span>`;
const meter = (ratio, kind = '') => `<div class="meter ${kind}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(clamp(ratio, 0, 1) * 100)}"><span style="width:${(clamp(ratio, 0, 1) * 100).toFixed(1)}%"></span></div>`;
const lampHTML = (status, size = '') => `<span class="semaforo ${size}" role="img" aria-label="Semáforo en ${LIGHT[status]}"><span class="lamp rojo${status === 'crit' ? ' on' : ''}"></span><span class="lamp amarillo${status === 'warn' ? ' on' : ''}"></span><span class="lamp verde${status === 'good' ? ' on' : ''}"></span></span>`;
const luz = s => `<span class="luz ${s}" aria-hidden="true"></span><span class="sr">${LIGHT[s]}</span>`;
function semStrip(ids) {
  const h = health();
  const its = ids.map(id => h.items.find(i => i.id === id)).filter(Boolean);
  if (!its.length || !hasData(state)) return '';
  return `<div class="sem-strip">${its.map(i => `<a class="sem-chip" href="#semaforo" data-tip="${esc(`${i.name}: ${LIGHT[i.status]}\n${i.tip}`)}">${luz(i.status)}<span>${esc(i.name)}</span><b>${esc(i.value)}</b></a>`).join('')}</div>`;
}
function deltaText(cur, prev, upIsGood) {
  if (!prev) return 'sin datos del mes anterior';
  const d = (cur - prev) / prev;
  if (Math.abs(d) < 0.005) return 'igual que el mes anterior';
  const up = d > 0;
  const cls = up === upIsGood ? 'pos' : 'neg';
  return `<span class="${cls}">${up ? '▲' : '▼'} ${pct(Math.abs(d))}</span> vs. mes anterior`;
}
function dueText(date) {
  const d = daysBetween(today(), date);
  if (d === 0) return 'hoy';
  if (d === 1) return 'mañana';
  return `en ${d} días · ${date.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}`;
}

function txRow(t) {
  const ty = TYPES[t.type] || TYPES.gasto;
  const parts = [];
  if (t.category) parts.push(t.category);
  if (t.from) parts.push(entityName(t.from) + (t.to ? ' → ' + entityName(t.to) : ''));
  else if (t.to) parts.push(entityName(t.to));
  const sign = t.type === 'ingreso' ? '+' : t.type === 'gasto' ? '−' : '';
  const cls = t.type === 'ingreso' ? 'pos' : t.type === 'gasto' ? '' : 'muted';
  return `<button class="row" data-action="tx-edit" data-id="${esc(t.id)}">
    <span class="row-icon t-${esc(t.type)}" aria-hidden="true">${esc(ty.badge)}</span>
    <span class="row-main"><span class="row-title" style="display:block">${esc(t.desc || ty.label)}</span><span class="row-sub" style="display:block">${esc(ty.label)}${parts.length ? ' · ' + esc(parts.join(' · ')) : ''}</span></span>
    <span class="row-amount ${cls}">${sign}${esc(money(t.amount))}</span>
  </button>`;
}

/* =========================================================
   Vistas
   ========================================================= */
const VIEWS = { inicio: viewInicio, semaforo: viewSemaforo, movimientos: viewMovimientos, presupuesto: viewPresupuesto, ahorro: viewAhorro, inversiones: viewInversiones, deudas: viewDeudas, ajustes: viewAjustes };

function render() {
  const fn = VIEWS[ui.view] || viewInicio;
  $('#view').innerHTML = fn();
  $$('.nav a').forEach(a => { if (a.dataset.nav === ui.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('#month-label').textContent = monthLabel(ui.month);
  $('#month-switch').hidden = !['inicio', 'semaforo', 'movimientos', 'presupuesto'].includes(ui.view);
  const badge = $('#sem-badge');
  if (hasData(state)) {
    const h = health();
    badge.innerHTML = lampHTML(h.status, 'sm');
    badge.setAttribute('aria-label', `Semáforo financiero en ${LIGHT[h.status]}. Ver detalle`);
    badge.hidden = false;
  } else badge.hidden = true;
  $('#demo-banner').hidden = !state.demo;
  drawCharts();
}

/* ---------- Inicio ---------- */
function viewInicio() {
  const k = calc();
  if (!hasData(state)) return onboarding();
  const ms = monthStats(ui.month);
  const prev = monthStats(shiftMonth(ui.month, -1));
  const label = monthLabel(ui.month);

  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(ui.month, i - 5));
  const stats = months.map(monthStats);
  afterRender.push(() => {
    const el = $('#ch-flow'); if (!el) return;
    el.innerHTML = columnChart(el.clientWidth || 600, months.map(monthShort),
      [{ cls: 's1', values: stats.map(s => s.income) }, { cls: 's2', values: stats.map(s => s.expense) }],
      months.map((mk, i) => `${monthLabel(mk)}\nIngresos: ${money(stats[i].income)}\nGastos: ${money(stats[i].expense)}\nBalance: ${money(stats[i].net)}`),
      'Ingresos y gastos de los últimos seis meses');
  });
  const nwVals = months.map(mk => { const [y, m] = mk.split('-').map(Number); const end = new Date(y, m, 0); return netWorthAt(iso(end < today() ? end : today())); });
  afterRender.push(() => {
    const el = $('#ch-nw'); if (!el) return;
    el.innerHTML = lineChart(el.clientWidth || 600, months.map(monthShort), nwVals, months.map((mk, i) => `${monthLabel(mk)}\nPatrimonio neto: ${money(nwVals[i])}`), 'Patrimonio neto al cierre de cada mes');
  });

  const cats = Object.entries(ms.byCat).sort((a, b) => b[1] - a[1]);
  const top = cats.slice(0, 7);
  if (cats.length > 7) top.push(['Otras categorías', sum(cats.slice(7).map(c => c[1]))]);

  const upcoming = upcomingPayments();

  return `
  <div class="page-head"><div><h1>Resumen</h1><p>Así van tus finanzas en ${esc(label)}.</p></div></div>
  <div class="tiles">
    ${tile('Ingresos', esc(money0(ms.income)), deltaText(ms.income, prev.income, true))}
    ${tile('Gastos', esc(money0(ms.expense)), deltaText(ms.expense, prev.expense, false))}
    ${tile('Balance del mes', esc(money0(ms.net)), ms.rate === null ? 'sin ingresos registrados' : `Tasa de ahorro: <strong>${pct(ms.rate)}</strong>`)}
    ${tile('Patrimonio neto', esc(money0(k.netWorth)), `Tienes ${esc(money0(k.assets))} · debes ${esc(money0(k.debt))}`, 'hero')}
  </div>
  ${semHero(false)}
  <div class="grid-2">
    <section class="panel">
      <div class="panel-head"><div><h2>Ingresos y gastos</h2><p>Últimos seis meses</p></div>
        <div class="legend"><span><i class="s1"></i>Ingresos</span><span><i class="s2"></i>Gastos</span></div></div>
      <div class="chart" id="ch-flow"></div>
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>¿En qué se va tu dinero?</h2><p>Gastos por categoría · ${esc(label)}</p></div><a class="btn btn-sm" href="#presupuesto">Presupuesto</a></div>
      ${hbars(top, ms.expense)}
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Próximos pagos</h2><p>Tarjetas y préstamos en los siguientes 31 días</p></div><a class="btn btn-sm" href="#deudas">Deudas</a></div>
      ${upcoming.length ? `<div class="list">${upcoming.map(u => `
        <div class="row">
          <span class="row-main"><span class="row-title" style="display:block">${esc(u.name)}</span><span class="row-sub" style="display:block">${esc(u.kindLabel)} · ${esc(dueText(u.date))}</span></span>
          <span style="text-align:right"><span class="row-amount" style="display:block">${esc(money(u.amount))}</span>${u.paid ? pill('good', 'Pagado') : pill(u.days <= 3 ? 'crit' : u.days <= 7 ? 'warn' : 'plain', u.days <= 3 ? 'Urgente' : 'Pendiente')}</span>
        </div>`).join('')}</div>` : `<div class="empty">No tienes pagos programados. Agrega tus tarjetas o préstamos en Deudas.</div>`}
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Cuentas</h2><p>Saldo disponible hoy</p></div><button class="btn btn-sm" data-action="acc-new">Agregar cuenta</button></div>
      ${state.accounts.length ? `<div class="list">${state.accounts.map(a => `
        <button class="row" data-action="acc-edit" data-id="${esc(a.id)}">
          <span class="row-icon" aria-hidden="true">${esc(a.name.slice(0, 1).toUpperCase())}</span>
          <span class="row-main"><span class="row-title" style="display:block">${esc(a.name)}</span><span class="row-sub" style="display:block">${esc(ACC_KINDS[a.kind] || 'Cuenta')}</span></span>
          <span class="row-amount ${(k.acc[a.id] ?? 0) < 0 ? 'neg' : ''}">${esc(money(k.acc[a.id] ?? 0))}</span>
        </button>`).join('')}
        <div class="row"><span class="row-main muted">Total en cuentas</span><span class="row-amount">${esc(money(sum(Object.values(k.acc))))}</span></div>
        </div>` : `<div class="empty">Agrega tu cuenta de banco o tu efectivo para empezar a registrar movimientos.<button class="btn btn-primary" data-action="acc-new">Agregar cuenta</button></div>`}
    </section>
  </div>
  <div class="grid-2">
    <section class="panel">
      <div class="panel-head"><div><h2>Patrimonio neto</h2><p>Lo que tienes menos lo que debes, al cierre de cada mes</p></div></div>
      <div class="chart" id="ch-nw"></div>
    </section>
    ${investmentsSummary()}
  </div>`;
}

function investmentsSummary() {
  if (!state.investments.length) return `<section class="panel"><div class="panel-head"><div><h2>Inversiones</h2><p>Haz que tu dinero trabaje</p></div></div>
    <div class="empty">Registra tus CETES, fondos, acciones o Afore para seguir su rendimiento.<button class="btn btn-primary" data-action="inv-new">Agregar inversión</button></div></section>`;
  const pf = portfolio();
  const up = pf.gain >= 0;
  return `<section class="panel">
    <div class="panel-head"><div><h2>Inversiones</h2><p>Valor actual de tu portafolio</p></div><a class="btn btn-sm" href="#inversiones">Ver inversiones</a></div>
    <div><span class="big-num">${esc(money0(pf.value))}</span> <span class="${up ? 'pos' : 'neg'}">${esc(signed(pf.gain))}${pf.ret !== null ? ` (${up ? '+' : ''}${pct(pf.ret, 1)})` : ''}</span></div>
    <div class="list">${[...pf.list].sort((a, b) => b[1].value - a[1].value).slice(0, 4).map(([v, ii]) => `
      <div class="row"><span class="row-main"><span class="row-title" style="display:block">${esc(v.name)}</span><span class="row-sub" style="display:block">${esc(INV_SHORT[v.kind] || 'Otro')} · ${pf.value > 0 ? pct(Math.max(0, ii.value) / pf.value) : '0%'} del portafolio</span></span>
      <span style="text-align:right"><span class="row-amount" style="display:block">${esc(money0(ii.value))}</span><span class="small ${ii.gain >= 0 ? 'pos' : 'neg'}">${ii.ret === null ? '' : `${ii.gain >= 0 ? '+' : ''}${pct(ii.ret, 1)}`}</span></span></div>`).join('')}</div>
  </section>`;
}

function semHero(full) {
  const h = health();
  const look = [...h.reds, ...h.yellows].slice(0, full ? 6 : 3);
  const period = h.w ? h.w.label : monthLabel(ui.month);
  return `<section class="panel sem-hero">
    ${lampHTML(h.status, 'lg')}
    <div class="sem-hero-body">
      <div class="label">Semáforo financiero · ${esc(period)}</div>
      <h2>${esc(h.headline)}</h2>
      <div class="sem-count">
        ${h.score !== null ? `<span class="sem-score">${h.score}<small> / 100</small></span>` : ''}
        <span>${luz('good')} ${h.greens.length} en verde</span>
        <span>${luz('warn')} ${h.yellows.length} en amarillo</span>
        <span>${luz('crit')} ${h.reds.length} en rojo</span>
      </div>
      ${look.length ? `<div class="label">Mira aquí</div><div class="look">${look.map(i => `
        <a class="look-item" href="${i.link}">${luz(i.status)}<span><strong>${esc(i.name)} · ${esc(i.value)}</strong><span class="small">${esc(i.tip)}</span></span></a>`).join('')}</div>` : ''}
      ${full ? `<p class="small muted">Los indicadores de riesgo miden tu situación de hoy. Los de progreso miden ${esc(period)}${h.w?.rolling ? ' para no castigar un mes a medias' : ''}.</p>` : `<div class="btn-row"><a class="btn btn-sm" href="#semaforo">Ver semáforo completo</a></div>`}
    </div>
  </section>`;
}

function viewSemaforo() {
  if (!hasData(state)) return onboarding();
  const h = health();
  const cur = mKey(today());
  const row = i => `
    <a class="sem-row" href="${i.link}">
      ${lampHTML(i.status, 'sm')}
      <span><span class="sem-row-title">${esc(i.name)}</span><br><span class="small muted">${LIGHT_MSG[i.status]}</span></span>
      <span class="sem-row-value">${esc(i.value)}</span>
      <span class="sem-row-body">
        <span>${esc(i.detail)}</span>
        <span class="tip">→ ${esc(i.tip)}</span>
        ${i.history ? `<span class="sem-hist">${i.history.map(([m, s]) => `<span data-tip="${esc(`${m === cur ? 'Últimos 30 días' : monthLabel(m)}: ${LIGHT[s]}`)}">${luz(s)}${esc(m === cur ? 'hoy' : monthShort(m))}</span>`).join('')}</span>` : ''}
        <span class="rule">${esc(i.rule)}</span>
      </span>
    </a>`;
  const group = g => h.items.filter(i => i.group === g);
  return `
  <div class="page-head"><div><h1>Semáforo</h1><p>Verde: vas bien. Amarillo: ponle atención. Rojo: aquí vas mal. Toca un indicador para ir a esa sección.</p></div></div>
  ${semHero(true)}
  <div class="grid-2">
    <section class="panel"><div class="panel-head"><div><h2>Riesgos</h2><p>Lo que puede meterte en problemas, según tu situación de hoy</p></div></div>
      <div class="sem-list">${group('riesgo').map(row).join('') || '<p class="muted">Agrega cuentas, tarjetas o préstamos.</p>'}</div></section>
    <section class="panel"><div class="panel-head"><div><h2>Progreso</h2><p>Cómo vas en ${esc(h.w ? h.w.label : monthLabel(ui.month))} y en los últimos seis meses</p></div></div>
      <div class="sem-list">${group('progreso').map(row).join('')}</div></section>
  </div>`;
}

function upcomingPayments() {
  const t = today();
  const out = [];
  state.cards.forEach(c => {
    const ci = cardInfo(c);
    if (ci.debt <= 0.5 && ci.paidThisPeriod <= 0) return;
    out.push({ name: c.name, kindLabel: `Tarjeta · mínimo ${money0(ci.minPay)}`, date: ci.nextPay, days: daysBetween(t, ci.nextPay), amount: ci.debt, paid: ci.paidThisPeriod >= ci.minPay && ci.paidThisPeriod > 0 });
  });
  state.loans.forEach(l => {
    const li = loanInfo(l);
    if (li.bal <= 0.5) return;
    out.push({ name: l.name, kindLabel: 'Préstamo · mensualidad', date: li.nextPay, days: daysBetween(t, li.nextPay), amount: +l.payment || 0, paid: li.paidThisPeriod >= (+l.payment || 0) * 0.99 });
  });
  return out.filter(u => u.days <= 31).sort((a, b) => a.date - b.date);
}

function onboarding() {
  return `
  <div class="page-head"><div><h1>Bienvenido a Finanzake</h1><p>Empieza registrando dónde está tu dinero y lo que debes. Con eso calculamos tu patrimonio neto, tus pagos próximos y tu plan para salir de deudas.</p></div></div>
  <div class="grid-2">
    <section class="panel"><h2>1. Tus cuentas</h2><p class="muted">Cuenta de nómina, ahorro o el efectivo que traes. Solo necesitas el saldo de hoy.</p><div class="btn-row"><button class="btn btn-primary" data-action="acc-new">Agregar cuenta</button></div></section>
    <section class="panel"><h2>2. Tarjetas de crédito</h2><p class="muted">Límite, deuda actual, tasa anual y tus fechas de corte y de pago.</p><div class="btn-row"><button class="btn" data-action="card-new">Agregar tarjeta</button></div></section>
    <section class="panel"><h2>3. Préstamos</h2><p class="muted">Auto, hipoteca, personal o de nómina: saldo pendiente, tasa y mensualidad.</p><div class="btn-row"><button class="btn" data-action="loan-new">Agregar préstamo</button></div></section>
    <section class="panel"><h2>4. Metas de ahorro</h2><p class="muted">Tu fondo de emergencia, un viaje o el enganche de una casa.</p><div class="btn-row"><button class="btn" data-action="goal-new">Crear meta</button></div></section>
  </div>
  <div class="empty">¿Prefieres explorar primero? <button class="btn" data-action="demo-load">Ver con datos de ejemplo</button></div>`;
}

/* ---------- Movimientos ---------- */
function viewMovimientos() {
  const ms = monthStats(ui.month);
  return `
  <div class="page-head"><div><h1>Movimientos</h1><p>Todo lo que entró y salió en ${esc(monthLabel(ui.month))}.</p></div>
    <div class="btn-row"><button class="btn btn-primary" data-action="tx-new">Registrar movimiento</button></div></div>
  ${semStrip(['savings', 'budget', 'nw'])}
  <div class="tiles">
    ${tile('Ingresos', `<span class="pos">${esc(money0(ms.income))}</span>`)}
    ${tile('Gastos', esc(money0(ms.expense)))}
    ${tile('Ahorrado e invertido', esc(money0(ms.saved + ms.invested)), 'aportes menos retiros')}
    ${tile('Pagado a deudas', esc(money0(ms.debtPaid)), 'tarjetas y préstamos')}
  </div>
  <section class="panel">
    <div class="filters">
      <select id="tx-type" aria-label="Tipo de movimiento">
        <option value="">Todos los tipos</option>
        ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${ui.txType === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
      </select>
      <input id="tx-q" type="search" placeholder="Buscar por descripción o categoría" value="${esc(ui.txQuery)}" aria-label="Buscar">
    </div>
    <div id="tx-list">${txListHTML()}</div>
  </section>`;
}

function txListHTML() {
  const q = ui.txQuery.trim().toLowerCase();
  const list = state.transactions
    .filter(t => t.date.startsWith(ui.month))
    .filter(t => !ui.txType || t.type === ui.txType)
    .filter(t => !q || `${t.desc} ${t.category} ${entityName(t.from)} ${entityName(t.to)}`.toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date) || 0);
  if (!list.length) return `<div class="empty">${state.transactions.length ? 'No hay movimientos con esos filtros en este mes.' : 'Aún no registras movimientos.'}<button class="btn btn-primary" data-action="tx-new">Registrar movimiento</button></div>`;
  let html = '', cur = '';
  list.forEach(t => {
    if (t.date !== cur) {
      if (cur) html += '</div>';
      cur = t.date;
      html += `<div class="day-head">${esc(fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' }))}</div><div class="list">`;
    }
    html += txRow(t);
  });
  return html + '</div>';
}

/* ---------- Presupuesto ---------- */
function viewPresupuesto() {
  const ms = monthStats(ui.month);
  const cats = state.categories.gasto;
  const budgeted = cats.filter(c => +state.budgets[c] > 0);
  const totalBudget = sum(budgeted.map(c => +state.budgets[c]));
  const spentInBudget = sum(budgeted.map(c => ms.byCat[c] || 0));
  const unbudgeted = Object.entries(ms.byCat).filter(([c]) => !(+state.budgets[c] > 0)).sort((a, b) => b[1] - a[1]);
  const t = today();
  const isCur = ui.month === mKey(t);
  const dim = daysInMonth(t.getFullYear(), t.getMonth());
  const monthProgress = isCur ? t.getDate() / dim : 1;

  const needs = sum(Object.entries(ms.byCat).filter(([c]) => NEEDS.has(c)).map(e => e[1]));
  const wants = ms.expense - needs;
  const savings = ms.saved + ms.invested + ms.debtPaid;
  const inc = ms.income;
  const rule = [
    ['Necesidades', 0.5, needs, 'Vivienda, servicios, súper, transporte, salud, seguros…'],
    ['Deseos', 0.3, wants, 'Restaurantes, entretenimiento, ropa, suscripciones…'],
    ['Ahorro y deudas', 0.2, savings, 'Aportes a metas e inversiones y pagos a tarjetas y préstamos'],
  ];

  return `
  <div class="page-head"><div><h1>Presupuesto</h1><p>Límites por categoría para ${esc(monthLabel(ui.month))}${isCur ? ` · llevas ${pct(monthProgress)} del mes` : ''}.</p></div>
    <div class="btn-row"><button class="btn btn-primary" data-action="budget-edit">Editar límites</button></div></div>
  ${semStrip(['budget', 'savings'])}
  <div class="tiles">
    ${tile('Presupuestado', esc(money0(totalBudget)))}
    ${tile('Gastado', esc(money0(spentInBudget)), 'en categorías con límite')}
    ${tile('Disponible', `<span class="${totalBudget - spentInBudget < 0 ? 'neg' : ''}">${esc(money0(totalBudget - spentInBudget))}</span>`)}
    ${tile('Gasto sin límite', esc(money0(sum(unbudgeted.map(e => e[1])))), `${unbudgeted.length} ${unbudgeted.length === 1 ? 'categoría' : 'categorías'}`)}
  </div>
  <div class="grid-2">
    <section class="panel">
      <div class="panel-head"><h2>Por categoría</h2></div>
      ${budgeted.length ? `<div class="hbars">${budgeted.map(c => {
        const lim = +state.budgets[c], sp = ms.byCat[c] || 0, r = sp / lim;
        const pace = isCur && r > monthProgress + 0.15 && r <= 1;
        const [kind, text] = r > 1 ? ['crit', 'Excedido'] : r >= 0.85 ? ['warn', 'Casi al límite'] : pace ? ['serious', 'Ritmo alto'] : ['good', 'En orden'];
        return `<div class="hbar">
          <div class="hbar-top"><span>${esc(c)}</span>${pill(kind, text)}</div>
          ${meter(r, kind)}
          <div class="meter-legend"><span class="num">${esc(money0(sp))} de ${esc(money0(lim))}</span><span class="num">${r > 1 ? `te pasaste ${esc(money0(sp - lim))}` : `quedan ${esc(money0(lim - sp))}`}</span></div>
        </div>`;
      }).join('')}</div>` : `<div class="empty">Define cuánto quieres gastar al mes en cada categoría.<button class="btn btn-primary" data-action="budget-edit">Definir límites</button></div>`}
      ${unbudgeted.length ? `<div><div class="label" style="margin:6px 0 4px">Sin límite definido</div><div class="list">${unbudgeted.map(([c, v]) => `<div class="row"><span class="row-main">${esc(c)}</span><span class="row-amount">${esc(money(v))}</span></div>`).join('')}</div></div>` : ''}
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Regla 50/30/20</h2><p>Una guía para repartir tus ingresos de ${esc(money0(inc))}</p></div></div>
      ${inc > 0 ? `<div class="hbars">${rule.map(([name, share, actual, hint]) => {
        const target = inc * share, r = actual / inc;
        const ok = name === 'Ahorro y deudas' ? r >= share : r <= share;
        return `<div class="hbar">
          <div class="hbar-top"><span><strong>${esc(name)}</strong> · meta ${pct(share)}</span>${pill(ok ? 'good' : 'warn', pct(r))}</div>
          ${meter(actual / Math.max(target, 1), ok ? 'good' : 'warn')}
          <div class="meter-legend"><span>${esc(hint)}</span><span class="num">${esc(money0(actual))} / ${esc(money0(target))}</span></div>
        </div>`;
      }).join('')}</div>` : `<div class="empty">Registra tus ingresos del mes para comparar contra la regla 50/30/20.</div>`}
      <p class="small muted">Las categorías de necesidades son: ${esc([...NEEDS].join(', '))}. El resto cuenta como deseos.</p>
    </section>
  </div>`;
}

/* ---------- Ahorro ---------- */
function viewAhorro() {
  const k = calc();
  const totalGoals = sum(Object.values(k.goal));
  const liquid = sum(Object.values(k.acc).map(v => Math.max(0, v)));
  const { avgExp, coverage, flagged } = emergencyInfo();
  const emergency = flagged ? [1] : [];
  const [ck, ct] = coverage === null ? ['plain', 'Sin datos'] : coverage >= 6 ? ['good', 'Sólido'] : coverage >= 3 ? ['good', 'Adecuado'] : coverage >= 1 ? ['warn', 'En construcción'] : ['crit', 'Insuficiente'];
  const cur = monthStats(mKey(today()));

  return `
  <div class="page-head"><div><h1>Ahorro</h1><p>Tus metas, cuánto te falta y cuánto apartar cada mes.</p></div>
    <div class="btn-row"><button class="btn btn-primary" data-action="goal-new">Nueva meta</button></div></div>
  ${semStrip(['emergency', 'goals', 'savings'])}
  <div class="tiles">
    ${tile('Ahorrado en metas', esc(money0(totalGoals)), '', 'hero')}
    ${tile('Aportado este mes', esc(money0(cur.saved)))}
    ${tile('Gasto mensual promedio', esc(money0(avgExp)), 'últimos tres meses')}
    ${tile('Dinero en cuentas', esc(money0(liquid)), 'fuera de tus metas')}
  </div>
  <section class="panel">
    <div class="panel-head"><div><h2>Fondo de emergencia</h2><p>Lo recomendable es cubrir de 3 a 6 meses de gastos.</p></div>${pill(ck, ct)}</div>
    ${coverage === null ? `<p class="muted">Registra tus gastos para calcular cuántos meses cubre tu ahorro.</p>` : `
      <div class="big-num">${coverage.toLocaleString('es-MX', { maximumFractionDigits: 1 })} meses</div>
      ${meter(coverage / 6, coverage >= 3 ? 'good' : coverage >= 1 ? 'warn' : 'crit')}
      <div class="meter-legend"><span>0</span><span>3 meses · ${esc(money0(avgExp * 3))}</span><span>6 meses · ${esc(money0(avgExp * 6))}</span></div>
      <p class="small muted">${emergency.length ? 'Calculado con tus metas marcadas como fondo de emergencia.' : 'Calculado con todas tus metas. Marca una como fondo de emergencia para afinar el cálculo.'}</p>`}
  </section>
  ${state.goals.length ? `<div class="grid-2">${state.goals.map(g => {
    const gi = goalInfo(g);
    const done = gi.remaining <= 0;
    let status;
    if (done) status = pill('good', 'Meta cumplida');
    else if (gi.monthsLeft !== null && gi.monthsLeft <= 0) status = pill('crit', 'Fecha vencida');
    else if (gi.perMonth !== null && gi.pace > 0 && gi.pace >= gi.perMonth * 0.95) status = pill('good', 'A tiempo');
    else if (gi.perMonth !== null) status = pill('warn', 'Necesitas acelerar');
    else status = pill('plain', 'Sin fecha');
    return `<section class="panel">
      <div class="entity-head"><div><h3>${esc(g.name)}</h3><p class="small muted">${g.kind === 'emergencia' ? 'Fondo de emergencia' : 'Meta'}${g.deadline ? ' · para ' + esc(fmtDate(g.deadline)) : ''}</p></div>${status}</div>
      <div><span class="big-num">${esc(money0(gi.saved))}</span> <span class="muted">de ${esc(money0(gi.target))}</span></div>
      ${meter(gi.progress, done ? 'good' : '')}
      <dl class="kv">
        <div><dt>Avance</dt><dd>${pct(clamp(gi.progress, 0, 9.99))}</dd></div>
        <div><dt>Te falta</dt><dd>${esc(money0(gi.remaining))}</dd></div>
        ${gi.perMonth !== null && !done ? `<div><dt>Aparta al mes</dt><dd>${esc(money0(gi.perMonth))}</dd></div>` : ''}
        <div><dt>Ritmo actual</dt><dd>${gi.pace > 0 ? esc(money0(gi.pace)) + '/mes' : '—'}</dd></div>
        ${!done && gi.etaMonths ? `<div><dt>A este ritmo terminas</dt><dd>${esc(monthYear(dateAfterMonths(gi.etaMonths)))}</dd></div>` : ''}
      </dl>
      <div class="btn-row">
        <button class="btn btn-primary btn-sm" data-action="goal-add" data-id="${esc(g.id)}">Aportar</button>
        <button class="btn btn-sm" data-action="goal-withdraw" data-id="${esc(g.id)}">Retirar</button>
        <button class="btn btn-ghost btn-sm" data-action="goal-edit" data-id="${esc(g.id)}">Editar</button>
      </div>
    </section>`;
  }).join('')}</div>` : `<div class="empty">Crea tu primera meta. Un buen comienzo es un fondo de emergencia de tres meses de gastos.<button class="btn btn-primary" data-action="goal-new">Nueva meta</button></div>`}`;
}

/* ---------- Inversiones ---------- */
function portfolioSeries() {
  const sinces = state.investments.map(v => v.history.map(h => h.date).sort()[0]).filter(Boolean).sort();
  if (!sinces.length) return null;
  const cur = mKey(today());
  const firstKey = sinces[0].slice(0, 7);
  const span = clamp(monthsBetween(parseISO(firstKey + '-01'), today()) + 1, 2, 12);
  const months = Array.from({ length: span }, (_, i) => shiftMonth(cur, i - span + 1));
  const ends = months.map(mk => { const [y, m] = mk.split('-').map(Number); const e = new Date(y, m, 0); return iso(e < today() ? e : today()); });
  const value = ends.map(e => sum(state.investments.map(v => (v.since && v.since > e ? 0 : invValueAt(v, e) ?? 0))));
  const contributed = ends.map(e => sum(state.investments.map(v => (v.since && v.since > e ? 0 : invContributedAt(v, e)))));
  return { months, value, contributed };
}

function viewInversiones() {
  const pf = portfolio();
  const head = `<div class="page-head"><div><h1>Inversiones</h1><p>Tu portafolio: cuánto vale, cuánto has puesto y cuánto ha ganado.</p></div>
    <div class="btn-row"><button class="btn btn-primary" data-action="inv-new">Agregar inversión</button></div></div>`;
  afterRender.push(drawProjection);
  if (!state.investments.length) return `${head}
    <div class="empty">Registra tus inversiones (CETES, fondos, acciones, Afore, cripto) para ver su rendimiento, cómo están repartidas y cuánto podrían crecer.<button class="btn btn-primary" data-action="inv-new">Agregar inversión</button></div>
    ${projectionPanel(pf)}`;

  const ser = portfolioSeries();
  if (ser) afterRender.push(() => {
    const el = $('#ch-inv'); if (!el) return;
    el.innerHTML = lineChart(el.clientWidth || 600, ser.months.map(monthShort),
      [{ cls: 'k1', values: ser.value }, { cls: 'k2', values: ser.contributed }],
      ser.months.map((mk, i) => `${monthLabel(mk)}\nValor: ${money(ser.value[i])}\nAportado: ${money(ser.contributed[i])}\nGanancia: ${signed(ser.value[i] - ser.contributed[i])}`),
      'Valor del portafolio contra lo aportado');
  });
  const kinds = Object.entries(pf.byKind).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => [INV_KINDS[k] || 'Otro', v]);
  const gainCls = pf.gain >= 0 ? 'pos' : 'neg';

  return `${head}
  ${semStrip(['diversif', 'invret'])}
  <div class="tiles">
    ${tile('Valor del portafolio', esc(money0(pf.value)), `${state.investments.length} ${state.investments.length === 1 ? 'inversión' : 'inversiones'}`, 'hero')}
    ${tile('Aportado', esc(money0(pf.contributed)), 'capital neto que has puesto')}
    ${tile('Ganancia', `<span class="${gainCls}">${esc(signed(pf.gain))}</span>`, pf.ret === null ? '' : `<span class="${gainCls}">${pf.ret >= 0 ? '+' : ''}${pct(pf.ret, 1)}</span> sobre lo aportado`)}
    ${tile('Rendimiento al año', pf.annual === null ? '—' : `<span class="${pf.annual >= 0 ? 'pos' : 'neg'}">${pf.annual >= 0 ? '+' : ''}${pct(pf.annual, 1)}</span>`, pf.annual === null ? 'se calcula con 3 meses de historial' : `desde que las registraste · inflación ${pct((+state.settings.inflation || 0) / 100, 1)}`)}
  </div>
  <div class="grid-2">
    <section class="panel">
      <div class="panel-head"><div><h2>Evolución</h2><p>Valor del portafolio contra lo que has aportado</p></div>
        <div class="legend"><span><i class="s1"></i>Valor</span><span><i class="s2"></i>Aportado</span></div></div>
      <div class="chart" id="ch-inv"></div>
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>¿Cómo está repartido?</h2><p>Por tipo de inversión</p></div></div>
      ${hbars(kinds, pf.value, 'del portafolio', 'Sin valor registrado.', true)}
    </section>
  </div>
  <div class="grid-2">${pf.list.map(([v, ii]) => {
    const share = pf.value > 0 ? Math.max(0, ii.value) / pf.value : 0;
    const up = ii.gain >= 0;
    return `<section class="panel">
      <div class="entity-head"><div><h3>${esc(v.name)}</h3><p class="small muted">${esc(INV_KINDS[v.kind] || 'Inversión')}${v.platform ? ' · ' + esc(v.platform) : ''}</p></div>${ii.ret === null ? '' : pill(up ? 'good' : 'crit', `${up ? '+' : ''}${pct(ii.ret, 1)} total`)}</div>
      <div><span class="big-num">${esc(money(ii.value))}</span> <span class="muted">valor actual</span></div>
      ${meter(share)}
      <div class="meter-legend"><span>${pct(share)} de tu portafolio</span><span>Aportado ${esc(money0(ii.contributed))}</span></div>
      <dl class="kv">
        <div><dt>Ganancia</dt><dd class="${up ? 'pos' : 'neg'}">${esc(signed(ii.gain))}</dd></div>
        <div><dt>Al año, desde que la registraste</dt><dd>${ii.annual === null ? '<span class="muted">menos de 3 meses</span>' : `${ii.annual >= 0 ? '+' : ''}${pct(ii.annual, 1)}`}</dd></div>
        <div><dt>Esperado al año</dt><dd>${+v.expected ? esc(String(+v.expected)) + '%' : '—'}</dd></div>
        <div><dt>Último valor</dt><dd>${ii.lastVal ? esc(fmtDate(ii.lastVal.date, { day: 'numeric', month: 'short' })) : '—'}${ii.stale > 45 ? ' ' + pill('warn', 'Actualízalo') : ''}</dd></div>
      </dl>
      <div class="btn-row">
        <button class="btn btn-primary btn-sm" data-action="inv-value" data-id="${esc(v.id)}">Actualizar valor</button>
        <button class="btn btn-sm" data-action="inv-add" data-id="${esc(v.id)}">Aportar</button>
        <button class="btn btn-sm" data-action="inv-withdraw" data-id="${esc(v.id)}">Retirar</button>
        <button class="btn btn-ghost btn-sm" data-action="inv-edit" data-id="${esc(v.id)}">Editar</button>
      </div>
    </section>`;
  }).join('')}</div>
  ${projectionPanel(pf)}`;
}

function projectionDefaults(pf) {
  const recent = statsRange(iso(daysAgo(89)), todayISO()).invested / 3;
  return {
    monthly: state.settings.projMonthly ?? Math.max(0, Math.round(recent / 100) * 100),
    rate: state.settings.projRate ?? (pf.expected ? round2(pf.expected) : 8),
    years: state.settings.projYears || 10,
    infl: state.settings.inflation ?? 4,
  };
}
function projectionPanel(pf) {
  const d = projectionDefaults(pf);
  return `<section class="panel">
    <div class="panel-head"><div><h2>¿Cuánto puede crecer?</h2><p>Interés compuesto sobre tu portafolio de ${esc(money0(pf.value))} más un aporte cada mes.</p></div></div>
    <div class="fields">
      <div class="field half"><label for="proj-monthly">Aporte mensual</label><div class="money-input"><span>${esc(currencySymbol())}</span><input id="proj-monthly" type="text" inputmode="decimal" value="${d.monthly}"></div></div>
      <div class="field half"><label for="proj-rate">Rendimiento anual esperado (%)</label><input id="proj-rate" type="text" inputmode="decimal" value="${d.rate}"><small>${pf.expected ? `El promedio esperado de tu portafolio es ${round2(pf.expected)}%.` : 'Usa una estimación conservadora.'}</small></div>
      <div class="field half"><label for="proj-years">Años</label><input id="proj-years" type="text" inputmode="numeric" value="${d.years}"></div>
      <div class="field half"><label for="proj-infl">Inflación anual estimada (%)</label><input id="proj-infl" type="text" inputmode="decimal" value="${d.infl}"><small>También se usa en el semáforo.</small></div>
    </div>
    <div id="proj-result"></div>
    <div class="panel-head"><div class="legend"><span><i class="s1"></i>Con rendimientos</span><span><i class="s2"></i>Solo lo que aportas</span></div></div>
    <div class="chart" id="ch-proj"></div>
    <p class="small muted">Estimación con un rendimiento constante. En la realidad los rendimientos varían de un año a otro y pueden ser negativos.</p>
  </section>`;
}
function drawProjection() {
  const box = $('#proj-result'); if (!box) return;
  const P = calc().invested;
  const val = id => parseAmount($('#' + id).value);
  const M = Math.max(0, val('proj-monthly') || 0);
  const rate = Number.isFinite(val('proj-rate')) ? clamp(val('proj-rate'), -50, 100) : 0;
  const years = clamp(Math.round(val('proj-years') || 10), 1, 60);
  const infl = Number.isFinite(val('proj-infl')) ? clamp(val('proj-infl'), 0, 100) : 0;
  const r = rate / 1200;
  const fv = yr => { const n = yr * 12; return r ? P * Math.pow(1 + r, n) + M * (Math.pow(1 + r, n) - 1) / r : P + M * n; };
  const final = fv(years), put = P + M * years * 12, real = final / Math.pow(1 + infl / 100, years);
  box.innerHTML = `<div class="tiles">
    ${tile(`En ${years} ${years === 1 ? 'año' : 'años'} tendrías`, esc(money0(final)), esc(monthYear(dateAfterMonths(years * 12))), 'hero')}
    ${tile('Total aportado', esc(money0(put)), `hoy ${esc(money0(P))} + ${esc(money0(M))} al mes`)}
    ${tile('Ganado por rendimientos', `<span class="${final - put >= 0 ? 'pos' : 'neg'}">${esc(signed(final - put))}</span>`)}
    ${tile('En dinero de hoy', esc(money0(real)), `descontando ${pct(infl / 100, 1)} de inflación al año`)}
  </div>`;
  const el = $('#ch-proj'); if (!el) return;
  const stepY = Math.max(1, Math.ceil(years / 10));
  const pts = []; for (let yv = 0; yv <= years; yv += stepY) pts.push(yv); if (pts[pts.length - 1] !== years) pts.push(years);
  el.innerHTML = lineChart(el.clientWidth || 600, pts.map(yv => (yv === 0 ? 'hoy' : `${yv}a`)),
    [{ cls: 'k1', values: pts.map(fv) }, { cls: 'k2', values: pts.map(yv => P + M * yv * 12) }],
    pts.map(yv => `${yv === 0 ? 'Hoy' : `Año ${yv}`}\nCon rendimientos: ${money0(fv(yv))}\nSolo aportes: ${money0(P + M * yv * 12)}`),
    'Proyección del portafolio', { zero: true });
}

/* ---------- Deudas ---------- */
function viewDeudas() {
  const k = calc();
  const cardsInfo = state.cards.map(c => [c, cardInfo(c)]);
  const loansInfo = state.loans.map(l => [l, loanInfo(l)]);
  const minTotal = sum(cardsInfo.map(([, ci]) => ci.minPay)) + sum(loansInfo.map(([l, li]) => li.bal > 0 ? +l.payment || 0 : 0));
  const intMonth = sum(cardsInfo.map(([, ci]) => ci.monthlyInterest)) + sum(loansInfo.map(([l, li]) => li.bal * (+l.apr || 0) / 1200));
  const totalLimit = sum(cardsInfo.map(([, ci]) => ci.limit));
  const util = totalLimit > 0 ? k.cardDebt / totalLimit : 0;
  const tab = ui.debtTab;

  return `
  <div class="page-head"><div><h1>Deudas</h1><p>Tarjetas de crédito, préstamos y tu plan para liquidarlos.</p></div>
    <div class="btn-row"><button class="btn" data-action="card-new">Agregar tarjeta</button><button class="btn" data-action="loan-new">Agregar préstamo</button></div></div>
  ${semStrip(['util', 'dti', 'interest', 'dues', 'debt'])}
  <div class="tiles">
    ${tile('Deuda total', esc(money0(k.debt)), `Tarjetas ${esc(money0(k.cardDebt))} · préstamos ${esc(money0(k.loanDebt))}`, 'hero')}
    ${tile('Pagos mínimos al mes', esc(money0(minTotal)))}
    ${tile('Intereses estimados', esc(money0(intMonth)), 'este mes, si no abonas más')}
    ${tile('Utilización de tarjetas', pct(util), totalLimit ? `${esc(money0(k.cardDebt))} de ${esc(money0(totalLimit))}` : 'sin tarjetas')}
  </div>
  <div class="seg" role="group" aria-label="Sección de deudas">
    ${[['tarjetas', `Tarjetas (${state.cards.length})`], ['prestamos', `Préstamos (${state.loans.length})`], ['plan', 'Plan de pago']].map(([v, l]) => `<button data-action="debt-tab" data-tab="${v}" aria-pressed="${tab === v}">${esc(l)}</button>`).join('')}
  </div>
  ${tab === 'tarjetas' ? cardsSection(cardsInfo) : tab === 'prestamos' ? loansSection(loansInfo) : planSection()}`;
}

function cardsSection(cardsInfo) {
  if (!cardsInfo.length) return `<div class="empty">Agrega tus tarjetas de crédito para vigilar su utilización, fechas de corte y pago, y los intereses que generan.<button class="btn btn-primary" data-action="card-new">Agregar tarjeta</button></div>`;
  return `<div class="grid-2">${cardsInfo.map(([c, ci]) => {
    const [uk, ut] = utilStatus(ci.util);
    const daysPay = daysBetween(today(), ci.nextPay);
    const paidOk = ci.paidThisPeriod >= ci.minPay && ci.paidThisPeriod > 0;
    return `<section class="panel">
      <div class="entity-head"><div><h3>${esc(c.name)}</h3><p class="small muted">${esc(c.bank || 'Tarjeta de crédito')} · tasa anual ${esc(String(+c.apr || 0))}%</p></div>${pill(uk, `Utilización ${ut.toLowerCase()}`)}</div>
      <div><span class="big-num">${esc(money(ci.debt))}</span> <span class="muted">por pagar</span>${ci.credit > 0 ? ` <span class="small pos">saldo a favor ${esc(money(ci.credit))}</span>` : ''}</div>
      ${meter(ci.util, uk)}
      <div class="meter-legend"><span>Usado ${pct(ci.util)}</span><span>Disponible ${esc(money0(ci.available))} de ${esc(money0(ci.limit))}</span></div>
      <dl class="kv">
        <div><dt>Próximo corte</dt><dd>${esc(ci.nextCut.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }))}</dd></div>
        <div><dt>Fecha límite de pago</dt><dd>${esc(ci.nextPay.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }))} · ${daysPay === 0 ? 'hoy' : `${daysPay} d`}</dd></div>
        <div><dt>Pago mínimo</dt><dd>${esc(money(ci.minPay))}</dd></div>
        <div><dt>Para no generar intereses</dt><dd>${esc(money(ci.debt))}</dd></div>
        <div><dt>Interés si solo pagas el mínimo</dt><dd class="neg">${esc(money(ci.monthlyInterest))}/mes</dd></div>
        <div><dt>Pagado este periodo</dt><dd>${esc(money(ci.paidThisPeriod))} ${paidOk ? '✓' : ''}</dd></div>
      </dl>
      <div class="btn-row">
        <button class="btn btn-primary btn-sm" data-action="card-pay" data-id="${esc(c.id)}">Registrar pago</button>
        <button class="btn btn-sm" data-action="card-charge" data-id="${esc(c.id)}">Registrar compra</button>
        <button class="btn btn-ghost btn-sm" data-action="card-edit" data-id="${esc(c.id)}">Editar</button>
      </div>
    </section>`;
  }).join('')}</div>`;
}

function loansSection(loansInfo) {
  if (!loansInfo.length) return `<div class="empty">Agrega tus préstamos (auto, hipoteca, personal) para ver cuánto te falta, cuándo terminas y cuánto ahorras abonando a capital.<button class="btn btn-primary" data-action="loan-new">Agregar préstamo</button></div>`;
  return `<div class="grid-2">${loansInfo.map(([l, li]) => {
    const done = li.bal <= 0.5;
    const paidOk = li.paidThisPeriod >= (+l.payment || 0) * 0.99;
    return `<section class="panel">
      <div class="entity-head"><div><h3>${esc(l.name)}</h3><p class="small muted">${esc(l.lender || 'Préstamo')} · tasa anual ${esc(String(+l.apr || 0))}%</p></div>${done ? pill('good', 'Liquidado') : paidOk ? pill('good', 'Al corriente') : pill('plain', `Pago ${dueText(li.nextPay)}`)}</div>
      <div><span class="big-num">${esc(money(li.bal))}</span> <span class="muted">saldo pendiente</span></div>
      ${meter(li.progress, 'good')}
      <div class="meter-legend"><span>Pagado ${pct(li.progress)}</span><span>Monto original ${esc(money0(li.original))}</span></div>
      <dl class="kv">
        <div><dt>Mensualidad</dt><dd>${esc(money(+l.payment || 0))}</dd></div>
        <div><dt>Meses restantes</dt><dd>${done ? '0' : Number.isFinite(li.proj.months) ? li.proj.months : '—'}</dd></div>
        <div><dt>Terminas en</dt><dd>${done ? '—' : li.payoff ? esc(monthYear(li.payoff)) : 'El pago no cubre los intereses'}</dd></div>
        <div><dt>Intereses por pagar</dt><dd class="neg">${done ? esc(money(0)) : Number.isFinite(li.proj.interest) ? esc(money0(li.proj.interest)) : '—'}</dd></div>
        <div><dt>Intereses pagados</dt><dd>${esc(money0(li.run.interestPaid))}</dd></div>
        <div><dt>Capital abonado</dt><dd>${esc(money0(li.run.principalPaid))}</dd></div>
      </dl>
      <div class="btn-row">
        <button class="btn btn-primary btn-sm" data-action="loan-pay" data-id="${esc(l.id)}">Registrar pago</button>
        <button class="btn btn-sm" data-action="loan-table" data-id="${esc(l.id)}">Tabla y abonos extra</button>
        <button class="btn btn-ghost btn-sm" data-action="loan-edit" data-id="${esc(l.id)}">Editar</button>
      </div>
    </section>`;
  }).join('')}</div>`;
}

function planSection() {
  const debts = debtList();
  if (!debts.length) return `<div class="empty">No tienes deudas pendientes registradas. Si tienes tarjetas o préstamos, agrégalos para armar tu plan.</div>`;
  const minNow = sum(debts.map(d => d.minPay(d.bal)));
  const budget = +state.settings.debtBudget > 0 ? +state.settings.debtBudget : Math.ceil(minNow / 100) * 100;
  const method = state.settings.debtMethod === 'bola' ? 'bola' : 'avalancha';
  return `
  <section class="panel">
    <div class="panel-head"><div><h2>Tu plan</h2><p>Decide cuánto puedes destinar cada mes a tus deudas. Pagas el mínimo de todas y el resto va a una deuda a la vez.</p></div></div>
    <div class="fields">
      <div class="field half"><label for="plan-budget">Presupuesto mensual para deudas</label>
        <div class="money-input"><span>${esc(currencySymbol())}</span><input id="plan-budget" type="text" inputmode="decimal" value="${budget}"></div>
        <small>La suma de mínimos hoy es ${esc(money(minNow))}.</small></div>
      <fieldset class="field half"><legend>Método</legend>
        <div class="seg" role="group">
          <button type="button" data-action="plan-method" data-m="avalancha" aria-pressed="${method === 'avalancha'}">Avalancha</button>
          <button type="button" data-action="plan-method" data-m="bola" aria-pressed="${method === 'bola'}">Bola de nieve</button>
        </div>
        <small>${method === 'avalancha' ? 'Primero la tasa más alta: pagas menos intereses.' : 'Primero el saldo más chico: liquidas deudas más rápido y ganas motivación.'}</small></fieldset>
    </div>
    <div id="plan-result">${planResultHTML(debts, budget, method)}</div>
  </section>`;
}

function planResultHTML(debts, budget, method) {
  const main = simulateDebts(debts, budget, method);
  if (main.error) return `<div class="alert">${pill('crit', 'Presupuesto insuficiente')}<span>Necesitas al menos ${esc(money(main.minNow))} al mes para cubrir los pagos mínimos.</span></div>`;
  const ava = method === 'avalancha' ? main : simulateDebts(debts, budget, 'avalancha');
  const bola = method === 'bola' ? main : simulateDebts(debts, budget, 'bola');
  const mins = simulateDebts(debts, budget, 'minimos');
  const end = Number.isFinite(main.months) ? monthYear(dateAfterMonths(main.months)) : '—';
  const saved = Number.isFinite(mins.interest) && Number.isFinite(main.interest) && Number.isFinite(mins.months) ? mins.interest - main.interest : null;
  const rows = [['Solo pagos mínimos', mins], ['Avalancha', ava], ['Bola de nieve', bola]];
  const best = Math.min(ava.interest, bola.interest);
  return `
    <div class="tiles">
      ${tile('Libre de deudas en', esc(monthsText(main.months)), esc(end), 'hero')}
      ${tile('Intereses totales', esc(money0(main.interest)))}
      ${tile('Ahorro vs. solo mínimos', saved !== null ? esc(money0(saved)) : 'mucho', saved !== null ? `y ${esc(monthsText(Math.max(0, mins.months - main.months)))} antes` : 'con solo mínimos tardarías décadas')}
      ${tile('Total a pagar', esc(money0(main.paidTotal)))}
    </div>
    <div class="grid-2">
      <div class="stack">
        <h3>Orden de liquidación</h3>
        <div class="list">${main.order.map((o, i) => `<div class="row"><span class="row-icon" aria-hidden="true">${i + 1}</span><span class="row-main"><span class="row-title" style="display:block">${esc(o.name)}</span><span class="row-sub" style="display:block">${o.kind === 'card' ? 'Tarjeta' : 'Préstamo'}</span></span><span class="row-amount">${esc(monthYear(dateAfterMonths(o.month)))}</span></div>`).join('')}</div>
      </div>
      <div class="stack">
        <h3>Comparación de estrategias</h3>
        <div class="table-wrap"><table>
          <thead><tr><th>Estrategia</th><th>Tiempo</th><th>Intereses</th></tr></thead>
          <tbody>${rows.map(([n, r]) => `<tr class="${r !== mins && Math.abs(r.interest - best) < 0.5 ? 'best' : ''}"><td>${esc(n)}</td><td>${esc(monthsText(r.months))}</td><td class="num">${Number.isFinite(r.months) ? esc(money0(r.interest)) : '—'}</td></tr>`).join('')}</tbody>
        </table></div>
        <p class="small muted">Estimación que asume que no haces nuevas compras con tarjeta y que las tasas no cambian.</p>
      </div>
    </div>`;
}

/* ---------- Ajustes ---------- */
function viewAjustes() {
  const k = calc();
  const cloudNote = cloud ? 'Tus datos se guardan en tu cuenta y en este dispositivo.' : 'Tus datos se guardan solo en este navegador. Exporta un respaldo de vez en cuando.';
  return `
  <div class="page-head"><div><h1>Ajustes</h1><p>${esc(cloudNote)}</p></div></div>
  <div class="grid-2">
    <section class="panel">
      <div class="panel-head"><h2>Cuentas</h2><button class="btn btn-sm" data-action="acc-new">Agregar cuenta</button></div>
      ${state.accounts.length ? `<div class="list">${state.accounts.map(a => `<button class="row" data-action="acc-edit" data-id="${esc(a.id)}"><span class="row-main"><span class="row-title" style="display:block">${esc(a.name)}</span><span class="row-sub" style="display:block">${esc(ACC_KINDS[a.kind] || 'Cuenta')}</span></span><span class="row-amount">${esc(money(k.acc[a.id] ?? 0))}</span></button>`).join('')}</div>` : '<p class="muted">Aún no tienes cuentas.</p>'}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Moneda</h2></div>
      <div class="field"><label for="set-currency">Moneda en la que llevas tus cuentas</label>
        <select id="set-currency">${CURRENCIES.map(c => `<option ${state.settings.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
        <small>Solo cambia el formato; no convierte montos.</small></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Categorías</h2></div>
      ${['gasto', 'ingreso'].map(kind => `
        <div class="stack" style="gap:8px">
          <div class="label">${kind === 'gasto' ? 'Gastos' : 'Ingresos'}</div>
          <div class="tag-list">${state.categories[kind].map(c => `<span class="tag">${esc(c)}<button data-action="cat-del" data-kind="${kind}" data-name="${esc(c)}" aria-label="Quitar ${esc(c)}">×</button></span>`).join('')}</div>
        </div>`).join('')}
      <form class="inline-form" id="cat-form">
        <input id="cat-name" type="text" placeholder="Nueva categoría" maxlength="40" aria-label="Nombre de la categoría">
        <select id="cat-kind" aria-label="Tipo"><option value="gasto">Gasto</option><option value="ingreso">Ingreso</option></select>
        <button class="btn" type="submit">Agregar</button>
      </form>
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Respaldo</h2><p>Guarda una copia de todos tus datos o restaura una anterior.</p></div></div>
      <div class="btn-row">
        <button class="btn btn-primary" data-action="export-json">Exportar respaldo (.json)</button>
        <button class="btn" data-action="export-csv">Movimientos en CSV</button>
        <button class="btn" data-action="copy-json">Copiar respaldo</button>
      </div>
      <div class="field"><label for="import-file">Restaurar desde un archivo .json</label><input id="import-file" type="file" accept="application/json,.json"></div>
      <p class="small muted">${state.transactions.length} movimientos · ${state.accounts.length} cuentas · ${state.cards.length} tarjetas · ${state.loans.length} préstamos · ${state.goals.length} metas</p>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Datos</h2></div>
      <div class="btn-row">
        <button class="btn" data-action="demo-load">Cargar datos de ejemplo</button>
        <button class="btn btn-danger" data-action="wipe" id="wipe-btn">Borrar todos mis datos</button>
      </div>
      <p class="small muted">Borrar elimina cuentas, tarjetas, préstamos, metas y movimientos. Exporta un respaldo antes si lo quieres conservar.</p>
    </section>
  </div>`;
}

/* =========================================================
   Hojas modales y formularios
   ========================================================= */
const ICON_CLOSE = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
function openSheet(title, html, { wide = false } = {}) {
  const lastFocus = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'overlay';
  wrap.innerHTML = `<div class="sheet${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
    <div class="sheet-head"><h2 id="sheet-title">${esc(title)}</h2><button class="icon-btn" data-close aria-label="Cerrar">${ICON_CLOSE}</button></div>
    <div class="sheet-body">${html}</div></div>`;
  $('#modal-root').appendChild(wrap);
  const onKey = e => { if (e.key === 'Escape') close(); };
  function close() { wrap.remove(); document.removeEventListener('keydown', onKey); try { lastFocus?.focus?.(); } catch { } }
  wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  const sheet = wrap.querySelector('.sheet');
  setTimeout(() => (sheet.querySelector('[autofocus]') || sheet.querySelector('.icon-btn'))?.focus(), 30);
  return { sheet, close };
}

function fieldHTML(f, v) {
  const id = 'f-' + f.name;
  const val = v[f.name] ?? '';
  const opts = typeof f.options === 'function' ? f.options(v) : f.options || [];
  const hint = typeof f.hint === 'function' ? f.hint(v) : f.hint;
  const af = f.autofocus ? ' autofocus' : '';
  const label = typeof f.label === 'function' ? f.label(v) : f.label;
  let control;
  switch (f.type) {
    case 'chips':
      return `<fieldset class="field"><legend>${esc(label)}</legend><div class="chips">${opts.map(o => `<label class="chip"><input type="radio" name="${f.name}" value="${esc(o.value)}" ${String(val) === String(o.value) ? 'checked' : ''}><span>${esc(o.label)}</span></label>`).join('')}</div>${hint ? `<small>${esc(hint)}</small>` : ''}</fieldset>`;
    case 'check':
      return `<div class="field check"><input id="${id}" name="${f.name}" type="checkbox" ${val ? 'checked' : ''}><label for="${id}">${esc(label)}</label></div>`;
    case 'select':
      control = `<select id="${id}" name="${f.name}"${af}>${f.placeholder ? `<option value="">${esc(f.placeholder)}</option>` : ''}${opts.map(o => `<option value="${esc(o.value)}" ${String(val) === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
      break;
    case 'money':
      control = `<div class="money-input"><span>${esc(currencySymbol())}</span><input id="${id}" name="${f.name}" type="text" inputmode="decimal" autocomplete="off" value="${esc(val)}"${af}></div>`;
      break;
    case 'number':
      control = `<input id="${id}" name="${f.name}" type="text" inputmode="decimal" autocomplete="off" value="${esc(val)}"${af}>`;
      break;
    case 'textarea':
      control = `<textarea id="${id}" name="${f.name}"${af}>${esc(val)}</textarea>`;
      break;
    default:
      control = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${esc(val)}" ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''} autocomplete="off"${af}>`;
  }
  return `<div class="field${f.half ? ' half' : ''}"><label for="${id}">${esc(label)}</label>${control}${hint ? `<small>${esc(hint)}</small>` : ''}</div>`;
}

function formDialog({ title, fields, values = {}, submitLabel = 'Guardar', onSubmit, onDelete, deleteLabel = 'Eliminar', deleteConfirm = 'Confirmar: eliminar', intro = '' }) {
  const v = { ...values };
  const { sheet, close } = openSheet(title, `${intro}<form class="form" novalidate>
    <div class="fields"></div>
    <p class="form-error" hidden></p>
    <div class="form-actions">
      ${onDelete ? `<button type="button" class="btn btn-danger" data-del>${esc(deleteLabel)}</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn btn-ghost" data-close>Cancelar</button>
      <button type="submit" class="btn btn-primary">${esc(submitLabel)}</button>
    </div></form>`);
  const form = sheet.querySelector('form');
  const box = form.querySelector('.fields');
  const errEl = form.querySelector('.form-error');
  const draw = () => { box.innerHTML = fields.filter(f => !f.show || f.show(v)).map(f => fieldHTML(f, v)).join(''); };
  draw();
  const onField = e => {
    const el = e.target;
    if (!el.name) return;
    v[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    const f = fields.find(x => x.name === el.name);
    if (f && f.redraw && e.type === 'change') { f.onChange?.(v); draw(); const again = box.querySelector(`[name="${el.name}"]${el.type === 'radio' ? ':checked' : ''}`); again?.focus(); }
  };
  box.addEventListener('input', onField);
  box.addEventListener('change', onField);
  const fail = msg => { errEl.textContent = msg; errEl.hidden = false; };
  form.addEventListener('submit', e => {
    e.preventDefault();
    errEl.hidden = true;
    const visible = fields.filter(f => !f.show || f.show(v));
    const out = {};
    for (const f0 of visible) {
      const f = { ...f0, label: typeof f0.label === 'function' ? f0.label(v) : f0.label };
      const raw = v[f.name];
      const empty = raw === undefined || raw === null || String(raw).trim() === '';
      if (f.required && empty) return fail(`Completa “${f.label}”.`);
      if (f.type === 'money' || f.type === 'number') {
        if (empty) { out[f.name] = null; continue; }
        const n = parseAmount(raw);
        if (!Number.isFinite(n)) return fail(`“${f.label}” debe ser un número.`);
        if (f.positive && !(n > 0)) return fail(`“${f.label}” debe ser mayor que cero.`);
        if (f.min !== undefined && n < f.min) return fail(`“${f.label}” debe ser al menos ${f.min}.`);
        if (f.max !== undefined && n > f.max) return fail(`“${f.label}” debe ser como máximo ${f.max}.`);
        out[f.name] = f.integer ? Math.round(n) : round2(n);
      } else if (f.type === 'check') out[f.name] = !!raw;
      else out[f.name] = typeof raw === 'string' ? raw.trim() : (raw ?? '');
    }
    const r = onSubmit(out, v);
    if (typeof r === 'string') return fail(r);
    close();
  });
  const del = form.querySelector('[data-del]');
  if (del) del.addEventListener('click', () => {
    if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = deleteConfirm; return; }
    onDelete(); close();
  });
  return { sheet, close };
}

/* ---------- formulario de movimiento ---------- */
function txForm(existing, preset = {}) {
  const isEdit = !!existing;
  const base = existing ? { ...existing } : { type: 'gasto', date: todayISO(), amount: '', desc: '', category: '', from: '', to: '', ...preset };
  if (!isEdit && !base.from) {
    const ty = TYPES[base.type];
    if (ty.from?.includes('acc') && state.accounts[0]) base.from = ref('acc', state.accounts[0].id);
    if (ty.from?.[0] === 'goal' && state.goals[0]) base.from = ref('goal', state.goals[0].id);
  }
  if (!isEdit && !base.to) {
    const ty = TYPES[base.type];
    const first = ty.to && entityOptions(ty.to)[0];
    if (first) base.to = first.value;
  }
  const missing = !state.accounts.length && !state.cards.length;
  const fields = [
    { name: 'type', label: 'Tipo', type: 'chips', options: Object.entries(TYPES).map(([k, t]) => ({ value: k, label: t.label })), redraw: true,
      onChange: v => {
        const ty = TYPES[v.type];
        const fo = entityOptions(ty.from || []), to = entityOptions(ty.to || []);
        if (!fo.some(o => o.value === v.from)) v.from = fo[0]?.value || '';
        if (!to.some(o => o.value === v.to)) v.to = to[0]?.value || '';
        if (ty.cat && !state.categories[ty.cat].includes(v.category)) v.category = '';
      } },
    { name: 'amount', label: 'Monto', type: 'money', required: true, positive: true, half: true, autofocus: !isEdit },
    { name: 'date', label: 'Fecha', type: 'date', required: true, half: true },
    { name: 'desc', label: 'Descripción', type: 'text', placeholder: 'Ej. Súper, quincena, renta…' },
    { name: 'category', label: 'Categoría', type: 'select', required: true, placeholder: 'Elige una categoría', show: v => !!TYPES[v.type]?.cat, options: v => (state.categories[TYPES[v.type].cat] || []).map(c => ({ value: c, label: c })) },
    { name: 'from', label: v => TYPES[v.type]?.fromLabel || 'Desde', type: 'select', required: true, placeholder: 'Elige…', show: v => !!TYPES[v.type]?.from, options: v => entityOptions(TYPES[v.type].from), hint: v => TYPES[v.type]?.fromLabel === 'Pagado con' && state.cards.length ? 'Si pagaste con tarjeta de crédito, elige la tarjeta: la compra aumenta su saldo.' : '' },
    { name: 'to', label: v => TYPES[v.type]?.toLabel || 'Hacia', type: 'select', required: true, placeholder: 'Elige…', show: v => !!TYPES[v.type]?.to, options: v => entityOptions(TYPES[v.type].to) },
  ];
  formDialog({
    title: isEdit ? 'Editar movimiento' : 'Registrar movimiento',
    intro: missing ? `<p class="notice">Primero agrega una cuenta (o tarjeta) para saber de dónde sale o a dónde llega el dinero. <button class="btn btn-sm" data-action="acc-new" data-close>Agregar cuenta</button></p>` : '',
    fields, values: base,
    submitLabel: isEdit ? 'Guardar cambios' : 'Registrar',
    onSubmit: out => {
      const ty = TYPES[out.type];
      if (ty.from && ty.to && out.from === out.to) return 'El origen y el destino deben ser distintos.';
      const t = { id: existing?.id || uid(), type: out.type, amount: out.amount, date: out.date, desc: out.desc || '', category: ty.cat ? out.category : '', from: ty.from ? out.from : '', to: ty.to ? out.to : '' };
      if (isEdit) state.transactions[state.transactions.findIndex(x => x.id === t.id)] = t;
      else state.transactions.push(t);
      state.transactions.sort((a, b) => a.date.localeCompare(b.date));
      commit(isEdit ? 'Movimiento actualizado' : 'Movimiento registrado');
    },
    onDelete: isEdit ? () => { state.transactions = state.transactions.filter(x => x.id !== existing.id); commit('Movimiento eliminado'); } : null,
  });
}

/* ---------- formularios de entidades ---------- */
function removeEntity(kind, id, listName) {
  const r = ref(kind, id);
  state[listName] = state[listName].filter(x => x.id !== id);
  state.transactions = state.transactions.filter(t => t.from !== r && t.to !== r);
}
const linkedCount = (kind, id) => state.transactions.filter(t => t.from === ref(kind, id) || t.to === ref(kind, id)).length;
const delConfirmText = (kind, id) => { const n = linkedCount(kind, id); return n ? `Confirmar: eliminar con ${n} ${n === 1 ? 'movimiento' : 'movimientos'}` : 'Confirmar: eliminar'; };

function accountForm(a) {
  formDialog({
    title: a ? 'Editar cuenta' : 'Nueva cuenta',
    values: a ? { ...a } : { kind: 'debito', initial: '' },
    fields: [
      { name: 'name', label: 'Nombre', required: true, placeholder: 'Ej. Cuenta nómina', autofocus: !a },
      { name: 'kind', label: 'Tipo', type: 'select', options: Object.entries(ACC_KINDS).map(([value, label]) => ({ value, label })) },
      { name: 'initial', label: a ? 'Saldo inicial (cuando la registraste)' : 'Saldo actual', type: 'money', hint: a ? 'Cambiarlo ajusta el saldo de hoy en la misma cantidad.' : 'Lo que tiene hoy. Tus movimientos lo irán actualizando.' },
    ],
    onSubmit: out => {
      if (a) Object.assign(a, { name: out.name, kind: out.kind, initial: out.initial || 0 });
      else state.accounts.push({ id: uid(), name: out.name, kind: out.kind, initial: out.initial || 0, since: todayISO() });
      commit(a ? 'Cuenta actualizada' : 'Cuenta agregada');
    },
    onDelete: a ? () => { removeEntity('acc', a.id, 'accounts'); commit('Cuenta eliminada'); } : null,
    deleteConfirm: a ? delConfirmText('acc', a.id) : '',
  });
}

function cardForm(c) {
  formDialog({
    title: c ? 'Editar tarjeta' : 'Nueva tarjeta de crédito',
    values: c ? { ...c } : { minPct: 5, cutDay: '', payDay: '' },
    fields: [
      { name: 'name', label: 'Nombre', required: true, placeholder: 'Ej. Tarjeta Oro', half: true, autofocus: !c },
      { name: 'bank', label: 'Banco o emisor', placeholder: 'Ej. Banco Norte', half: true },
      { name: 'limit', label: 'Límite de crédito', type: 'money', required: true, positive: true, half: true },
      { name: 'initial', label: c ? 'Deuda al registrarla' : 'Deuda actual', type: 'money', half: true, hint: c ? '' : 'El saldo que debes hoy.' },
      { name: 'apr', label: 'Tasa de interés anual (%)', type: 'number', required: true, min: 0, max: 300, half: true, hint: 'Aparece en tu estado de cuenta como tasa ordinaria anual.' },
      { name: 'minPct', label: 'Pago mínimo (% del saldo)', type: 'number', min: 0, max: 100, half: true },
      { name: 'cutDay', label: 'Día de corte', type: 'number', required: true, integer: true, min: 1, max: 31, half: true },
      { name: 'payDay', label: 'Día límite de pago', type: 'number', required: true, integer: true, min: 1, max: 31, half: true },
    ],
    onSubmit: out => {
      const data = { name: out.name, bank: out.bank, limit: out.limit, initial: out.initial || 0, apr: out.apr || 0, minPct: out.minPct ?? 5, cutDay: out.cutDay, payDay: out.payDay };
      if (c) Object.assign(c, data); else state.cards.push({ id: uid(), ...data, since: todayISO() });
      commit(c ? 'Tarjeta actualizada' : 'Tarjeta agregada');
    },
    onDelete: c ? () => { removeEntity('card', c.id, 'cards'); commit('Tarjeta eliminada'); } : null,
    deleteConfirm: c ? delConfirmText('card', c.id) : '',
  });
}

function loanForm(l) {
  formDialog({
    title: l ? 'Editar préstamo' : 'Nuevo préstamo',
    values: l ? { ...l, term: '' } : { payDay: '' },
    fields: [
      { name: 'name', label: 'Nombre', required: true, placeholder: 'Ej. Crédito automotriz', half: true, autofocus: !l },
      { name: 'lender', label: 'Institución', placeholder: 'Ej. Financiera Sur', half: true },
      { name: 'original', label: 'Monto original', type: 'money', half: true, hint: 'Lo que te prestaron.' },
      { name: 'initial', label: l ? 'Saldo al registrarlo' : 'Saldo pendiente hoy', type: 'money', required: true, positive: true, half: true },
      { name: 'apr', label: 'Tasa de interés anual (%)', type: 'number', required: true, min: 0, max: 300, half: true },
      { name: 'payDay', label: 'Día de pago', type: 'number', required: true, integer: true, min: 1, max: 31, half: true },
      { name: 'payment', label: 'Mensualidad', type: 'money', half: true, hint: 'Si no la sabes, déjala vacía y escribe el plazo restante.' },
      { name: 'term', label: 'Plazo restante (meses)', type: 'number', integer: true, min: 1, max: 600, half: true, hint: 'Solo para calcular la mensualidad.' },
    ],
    onSubmit: out => {
      let payment = out.payment;
      if (!(payment > 0)) {
        if (!(out.term > 0)) return 'Escribe la mensualidad o el plazo restante para calcularla.';
        payment = round2(pmt((out.apr || 0) / 1200, out.term, out.initial));
      }
      if (payment <= out.initial * (out.apr || 0) / 1200) return 'La mensualidad no alcanza a cubrir los intereses del mes. Revisa la tasa o el monto.';
      const data = { name: out.name, lender: out.lender, original: out.original || out.initial, initial: out.initial, apr: out.apr || 0, payDay: out.payDay, payment };
      if (l) Object.assign(l, data); else state.loans.push({ id: uid(), ...data, since: todayISO() });
      commit(l ? 'Préstamo actualizado' : 'Préstamo agregado');
    },
    onDelete: l ? () => { removeEntity('loan', l.id, 'loans'); commit('Préstamo eliminado'); } : null,
    deleteConfirm: l ? delConfirmText('loan', l.id) : '',
  });
}

function goalForm(g) {
  formDialog({
    title: g ? 'Editar meta' : 'Nueva meta de ahorro',
    values: g ? { ...g, emergency: g.kind === 'emergencia' } : { emergency: false },
    fields: [
      { name: 'name', label: 'Nombre', required: true, placeholder: 'Ej. Fondo de emergencia', autofocus: !g },
      { name: 'target', label: 'Meta', type: 'money', required: true, positive: true, half: true },
      { name: 'initial', label: g ? 'Ahorrado al crearla' : 'Ya tengo ahorrado', type: 'money', half: true },
      { name: 'deadline', label: 'Fecha objetivo (opcional)', type: 'date' },
      { name: 'emergency', label: 'Es mi fondo de emergencia', type: 'check' },
    ],
    onSubmit: out => {
      const data = { name: out.name, target: out.target, initial: out.initial || 0, deadline: out.deadline || '', kind: out.emergency ? 'emergencia' : 'meta' };
      if (g) Object.assign(g, data); else state.goals.push({ id: uid(), ...data, since: todayISO() });
      commit(g ? 'Meta actualizada' : 'Meta creada');
    },
    onDelete: g ? () => { removeEntity('goal', g.id, 'goals'); commit('Meta eliminada'); } : null,
    deleteConfirm: g ? delConfirmText('goal', g.id) : '',
  });
}

function investmentForm(v) {
  formDialog({
    title: v ? 'Editar inversión' : 'Nueva inversión',
    values: v ? { ...v } : { kind: 'etf' },
    fields: [
      { name: 'name', label: 'Nombre', required: true, placeholder: 'Ej. CETES, fondo indexado, Afore', autofocus: !v },
      { name: 'kind', label: 'Tipo', type: 'select', options: Object.entries(INV_KINDS).map(([value, label]) => ({ value, label })) },
      { name: 'platform', label: 'Dónde la tienes', placeholder: 'Ej. casa de bolsa, banco, app' },
      { name: 'initial', label: v ? 'Capital aportado al registrarla' : 'Cuánto has aportado en total', type: 'money', required: true, min: 0, half: true, hint: v ? 'Los aportes y retiros que registres se suman aparte.' : 'Lo que pusiste de tu bolsillo, sin ganancias.' },
      { name: 'value', label: 'Valor actual', type: 'money', required: true, min: 0, half: true, show: () => !v, hint: 'Lo que vale hoy según tu estado de cuenta.' },
      { name: 'expected', label: 'Rendimiento anual esperado (%)', type: 'number', min: -100, max: 100, hint: 'Opcional. Se usa para la proyección.' },
    ],
    onSubmit: out => {
      const data = { name: out.name, kind: out.kind, platform: out.platform, initial: out.initial || 0, expected: out.expected };
      if (v) Object.assign(v, data);
      else state.investments.push({ id: uid(), ...data, since: todayISO(), history: [{ date: todayISO(), value: out.value || 0 }] });
      commit(v ? 'Inversión actualizada' : 'Inversión agregada');
    },
    onDelete: v ? () => { removeEntity('inv', v.id, 'investments'); commit('Inversión eliminada'); } : null,
    deleteConfirm: v ? delConfirmText('inv', v.id) : '',
  });
}

function investmentValueForm(v) {
  const ii = invInfo(v);
  const hist = [...v.history].sort((a, b) => b.date.localeCompare(a.date));
  const list = `<div><div class="label" style="margin-bottom:4px">Valores registrados</div><div class="list">${hist.slice(0, 12).map(h => `
    <div class="row"><span class="row-main">${esc(fmtDate(h.date))}</span><span class="row-amount">${esc(money(h.value))}</span>
    ${hist.length > 1 ? `<button class="icon-btn" data-action="val-del" data-id="${esc(v.id)}" data-date="${esc(h.date)}" data-close aria-label="Borrar el valor del ${esc(fmtDate(h.date))}">${ICON_CLOSE}</button>` : ''}</div>`).join('')}</div></div>`;
  formDialog({
    title: `Actualizar valor · ${v.name}`,
    intro: `<p class="muted small">Según tus registros hoy vale ${esc(money(ii.value))}. Escribe el valor que marca tu estado de cuenta o tu app; si eliges una fecha que ya tiene valor, se reemplaza.</p>`,
    values: { value: '', date: todayISO() },
    fields: [
      { name: 'value', label: 'Valor', type: 'money', required: true, min: 0, half: true, autofocus: true },
      { name: 'date', label: 'Fecha', type: 'date', required: true, half: true },
    ],
    submitLabel: 'Guardar valor',
    onSubmit: out => {
      if (out.date > todayISO()) return 'La fecha no puede ser futura.';
      v.history = v.history.filter(h => h.date !== out.date);
      v.history.push({ date: out.date, value: out.value });
      v.history.sort((a, b) => a.date.localeCompare(b.date));
      if (!v.since || out.date < v.since) v.since = out.date;
      commit('Valor actualizado');
    },
  });
  $('#modal-root .overlay:last-child .sheet-body').insertAdjacentHTML('beforeend', list);
}

function budgetForm() {
  const ms = monthStats(ui.month);
  const fields = state.categories.gasto.map(c => ({ name: c, label: c, type: 'money', half: true, min: 0, hint: ms.byCat[c] ? `Este mes: ${money0(ms.byCat[c])}` : '' }));
  const values = {};
  state.categories.gasto.forEach(c => { values[c] = state.budgets[c] || ''; });
  formDialog({
    title: 'Límites mensuales',
    intro: '<p class="muted small">Deja vacío lo que no quieras limitar.</p>',
    fields, values,
    onSubmit: out => {
      const b = {};
      Object.entries(out).forEach(([c, v]) => { if (v > 0) b[c] = v; });
      state.budgets = b;
      commit('Presupuesto guardado');
    },
  });
}

function loanTable(l) {
  const li = loanInfo(l);
  const html = `
    <dl class="kv">
      <div><dt>Saldo hoy</dt><dd>${esc(money(li.bal))}</dd></div>
      <div><dt>Mensualidad</dt><dd>${esc(money(l.payment))}</dd></div>
      <div><dt>Tasa anual</dt><dd>${esc(String(l.apr))}%</dd></div>
    </dl>
    <div class="field"><label for="extra-pay">Abono extra a capital cada mes</label>
      <div class="money-input"><span>${esc(currencySymbol())}</span><input id="extra-pay" type="text" inputmode="decimal" value="" placeholder="0"></div></div>
    <div id="extra-result"></div>
    <div class="table-wrap" id="amort"></div>`;
  const { sheet } = openSheet(`Tabla de amortización · ${l.name}`, html, { wide: true });
  const draw = () => {
    const extra = Math.max(0, parseAmount(sheet.querySelector('#extra-pay').value) || 0);
    const base = projectLoan(li.bal, l.apr, l.payment);
    const p = projectLoan(li.bal, l.apr, l.payment, extra);
    const start = li.nextPay;
    const res = sheet.querySelector('#extra-result');
    if (!Number.isFinite(p.months)) { res.innerHTML = `<div class="alert">${pill('crit', 'Atención')}<span>Con esta mensualidad el saldo no baja: los intereses son mayores que el pago.</span></div>`; sheet.querySelector('#amort').innerHTML = ''; return; }
    res.innerHTML = `<div class="tiles">
      ${tile('Terminas en', esc(monthYear(dateWithDay(start.getFullYear(), start.getMonth() + p.months - 1, 1))), esc(monthsText(p.months)))}
      ${tile('Intereses por pagar', esc(money0(p.interest)))}
      ${tile('Meses que te ahorras', extra > 0 && Number.isFinite(base.months) ? String(base.months - p.months) : '—')}
      ${tile('Intereses que te ahorras', extra > 0 && Number.isFinite(base.interest) ? esc(money0(base.interest - p.interest)) : '—')}
    </div>`;
    sheet.querySelector('#amort').innerHTML = `<table><thead><tr><th>#</th><th>Fecha</th><th>Pago</th><th>Interés</th><th>Capital</th><th>Saldo</th></tr></thead><tbody>${p.rows.map(r => {
      const d = dateWithDay(start.getFullYear(), start.getMonth() + r.n - 1, +l.payDay || 1);
      return `<tr><td>${r.n}</td><td>${esc(d.toLocaleDateString('es-MX', { month: 'short', year: 'numeric' }))}</td><td class="num">${esc(money(r.payment))}</td><td class="num">${esc(money(r.interest))}</td><td class="num">${esc(money(r.principal))}</td><td class="num">${esc(money(r.balance))}</td></tr>`;
    }).join('')}</tbody></table>`;
  };
  sheet.querySelector('#extra-pay').addEventListener('input', draw);
  draw();
}

/* =========================================================
   Respaldo
   ========================================================= */
async function saveFile(filename, text, mime) {
  try {
    const c = window.claude;
    if (c && typeof c.use === 'function') {
      const dl = await c.use('downloads');
      if (dl) { await dl.save({ filename, data: new Blob([text], { type: mime }) }); return true; }
    }
  } catch (e) { if (e && e.code) { toast('No se descargó el archivo. Usa “Copiar respaldo”.'); return false; } }
  try {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch { toast('No se pudo descargar. Usa “Copiar respaldo”.'); return false; }
}
const backupJSON = () => JSON.stringify({ app: 'finanzake', exportedAt: new Date().toISOString(), ...state }, null, 2);
function exportCSV() {
  const rows = [['fecha', 'tipo', 'monto', 'descripcion', 'categoria', 'origen', 'destino']];
  [...state.transactions].sort((a, b) => a.date.localeCompare(b.date)).forEach(t => rows.push([t.date, TYPES[t.type]?.label || t.type, t.amount, t.desc, t.category, t.from ? entityName(t.from) : '', t.to ? entityName(t.to) : '']));
  return rows.map(r => r.map(x => { const s = String(x ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n');
}
function importData(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { toast('El archivo no es un respaldo válido de Finanzake.'); return; }
  if (!raw || !Array.isArray(raw.transactions) || !raw.settings) { toast('El archivo no es un respaldo válido de Finanzake.'); return; }
  const incoming = normalize(raw);
  const { sheet, close } = openSheet('Restaurar respaldo', `<p>El respaldo tiene ${incoming.transactions.length} movimientos, ${incoming.accounts.length} cuentas, ${incoming.cards.length} tarjetas, ${incoming.loans.length} préstamos y ${incoming.goals.length} metas.</p><p class="muted">Reemplazará todos los datos actuales.</p><div class="form-actions"><span class="spacer"></span><button class="btn btn-ghost" data-close>Cancelar</button><button class="btn btn-primary" id="do-import">Reemplazar mis datos</button></div>`);
  sheet.querySelector('#do-import').addEventListener('click', () => {
    state = incoming; state.demo = false; fmtCache.clear(); close(); commit('Respaldo restaurado');
  });
}

/* =========================================================
   Notificaciones y tooltip
   ========================================================= */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

const tipEl = () => $('#tooltip');
function posTip(e) {
  const el = tipEl();
  const w = el.offsetWidth, h = el.offsetHeight;
  let x = e.clientX + 14, y = e.clientY - h - 12;
  if (x + w > innerWidth - 8) x = Math.max(8, e.clientX - w - 14);
  if (y < 8) y = e.clientY + 18;
  el.style.left = x + 'px'; el.style.top = y + 'px';
}
document.addEventListener('pointerover', e => {
  const t = e.target.closest?.('[data-tip]');
  const el = tipEl();
  if (!t) { el.hidden = true; return; }
  el.textContent = t.dataset.tip; el.hidden = false; posTip(e);
});
document.addEventListener('pointermove', e => { if (!tipEl().hidden) posTip(e); });
document.addEventListener('pointerdown', e => { if (!e.target.closest?.('[data-tip]')) tipEl().hidden = true; });
addEventListener('scroll', () => { tipEl().hidden = true; }, { passive: true });

/* =========================================================
   Acciones
   ========================================================= */
const byId = (list, id) => state[list].find(x => x.id === id);
const actions = {
  'month-prev': () => { ui.month = shiftMonth(ui.month, -1); render(); },
  'month-next': () => { ui.month = shiftMonth(ui.month, 1); render(); },
  'month-today': () => { ui.month = mKey(today()); render(); },
  'tx-new': () => txForm(null, ui.view === 'movimientos' && ui.txType ? { type: ui.txType } : {}),
  'tx-edit': d => { const t = byId('transactions', d.id); if (t) txForm(t); },
  'acc-new': () => accountForm(null),
  'acc-edit': d => accountForm(byId('accounts', d.id)),
  'card-new': () => cardForm(null),
  'card-edit': d => cardForm(byId('cards', d.id)),
  'card-pay': d => { const c = byId('cards', d.id); const ci = cardInfo(c); txForm(null, { type: 'pago_tarjeta', to: ref('card', c.id), amount: ci.debt > 0 ? round2(ci.debt) : '', desc: `Pago ${c.name}` }); },
  'card-charge': d => txForm(null, { type: 'gasto', from: ref('card', d.id) }),
  'loan-new': () => loanForm(null),
  'loan-edit': d => loanForm(byId('loans', d.id)),
  'loan-pay': d => { const l = byId('loans', d.id); txForm(null, { type: 'pago_prestamo', to: ref('loan', l.id), amount: l.payment, desc: `Mensualidad ${l.name}` }); },
  'loan-table': d => loanTable(byId('loans', d.id)),
  'goal-new': () => goalForm(null),
  'goal-edit': d => goalForm(byId('goals', d.id)),
  'goal-add': d => txForm(null, { type: 'aporte', to: ref('goal', d.id), desc: 'Aporte a ' + byId('goals', d.id).name }),
  'goal-withdraw': d => txForm(null, { type: 'retiro', from: ref('goal', d.id), desc: 'Retiro de ' + byId('goals', d.id).name }),
  'inv-new': () => investmentForm(null),
  'inv-edit': d => investmentForm(byId('investments', d.id)),
  'inv-value': d => investmentValueForm(byId('investments', d.id)),
  'inv-add': d => txForm(null, { type: 'inversion', to: ref('inv', d.id), desc: 'Aporte a ' + byId('investments', d.id).name }),
  'inv-withdraw': d => txForm(null, { type: 'rescate', from: ref('inv', d.id), desc: 'Retiro de ' + byId('investments', d.id).name }),
  'val-del': d => {
    const v = byId('investments', d.id);
    if (!v || v.history.length <= 1) { toast('Debe quedar al menos un valor registrado.'); return; }
    v.history = v.history.filter(h => h.date !== d.date);
    commit(`Se borró el valor del ${fmtDate(d.date)}`);
  },
  'budget-edit': () => budgetForm(),
  'debt-tab': d => { ui.debtTab = d.tab; saveUI(); render(); },
  'plan-method': d => { state.settings.debtMethod = d.m; commit(); },
  'cat-del': d => {
    const list = state.categories[d.kind];
    if (list.length <= 1) { toast('Deja al menos una categoría.'); return; }
    state.categories[d.kind] = list.filter(c => c !== d.name);
    if (d.kind === 'gasto') delete state.budgets[d.name];
    commit(`Categoría “${d.name}” quitada. Tus movimientos la conservan.`);
  },
  'export-json': () => saveFile(`finanzake-respaldo-${todayISO()}.json`, backupJSON(), 'application/json').then(ok => ok && toast('Respaldo listo')),
  'export-csv': () => saveFile(`finanzake-movimientos-${todayISO()}.csv`, exportCSV(), 'text/csv').then(ok => ok && toast('Archivo CSV listo')),
  'copy-json': async () => {
    try { await navigator.clipboard.writeText(backupJSON()); toast('Respaldo copiado. Pégalo en una nota o correo para guardarlo.'); }
    catch {
      const { sheet } = openSheet('Copia este respaldo', `<p class="muted small">Selecciona todo el texto y cópialo.</p><textarea id="backup-text" style="min-height:240px;font-family:monospace;font-size:12px" readonly></textarea>`);
      const ta = sheet.querySelector('#backup-text'); ta.value = backupJSON(); ta.focus(); ta.select();
    }
  },
  'wipe': (d, el) => {
    if (!el.classList.contains('armed')) { el.classList.add('armed'); el.textContent = 'Confirmar: borrar todo'; return; }
    const cur = state.settings.currency;
    state = emptyState(); state.settings.currency = cur;
    commit('Se borraron todos los datos');
  },
  'demo-load': () => { if (hasData(state) && !state.demo) { const { sheet, close } = openSheet('Cargar datos de ejemplo', `<p>Esto reemplaza tus datos actuales por datos de ejemplo. Exporta un respaldo antes si los quieres conservar.</p><div class="form-actions"><span class="spacer"></span><button class="btn btn-ghost" data-close>Cancelar</button><button class="btn btn-primary" id="do-demo">Reemplazar</button></div>`); sheet.querySelector('#do-demo').addEventListener('click', () => { close(); loadDemo(); }); } else loadDemo(); },
  'demo-clear': () => { const cur = state.settings.currency; state = emptyState(); state.settings.currency = cur; commit('Listo. Empieza agregando tus cuentas.'); location.hash = '#inicio'; },
  'demo-keep': () => { state.demo = false; commit('Los datos de ejemplo ahora son tuyos para editar.'); },
};
function loadDemo() { const cur = state.settings.currency; state = demoState(); state.settings.currency = cur; invalidate(); saveLocal(); render(); toast('Datos de ejemplo cargados'); }

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  e.preventDefault();
  if (el.hasAttribute('data-close')) el.closest('.overlay')?.remove();
  fn({ ...el.dataset }, el);
});

let planT, projT;
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id && t.id.startsWith('proj-')) {
    drawProjection();
    clearTimeout(projT);
    projT = setTimeout(() => {
      const n = id => { const x = parseAmount($('#' + id)?.value); return Number.isFinite(x) ? x : null; };
      state.settings.projMonthly = n('proj-monthly');
      state.settings.projRate = n('proj-rate');
      state.settings.projYears = n('proj-years') || 10;
      const infl = n('proj-infl');
      if (infl !== null) state.settings.inflation = infl;
      state.updatedAt = Date.now(); invalidate(); saveLocal(); schedulePush();
    }, 600);
  }
  if (t.id === 'tx-q') { ui.txQuery = t.value; $('#tx-list').innerHTML = txListHTML(); }
  if (t.id === 'plan-budget') {
    const v = parseAmount(t.value);
    if (Number.isFinite(v) && v >= 0) {
      state.settings.debtBudget = v;
      $('#plan-result').innerHTML = planResultHTML(debtList(), v, state.settings.debtMethod === 'bola' ? 'bola' : 'avalancha');
      clearTimeout(planT);
      planT = setTimeout(() => { state.updatedAt = Date.now(); saveLocal(); schedulePush(); }, 600);
    }
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'tx-type') { ui.txType = t.value; $('#tx-list').innerHTML = txListHTML(); }
  if (t.id === 'set-currency') { state.settings.currency = t.value; fmtCache.clear(); commit(`Moneda: ${t.value}`); }
  if (t.id === 'import-file' && t.files?.[0]) {
    const r = new FileReader();
    r.onload = () => importData(String(r.result));
    r.readAsText(t.files[0]);
    t.value = '';
  }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'cat-form') return;
  e.preventDefault();
  const name = $('#cat-name').value.trim();
  const kind = $('#cat-kind').value;
  if (!name) return;
  if (state.categories[kind].some(c => c.toLowerCase() === name.toLowerCase())) { toast('Esa categoría ya existe.'); return; }
  state.categories[kind].push(name);
  commit(`Categoría “${name}” agregada`);
});

/* =========================================================
   Navegación e inicio
   ========================================================= */
function route() {
  const h = location.hash.replace('#', '');
  ui.view = VIEWS[h] ? h : 'inicio';
  $$('#modal-root .overlay [data-close]').forEach(b => b.click());
  render();
  window.scrollTo(0, 0);
}
addEventListener('hashchange', route);
let lastW = innerWidth, resizeT;
addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (Math.abs(innerWidth - lastW) > 20) { lastW = innerWidth; render(); } }, 150); });

function start() {
  loadUI();
  const local = loadLocal();
  // los datos de ejemplo que nunca se editaron se regeneran para que sigan al día
  state = local && !(local.demo && !local.updatedAt) ? normalize(local) : demoState();
  route();
  initCloud();
  if ('serviceWorker' in navigator && !window.claude && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
}
start();
})();
