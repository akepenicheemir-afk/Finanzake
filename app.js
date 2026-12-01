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
  aporte:        { label: 'Aporte a ahorro', from: ['acc'], to: ['goal'], fromLabel: 'Desde', toLabel: 'Meta de ahorro', badge: 'A', module: 'ahorro' },
  retiro:        { label: 'Retiro de ahorro', from: ['goal'], to: ['acc'], fromLabel: 'Meta de ahorro', toLabel: 'Hacia', badge: 'R', module: 'ahorro' },
  inversion:     { label: 'Aporte a inversión', from: ['acc'], to: ['inv'], fromLabel: 'Desde', toLabel: 'Inversión', badge: 'IN', module: 'inversiones' },
  rescate:       { label: 'Retiro de inversión', from: ['inv'], to: ['acc'], fromLabel: 'Inversión', toLabel: 'Hacia', badge: 'RI', module: 'inversiones' },
};
const ACC_KINDS = { debito: 'Cuenta bancaria', efectivo: 'Efectivo', inversion: 'Inversión', otro: 'Otro' };
const CURRENCIES = ['MXN', 'USD', 'EUR', 'COP', 'ARS', 'CLP', 'PEN', 'GTQ', 'DOP', 'UYU', 'BOB', 'CRC'];

function emptyState() {
  return {
    version: 1,
    demo: false,
    updatedAt: 0,
    settings: { currency: 'MXN', modules: { presupuesto: false, ahorro: false, inversiones: false }, debtBudget: 0, debtMethod: 'avalancha', inflation: 4, projMonthly: null, projRate: null, projYears: 10 },
    categories: { gasto: [...DEFAULT_CATS.gasto], ingreso: [...DEFAULT_CATS.ingreso] },
    accounts: [], cards: [], loans: [], goals: [], investments: [], recurring: [],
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
  for (const k of ['accounts', 'cards', 'loans', 'goals', 'investments', 'recurring', 'transactions']) if (Array.isArray(raw[k])) s[k] = raw[k].filter(x => x && x.id);
  const FZ = globalThis.FZSchedule;
  s.cards.forEach(c => { c.statements = Array.isArray(c.statements) ? c.statements.filter(x => x && x.cutDate && x.dueDate).map(x => ({ cutDate: String(x.cutDate), dueDate: String(x.dueDate), noInterest: Number(x.noInterest) || 0, minimum: Number(x.minimum) || 0 })) : []; });
  // préstamos antiguos (solo día de pago) pasan a calendario mensual
  s.loans.forEach(l => { const sc = FZ.loanSchedule(l); l.freq = FZ.FREQ[l.freq] ? l.freq : sc.freq; l.anchor = l.anchor || sc.anchor; });
  s.recurring = s.recurring.filter(r => r.anchor).map(r => ({ ...r, kind: r.kind === 'ingreso' ? 'ingreso' : 'gasto', amount: Number(r.amount) || 0, freq: FZ.FREQ[r.freq] ? r.freq : 'mensual' }));
  s.investments.forEach(v => { v.history = Array.isArray(v.history) ? v.history.filter(h => h && h.date).map(h => ({ date: String(h.date), value: Number(h.value) || 0 })) : []; });
  if (raw.budgets && typeof raw.budgets === 'object') s.budgets = raw.budgets;
  s.transactions.forEach(t => { t.amount = Number(t.amount) || 0; t.from = t.from || ''; t.to = t.to || ''; });
  // módulos opcionales; quien ya tenía datos de un módulo lo conserva encendido
  const rm = raw.settings && raw.settings.modules;
  s.settings.modules = rm && typeof rm === 'object'
    ? { presupuesto: !!rm.presupuesto, ahorro: !!rm.ahorro, inversiones: !!rm.inversiones }
    : { presupuesto: Object.keys(s.budgets).length > 0, ahorro: s.goals.length > 0, inversiones: s.investments.length > 0 };
  return s;
}

const MODULES = {
  presupuesto: { name: 'Presupuesto', desc: 'Pon un límite al mes por categoría y ve cuánto te queda.' },
  ahorro: { name: 'Ahorro y metas', desc: 'Metas con fecha, cuánto apartar al mes y tu fondo de emergencia.' },
  inversiones: { name: 'Inversiones', desc: 'Portafolio, rendimiento y simulador de crecimiento.' },
};
const mod = k => !!(state && state.settings.modules && state.settings.modules[k]);

const hasData = s => s.accounts.length + s.cards.length + s.loans.length + s.goals.length + s.investments.length + (s.recurring || []).length + s.transactions.length > 0;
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

function demoState(modules = {}) {
  const s = emptyState();
  s.demo = true;
  const on = { presupuesto: !!modules.presupuesto, ahorro: !!modules.ahorro, inversiones: !!modules.inversiones };
  s.settings.modules = { ...on };
  const t = today();
  const start = new Date(t.getFullYear(), t.getMonth() - 5, 1);
  const since = iso(start);
  const id = { nomina: uid(), efectivo: uid(), oro: uid(), dep: uid(), auto: uid(), emerg: uid(), viaje: uid() };
  s.accounts = [
    { id: id.nomina, name: 'Cuenta nómina', kind: 'debito', initial: 12000 + (on.ahorro ? 9000 : 0) + (on.inversiones ? 9000 : 0), since },
    { id: id.efectivo, name: 'Efectivo', kind: 'efectivo', initial: 1500, since },
  ];
  s.cards = [
    { id: id.oro, name: 'Tarjeta Oro', bank: 'Banco Norte', limit: 45000, initial: 14800, apr: 42, cutDay: 5, payDay: 25, minPct: 5, since },
    { id: id.dep, name: 'Tarjeta departamental', bank: 'Tienda Central', limit: 15000, initial: 9800, apr: 58, cutDay: 18, payDay: 8, minPct: 6, since },
  ];
  s.loans = [
    { id: id.auto, name: 'Crédito automotriz', lender: 'Financiera Sur', original: 240000, initial: 172000, apr: 13.5, payment: 5900, payDay: 10, freq: 'mensual', anchor: iso(dateWithDay(start.getFullYear(), start.getMonth(), 10)), since },
  ];
  if (on.ahorro) s.goals = [
    { id: id.emerg, name: 'Fondo de emergencia', target: 60000, initial: 8000, deadline: iso(new Date(t.getFullYear(), t.getMonth() + 12, 1)), kind: 'emergencia', since },
    { id: id.viaje, name: 'Viaje de verano', target: 25000, initial: 4000, deadline: iso(new Date(t.getFullYear(), t.getMonth() + 7, 15)), kind: 'meta', since },
  ];
  if (on.presupuesto) s.budgets = { Vivienda: 9500, Supermercado: 5500, Restaurantes: 2200, Transporte: 2200, Servicios: 1800, Entretenimiento: 1200, Suscripciones: 450, Ropa: 1000 };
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
    if (on.ahorro) add(D(16), 'aporte', 2000, 'Ahorro quincenal', '', A(id.nomina), 'goal:' + id.emerg);
    if (on.ahorro) add(D(16), 'aporte', 1500, 'Ahorro para el viaje', '', A(id.nomina), 'goal:' + id.viaje);
  }
  // inversiones: valor registrado al cierre de cada mes y aportes mensuales desde la nómina
  const invs = [
    { name: 'CETES a 28 días', kind: 'deuda', platform: 'Plataforma de gobierno', initial: 20000, start: 1.01, expected: 10, monthly: 1000, rets: [0.0085, 0.0085, 0.0084, 0.0083, 0.0082, 0.0081] },
    { name: 'Fondo indexado global', kind: 'etf', platform: 'Casa de bolsa', initial: 35000, start: 1.06, expected: 9, monthly: 1500, rets: [0.021, -0.032, 0.041, 0.015, -0.011, 0.028] },
    { name: 'Criptomonedas', kind: 'cripto', platform: 'Exchange', initial: 8000, start: 1, expected: 0, monthly: 0, rets: [-0.1, 0.16, -0.07, 0.12, -0.05, 0.04] },
  ];
  if (on.inversiones) invs.forEach(x => {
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

  // cortes de las tarjetas: deuda al corte y mínimo del estado de cuenta
  const FZ = globalThis.FZSchedule;
  const tISO = iso(t);
  s.cards.forEach(c => {
    c.statements = [];
    const r = 'card:' + c.id;
    let cut = FZ.lastCut(c, tISO);
    for (let i = 0; i < 3; i++) {
      if (cut < since) break;
      const debt = (+c.initial || 0) + sum(s.transactions.filter(x => x.date <= cut && x.from === r).map(x => x.amount)) - sum(s.transactions.filter(x => x.date <= cut && x.to === r).map(x => x.amount));
      if (debt > 0) c.statements.unshift({ cutDate: cut, noInterest: round2(debt), minimum: round2(Math.max(debt * 0.05, debt * (c.apr / 1200) + debt * 0.01, 150)), dueDate: FZ.dueAfterCut(c, cut) });
      const d = parseISO(cut);
      cut = iso(dateWithDay(d.getFullYear(), d.getMonth() - 1, c.cutDay));
    }
  });

  // ingresos y gastos fijos, registrados hasta ayer
  const fix = (kind, name, amount, freq, anchorDay, category, account, variable = false) => {
    const anchor = iso(dateWithDay(start.getFullYear(), start.getMonth(), anchorDay));
    const r = { id: uid(), kind, name, amount, freq, anchor, category, account, variable };
    r.lastDone = FZ.prev(r, tISO) || FZ.addDays(anchor, -1);
    s.recurring.push(r);
  };
  fix('ingreso', 'Quincena', 16250, 'quincenal', 15, 'Salario', A(id.nomina));
  fix('gasto', 'Renta', 9500, 'mensual', 1, 'Vivienda', A(id.nomina));
  fix('gasto', 'Luz', 780, 'bimestral', 12, 'Servicios', A(id.nomina), true);
  fix('gasto', 'Internet', 599, 'mensual', 12, 'Servicios', A(id.nomina));
  fix('gasto', 'Streaming de video', 249, 'mensual', 9, 'Suscripciones', C(id.oro));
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

/** Datos que el servidor necesita para los avisos sin recalcular saldos. */
function annotate() {
  const k = calc();
  state.cards.forEach(c => { c.currentDebt = round2(Math.max(0, k.card[c.id] ?? 0)); });
  state.loans.forEach(l => { l.paidOff = (k.loan[l.id]?.bal ?? 0) <= 0.5; });
  try { state.settings.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || state.settings.timezone; } catch { }
}
function commit(msg) {
  state.updatedAt = Date.now();
  invalidate();
  annotate();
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
  if (server) {
    if (state.demo || authScreen) return;
    localGen++;
    sync.pending = true; saveSync();
    setSync('saving');
    clearTimeout(serverTimer);
    serverTimer = setTimeout(() => serverPush(), 800);
    return;
  }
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

/* --- servidor propio (Vercel + Neon) --- */
const SYNC_KEY = 'finanzake:sync';
let server = null;      // {} cuando la app corre con su servidor
let authScreen = null;  // null | 'login' | 'setup'
let setupInfo = null;
let sync = { serverAt: 0, pending: false, server: false };
let serverTimer = null, serverQueue = Promise.resolve(), localGen = 0;
Object.assign(SYNC_TEXT, { server: 'Guardado en Neon', offline: 'Sin conexión: se guardará al reconectar', conflict: 'Hay cambios en otro dispositivo' });
function loadSync() { try { Object.assign(sync, JSON.parse(localStorage.getItem(SYNC_KEY) || '{}')); } catch { } }
function saveSync() { try { localStorage.setItem(SYNC_KEY, JSON.stringify(sync)); } catch { } }
const fmtDateTime = ms => new Date(ms).toLocaleString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

async function api(path, opts = {}) {
  const r = await fetch('api/' + path, { credentials: 'same-origin', cache: 'no-store', ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  let body = null;
  try { body = await r.json(); } catch { }
  return { status: r.status, ok: r.ok, body };
}

/** Detecta si la app corre con su servidor (Vercel). Si no, sigue en modo local. */
async function initServer() {
  let info;
  try {
    const res = await fetch('api/session', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return false;
    info = await res.json();
    if (!info || info.app !== 'finanzake') return false;
  } catch {
    if (sync.server) { server = {}; setSync('offline'); }
    return false;
  }
  server = {};
  sync.server = true; saveSync();
  if (!info.configured.db || !info.configured.password) { authScreen = 'setup'; setupInfo = info.configured; return true; }
  if (!info.authed) { authScreen = 'login'; return true; }
  authScreen = null;
  await serverPull();
  return true;
}

function adoptRemote(remote, at) {
  state = normalize(remote);
  state.demo = false;
  state.updatedAt = at;
  sync.serverAt = at; sync.pending = false; saveSync();
  invalidate(); fmtCache.clear(); saveLocal();
}

async function serverPull() {
  if (!server || authScreen) return;
  let r;
  try { r = await api('state'); } catch { setSync('offline'); return; }
  if (r.status === 401) { authScreen = 'login'; render(); return; }
  if (!r.ok || !r.body) { setSync('error'); return; }
  const { state: remote, updatedAt } = r.body;
  const localUnsynced = !state.demo && hasData(state) && (sync.pending || sync.serverAt === 0);
  if (!remote) {
    sync.serverAt = 0; saveSync();
    if (localUnsynced) await serverPush(); else setSync('server');
    return;
  }
  if (localUnsynced && updatedAt !== sync.serverAt) { askConflict(remote, updatedAt); return; }
  if (localUnsynced) { await serverPush(); return; }
  if (updatedAt !== sync.serverAt || !hasData(state) || state.demo) { adoptRemote(remote, updatedAt); render(); }
  setSync('server');
}

function serverPush(force = false) {
  serverQueue = serverQueue.then(async () => {
    if (!server || state.demo || authScreen) return;
    const gen = localGen;
    setSync('saving');
    let r;
    try { r = await api('state', { method: 'PUT', body: JSON.stringify({ state, baseUpdatedAt: sync.serverAt, force }) }); }
    catch { setSync('offline'); return; }
    if (r.status === 401) { authScreen = 'login'; render(); return; }
    if (r.status === 409) {
      const g = await api('state').catch(() => null);
      if (g && g.ok && g.body && g.body.state) askConflict(g.body.state, g.body.updatedAt); else setSync('error');
      return;
    }
    if (r.status === 413) { setSync('error'); toast('Tus datos superan el tamaño permitido. Exporta un respaldo y borra movimientos antiguos.'); return; }
    if (!r.ok || !r.body) { setSync('error'); return; }
    sync.serverAt = r.body.updatedAt;
    state.updatedAt = r.body.updatedAt;
    if (gen === localGen) sync.pending = false;
    saveSync(); saveLocal();
    if (sync.pending) schedulePush(); else setSync('server');
  });
  return serverQueue;
}

function askConflict(remote, at) {
  if ($('#modal-root .conflict')) return;
  setSync('conflict');
  const other = normalize(remote);
  const { sheet, close } = openSheet('Hay cambios en otro dispositivo', `<div class="conflict stack" style="gap:14px">
    <p>Tus datos se guardaron desde otro dispositivo después de tus últimos cambios aquí. ¿Qué versión conservas?</p>
    <dl class="kv">
      <div><dt>En la nube (${esc(fmtDateTime(at))})</dt><dd>${other.transactions.length} movimientos · ${other.accounts.length} cuentas</dd></div>
      <div><dt>En este dispositivo</dt><dd>${state.transactions.length} movimientos · ${state.accounts.length} cuentas</dd></div>
    </dl>
    <p class="small muted">Si conservas la de este dispositivo, la de la nube queda en Ajustes → Versiones guardadas. Si usas la de la nube, los cambios hechos aquí se descartan.</p>
    <div class="form-actions"><button class="btn" id="cf-local">Conservar la de este dispositivo</button><span class="spacer"></span><button class="btn btn-primary" id="cf-remote">Usar la de la nube</button></div>
  </div>`);
  sheet.querySelector('#cf-local').addEventListener('click', () => { close(); serverPush(true).then(() => toast('Se guardó la versión de este dispositivo.')); });
  sheet.querySelector('#cf-remote').addEventListener('click', () => { close(); adoptRemote(remote, at); render(); setSync('server'); toast('Se cargó la versión de la nube.'); });
}

async function doLogin() {
  const btn = $('#login-btn'), err = $('#login-error'), pass = $('#login-pass').value;
  const fail = m => { err.textContent = m; err.hidden = false; };
  if (!pass) return fail('Escribe tu contraseña.');
  btn.disabled = true; btn.textContent = 'Entrando…';
  let r = null;
  try { r = await api('login', { method: 'POST', body: JSON.stringify({ password: pass }) }); } catch { }
  btn.disabled = false; btn.textContent = 'Entrar';
  if (!r) return fail('No hay conexión con el servidor. Revisa tu internet.');
  if (r.ok) { authScreen = null; await serverPull(); route(); return; }
  if (r.status === 429) return fail(`Demasiados intentos. Espera ${r.body?.retryInMinutes || 15} minutos e inténtalo de nuevo.`);
  if (r.status === 401) { const left = r.body?.remaining; return fail(`Contraseña incorrecta.${left !== undefined && left <= 3 ? ` Te quedan ${left} intentos antes de un bloqueo de 15 minutos.` : ''}`); }
  return fail('No se pudo entrar. Intenta de nuevo en un momento.');
}

const BRAND_SVG = '<svg viewBox="0 0 24 24"><path d="M5 19V9m5 10V5m5 14v-7m5 7V3"/></svg>';
function authHTML() {
  if (authScreen === 'setup') {
    const item = (ok, title, how) => `<div class="row"><span class="row-icon${ok ? ' t-ingreso' : ''}" aria-hidden="true">${ok ? '✓' : '!'}</span><span class="row-main"><strong style="display:block">${title}</strong><span class="small muted">${ok ? 'Listo' : how}</span></span></div>`;
    return `<div class="auth"><section class="panel auth-card">
      <div class="brand"><span class="brand-mark" aria-hidden="true">${BRAND_SVG}</span><span class="brand-name">Finanzake</span></div>
      <div><h1>Falta terminar la configuración</h1><p class="muted">La app ya está publicada, pero el servidor necesita esto en Vercel:</p></div>
      <div class="list">
        ${item(setupInfo?.db, 'Base de datos Neon', 'En tu proyecto de Vercel: Storage → Create Database → Neon, y conéctala al proyecto. Eso crea DATABASE_URL.')}
        ${item(setupInfo?.password, 'Contraseña de la app', 'Settings → Environment Variables → agrega APP_PASSWORD con tu contraseña (mínimo 8 caracteres).')}
      </div>
      <p class="small muted">Después ve a Deployments, abre el menú del último despliegue y elige Redeploy.</p>
      <button class="btn btn-primary" data-action="server-recheck">Revisar de nuevo</button>
    </section></div>`;
  }
  return `<div class="auth"><section class="panel auth-card">
    <div class="brand"><span class="brand-mark" aria-hidden="true">${BRAND_SVG}</span><span class="brand-name">Finanzake</span></div>
    <div><h1>Entrar</h1><p class="muted">Escribe tu contraseña para ver tus finanzas.</p></div>
    <form id="login-form" class="form" novalidate>
      <div class="field"><label for="login-pass">Contraseña</label><input id="login-pass" type="password" autocomplete="current-password" enterkeyhint="go"></div>
      <p class="form-error" id="login-error" hidden></p>
      <button class="btn btn-primary" type="submit" id="login-btn">Entrar</button>
    </form>
  </section></div>`;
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
function invalidate() { cache = null; }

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

function avgMonthlyExpense(n = 3) {
  const cur = mKey(today());
  const vals = [];
  for (let i = 1; i <= n; i++) { const s = monthStats(shiftMonth(cur, -i)); if (s.count) vals.push(s.expense); }
  if (!vals.length) { const s = monthStats(cur); return s.expense; }
  return sum(vals) / vals.length;
}

/* --- fechas de corte y pago --- */
const SCH = globalThis.FZSchedule;
const FREQ = SCH.FREQ;
const freqName = x => FREQ[SCH.freqOf(x)].label.toLowerCase();
/** Equivalente mensual de un monto que se paga con cierta frecuencia. */
const monthlyOf = (amount, x) => (+amount || 0) * FREQ[SCH.freqOf(x)].ppy / 12;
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
  const t = todayISO();
  const debt = Math.max(0, k.card[c.id] ?? 0);
  const credit = Math.max(0, -(k.card[c.id] ?? 0));
  const limit = +c.limit || 0;
  const util = limit > 0 ? debt / limit : 0;
  const monthlyInterest = debt * (+c.apr || 0) / 1200;
  const st = SCH.statementFor(c, t);
  const cut = SCH.lastCut(c, t);
  const needsStatement = !!(+c.cutDay) && (!st || st.cutDate < cut) && debt > 0.5;
  const nextCut = parseISO(SCH.nextCut(c, t));
  let nextPay, minPay, noInterest, paid;
  if (st) {
    paid = SCH.paidTo(state, ref('card', c.id), st.cutDate);
    nextPay = parseISO(st.dueDate);
    minPay = +st.minimum || 0;
    noInterest = +st.noInterest || 0;
  } else {
    paid = paidSince(ref('card', c.id), iso(prevDateForDay(+c.payDay || 1)));
    nextPay = nextDateForDay(+c.payDay || 1);
    minPay = cardMinPayment(debt, c);
    noInterest = debt;
  }
  return {
    debt, credit, limit, util, available: Math.max(0, limit - debt), monthlyInterest,
    statement: st, estimated: !st, needsStatement, cut, nextCut, nextPay,
    minPay, noInterest, paidThisPeriod: paid,
    restMin: Math.max(0, minPay - paid), restAll: Math.max(0, noInterest - paid),
  };
}
/** Pago mínimo estimado cuando no hay estado de cuenta registrado (también para proyectar meses futuros). */
function cardMinPayment(debt, c) {
  if (debt <= 0) return 0;
  const interest = debt * (+c.apr || 0) / 1200;
  const floor = Math.max(1, (+c.limit || 0) * 0.01);
  return Math.min(debt, Math.max(debt * (+c.minPct || 5) / 100, interest + debt * 0.01, floor));
}
const utilStatus = u => u < 0.3 ? ['good', 'Saludable'] : u < 0.7 ? ['warn', 'Moderada'] : ['crit', 'Alta'];

/* --- préstamos --- */
function pmt(ratePerPeriod, n, pv) {
  if (n <= 0) return pv;
  if (!ratePerPeriod) return pv / n;
  return pv * ratePerPeriod / (1 - Math.pow(1 + ratePerPeriod, -n));
}
/** Proyección de un préstamo por pagos (ppy = pagos por año). `n` es el número de pagos que faltan. */
function projectLoan(bal, apr, payment, extra = 0, ppy = 12, maxN = 4000) {
  const r = (+apr || 0) / 100 / ppy;
  const pay = (+payment || 0) + (+extra || 0);
  if (bal <= 0) return { n: 0, interest: 0, rows: [] };
  if (pay <= bal * r + 0.005) return { n: Infinity, interest: Infinity, rows: [] };
  let b = bal, n = 0, interest = 0;
  const rows = [];
  while (b > 0.005 && n < maxN) {
    n++;
    const i = b * r;
    const p = Math.min(pay, b + i);
    interest += i;
    b = b + i - p;
    rows.push({ n, payment: p, interest: i, principal: p - i, balance: Math.max(0, b) });
  }
  return { n: b > 0.005 ? Infinity : n, interest, rows };
}
function loanInfo(l) {
  const k = calc();
  const run = k.loan[l.id] || { bal: +l.initial || 0, interestPaid: 0, principalPaid: 0, pays: [] };
  const bal = run.bal;
  const original = Math.max(+l.original || 0, +l.initial || 0, bal);
  const sched = SCH.loanSchedule(l);
  const ppy = FREQ[sched.freq].ppy;
  const proj = projectLoan(bal, l.apr, l.payment, 0, ppy);
  const t = todayISO();
  const nextISO = SCH.next(sched, t) || t;
  const prevISO = SCH.prev(sched, nextISO) || SCH.addDays(nextISO, -31);
  const paidThisPeriod = SCH.paidTo(state, ref('loan', l.id), prevISO);
  const lastISO = Number.isFinite(proj.n) && proj.n > 0 ? SCH.upcoming(sched, t, proj.n).pop() : null;
  return {
    bal, original, progress: original > 0 ? 1 - bal / original : 0, proj, run,
    sched, freq: sched.freq, ppy, perMonth: (+l.payment || 0) * ppy / 12,
    nextPay: parseISO(nextISO), paidThisPeriod, payoff: lastISO ? parseISO(lastISO) : null,
  };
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
    const monthly = monthlyOf(l.payment, SCH.loanSchedule(l));
    if (bal > 0.5) list.push({ id: l.id, kind: 'loan', name: l.name, bal, apr: +l.apr || 0, minPay: b => Math.min(b * (1 + (+l.apr || 0) / 1200), monthly) });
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

const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + money0(Math.abs(n));

function emergencyInfo() {
  const k = calc();
  const avgExp = avgMonthlyExpense(3);
  const em = state.goals.filter(g => g.kind === 'emergencia');
  const fund = em.length ? sum(em.map(g => k.goal[g.id] ?? 0)) : sum(Object.values(k.goal));
  return { avgExp, fund, coverage: avgExp > 0 ? fund / avgExp : null, flagged: em.length > 0 };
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
const VIEWS = { inicio: viewInicio, fijos: viewFijos, movimientos: viewMovimientos, presupuesto: viewPresupuesto, ahorro: viewAhorro, inversiones: viewInversiones, deudas: viewDeudas, ajustes: viewAjustes };

function render() {
  document.body.classList.toggle('locked', !!authScreen);
  if (authScreen) {
    $('#view').innerHTML = authHTML();
    $('#demo-banner').hidden = true;
    setTimeout(() => $('#login-pass')?.focus(), 30);
    return;
  }
  const gated = MODULES[ui.view] && !mod(ui.view);
  const fn = gated ? () => moduleOffView(ui.view) : VIEWS[ui.view] || viewInicio;
  $('#view').innerHTML = fn();
  $$('.nav a[data-module]').forEach(a => { a.hidden = !mod(a.dataset.module); });
  $$('.nav a').forEach(a => { if (a.dataset.nav === ui.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('#month-label').textContent = monthLabel(ui.month);
  $('#month-switch').hidden = gated || !['inicio', 'movimientos', 'presupuesto'].includes(ui.view);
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
    ${tile('Balance del mes', esc(money0(ms.net)), ms.rate === null ? 'sin ingresos registrados' : ms.rate >= 0 ? `Te queda <strong>${pct(ms.rate)}</strong> de lo que ganaste` : `Gastaste <strong>${pct(-ms.rate)}</strong> más de lo que ganaste`, 'hero')}
    ${tile('Deuda total', esc(money0(k.debt)), k.debt > 0 ? `Tarjetas ${esc(money0(k.cardDebt))} · préstamos ${esc(money0(k.loanDebt))}` : 'sin deudas registradas')}
  </div>
  ${attendPanel()}
  ${setupPanel()}
  <div class="grid-2">
    <section class="panel">
      <div class="panel-head"><div><h2>Ingresos y gastos</h2><p>Últimos seis meses</p></div>
        <div class="legend"><span><i class="s1"></i>Ingresos</span><span><i class="s2"></i>Gastos</span></div></div>
      <div class="chart" id="ch-flow"></div>
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>¿En qué se va tu dinero?</h2><p>Gastos por categoría · ${esc(label)}</p></div>${mod('presupuesto') ? '<a class="btn btn-sm" href="#presupuesto">Presupuesto</a>' : ''}</div>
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
  ${mod('ahorro') || mod('inversiones') ? `<div class="grid-2">
    <section class="panel">
      <div class="panel-head"><div><h2>Patrimonio neto</h2><p>Lo que tienes menos lo que debes, al cierre de cada mes</p></div><span class="big-num" style="font-size:1.2rem">${esc(money0(k.netWorth))}</span></div>
      <div class="chart" id="ch-nw"></div>
    </section>
    ${mod('inversiones') ? investmentsSummary() : ''}
  </div>` : ''}
  ${Object.keys(MODULES).some(mod) ? '' : modulesPanel('Actívalas solo si las necesitas. Las encuentras también en Ajustes.')}`;
}

function setupPanel() {
  if (state.demo || state.settings.setupDone) return '';
  const steps = [
    [state.accounts.length > 0, 'Agrega tu cuenta de banco o tu efectivo', 'acc-new', 'Agregar cuenta'],
    [state.cards.length > 0, 'Agrega tus tarjetas de crédito, si tienes', 'card-new', 'Agregar tarjeta'],
    [state.loans.length > 0, 'Agrega tus préstamos, si tienes', 'loan-new', 'Agregar préstamo'],
    [state.recurring.length > 0, 'Agrega tu nómina y tus gastos fijos (luz, internet, renta)', 'fix-new', 'Agregar fijo'],
    [state.transactions.some(t => t.type === 'gasto' || t.type === 'ingreso'), 'Registra tu primer gasto o ingreso', 'tx-new', 'Registrar'],
  ];
  const done = steps.filter(x => x[0]).length;
  if (done === steps.length) return '';
  return `<section class="panel">
    <div class="panel-head"><div><h2>Primeros pasos</h2><p>${done} de ${steps.length} listos. Tarjetas y préstamos son opcionales.</p></div><button class="btn btn-ghost btn-sm" data-action="setup-done">Ocultar</button></div>
    <div class="list">${steps.map(([ok, text, act, label]) => `
      <div class="row"><span class="row-icon${ok ? ' t-ingreso' : ''}" aria-hidden="true">${ok ? '✓' : '·'}</span>
        <span class="row-main">${esc(text)}</span>
        ${ok ? '<span class="small muted">Listo</span>' : `<button class="btn btn-sm" data-action="${act}">${esc(label)}</button>`}</div>`).join('')}</div>
  </section>`;
}

function modulesPanel(intro) {
  return `<section class="panel">
    <div class="panel-head"><div><h2>Más herramientas (opcional)</h2><p>${esc(intro)}</p></div></div>
    <div class="list">${Object.entries(MODULES).map(([k, m]) => `
      <label class="module-row" for="mod-${k}">
        <span class="row-main"><strong style="display:block">${esc(m.name)}</strong><span class="small muted">${esc(m.desc)}</span></span>
        <input type="checkbox" class="switch mod-toggle" id="mod-${k}" data-module="${k}" ${mod(k) ? 'checked' : ''}>
      </label>`).join('')}</div>
  </section>`;
}

function moduleOffView(k) {
  const m = MODULES[k];
  return `<div class="page-head"><div><h1>${esc(m.name)}</h1><p>${esc(m.desc)}</p></div></div>
  <div class="empty">Este módulo está apagado. Puedes activarlo y apagarlo cuando quieras sin perder tus datos.
    <button class="btn btn-primary" data-action="mod-on" data-module="${k}">Activar ${esc(m.name.toLowerCase())}</button></div>`;
}

function setModule(k, on) {
  state.settings.modules = { ...state.settings.modules, [k]: on };
  if (state.demo) { const keep = { ...state.settings }; state = demoState(keep.modules); state.settings = { ...state.settings, ...keep }; }
  commit(on ? `${MODULES[k].name}: activado. Ya aparece en el menú.` : `${MODULES[k].name}: desactivado. Tus datos se conservan.`);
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

function upcomingPayments() {
  const t = today(), tISO = todayISO();
  const out = [];
  state.cards.forEach(c => {
    const ci = cardInfo(c);
    if (ci.noInterest <= 0.5 && ci.paidThisPeriod <= 0) return;
    out.push({ name: c.name, kindLabel: `Tarjeta · mínimo ${money0(ci.minPay)}${ci.estimated ? ' (estimado)' : ''}`, date: ci.nextPay, days: daysBetween(t, ci.nextPay), amount: ci.restAll > 0.5 ? ci.restAll : ci.noInterest, paid: ci.restAll <= 0.5 || ci.restMin <= 0.5 && ci.paidThisPeriod > 0 });
  });
  state.loans.forEach(l => {
    const li = loanInfo(l);
    if (li.bal <= 0.5) return;
    out.push({ name: l.name, kindLabel: `Préstamo · pago ${freqName(li.sched)}`, date: li.nextPay, days: daysBetween(t, li.nextPay), amount: +l.payment || 0, paid: li.paidThisPeriod >= (+l.payment || 0) * 0.99 });
  });
  state.recurring.filter(r => r.kind !== 'ingreso' && !r.paused).forEach(r => {
    const d = SCH.next(r, r.lastDone && r.lastDone >= tISO ? SCH.addDays(r.lastDone, 1) : r.lastDone ? SCH.addDays(r.lastDone, 1) : r.anchor);
    if (!d) return;
    out.push({ name: r.name, kindLabel: `Gasto fijo · ${freqName(r)}`, date: parseISO(d), days: daysBetween(t, parseISO(d)), amount: +r.amount || 0, paid: false, approx: r.variable });
  });
  return out.filter(u => u.days <= 31).sort((a, b) => a.date - b.date);
}

const whenDue = days => (days === 0 ? 'hoy' : days === 1 ? 'mañana' : days > 1 ? `en ${days} días` : `hace ${-days} ${days === -1 ? 'día' : 'días'}`);
/** Lo que hay que atender hoy: cortes por registrar, pagos que vencen, fijos que tocan. */
function attendPanel() {
  if (state.demo && !hasData(state)) return '';
  const items = SCH.pending(state, todayISO(), { soonDays: 3 });
  if (!items.length) return '';
  const urgency = p => (p.days < 0 ? pill('crit', p.kind === 'corte' ? 'Pendiente' : 'Atrasado') : p.days === 0 ? pill('warn', 'Hoy') : pill('plain', whenDue(p.days)));
  const row = p => {
    let title, sub, actions;
    if (p.kind === 'corte') {
      title = `Cortó tu tarjeta ${p.name}`; sub = `El ${shortDate(p.date)}. ¿Cuánto hay que pagar este mes?`;
      actions = `<button class="btn btn-primary btn-sm" data-action="card-statement" data-id="${esc(p.id)}">Registrar corte</button>`;
      p.days = 0;
    } else if (p.kind === 'tarjeta') {
      title = `Paga tu tarjeta ${p.name}`; sub = `Vence ${whenDue(p.days)} · mínimo ${money(p.restMin)} · sin intereses ${money(p.restAll)}`;
      actions = `<button class="btn btn-primary btn-sm" data-action="card-pay" data-id="${esc(p.id)}">Registrar pago</button>`;
    } else if (p.kind === 'prestamo') {
      title = `Pago de ${p.name}`; sub = `Toca ${whenDue(p.days)} · ${money(p.amount)}`;
      actions = `<button class="btn btn-primary btn-sm" data-action="loan-pay" data-id="${esc(p.id)}">Registrar pago</button>`;
    } else {
      const inc = p.kind === 'ingreso_fijo';
      title = inc ? `¿Ya recibiste ${p.name}?` : `Toca pagar ${p.name}`;
      sub = `${p.days < 0 ? `Era ${whenDue(p.days)}` : `Toca ${whenDue(p.days)}`} · ${p.variable ? 'aprox. ' : ''}${money(p.amount)}${p.count > 1 ? ` · ${p.count} pendientes` : ''}`;
      actions = `<button class="btn btn-primary btn-sm" data-action="fix-register" data-id="${esc(p.id)}" data-date="${p.date}">${inc ? 'Sí, registrar' : 'Registrar'}</button><button class="btn btn-ghost btn-sm" data-action="fix-skip" data-id="${esc(p.id)}" data-date="${p.date}">Omitir</button>`;
    }
    return `<div class="attend-row"><div class="attend-main"><div class="attend-title"><strong>${esc(title)}</strong>${urgency(p)}</div><span class="small muted">${esc(sub)}</span></div><div class="btn-row">${actions}</div></div>`;
  };
  return `<section class="panel attend">
    <div class="panel-head"><div><h2>Por atender</h2><p>Pagos, cortes e ingresos de estos días</p></div></div>
    <div class="list">${items.slice(0, 8).map(row).join('')}</div>
    ${items.length > 8 ? `<p class="small muted">Y ${items.length - 8} más.</p>` : ''}
  </section>`;
}

/* ---------- Fijos ---------- */
function viewFijos() {
  const t = todayISO();
  const active = state.recurring.filter(r => !r.paused);
  const inc = state.recurring.filter(r => r.kind === 'ingreso'), exp = state.recurring.filter(r => r.kind !== 'ingreso');
  const incM = sum(active.filter(r => r.kind === 'ingreso').map(r => monthlyOf(r.amount, r)));
  const expM = sum(active.filter(r => r.kind !== 'ingreso').map(r => monthlyOf(r.amount, r)));
  const debtM = sum(state.cards.map(c => cardInfo(c).minPay)) + sum(state.loans.map(l => { const li = loanInfo(l); return li.bal > 0.5 ? li.perMonth : 0; }));
  const free = incM - expM - debtM;
  const pend = SCH.pending(state, t, { soonDays: 3 });
  const row = r => {
    const p = pend.find(x => x.id === r.id);
    const nextD = SCH.next(r, r.lastDone ? SCH.addDays(r.lastDone, 1) : r.anchor);
    const inc = r.kind === 'ingreso';
    const status = p ? (p.days < 0 ? pill('crit', `Pendiente desde ${shortDate(p.date)}`) : p.days === 0 ? pill('warn', 'Toca hoy') : pill('plain', whenDue(p.days))) : nextD ? pill('good', `Próximo: ${shortDate(nextD)}`) : '';
    return `<div class="fix-row">
      <button class="fix-main" data-action="fix-edit" data-id="${esc(r.id)}">
        <span class="row-icon ${inc ? 't-ingreso' : 't-gasto'}" aria-hidden="true">${inc ? '+' : '−'}</span>
        <span class="row-main"><span class="row-title" style="display:block">${esc(r.name)}</span>
        <span class="row-sub" style="display:block">${esc(FREQ[SCH.freqOf(r)].label)} · ${esc(r.category || '')} · ${esc(entityName(r.account))}</span></span>
        <span class="row-amount ${inc ? 'pos' : ''}">${r.variable ? '<span class="small muted">aprox. </span>' : ''}${esc(money(r.amount))}</span>
      </button>
      <div class="fix-foot">${status}${p ? `<span class="btn-row"><button class="btn btn-primary btn-sm" data-action="fix-register" data-id="${esc(r.id)}" data-date="${p.date}">${inc ? 'Ya llegó' : 'Registrar pago'}</button><button class="btn btn-ghost btn-sm" data-action="fix-skip" data-id="${esc(r.id)}" data-date="${p.date}">Omitir</button></span>` : ''}</div>
    </div>`;
  };
  const presets = kind => `<div class="chips">${FIX_PRESETS[kind].map(([n, f, c, v]) => `<button class="chip-btn" data-action="fix-new" data-kind="${kind}" data-name="${esc(n)}" data-freq="${f}" data-cat="${esc(c)}" data-var="${v ? 1 : ''}">+ ${esc(n)}</button>`).join('')}</div>`;
  return `
  <div class="page-head"><div><h1>Fijos</h1><p>Tu nómina y los pagos que se repiten: luz, internet, renta. Te avisamos cuándo toca cada uno.</p></div>
    <div class="btn-row"><button class="btn" data-action="fix-new" data-kind="ingreso">Agregar ingreso fijo</button><button class="btn btn-primary" data-action="fix-new" data-kind="gasto">Agregar gasto fijo</button></div></div>
  <div class="tiles">
    ${tile('Ingresos fijos al mes', `<span class="pos">${esc(money0(incM))}</span>`, `${inc.length} ${inc.length === 1 ? 'ingreso' : 'ingresos'}`)}
    ${tile('Gastos fijos al mes', esc(money0(expM)), `${exp.length} ${exp.length === 1 ? 'gasto' : 'gastos'}`)}
    ${tile('Pagos de deudas al mes', esc(money0(debtM)), 'mínimos y préstamos')}
    ${tile('Te queda libre al mes', `<span class="${free < 0 ? 'neg' : ''}">${esc(money0(free))}</span>`, free < 0 ? 'tus compromisos superan tus ingresos fijos' : 'para tus gastos variables y ahorro', 'hero')}
  </div>
  <div class="grid-2">
    <section class="panel">
      <div class="panel-head"><div><h2>Ingresos fijos</h2><p>Nómina y otros ingresos que se repiten</p></div></div>
      ${inc.length ? `<div class="list">${inc.map(row).join('')}</div>` : `<div class="empty">Agrega tu nómina para que te recordemos registrarla cuando llegue.${presets('ingreso')}</div>`}
      ${inc.length ? presets('ingreso') : ''}
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Gastos fijos</h2><p>Servicios, renta y suscripciones</p></div></div>
      ${exp.length ? `<div class="list">${exp.map(row).join('')}</div>` : `<div class="empty">Agrega lo que pagas cada mes o cada bimestre.${presets('gasto')}</div>`}
      ${exp.length ? presets('gasto') : ''}
    </section>
  </div>
  <p class="small muted">Los montos de cada mes se calculan según la frecuencia: una quincena cuenta dos veces al mes y un pago bimestral la mitad.</p>`;
}

function onboarding() {
  return `
  <div class="page-head"><div><h1>Bienvenido a Finanzake</h1><p>Empieza con lo básico: dónde está tu dinero y lo que debes. Con eso ves tus ingresos, tus gastos, tus pagos próximos y tu plan para salir de deudas.</p></div>
    <div class="field" style="width:auto;min-width:150px"><label for="set-currency">Moneda</label><select id="set-currency">${CURRENCIES.map(c => `<option ${state.settings.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
  <div class="grid-2">
    <section class="panel"><h2>1. Tus cuentas</h2><p class="muted">Cuenta de nómina, ahorro o el efectivo que traes. Solo necesitas el saldo de hoy.</p><div class="btn-row"><button class="btn btn-primary" data-action="acc-new">Agregar cuenta</button></div></section>
    <section class="panel"><h2>2. Tarjetas de crédito</h2><p class="muted">Límite, deuda actual, tasa anual y tus fechas de corte y de pago.</p><div class="btn-row"><button class="btn" data-action="card-new">Agregar tarjeta</button></div></section>
    <section class="panel"><h2>3. Préstamos</h2><p class="muted">Auto, hipoteca, personal o de nómina: saldo pendiente, tasa y mensualidad.</p><div class="btn-row"><button class="btn" data-action="loan-new">Agregar préstamo</button></div></section>
  </div>
  ${modulesPanel('Si quieres, agrega estas secciones. Puedes hacerlo después desde Ajustes.')}
  <div class="empty">¿Prefieres explorar primero? <button class="btn" data-action="demo-load">Ver con datos de ejemplo</button></div>`;
}

/* ---------- Movimientos ---------- */
function viewMovimientos() {
  const ms = monthStats(ui.month);
  return `
  <div class="page-head"><div><h1>Movimientos</h1><p>Todo lo que entró y salió en ${esc(monthLabel(ui.month))}.</p></div>
    <div class="btn-row"><button class="btn btn-primary" data-action="tx-new">Registrar movimiento</button></div></div>
  <div class="tiles">
    ${tile('Ingresos', `<span class="pos">${esc(money0(ms.income))}</span>`)}
    ${tile('Gastos', esc(money0(ms.expense)))}
    ${tile('Balance del mes', `<span class="${ms.net < 0 ? 'neg' : ''}">${esc(money0(ms.net))}</span>`, 'ingresos menos gastos')}
    ${tile('Pagado a deudas', esc(money0(ms.debtPaid)), 'tarjetas y préstamos')}
  </div>
  <section class="panel">
    <div class="filters">
      <select id="tx-type" aria-label="Tipo de movimiento">
        <option value="">Todos los tipos</option>
        ${Object.entries(TYPES).filter(([k, v]) => !v.module || mod(v.module) || ui.txType === k).map(([k, v]) => `<option value="${k}" ${ui.txType === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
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
      <div class="field half"><label for="proj-infl">Inflación anual estimada (%)</label><input id="proj-infl" type="text" inputmode="decimal" value="${d.infl}"><small>Para calcular tu rendimiento real.</small></div>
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
  const minTotal = sum(cardsInfo.map(([, ci]) => ci.minPay)) + sum(loansInfo.map(([, li]) => (li.bal > 0.5 ? li.perMonth : 0)));
  const intMonth = sum(cardsInfo.map(([, ci]) => ci.monthlyInterest)) + sum(loansInfo.map(([l, li]) => li.bal * (+l.apr || 0) / 1200));
  const totalLimit = sum(cardsInfo.map(([, ci]) => ci.limit));
  const util = totalLimit > 0 ? k.cardDebt / totalLimit : 0;
  const tab = ui.debtTab;

  return `
  <div class="page-head"><div><h1>Deudas</h1><p>Tarjetas de crédito, préstamos y tu plan para liquidarlos.</p></div>
    <div class="btn-row"><button class="btn" data-action="card-new">Agregar tarjeta</button><button class="btn" data-action="loan-new">Agregar préstamo</button></div></div>
  <div class="tiles">
    ${tile('Deuda total', esc(money0(k.debt)), `Tarjetas ${esc(money0(k.cardDebt))} · préstamos ${esc(money0(k.loanDebt))}`, 'hero')}
    ${tile('Pagos mínimos al mes', esc(money0(minTotal)), 'mínimos de tarjetas y pagos de préstamos')}
    ${tile('Intereses estimados', esc(money0(intMonth)), 'este mes, si no abonas más')}
    ${tile('Utilización de tarjetas', pct(util), totalLimit ? `${esc(money0(k.cardDebt))} de ${esc(money0(totalLimit))}` : 'sin tarjetas')}
  </div>
  <div class="seg" role="group" aria-label="Sección de deudas">
    ${[['tarjetas', `Tarjetas (${state.cards.length})`], ['prestamos', `Préstamos (${state.loans.length})`], ['plan', 'Plan de pago']].map(([v, l]) => `<button data-action="debt-tab" data-tab="${v}" aria-pressed="${tab === v}">${esc(l)}</button>`).join('')}
  </div>
  ${tab === 'tarjetas' ? cardsSection(cardsInfo) : tab === 'prestamos' ? loansSection(loansInfo) : planSection()}`;
}

const shortDate = d => (typeof d === 'string' ? parseISO(d) : d).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
function cardPayPill(ci) {
  const days = daysBetween(today(), ci.nextPay);
  if (ci.debt <= 0.5 && ci.restAll <= 0.5) return pill('good', 'Sin deuda');
  if (ci.restAll <= 0.5) return pill('good', 'Pagado sin intereses');
  if (days < 0 && ci.restMin > 0.5) return pill('crit', 'Pago vencido');
  if (ci.restMin <= 0.5) return pill('warn', 'Mínimo cubierto');
  if (days <= 3) return pill('crit', `Vence ${dueText(ci.nextPay)}`);
  return pill('plain', `Vence ${dueText(ci.nextPay)}`);
}

function cardsSection(cardsInfo) {
  if (!cardsInfo.length) return `<div class="empty">Agrega tus tarjetas de crédito para vigilar su utilización, fechas de corte y pago, y los intereses que generan.<button class="btn btn-primary" data-action="card-new">Agregar tarjeta</button></div>`;
  return `<div class="grid-2">${cardsInfo.map(([c, ci]) => {
    const [uk, ut] = utilStatus(ci.util);
    const st = ci.statement;
    const daysPay = daysBetween(today(), ci.nextPay);
    const rest = (v, total) => (ci.paidThisPeriod > 0.5 && v > 0.5 && v < total ? ` <span class="small muted">· faltan ${esc(money(v))}</span>` : v <= 0.5 && total > 0.5 ? ' <span class="small pos">✓ cubierto</span>' : '');
    return `<section class="panel">
      <div class="entity-head"><div><h3>${esc(c.name)}</h3><p class="small muted">${esc(c.bank || 'Tarjeta de crédito')} · tasa anual ${esc(String(+c.apr || 0))}%</p></div>${pill(uk, `Utilización ${ut.toLowerCase()}`)}</div>
      ${ci.needsStatement ? `<div class="notice cut-notice"><span><strong>Tu tarjeta cortó el ${esc(shortDate(ci.cut))}.</strong> ¿Cuánto hay que pagar este mes?</span><button class="btn btn-primary btn-sm" data-action="card-statement" data-id="${esc(c.id)}">Registrar corte</button></div>` : ''}
      <div><span class="big-num">${esc(money(ci.debt))}</span> <span class="muted">deuda total</span>${ci.credit > 0 ? ` <span class="small pos">saldo a favor ${esc(money(ci.credit))}</span>` : ''}</div>
      ${meter(ci.util, uk)}
      <div class="meter-legend"><span>Usado ${pct(ci.util)}</span><span>Disponible ${esc(money0(ci.available))} de ${esc(money0(ci.limit))}</span></div>
      <div class="statement">
        <div class="statement-head"><span class="label">${st ? `Este mes · corte del ${esc(shortDate(st.cutDate))}` : 'Este mes · estimado'}</span>${cardPayPill(ci)}</div>
        <dl class="kv">
          <div><dt>Para no generar intereses</dt><dd>${esc(money(ci.noInterest))}${rest(ci.restAll, ci.noInterest)}</dd></div>
          <div><dt>Pago mínimo</dt><dd>${esc(money(ci.minPay))}${rest(ci.restMin, ci.minPay)}</dd></div>
          <div><dt>Fecha límite de pago</dt><dd>${esc(shortDate(ci.nextPay))} · ${daysPay === 0 ? 'hoy' : daysPay < 0 ? `hace ${-daysPay} d` : `en ${daysPay} d`}</dd></div>
          <div><dt>${st ? 'Pagado desde el corte' : 'Pagado este periodo'}</dt><dd>${esc(money(ci.paidThisPeriod))}</dd></div>
        </dl>
        ${st ? '' : '<p class="small muted">Montos estimados. Registra tu corte con lo que dice tu estado de cuenta.</p>'}
      </div>
      <dl class="kv">
        <div><dt>Próximo corte</dt><dd>${esc(shortDate(ci.nextCut))}</dd></div>
        <div><dt>Interés si solo pagas el mínimo</dt><dd class="neg">${esc(money(ci.monthlyInterest))}/mes</dd></div>
      </dl>
      <div class="btn-row">
        <button class="btn btn-primary btn-sm" data-action="card-pay" data-id="${esc(c.id)}">Registrar pago</button>
        <button class="btn btn-sm" data-action="card-charge" data-id="${esc(c.id)}">Registrar compra</button>
        <button class="btn btn-sm" data-action="card-statement" data-id="${esc(c.id)}">${ci.needsStatement || !st ? 'Registrar corte' : 'Editar corte'}</button>
        <button class="btn btn-ghost btn-sm" data-action="card-edit" data-id="${esc(c.id)}">Editar</button>
      </div>
    </section>`;
  }).join('')}</div>`;
}

function loansSection(loansInfo) {
  if (!loansInfo.length) return `<div class="empty">Agrega tus préstamos (auto, hipoteca, personal, de tienda) para ver cuánto te falta, cuándo terminas y cuánto ahorras abonando a capital.<button class="btn btn-primary" data-action="loan-new">Agregar préstamo</button></div>`;
  return `<div class="grid-2">${loansInfo.map(([l, li]) => {
    const done = li.bal <= 0.5;
    const paidOk = li.paidThisPeriod >= (+l.payment || 0) * 0.99;
    const days = daysBetween(today(), li.nextPay);
    return `<section class="panel">
      <div class="entity-head"><div><h3>${esc(l.name)}</h3><p class="small muted">${esc(l.lender || 'Préstamo')} · tasa anual ${esc(String(+l.apr || 0))}% · pago ${esc(freqName(li.sched))}</p></div>${done ? pill('good', 'Liquidado') : paidOk ? pill('good', 'Al corriente') : pill(days <= 1 ? 'crit' : 'plain', `Pago ${dueText(li.nextPay)}`)}</div>
      <div><span class="big-num">${esc(money(li.bal))}</span> <span class="muted">saldo pendiente</span></div>
      ${meter(li.progress, 'good')}
      <div class="meter-legend"><span>Pagado ${pct(li.progress)}</span><span>Monto original ${esc(money0(li.original))}</span></div>
      <dl class="kv">
        <div><dt>Pago ${esc(freqName(li.sched))}</dt><dd>${esc(money(+l.payment || 0))}</dd></div>
        <div><dt>Próximo pago</dt><dd>${done ? '—' : esc(shortDate(li.nextPay))}</dd></div>
        <div><dt>Pagos restantes</dt><dd>${done ? '0' : Number.isFinite(li.proj.n) ? li.proj.n : '—'}</dd></div>
        <div><dt>Terminas en</dt><dd>${done ? '—' : li.payoff ? esc(monthYear(li.payoff)) : 'El pago no cubre los intereses'}</dd></div>
        <div><dt>Intereses por pagar</dt><dd class="neg">${done ? esc(money(0)) : Number.isFinite(li.proj.interest) ? esc(money0(li.proj.interest)) : '—'}</dd></div>
        <div><dt>Equivale al mes</dt><dd>${esc(money0(li.perMonth))}</dd></div>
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

/* ---------- avisos (notificaciones push) ---------- */
const b64ToBytes = str => { const pad = '='.repeat((4 - (str.length % 4)) % 4); const bin = atob((str + pad).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(bin, ch => ch.charCodeAt(0)); };
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function pushStatus() {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}
function notifPanel() {
  const head = `<div class="panel-head"><div><h2>Avisos en tu teléfono</h2><p>Todos los días a las 8:00 a. m. te avisamos si cortó una tarjeta (para que registres cuánto pagar), si se acerca un pago, si toca un gasto fijo o si debería llegar tu nómina.</p></div></div>`;
  if (!server) {
    return `<section class="panel">${head}<p class="small muted">Los avisos en el teléfono funcionan en la versión publicada en Vercel. Aquí puedes ver lo mismo en Inicio → Por atender.</p></section>`;
  }
  afterRender.push(async () => {
    const el = $('#notif-status'); if (!el) return;
    const st = await pushStatus();
    const text = { unsupported: 'Este navegador no admite avisos. En Android usa Chrome e instala la app.', denied: 'Bloqueaste los avisos para esta app. Actívalos en los permisos del sitio en Chrome y vuelve aquí.', on: 'Avisos activados en este dispositivo.', off: 'Los avisos están apagados en este dispositivo.' }[st];
    el.textContent = text;
    $('#notif-on').hidden = st !== 'off';
    $('#notif-test').hidden = st !== 'on';
    $('#notif-off').hidden = st !== 'on';
  });
  return `<section class="panel">${head}
    <p class="small" id="notif-status">Revisando…</p>
    <div class="btn-row">
      <button class="btn btn-primary" id="notif-on" data-action="notif-on" hidden>Activar avisos</button>
      <button class="btn" id="notif-test" data-action="notif-test" hidden>Enviar aviso de prueba</button>
      <button class="btn btn-ghost" id="notif-off" data-action="notif-off" hidden>Desactivar en este dispositivo</button>
    </div>
  </section>`;
}
async function enablePush() {
  if (!pushSupported()) { toast('Este navegador no admite avisos.'); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('Sin permiso no podemos avisarte. Puedes activarlo después en los permisos del sitio.'); render(); return; }
  try {
    const reg = await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    const k = await api('push');
    if (!k.ok) throw new Error('key');
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(k.body.publicKey) });
    const r = await api('push', { method: 'POST', body: JSON.stringify({ action: 'subscribe', subscription: sub.toJSON() }) });
    if (!r.ok) throw new Error('save');
    toast('Avisos activados en este dispositivo.');
  } catch {
    toast('No se pudieron activar los avisos. Revisa tu conexión e inténtalo de nuevo.');
  }
  render();
}
async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) { await api('push', { method: 'POST', body: JSON.stringify({ action: 'unsubscribe', endpoint: sub.endpoint }) }).catch(() => null); await sub.unsubscribe(); }
    toast('Avisos desactivados en este dispositivo.');
  } catch { toast('No se pudieron desactivar los avisos.'); }
  render();
}

/* ---------- Ajustes ---------- */
function viewAjustes() {
  const k = calc();
  const cloudNote = server ? 'Tus datos se guardan en tu base de datos Neon y quedan en este dispositivo para usarlos sin conexión.' : cloud ? 'Tus datos se guardan en tu cuenta y en este dispositivo.' : 'Tus datos se guardan solo en este navegador. Exporta un respaldo de vez en cuando.';
  return `
  <div class="page-head"><div><h1>Ajustes</h1><p>${esc(cloudNote)}</p></div></div>
  ${modulesPanel('Secciones extra. Apagarlas solo las oculta: tus datos se conservan.')}
  <div class="grid-2">
    ${server ? `<section class="panel">
      <div class="panel-head"><div><h2>Tu cuenta</h2><p>${sync.pending ? 'Hay cambios por subir a Neon.' : sync.serverAt ? `Última vez guardado en Neon: ${esc(fmtDateTime(sync.serverAt))}.` : 'Aún no hay datos guardados en Neon.'}</p></div></div>
      <div class="btn-row">
        <button class="btn" data-action="versions">Versiones guardadas</button>
        <button class="btn btn-danger" data-action="logout">Cerrar sesión</button>
      </div>
      <p class="small muted">Cada vez que guardas, la versión anterior se conserva (las últimas 60) por si necesitas regresar a ella. Al cerrar sesión se borra la copia de este dispositivo; tus datos siguen en Neon.</p>
    </section>` : ''}
    ${notifPanel()}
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
      control = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${esc(val)}" ${f.placeholder ? `placeholder="${esc(typeof f.placeholder === 'function' ? f.placeholder(v) : f.placeholder)}"` : ''} autocomplete="off"${af}>`;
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
function txForm(existing, preset = {}, onSaved = null) {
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
    { name: 'type', label: 'Tipo', type: 'chips', options: Object.entries(TYPES).filter(([k, t]) => !t.module || mod(t.module) || k === base.type).map(([k, t]) => ({ value: k, label: t.label })), redraw: true,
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
      if (onSaved) onSaved(t);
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

const FREQ_OPTIONS = Object.entries(FREQ).map(([value, f]) => ({ value, label: f.label }));

function cardForm(c) {
  const isNew = !c;
  formDialog({
    title: c ? 'Editar tarjeta' : 'Nueva tarjeta de crédito',
    values: c ? { ...c } : { cutDay: '', payDay: '' },
    fields: [
      { name: 'name', label: 'Nombre', required: true, placeholder: 'Ej. BBVA Azul', half: true, autofocus: isNew },
      { name: 'bank', label: 'Banco o emisor', placeholder: 'Ej. BBVA', half: true },
      { name: 'limit', label: 'Límite de crédito', type: 'money', required: true, positive: true, half: true },
      { name: 'initial', label: c ? 'Deuda al registrarla' : 'Deuda actual', type: 'money', half: true, hint: c ? '' : 'Todo lo que debes hoy en la tarjeta.' },
      { name: 'apr', label: 'Tasa de interés anual (%)', type: 'number', required: true, min: 0, max: 300, half: true, hint: 'Viene en tu estado de cuenta como tasa ordinaria anual.' },
      { name: 'cutDay', label: 'Día de corte', type: 'number', required: true, integer: true, min: 1, max: 31, half: true },
      { name: 'payDay', label: 'Día límite de pago', type: 'number', required: true, integer: true, min: 1, max: 31, half: true },
      { name: 'stNoInterest', label: 'Pago para no generar intereses (este mes)', type: 'money', half: true, show: () => isNew, hint: 'Lo que dice tu estado de cuenta. Vacío: usamos tu deuda actual.' },
      { name: 'stMinimum', label: 'Pago mínimo (este mes)', type: 'money', half: true, show: () => isNew, hint: 'Lo que dice tu estado de cuenta.' },
    ],
    onSubmit: out => {
      const data = { name: out.name, bank: out.bank, limit: out.limit, initial: out.initial || 0, apr: out.apr || 0, cutDay: out.cutDay, payDay: out.payDay };
      if (c) { Object.assign(c, data); commit('Tarjeta actualizada'); return; }
      const card = { id: uid(), ...data, since: todayISO(), statements: [] };
      if (out.stMinimum !== null && out.stMinimum !== undefined) {
        const noInterest = out.stNoInterest ?? data.initial;
        if (out.stMinimum > noInterest) return 'El pago mínimo no puede ser mayor que el pago para no generar intereses.';
        const cut = SCH.lastCut(card, todayISO());
        card.statements.push({ cutDate: cut, noInterest, minimum: out.stMinimum, dueDate: SCH.dueAfterCut(card, cut) });
      }
      state.cards.push(card);
      commit(card.statements.length ? 'Tarjeta agregada con los pagos de este mes' : 'Tarjeta agregada. Registra su corte cuando tengas tu estado de cuenta.');
    },
    onDelete: c ? () => { removeEntity('card', c.id, 'cards'); commit('Tarjeta eliminada'); } : null,
    deleteConfirm: c ? delConfirmText('card', c.id) : '',
  });
}

/** Registrar o corregir lo que dice el estado de cuenta de un corte. */
function statementForm(c) {
  const ci = cardInfo(c);
  const editing = !ci.needsStatement && ci.statement;
  const cut = editing ? ci.statement.cutDate : ci.cut;
  formDialog({
    title: `Corte de ${c.name}`,
    intro: `<p class="muted small">${editing ? 'Corrige los montos de tu estado de cuenta.' : `Tu tarjeta cortó el ${esc(shortDate(cut))}. Escribe lo que dice tu estado de cuenta.`}</p>`,
    values: editing ? { ...ci.statement } : { cutDate: cut, noInterest: round2(ci.debt) || '', minimum: '', dueDate: SCH.dueAfterCut(c, cut) },
    fields: [
      { name: 'noInterest', label: 'Pago para no generar intereses', type: 'money', required: true, min: 0, half: true, autofocus: true },
      { name: 'minimum', label: 'Pago mínimo', type: 'money', required: true, min: 0, half: true },
      { name: 'cutDate', label: 'Fecha de corte', type: 'date', required: true, half: true, redraw: true, onChange: v => { v.dueDate = SCH.dueAfterCut(c, v.cutDate); } },
      { name: 'dueDate', label: 'Fecha límite de pago', type: 'date', required: true, half: true },
    ],
    submitLabel: 'Guardar corte',
    onSubmit: out => {
      if (out.minimum > out.noInterest) return 'El pago mínimo no puede ser mayor que el pago para no generar intereses.';
      if (out.dueDate <= out.cutDate) return 'La fecha límite de pago debe ser después del corte.';
      const list = (c.statements || []).filter(x => x.cutDate !== out.cutDate && (!editing || x.cutDate !== ci.statement.cutDate));
      list.push({ cutDate: out.cutDate, noInterest: out.noInterest, minimum: out.minimum, dueDate: out.dueDate });
      c.statements = list.sort((x, y) => x.cutDate.localeCompare(y.cutDate)).slice(-24);
      commit('Corte registrado');
    },
    onDelete: editing ? () => { c.statements = (c.statements || []).filter(x => x.cutDate !== ci.statement.cutDate); commit('Corte eliminado'); } : null,
    deleteLabel: 'Borrar corte',
  });
}

function loanForm(l) {
  const sched = l ? SCH.loanSchedule(l) : null;
  formDialog({
    title: l ? 'Editar préstamo' : 'Nuevo préstamo',
    values: l ? { ...l, freq: sched.freq, anchor: SCH.next(sched, todayISO()) || sched.anchor, term: '' } : { freq: 'mensual', anchor: '' },
    fields: [
      { name: 'name', label: 'Nombre', required: true, placeholder: 'Ej. Crédito automotriz', half: true, autofocus: !l },
      { name: 'lender', label: 'Institución', placeholder: 'Ej. Banco, tienda, financiera', half: true },
      { name: 'original', label: 'Monto original', type: 'money', half: true, hint: 'Lo que te prestaron.' },
      { name: 'initial', label: l ? 'Saldo al registrarlo' : 'Saldo pendiente hoy', type: 'money', required: true, positive: true, half: true },
      { name: 'apr', label: 'Tasa de interés anual (%)', type: 'number', required: true, min: 0, max: 600, half: true },
      { name: 'freq', label: '¿Cada cuánto pagas?', type: 'select', options: FREQ_OPTIONS, half: true, redraw: true },
      { name: 'anchor', label: 'Fecha del próximo pago', type: 'date', required: true, half: true },
      { name: 'payment', label: v => `Pago ${FREQ[v.freq || 'mensual'].label.toLowerCase()}`, type: 'money', half: true, hint: 'Si no lo sabes, déjalo vacío y escribe cuántos pagos te faltan.' },
      { name: 'term', label: 'Pagos que faltan', type: 'number', integer: true, min: 1, max: 4000, half: true, hint: 'Solo para calcular el pago.' },
    ],
    onSubmit: out => {
      const ppy = FREQ[out.freq || 'mensual'].ppy;
      const r = (out.apr || 0) / 100 / ppy;
      let payment = out.payment;
      if (!(payment > 0)) {
        if (!(out.term > 0)) return 'Escribe el pago o cuántos pagos te faltan para calcularlo.';
        payment = round2(pmt(r, out.term, out.initial));
      }
      if (payment <= out.initial * r) return 'El pago no alcanza a cubrir los intereses del periodo. Revisa la tasa o el monto.';
      const data = { name: out.name, lender: out.lender, original: out.original || out.initial, initial: out.initial, apr: out.apr || 0, freq: out.freq || 'mensual', anchor: out.anchor, payDay: parseISO(out.anchor).getDate(), payment };
      if (l) Object.assign(l, data); else state.loans.push({ id: uid(), ...data, since: todayISO() });
      commit(l ? 'Préstamo actualizado' : 'Préstamo agregado');
    },
    onDelete: l ? () => { removeEntity('loan', l.id, 'loans'); commit('Préstamo eliminado'); } : null,
    deleteConfirm: l ? delConfirmText('loan', l.id) : '',
  });
}

/* ---------- gastos e ingresos fijos ---------- */
const FIX_PRESETS = {
  gasto: [['Luz', 'bimestral', 'Servicios', true], ['Agua', 'mensual', 'Servicios', true], ['Internet', 'mensual', 'Servicios', false], ['Teléfono', 'mensual', 'Servicios', false], ['Renta', 'mensual', 'Vivienda', false], ['Gas', 'mensual', 'Servicios', true], ['Streaming', 'mensual', 'Suscripciones', false], ['Gimnasio', 'mensual', 'Salud', false]],
  ingreso: [['Nómina', 'quincenal', 'Salario', false], ['Honorarios', 'mensual', 'Freelance', true]],
};
function recurringForm(r, preset = {}) {
  const base = r ? { ...r } : { kind: 'gasto', freq: 'mensual', anchor: todayISO(), variable: false, ...preset };
  if (!r && !base.account) {
    const first = state.accounts[0];
    if (first) base.account = ref('acc', first.id);
  }
  formDialog({
    title: r ? 'Editar fijo' : base.kind === 'ingreso' ? 'Nuevo ingreso fijo' : 'Nuevo gasto fijo',
    intro: !state.accounts.length && !state.cards.length ? `<p class="notice">Primero agrega una cuenta para saber de dónde sale o a dónde llega el dinero. <button class="btn btn-sm" data-action="acc-new" data-close>Agregar cuenta</button></p>` : '',
    values: base,
    fields: [
      { name: 'kind', label: 'Tipo', type: 'chips', options: [{ value: 'gasto', label: 'Gasto fijo' }, { value: 'ingreso', label: 'Ingreso fijo' }], redraw: true,
        onChange: v => { if (!state.categories[v.kind].includes(v.category)) v.category = ''; if (v.kind === 'ingreso' && !String(v.account || '').startsWith('acc:')) v.account = state.accounts[0] ? ref('acc', state.accounts[0].id) : ''; } },
      { name: 'name', label: 'Nombre', required: true, placeholder: v => (v.kind === 'ingreso' ? 'Ej. Nómina' : 'Ej. Luz, Internet, Renta'), autofocus: !r },
      { name: 'amount', label: 'Monto', type: 'money', required: true, positive: true, half: true },
      { name: 'freq', label: '¿Cada cuánto?', type: 'select', options: FREQ_OPTIONS, half: true },
      { name: 'variable', label: 'El monto cambia cada vez (es aproximado)', type: 'check' },
      { name: 'anchor', label: 'Próxima fecha', type: 'date', required: true, half: true },
      { name: 'category', label: 'Categoría', type: 'select', required: true, placeholder: 'Elige una categoría', half: true, options: v => state.categories[v.kind === 'ingreso' ? 'ingreso' : 'gasto'].map(c => ({ value: c, label: c })) },
      { name: 'account', label: v => (v.kind === 'ingreso' ? 'Se deposita en' : 'Se paga con'), type: 'select', required: true, placeholder: 'Elige…', options: v => entityOptions(v.kind === 'ingreso' ? ['acc'] : ['acc', 'card']) },
    ],
    onSubmit: out => {
      const data = { kind: out.kind, name: out.name, amount: out.amount, freq: out.freq, variable: !!out.variable, anchor: out.anchor, category: out.category, account: out.account };
      if (r) {
        if (r.anchor !== data.anchor || r.freq !== data.freq) data.lastDone = SCH.addDays(data.anchor, -1);
        Object.assign(r, data);
      } else state.recurring.push({ id: uid(), ...data, lastDone: SCH.addDays(data.anchor, -1) });
      commit(r ? 'Fijo actualizado' : `${data.kind === 'ingreso' ? 'Ingreso' : 'Gasto'} fijo agregado`);
    },
    onDelete: r ? () => { state.recurring = state.recurring.filter(x => x.id !== r.id); commit('Fijo eliminado. Los movimientos ya registrados se conservan.'); } : null,
  });
}
/** Registra la fecha que toca de un fijo como movimiento (con el monto editable). */
function registerRecurring(r, date) {
  txForm(null, {
    type: r.kind === 'ingreso' ? 'ingreso' : 'gasto', amount: r.amount, desc: r.name, category: r.category, date,
    ...(r.kind === 'ingreso' ? { to: r.account } : { from: r.account }),
  }, () => { if (!r.lastDone || date > r.lastDone) r.lastDone = date; });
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
  const per = FREQ[li.freq].label.toLowerCase();
  const html = `
    <dl class="kv">
      <div><dt>Saldo hoy</dt><dd>${esc(money(li.bal))}</dd></div>
      <div><dt>Pago ${esc(per)}</dt><dd>${esc(money(l.payment))}</dd></div>
      <div><dt>Tasa anual</dt><dd>${esc(String(l.apr))}%</dd></div>
    </dl>
    <div class="field"><label for="extra-pay">Abono extra a capital en cada pago</label>
      <div class="money-input"><span>${esc(currencySymbol())}</span><input id="extra-pay" type="text" inputmode="decimal" value="" placeholder="0"></div></div>
    <div id="extra-result"></div>
    <div class="table-wrap" id="amort"></div>`;
  const { sheet } = openSheet(`Tabla de pagos · ${l.name}`, html, { wide: true });
  const draw = () => {
    const extra = Math.max(0, parseAmount(sheet.querySelector('#extra-pay').value) || 0);
    const base = projectLoan(li.bal, l.apr, l.payment, 0, li.ppy);
    const p = projectLoan(li.bal, l.apr, l.payment, extra, li.ppy);
    const res = sheet.querySelector('#extra-result');
    if (!Number.isFinite(p.n)) { res.innerHTML = `<div class="alert">${pill('crit', 'Atención')}<span>Con este pago el saldo no baja: los intereses son mayores que el pago.</span></div>`; sheet.querySelector('#amort').innerHTML = ''; return; }
    const dates = SCH.upcoming(li.sched, todayISO(), p.n);
    const last = dates[dates.length - 1];
    res.innerHTML = `<div class="tiles">
      ${tile('Terminas en', last ? esc(monthYear(parseISO(last))) : '—', `${p.n} ${p.n === 1 ? 'pago' : 'pagos'}`)}
      ${tile('Intereses por pagar', esc(money0(p.interest)))}
      ${tile('Pagos que te ahorras', extra > 0 && Number.isFinite(base.n) ? String(base.n - p.n) : '—')}
      ${tile('Intereses que te ahorras', extra > 0 && Number.isFinite(base.interest) ? esc(money0(base.interest - p.interest)) : '—')}
    </div>`;
    sheet.querySelector('#amort').innerHTML = `<table><thead><tr><th>#</th><th>Fecha</th><th>Pago</th><th>Interés</th><th>Capital</th><th>Saldo</th></tr></thead><tbody>${p.rows.slice(0, 600).map((r, i) => `<tr><td>${r.n}</td><td>${dates[i] ? esc(fmtDate(dates[i])) : ''}</td><td class="num">${esc(money(r.payment))}</td><td class="num">${esc(money(r.interest))}</td><td class="num">${esc(money(r.principal))}</td><td class="num">${esc(money(r.balance))}</td></tr>`).join('')}</tbody></table>`;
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
  'card-pay': d => { const c = byId('cards', d.id); const ci = cardInfo(c); txForm(null, { type: 'pago_tarjeta', to: ref('card', c.id), amount: ci.restAll > 0.5 ? round2(ci.restAll) : ci.debt > 0 ? round2(ci.debt) : '', desc: `Pago ${c.name}` }); },
  'card-statement': d => { const c = byId('cards', d.id); if (c) statementForm(c); },
  'fix-new': d => recurringForm(null, d.name ? { kind: d.kind || 'gasto', name: d.name, freq: d.freq || 'mensual', category: d.cat || '', variable: !!d.var } : { kind: d.kind || 'gasto' }),
  'fix-edit': d => { const r = byId('recurring', d.id); if (r) recurringForm(r); },
  'fix-register': d => { const r = byId('recurring', d.id); if (r) registerRecurring(r, d.date); },
  'fix-skip': d => { const r = byId('recurring', d.id); if (!r) return; if (!r.lastDone || d.date > r.lastDone) r.lastDone = d.date; commit(`${r.name}: se omitió el ${shortDate(d.date)}`); },
  'card-charge': d => txForm(null, { type: 'gasto', from: ref('card', d.id) }),
  'loan-new': () => loanForm(null),
  'loan-edit': d => loanForm(byId('loans', d.id)),
  'loan-pay': d => { const l = byId('loans', d.id); txForm(null, { type: 'pago_prestamo', to: ref('loan', l.id), amount: l.payment, desc: `Pago ${l.name}` }); },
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
  'mod-on': d => setModule(d.module, true),
  'notif-on': () => enablePush(),
  'notif-off': () => disablePush(),
  'notif-test': async () => {
    const r = await api('push', { method: 'POST', body: JSON.stringify({ action: 'test' }) }).catch(() => null);
    toast(r && r.ok ? (r.body.sent ? 'Te enviamos un aviso de prueba.' : 'No hay dispositivos con avisos activos.') : 'No se pudo enviar el aviso de prueba.');
  },
  'server-recheck': () => { $('#view').innerHTML = '<div class="empty">Revisando…</div>'; initServer().then(() => route()); },
  'logout': async () => {
    if (sync.pending) await serverPush();
    try { await api('logout', { method: 'POST' }); } catch { }
    try { localStorage.removeItem(KEY); } catch { }
    sync = { serverAt: 0, pending: false, server: true }; saveSync();
    state = emptyState(); invalidate();
    authScreen = 'login'; render();
  },
  'versions': async () => {
    let r = null;
    try { r = await api('history'); } catch { }
    if (!r || !r.ok) { toast('No se pudieron cargar las versiones. Revisa tu conexión.'); return; }
    const list = r.body.versions || [];
    openSheet('Versiones guardadas', list.length ? `<p class="small muted">Restaurar una versión no borra la actual: la actual pasa a esta lista.</p>
      <div class="list">${list.map(v => `<div class="row">
        <span class="row-main"><span class="row-title" style="display:block">${esc(fmtDateTime(v.updatedAt))}</span>
        <span class="row-sub" style="display:block">${v.transactions} movimientos · ${v.accounts} cuentas · ${v.cards} tarjetas · ${v.loans} préstamos</span></span>
        <button class="btn btn-sm" data-action="version-restore" data-id="${v.id}" data-close>Restaurar</button></div>`).join('')}</div>`
      : '<p class="muted">Todavía no hay versiones anteriores. Se crean cada vez que guardas un cambio.</p>');
  },
  'version-restore': async d => {
    if (sync.pending) await serverPush();
    let r = null;
    try { r = await api('history', { method: 'POST', body: JSON.stringify({ id: Number(d.id) }) }); } catch { }
    if (!r || !r.ok) { toast('No se pudo restaurar esa versión.'); return; }
    await serverPull();
    toast('Versión restaurada');
  },
  'setup-done': () => { state.settings.setupDone = true; commit(); },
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
    const cur = state.settings.currency, mods = state.settings.modules;
    state = emptyState(); state.settings.currency = cur; state.settings.modules = mods;
    commit('Se borraron todos los datos');
  },
  'demo-load': () => { if (hasData(state) && !state.demo) { const { sheet, close } = openSheet('Cargar datos de ejemplo', `<p>Esto reemplaza tus datos actuales por datos de ejemplo. Exporta un respaldo antes si los quieres conservar.</p><div class="form-actions"><span class="spacer"></span><button class="btn btn-ghost" data-close>Cancelar</button><button class="btn btn-primary" id="do-demo">Reemplazar</button></div>`); sheet.querySelector('#do-demo').addEventListener('click', () => { close(); loadDemo(); }); } else loadDemo(); },
  'demo-clear': () => { const cur = state.settings.currency, mods = state.settings.modules; state = emptyState(); state.settings.currency = cur; state.settings.modules = mods; commit('Listo. Empieza agregando tus cuentas.'); location.hash = '#inicio'; },
  'demo-keep': () => { state.demo = false; commit('Los datos de ejemplo ahora son tuyos para editar.'); },
};
function loadDemo() { const cur = state.settings.currency; state = demoState(state.settings.modules); state.settings.currency = cur; invalidate(); saveLocal(); render(); toast('Datos de ejemplo cargados'); }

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
  if (t.classList && t.classList.contains('mod-toggle')) setModule(t.dataset.module, t.checked);
  if (t.id === 'set-currency') { state.settings.currency = t.value; fmtCache.clear(); commit(`Moneda: ${t.value}`); }
  if (t.id === 'import-file' && t.files?.[0]) {
    const r = new FileReader();
    r.onload = () => importData(String(r.result));
    r.readAsText(t.files[0]);
    t.value = '';
  }
});
document.addEventListener('submit', e => {
  if (e.target.id === 'login-form') { e.preventDefault(); doLogin(); return; }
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
  // desde la notificación de corte: abre directo el registro del corte pendiente
  if (h === 'corte' && !authScreen) {
    try { history.replaceState(null, '', '#inicio'); } catch { }
    const p = SCH.pending(state, todayISO()).find(x => x.kind === 'corte');
    const c = p && byId('cards', p.id);
    if (c) statementForm(c);
  }
}
addEventListener('hashchange', route);
let lastW = innerWidth, resizeT;
addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (Math.abs(innerWidth - lastW) > 20) { lastW = innerWidth; render(); } }, 150); });

function start() {
  loadUI();
  loadSync();
  const local = loadLocal();
  // arranca vacía y lista para tus datos; un ejemplo que nunca se editó no se conserva
  state = local && !(local.demo && !local.updatedAt) ? normalize(local) : emptyState();
  if (window.claude && typeof window.claude.use === 'function') {
    route();
    initCloud();
  } else {
    // con servidor (Vercel + Neon) no se muestran datos hasta confirmar la sesión
    if (sync.server) $('#view').innerHTML = '<div class="empty">Cargando…</div>'; else route();
    initServer().then(() => route());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && server && !authScreen) { if (sync.pending) serverPush(); else serverPull(); }
    });
    addEventListener('online', () => {
      if (server && !authScreen) { if (sync.pending) serverPush(); else serverPull(); }
      else if (sync.server && !server) initServer().then(() => route());
    });
  }
  // pide al navegador no borrar los datos de la app cuando le falte espacio
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist().catch(() => { }); } catch { }
  if ('serviceWorker' in navigator && !window.claude && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
}
start();
})();
