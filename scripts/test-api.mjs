// Pruebas de las funciones /api contra un Postgres local.
// Uso: FZ_TEST_PG=postgres://usuario@localhost:5432/db APP_PASSWORD=contraseña-de-prueba node scripts/test-api.mjs
import assert from 'node:assert/strict';
import { createDevServer } from './dev-server.mjs';

if (!process.env.FZ_TEST_PG || !process.env.APP_PASSWORD) {
  console.error('Define FZ_TEST_PG y APP_PASSWORD para correr las pruebas.');
  process.exit(1);
}
const { query } = await import('../api/_lib/core.js');
await query('DROP TABLE IF EXISTS fz_state, fz_state_history, fz_login_attempts');

const server = createDevServer().listen(0);
const base = `http://localhost:${server.address().port}`;
let cookie = '';
const call = async (path, { method = 'GET', body, headers = {}, ip = '10.0.0.1' } = {}) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = r.headers.get('set-cookie');
  return { status: r.status, json: await r.json().catch(() => null), setCookie };
};
const sample = (n = 1) => ({ settings: { currency: 'MXN' }, accounts: [{ id: 'a1', name: 'Cuenta', initial: 100 }], cards: [], loans: [], goals: [], investments: [], transactions: Array.from({ length: n }, (_, i) => ({ id: 't' + i, date: '2026-11-01', type: 'gasto', amount: 10, from: 'acc:a1' })) });
const step = (name, fn) => fn().then(() => console.log('✓', name));

try {
  await step('sesión sin iniciar', async () => {
    const r = await call('/api/session');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.configured, { db: true, password: true });
    assert.equal(r.json.authed, false);
  });
  await step('datos protegidos sin sesión', async () => {
    assert.equal((await call('/api/state')).status, 401);
    assert.equal((await call('/api/state', { method: 'PUT', body: { state: sample() } })).status, 401);
    assert.equal((await call('/api/history')).status, 401);
  });
  await step('contraseña incorrecta', async () => {
    const r = await call('/api/login', { method: 'POST', body: { password: 'nop' } });
    assert.equal(r.status, 401);
    assert.equal(r.setCookie, null);
  });
  await step('bloqueo tras 8 intentos fallidos', async () => {
    for (let i = 0; i < 8; i++) await call('/api/login', { method: 'POST', body: { password: 'mal' + i }, ip: '10.9.9.9' });
    const r = await call('/api/login', { method: 'POST', body: { password: process.env.APP_PASSWORD }, ip: '10.9.9.9' });
    assert.equal(r.status, 429);
  });
  await step('origen ajeno rechazado', async () => {
    const r = await call('/api/login', { method: 'POST', body: { password: process.env.APP_PASSWORD }, headers: { origin: 'https://otro-sitio.com' } });
    assert.equal(r.status, 403);
  });
  await step('cookie falsificada rechazada', async () => {
    cookie = 'fz_session=v1.9999999999.firmafalsa';
    assert.equal((await call('/api/state')).status, 401);
    cookie = '';
  });
  await step('inicio de sesión correcto', async () => {
    const r = await call('/api/login', { method: 'POST', body: { password: process.env.APP_PASSWORD } });
    assert.equal(r.status, 200);
    assert.match(r.setCookie, /fz_session=v1\.\d+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax/);
    cookie = r.setCookie.split(';')[0];
    assert.equal((await call('/api/session')).json.authed, true);
  });
  let at;
  await step('base vacía al inicio', async () => {
    const r = await call('/api/state');
    assert.deepEqual(r.json, { state: null, updatedAt: 0 });
  });
  await step('guardar por primera vez', async () => {
    const r = await call('/api/state', { method: 'PUT', body: { state: sample(1), baseUpdatedAt: 0 } });
    assert.equal(r.status, 200);
    at = r.json.updatedAt;
    const g = await call('/api/state');
    assert.equal(g.json.updatedAt, at);
    assert.equal(g.json.state.transactions.length, 1);
  });
  await step('guardar sobre la versión conocida', async () => {
    const r = await call('/api/state', { method: 'PUT', body: { state: sample(2), baseUpdatedAt: at } });
    assert.equal(r.status, 200);
    assert.ok(r.json.updatedAt > at);
    at = r.json.updatedAt;
  });
  await step('conflicto: otro dispositivo con versión vieja', async () => {
    const r = await call('/api/state', { method: 'PUT', body: { state: sample(9), baseUpdatedAt: at - 1 } });
    assert.equal(r.status, 409);
    assert.equal(r.json.updatedAt, at);
    assert.equal((await call('/api/state')).json.state.transactions.length, 2);
  });
  await step('forzar la versión de este dispositivo', async () => {
    const r = await call('/api/state', { method: 'PUT', body: { state: sample(3), force: true } });
    assert.equal(r.status, 200);
    at = r.json.updatedAt;
  });
  await step('datos inválidos rechazados', async () => {
    assert.equal((await call('/api/state', { method: 'PUT', body: { state: { hola: 1 } } })).status, 400);
  });
  let versions;
  await step('historial de versiones', async () => {
    const r = await call('/api/history');
    versions = r.json.versions;
    assert.deepEqual(versions.map(v => v.transactions), [2, 1]);
  });
  await step('restaurar una versión', async () => {
    const r = await call('/api/history', { method: 'POST', body: { id: versions[1].id } });
    assert.equal(r.status, 200);
    assert.equal((await call('/api/state')).json.state.transactions.length, 1);
    assert.equal((await call('/api/history')).json.versions[0].transactions, 3);
  });
  await step('avisos: llave pública y suscripción', async () => {
    const g = await call('/api/push');
    assert.equal(g.status, 200);
    assert.match(g.json.publicKey, /^[A-Za-z0-9_-]{80,}$/);
    assert.equal((await call('/api/push', { method: 'POST', body: { action: 'subscribe', subscription: { endpoint: 'http://inseguro' } } })).status, 400);
    const sub = { endpoint: 'https://localhost:1/push/prueba', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } };
    assert.equal((await call('/api/push', { method: 'POST', body: { action: 'subscribe', subscription: sub } })).status, 200);
    assert.equal((await call('/api/push')).json.devices, 1);
    // la misma llave se conserva entre llamadas
    assert.equal((await call('/api/push')).json.publicKey, g.json.publicKey);
  });
  await step('aviso diario sin repetir el mismo día', async () => {
    const { todayIn } = await import('../api/_lib/push.js');
    const hoy = todayIn('America/Mexico_City');
    const st = { ...sample(1), settings: { currency: 'MXN', timezone: 'America/Mexico_City' }, recurring: [{ id: 'r1', kind: 'gasto', name: 'Internet', amount: 599, freq: 'mensual', anchor: hoy }] };
    assert.equal((await call('/api/state', { method: 'PUT', body: { state: st, force: true } })).status, 200);
    const first = await call('/api/cron');
    assert.equal(first.status, 200);
    assert.equal(first.json.pending, 1);
    const second = await call('/api/cron');
    assert.equal(second.json.pending, 0);
  });
  await step('cerrar sesión', async () => {
    const r = await call('/api/logout', { method: 'POST' });
    assert.match(r.setCookie, /Max-Age=0/);
    cookie = '';
    assert.equal((await call('/api/state')).status, 401);
  });
  console.log('\nTodas las pruebas de la API pasaron.');
} finally {
  server.close();
  process.exit(process.exitCode || 0);
}
