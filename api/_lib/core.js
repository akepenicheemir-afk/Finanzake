// Utilidades compartidas de las funciones /api (Vercel). Los archivos de carpetas con "_" no se publican como rutas.
import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';

const COOKIE = 'fz_session';
const MAX_AGE = 60 * 60 * 24 * 30; // 30 días

const dbUrl = () => process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const appPassword = () => process.env.APP_PASSWORD || '';

/** Qué falta configurar en Vercel. */
export function configured() {
  return { db: !!(dbUrl() || process.env.FZ_TEST_PG), password: appPassword().length >= 8 };
}

/* ---------- base de datos ---------- */
let runner = null;
let schemaReady = null;

export async function query(text, params = []) {
  if (!runner) {
    if (process.env.FZ_TEST_PG) {
      // solo para pruebas locales con un Postgres normal
      const { default: pg } = await import('pg');
      const pool = new pg.Pool({ connectionString: process.env.FZ_TEST_PG });
      runner = async (t, p) => (await pool.query(t, p)).rows;
    } else {
      const sql = neon(dbUrl());
      runner = (t, p) => sql.query(t, p);
    }
  }
  return runner(text, params);
}

export function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await query(`CREATE TABLE IF NOT EXISTS fz_state (
        id integer PRIMARY KEY,
        data jsonb NOT NULL,
        updated_at bigint NOT NULL)`);
      await query(`CREATE TABLE IF NOT EXISTS fz_state_history (
        id bigserial PRIMARY KEY,
        data jsonb NOT NULL,
        updated_at bigint NOT NULL,
        saved_at timestamptz NOT NULL DEFAULT now())`);
      await query(`CREATE TABLE IF NOT EXISTS fz_login_attempts (
        ip text PRIMARY KEY,
        fails integer NOT NULL,
        first_at bigint NOT NULL)`);
      await query(`CREATE TABLE IF NOT EXISTS fz_config (
        key text PRIMARY KEY,
        value jsonb NOT NULL)`);
      await query(`CREATE TABLE IF NOT EXISTS fz_push_subs (
        endpoint text PRIMARY KEY,
        sub jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now())`);
      await query(`CREATE TABLE IF NOT EXISTS fz_notify_log (
        key text PRIMARY KEY,
        sent_at timestamptz NOT NULL DEFAULT now())`);
    })().catch(err => { schemaReady = null; throw err; });
  }
  return schemaReady;
}

/* ---------- sesión ---------- */
function signingKey() {
  return crypto.createHash('sha256')
    .update(`${appPassword()}|${process.env.SESSION_SECRET || dbUrl() || 'finanzake'}`)
    .digest();
}
const sign = body => crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');

export function makeToken() {
  const body = `v1.${Math.floor(Date.now() / 1000) + MAX_AGE}`;
  return `${body}.${sign(body)}`;
}

export function validToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const expected = Buffer.from(sign(`${parts[0]}.${parts[1]}`));
  const given = Buffer.from(parts[2]);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return false;
  return Number(parts[1]) > Date.now() / 1000;
}

export function readCookie(req, name = COOKIE) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

export const isAuthed = req => configured().password && validToken(readCookie(req));

const secureFlag = req => (String(req.headers['x-forwarded-proto'] || '').includes('https') || process.env.VERCEL === '1' ? '; Secure' : '');
export const sessionCookie = req => `${COOKIE}=${makeToken()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secureFlag(req)}`;
export const clearCookie = req => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag(req)}`;

export function passwordOk(input) {
  const expected = appPassword();
  const a = crypto.createHash('sha256').update(String(input ?? '')).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return expected.length >= 8 && crypto.timingSafeEqual(a, b);
}

/* ---------- peticiones ---------- */
/** Rechaza peticiones que cambian datos si vienen de otro sitio. */
export function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {};
    if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString('utf8') || '{}');
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4_000_000) throw Object.assign(new Error('too_large'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

export const clientIp = req => String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'desconocida').split(',')[0].trim();

/** Envuelve un manejador: métodos permitidos, configuración, sesión y errores. */
export function handler(methods, fn, { auth = true } = {}) {
  return async (req, res) => {
    try {
      if (!methods.includes(req.method)) { res.setHeader('Allow', methods.join(', ')); return send(res, 405, { error: 'method_not_allowed' }); }
      const cfg = configured();
      if (!cfg.db || !cfg.password) return send(res, 503, { error: 'not_configured', configured: cfg });
      if (req.method !== 'GET' && !sameOrigin(req)) return send(res, 403, { error: 'bad_origin' });
      if (auth && !isAuthed(req)) return send(res, 401, { error: 'unauthorized' });
      await ensureSchema();
      return await fn(req, res);
    } catch (err) {
      if (err instanceof SyntaxError) return send(res, 400, { error: 'bad_json' });
      if (err && err.status) return send(res, err.status, { error: err.message });
      console.error(err);
      return send(res, 500, { error: 'server_error' });
    }
  };
}
